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
import { arrived, assert, changeInput, closeMenu, controlTimers, element, headerChoice, press, runScenarios, settle, textButton, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { AgentTaskBody } from '../../agents/AgentTaskBody';
import { previewTask, TASK_BODY_NOOPS } from '../../agents/fixtures/previewBridge';
import { initialAgentTaskState } from '../../agents/model';
import RelatedPrView from '../../agents/RelatedPrView';
import { forgetCached, setCached } from '../../dataCache';
import { ATTENTION_SEED } from '../../home/attention';
import Said from '../../said';
import type { Bridge, PullRequestDetailDto } from '../../types';
import { LayerCovered } from '../../Zoom';
import { reviewDraftFixture } from '../agent-review/fixtures/review';
import { remotePullRequest } from '../model';
import { StoredPullRequestIcon } from '../PullRequestStateIcon';
import { PullRequestWorkspaceProvider } from '../PullRequestWorkspace';
import { PullColumns, usePullDetails } from '../PullDetails';
import PullsScreen from '../PullsScreen';
import { usePullRequestDetail } from '../usePullRequestDetail';
import { prDetail, timelineActivity } from './pullRequest';
import '../../index.css';

const AT = '2026-10-01T00:00:00Z';
const detailOf = (number: number, title: string, over: Partial<PullRequestDetailDto> = {}): PullRequestDetailDto => prDetail({
  id: number, repo: 'owner/repo', number, title, htmlUrl: `https://github.com/owner/repo/pull/${number}`, author: 'jordan', body: `About ${title}.`, createdAt: AT,
  updatedAt: `2026-10-0${9 - number}T00:00:00Z`, additions: 20, deletions: 4, changedFiles: 3, ciStatus: 'PASSING', viewerCanWrite: true, baseRef: 'main', headRef: `branch-${number}`,
  checkRuns: [{ remoteId: number, name: 'build', status: 'completed', conclusion: 'success', detailsUrl: null, source: 'job', startedAt: null, completedAt: null, category: 'successful' }],
  recentActivity: Array.from({ length: 12 }, (_, index) => timelineActivity({ actor: 'dana-park', eventType: 'commented', timestamp: AT, body: `Comment ${index} on ${title}.\n\nIt has a second part.`, remoteId: number * 100 + index })),
  ...over,
});

type Call = 'list' | 'more' | 'sync' | 'stored' | 'poll' | 'refresh' | 'workspaces' | 'merge' | 'log';
/** What GitHub knows, what was asked of it, and what it keeps waiting or refuses. */
let world: { details: PullRequestDetailDto[]; monitored: number[]; logs: Record<number, string>; hasMore: boolean; synced: () => void; calls: string[]; held: Partial<Record<Call, PromiseWithResolvers<void>>>; fails: Partial<Record<Call, string>> };
const NO_ANSWER = 'GitHub did not answer in time';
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
  world = { details, monitored: [], logs: {}, hasMore: false, synced: () => {}, calls: [], held: {}, fails: {} };
  forgetCached('viewer:');
  setCached(ATTENTION_SEED.prs, undefined);
  const found = (number: number) => world.details.find(detail => detail.number === number) ?? world.details[0];
  const rowOf = (detail: PullRequestDetailDto) => ({ ...remotePullRequest(detail, 'jordan'), monitoredAt: world.monitored.includes(detail.number) ? AT : null });
  const bridge = {
    getUserProfile: async () => ({ login: 'jordan', name: null, avatarUrl: '', htmlUrl: '', publicRepos: 0, followers: 0, following: 0, bio: null, location: null, company: null, email: null }),
    fetchPrs: (_workspaceId, index) => ask(index === 0 ? 'list' : 'more', index, () => ({ pullRequests: (index === 0 ? world.details.slice(0, 25) : world.details.slice(25)).map(rowOf),
      page: index, pageSize: 50, totalPullRequests: 3, openPullRequests: 3, hasMore: index === 0 && world.hasMore })),
    syncPrs: () => ask('sync', '', () => {}),
    onPullRequestsSynced: listener => { world.synced = listener; return () => {}; },
    getAppVersion: async () => ({ version: '9.9.9' }),
    listWorkspaces: () => ask('workspaces', '', () => []),
    listLocalReviewComments: async () => [],
    getReviewDraft: async (repo, number) => reviewDraftFixture({ repo, number, version: 0 }),
    fetchPullRequestDetailByRef: (_repo, number) => ask('stored', number, () => found(number)),
    findStoredPullRequest: async (_repo, number) => rowOf(found(number)),
    refreshPullRequestDetailByRef: (_repo, number) => ask('poll', number, () => ({ full: true as const, detail: found(number), status: null })),
    refreshAllPullRequestDetailByRef: (_repo, number) => ask('refresh', number, () => found(number)),
    fetchPrDiffFiles: async () => [],
    fetchPrDiffCommits: async () => [],
    recordRecentTouch: async () => {},
    setPrMonitored: async (id, monitored) => {
      world.monitored = monitored ? [...world.monitored, id] : world.monitored.filter(each => each !== id);
      return rowOf(found(id));
    },
    rerunFailedPrChecks: async () => {},
    getPrCheckLog: (_repo, _number, job) => ask('log', job, () => job in world.logs ? { text: world.logs[job], unavailableReason: null } : { text: '', unavailableReason: 'There is no log before the job ends' }),
    fetchMergeMode: async () => ({ mergeQueue: false }),
    fetchLocalMerge: async () => null,
    mergePr: (_id, _repo, number) => ask('merge', number, () => {
      mergeOnGitHub(number);
      return { merged: true, sha: null, queued: false, autoMergeEnabled: false, localQueued: false, message: '' };
    }),
  } satisfies Partial<Bridge>;
  Object.defineProperty(window, 'bridge', { configurable: true, value: bridge });
  page = createFixtureRoot();
  page.host.style.cssText = 'display: grid; width: 1250px; height: 700px; grid-template: minmax(0, 1fr) / minmax(0, 1fr)';
}

/** GitHub forgets whether a merged one could be merged. */
const mergeOnGitHub = (number: number) => { world.details = world.details.map(detail => detail.number === number ? { ...detail, state: 'merged', mergedAt: AT, mergeable: null, recentActivity: [] } : detail); };

let events = 0;
/** Something new on a pull request, which My work hears of. */
const happens = (number: number, change: Partial<PullRequestDetailDto>) => {
  const updatedAt = new Date(Date.parse('2026-11-01T00:00:00Z') + ++events * 1_000).toISOString();
  world.details = world.details.map(detail => detail.number === number ? { ...detail, updatedAt, ...change } : detail);
  window.dispatchEvent(new CustomEvent('shifting:pr-attention-updated', { detail: world.details.filter(detail => detail.number === number).map(detail => remotePullRequest(detail, 'jordan')) }));
};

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

/** Another pull request, in a tab beside a task. */
const openRelated = () => flushSync(() => page.root.render(<RelatedPrView repo="owner/repo" number={1} work={{ tasks: [], start: [], task: null, related: { items: [] }, onPick: () => {} }} />));

/** A task's pull request, in the panel beside its conversation. */
function BesideTask({ view = 'pr' }: { view?: 'pr' | 'files' }) {
  const pr = remotePullRequest(world.details[0], 'jordan');
  return <div className="agt-page"><AgentTaskBody {...TASK_BODY_NOOPS} models={[]} state={{ ...initialAgentTaskState(), task: previewTask('workspace', 'task'), connection: 'open' }} panelOpen panelTab={view} repository="owner/repo"
    pullRequests={[pr]} pullRequestDetail={usePullRequestDetail(pr)} /></div>;
}

const pick = (title: string) => {
  const row = [...page.host.querySelectorAll<HTMLElement>('.pull-row')].find(each => each.textContent?.includes(title));
  assert(row !== undefined, `Missing row ${title}`);
  flushSync(() => row.click());
};
const card = (number: number) => element(`.pull-card[data-row="${number}"]`, page.host);
const order = () => [...page.host.querySelectorAll<HTMLElement>('.pull-card[data-row]')].map(each => each.dataset.row).join(' ');
/** Every button and number of the header, with the place it has. */
const headerParts = () => [...page.host.querySelectorAll<HTMLElement>('.work-head :is(button, .work-count, .work-delta)')].filter(each => each.checkVisibility())
  .map(each => `${each.getAttribute('aria-label') ?? each.textContent} ${Math.round(each.getBoundingClientRect().left)}`);

/** The checks' count takes the place of the list's one mark for them. */
const same = (parts: string[]) => parts.map(part => part.replace(/^\d+ /, ' ')).join();

const sign = () => page.host.querySelector<HTMLElement>('.work-head__sign');
const dots = () => getComputedStyle(element('.work-head__tools .lucide-ellipsis', page.host)).opacity;
const HEADER = ['.work-head__where', '.work-head [aria-label="More"]', '.star-button', '.pr-description'];
/** The title and what stands under it, each with its place. */
const heading = () => [...page.host.querySelectorAll<HTMLElement>('.pull-detail .work-heading :is(h1, .status-menu__button, .work-fact__copy, .work-sum svg)')].map(each => {
  const { left, top } = each.getBoundingClientRect();
  return `${each instanceof HTMLElement ? each.textContent : 'icon'} ${Math.round(left)},${Math.round(top)}`;
});
const lines = () => page.host.querySelector('.pull-detail .pull-wait');
const failure = (within: string) => page.host.querySelector<HTMLElement>(`${within} .slate-state[role="alert"]`);
const says = (within: string) => ['title', 'why'].map(part => failure(within)?.querySelector(`.slate-state__${part}`)?.textContent).join(': ');
/** What a script fades, unlike the styles' own changes. */
const fades = () => page.host.getAnimations({ subtree: true }).filter(each => !(each instanceof CSSAnimation || each instanceof CSSTransition)).length;

export const opening = () => runScenarios([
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
    assert(same(headerParts()) === same(waiting), `Nothing has moved: ${headerParts().join(' | ')} against ${waiting.join(' | ')}`);
    assert([...page.host.querySelectorAll<HTMLButtonElement>('.merge-button > button')].every(button => !button.disabled), 'and the buttons are on');
    closeMenu();
  }],
  ['The title and what the list knows stand at once, then quiet lines where the words will be', async () => {
    start(); await openList();
    const answer = hold('stored');
    pick('Second one');
    const before = heading();
    assert(before.length === 5 && before[0].startsWith('Second one #2 ') && before[1].startsWith('Open ') && before[2].startsWith('main ') && before[3].startsWith('branch-2 '), `They are there in the first frame: ${before.join(' | ')}`);
    assert(lines() === null, 'A moment shows no sign of a wait');
    await until(() => lines() !== null, 'A longer wait does');
    const card = places('.pr-description'), { clientWidth } = shown('.review-comment-content');
    answer();
    await until(() => reads('Second one'), 'The words come');
    assert(lines() === null && fades() > 0, 'in the place of the lines, with a short fade');
    assert(heading().join() === before.join() && places('.pr-description') === card && shown('.review-comment-content').clientWidth === clientWidth, `and nothing moves: ${heading().join(' | ')} against ${before.join(' | ')}, ${places('.pr-description')} against ${card}, ${shown('.review-comment-content').clientWidth} against ${clientWidth}`);
  }],
  ['Beside a task it stands from the first frame too, and says there what could not be read', async () => {
    start([detailOf(1, 'First one', { author: 'dana-park' })]);
    world.fails = { stored: NO_ANSWER, poll: NO_ANSWER };
    let answer = hold('stored');
    flushSync(() => page.root.render(<BesideTask />));
    await settle();
    const before = headerParts(), strip = places('.page-tabs__fill', '.page-tabs .work-head__details');
    assert(['Submit review ', 'Merge ', '12 ', '3 ', '+20'].every(part => before.some(each => each.startsWith(part))), `Its buttons and numbers are there at once: ${before.join(' | ')}`);
    const held = [...page.host.querySelectorAll<HTMLButtonElement>('.merge-button > button, .submit-review')];
    assert(held.length === 2 && held.every(button => button.disabled), 'Those that need its detail are off');
    await until(() => page.host.querySelector('.agt-panel .pull-wait') !== null, 'Quiet lines show where the words will be');
    const card = places('.pr-description');
    answer();
    await until(() => failure('.agt-panel') !== null, 'It says what could not be read');
    assert(says('.agt-panel') === `Couldn’t load the pull request: ${NO_ANSWER}` && headerParts().join() === before.join(), `under the same header: ${says('.agt-panel')}`);
    flushSync(() => page.root.render(<BesideTask view="files" />)); await settle();
    assert([...page.host.querySelectorAll('.agt-panel [role="alert"]')].some(each => each.checkVisibility() && each.textContent?.startsWith('Couldn’t load the pull request')), 'Changes says it too, where its comments and the buttons wait for the same read');
    flushSync(() => page.root.render(<BesideTask />)); await settle();
    world.fails = {};
    answer = hold('refresh');
    textButton('Try again', failure('.agt-panel') ?? document).click();
    answer();
    await until(() => page.host.querySelector('.agt-panel .pr-description')?.textContent?.includes('About First one.') === true, 'Try again reads it');
    assert(same(headerParts()) === same(before) && places('.page-tabs__fill', '.page-tabs .work-head__details') === strip && places('.pr-description') === card,
      `Nothing has moved: ${headerParts().join(' | ')} against ${before.join(' | ')}, ${places('.pr-description')} against ${card}`);
    assert([...page.host.querySelectorAll<HTMLButtonElement>('.merge-button > button, .submit-review')].every(button => !button.disabled), 'and the buttons are on');
  }],
  ['Another one beside a task starts with what My work knows of it', async () => {
    start(); let answer = hold('stored'); openRelated(); await settle();
    assert(headerParts().length === 0, 'Nothing is known of this one');
    await until(() => page.host.querySelector('.rel-view .pull-wait') !== null, 'Quiet lines show where it will be');
    answer(); await until(() => page.host.querySelector('.rel-view .pr-description')?.textContent?.includes('About First one.') === true, 'It comes');
    page.dispose(); start(); setCached(ATTENTION_SEED.prs, [remotePullRequest(world.details[0], 'jordan')]);
    answer = hold('stored'); openRelated(); await settle();
    const before = headerParts();
    assert(['Merge ', 'Star ', 'Hide details ', 'Status: Open '].every(part => before.some(each => each.startsWith(part))), `Its header is there at once: ${before.join(' | ')}`);
    await until(() => page.host.querySelector('.rel-view .pull-wait') !== null, 'and quiet lines under it');
    const card = places('.pr-description');
    answer(); await until(() => page.host.querySelector('.rel-view .pr-description')?.textContent?.includes('About First one.') === true, 'The words come');
    assert(same(headerParts()) === same(before) && places('.pr-description') === card, `Nothing has moved: ${headerParts().join(' | ')} against ${before.join(' | ')}, ${places('.pr-description')} against ${card}`);
  }],
  ['A wait of ten seconds says whom it waits for', async () => {
    const long = controlTimers(10_000);
    try {
      start(); await openList();
      const answer = hold('stored');
      pick('Second one');
      await until(() => lines() !== null, 'The lines stand there');
      long.tick(); await settle();
      assert(lines()?.querySelector('.pull-wait__long')?.textContent === 'Still waiting for GitHub Try again', `They say it: ${lines()?.querySelector('.pull-wait__long')?.textContent}`);
      textButton('Try again', lines() ?? document).click();
      await until(() => reads('Second one') && asked('refresh') === 1, 'Try again asks past the read that hangs');
      answer(); await settle();
    }
    finally { long.restore(); }
  }],
  ['One of the last five is there in the next frame', async () => {
    start(); await openList();
    pick('Second one'); await until(() => reads('Second one'), 'Another one opens');
    await until(() => fades() === 0, 'and has come in');
    const answer = hold('stored'), news = hold('poll');
    world.details[0] = { ...world.details[0], body: 'About First one. And one thing more.' };
    pick('First one');
    assert(reads('First one') && lines() === null && fades() === 0, 'Going back shows it at once and without a motion');
    answer(); news();
    await until(() => page.host.textContent?.includes('And one thing more.') === true, 'What is new comes in by itself');
  }],
  ['A page that cannot be read says so in its place, and asks again when it is opened again', async () => {
    start(); await openList();
    world.fails = { stored: NO_ANSWER, poll: NO_ANSWER };
    pick('Second one');
    const before = heading();
    await until(() => failure('.pull-detail') !== null, 'It says so');
    assert(says('.pull-detail') === `Couldn’t load this pull request: ${NO_ANSWER}` && heading().join() === before.join() && failure('.pulls-list') === null && page.host.querySelectorAll('.pull-row').length === 3,
      `under its title, and the list stays: ${says('.pull-detail')}`);
    pick('Third one'); await until(() => failure('.pull-detail') !== null, 'So does another');
    world.fails = {};
    pick('Second one'); await until(() => reads('Second one') && failure('.pull-detail') === null, 'Opened again it asks again');
    world.fails = { stored: NO_ANSWER, poll: NO_ANSWER };
    world.details[2] = { ...world.details[2], number: 4, id: 4, title: 'Fourth one', body: 'About Fourth one.' };
    world.synced(); await until(() => page.host.querySelector('.pulls-list')?.textContent?.includes('Fourth one') === true, 'A new one is listed');
    pick('Fourth one'); await until(() => failure('.pull-detail') !== null, 'It fails too');
    const answer = hold('refresh'), again = textButton('Try again', failure('.pull-detail') ?? document);
    again.click(); await settle(); again.click(); await settle();
    assert(asked('refresh') === 1 && again.ariaBusy === 'true' && failure('.pull-detail') !== null, 'Try again waits in its place, and asks once');
    answer(); await until(() => reads('Fourth one') && failure('.pull-detail') === null, 'and brings the page');
  }],
  ['The list says what it could not read, and only while it has no rows', async () => {
    const copied: string[] = [], clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
    try {
      start(); world.fails.list = NO_ANSWER;
      flushSync(() => page.root.render(<><PullsScreen /><Said /></>));
      await until(() => failure('.pulls-list') !== null, 'A list that cannot be read says so');
      assert(says('.pulls-list') === `Couldn’t load pull requests: ${NO_ANSWER}` && page.host.querySelector('.hp-empty') === null, `and never that it is empty: ${says('.pulls-list')}`);
      textButton('Copy details', failure('.pulls-list') ?? document).click();
      await until(() => copied.join() === `Shifting 9.9.9\n\nCouldn’t load pull requests. ${NO_ANSWER}`, `Its reason can be passed on: ${copied.join()}`);
      delete world.fails.list; world.hasMore = true; world.fails.more = NO_ANSWER;
      textButton('Try again', failure('.pulls-list') ?? document).click();
      await until(() => page.host.querySelectorAll('.pull-row').length === 3, 'Try again brings the rows');
      await until(() => says('.pulls-list') === `Couldn’t load more: ${NO_ANSWER}`, 'The next page that fails says so after them');
      delete world.fails.more;
      textButton('Try again', failure('.pulls-list') ?? document).click();
      await until(() => failure('.pulls-list') === null, 'and is read again');
      world.fails.list = NO_ANSWER;
      const read = asked('list');
      world.synced(); await until(() => asked('list') > read, 'A read nobody asked for'); await settle();
      assert(failure('.pulls-list') === null && failure('.pull-detail') === null && page.host.querySelectorAll('.pull-row').length === 3, 'fails without a word while there are rows');
    }
    finally { if (clipboard === undefined) Reflect.deleteProperty(navigator, 'clipboard'); else Object.defineProperty(navigator, 'clipboard', clipboard); }
  }],
  ['Its tasks and its review fail beside the page, not over it', async () => {
    start(); world.fails.workspaces = NO_ANSWER; await openList();
    element<HTMLButtonElement>('.work-head [aria-label="Show details"]', page.host).click();
    await until(() => failure('.pull-details') !== null, 'The details say what is missing');
    assert(says('.pull-details') === `Couldn’t load its tasks: ${NO_ANSWER}` && page.host.querySelectorAll('.pull-detail .slate-state').length === 1, says('.pull-details'));
    shown('[role="tab"][aria-label="Agent review"]').click();
    await until(() => failure('.pull-detail__review') !== null, 'So does the view that needs it');
    assert(says('.pull-detail__review') === `Couldn’t load the agent review: ${NO_ANSWER}`, says('.pull-detail__review'));
    const answer = hold('workspaces'), again = textButton('Try again', failure('.pull-detail__review') ?? document), before = asked('workspaces');
    delete world.fails.workspaces;
    again.click(); await settle();
    assert(again.ariaBusy === 'true' && asked('workspaces') === before + 1, `Try again waits until they are read: ${again.ariaBusy} ${asked('workspaces') - before}`);
    answer(); await until(() => failure('.pull-detail') === null, 'and then they are there');
    // It opens again on the view it was left on.
    shown('[role="tab"][aria-label="Overview"]').click(); await settle();
  }],
  ['A page of its own starts with what My work knows, and one that nobody knows with its number', async () => {
    const open = (number: number) => flushSync(() => page.root.render(<PullsScreen key={number} initialPr={{ repo: 'owner/repo', number }} onClose={() => {}} />));
    start(); setCached(ATTENTION_SEED.prs, [remotePullRequest(world.details[1], 'jordan')]);
    let answer = hold('stored');
    open(2);
    assert(heading()[0]?.startsWith('Second one #2 ') === true && asked('stored') === 1, `Its title is there in the first frame: ${heading().join(' | ')}`);
    answer(); await until(() => reads('Second one'), 'One read brings the page');
    assert(asked('stored') === 1, `and only one: ${world.calls.join()}`);

    answer = hold('stored'); world.fails.stored = NO_ANSWER;
    open(3);
    const place = places('.work-head__at', '[role="tab"][aria-label="Changes"]');
    assert(shown('.work-head__at').textContent === 'repo#3' && heading().length === 0, 'Without a row it says where it is');
    answer(); await until(() => failure('.pull-detail') !== null, 'A link that cannot be read says so');
    assert(says('.pull-detail') === `Couldn’t load this pull request: ${NO_ANSWER}`, says('.pull-detail'));
    shown('.pull-detail').style.width = '640px';
    assert(shown('.work-head__where').offsetHeight >= shown('.work-head__at').offsetHeight, 'A narrow header, with nothing else in it, does not cut where it is');
    shown('.pull-detail').style.width = '';
    world.fails = {};
    textButton('Try again', failure('.pull-detail') ?? document).click();
    await until(() => reads('Third one'), 'and is read again');
    assert(places('.work-head__at') === place.split(' ')[0], `The header stays where it was: ${places('.work-head__at')} against ${place}`);
    open(2);
    assert(reads('Second one'), 'What was read a moment ago is there at once on its own page too');

    page.dispose(); start(); answer = hold('stored');
    open(2); shown('[role="tab"][aria-label="Changes"]').click(); await settle();
    const view = () => shown('.work-head [role="tab"][aria-selected="true"]').ariaLabel;
    assert(view() === 'Changes' && asked('stored') === 1 && shown('.work-head__at').textContent === 'repo#2', `A view can be chosen while it is read: ${view()}`);
    answer(); await until(() => shown('.work-head').querySelector('.work-head__here')?.textContent?.includes('Second one') === true, 'Then it is there');
    assert(view() === 'Changes', `and stays in that view, not the one it was left in: ${view()}`);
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
], () => page.dispose());

export const refreshing = () => runScenarios([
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
    world.fails.refresh = NO_ANSWER;
    (await headerChoice('Refresh', page.host)).click();
    await until(() => toast() !== null, 'It says that it failed');
    assert(toast()?.querySelector('.sh-toast__text')?.textContent === `Couldn’t refresh. ${NO_ANSWER}`, `with the reason: ${toast()?.textContent}`);
    await until(() => sign()?.querySelector('.lucide-circle-alert') !== null, 'and marks the menu');
    assert(sign()?.title === NO_ANSWER && places(...HEADER) === before && page.host.querySelector('[role="alert"]') === null, 'Nothing on the page has moved for it');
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
      world.fails.poll = NO_ANSWER;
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
    world.fails.sync = NO_ANSWER;
    button.click();
    await until(() => mark().querySelector('.lucide-circle-alert') !== null, 'One that failed is marked');
    assert(toast()?.querySelector('.sh-toast__text')?.textContent === `Couldn’t refresh the list. ${NO_ANSWER}` && places('.pull-row', '.pull-row.is-selected') === before, 'says why, and moves no row');
    delete world.fails.sync;
    textButton('Try again', toast() ?? document).click();
    await until(() => mark().querySelector('.lucide-check') !== null, 'Try again belongs to the same button');
    world.fails.sync = 'A pull request refresh is already in progress; try again shortly';
    await until(() => mark().classList.contains('is-rest'), 'The check goes');
    answer = hold('sync'); button.click(); await settle(); answer();
    await until(() => toast()?.textContent === 'Pull requests are already refreshing.', 'One that runs already is no failure');
    await until(() => mark().classList.contains('is-rest'), 'and nobody knows that it is done, so no check says so');
  }],
  ['A sync that fails is said in the list only while there is nothing to list', async () => {
    start([]); flushSync(() => page.root.render(<><PullsScreen /><Said /></>));
    await until(() => page.host.querySelector('.hp-empty') !== null, 'There are none');
    world.fails.sync = NO_ANSWER;
    const sync = () => element<HTMLButtonElement>('[aria-label="Sync pull requests"]', page.host).click();
    sync(); await until(() => says('.pulls-list') === `Couldn’t sync pull requests: ${NO_ANSWER}`, 'The list says why');
    world.details = [detailOf(1, 'First one'), detailOf(2, 'Second one')]; world.synced();
    await until(() => order() === '1 2', 'The next sync by itself brings some'); await settle();
    assert(toast() === null && failure('.pulls-list') === null, 'and nothing speaks of the one before');
    element<HTMLButtonElement>('[aria-label="Find a pull request"]', page.host).click(); await settle();
    changeInput(element<HTMLInputElement>('.pulls-list input', page.host), 'nowhere');
    const none = () => page.host.querySelector('.pulls-list .slate-state')?.textContent;
    await until(() => none() === 'No pull requests match “nowhere”Clear', 'A search can leave them all out');
    sync(); await until(() => toast() !== null, 'One that fails then is said at the foot');
    assert(failure('.pulls-list') === null && none() !== undefined, 'while the list still says what it found');
    const box = element<HTMLInputElement>('.pulls-list input', page.host);
    changeInput(box, 'second nowhere');
    await until(() => none() === 'No pull requests match “second nowhere”“second”1Clear', 'It offers the word that finds something');
    textButton('“second”1', page.host).click();
    await until(() => order() === '2', 'which is looked for alone');
    assert(box.value === 'second' && document.activeElement === box, 'and stands in the box, with the caret');
  }],
], () => page.dispose());

const box = () => element('.merge-box', page.host);
const opener = () => element<HTMLButtonElement>('.merge-button > button', page.host);
const action = (label: string) => textButton(label, element('.merge-box__action', box()));
const refusal = () => box().querySelector('[role="alert"]')?.textContent ?? null;
const pill = () => shown('.status-menu__button').textContent;
const left = () => page.host.querySelector('.merge-button') === null;
const size = () => { const { width, height } = box().getBoundingClientRect(); return `${width} x ${height}`; };

/** Opens the box and goes as far as its question. */
async function askToMerge(): Promise<void> {
  press(opener());
  await until(() => box().querySelector('.merge-box__go') !== null, 'The box offers it');
  await arrived(box());
  action('Merge').click(); await settle();
  assert(document.activeElement === action('Cancel'), 'It asks first, and the question starts on Cancel');
}

export const merging = () => runScenarios([
  ['The button waits, the answer is enough to say that it merged, and the box leaves by itself', async () => {
    start(); await openList(); await askToMerge();
    const answer = hold('merge'), reread = hold('refresh'), before = size(), room = shown('.work-head__where').clientWidth;
    action('Merge').click(); await settle(); action('Merge').click(); await settle();
    assert(asked('merge') === 1 && action('Merge').ariaBusy === 'true' && !action('Merge').disabled && action('Cancel').disabled, 'Pressed twice it merges once, and what was sent cannot be cancelled');
    answer(); await until(() => pill() === 'Merged', 'GitHub’s answer is enough');
    assert(shown('.merge-box__merged').textContent === 'Merged into main' && !action('Merge').checkVisibility({ visibilityProperty: true }) && size() === before && asked('refresh') === 1, `The box says it too, in its own size, while the page is read again: ${size()} against ${before}`);
    assert(opener().dataset.shows === 'check' && order() === '2 3' && reads('First one'), `So does its button, and the page stays on it: ${order()}`);
    await until(left, 'Both leave by themselves');
    assert(shown('.work-head__where').clientWidth > room, 'and the name has their room');
    world.details = [detailOf(1, 'First one'), ...world.details.slice(1)];
    reread(); await until(() => asked('list') > 1, 'The page has been read again'); await settle();
    assert(pill() === 'Merged' && left() && toast() === null && order() === '2 3', `and an answer that does not know of the merge yet takes nothing back: ${order()}`);
    happens(1, { updatedAt: new Date(Date.now() + 60_000).toISOString() }); await settle();
    assert(pill() === 'Merged' && order() === '2 3', `nor does newer news of it: ${pill()}, ${order()}`);
  }],
  ['A refusal keeps the box open with the reason, and the next try works', async () => {
    start(); await openList(); await askToMerge();
    action('Cancel').click(); await settle();
    assert(document.activeElement === box().querySelector('.merge-box__go'), 'Taken back, the question leaves the keyboard on the button that asked it');
    action('Merge').click(); await settle();
    world.fails.merge = 'Base branch was modified. Review and try the merge again.';
    action('Merge').click(); await until(() => refusal() !== null, 'It says why');
    assert(refusal() === world.fails.merge && !box().hidden && pill() === 'Open' && !action('Cancel').disabled && action('Merge').ariaBusy !== 'true', `The question is still there: ${refusal()}`);
    delete world.fails.merge;
    action('Merge').click(); await until(() => pill() === 'Merged', 'Merge works again');
    assert(refusal() === null, 'and the reason is gone');
    closeMenu(); await settle();
    assert(box().hidden, 'A press elsewhere puts the box away at once');
    await until(left, 'and its button leaves with it');
  }],
  ['Put away while it merges, its button says how that goes', async () => {
    start(); await openList(); await askToMerge();
    const answer = hold('merge'); world.fails.merge = NO_ANSWER;
    action('Merge').focus(); action('Merge').click(); await settle();
    action('Merge').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await settle();
    assert(box().hidden && document.activeElement === opener(), 'Escape only puts the box away');
    await until(() => opener().querySelector('.slate-spinner') !== null, 'Its button turns');
    answer(); await until(() => opener().querySelector('.lucide-circle-alert') !== null, 'One that failed is marked');
    assert(opener().title === NO_ANSWER && opener().textContent === 'Merge' && toast() === null, `and says why: ${opener().title}`);
    opener().click(); await settle();
    assert(refusal() === NO_ANSWER && !action('Merge').disabled, 'The box has the reason under its question');
    closeMenu(); await settle();
    assert(opener().title === '' && opener().querySelector('.lucide-circle-alert') === null, 'Once read it is gone');
    delete world.fails.merge;
    opener().click(); await settle();
    const works = hold('merge');
    action('Merge').click(); closeMenu(); await settle(); works();
    await until(() => opener().dataset.shows === 'check', 'One that worked ends in a check');
    assert(pill() === 'Merged' && box().hidden, 'without the box');
    await until(left, 'and leaves');
  }],
  ['A merge whose page was left says how it went at the foot of the window', async () => {
    start(); await openList(); await askToMerge();
    const answer = hold('merge');
    action('Merge').click(); await settle();
    pick('Second one'); await until(() => reads('Second one'), 'Another one opens');
    answer(); await until(() => toast()?.textContent === 'Merged #1', `It says so: ${toast()?.textContent}`);
    assert(pill() === 'Open' && !left() && opener().dataset.shows !== 'check', 'The one on the page is another');
    await askToMerge();
    const refuse = hold('merge'); world.fails.merge = NO_ANSWER;
    action('Merge').click(); await settle();
    pick('Third one'); await until(() => reads('Third one'), 'and another');
    refuse(); await until(() => toast()?.textContent === `Couldn’t merge #2. ${NO_ANSWER}`, `So does one that failed: ${toast()?.textContent}`);
  }],
  ['One that was left on its way still waits when it is opened again, and is not sent twice', async () => {
    start(); await openList(); await askToMerge();
    const answer = hold('merge');
    action('Merge').click(); await settle();
    pick('Second one'); await until(() => reads('Second one'), 'Another one opens');
    pick('First one'); await until(() => opener().querySelector('.slate-spinner') !== null, 'Back on it, its button turns');
    press(opener()); await settle();
    const again = element<HTMLButtonElement>('.merge-box__go', box());
    again.click(); await settle();
    assert(again.ariaBusy === 'true' && asked('merge') === 1, 'and so does the one in its box, which takes no second press');
    answer(); await until(() => pill() === 'Merged' && refusal() === null, 'Both then say that it merged');
    await until(left, 'and leave'); page.dispose();
    start([detailOf(1, 'First one', { checkRuns: [job(1, 'build', 'pending')] }), detailOf(2, 'Second one')]); await openList();
    press(opener()); await until(() => box().querySelector('.merge-box__go') !== null, 'One whose checks still run can be sent ahead');
    const sent = hold('merge');
    action('Merge when ready').click(); await settle();
    pick('Second one'); await until(() => reads('Second one'), 'Left too'); pick('First one'); await until(() => reads('First one'), 'and opened again');
    press(opener()); await settle();
    assert(element('.merge-box__go', box()).textContent === 'Turning on auto-merge…', `it says what is on its way: ${element('.merge-box__go', box()).textContent}`);
    sent(); await until(() => pill() === 'Merged', 'until GitHub has answered');
  }],
  ['An answer that comes after the page knows of the merge says nothing more', async () => {
    for (const fails of [false, true]) {
      start(); await openList(); await askToMerge();
      const answer = hold('merge');
      if (fails) world.fails.merge = NO_ANSWER;
      action('Merge').click(); await settle();
      mergeOnGitHub(1); happens(1, {});
      await until(() => pill() === 'Merged', 'The page reads that it is merged before GitHub answers'); await until(left, 'and its button leaves');
      answer(); await settle(); await settle();
      assert(left() && toast() === null, `${fails ? 'No answer' : 'The answer'} brings neither the button back nor a word: ${toast()?.textContent}`);
      if (!fails) page.dispose();
    }
  }],
  ['One that fails under a card says so at the foot of the window, and in its box', async () => {
    const draw = (covered: boolean) => flushSync(() => page.root.render(<><LayerCovered.Provider value={covered}><PullsScreen /></LayerCovered.Provider><Said /></>));
    start(); draw(false); await until(() => reads('First one'), 'The page is open'); await settle(); await askToMerge();
    const answer = hold('merge'); world.fails.merge = NO_ANSWER;
    action('Merge').click(); await settle(); draw(true); answer();
    await until(() => toast()?.textContent === `Couldn’t merge #1. ${NO_ANSWER}`, `Nobody sees the box now: ${toast()?.textContent}`);
    draw(false); await settle();
    assert(refusal() === NO_ANSWER, 'which has the reason when the card is gone');
  }],
  ['Every page and list says at once that it merged', async () => {
    start();
    flushSync(() => page.root.render(<><PullsScreen /><PullRequestWorkspaceProvider workspaceId="ws-1"><RelatedPrView repo="owner/repo" number={1} work={{ tasks: [], start: [], task: null, related: { items: [] }, onPick: () => {} }} /></PullRequestWorkspaceProvider>
      <span className="test-mark"><StoredPullRequestIcon repo="owner/repo" number={1} size={16} /></span></>));
    const pills = () => [...page.host.querySelectorAll('.status-menu__button')].map(each => each.textContent).join();
    await until(() => page.host.querySelectorAll('.merge-button').length === 2, 'It is open in the list, and beside a task through a workspace');
    await askToMerge();
    hold('refresh'); hold('poll'); hold('list');
    action('Merge').click();
    await until(() => pills() === 'Merged,Merged' && order() === '2 3', `Both pages and the row know, before any of them has read it again: ${pills()} ${order()}`);
    assert(page.host.querySelector('.test-mark > .is-merged') !== null, 'and so does its mark in other lists');
    await until(() => page.host.querySelector('.merge-button') === null, 'and both buttons leave');
  }],
  ['Beside a task it goes the same way', async () => {
    start(); openRelated();
    await until(() => page.host.querySelector('.merge-button') !== null, 'It has the same button'); await askToMerge();
    const reread = hold('refresh');
    action('Merge').click(); await until(() => pill() === 'Merged', 'GitHub’s answer is enough there too');
    assert(shown('.merge-box__merged').textContent === 'Merged into main' && page.host.querySelector('.work-head.is-beside') !== null, 'The box says it');
    await until(left, 'and leaves with its button'); reread(); await settle();
  }],
  ['One that the queue merged takes its button away, and an open box says so first', async () => {
    const queued = { recentActivity: [timelineActivity({ eventType: 'added_to_merge_queue', timestamp: AT })] };
    start([detailOf(1, 'First one', queued), detailOf(2, 'Second one', queued)]); await openList();
    assert(pill() === 'Queued' && opener().textContent === 'Queued', 'It waits in the queue');
    const merges = (number: number) => { mergeOnGitHub(number); happens(number, {}); };
    let checked = false;
    merges(1);
    await until(() => { checked ||= page.host.querySelector('.merge-button [data-shows="check"]') !== null && !page.host.querySelector('.merge-button.is-leaving'); return left(); }, 'The button leaves');
    assert(pill() === 'Merged' && !checked, 'without a word about a press that nobody made');
    pick('Second one'); await until(() => reads('Second one'), 'The next one opens');
    press(opener()); await settle();
    merges(2);
    await until(() => page.host.querySelector('.merge-box__merged') !== null, 'An open box says it');
    assert(!box().hidden && !action('Remove').checkVisibility({ visibilityProperty: true }), 'in the place of what it offered');
    page.host.style.setProperty('--fade-out', '400ms');
    await until(() => page.host.querySelector('.merge-button.is-leaving') !== null, 'It leaves too');
    assert(Number(getComputedStyle(shown('.merge-button')).zIndex) > 0, 'and stays over the page’s views while it fades');
    await until(left, 'and is gone');
  }],
], () => page.dispose());

/** So many of them, the newest first. */
const many = (count: number) => Array.from({ length: count }, (_, index) => detailOf(index + 1, `Number ${index + 1}`, { updatedAt: new Date(Date.parse('2026-09-30T00:00:00Z') - index * 86_400_000).toISOString() }));
const hand = (does: 'pointermove' | 'pointerdown' | 'pointerout', number: number) => { card(number).dispatchEvent(new PointerEvent(does, { bubbles: true, relatedTarget: does === 'pointerout' ? document.body : null })); };

export const listing = () => runScenarios([
  ['Rows hold still under the hand, and go to their places once it has left', async () => {
    start(); await openList();
    hand('pointermove', 2);
    happens(3, { additions: 777 }); await settle(); await settle();
    assert(order() === '1 2 3' && card(3).textContent?.includes('+777') === true, `A row with news says it where it is: ${order()}`);
    hand('pointerdown', 3); pick('Third one'); await until(() => reads('Third one'), 'The row under the pointer opens'); await settle();
    assert(order() === '1 2 3', 'and does not run away for that');
    hand('pointerout', 3);
    await until(() => order() === '3 1 2', `Once the hand has left, it goes to the top: ${order()}`);
    assert([1, 2, 3].every(number => card(number).getAnimations().some(each => each.id === 'list-slide')), 'They slide there');
    const light = [card(1), element('.pulls-page', page.host)].map(part => /[\d.]+/.exec(getComputedStyle(part).backgroundColor)?.[0]);
    assert(light[0] === light[1], `as light as the page behind them: ${light.join(' on ')}`);
    happens(2, {}); await until(() => order() === '2 3 1', `Without a hand news moves a row at once: ${order()}`);
    assert(reads('Third one'), 'and nobody to another pull request');
  }],
  ['What the user does in the list applies at once', async () => {
    start(); world.monitored = [1, 2]; await openList();
    hand('pointermove', 1);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit4', altKey: true, metaKey: true, cancelable: true })); await settle();
    assert(order() === '1 2', `Another tab is there under the hand: ${order()}`);
    hand('pointermove', 1);
    element<HTMLButtonElement>('.pull-card__monitor', card(1)).click(); await settle(); await settle();
    assert(order() === '2', `So is what the bell of a row changed: ${order()}`);
  }],
  ['A bell that takes no row out of the list moves none under the hand', async () => {
    start(); await openList();
    hand('pointermove', 2);
    happens(2, {}); await settle();
    const bell = element<HTMLButtonElement>('.pull-card__monitor', card(2));
    bell.click(); await until(() => bell.ariaPressed === 'true', 'The row is monitored'); await settle();
    assert(order() === '1 2 3', `and stays under the pointer, for a second press: ${order()}`);
  }],
  ['The next page is there while the hand scrolls', async () => {
    start(many(30)); world.hasMore = true; await openList();
    const rows = () => page.host.querySelectorAll('.pull-card[data-row]').length;
    assert(rows() === 25, `One page is there: ${rows()}`);
    const { parentElement: list } = card(1);
    if (list !== null) list.scrollTop = list.scrollHeight;
    const before = order();
    happens(20, {}); happens(24, {}); hand('pointermove', 20);
    await until(() => { hand('pointermove', 20); return rows() === 30; }, `The next one does not wait for it to rest: ${rows()}`);
    assert(asked('more') === 1 && order() === `${before} 26 27 28 29 30`, `is read once, and moves none that is drawn, though two have news: ${order()}`);
  }],
  ['The next page is asked for again when a sync overtook it, and one that failed when the list was read again', async () => {
    start(many(30)); world.hasMore = true; await openList();
    const rows = () => page.host.querySelectorAll('.pull-card[data-row]').length, list = card(1).parentElement;
    const late = hold('more'), end = () => { if (list !== null) list.scrollTop = list.scrollHeight; };
    end(); await until(() => asked('more') === 1, 'The end of the list asks for more');
    world.synced(); await until(() => asked('list') === 2, 'A sync reads the list again meanwhile'); await settle();
    world.fails.more = NO_ANSWER; late();
    await until(() => says('.pulls-list') === `Couldn’t load more: ${NO_ANSWER}` && asked('more') === 2, 'What it overtook is asked for once more');
    delete world.fails.more; world.synced();
    await until(() => rows() === 30, `and so is what failed, once the list was read again: ${rows()} ${says('.pulls-list')}`);
    assert(failure('.pulls-list') === null, 'which then says nothing more of it');
  }],
  ['A filter that fits no row so far says so only once every page was read', async () => {
    start(many(30)); world.monitored = [28]; world.hasMore = true; await openList();
    const later = hold('more'), empty = () => page.host.querySelector('.hp-empty')?.textContent;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit4', altKey: true, metaKey: true, cancelable: true }));
    await until(() => asked('more') === 1, 'None of the first page fits, so the next is asked for'); await settle();
    assert(order() === '' && empty() === undefined && page.host.querySelector('.pulls-list__loading .is-loading') !== null, `Meanwhile it only says that it loads: ${empty()}`);
    later(); await until(() => order() === '28', 'The next page has one');
    world.monitored = []; world.hasMore = false; world.synced();
    await until(() => empty() === 'No monitored pull requests.', `With all of them read it says that there are none: ${empty()}`);
  }],
  ['A long list is measured only when its rows change', async () => {
    start(many(25)); await openList();
    const measure = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect');
    let measured = 0, looked = 0;
    Element.prototype.getBoundingClientRect = function () { if (this.matches('.pull-card')) measured++; if (this.matches('.work-head__facts')) looked++; return measure?.value.call(this); };
    try {
      pick('Number 2');
      assert(looked === 0, 'The page does not ask where its title is before the window has its layout, or the whole list is laid out twice');
      await until(() => reads('Number 2') && looked > 0, 'Another one opens'); await settle();
      assert(measured === 0, `Nothing moves for that, so no row is looked at: ${measured}`);
      happens(9, {}); await settle();
      assert(order().startsWith('9 1 2') && measured > 0, `News does move one: ${order()}`);
    }
    finally { if (measure !== undefined) Object.defineProperty(Element.prototype, 'getBoundingClientRect', measure); }
  }],
], () => page.dispose());

type Check = PullRequestDetailDto['checkRuns'][number];
const job = (id: number, name: string, category: Check['category']): Check => ({ remoteId: id, name, status: category === 'pending' ? 'in_progress' : 'completed', conclusion: null, detailsUrl: null, source: 'job',
  startedAt: AT, completedAt: category === 'pending' ? null : AT, category });
const checks = () => [...page.host.querySelectorAll<HTMLElement>('.merge-check[data-row]')];
const check = (name: string) => { const found = checks().find(each => each.querySelector('.merge-check__name')?.textContent === name); assert(found !== undefined, `Missing check ${name}`); return found; };
const names = () => checks().map(each => each.querySelector('.merge-check__name')?.textContent).join(' ');
const panel = () => page.host.querySelector<HTMLElement>('.pull-columns__aside:not([data-leaving])');
const toggleDetails = () => element<HTMLButtonElement>('.work-head__details button', page.host);
const touch = (target: Element) => { for (const does of ['pointerdown', 'pointerup'] as const) target.dispatchEvent(new PointerEvent(does, { bubbles: true, cancelable: true })); if (target instanceof HTMLElement) press(target); };

export const details = () => runScenarios([
  ['A check whose log is open keeps it when it ends, and goes to its place once it is closed', async () => {
    const run = [job(1, 'lint', 'successful'), job(2, 'build', 'pending'), job(3, 'docs', 'pending'), job(4, 'unit', 'pending'), job(5, 'style', 'successful'), job(6, 'pack', 'successful'), job(7, 'e2e', 'pending')];
    const ends = (id: number, category: Check['category']) => happens(1, { checkRuns: world.details[0].checkRuns.map(each => each.remoteId === id ? job(id, each.name ?? '', category) : each) });
    start([detailOf(1, 'First one', { checkRuns: run })]); await openList();
    press(toggleDetails()); await until(() => checks().length === 5, 'The checks stand beside the page');
    assert(names() === 'build docs unit e2e lint', `Running ones first: ${names()}`);
    element<HTMLButtonElement>('[aria-label="Show log"]', check('unit')).click();
    await until(() => check('unit').querySelector('[role="alert"]')?.textContent === 'There is no log before the job ends', 'While it runs there is none');
    const row = check('unit'), top = Math.round(row.getBoundingClientRect().top);
    world.logs[4] = '[ERROR] expected 3 but was 4';
    const answer = hold('log'); ends(4, 'successful');
    await until(() => row.classList.contains('is-successful'), 'It ends');
    assert(row.isConnected && names() === 'build docs unit e2e lint' && Math.round(row.getBoundingClientRect().top) === top && asked('log') === 2, `and stays where it is, while its log is read once more: ${names()}`);
    assert(row.querySelector('.pull-details__mark')?.getAnimations().length === 1, 'Its ring gives way to how it ended');
    answer(); await until(() => row.querySelector('pre')?.textContent === world.logs[4], 'The log is there');
    ends(2, 'failing'); await until(() => check('build').classList.contains('is-failing'), 'Another one ends');
    assert(asked('log') === 2 && names() === 'build docs unit e2e lint', 'for which nothing is read or moved');
    element<HTMLButtonElement>('[aria-label="Hide log"]', row).click();
    await until(() => names() === 'build docs e2e lint unit', `Closed, it goes to its place: ${names()}`);
    element<HTMLButtonElement>('[aria-label="Show log"]', check('unit')).click(); await settle();
    assert(asked('log') === 2 && check('unit').querySelector('pre') !== null, 'Its log is not read again for that');
  }],
  ['A log that is read stays when its check is run again', async () => {
    const run = [job(1, 'lint', 'failing'), job(2, 'build', 'successful'), job(3, 'docs', 'successful')];
    start([detailOf(1, 'First one', { checkRuns: run })]); await openList();
    world.logs[1] = '[ERROR] A line is too long';
    press(toggleDetails()); await until(() => checks().length === 3, 'The checks stand beside the page');
    element<HTMLButtonElement>('[aria-label="Show log"]', check('lint')).click();
    await until(() => check('lint').querySelector('pre')?.textContent === world.logs[1], 'One that failed says why');
    const row = check('lint'), again = [job(4, 'lint', 'pending'), ...run.slice(1)];
    element<HTMLButtonElement>('[aria-label="Run the failed checks again"]', panel() ?? document).click(); await settle();
    happens(1, { checkRuns: again }); await until(() => panel()?.querySelector('.pull-details__track > .is-pending') !== null, 'The page knows of the new run'); await settle();
    assert(names() === 'lint build docs' && check('lint') === row && row.querySelector('pre') !== null, `It is still there: ${names()}`);
    element<HTMLButtonElement>('[aria-label="Hide log"]', row).click();
    await until(() => check('lint') !== row && check('lint').classList.contains('is-pending') && names() === 'lint build docs', `Closed, it gives its place to the new run: ${names()}`);
    const waits = check('lint');
    element<HTMLButtonElement>('[aria-label="Show log"]', waits).click(); await until(() => waits.querySelector('[role="alert"]') !== null, 'While that runs there is no log');
    happens(1, { checkRuns: [job(5, 'lint', 'pending'), ...run.slice(1)] });
    await until(() => !waits.isConnected && check('lint').querySelector('.check-log') === null, 'So nothing is lost when that is run again, and the next takes its place at once');
  }],
  ['Details over the page go with a press beside them, which still does what it is for, or with Escape', async () => {
    start(); await openList();
    assert(panel() === null, 'Without room beside the page they stay away');
    const open = async () => { press(toggleDetails()); await until(() => panel() !== null, 'Their button brings them'); };
    await open();
    assert(panel()?.classList.contains('is-over') === true && panel()?.getAnimations().length === 2, 'over the page, from its side');
    const inside = element('[aria-label="Add labels"]', panel() ?? document), picking = () => inside.ariaExpanded === 'true';
    touch(inside); await settle(); await settle();
    assert(panel() !== null && picking(), 'A press in them stays there');
    const { scrollWidth, clientWidth } = element('.pull-details', panel() ?? document);
    assert(scrollWidth === clientWidth, `and what it opens fits into them: ${scrollWidth} against ${clientWidth}`);
    inside.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await settle();
    assert(panel() !== null && !picking(), 'Escape closes the menu in them first');
    toggleDetails().focus();
    toggleDetails().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await settle();
    assert(panel() === null && document.activeElement === toggleDetails(), 'and then them');
    await open(); touch(toggleDetails()); await settle(); await settle();
    assert(panel() === null, 'Their button puts them away and does not bring them back');
    await open();
    const picker = () => panel()?.querySelector('.pr-people-picker') ?? null;
    touch(element('[aria-label="Add labels"]', panel() ?? document)); await until(() => picker() !== null, 'With a list open in them');
    touch(shown('.pr-composer textarea')); await settle(); await settle();
    assert(panel() !== null && picker() === null, 'a press on the page puts the list away alone');
    touch(shown('.pr-composer textarea')); await settle(); await settle();
    assert(panel() === null && document.activeElement === shown('.pr-composer textarea'), 'The next one puts them away and lands where it was meant to');
  }],
  ['Beside the page they stay, and the line that is read keeps its place when they come and go', async () => {
    start(); setCached(ATTENTION_SEED.prs, [remotePullRequest(world.details[0], 'jordan')]);
    flushSync(() => page.root.render(<PullsScreen initialPr={{ repo: 'owner/repo', number: 1 }} onClose={() => {}} />));
    await until(() => reads('First one') && panel() !== null, 'With room they stand beside the page');
    assert(!panel()?.classList.contains('is-over'), 'not over it');
    touch(shown('.pr-composer textarea')); await settle(); await settle();
    assert(panel() !== null, 'where a press on the page leaves them');
    const scroller = shown('.review-comment-scroll');
    scroller.scrollTop = 500; await settle();
    const line = [...scroller.querySelectorAll('.pr-timeline p')].find(each => each.getBoundingClientRect().top > scroller.getBoundingClientRect().top + 5);
    const top = () => Math.round(line?.getBoundingClientRect().top ?? 0), before = top();
    press(toggleDetails()); await until(() => panel() === null, 'Put away'); await settle(); await settle();
    assert(Math.abs(top() - before) <= 1, `the page is wider, and the line is where it was: ${top()} against ${before}`);
    press(toggleDetails()); await until(() => panel() !== null, 'Back'); await settle(); await settle();
    assert(Math.abs(top() - before) <= 1, `it is there as well: ${top()} against ${before}`);
  }],
  ['What opens at the foot of the window stands over its button, where all of it shows', async () => {
    start(); await openList(); page.host.style.position = 'relative';
    press(toggleDetails()); await until(() => panel() !== null, 'The details are open');
    const foot = async (button: HTMLElement, menu: string, how: string) => {
      button.scrollIntoView({ block: 'end' }); await settle();
      page.host.style.top = `${window.innerHeight - button.getBoundingClientRect().bottom - 4}px`;
      press(button);
      await until(() => [...page.host.querySelectorAll(menu)].some(each => each.checkVisibility()), `${how} opens`); await arrived(shown(menu));
      const { top, bottom } = shown(menu).getBoundingClientRect(), its = button.getBoundingClientRect().top;
      assert(top >= 0 && bottom <= its, `${how} ends over its button at ${Math.round(its)}: ${Math.round(top)} to ${Math.round(bottom)}`);
      closeMenu(); await settle();
      page.host.style.top = '';
    };
    await foot(shown('.pr-card-actions__trigger'), '.pr-card-actions__menu', 'A comment’s menu');
    await foot(shown('.pr-reaction-picker__trigger'), '.pr-reaction-picker__menu', 'Its reactions');
    await foot(shown('dd .pull-details__value'), '.pr-people-picker', 'A list of people');
  }],
  ['A new width draws the page again only where they gain or lose their room', async () => {
    const drawn: boolean[] = [];
    function Page() {
      const details = usePullDetails('overview', 'page');
      drawn.push(details.over);
      return <PullColumns details={details} aside="Details">The page</PullColumns>;
    }
    page = createFixtureRoot();
    page.host.style.width = '1250px';
    flushSync(() => page.root.render(<Page />)); await settle();
    const at = async (width: number) => { drawn.length = 0; page.host.style.width = `${width}px`; await settle(); return `${width}: ${drawn.join()}`; };
    const widths = [await at(1240), await at(1100), await at(900), await at(880), await at(1000)].join(' | ');
    assert(widths === '1240:  | 1100:  | 900: true | 880:  | 1000: false', widths);
  }],
], () => page.dispose());
