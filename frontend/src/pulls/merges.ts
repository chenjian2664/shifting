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
import { useSyncExternalStore } from 'react';
import { createListeners } from '../listeners';
import type { Bridge, MergeResultDto } from '../types';

type Named = { id: number; number: number };
type Pull = Named & { state: string | null; updatedAt: string | null; mergedAt?: string | null };
/** When it was merged, and the merge on its way. */
type Merge = { at: string | null; sent: Promise<MergeResultDto> | null };

/**
 * What this window knows of merges, by the pull request's row, whose id is the same on every page, in every list and through every account. The rows of
 * a repository that is no longer watched are deleted and their ids given out again, so its number belongs to it. A merge is final: whatever still says
 * open after it is an older answer.
 */
const memory = new WeakMap<Bridge, Map<string, Merge>>();
const keyOf = ({ id, number }: Named) => `${id}#${number}`;
const { subscribe, notify } = createListeners();
const DONE: MergeResultDto = { merged: true, sha: null, queued: false, autoMergeEnabled: false, localQueued: false, message: '' };

const find = (pull: Named): Merge | undefined => memory.get(globalThis.window?.bridge)?.get(keyOf(pull));

/** The same pull request, merged if it was since it was read. */
export function withMerge<T extends Pull>(pull: T): T {
  const at = find(pull)?.at;
  return at == null || pull.state === 'merged' ? pull : { ...pull, state: 'merged', mergedAt: at, updatedAt: Date.parse(pull.updatedAt ?? '') > Date.parse(at) ? pull.updatedAt : at };
}

/** `of` is `withMerge`, and `running` says whether a merge is on its way, whichever page asked for it. */
const read = () => ({ of: withMerge, running: (pull: Named) => find(pull)?.sent != null });
let now = read();

/** Another one after each change, so what was drawn with the last is drawn again. */
export const useMerges = () => useSyncExternalStore(subscribe, () => now, () => now);

function note(pull: Named, change: Partial<Merge>): void {
  const merges = memory.get(window.bridge) ?? new Map<string, Merge>();
  memory.set(window.bridge, merges);
  merges.set(keyOf(pull), { at: null, sent: null, ...find(pull), ...change });
  now = read();
  notify();
}

/** Every page, list and row that shows the pull request then says that it is merged. */
export function tellMerged(pull: Named, at: string | null = null): void {
  if (find(pull)?.at == null) note(pull, { at: at ?? new Date().toISOString() });
}

/** Sends a merge. Asked for on two pages it is sent once, and both hear how it went. When a page has read meanwhile that it is merged, no answer makes it a failure. */
export function sendMerge(pull: Named, send: () => Promise<MergeResultDto>): Promise<MergeResultDto> {
  const running = find(pull)?.sent;
  if (running != null) return running;
  const sent = send().catch(failure => { if (find(pull)?.at != null) return DONE; throw failure; })
    .then(result => { if (result.merged) tellMerged(pull); return result; })
    .finally(() => note(pull, { sent: null }));
  note(pull, { sent });
  return sent;
}
