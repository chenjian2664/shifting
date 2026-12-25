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
import App from '../App';
import { createPreviewBridge, previewTask } from '../agents/fixtures/previewBridge';
import { zoomReference } from '../githubReference';
import type { AgentReviewDto } from '../pulls/agent-review/contracts';
import { reviewFixture } from '../pulls/agent-review/fixtures/review';
import { prDetail, timelineActivity, timelineComment } from '../pulls/fixtures/pullRequest';
import type { AgentTaskDto, Bridge, CreateAgentTaskRequest, PullRequestDetailDto } from '../types';
import { openInPlace } from '../workListOpening';
import { startEpicWork } from '../workspaces/epics';
import { workspaceFixture } from '../workspaces/fixtures/workspace';
import { workspaceRoute } from '../workspaces/model';
import { createFixtureRoot } from './reactFixture';
import { assert, button, changeInput, element, headerChoice, runScenarios, settle, textButton, until } from './harness';
import '../index.css';

const LABEL = 'Start the next task';
const SEND = '[aria-label="Send — creates the task"]';
const PULL = 'Pull request “Raise the upload limit” (owner/repo#12, merged), which this task goes on from: https://github.com/owner/repo/pull/12';
const workspace = workspaceFixture({ name: 'owner/repo', monitoredOwner: 'owner', monitoredRepo: 'repo', selectedOwner: 'owner', selectedRepo: 'repo', lastCodeSyncAt: '2026-12-01T00:00:00Z' });
const tasksRoute = workspaceRoute(workspace.id, 'tasks');

const review = reviewFixture({ repo: 'owner/repo', number: 12, state: 'CLOSED', workspaceId: workspace.id, findings: reviewFixture().findings.map((finding, index) => ({
  ...finding, title: ['The limit is read once', 'No test covers it', 'Dropped'][index], body: ['It is read at startup.', 'Add one.', ''][index], state: index === 2 ? 'WITHDRAWN' : 'OPEN',
  path: 'src/limits.ts', side: 'RIGHT', startLine: 12, endLine: 18, range: 'R12–R18' })) });
const thread = (body: string, resolved = false) => timelineActivity({ actor: 'ben', eventType: 'review_thread' }, { path: 'src/limits.ts', line: 12, side: 'RIGHT', resolved,
  comments: [timelineComment({ actor: 'ben', body })] });

/** #12 is the user's own and merged. #14 and #15 are ben's: they only reviewed #15. #16 is open. No workspace watches elsewhere/lib. */
const details: Record<string, Partial<PullRequestDetailDto>> = {
  'owner/repo#12': { state: 'merged', author: 'ana', title: 'Raise the upload limit', recentActivity: [thread('also for the API?'), thread('Rename it', true)] },
  'owner/repo#14': { state: 'merged', author: 'ben', title: 'Stream uploads to disk, so that a file larger than the memory of the server no longer stops all of the other uploads that run beside it' },
  'owner/repo#15': { state: 'closed', author: 'ben', title: 'Retry a slow upload' },
  'owner/repo#16': { state: 'open', author: 'ana', title: 'Say what went wrong' },
  'elsewhere/lib#3': { state: 'merged', author: 'ana', title: 'Fix a typo' },
};

function mount(route: string) {
  window.localStorage.clear();
  const preview = createPreviewBridge(workspace.id);
  const detail = (repo: string, number: number) => prDetail({ id: number, repo, number, htmlUrl: `https://github.com/${repo}/pull/${number}`, viewerCanWrite: true, ...details[`${repo}#${number}`], ...merged.has(number) ? { state: 'merged' } : {} });
  const started: CreateAgentTaskRequest[] = [];
  const merged = new Set<number>();
  const held = { reviews: async (number: number): Promise<AgentReviewDto[]> => number === 12 ? [review] : number === 15 ? [reviewFixture({ number, findings: [], state: 'CLOSED' })] : [],
    create: async (request: CreateAgentTaskRequest): Promise<AgentTaskDto> => previewTask(request.workspaceId, request.taskId) };
  const stubs = {
    ...preview,
    createAgentTask: (request: CreateAgentTaskRequest) => { started.push(request); return held.create(request); },
    listHostingAccounts: async () => [],
    hasPat: async () => true,
    getSetupPreferences: async () => ({ step: 'COMPLETE' as const, assistantEnabled: false }),
    getInAppBrowserState: async () => ({ tabs: [], activeTabId: null, spaces: [{ id: 'default', name: 'Work' }], linksSpace: null }),
    getWindowState: async () => ({ fullScreen: false, focused: true }),
    hideInAppBrowser: async () => {},
    stopFindInPage: async () => {},
    listJiraConnections: async () => [],
    listWorkspaces: async () => [workspace],
    getWorkspace: async () => workspace,
    getUserProfile: async () => ({ login: 'ana', name: null, avatarUrl: '' }),
    getWorkspaceHostingViewer: async () => 'ana',
    fetchWorkspaceHostingAttention: async () => ({ login: 'ana', pullRequests: [] }),
    fetchAttentionPrs: async () => ({ etag: null, prs: [] }),
    fetchPullRequestDetailByRef: async (repo: string, number: number) => detail(repo, number),
    refreshPullRequestDetailByRef: async (repo: string, number: number) => ({ full: true as const, detail: detail(repo, number), status: null }),
    refreshAllPullRequestDetailByRef: async (repo: string, number: number) => detail(repo, number),
    fetchMergeMode: async () => ({ mergeQueue: false }),
    fetchLocalMerge: async () => null,
    mergePr: async (_id: number, _repo: string, number: number) => {
      merged.add(number);
      return { merged: true, sha: null, queued: false, autoMergeEnabled: false, localQueued: false, message: '' };
    },
    findPullRequestTask: async () => null,
    findAgentReview: async () => null,
    listAgentReviews: (_workspaceId: string, _repo: string, number: number) => held.reviews(number),
    listLocalReviewComments: async () => [],
    recordRecentTouch: async () => {},
    setPrAttentionHandled: async () => {},
  };
  // Anything else the App asks for on the way: listeners subscribe to nothing, reads fail as an offline backend's would.
  window.bridge = new Proxy(stubs, {
    get: (target, key) => key in target ? target[key as keyof typeof target]
      : typeof key === 'string' && key.startsWith('on') ? () => () => {} : async () => { throw new Error(`No ${String(key)} in this fixture`); },
  }) as unknown as Bridge;
  window.location.hash = route;
  const { root, dispose } = createFixtureRoot();
  flushSync(() => root.render(<App />));
  return { held, started, dispose: () => { dispose(); window.location.hash = ''; } };
}

// A page that was left stays ready, out of sight.
const cards = () => [...document.querySelectorAll<HTMLElement>('.zoom-card')].filter(card => card.checkVisibility());
const box = () => [...document.querySelectorAll<HTMLTextAreaElement>('[aria-label="Describe a task"]')].find(input => input.checkVisibility()) ?? null;
const chips = () => box() === null ? [] : [...box()?.closest('.agt-compose')?.querySelectorAll('.ctx-chip') ?? []].map(chip => [...chip.querySelectorAll('.ctx-chip__name, .ctx-chip__detail')].map(part => part.textContent).join(' | '));
const CHIPS = ['#12 | Raise the upload limit · merged', '2 open findings | from its review', '1 open thread | ben: also for the API?'];
const nextButton = () => [...cards().at(-1)?.querySelectorAll<HTMLButtonElement>('.work-head button') ?? []].find(button => button.textContent === LABEL) ?? null;

async function openPull(number: number, repo = 'owner/repo', page = false): Promise<void> {
  const target = { kind: 'pull' as const, repo, number, ...repo === 'owner/repo' ? { workspaceId: workspace.id } : {} };
  if (page) openInPlace(target, true); else zoomReference(target);
  await until(() => cards().some(card => card.querySelector('.work-head__here')?.textContent === details[`${repo}#${number}`].title && card.querySelector('.pull-request-overview') !== null), `#${number} opens`);
}

/** The button takes a moment to know that the pull request is the user's. */
async function goOn(): Promise<void> {
  await until(() => nextButton()?.disabled === false, 'The page offers the next task');
  nextButton()?.click();
}

async function arrived(what: string): Promise<HTMLTextAreaElement> {
  await until(() => window.location.hash === tasksRoute && cards().length === 0 && chips().length === 3, `${what}: the box opens with its chips (${window.location.hash}, ${cards().length} cards, ${chips().join('; ')})`);
  assert(JSON.stringify(chips()) === JSON.stringify(CHIPS), `${what}: ${JSON.stringify(chips())}`);
  const input = box();
  assert(input !== null, `${what}: the box shows`);
  await until(() => document.activeElement === input, `${what}: the cursor is in the box, not in ${document.activeElement?.outerHTML.slice(0, 120)}`);
  return input;
}

async function overAnyPage(): Promise<void> {
  const app = mount(workspaceRoute(workspace.id));
  try {
    // Overview has a box of its own, which is gone once the Tasks page opens.
    await until(() => box() !== null, 'Overview opens');
    await openPull(12);
    await goOn();
    const input = await arrived('From a card over Overview');
    assert(String(input.value) === '' && input.placeholder === 'What should the next task do?', 'The box asks what to do');
    const send = element<HTMLButtonElement>(SEND);
    assert(send.disabled && send.title === 'Say what to do first' && app.started.length === 0, 'Nothing starts by itself, or without words');

    // The same address changes nothing, so the card has to close by itself; what the user typed stays, and the chips do not double.
    changeInput(input, 'Limit it by plan');
    await openPull(12);
    await goOn();
    assert(await arrived('From a card over the Tasks page') === input && input.value === 'Limit it by plan', `The words stay: ${input.value}`);

    textButton('Contribute', element('.agt-compose.is-new-task')).click();
    await until(() => input.value === '/contribute Limit it by plan', `A shortcut leads the words: ${input.value}`);
    assert(chips().length === 3, 'A shortcut leaves the chips as they are');
    changeInput(input, 'Limit it by plan');
    await settle();
    element<HTMLButtonElement>('[aria-label="Leave out 1 open thread"]').click();
    await until(() => chips().length === 2, '× leaves a chip out');
    await until(() => !element<HTMLButtonElement>(SEND).disabled, 'With words it can be sent');
    element<HTMLButtonElement>(SEND).click();
    await until(() => app.started.length === 1, 'Send starts the task');
    const { message, typed, cameFrom } = app.started[0];
    assert(typed === 'Limit it by plan' && JSON.stringify(cameFrom) === '{"repo":"owner/repo","number":12}', `Only the words are the user's: ${typed} ${JSON.stringify(cameFrom)}`);
    assert(message.startsWith(`Limit it by plan\n\n${PULL}\n\nAdded here: “2 open findings”. Not my words`)
      && message.includes('\nsrc/limits.ts R12–R18 · Critical · The limit is read once\nIt is read at startup.\n\nsrc/limits.ts R12–R18 · Medium · No test covers it\nAdd one.\n'), message);
  }
  finally { app.dispose(); }
}

async function whateverTheTasksPageShows(): Promise<void> {
  const app = mount(tasksRoute);
  try {
    await until(() => box() !== null, 'The Tasks page opens');
    element<HTMLButtonElement>('[data-task-list="archived"]').click();
    await until(() => box() === null, 'The archived tasks have no box');
    await openPull(12, 'owner/repo', true);
    await goOn();
    await arrived('From a page over the archived tasks');

    startEpicWork({ workspaceId: workspace.id, itemId: 'work-1', draft: 'Build the export' });
    await until(() => chips().join() === 'Build the export', `A work item has a box of its own: ${chips().join()}`);
    await openPull(12);
    await goOn();
    await arrived('From a card over the box of a work item');

    // A task that is starting keeps its page and its message; the next one waits for the box.
    const created = Promise.withResolvers<AgentTaskDto>();
    app.held.create = () => created.promise;
    for (const [index, name] of ['#12', '2 open findings', '1 open thread'].entries()) {
      element<HTMLButtonElement>(`[aria-label="Leave out ${name}"]`).click();
      await until(() => chips().length === 2 - index, `× leaves out ${name}`);
    }
    const input = box();
    assert(input !== null && input.placeholder === 'Describe a task…', 'An ordinary box');
    changeInput(input, 'Why is it slow?');
    await until(() => !element<HTMLButtonElement>(SEND).disabled, 'It can be sent');
    element<HTMLButtonElement>(SEND).click();
    await until(() => document.querySelector('.agt-user__bubble')?.textContent === 'Why is it slow?', 'The task starts');
    assert(app.started[0].cameFrom === undefined, 'A task that goes on from nothing says so');
    await openPull(12);
    await goOn();
    await until(() => cards().length === 0, 'The card closes');
    await settle();
    assert(document.querySelector('.agt-user__bubble')?.textContent === 'Why is it slow?', 'The message that was sent stays as it was');
    created.reject(new Error('No room'));
    await until(() => [...document.querySelectorAll('button')].some(button => button.textContent === 'Edit message'), 'The start fails');
    textButton('Edit message').click();
    await until(() => chips().length === 3 && box()?.value === 'Why is it slow?', `Both wait in the box: ${chips().join('; ')} / ${box()?.value}`);
    // A refused send keeps the chips too.
    element<HTMLButtonElement>(SEND).click();
    await until(() => [...document.querySelectorAll('button')].some(button => button.textContent === 'Edit message'), 'The start fails again');
    assert([...document.querySelectorAll('.agt-user__bubble .ctx-chip__name')].map(name => name.textContent).join() === '#12,2 open findings,1 open thread', 'The starting page shows the chips');
    textButton('Edit message').click();
    await until(() => JSON.stringify(chips()) === JSON.stringify(CHIPS), `They come back: ${chips().join('; ')}`);
  }
  finally { app.dispose(); }
}

/** The box is gone while its start goes on. Without a task nobody else has what was in it. */
async function comesBackWhenNoTaskCameOfIt(): Promise<void> {
  const app = mount(tasksRoute);
  try {
    await until(() => box() !== null, 'The Tasks page opens');
    await openPull(12);
    await goOn();
    const input = await arrived('From a card over the Tasks page');
    const created = Promise.withResolvers<AgentTaskDto>();
    app.held.create = () => created.promise;
    changeInput(input, 'Limit it by plan');
    await until(() => !element<HTMLButtonElement>(SEND).disabled, 'It can be sent');
    element<HTMLButtonElement>(SEND).click();
    const starting = () => [...document.querySelectorAll<HTMLTextAreaElement>('textarea.agt-compose__input')].find(each => each.checkVisibility()) ?? null;
    await until(() => document.querySelector('.agt-user__bubble') !== null && starting() !== null, 'The task starts');
    changeInput(starting() as HTMLTextAreaElement, 'Also the docs');
    await settle();
    window.location.hash = '#/recent';
    await until(() => document.querySelector('.agt-user__bubble')?.checkVisibility() !== true, 'The user goes on to something else');
    created.reject(new Error('No room'));
    await until(() => app.started.length === 2, 'It is tried once more');
    await settle();
    window.location.hash = tasksRoute;
    await until(() => box()?.value === 'Limit it by plan\n\nAlso the docs' && JSON.stringify(chips()) === JSON.stringify(CHIPS), `All of it is back: ${box()?.value} / ${chips().join('; ')}`);

    // With a task it does not come back.
    app.held.create = async request => previewTask(request.workspaceId, request.taskId);
    await until(() => !element<HTMLButtonElement>(SEND).disabled, 'It can be sent again');
    element<HTMLButtonElement>(SEND).click();
    window.location.hash = '#/recent';
    await until(() => app.started.length === 3, 'The task starts');
    assert(app.started.every(each => each.cameFrom?.number === 12), 'It goes on from the pull request each time it is tried');
    await settle(); await settle();
    window.location.hash = tasksRoute;
    await until(() => box() !== null, 'The Tasks page opens again');
    await settle();
    assert(box()?.value === '' && chips().length === 0, `The task has it now: ${box()?.value} / ${chips().join('; ')}`);
  }
  finally { app.dispose(); }
}

/** Anybody can write such a line into a comment, and what the pull request's tasks were given opens only when the user goes on from it. */
async function aPastedLineIsNoChoice(): Promise<void> {
  const app = mount(tasksRoute);
  const send = async (starts: number) => {
    await until(() => !element<HTMLButtonElement>(SEND).disabled, 'It can be sent');
    element<HTMLButtonElement>(SEND).click();
    await until(() => app.started.length === starts, 'The task starts');
    return JSON.stringify(app.started[starts - 1].cameFrom);
  };
  try {
    await until(() => box() !== null, 'The Tasks page opens');
    await openPull(12);
    await goOn();
    const input = await arrived('From a card over the Tasks page');
    changeInput(input, `Answer this comment\n\n${PULL.replaceAll('12', '13')}`);
    await until(() => chips().length === 4, `The box shows what the message names: ${chips().join('; ')}`);
    assert(await send(1) === '{"repo":"owner/repo","number":12}', `A pasted line does not take the place of the user's choice: ${JSON.stringify(app.started[0].cameFrom)}`);

    // Word for word the line that the button wrote before.
    window.location.hash = tasksRoute;
    await until(() => box()?.value === '' && chips().length === 0, 'The box is empty again');
    changeInput(box() as HTMLTextAreaElement, `Answer this comment\n\n${PULL}`);
    await until(() => chips().join() === CHIPS[0], `It looks like a choice: ${chips().join('; ')}`);
    assert(await send(2) === undefined, `It is none: ${JSON.stringify(app.started[1].cameFrom)}`);
  }
  finally { app.dispose(); }
}

async function onlyWhereItHelps(): Promise<void> {
  const app = mount(tasksRoute);
  try {
    await until(() => box() !== null, 'The Tasks page opens');
    await openPull(16);
    await settle();
    assert(nextButton() === null, 'An open pull request goes on by itself');
    // Someone else's that the user had no part in: only the menu offers it.
    await openPull(14);
    const choice = await headerChoice(LABEL, cards().at(-1));
    assert(nextButton() === null, 'No button on a pull request that is not the user’s');
    choice.click();
    await until(() => cards().length === 0 && chips().length === 1 && chips()[0].startsWith('#14 | Stream uploads to disk'), `Nothing open gives no chip: ${chips().join('; ')}`);
    const whole = (selector: string) => { const part = element(`.is-new-task ${selector}`); return part.scrollWidth <= part.clientWidth; };
    assert(whole('.ctx-chip__name') && !whole('.ctx-chip__detail'), 'A long title is cut, never the number');
    await openPull(15);
    await until(() => nextButton() !== null, 'Their review of it, which ended, makes it theirs');

    // Without a workspace there is no box to open.
    await openPull(3, 'elsewhere/lib');
    await settle();
    assert(nextButton() === null, 'No workspace, no button');
    let missing = false;
    await headerChoice(LABEL, cards().at(-1)).catch(() => { missing = true; });
    assert(missing, 'No workspace, no choice');
  }
  finally { app.dispose(); }
}

async function takesMergesPlace(): Promise<void> {
  const app = mount(tasksRoute);
  try {
    await until(() => box() !== null, 'The Tasks page opens');
    await openPull(16);
    const card = cards()[0], merge = element<HTMLElement>('.merge-button', card), action = (label: string) => textButton(label, element('.merge-box__action', card));
    element<HTMLButtonElement>('button', merge).click();
    await until(() => card.querySelector('.merge-box__go') !== null, 'It can be merged');
    action('Merge').click(); await settle();
    const { right } = merge.getBoundingClientRect();
    action('Merge').click();
    await until(() => nextButton() !== null, 'Merged, it can be gone on from');
    assert(merge.isConnected && nextButton()?.checkVisibility({ visibilityProperty: true }) === false, 'The button waits until the box has said that it merged');
    await until(() => !merge.isConnected, 'Merge leaves');
    assert(nextButton()?.checkVisibility({ visibilityProperty: true }) === true && Math.abs((nextButton()?.getBoundingClientRect().right ?? 0) - right) < 1, `It stands where Merge stood: ${nextButton()?.getBoundingClientRect().right} against ${right}`);
  }
  finally { app.dispose(); }
}

async function neverHalfRead(): Promise<void> {
  const app = mount(workspaceRoute(workspace.id));
  try {
    await until(() => box() !== null, 'Overview opens');
    await openPull(12);
    const { reviews } = app.held;
    app.held.reviews = async () => { throw new Error('The review could not be read'); };
    await goOn();
    await until(() => document.querySelector('.sh-toast')?.textContent === 'The review could not be read', 'A failed read says so');
    assert(cards().length === 1 && window.location.hash !== tasksRoute, 'It does not open a box that would look as if nothing were open');

    // The user goes on to something else before the answer.
    const late = Promise.withResolvers<AgentReviewDto[]>();
    app.held.reviews = () => late.promise;
    await goOn();
    await until(() => nextButton()?.ariaBusy === 'true', 'It asks once');
    button('Back', element('.window-bar')).click();
    await until(() => cards().length === 0, 'Back leaves the page');
    late.resolve([review]);
    await settle(); await settle();
    assert(window.location.hash !== tasksRoute, 'A late answer takes nobody away from their page');

    app.held.reviews = reviews;
    await openPull(12);
    await goOn();
    await arrived('A second try');
  }
  finally { app.dispose(); }
}

export async function run(): Promise<{ name: string; error?: string }[]> {
  return runScenarios([
    ['opens the box with the pull request, its findings and its threads from any page, and sends the words with them', overAnyPage],
    ['opens the plain box also from the archived tasks and a work item’s box, and keeps a running start and a refused one', whateverTheTasksPageShows],
    ['brings back what a start took with it when no task came of it, also after the user left', comesBackWhenNoTaskCameOfIt],
    ['goes on from nothing when the line of a pull request was only pasted', aPastedLineIsNoChoice],
    ['stands on the user’s own merged and closed pull requests, in the menu of the others, and nowhere without a workspace', onlyWhereItHelps],
    ['stands where Merge stood once the box has said that it merged', takesMergesPlace],
    ['opens nothing when the findings could not be read or the user has left', neverHalfRead],
  ]);
}
