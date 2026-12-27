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

import '../../index.css';
import { flushSync } from 'react-dom';
import { assert, button, changeInput, element, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { ComposerItemDto, ComposerItemKind, InAppBrowserTab, RecentRowDto, RecentWebPage, RecentWordHitDto, WorkspaceDto } from '../../types';
import { railPlaces } from '../../RailPlaces';
import RecentPalette from '../RecentPalette';

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const DAY = 24;

const tab = (id: string, url: string, title: string, changes: Partial<InAppBrowserTab> = {}): InAppBrowserTab => ({
  id, url, title, name: null, favicon: null, pinned: false, canGoBack: false, canGoForward: false, loading: false, error: null,
  audible: false, muted: false, spaceId: 'default', type: 'plain', history: false, zoom: 1, ...changes,
});
const TABS = [tab('docs', 'https://docs.example.com/retry', 'Retry and backoff guide'), tab('chat', 'https://app.slack.com/client/T1/C1', 'general - Example team - Slack'),
  tab('secret', 'https://private.example.com/retry', 'Private retry page', { private: true })];
const VISITS: RecentWebPage[] = [
  { url: 'https://ci.example.com/builds/5512', title: 'Build 5512: retry-uploads', favicon: null, spaceId: 'personal', visitedAt: ago(3 * DAY) },
];
const recent = (changes: Partial<RecentRowDto>): RecentRowDto => ({
  id: 'recent-1', type: 'PULL_REQUEST', itemKey: 'pr:1', number: 4182, title: 'Retry failed uploads with a longer wait', repo: 'owner/repo', workspaceId: 'ws1', mine: false,
  touchedAt: ago(2), reason: 'APPROVED', reasonLabel: 'Approved', htmlUrl: 'https://github.com/owner/repo/pull/4182', subtitle: null, snippet: null, textId: null,
  pullRequest: { state: 'open', draft: false, queued: false }, ...changes,
});
const RECENT = [recent({}), recent({ id: 'recent-2', type: 'TASK', itemKey: 'task:1', number: null, title: 'Fix the retry test that fails on slow machines', touchedAt: ago(DAY),
  reason: 'PROMPTED', reasonLabel: 'You prompted', htmlUrl: null, pullRequest: null })];
const item = (ref: string, title: string, number: string | null, days: number, changes: Partial<ComposerItemDto> = {}): ComposerItemDto =>
  ({ ref, title, number, where: 'owner/repo', at: ago(days * DAY), workspaceId: 'ws1', ...changes });
const STORED: Record<ComposerItemKind, ComposerItemDto[]> = {
  PR: [item('pr:owner/repo#4182', 'Retry failed uploads with a longer wait', '#4182', 0, { state: 'open' }),
    item('pr:owner/repo#3067', 'Stop retrying after a refused sign-in', '#3067', 150, { state: 'merged', link: 'https://github.com/owner/repo/pull/3067' })],
  ISSUE: [item('issue:ws1:owner/repo#2750', 'Add a setting for how often to retry', '#2750', 400), item('issue:ws2:owner/other-repo#911', 'Retries ignore the time limit', '#911', 210, { where: 'owner/other-repo' })],
  JIRA: [], WORK: [], TASK: [],
};

const PLACES = railPlaces({ githubConnected: true, jiraConnected: false, googleConnected: false });
const WORKSPACE = { id: 'ws1', name: 'owner/repo', monitoredOwner: 'owner', monitoredRepo: 'repo', hostingServer: { provider: 'GITHUB' } } as WorkspaceDto;

const hit = (id: string, sentence: string): RecentWordHitDto => ({ id, kind: 'COMMENT', kindLabel: 'comment', type: 'PULL_REQUEST', itemKey: 'pr:1', title: 'Retry failed uploads', repo: 'owner/repo',
  number: 4182, workspaceId: 'ws1', writtenAt: ago(3), sentence, body: sentence, highlights: [], neverPosted: false, htmlUrl: null });
const WORDS = [hit('w1', 'Please retry once'), hit('w2', 'The limit is too low')];

function open(hold = false) {
  const { root, dispose } = createFixtureRoot();
  const asked: string[] = [];
  const actions: string[] = [];
  let release: () => void = () => {};
  let fails = false;
  const held = hold ? new Promise<void>(resolve => { release = resolve; }) : Promise.resolve();
  const matching = <T extends { title: string }>(rows: T[], text: string) => rows.filter(row => row.title.toLowerCase().includes(text));
  const bridge = {
    fetchRecentChanges: async () => [],
    getRecentWebPages: async () => VISITS,
    listBookmarks: async () => ({ items: [], lastFolder: null }),
    listWorkspaces: async () => [WORKSPACE],
    searchRecent: async text => {
      if (text === '') return RECENT;
      asked.push(text);
      await held;
      if (fails) throw new Error('The service does not answer');
      return matching(RECENT, text);
    },
    searchComposerItems: async (kind, text) => { await held; if (fails) throw new Error('The service does not answer'); return matching(STORED[kind], text); },
    searchRecentWords: async text => { await held; if (fails) throw new Error('The service does not answer'); return WORDS.filter(({ sentence }) => sentence.includes(text)); },
  } satisfies Partial<Window['bridge']>;
  Object.defineProperty(window, 'bridge', { value: bridge, configurable: true });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { actions.push(`copy ${text}`); } } });
  flushSync(() => root.render(<RecentPalette tabs={TABS} places={PLACES} onOpenPlace={({ to }) => actions.push(`place ${'page' in to ? to.page : to.hash}`)} onClose={() => actions.push('close')} onOpenRow={row => actions.push(`work ${row.itemKey}`)}
    onOpenPage={page => actions.push(page.kind === 'page' ? `page ${page.tab.id}` : page.kind === 'visit' ? `visit ${page.page.url} in ${page.page.spaceId}` : page.kind === 'go' ? `go ${page.url}` : 'mark')}
    onOpenWordHit={word => actions.push(`word ${word.id}`)} />));
  const input = element<HTMLInputElement>('.rc-palette__input');
  return {
    actions, asked, dispose, release: () => release(), fail: (next: boolean) => { fails = next; },
    type: (text: string) => changeInput(input, text),
    key: async (key: string, changes: KeyboardEventInit = {}) => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...changes }));
      await settle();
    },
    titles: () => [...document.querySelectorAll('.rc-item__title')].map(node => node.textContent),
    headings: () => [...document.querySelectorAll('.rc-group')].map(node => node.textContent),
    active: () => document.querySelector('.rc-item.is-active .rc-item__title')?.textContent,
  };
}

const FOUND = ['Retry failed uploads with a longer wait', 'Fix the retry test that fails on slow machines', 'Stop retrying after a refused sign-in', 'Retries ignore the time limit',
  'Add a setting for how often to retry', 'Retry and backoff guide', 'Build 5512: retry-uploads', 'Search Google for “retr”'];

/** Leaves ⌘K open on what `text` finds, for a picture of it. */
export async function show(text: string): Promise<void> {
  const view = open();
  view.type(text);
  await until(() => view.titles().at(-1)?.includes(text) === true && view.asked.length > 0, 'The results show');
  await new Promise(resolve => window.setTimeout(resolve, 300));
}

export const run = () => runScenarios(Object.entries({
  'finds stored work, web pages and Google in one list': async () => {
    const view = open();
    try {
      await until(() => view.titles().length === 4, 'Recent work shows before you type');
      assert(view.headings().at(-1) === 'Open pages' && !view.titles().includes('Private retry page'), `Open pages follow it, without private ones: ${view.headings().join()}`);
      for (const text of ['r', 're', 'ret', 'retr']) view.type(text);
      await until(() => view.titles().join() === FOUND.join(), `Work leads, then pages, then the search: ${view.titles().join(' | ')}`);
      assert(view.headings().join() === 'Work,Web pages', `Each section has its heading: ${view.headings().join()}`);
      assert(view.asked.join() === 'retr', `The backend is asked once typing pauses: ${view.asked.join()}`);
      assert(element('[aria-label="Merged pull request"]') !== null, 'An old pull request shows its state');
      await view.key('Enter');
      await view.key('ArrowDown');
      await view.key('ArrowDown');
      await view.key('Enter');
      assert(view.actions.join() === 'work pr:1,work pr:ws1:owner/repo#3067', `Return opens the marked row: ${view.actions.join()}`);
    }
    finally { view.dispose(); }
  },
  'opens a page where its sign-in is, and copies its link': async () => {
    const view = open();
    try {
      view.type('retr');
      await until(() => view.titles().length === FOUND.length, 'The results show');
      await view.key('ArrowUp');
      await view.key('Enter');
      await view.key('ArrowUp');
      await view.key('Enter');
      await view.key('c', { metaKey: true });
      await view.key('ArrowUp');
      await view.key('Enter');
      assert(view.actions.join() === ['go https://www.google.com/search?q=retr', 'visit https://ci.example.com/builds/5512 in personal', 'copy https://ci.example.com/builds/5512', 'close',
        'page docs'].join(), `Each row acts as what it is: ${view.actions.join()}`);
    }
    finally { view.dispose(); }
  },
  'keeps a fast Return on this Mac and the marked row in place while work loads': async () => {
    const view = open(true);
    try {
      await until(() => view.titles().length === 4, 'Recent work shows before you type');
      view.type('limit');
      await until(() => view.titles().join() === 'Search Google for “limit”', `Only the search matches so far: ${view.titles().join(' | ')}`);
      await view.key('Enter');
      assert(view.actions.length === 0, 'Return waits for the work');
      const mark = () => document.querySelector('.rc-palette__mark [aria-label="Searching"]');
      assert(mark() === null, 'without a sign at first');
      await until(() => mark() !== null, 'and with a spinner once that takes a while');
      view.type('ret');
      await settle();
      assert(mark() === null, 'which a letter puts back');
      await until(() => view.titles().includes('Retry and backoff guide'), 'Web pages show at once');
      assert(view.titles()[0] === 'Retry failed uploads with a longer wait', 'What was already shown and still matches stays');
      for (let step = 0; step < 2; step++) await view.key('ArrowDown');
      assert(view.active() === 'Retry and backoff guide', `The arrows reach the page: ${view.active()}`);
      await until(() => view.asked.includes('ret'), 'The work is asked for');
      view.release();
      await until(() => view.titles().length === FOUND.length, 'The work arrives');
      assert(view.active() === 'Retry and backoff guide', `The marked row stays marked: ${view.active()}`);
      assert(view.actions.length === 0, `The Return before the last letters opens nothing: ${view.actions.join()}`);
    }
    finally { view.dispose(); }
  },
  'opens what a fast Return meant once its answer is in': async () => {
    /** Types and presses Return before the answer, does something else, then lets the answer in. */
    const fast = async (text: string, meanwhile: (view: ReturnType<typeof open>) => Promise<void> | void = () => {}, words = false) => {
      const view = open(true);
      try {
        await until(() => view.titles().length === 4, 'Recent work shows before you type');
        if (words) { button('Words').click(); await settle(); }
        view.type(text);
        await view.key('Enter');
        await meanwhile(view);
        await new Promise(resolve => window.setTimeout(resolve, 200));
        assert(view.actions.length === 0, `Nothing opens before the answer to “${text}”: ${view.actions.join()}`);
        view.release();
        await new Promise(resolve => window.setTimeout(resolve, 200));
        return { opened: view.actions.join(), active: view.active() };
      }
      finally { view.dispose(); }
    };
    const opens = async (wanted: string, ...of: Parameters<typeof fast>) => { const { opened } = await fast(...of); assert(opened === wanted, `“${of[0]}” opens ${opened}, not ${wanted}`); };
    await opens('work pr:1', 'retr');
    await opens('go https://docs.example.com/new', 'docs.example.com/new');
    await opens('word w2', 'limit', undefined, true);
    const nowhere = await fast('nothing like it');
    assert(nowhere.opened === '' && nowhere.active === 'Search Google for “nothing like it”', `Words nothing here matches do not go to Google by themselves: ${nowhere.opened} ${nowhere.active}`);
    await opens('', 'retr', view => view.key('ArrowDown'));
    await opens('', 'retr', () => { element('.rc-item').dispatchEvent(new MouseEvent('mousemove', { bubbles: true })); });
    await opens('', 'retr', view => { view.type('retry'); view.type('retr'); });
    await opens('page docs', 'retr', async view => { await view.key('ArrowDown'); await view.key('ArrowDown'); assert(view.active() === 'Retry and backoff guide', 'A row is marked'); await view.key('Enter'); });
  },
  'says that a search failed, and searches again': async () => {
    const view = open();
    try {
      await until(() => view.titles().length === 4, 'Recent work shows before you type');
      view.fail(true);
      const failure = () => document.querySelector('.rc-palette [role="alert"]')?.textContent ?? '';
      view.type('retr');
      await until(() => failure().startsWith('Couldn’t search your workThe service does not answer'), 'It says so');
      assert(view.titles().join() === ['Retry and backoff guide', 'Build 5512: retry-uploads', 'Search Google for “retr”'].join(), `The web pages stay: ${view.titles().join(' | ')}`);
      view.fail(false);
      button('Try again').click();
      await until(() => view.titles().join() === FOUND.join() && failure() === '', 'The work is there after another try');
      button('Words').click();
      view.fail(true); view.type('limit');
      await until(() => failure().startsWith('Couldn’t search what you wrote'), 'The words say so too');
      assert(document.querySelector('.rc-palette__empty') === null, 'and are not called empty');
      view.fail(false); view.type('retry onc');
      await until(() => view.titles().length === 0 && document.querySelectorAll('.rc-word__sentence').length === 1, 'Typing on searches again');
      view.type('nowhere');
      await until(() => document.querySelector('.rc-palette__empty')?.textContent === 'Nothing you wrote matches “nowhere”', 'Nothing found is said once it is known');
    }
    finally { view.dispose(); }
  },
  'opens the site you name, and an address you type': async () => {
    const view = open();
    try {
      view.type('slack');
      await until(() => view.asked.includes('slack') && view.titles()[0] === 'general - Example team - Slack', 'The open page of that site leads');
      await settle();
      await view.key('Enter');
      view.type('docs.example.com/new');
      await until(() => view.titles().join() === 'Go to docs.example.com' && view.asked.includes('docs.example.com/new'), `An address offers itself: ${view.titles().join(' | ')}`);
      await settle();
      await view.key('Enter');
      assert(view.actions.join() === 'page chat,go https://docs.example.com/new', `Return opens them: ${view.actions.join()}`);
    }
    finally { view.dispose(); }
  },
}));
