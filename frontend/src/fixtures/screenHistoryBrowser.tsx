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
import { flushSync } from 'react-dom';
import { applyChat, NO_CHAT } from '@shifting/remote/contracts';
import { prDetail } from '../pulls/fixtures/pullRequest';
import { EMPTY_TIMELINE_PAYLOAD } from '../pulls/model';
import { zoomReference } from '../githubReference';
import { openWorkListApp } from './workListApp';
import { assert, button, changeInput, element, settle, until } from './harness';
import '../index.css';

const cards = () => [...document.querySelectorAll<HTMLElement>('.zoom-card')].filter(card => card.checkVisibility());
const numberOf = (card: HTMLElement) => /#(\d+)$/.exec(card.closest('[aria-label*="#"]')?.ariaLabel ?? '')?.[1] ?? card.ariaLabel;
const windowButton = (label: 'Back' | 'Forward') => element<HTMLButtonElement>(`.window-bar [aria-label="${label}"]`);
const press = (key: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

/** Everything that opens is a step of one history: Back and Forward go through pages, cards, places and web pages alike. */
export async function run(): Promise<{ name: string }[]> {
  let openChat: (id: string) => void = () => {};
  const state = applyChat(NO_CHAT, { kind: 'conversation', id: 'talk', status: 'open', muted: false, pinned: false, unread: 0, mentions: 0,
    members: [{ github: { id: 10, login: 'sam-example' } }, { github: { id: 11, login: 'lee-example' } }] });
  const app = openWorkListApp({ getChat: async () => ({ number: 1, state }), onOpenChat: listener => { openChat = listener; return () => {}; } });
  const { repo, workspace, webPages, openPin } = app;
  const passed: { name: string }[] = [];
  /** What is on screen: the route, the page over it, the cards over that and the web page in front. */
  const look = () => {
    const shown = cards();
    const page = shown.find(card => card.classList.contains('is-page'));
    const floating = shown.filter(card => card !== page).map(numberOf);
    const web = document.querySelector('.inapp-browser') === null ? null : webPages.active();
    return [window.location.hash.slice(2), page && `page ${numberOf(page)}`, ...floating.map(name => `card ${name}`), web && `${web} ${webPages.stepOf(web)}`].filter(Boolean).join(' · ');
  };
  const shows = async (expected: string, why: string) => {
    for (let frame = 0; frame < 120 && look() !== expected; frame++) await settle();
    // The app draws what its web pages report one frame later, and what must stay has to be there then too.
    await settle();
    assert(look() === expected, `${why}: expected "${expected}", got "${look()}"`);
  };
  const go = async (hash: string) => { window.location.hash = hash; await settle(); };
  const card = (number: number) => zoomReference({ kind: 'pull', repo, number, workspaceId: workspace.id });
  const back = () => windowButton('Back').click();
  const forward = () => windowButton('Forward').click();
  const ready = async (canGoBack: boolean, canGoForward: boolean, why: string) => {
    await until(() => windowButton('Back').disabled === !canGoBack && windowButton('Forward').disabled === !canGoForward, why);
  };
  try {
    await until(() => document.querySelector('.rc-page h1') !== null && document.querySelector('section[aria-label="Pinned"]') !== null, 'The app opens on Recent');
    await ready(false, false, 'There is nothing to go back to at first');

    openPin(7); await shows('recent · page 7', 'A row opens its page');
    openPin(8); await shows('recent · page 8', 'Another row opens another');
    back(); await shows('recent · page 7', 'Back returns to the page before it');
    await ready(true, true, 'Both ways are open in the middle');
    back(); await shows('recent', 'Back again returns to the place under both');
    await ready(false, true, 'Back ends where the app opened');
    forward(); await shows('recent · page 7', 'Forward opens the first page again');
    forward(); await shows('recent · page 8', 'Forward opens the second again');
    openPin(8); await settle();
    back(); await shows('recent · page 7', 'Opening what is already open is no step');
    await go('#/calendar'); await shows('calendar', 'A place takes the page away');
    back(); await shows('recent · page 7', 'Back returns to the page over its own place');
    press('[', { metaKey: true }); press('[', { metaKey: true }); await shows('recent', 'The shortcut goes back too, and stops at the first step');
    press(']', { metaKey: true }); press(']', { metaKey: true }); await shows('calendar', 'Two quick presses go two steps');
    passed.push({ name: 'pages and places' });

    await go('#/recent'); await shows('recent', 'Recent opens');
    openPin(9); await shows('recent · page 9', 'An issue opens');
    card(7); await shows('recent · page 9 · card 7', 'A link opens a card over it');
    card(8); await shows('recent · page 9 · card 7 · card 8', 'A link in the card opens another');
    press('Escape'); await shows('recent · page 9 · card 7', 'Escape closes the top card');
    await ready(true, true, 'Closing a card is a step back');
    forward(); await shows('recent · page 9 · card 7 · card 8', 'Forward opens it again');
    press('Escape'); await settle(); press('Escape'); await shows('recent · page 9', 'Two quick Escapes close both cards');
    await settle(); await shows('recent · page 9', 'Neither card comes back');
    back(); await shows('recent', 'Back leaves the page');
    forward(); forward(); forward(); await shows('recent · page 9 · card 7 · card 8', 'Forward goes all the way back up');
    openPin(7); await shows('recent · page 7', 'A row replaces the page and its cards');
    back(); await shows('recent · page 9 · card 7 · card 8', 'Back brings the page back with its cards');
    press('Escape'); await settle(); press('Escape'); await shows('recent · page 9', 'Both close again');
    card(7); await shows('recent · page 9 · card 7', 'A card opens');
    press('Escape'); flushSync(() => card(8)); await shows('recent · page 9 · card 8', 'A card opened while the last one closes stays');
    press('Escape'); await shows('recent · page 9', 'It closes too');
    back(); flushSync(() => card(7)); await shows('recent · card 7', 'A card opened while Back is on its way stays, and Back still leaves the page');
    press('Escape'); await shows('recent', 'It closes on the place under it');
    passed.push({ name: 'cards' });

    openPin(7); await shows('recent · page 7', 'A page to stand under the web page');
    webPages.open('docs'); await shows('recent · page 7 · docs 0', 'A web page opens over it');
    webPages.follow('docs'); webPages.follow('docs'); await shows('recent · page 7 · docs 2', 'Two links are followed');
    back(); await shows('recent · page 7 · docs 1', 'Back undoes the last link');
    back(); await shows('recent · page 7 · docs 0', 'Back undoes the first link');
    back(); await shows('recent · page 7', 'Back then leaves the web page');
    forward(); await shows('recent · page 7 · docs 0', 'Forward returns to it');
    forward(); await shows('recent · page 7 · docs 1', 'Forward follows its link again');
    press('Escape'); await shows('recent · page 7', 'Escape goes back to the app');
    webPages.open('mail'); webPages.follow('mail'); await shows('recent · page 7 · mail 1', 'A second web page opens');
    webPages.open('docs'); await shows('recent · page 7 · docs 1', 'The first is picked again, where it was left');
    webPages.follow('docs'); await shows('recent · page 7 · docs 2', 'One more link');
    back(); await shows('recent · page 7 · docs 1', 'Back undoes only the link followed this time');
    webPages.follow('docs'); await shows('recent · page 7 · docs 2', 'It is followed again');
    back(); await shows('recent · page 7 · docs 1', 'And undone again');
    back(); await shows('recent · page 7 · mail 1', 'Back then returns to the other web page, not to older links');
    press('Escape'); await shows('recent · page 7', 'Escape leaves both web pages');
    await ready(true, true, 'Forward still leads to them');
    webPages.open('docs'); await shows('recent · page 7 · docs 1', 'Over the app once more');
    openPin(8); await shows('recent · page 8', 'A row brings the app back on its page');
    back(); await shows('recent · page 7 · docs 1', 'Back returns to the web page');
    webPages.close('docs'); await shows('recent · page 7', 'Closing it for good shows what was under it');
    forward(); await shows('recent · page 8', 'Forward goes on to the page after it');
    back(); await shows('recent · page 7', 'Back skips the closed web page');
    passed.push({ name: 'web pages' });

    webPages.open('wiki'); await shows('recent · page 7 · wiki 0', 'A page to search from');
    const searching = () => document.querySelector('dialog.rc-palette[open]') !== null;
    press('k', { metaKey: true }); await until(searching, 'The search opens over the web page');
    webPages.follow('wiki'); await settle(); await settle();
    assert(searching(), 'News of the same page leaves the search open');
    element('dialog.rc-palette').dispatchEvent(new Event('cancel', { cancelable: true }));
    await until(() => !searching(), 'It closes'); await shows('recent · page 7 · wiki 1', 'The web page is still there');
    press('k', { metaKey: true }); await until(searching, 'The search opens again');
    webPages.open('news'); await until(() => !searching(), 'Another web page in front takes its place');
    back(); await shows('recent · page 7 · wiki 1', 'Back returns to the first');
    press('Escape'); await shows('recent · page 7', 'Back in the app');
    passed.push({ name: 'search over a web page' });

    webPages.open('mail'); await shows('recent · page 7 · mail 1', 'A web page opens over the app');
    button('Show beside the app').click(); await settle();
    openPin(8); await shows('recent · page 8 · mail 1', 'Beside the app it stays while a row opens');
    webPages.follow('mail'); await settle();
    press('[', { metaKey: true }); await shows('recent · page 7 · mail 2', 'With the focus in the app, Back is the app\'s');
    press(']', { metaKey: true }); await shows('recent · page 8 · mail 2', 'So is Forward');
    button('Show over the app').click(); await settle();
    press('Escape'); await shows('recent · page 8', 'Closing the web page leaves the app where it is');
    passed.push({ name: 'beside the app' });

    webPages.open('wiki'); await shows('recent · page 8 · wiki 1', 'A web page covers the app');
    openChat('talk'); await shows('chats/11', 'A chat notification brings the conversation in front of the web page');
    await until(() => document.querySelector('[aria-label="Chat with lee-example"]') !== null, 'The message opens its own conversation');
    openPin(7); await shows('chats/11 · page 7', 'A pull request covers the conversation');
    openChat('talk'); await shows('chats/11', 'Another notification uncovers the same conversation');
    passed.push({ name: 'chat notifications' });
    return passed;
  }
  finally { app.dispose(); }
}

/** A pull request opened over a workspace's Overview gives it back, though the address was the Overview's all along. */
export async function runWorkspace(): Promise<{ name: string }[]> {
  const app = openWorkListApp();
  const { workspace, stubs, openPin, repo } = app;
  const passed: { name: string }[] = [];
  let pressPlace: (target: number) => void = () => {};
  Object.assign(stubs, { onAppNavigation: (listener: typeof pressPlace) => { pressPlace = listener; return () => {}; } });
  const home = `#/workspaces/${workspace.id}`;
  const page = () => cards().find(card => card.classList.contains('is-page'));
  const pull = async (why: string) => until(() => { const shown = page(); return shown !== undefined && numberOf(shown) === '7'; }, why);
  const overview = async (why: string) => {
    await until(() => cards().length === 0 && document.querySelector('.ws-bar [aria-current="page"]')?.textContent === 'Overview', why);
    assert(window.location.hash === home, `${why}: ${window.location.hash}`);
    assert(element<HTMLElement>('.app-content').inert === false, `${why}, and takes clicks`);
  };
  const places = () => element('.browser-rail__places');
  const ways: [string, () => Promise<void>][] = [
    ['name in the header', async () => { await until(() => page()?.querySelector('button.work-head__repo') != null, 'The header names the repository'); element<HTMLElement>('button.work-head__repo', page()).click(); }],
    ['workspace switcher', async () => {
      element<HTMLElement>('.app-sidebar__ws-head').click(); await settle();
      element<HTMLElement>('.app-sidebar__switcher [role="option"][aria-selected="true"]').click();
    }],
    ['Workspaces in the column', async () => { button('Workspaces', places()).click(); }],
    ['shortcut of Workspaces', async () => { pressPlace([...places().querySelectorAll('button')].findIndex(place => place.title.startsWith('Workspaces')) + 1); }],
  ];
  try {
    await until(() => document.querySelector('.rc-page h1') !== null && document.querySelector('section[aria-label="Pinned"]') !== null, 'The app opens on Recent');
    window.location.hash = home; await overview('The workspace opens');
    for (const [name, press] of ways) {
      openPin(7); await pull(`${name}: the pull request opens`);
      assert(window.location.hash === home, `${name}: it stands over the Overview`);
      await press(); await overview(`${name}: the Overview is back`);
      windowButton('Back').click(); await pull(`${name}: Back returns to the pull request`);
      windowButton('Forward').click(); await overview(`${name}: Forward leaves it again`);
      passed.push({ name });
    }
    zoomReference({ kind: 'pull', repo, number: 7, workspaceId: workspace.id }); await until(() => cards().length === 1, 'It opens as a card too');
    button('Workspaces', places()).click(); await overview('The card closes as well');
    button('Workspaces', places()).click();
    await until(() => window.location.hash === '#/workspaces', 'With nothing over the workspace, Workspaces lists them all');
    passed.push({ name: 'all workspaces' });

    window.location.hash = home; await overview('The workspace again');
    openPin(7); await pull('A pull request before a double click');
    const place = button('Workspaces', places());
    place.click(); await settle(); place.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));
    await overview('The second click of a double one does not go on to all workspaces');
    passed.push({ name: 'a double click' });
    return passed;
  }
  finally { app.dispose(); }
}

/** The last three pages come back as they were left, and older ones on their tab. */
export async function runPlaces(): Promise<{ name: string }[]> {
  const app = openWorkListApp();
  const { repo, openPin, titles, stubs, workspace } = app;
  const passed: { name: string }[] = [];
  const reads: string[] = [];
  const text = 'The mirror answers slowly on the first request, so the client waits longer before it tries again. '.repeat(3);
  const detail = (number: number) => prDetail({ repo, number, id: number, title: titles[number], body: text, recentActivity: Array.from({ length: 60 }, (_, index) => ({
    actor: `person${index % 9}`, eventType: 'commented', timestamp: new Date(Date.UTC(2026, 8, 1, 0, index)).toISOString(), body: `${index}: ${text}`, remoteId: 1000 + index, payload: EMPTY_TIMELINE_PAYLOAD })) });
  const issue = { id: 9, epicId: 'ISSUE:github.com:9', number: 9, title: titles[9], body: text, author: 'carol', authorAvatarUrl: '', htmlUrl: `https://github.com/${repo}/issues/9`,
    labels: [], assignees: [], commentCount: 0, createdAt: '2026-09-20T00:00:00Z', updatedAt: '2026-09-21T00:00:00Z', developmentTask: null };
  Object.assign(stubs, {
    fetchPullRequestDetailByRef: async (_repo: string, number: number) => { reads.push(`read ${number}`); return detail(number); },
    refreshPullRequestDetailByRef: async (_repo: string, number: number) => { reads.push(`refresh ${number}`); return { full: true as const, detail: detail(number), status: null }; },
    // The issue is not in the stored list, so it is read alone, which must not leave its page empty on return.
    fetchWorkspaceIssues: async () => ({ repositoryId: 1, repository: { owner: workspace.monitoredOwner, repo: workspace.monitoredRepo }, issues: [], page: 0, pageSize: 50, totalIssues: 0, hasMore: false, syncedAt: null }),
    fetchWorkspaceIssue: async () => issue,
    fetchWorkspaceIssueDetail: async () => ({ repositoryId: 1, issueNumber: 9, timeline: [], currentType: null, availableTypes: [], refreshedAt: issue.updatedAt, standing: null }),
  });
  const page = () => cards().find(card => card.classList.contains('is-page'));
  const at = async (number: number, why: string) => until(() => { const shown = page(); return shown !== undefined && numberOf(shown) === String(number); }, why);
  const tab = () => page()?.querySelector('.pull-detail__views [role="tab"][aria-selected="true"]')?.textContent ?? '';
  const scroller = () => page()?.querySelector<HTMLElement>('.review-comment-scroll') ?? null;
  const back = () => windowButton('Back').click();
  const forward = () => windowButton('Forward').click();
  try {
    await until(() => document.querySelector('.rc-page h1') !== null && document.querySelector('section[aria-label="Pinned"]') !== null, 'The app opens on Recent');
    openPin(7); await at(7, 'The first pull request opens');
    await until(() => (scroller()?.scrollHeight ?? 0) > 6000, 'Its comments are drawn');
    const pane = scroller() as HTMLElement;
    pane.scrollTop = 3000; await settle(); await settle();
    const top = pane.getBoundingClientRect().top;
    const comment = [...pane.querySelectorAll<HTMLElement>('p')].find(item => item.getBoundingClientRect().top > top + 40) as HTMLElement;
    const place = comment.getBoundingClientRect().top;
    const before = { scrollTop: pane.scrollTop, height: pane.scrollHeight };
    openPin(8); await at(8, 'The second opens');
    await until(() => tab() !== '', 'Its tabs are drawn');
    button('Changes', page()).click();
    await until(() => tab().startsWith('Changes'), 'It shows its changes');
    reads.length = 0;
    for (const event of ['focus', 'online']) window.dispatchEvent(new Event(event));
    document.dispatchEvent(new Event('visibilitychange'));
    await settle(); await settle();
    assert(!reads.some(read => read.endsWith(' 7')), `A hidden page reads nothing: ${reads.join(', ')}`);
    back(); await at(7, 'Back shows the first');
    await settle(); await settle(); await settle();
    assert(comment.isConnected && Math.abs(comment.getBoundingClientRect().top - place) <= 1,
      `It is where it was left: ${JSON.stringify({ before, after: { scrollTop: pane.scrollTop, height: pane.scrollHeight }, moved: comment.getBoundingClientRect().top - place, same: comment.isConnected, reads })}`);
    forward(); await at(8, 'Forward shows the second');
    assert(tab().startsWith('Changes'), `It is on the tab it was left on: ${tab()}`);
    passed.push({ name: 'scroll and tab' });

    openPin(9); await at(9, 'The issue opens');
    await until(() => page()?.querySelector('textarea') != null, 'It takes a comment');
    const box = page()?.querySelector('textarea') as HTMLTextAreaElement;
    changeInput(box, 'Not sent yet'); box.focus(); await settle();
    back(); await at(8, 'Back leaves it');
    forward(); await at(9, 'Forward returns');
    await settle(); await settle();
    assert(box.isConnected && box.value === 'Not sent yet' && page()?.textContent?.includes(titles[9]) === true, 'Its unsent comment is still there');
    assert(document.activeElement === box, `with the caret in it: ${document.activeElement?.className}`);
    element('.work-head button', page()).focus(); back(); await at(8, 'Back once more'); forward(); await at(9, 'and Forward'); await settle();
    assert(document.activeElement?.contains(page() as HTMLElement) === true, `Where nothing was being written the page itself has the keyboard: ${document.activeElement?.className}`);
    passed.push({ name: 'unsent text' });

    [...document.querySelectorAll<HTMLElement>('.app-sidebar *')].find(item => item.textContent === 'Explain the overflow check' && item.children.length === 0)?.click();
    await until(() => page()?.ariaLabel === 'Task', 'A fourth page opens');
    assert(!comment.isConnected, 'The oldest page is let go');
    assert(document.querySelectorAll('.zoom-card.is-page').length === 3, 'Three stay ready');
    back(); back(); await at(8, 'Two steps back');
    back(); await at(7, 'The oldest comes back too');
    back(); await until(() => page() === undefined, 'The place under them all');
    passed.push({ name: 'three stay ready' });
    return passed;
  }
  finally { app.dispose(); }
}
