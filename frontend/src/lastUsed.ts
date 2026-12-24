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
import { useCallback, useEffect, useRef } from 'react';
import { refLabel } from './assistant/model';
import type { ZoomedReference } from './githubReference';
import { seen } from './screenHistory';
import type { InAppBrowserTab, RecentItemType, RecentRowDto } from './types';

/** What a page says about the work it shows, which names that work in ⌃Tab's list once another page is in front. */
type UsedName = Pick<RecentRowDto, 'type' | 'title'> & Partial<RecentRowDto>;

const names = new Map<string, UsedName>();

/** Names the work a page shows, by the ref `screenRef` gives it. Null while the page has nothing to show yet. */
export function useUsedName(ref: string | null, name: UsedName): void {
  useEffect(() => { if (ref !== null) names.set(ref, name); });
}

/** Work on screen: its ref, and what brings it back, which is what opened it over the route or else the route. */
export type UsedWork = { ref: string; target: ZoomedReference | null; hash: string };

/** One row of ⌃Tab's list. `here` is what is on screen now. */
export type UsedThing = { key: string; here: boolean; at: string } & ({ kind: 'page'; tab: InAppBrowserTab } | { kind: 'work'; work: UsedWork; row: RecentRowDto });

/** How many things the list holds. */
const LIMIT = 9;
const TYPES: Record<string, { type: RecentItemType; label?: string }> = {
  pr: { type: 'PULL_REQUEST' }, issue: { type: 'ISSUE' }, jira: { type: 'JIRA' }, task: { type: 'TASK', label: 'Task' },
  review: { type: 'TASK', label: 'Review' }, cherry: { type: 'TASK', label: 'Backport' }, work: { type: 'TASK', label: 'Work item' },
};
const typeOf = (ref: string) => TYPES[ref.slice(0, ref.indexOf(':'))];

/** The work as ⌘K's rows show it, by its page's own words, or by its number when it was left before its page had any. */
function rowOf({ ref, target }: UsedWork, at: string): RecentRowDto {
  const { type, label = '' } = typeOf(ref);
  const repo = target !== null && 'repo' in target ? target.repo : null;
  return {
    id: ref, itemKey: ref, type, title: label || refLabel(ref), number: null, repo, workspaceId: null, mine: false, touchedAt: at, reason: 'READ', reasonLabel: label,
    htmlUrl: null, subtitle: null, snippet: null, textId: null, pullRequest: null, ...names.get(ref),
  };
}

/** What was used last, first; what is on screen comes before the rest, and a closed web page is left out. */
export function usedThings(used: Map<string, { at: number; work: UsedWork | null }>, onScreen: ReadonlySet<string>, tabs: InAppBrowserTab[]): UsedThing[] {
  const things = [...used].reverse().flatMap(([key, { at, work }]): UsedThing[] => {
    const here = onScreen.has(key);
    const when = new Date(at).toISOString();
    if (work !== null) return [{ key, here, at: when, kind: 'work', work, row: rowOf(work, when) }];
    const tab = tabs.find(each => each.id === key);
    return tab === undefined || tab.url === '' ? [] : [{ key, here, at: when, kind: 'page', tab }];
  });
  return [...things.filter(thing => thing.here), ...things.filter(thing => !thing.here)].slice(0, LIMIT);
}

/** Remembers what was on screen, work and web pages alike, until Shifting closes. `work` and `web` are what is there now. */
export function useUsedLast({ work, web, tabs }: { work: UsedWork | null; web: string | null; tabs: InAppBrowserTab[] }): () => UsedThing[] {
  const used = useRef(new Map<string, { at: number; work: UsedWork | null }>());
  const latest = useRef({ work, web, tabs });
  latest.current = { work, web, tabs };
  const ref = work !== null && typeOf(work.ref) !== undefined ? work.ref : null;
  const touch = (key: string | null, of: () => UsedWork | null) => {
    if (key === null) return;
    used.current.delete(key);
    used.current.set(key, { at: Date.now(), work: of() });
    // Its time is when it was last on screen, not when it came there.
    return () => { const left = used.current.get(key); if (left !== undefined) left.at = Date.now(); };
  };
  useEffect(() => touch(ref, () => {
    const now = latest.current.work;
    return now === null ? null : { ...now, target: now.target === null ? null : seen(now.target) };
  }), [ref]);
  useEffect(() => touch(web, () => null), [web]);
  return useCallback(() => usedThings(used.current, new Set([latest.current.work?.ref, latest.current.web].filter(key => key != null)), latest.current.tabs), []);
}
