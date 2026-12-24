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
import { JIRA_CHANGED, type JiraConnection } from '../jira/contracts';
import type { RecentRowDto, WorkspaceDto } from '../types';
import { workspaceFixture } from '../workspaces/fixtures/workspace';
import { assert, button, element, settle, until as waitFor, workRow } from './harness';
import type { ScenarioResult } from './browserFixture';
import { openWorkListApp } from './workListApp';
import '../index.css';

const CONNECTED: JiraConnection = {
  id: 'connection', authType: 'api_token', tokenEmail: 'alex@example.com', state: 'connected', account: null, sites: [{ id: 'site', name: 'Engineering', url: 'https://example.atlassian.net' }],
  authorizationUrl: null, pairingCode: null, error: null, duplicateOf: null,
};
const ticket = (id: string, title: string, htmlUrl: string | null): RecentRowDto => ({ id, type: 'JIRA', itemKey: `jira:site:${id}`, number: null, title, repo: null, workspaceId: null, mine: true,
  touchedAt: new Date().toISOString(), actedAt: new Date().toISOString(), reason: 'READ', reasonLabel: 'Read', htmlUrl, subtitle: 'DEMO-7', snippet: null, textId: null, pullRequest: null });

/** What the main area shows. */
function onScreen(): string {
  const there = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter(part => part.checkVisibility());
  const page = there('.zoom-card.is-page').at(-1);
  if (page !== undefined) return page.closest('[role="dialog"]')?.ariaLabel?.replace(/^Ticket.*/, 'a ticket') ?? '?';
  const frame = there('.app-content .ws-frame').at(-1);
  if (frame !== undefined) return frame.querySelector('.ws-bar__name > span:last-child')?.textContent ?? (frame.querySelector('[role="alert"]') === null ? 'an empty frame' : 'a failure');
  return there('.rc-page').length > 0 ? 'Recent' : there('.app-content > *').map(part => part.className).join();
}
/** Every page that could be seen, in order: asked with every frame and every look at the page. */
let pages: string[] = [];
const note = () => { const now = onScreen(); if (pages.at(-1) !== now) pages.push(now); };
const until = (condition: () => boolean, why: string) => waitFor(() => { note(); return condition(); }, why).catch(() => { throw new Error(`${why}: ${window.location.hash} shows ${onScreen()}`); });
const wait = (milliseconds: number) => new Promise(done => setTimeout(done, milliseconds));
const route = (id: string, rest = '') => `#/workspaces/${id}${rest}`;

/** A workspace's page and a ticket open with one change of the page, however long what they need takes. */
export async function run(): Promise<ScenarioResult[]> {
  const app = openWorkListApp();
  const passed: ScenarioResult[] = [];
  const names: Record<string, string> = { two: 'contributor/two', three: 'contributor/three', four: 'contributor/four', five: 'contributor/five', six: 'contributor/six', [app.workspace.id]: app.workspace.name };
  /** The reads that wait, by workspace; the others are answered at once. */
  const waiting = new Map<string, PromiseWithResolvers<WorkspaceDto>>();
  const spaceOf = (id: string) => workspaceFixture({ id, name: names[id], monitoredRepo: names[id].split('/')[1] });
  const hold = (id: string) => { const read = Promise.withResolvers<WorkspaceDto>(); waiting.set(id, read); return () => { waiting.delete(id); read.resolve(spaceOf(id)); }; };
  const opened: string[] = [];
  let connections: JiraConnection[] = [], connectionReads = 0;
  Object.assign(app.stubs, {
    getWorkspace: (id: string) => waiting.get(id)?.promise ?? Promise.resolve(spaceOf(id)),
    listJiraConnections: async () => { connectionReads++; return connections; },
    openInAppBrowser: async (url: string) => { opened.push(url); },
    fetchRecent: async () => ({ day: null, rows: [ticket('1', 'Ticket without an address', null), ticket('2', 'Ticket with an address', 'https://example.atlassian.net/browse/DEMO-8')], nextCursor: null,
      endOfWindow: true, activeDays: [], retentionDays: 14 }),
  });
  const pull = (number: number) => `Pull request ${app.repo} #${number}`;
  let frame = 0;
  const watch = () => { note(); frame = requestAnimationFrame(watch); };
  const from = () => { pages = [onScreen()]; };
  const went = (...wanted: string[]) => assert(pages.join(' > ') === wanted.join(' > '), `The page went ${pages.join(' > ')}, not ${wanted.join(' > ')}`);
  const marked = () => [...document.querySelectorAll('.app-sidebar .slate-witem-main[aria-current]')].map(row => row.querySelector('.slate-witem-text')?.textContent).join();
  const go = (hash: string) => { window.location.hash = hash; };
  try {
    await until(() => document.querySelector('section[aria-label="Pinned"]') !== null, 'The app opens');
    watch();

    app.openPin(7); await until(() => onScreen() === pull(7), 'A pull request is on screen');
    let answer = hold('two');
    from(); go(route('two', '/commits')); await wait(120);
    went(pull(7));
    answer(); await until(() => onScreen() === names.two, 'Its workspace is read, and the page is there');
    await settle(); went(pull(7), names.two);
    button('Back').click(); await until(() => onScreen() === pull(7), 'Back leads to the page before');
    answer = hold('two');
    from(); button('Forward').click(); await until(() => onScreen() === names.two, 'A workspace opened before needs no wait');
    went(pull(7), names.two);
    answer(); await settle(); went(pull(7), names.two);
    passed.push({ name: 'the page stays until the workspace is read' });

    answer = hold(app.workspace.id);
    from(); go(route(app.workspace.id, `/tasks/agent/${app.taskId}`)); await settle();
    assert(marked() === 'Explain the overflow check' && onScreen() === names.two, `Its row is marked at once, while the page stays: ${marked()}, ${onScreen()}`);
    await until(() => onScreen() === 'an empty frame', 'A read that takes a while gets an empty frame');
    await until(() => element('.app-content .ws-frame').textContent === 'Loading workspace…', 'which says what it waits for');
    answer(); await until(() => onScreen() === app.workspace.name, 'and the workspace, once it is there');
    went(names.two, 'an empty frame', app.workspace.name);
    assert(marked() === 'Explain the overflow check', `Its row stays marked: ${marked()}`);
    passed.push({ name: 'a slow read' });

    // While its code is being copied, a workspace on screen asks every 1.5 seconds how far that is.
    let asks = 0;
    const { getWorkspace } = app.stubs as { getWorkspace: (id: string) => Promise<WorkspaceDto> }, late = Promise.withResolvers<WorkspaceDto>();
    Object.assign(app.stubs, { getWorkspace: (id: string) => { if (id !== app.workspace.id) return getWorkspace(id); asks++; return late.promise; } });
    await wait(1_500); await until(() => asks > 0, 'It asks');
    go(route('two')); await until(() => onScreen() === names.two, 'Another one opens before the answer');
    late.resolve(spaceOf(app.workspace.id)); await wait(60);
    assert(onScreen() === names.two, `An answer that comes too late does not bring the last one back: ${onScreen()}`);
    Object.assign(app.stubs, { getWorkspace }); button('Back').click(); await until(() => onScreen() === app.workspace.name, 'Back leads to it');
    passed.push({ name: 'a late answer' });

    answer = hold('three'); from();
    go(route('three')); await settle(); app.openPin(8); await until(() => onScreen() === pull(8), 'A newer click opens at once');
    answer(); await wait(60);
    went(app.workspace.name, pull(8));
    button('Back').click(); await until(() => onScreen() === names.three, 'What was asked for before it lies under it');
    answer = hold('four'); from();
    go(route('four')); await settle(); go('#/recent'); await until(() => onScreen() === 'Recent', 'So does a newer address');
    answer(); await wait(60);
    went(names.three, 'Recent');
    answer = hold('five'); from();
    go(route('five')); await settle(); button('Back').click(); await until(() => window.location.hash === '#/recent', 'Back calls it off');
    answer(); await wait(60);
    went('Recent');
    passed.push({ name: 'a newer click' });

    const failing = Promise.withResolvers<WorkspaceDto>();
    waiting.set('six', failing); failing.reject(new Error('Workspace not found'));
    go(route('six')); await until(() => onScreen() === 'a failure', 'A workspace that cannot be read says so');
    assert(element('.app-content [role="alert"]').textContent === 'Couldn’t load this workspaceWorkspace not foundTry againAll workspaces', `in words: ${element('.app-content [role="alert"]').textContent}`);
    waiting.delete('six'); button('Try again').click(); await until(() => onScreen() === names.six, 'Another try brings it');
    waiting.set('gone', failing); go(route('gone')); await until(() => onScreen() === 'a failure', 'One that is gone');
    button('All workspaces', element('.app-content [role="alert"]')).click(); await until(() => window.location.hash === '#/workspaces' && document.querySelector('.app-content .ws-frame') === null, 'leads to all the others');
    waiting.set('six', failing); go(route('six')); await until(() => onScreen() === 'a failure', 'One that was deleted there does not open from memory');
    passed.push({ name: 'a workspace that cannot be read' });

    app.openPin(7); await until(() => onScreen() === pull(7), 'A pull request is on screen again');
    const row = (title: string) => workRow(title, element('.app-sidebar'));
    const said = () => document.querySelector('.work-list__error');
    // Outside a workspace the list is read anew, and its last rows fade as the same ones come.
    await until(() => document.querySelectorAll('[data-id="focus:jira:site:1"]').length === 1, 'The list is there');
    from(); row('Ticket without an address').click(); await until(() => said() !== null, 'A ticket that cannot open says why in the list');
    assert(said()?.textContent === 'Jira is not connected. Open its settings' && said()?.querySelector('a')?.getAttribute('href') === '#/settings/integrations/jira', `with a way to settings: ${said()?.innerHTML}`);
    went(pull(7)); assert(marked() === app.titles[7], `and the page keeps its row: ${marked()}`);
    row('Ticket with an address').click(); await until(() => opened.length > 0, 'One with a web address opens that');
    assert(opened.join() === 'https://example.atlassian.net/browse/DEMO-8' && said() === null, `and the line goes: ${opened.join()}`);
    connections = [CONNECTED];
    from(); row('Ticket without an address').click(); await until(() => onScreen() === 'a ticket', 'A Jira connected a moment ago is found');
    went(pull(7), 'a ticket');
    app.openPin(8); await until(() => onScreen() === pull(8), 'Another page');
    window.dispatchEvent(new Event(JIRA_CHANGED)); await settle();
    const before = connectionReads;
    from(); row('Ticket with an address').click(); await settle();
    assert(marked() === 'Ticket with an address', `Its row is marked at once: ${marked()}`);
    await until(() => onScreen() === 'a ticket', 'With Jira connected the ticket opens');
    went(pull(8), 'a ticket');
    assert(connectionReads === before, 'and nobody is asked which Jira that is');
    passed.push({ name: 'a ticket' });
    return passed;
  }
  finally { cancelAnimationFrame(frame); app.dispose(); }
}
