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
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InAppBrowserTab, RecentRowDto } from '../types';
import { findPages, findWork, foundKey, foundRows, goTo, mergeWork } from './everything';
import type { PlaceMatch } from './places';

const row = (number: number, changes: Partial<RecentRowDto> = {}): RecentRowDto => ({
  id: `row-${number}`, type: 'PULL_REQUEST', itemKey: `pr:${number}`, number, title: `Change ${number}`, repo: 'owner/repo', workspaceId: 'ws1', mine: false,
  touchedAt: '2026-01-10T09:00:00Z', reason: 'READ', reasonLabel: 'Read', htmlUrl: null, subtitle: null, snippet: null, textId: null, pullRequest: null, ...changes,
});
const stored = (number: number, at: string, changes: Partial<RecentRowDto> = {}) => row(number, { id: `stored-${number}`, touchedAt: at, reasonLabel: '', ...changes });
const tab = (id: string, url: string, title: string, changes: Partial<InAppBrowserTab> = {}): InAppBrowserTab => ({
  id, url, title, name: null, favicon: null, pinned: false, canGoBack: false, canGoForward: false, loading: false, error: null,
  audible: false, muted: false, spaceId: 'default', type: 'plain', history: false, zoom: 1, ...changes,
});
const LIMITS = { open: 5, marks: 5, visits: 5 };
const order = (text: string, work: RecentRowDto[], tabs: InAppBrowserTab[], places: PlaceMatch[] = []) =>
  foundRows(text, work, findPages(text, { tabs, history: [], bookmarks: [] }, LIMITS), places).map(({ heading, item }) => `${heading === null ? '' : `${heading}: `}${foundKey(item)}`);

describe('mergeWork', () => {
  it('puts what you touched first, then everything else newest first, each item once and five in all', () => {
    const recent = [row(3), row(9)];
    const found = mergeWork('change', recent, [stored(1, '2025-01-01T00:00:00Z'), stored(3, '2026-01-09T00:00:00Z', { repo: 'Owner/Repo' }), stored(5, '2025-12-01T00:00:00Z'),
      stored(7, '2025-06-01T00:00:00Z'), stored(8, '2024-01-01T00:00:00Z')]);
    expect(found.map(item => item.id)).toEqual(['row-3', 'row-9', 'stored-5', 'stored-7', 'stored-1']);
  });

  it('leads with the number or Jira key you typed, wherever it was found', () => {
    const old = stored(4182, '2020-01-01T00:00:00Z');
    for (const text of ['4182', '#4182']) expect(mergeWork(text, [row(41820)], [stored(41821, '2026-01-01T00:00:00Z'), old])[0]).toBe(old);
    const ticket = stored(0, '2020-01-01T00:00:00Z', { type: 'JIRA', number: null, repo: null, subtitle: 'DEMO-7', itemKey: 'jira:cloud:7' });
    expect(mergeWork('demo-7', [row(1, { title: 'After DEMO-7' })], [ticket])[0]).toBe(ticket);
  });

  it('keeps a pull request and an issue apart when their numbers match', () => {
    expect(mergeWork('12', [row(12)], [stored(12, '2026-01-01T00:00:00Z', { type: 'ISSUE' })])).toHaveLength(2);
  });
});

describe('findWork', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('keeps what the other reads find when one fails, as an older host does for tasks', async () => {
    const item = { ref: 'pr:owner/repo#5', title: 'Change 5', number: '#5', where: 'owner/repo', at: '2025-12-01T00:00:00Z' };
    vi.stubGlobal('window', { bridge: {
      searchRecent: async () => [row(3)],
      searchComposerItems: async (kind: string) => { if (kind === 'TASK') throw new Error('Unknown kind'); return kind === 'PR' ? [item] : []; },
    } });
    expect((await findWork('change')).map(found => found.id)).toEqual(['row-3', 'pr:owner/repo#5']);
  });

  it('fails when nothing could be read, but still offers the pull request an address shortcut names', async () => {
    const fails = async () => { throw new Error('The service does not answer'); };
    vi.stubGlobal('window', { bridge: { searchRecent: fails, searchComposerItems: fails } });
    await expect(findWork('change')).rejects.toThrow('The service does not answer');
    await expect(findWork('')).rejects.toThrow('The service does not answer');
    expect(await findWork('owner/repo#7')).toMatchObject([{ number: 7 }]);
  });

  it('finds the pull request an address shortcut names, stored or not', async () => {
    vi.stubGlobal('window', { bridge: { searchRecent: async () => [row(7, { repo: 'owner/other' })], searchComposerItems: async () => [] } });
    expect(await findWork('owner/repo#7')).toMatchObject([{ type: 'PULL_REQUEST', repo: 'owner/repo', number: 7, htmlUrl: 'https://github.com/owner/repo/pull/7' }]);
    expect((await findWork('owner/other#7')).map(found => found.id)).toEqual(['row-7']);
  });
});

describe('foundRows', () => {
  const slack = tab('slack', 'https://app.slack.com/client/T1/C1', 'general - Example team - Slack');
  const limits = tab('docs', 'https://docs.example.com/limits', 'Slack message limits');

  it('leads with the open page the text names, and otherwise with the best match in work', () => {
    const work = [row(1, { title: 'Show Slack threads in one card' })];
    expect(order('slack', work, [limits, slack])).toEqual(['page slack', 'Work: PULL_REQUEST owner/repo#1', 'Web pages: page docs', 'go']);
    expect(order('slack message', work, [limits, slack])[0]).toBe('Work: PULL_REQUEST owner/repo#1');
    expect(order('chat', work, [limits, tab('named', 'https://app.slack.com/', 'general', { name: 'Chat' })])[0]).toBe('page named');
    // A top-level domain is no name of a site.
    expect(order('com', work, [limits])[0]).toBe('Work: PULL_REQUEST owner/repo#1');
  });

  it('leads with a typed number over a page of that name', () => {
    expect(order('4182', [row(4182)], [tab('build', 'https://4182.example.com/', 'Build')])[0]).toBe('Work: PULL_REQUEST owner/repo#4182');
  });

  it('puts the places it names over work, but under a page of exactly that name and a typed number', () => {
    const place: PlaceMatch = { kind: 'place', label: 'Slack', icon: null, note: 'Settings', to: { hash: '#/settings/integrations/slack' } }, goes = 'Go to: place #/settings/integrations/slack';
    expect(order('sla', [row(1)], [], [place])).toEqual([goes, 'Work: PULL_REQUEST owner/repo#1', 'go']);
    expect(order('slack', [row(1)], [slack], [place]).slice(0, 2)).toEqual(['page slack', goes]);
    expect(order('4182', [row(4182)], [], [place]).slice(0, 2)).toEqual(['Work: PULL_REQUEST owner/repo#4182', goes]);
  });

  it('ends with the search or address the text is, and leaves out text that is neither', () => {
    expect(goTo('retry uploads')).toEqual({ kind: 'go', url: 'https://www.google.com/search?q=retry%20uploads', search: true });
    expect(goTo('example.com/a')).toEqual({ kind: 'go', url: 'https://example.com/a', search: false });
    expect(order('ftp://example.com', [], [])).toEqual([]);
  });
});
