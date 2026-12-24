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
import { assert, closeMenu, controlTimers, element, headerChoice, runScenarios, settle, textButton, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import Said from '../../said';
import type { Bridge, PullRequestDetailDto } from '../../types';
import { reviewDraftFixture } from '../agent-review/fixtures/review';
import { remotePullRequest } from '../model';
import PullsScreen from '../PullsScreen';
import { prDetail, timelineActivity } from './pullRequest';
import '../../index.css';

const AT = '2026-10-01T00:00:00Z';
const detailOf = (number: number, title: string, over: Partial<PullRequestDetailDto> = {}): PullRequestDetailDto => prDetail({
  id: number, repo: 'owner/repo', number, title, htmlUrl: `https://github.com/owner/repo/pull/${number}`, author: 'jordan', body: `About ${title}.`, createdAt: AT,
  updatedAt: `2026-10-0${9 - number}T00:00:00Z`, additions: 20, deletions: 4, changedFiles: 3, ciStatus: 'PASSING', viewerCanWrite: true,
  recentActivity: Array.from({ length: 12 }, (_, index) => timelineActivity({ actor: 'dana-park', eventType: 'commented', timestamp: AT, body: `Comment ${index} on ${title}.\n\nIt has a second part.`, remoteId: number * 100 + index })),
  ...over,
});

type Call = 'list' | 'sync' | 'stored' | 'poll' | 'refresh';
/** What GitHub knows, what was asked of it, and what it keeps waiting or refuses. */
let world: { details: PullRequestDetailDto[]; calls: string[]; held: Partial<Record<Call, PromiseWithResolvers<void>>>; fails: Partial<Record<Call, string>> };
let page: ReturnType<typeof createFixtureRoot>;

const ask = async <T,>(call: Call, about: string | number, value: () => T): Promise<T> => {
  world.calls.push(`${call} ${about}`);
  await world.held[call]?.promise;
  const why = world.fails[call];
  if (why !== undefined) throw new Error(why);
  return value();
};
const hold = (call: Call) => { const held = Promise.withResolvers<void>(); world.held[call] = held; return () => { delete world.held[call]; held.resolve(); }; };
const asked = (call: Call) => world.calls.filter(each => each.startsWith(`${call} `)).length;

function start(details = [detailOf(1, 'First one'), detailOf(2, 'Second one'), detailOf(3, 'Third one')]): void {
  world = { details, calls: [], held: {}, fails: {} };
  const found = (number: number) => world.details.find(detail => detail.number === number) ?? world.details[0];
  const bridge = {
    getUserProfile: async () => ({ login: 'jordan', name: null, avatarUrl: '', htmlUrl: '', publicRepos: 0, followers: 0, following: 0, bio: null, location: null, company: null, email: null }),
    fetchPrs: () => ask('list', 0, () => ({ pullRequests: world.details.map(detail => remotePullRequest(detail, 'jordan')), page: 0, pageSize: 50, totalPullRequests: 3, openPullRequests: 3, hasMore: false })),
    syncPrs: () => ask('sync', '', () => {}),
    onPullRequestsSynced: () => () => {},
    listWorkspaces: async () => [],
    listLocalReviewComments: async () => [],
    getReviewDraft: async (repo, number) => reviewDraftFixture({ repo, number, version: 0 }),
    fetchPullRequestDetailByRef: (_repo, number) => ask('stored', number, () => found(number)),
    refreshPullRequestDetailByRef: (_repo, number) => ask('poll', number, () => ({ full: true as const, detail: found(number), status: null })),
    refreshAllPullRequestDetailByRef: (_repo, number) => ask('refresh', number, () => found(number)),
    fetchPrDiffFiles: async () => [],
    fetchPrDiffCommits: async () => [],
    recordRecentTouch: async () => {},
  } satisfies Partial<Bridge>;
  Object.defineProperty(window, 'bridge', { configurable: true, value: bridge });
  page = createFixtureRoot();
  page.host.style.cssText = 'display: grid; width: 1250px; height: 700px; grid-template: minmax(0, 1fr) / minmax(0, 1fr)';
}

const shown = <T extends HTMLElement>(selector: string): T => {
  const found = [...page.host.querySelectorAll<T>(selector)].find(each => each.checkVisibility());
  assert(found !== undefined, `Nothing shown matches ${selector}`);
  return found;
};
const places = (...selectors: string[]) => selectors.map(selector => { const { left, top } = shown(selector).getBoundingClientRect(); return `${Math.round(left)},${Math.round(top)}`; }).join(' ');
const toast = () => document.querySelector<HTMLElement>('.sh-toast:not([data-leaving])');
const reads = (title: string) => page.host.querySelector('.pull-detail .pr-description')?.textContent?.includes(`About ${title}.`) === true;

async function openList(): Promise<void> {
  flushSync(() => page.root.render(<><PullsScreen /><Said /></>));
  await until(() => reads(world.details[0].title ?? ''), 'The first pull request opens beside the list');
  await settle();
}

const pick = (title: string) => {
  const row = [...page.host.querySelectorAll<HTMLElement>('.pull-row')].find(each => each.textContent?.includes(title));
  assert(row !== undefined, `Missing row ${title}`);
  flushSync(() => row.click());
};
/** Every button and number of the header, with the place it has. */
const headerParts = () => [...page.host.querySelectorAll<HTMLElement>('.work-head :is(button, .work-count, .work-delta)')].filter(each => each.checkVisibility())
  .map(each => `${each.getAttribute('aria-label') ?? each.textContent} ${Math.round(each.getBoundingClientRect().left)}`);

const sign = () => page.host.querySelector<HTMLElement>('.work-head__sign');
const dots = () => getComputedStyle(element('.work-head__tools .lucide-ellipsis', page.host)).opacity;
const HEADER = ['.work-head__where', '.work-head [aria-label="More"]', '.star-button', '.pr-description'];

export const run = () => runScenarios([
  ['The header stands from the first frame, and nothing in it moves when the detail lands', async () => {
    const theirs = detailOf(2, 'Second one', { author: 'dana-park', updatedAt: '2026-10-07T00:00:00Z' });
    start([detailOf(1, 'First one'), theirs, detailOf(3, 'Third one', { draft: true })]); await openList();
    const answer = hold('stored');
    for (const title of ['Second one', 'Third one']) {
      pick(title);
      const before = headerParts();
      assert(before.includes(`Submit review ${before.find(each => each.startsWith('Submit'))?.split(' ').at(-1)}`) === (title === 'Second one')
        && before.some(each => each.startsWith(title === 'Second one' ? 'Merge ' : 'Ready for review ')) && before.some(each => each.startsWith('+20')), `Its buttons and numbers are there at once: ${before.join(' | ')}`);
      const held = [...page.host.querySelectorAll<HTMLButtonElement>('.merge-button > button, .submit-review')];
      assert(held.length > 0 && held.every(button => button.disabled), 'and those that need its detail are off');
      await settle();
      assert(headerParts().join() === before.join(), 'They stay while it is read');
    }
    element<HTMLButtonElement>('.work-head [aria-label="More"]', page.host).click(); await settle();
    const menu = () => element('.atn-menu', document), rows = () => [...menu().querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    const opened = menu(), choices = rows().map(row => row.textContent).join(), waiting = headerParts();
    answer();
    await until(() => reads('Third one'), 'The detail lands');
    await until(() => rows().at(-1)?.disabled === false, 'and Refresh can be pressed');
    assert(menu() === opened && rows().map(row => row.textContent?.replace('Refreshing…', '')).join() === choices.replace('Refreshing…', ''), `An open menu stays with its choices: ${rows().map(row => row.textContent).join()} against ${choices}`);
    const same = (parts: string[]) => parts.map(part => part.replace(/^\d+ /, ' ')).join();
    assert(same(headerParts()) === same(waiting), `Nothing has moved: ${headerParts().join(' | ')} against ${waiting.join(' | ')}`);
    assert([...page.host.querySelectorAll<HTMLButtonElement>('.merge-button > button')].every(button => !button.disabled), 'and the buttons are on');
    closeMenu();
  }],
  ['The name joins the header once the title is out of sight', async () => {
    start(); await openList();
    const place = element('.work-head__at', page.host), name = element('.work-head__here', page.host), scroller = shown('.review-comment-scroll');
    const seen = () => [place, name].filter(each => getComputedStyle(each).visibility === 'visible').map(each => each.className.replace('work-head__', '')).join(' and ');
    const tools = places('.star-button', '.work-head [aria-label="More"]');
    assert(place.textContent?.endsWith('repo#1') === true && name.textContent === 'First one' && seen() === 'at', `At the top the header says where the work is: ${seen()}`);
    scroller.scrollTop = 20; await settle(); await settle();
    assert(seen() === 'at', 'and so while the title is in sight');
    scroller.scrollTop = 300;
    await until(() => seen() === 'at and here', 'With the title gone its name shows beside it');
    assert(places('.star-button', '.work-head [aria-label="More"]') === tools && element('.work-head__larger', page.host).checkVisibility(), 'and nothing else moves');
    page.host.style.width = '1000px';
    await until(() => seen() === 'here', 'Without room for both it takes that place');
    assert(!element('.work-head__larger', page.host).checkVisibility() && await headerChoice('Open larger', page.host) !== null, 'and Open larger is in the menu');
    closeMenu();
    scroller.scrollTop = 0;
    await until(() => seen() === 'at', 'Back at the top the place is back');
    const view = (label: string) => shown(`[role="tab"][aria-label="${label}"]`).click();
    view('Changes');
    await until(() => seen() === 'here', 'A view without a title names it from its start');
    view('Overview');
    await until(() => seen() === 'at', 'and Overview has its own again');
    // As narrow as the lists and what stands over the end of the row leave it in a window of 1100px.
    shown('.pull-detail').style.cssText = 'width: 380px; min-width: 0'; await settle();
    assert(place.innerText === '#1', `Without room for a letter of the repository only the number stays: ${place.innerText}`);
    shown('.work-head__tools').style.minWidth = '300px'; await settle();
    assert(!place.checkVisibility(), 'and never a part of it, which would be another one');
    shown('.work-head__tools').style.minWidth = '340px'; await settle();
    assert(shown('.work-head__where').clientWidth >= 16, `One button more, such as Submit, does not cut the mark: ${shown('.work-head__where').clientWidth} px`);
  }],
  ['A refresh from the menu turns in the place of its dots and ends in a check', async () => {
    start(); await openList();
    const before = places(...HEADER), answer = hold('refresh');
    (await headerChoice('Refresh', page.host)).click(); await settle();
    assert(sign()?.classList.contains('is-turns') === true && dots() === '0', 'It turns where the dots were');
    const again = await headerChoice('Refresh', page.host);
    assert(again.disabled && again.textContent === 'RefreshRefreshing…', `The menu still opens, and says that it runs: ${again.textContent}`);
    closeMenu(); await settle();
    world.details[0] = { ...world.details[0], body: 'About First one. And one thing more.' };
    answer();
    await until(() => sign()?.querySelector('.lucide-check') !== null, 'It ends in a check');
    assert(page.host.textContent?.includes('And one thing more.') === true && toast() === null, 'with what is new on the page');
    assert(places(...HEADER) === before, `and nothing in the header has moved: ${places(...HEADER)} against ${before}`);
    await until(() => sign() === null && dots() === '1', 'Then the dots are back');
  }],
  ['One that fails says why and leaves the page alone', async () => {
    start(); await openList();
    const before = places(...HEADER);
    world.fails.refresh = 'GitHub did not answer in time';
    (await headerChoice('Refresh', page.host)).click();
    await until(() => toast() !== null, 'It says that it failed');
    assert(toast()?.querySelector('.sh-toast__text')?.textContent === 'Couldn’t refresh. GitHub did not answer in time', `with the reason: ${toast()?.textContent}`);
    await until(() => sign()?.querySelector('.lucide-circle-alert') !== null, 'and marks the menu');
    assert(sign()?.title === 'GitHub did not answer in time' && places(...HEADER) === before && page.host.querySelector('[role="alert"]') === null, 'Nothing on the page has moved for it');
    delete world.fails.refresh;
    textButton('Try again', toast() ?? document).click(); await settle();
    assert(toast() === null && sign()?.classList.contains('is-turns') === true && asked('refresh') === 2, 'Try again turns the same sign');
    await until(() => sign()?.querySelector('.lucide-check') !== null, 'and one that works ends in the check');
  }],
  ['What the page reads by itself stays silent', async () => {
    const poll = controlTimers(60_000);
    try {
      start(); await openList();
      await until(() => asked('poll') === 1, 'Opening asks for news');
      world.fails.poll = 'GitHub did not answer in time';
      await until(() => { poll.tick(); return asked('poll') === 2; }, 'and again a minute later'); await settle();
      assert(sign() === null && toast() === null && page.host.querySelector('[role="alert"]') === null, 'A failure of that shows nowhere');
    }
    finally { poll.restore(); }
  }],
  ['The list’s own button does the same', async () => {
    start(); await openList();
    const button = element<HTMLButtonElement>('[aria-label="Sync pull requests"]', page.host), mark = () => element('.slate-refresh', button), before = places('.pull-row', '.pull-row.is-selected');
    let answer = hold('sync');
    await until(() => getComputedStyle(button).opacity === '1', 'It was off until the list was read');
    button.focus(); button.click(); await settle(); button.click(); await settle();
    assert(asked('sync') === 1 && button.ariaDisabled === 'true' && document.activeElement === button && getComputedStyle(button).opacity === '1', 'Pressed twice it asks once, and keeps its strength and the focus');
    answer();
    await until(() => mark().querySelector('.lucide-check') !== null, 'It ends in a check');
    world.fails.sync = 'GitHub did not answer in time';
    button.click();
    await until(() => mark().querySelector('.lucide-circle-alert') !== null, 'One that failed is marked');
    assert(toast()?.querySelector('.sh-toast__text')?.textContent === 'Couldn’t refresh the list. GitHub did not answer in time' && places('.pull-row', '.pull-row.is-selected') === before, 'says why, and moves no row');
    delete world.fails.sync;
    textButton('Try again', toast() ?? document).click();
    await until(() => mark().querySelector('.lucide-check') !== null, 'Try again belongs to the same button');
    world.fails.sync = 'A pull request refresh is already in progress; try again shortly';
    await until(() => mark().classList.contains('is-rest'), 'The check goes');
    answer = hold('sync'); button.click(); await settle(); answer();
    await until(() => toast()?.textContent === 'Pull requests are already refreshing.', 'One that runs already is no failure');
    await until(() => mark().classList.contains('is-rest'), 'and nobody knows that it is done, so no check says so');
  }],
], () => page.dispose());
