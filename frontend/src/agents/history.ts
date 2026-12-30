/*
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { AgentHistoryPageDto } from '../types';
import type { AgentEventEnvelope } from './events';

const MAX_EVENTS = 1000;
const MAX_BYTES = 12 * 1024 * 1024;
// Keep live appends the size of a log page. A single page can be larger after wire normalization.
const LOG_PAGE_BYTES = 2 * 1024 * 1024;
const encoder = new TextEncoder();

/** The same bounds apply to a wire page and to two pages joined in the renderer. */
export function fitsHistoryPage(events: unknown[]): boolean {
  if (events.length > MAX_EVENTS) return false;
  const json = JSON.stringify(events);
  // Each UTF-16 code unit costs at most three UTF-8 bytes. Most pages need no encoded copy.
  return json.length * 3 <= MAX_BYTES || (json.length <= MAX_BYTES && encoder.encode(json).byteLength <= MAX_BYTES);
}

// An append reuses the preceding events. Measure each immutable event once instead of serializing megabytes on each join.
const eventBytes = new WeakMap<AgentEventEnvelope, number>();
function fitsJoinedPage(events: AgentEventEnvelope[], limit: number): boolean {
  if (events.length > MAX_EVENTS) return false;
  let bytes = 2 + Math.max(0, events.length - 1); // Array brackets and commas.
  for (const event of events) {
    let size = eventBytes.get(event);
    if (size === undefined) {
      size = encoder.encode(JSON.stringify(event)).byteLength;
      eventBytes.set(event, size);
    }
    bytes += size;
    if (bytes > limit) return false;
  }
  return true;
}

function itemKey(event: AgentEventEnvelope): string | null {
  if (event.source.providerItemId === null || (event.type !== 'command' && event.type !== 'assistant_message')) return null;
  return JSON.stringify([event.taskId, event.turnId, event.source.providerThreadId, event.source.providerTurnId,
    event.source.providerItemId, event.type, event.type === 'assistant_message' ? event.payload.messageKind : null]);
}

type Command = Extract<AgentEventEnvelope, { type: 'command' }>['payload'];
export type CommandDetails = Omit<Command, 'argv' | 'actions' | 'state'>;

/** Replay and live projection must retain the same facts when only part of a command changes. */
export function commandDetails(previous: CommandDetails | null, next: Command): CommandDetails {
  const progress = next.state === 'PROGRESS';
  return {
    output: progress
      ? (previous?.output ?? '') + (next.output ?? '')
      : next.output ?? (next.state === 'STARTED' ? null : previous?.output ?? null),
    truncated: next.truncated || (progress && (previous?.truncated ?? false)),
    exitCode: next.exitCode ?? previous?.exitCode ?? null,
    cwd: next.cwd ?? previous?.cwd ?? null,
    durationMs: next.durationMs ?? previous?.durationMs ?? null,
    description: next.description ?? previous?.description ?? null,
  };
}

function merge(left: AgentEventEnvelope, right: AgentEventEnvelope): AgentEventEnvelope | null {
  if (left.type === 'command' && right.type === 'command') {
    // A terminal event with no output still needs the earlier progress events.
    const replacesOutput = (right.payload.state === 'COMPLETED' || right.payload.state === 'FAILED') && right.payload.output !== null;
    if (!replacesOutput && (left.payload.state !== 'PROGRESS' || right.payload.state !== 'PROGRESS')) return null;
    return { ...right, payload: {
      ...right.payload,
      ...commandDetails(left.payload, right.payload),
      argv: right.payload.argv.length > 0 ? right.payload.argv : left.payload.argv,
      actions: right.payload.actions.length > 0 ? right.payload.actions : left.payload.actions,
    } };
  }
  if (left.type === 'assistant_message' && right.type === 'assistant_message') {
    if (right.source.providerEventId !== null || (right.payload.messageKind === 'ANSWER' && right.payload.phase === 'FINAL')) return right;
    if (left.source.providerEventId !== null || left.payload.phase !== 'PARTIAL' || right.payload.phase !== 'PARTIAL') return null;
    return { ...right, payload: { ...right.payload, text: left.payload.text + right.payload.text } };
  }
  return null;
}

function compactEvents(events: AgentEventEnvelope[]): AgentEventEnvelope[] {
  const entries: Array<AgentEventEnvelope | null> = [];
  const items = new Map<string, { first: number; last: number }>();
  for (const event of events) {
    const key = itemKey(event);
    const item = key === null ? undefined : items.get(key);
    const previous = item === undefined ? null : entries[item.last];
    // Keep the first occurrence in place so tools interleaved with commentary never reorder.
    const merged = item !== undefined && item.first !== item.last && previous !== null ? merge(previous, event) : null;
    if (merged !== null && item !== undefined) entries[item.last] = null;
    const index = entries.push(merged ?? event) - 1;
    if (key !== null) items.set(key, { first: item?.first ?? index, last: index });
  }
  return entries.filter(value => value !== null);
}

/** Join bounded pages, keeping raw deltas only for the overlapping transport-page cache. */
export function compactHistoryPages(pages: AgentHistoryPageDto[], compactDeltas = true): AgentHistoryPageDto[] {
  const result: AgentHistoryPageDto[] = [];
  const contents = (events: AgentEventEnvelope[]) => compactDeltas ? compactEvents(events) : events;
  for (const page of pages) {
    // Incoming pages are bounded and compaction only removes data. Only a join can exceed the limits.
    const current = { ...page, events: contents(page.events) };
    const previous = result.at(-1);
    const adjacent = previous !== undefined && previous.afterCursor !== null && previous.afterCursor === current.beforeCursor;
    if (adjacent) {
      const combined = contents([...previous.events, ...current.events]);
      if (fitsJoinedPage(combined, compactDeltas ? MAX_BYTES : LOG_PAGE_BYTES)) {
        result[result.length - 1] = {
          ...current,
          events: combined,
          firstSequence: previous.firstSequence ?? current.firstSequence,
          lastSequence: current.lastSequence ?? previous.lastSequence,
          beforeCursor: previous.beforeCursor,
          latestSequence: Math.max(previous.latestSequence, current.latestSequence),
        };
        continue;
      }
    }
    result.push(current);
  }
  return result;
}
