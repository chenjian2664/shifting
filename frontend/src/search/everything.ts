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
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../errorMessage';
import { matchesFilter, pendingPullKey, pullKey } from '../recent/focus';
import type { Bookmark, ComposerItemDto, ComposerItemKind, InAppBrowserTab, RecentItemType, RecentRowDto, RecentWebPage } from '../types';
import { host, typedWebAddress } from '../webAddress';
import type { PlaceMatch } from './places';

export type PageMatch =
  | { kind: 'page'; tab: InAppBrowserTab }
  | { kind: 'mark'; bookmark: Bookmark }
  | { kind: 'visit'; page: RecentWebPage };
/** What the typed text itself opens: a Google search, or the address it is. */
export type GoMatch = { kind: 'go'; url: string; search: boolean };
export type WorkMatch = { kind: 'work'; row: RecentRowDto };
export type WebPages = { tabs: InAppBrowserTab[]; history: RecentWebPage[]; bookmarks: Bookmark[] };

const WORK = 5;
/** What the list shows before you type. */
const RECENT = 10;
const STORED: Array<[ComposerItemKind, RecentItemType]> = [['PR', 'PULL_REQUEST'], ['ISSUE', 'ISSUE'], ['JIRA', 'JIRA'], ['TASK', 'TASK']];
/** How long typing must pause before the backend is asked. */
const PAUSE_MS = 120;

const PULL_SHORTCUT = /^([\w.-]+)\/([\w.-]+)#([1-9]\d*)$/;

/** `owner/repo#123`: a github.com pull request, shown on Shifting's own page. */
export function pullShortcut(text: string): { kind: 'pull'; repo: string; number: number; url: string } | null {
  const match = PULL_SHORTCUT.exec(text.trim());
  if (!match) return null;
  const repo = `${match[1]}/${match[2]}`;
  return { kind: 'pull', repo, number: Number(match[3]), url: `https://github.com/${repo}/pull/${match[3]}` };
}

/** An item Shifting has stored, as Recent's rows are, so both look and open alike. It has no reason to be there, as one you touched has. */
function storedRow(type: RecentItemType, item: ComposerItemDto): RecentRowDto {
  const number = type === 'JIRA' || item.number === null ? null : Number(item.number.slice(1));
  const workspaceId = item.workspaceId ?? null;
  return {
    id: item.ref, type, number, title: item.title, workspaceId, mine: false, touchedAt: item.at, reason: 'READ', reasonLabel: '',
    itemKey: type === 'PULL_REQUEST' && number !== null ? pendingPullKey(item.where, number, workspaceId) : item.ref,
    repo: type === 'JIRA' ? null : item.where, subtitle: type === 'JIRA' ? item.number : null, htmlUrl: item.link ?? null, snippet: null, textId: null,
    pullRequest: type === 'PULL_REQUEST' && item.state ? { state: item.state, draft: item.state === 'draft', queued: false } : null,
  };
}

/** Found in the store rather than among what you touched lately. */
export const isStored = (row: RecentRowDto): boolean => row.reasonLabel === '';

/** One key for an item, whichever of the two reads found it. */
export function workKey(row: RecentRowDto): string {
  return (row.type === 'PULL_REQUEST' || row.type === 'ISSUE') && row.repo !== null && row.number !== null ? `${row.type} ${pullKey(row.repo, row.number)}` : row.itemKey;
}

function eachOnce(rows: RecentRowDto[]): RecentRowDto[] {
  const items = new Map<string, RecentRowDto>();
  for (const row of rows) if (!items.has(workKey(row))) items.set(workKey(row), row);
  return [...items.values()];
}

/** Whether the text is the item's number or Jira key. */
function isNumbered(text: string, row: RecentRowDto): boolean {
  const named = text.trim().replace(/^#/, '').toLowerCase();
  return named !== '' && (row.type === 'JIRA' ? row.subtitle?.split(' ')[0].toLowerCase() === named : String(row.number) === named);
}

/** The item the text numbers, then what you touched lately, best match first, then everything else stored, newest first; each item once. */
export function mergeWork(text: string, recent: RecentRowDto[], stored: RecentRowDto[]): RecentRowDto[] {
  const rows = eachOnce([...recent, ...stored.toSorted((a, b) => Date.parse(b.touchedAt) - Date.parse(a.touchedAt))]);
  return [...rows.filter(row => isNumbered(text, row)), ...rows.filter(row => !isNumbered(text, row))].slice(0, WORK);
}

/** Reads only what Shifting has stored. One read that fails finds nothing and leaves the others. Empty text gives what you touched last. */
export async function findWork(text: string): Promise<RecentRowDto[]> {
  if (text === '') return eachOnce(await window.bridge.searchRecent('', RECENT));
  const pull = pullShortcut(text);
  const query = pull ? `#${pull.number}` : text;
  const reads = await Promise.allSettled([window.bridge.searchRecent(query, RECENT),
    ...STORED.map(([kind, type]) => window.bridge.searchComposerItems(kind, query).then(items => items.map(item => storedRow(type, item))))]);
  const failed = reads.filter(read => read.status === 'rejected');
  if (!pull && failed.length === reads.length) throw failed[0].reason;
  const [recent, ...stored] = reads.map(read => read.status === 'fulfilled' ? read.value : []);
  if (!pull) return mergeWork(text, recent, stored.flat());
  const named = [...recent, ...stored.flat()].filter(row => row.number === pull.number && row.repo?.toLowerCase() === pull.repo.toLowerCase());
  return named.length > 0 ? mergeWork(query, named, []) : [storedRow('PULL_REQUEST',
    { ref: '', title: `#${pull.number} in ${pull.repo}`, number: `#${pull.number}`, where: pull.repo, at: new Date().toISOString(), link: pull.url })];
}

/** `ready` once `found`, or `error`, is the answer to what is asked now; until then it is the last one, to the text `answered`. */
type Answer<T> = { answered: string | null; found: T | null; error: string | null; ready: boolean; again: () => Promise<void> };

/** What `find` says about the text, asked once typing pauses. Null for no search. */
export function useAnswer<T>(text: string | null, find: (text: string) => Promise<T>): Answer<T> {
  const [held, setHeld] = useState<Pick<Answer<T>, 'answered' | 'found' | 'error'>>({ answered: null, found: null, error: null });
  const asked = useRef(text);
  asked.current = text;
  const again = useCallback(async () => {
    const answered = asked.current;
    if (answered === null) return;
    const answer = await find(answered).then(found => ({ answered, found, error: null }), (error: unknown) => ({ answered, found: null, error: errorMessage(error) }));
    if (asked.current === answered) setHeld(answer);
  }, [find]);
  useEffect(() => {
    if (text === null) return undefined;
    const timer = window.setTimeout(() => void again(), text === '' ? 0 : PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [again, text]);
  return { ...held, ready: text !== null && held.answered === text, again };
}

/** The work that matches the text. Until the answer is in, the rows are those of the last one that still match. */
export function useWork(text: string | null): Omit<Answer<never>, 'found'> & { rows: RecentRowDto[] } {
  const { found, ...answer } = useAnswer(text, findWork);
  const rows = text === null || found === null ? [] : answer.ready ? found
    : found.filter(row => matchesFilter(text, row.title, row.number, row.repo, row.subtitle)).slice(0, WORK);
  return { ...answer, rows };
}

/** The pages whose name or address holds every word: open ones, then bookmarks, then history, each address once and each kind up to its limit. */
export function findPages(text: string, { tabs, history, bookmarks }: WebPages, limits: { open: number; marks: number; visits: number }): PageMatch[] {
  if (text.trim() === '') return [];
  const seen = new Set<string>();
  const take = <T,>(items: T[], limit: number, name: (item: T) => string, address: (item: T) => string | undefined): T[] => {
    const found: T[] = [];
    for (const item of items) {
      if (found.length === limit) break;
      const url = address(item);
      if (!url || seen.has(url) || !matchesFilter(text, name(item), url)) continue;
      seen.add(url);
      found.push(item);
    }
    return found;
  };
  return [
    ...take(tabs, limits.open, tab => tab.name ?? tab.title, tab => tab.url).map(tab => ({ kind: 'page' as const, tab })),
    ...take(bookmarks, limits.marks, item => item.title, item => item.url).map(bookmark => ({ kind: 'mark' as const, bookmark })),
    ...take(history, limits.visits, page => page.title, page => page.url).map(page => ({ kind: 'visit' as const, page })),
  ];
}

/** The search or address the text is; null for text that is neither, such as another kind of link. */
export function goTo(text: string): GoMatch | null {
  try {
    const url = pullShortcut(text) ? `https://www.google.com/search?q=${encodeURIComponent(text.trim())}` : typedWebAddress(text);
    return { kind: 'go', url, search: url.startsWith('https://www.google.com/search?') };
  }
  catch { return null; }
}

/** Whether the text is the page's own name or its site's: `slack` for app.slack.com. */
function namesPage(text: string, tab: InAppBrowserTab): boolean {
  const named = text.trim().toLowerCase();
  return tab.name?.toLowerCase() === named || host(tab.url, true).toLowerCase().split('.').slice(0, -1).includes(named);
}

export type Found = PageMatch | GoMatch | WorkMatch | PlaceMatch;

/** One line of ⌘K: a heading starts its section. */
export type FoundRow = { heading: string | null; item: Found };

/**
 * ⌘K's rows. The first is what Return opens: the work the text numbers, or the open page it names, or the place whose name it begins, or
 * else the best match in work.
 */
export function foundRows(text: string, work: RecentRowDto[], pages: PageMatch[], places: PlaceMatch[]): FoundRow[] {
  const numbered = work.length > 0 && isNumbered(text, work[0]);
  const named = numbered ? undefined : pages.find(match => match.kind === 'page' && namesPage(text, match.tab));
  const go = goTo(text);
  const section = (heading: string, items: Found[]): FoundRow[] => items.map((item, index) => ({ heading: index === 0 ? heading : null, item }));
  const goPlaces = section('Go to', places), found = section('Work', work.map(row => ({ kind: 'work', row })));
  return [
    ...(named ? [{ heading: null, item: named }] : []),
    ...(numbered ? [...found, ...goPlaces] : [...goPlaces, ...found]),
    ...section('Web pages', pages.filter(match => match !== named)),
    ...(go ? [{ heading: null, item: go }] : []),
  ];
}

/** What tells one row from another while results come in. */
export function foundKey(item: Found): string {
  return item.kind === 'work' ? workKey(item.row) : item.kind === 'page' ? `page ${item.tab.id}` : item.kind === 'mark' ? `mark ${item.bookmark.id}`
    : item.kind === 'visit' ? `visit ${item.page.url}` : item.kind === 'place' ? `place ${'page' in item.to ? item.to.page : item.to.hash}` : 'go';
}
