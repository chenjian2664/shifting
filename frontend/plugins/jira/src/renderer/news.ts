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

import { shortDate } from '@shifting/ui/displayText';
import type { JiraChange, JiraUser } from '../contracts';
import { jiraPriorityLevel, type JiraPriorityLevel } from './presentation';

export type JiraSince = 'look' | 'today' | 'week';
export const SINCE: Record<JiraSince, string> = { look: 'since you last looked', today: 'today', week: 'in the past 7 days' };

export type JiraNewsKind = 'comment' | 'priority' | 'status' | 'assignee' | 'planning' | 'merged' | 'agent';
export const NEWS_KINDS: { id: JiraNewsKind; name: string }[] = [
  { id: 'agent', name: 'Agent asks' }, { id: 'comment', name: 'Comments' }, { id: 'priority', name: 'Priority' }, { id: 'status', name: 'Status' }, { id: 'assignee', name: 'Assignee' },
  { id: 'planning', name: 'Planning' }, { id: 'merged', name: 'Merged' },
];

const KIND_OF: Record<JiraChange['kind'], JiraNewsKind | null> = {
  COMMENT: 'comment', STATUS: 'status', PRIORITY: 'priority', ASSIGNEE: 'assignee', SPRINT: 'planning', DUE: 'planning', POINTS: 'planning', OTHER: null,
};
export const newsKind = (change: JiraChange): JiraNewsKind | null => KIND_OF[change.kind];

/** One change in words. The values stand apart, so an old and a new one are easy to compare. */
export type JiraChangeWords = { verb: string; from: string | null; to: string | null };
/** What one person did in one go: a comment, or the fields they changed together. */
export type JiraNewsLine = { key: string; kind: JiraNewsKind | null; by: JiraUser | null; at: string; words: string | null; parts: JiraChangeWords[]; change: JiraChange };

const LEVELS: JiraPriorityLevel[] = ['urgent', 'high', 'medium', 'low', 'lowest'];
const day = (value: string | null) => value === null ? null : /^\d{4}-\d{2}-\d{2}/.test(value) ? shortDate(value.slice(0, 10)) : value;

export function changeWords({ kind, field, from, to }: JiraChange): JiraChangeWords {
  const name = (field ?? 'ticket').toLowerCase();
  switch (kind) {
    case 'COMMENT': return { verb: 'commented', from: null, to: null };
    case 'STATUS': return { verb: 'moved it', from, to };
    case 'PRIORITY': {
      const [before, after] = [from, to].map(value => value === null ? -1 : LEVELS.indexOf(jiraPriorityLevel(value)));
      return { verb: to === null ? 'cleared the priority' : before < 0 || after < 0 || before === after ? 'changed the priority' : after < before ? 'raised the priority' : 'lowered the priority', from, to };
    }
    case 'ASSIGNEE': return to === null ? { verb: 'took it from', from: null, to: from } : from === null ? { verb: 'gave it to', from, to } : { verb: 'changed the assignee', from, to };
    case 'SPRINT': return to === null ? { verb: 'took it out of', from: null, to: from } : { verb: 'added it to', from: null, to };
    case 'DUE': return to === null ? { verb: 'cleared the due date', from: null, to: null } : { verb: 'set the due date to', from: null, to: day(to) };
    case 'POINTS': return to === null ? { verb: 'cleared the points', from: null, to: null } : { verb: 'set the points to', from: null, to };
    default:
      if (name === 'summary') return { verb: 'renamed it to', from: null, to };
      if (name === 'attachment') return to === null ? { verb: 'removed the file', from: null, to: from } : { verb: 'attached', from: null, to };
      if (name === 'link') return { verb: to === null ? 'removed a link:' : 'linked it:', from: null, to: to ?? from };
      if (from === null && to === null) return { verb: `edited the ${name}`, from, to };
      return to === null ? { verb: `cleared the ${name}`, from: null, to: null } : { verb: `set the ${name} to`, from: null, to };
  }
}

const TOGETHER_MS = 60 * 60 * 1000;

/** The changes as lines, newest first: what one person changed within the hour reads as one, and a comment stands alone. */
export function newsLines(changes: readonly JiraChange[]): JiraNewsLine[] {
  const lines: JiraNewsLine[] = [];
  for (const change of [...changes].sort((left, right) => Date.parse(right.at) - Date.parse(left.at))) {
    const last = lines.at(-1);
    if (change.kind !== 'COMMENT' && last !== undefined && last.parts.length > 0 && last.by?.accountId === change.actor?.accountId && Date.parse(last.at) - Date.parse(change.at) < TOGETHER_MS) {
      last.parts.push(changeWords(change));
      continue;
    }
    lines.push({ key: change.id, kind: newsKind(change), by: change.actor, at: change.at, change, words: change.kind === 'COMMENT' ? change.text ?? '' : null, parts: change.kind === 'COMMENT' ? [] : [changeWords(change)] });
  }
  return lines;
}

/** When a time filter starts; the viewer's last look differs for each ticket. */
export function sinceWhen(since: JiraSince, lookedAt: string, now = new Date()): number {
  return since === 'look' ? Date.parse(lookedAt) : since === 'today' ? new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() : now.getTime() - 7 * 86_400_000;
}

/** What other people changed since then, leaving out edits that only the ticket itself shows. */
export function recentChanges(changes: readonly JiraChange[], from: number, viewer: string | null): JiraChange[] {
  return changes.filter(change => newsKind(change) !== null && Date.parse(change.at) > from && (viewer === null || change.actor?.accountId !== viewer));
}
