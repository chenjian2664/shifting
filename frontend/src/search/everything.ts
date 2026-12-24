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
import { useEffect, useState } from 'react';
import { matchesFilter, pendingPullKey, pullKey } from '../recent/focus';
import type { Bookmark, ComposerItemDto, ComposerItemKind, InAppBrowserTab, RecentItemType, RecentRowDto, RecentWebPage } from '../types';
import { host, typedWebAddress } from '../webAddress';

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

/** Reads only what Shifting has stored. A read that fails finds nothing and leaves the others. Empty text gives what you touched last. */
export async function findWork(text: string): Promise<RecentRowDto[]> {
  const none = (): RecentRowDto[] => [];
  if (text === '') return eachOnce(await window.bridge.searchRecent('', RECENT).catch(none));
  const pull = pullShortcut(text);
  const query = pull ? `#${pull.number}` : text;
  const [recent, ...stored] = await Promise.all([window.bridge.searchRecent(query, RECENT).catch(none),
    ...STORED.map(([kind, type]) => window.bridge.searchComposerItems(kind, query).then(items => items.map(item => storedRow(type, item))).catch(none))]);
  if (!pull) return mergeWork(text, recent, stored.flat());
  const named = [...recent, ...stored.flat()].filter(row => row.number === pull.number && row.repo?.toLowerCase() === pull.repo.toLowerCase());
  return named.length > 0 ? mergeWork(query, named, []) : [storedRow('PULL_REQUEST',
    { ref: '', title: `#${pull.number} in ${pull.repo}`, number: `#${pull.number}`, where: pull.repo, at: new Date().toISOString(), link: pull.url })];
}

/**
 * The work that matches the text, read once typing pauses. Until the answer is in, `ready` is false and the rows are the ones held that still
 * match. Null for no search.
 */
export function useWork(text: string | null): { rows: RecentRowDto[]; ready: boolean } {
  const [held, setHeld] = useState<{ text: string; rows: RecentRowDto[] } | null>(null);
  useEffect(() => {
    if (text === null) return;
    let current = true;
    const read = () => void findWork(text).then(rows => { if (current) setHeld({ text, rows }); });
    const timer = text === '' ? undefined : window.setTimeout(read, PAUSE_MS);
    if (text === '') read();
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [text]);
  if (text === null || held === null) return { rows: [], ready: false };
  if (held.text === text) return { rows: held.rows, ready: true };
  return { rows: held.rows.filter(row => matchesFilter(text, row.title, row.number, row.repo, row.subtitle)).slice(0, WORK), ready: false };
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

export type Found = PageMatch | GoMatch | WorkMatch;

/** One line of ⌘K: a heading starts its section. */
export type FoundRow = { heading: string | null; item: Found };

/**
 * ⌘K's rows. The first is what Return opens: the work the text numbers, or the open page it names, or else the best match in work.
 */
export function foundRows(text: string, work: RecentRowDto[], pages: PageMatch[]): FoundRow[] {
  const named = work.length > 0 && isNumbered(text, work[0]) ? undefined : pages.find(match => match.kind === 'page' && namesPage(text, match.tab));
  const go = goTo(text);
  const section = (heading: string, items: Found[]): FoundRow[] => items.map((item, index) => ({ heading: index === 0 ? heading : null, item }));
  return [
    ...(named ? [{ heading: null, item: named }] : []),
    ...section('Work', work.map(row => ({ kind: 'work', row }))),
    ...section('Web pages', pages.filter(match => match !== named)),
    ...(go ? [{ heading: null, item: go }] : []),
  ];
}

/** What tells one row from another while results come in. */
export function foundKey(item: Found): string {
  return item.kind === 'work' ? workKey(item.row) : item.kind === 'page' ? `page ${item.tab.id}` : item.kind === 'mark' ? `mark ${item.bookmark.id}`
    : item.kind === 'visit' ? `visit ${item.page.url}` : 'go';
}
