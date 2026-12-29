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
import { pullRequestRoute, zoomReference } from '../githubReference';
import { savePageOpening } from '../pageOpening';
import { workspaceAgentTaskRoute, workspacePullRequestRoute } from '../workspaces/model';
import { openWorkListApp } from './workListApp';
import { assert, button, element, settle, until } from './harness';
import '../index.css';

const cards = () => [...document.querySelectorAll<HTMLElement>('.zoom-card')].filter(card => card.checkVisibility());
const numberOf = (card: HTMLElement) => /#(\d+)$/.exec(card.closest('[aria-label*="#"]')?.ariaLabel ?? '')?.[1] ?? card.ariaLabel;

/** With Zoom, what opens from a page lies over it and what opens from a place fills the app; with Full screen everything fills the app. */
export async function run(): Promise<{ name: string }[]> {
  const app = openWorkListApp({ onPullRequestsSynced: () => () => {} });
  const { repo, workspace, webPages, taskId, titles } = app;
  window.bridge.findPullRequestTask = async () => ({ workspaceId: workspace.id, taskId });
  window.bridge.findTaskAgentReview = async () => null;
  window.bridge.getRelatedPullRequests = async () => [7, 8].map(number => ({
    relation: 'LINKED', direction: null, repo, task: null, pullRequest: { number, title: titles[number], state: 'open', draft: false, checks: null, body: null },
  }));
  const passed: { name: string }[] = [];
  /** What is on screen, from the bottom up: the route, then every page and card, and the web page in front. */
  const look = () => [window.location.hash.slice(2), ...cards().map(card => `${card.classList.contains('is-page') ? 'page' : 'card'} ${numberOf(card)}`),
    document.querySelector('.inapp-browser') !== null && `web ${document.querySelector('.inapp-browser-overlay.is-zoomed') === null ? 'full' : 'card'}`].filter(Boolean).join(' · ');
  const shows = async (expected: string, why: string) => {
    for (let frame = 0; frame < 120 && look() !== expected; frame++) await settle();
    await settle();
    assert(look() === expected, `${why}: expected "${expected}", got "${look()}"`);
  };
  /** The one on top fills everything beside the work list. */
  const fills = (selector: string) => {
    const box = [...document.querySelectorAll(selector)].find(each => each.checkVisibility())?.getBoundingClientRect();
    const list = element('.app-sidebar').getBoundingClientRect();
    assert(box !== undefined && Math.abs(box.left - list.right) < 1 && box.top === 0 && box.right === window.innerWidth && box.bottom === window.innerHeight,
      `${selector} fills the app beside the list: ${JSON.stringify(box)}, list ends at ${list.right}`);
  };
  const pull = (number: number) => zoomReference({ kind: 'pull', repo, number, workspaceId: workspace.id });
  const follow = async (number: number) => {
    const top = cards().at(-1) ?? element('.app-content .pull-detail');
    await until(() => top.querySelector('.work-head__details') !== null, 'The pull request has loaded its header');
    top.querySelector<HTMLButtonElement>('[aria-label="Show details"]')?.click();
    const link = `.pull-details__linked button[title="${titles[number]}"]`;
    await until(() => top.querySelector(link) !== null, `The details link to #${number}`);
    element(link, top).click();
  };
  const issue = () => zoomReference({ kind: 'issue', repo, number: 9, workspaceId: workspace.id });
  const back = () => button('Back', element('.window-bar')).click();
  const escape = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  const taskPage = workspaceAgentTaskRoute(workspace.id, taskId);
  try {
    await until(() => document.querySelector('.rc-page h1') !== null, 'The app opens on Recent');

    pull(7); await shows('recent · page 7', 'From a place, a link fills the app');
    fills('.zoom-card.is-page');
    pull(7); await shows('recent · page 7', 'A link to the page on screen opens no copy over it');
    const original = cards()[0];
    await follow(8); await shows('recent · page 7 · card 8', 'A linked pull request opens over the workspace pull request');
    await follow(7); await shows('recent · page 7', 'A link back without the workspace returns to the original page');
    assert(cards()[0] === original, 'The original pull request stays mounted');
    button('Forward', element('.window-bar')).click(); await shows('recent · page 7 · card 8', 'Forward reopens the linked pull request');
    back(); await shows('recent · page 7', 'Back leaves only the original page');
    zoomReference({ kind: 'pull', repo, number: 7, workspaceId: 'other-workspace' });
    await shows('recent · page 7 · card 7', 'A link that names another workspace still opens there');
    zoomReference({ kind: 'pull', repo: repo.toUpperCase(), number: 7 });
    await shows('recent · page 7', 'The repository name matches regardless of case');
    issue(); await shows('recent · page 7 · card 9', 'From a page, a link opens a card');
    pull(8); await shows('recent · page 7 · card 9 · card 8', 'and so does a link on the card');
    issue(); await shows('recent · page 7 · card 8 · card 9', 'A card already open comes back to the top');
    pull(7); await shows('recent · page 7', 'A link to the page under them goes back to it');
    webPages.open(); await shows('recent · page 7 · web card', 'A web page opens over the page as a card too');
    assert(element('.inapp-browser__back-to-app').textContent === 'Pull request', 'Its way back names the page under it');
    button('Full screen').click(); await shows('recent · page 7 · web full', 'Its button still makes it larger');
    escape(); await shows('recent · page 7', 'Escape leaves it');
    back(); await shows('recent', 'Back leaves the page');
    webPages.open(); await shows('recent · web full', 'From a place, a web page fills the app');
    fills('.inapp-browser');
    escape(); await shows('recent', 'and is left');
    window.location.hash = taskPage; await shows(taskPage.slice(2), 'A task has its own place');
    pull(8); await shows(`${taskPage.slice(2)} · card 8`, 'which is a page, so a link opens a card over it');
    escape(); await shows(taskPage.slice(2), 'It closes');
    webPages.open(); await shows(`${taskPage.slice(2)} · web card`, 'and a web page lies over it');
    escape(); await shows(taskPage.slice(2), 'It closes too');

    for (const route of [pullRequestRoute({ owner: workspace.monitoredOwner, repo: workspace.monitoredRepo, number: 7 }), workspacePullRequestRoute(workspace.id, 7)]) {
      window.location.hash = route;
      await shows(route.slice(2), 'The pull request list opens');
      await until(() => document.querySelector('.app-content .pull-detail')?.textContent?.includes(titles[7]) === true, `The list shows its pull request at ${route}`);
      await follow(8); await shows(`${route.slice(2)} · card 8`, 'A linked pull request opens over the list');
      await follow(7); await shows(route.slice(2), 'A link back uncovers the pull request in the list');
    }
    passed.push({ name: 'zoom' });

    // Over a pull request the Assistant's bar rests as its mark; My work has room for all of it.
    const bar = () => getComputedStyle(element('.ask-dock')).getPropertyValue('--ask-rest');
    window.location.hash = '#/work'; await shows('work', 'My work opens');
    await until(() => bar() === '300px', `The bar shows whole: ${bar()}`);
    pull(7); await shows('work · page 7', 'A pull request fills the app');
    await until(() => bar() === '32px', `The bar gives the title its room: ${bar()}`);
    back(); await shows('work', 'Back leaves it');
    assert(bar() === '300px', `The page kept ready out of sight does not keep the bar small: ${bar()}`);
    passed.push({ name: 'the Assistant bar' });

    savePageOpening('fullscreen');
    window.location.hash = taskPage; await shows(taskPage.slice(2), 'The task again');
    pull(8); await shows(`${taskPage.slice(2)} · page 8`, 'With Full screen, a link on a task fills the app');
    fills('.zoom-card.is-page');
    issue(); await shows(`${taskPage.slice(2)} · page 9`, 'and a link on that page takes its place');
    webPages.open(); await shows(`${taskPage.slice(2)} · page 9 · web full`, 'A web page fills the app as well');
    fills('.inapp-browser');
    escape(); await shows(`${taskPage.slice(2)} · page 9`, 'and is left');
    back(); await shows(`${taskPage.slice(2)} · page 8`, 'Back returns to the page before');
    back(); await shows(taskPage.slice(2), 'and to the task');
    window.location.hash = '#/recent'; await shows('recent', 'Recent opens');
    pull(7); await shows('recent · page 7', 'From a place it fills the app too');
    passed.push({ name: 'full screen' });
    return passed;
  }
  finally { app.dispose(); }
}
