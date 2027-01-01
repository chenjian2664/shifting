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
import { AgentAvailabilityProvider } from '../../agents/availability';
import { NO_AGENT_CAPABILITIES } from '../../agents/capabilities';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { assert, button, element, settle, showPage, textButton, until } from '../../fixtures/harness';
import { clock } from '@shifting/ui/displayText';
import { NO_CHAT, type ChatConversation, type ChatMessage, type ChatState, type ChatWork, type ChatWorkStep } from '@shifting/remote/contracts';
import { ZOOM_REFERENCE } from '../../githubReference';
import { prDetail, timelineActivity, timelineComment } from '../../pulls/fixtures/pullRequest';
import type { PullRequestDetailDto } from '../../types';
import ChatsPage from '../ChatsPage';
import { readChat } from '../chatStore';
import { ShareProgress } from '../ShareProgress';
import type { ShareRequest, SharedWork } from '../sharedWork';
import WorkCard, { WorkRow } from '../WorkCard';
import { workLine, type Readers, type WorkMessage } from '../work';
import '../../index.css';

const SAM = { id: 1001, login: 'sam-example' };
const JANE = { id: 1002, login: 'jane-example' };
const MIRA = { id: 1003, login: 'mira-example' };
const LEO = { id: 1004, login: 'leo-example' };
const at = (time: string) => new Date(`2026-12-22T${time}`).getTime();
const iso = (time: string) => new Date(at(time)).toISOString();
const PULL = 'https://github.com/owner/repo/pull/41';
const [TALK_ID, TEAM_ID, GENERAL] = [1, 2, 3].map(last => `0b1c2d3e-1111-4222-8333-00000000000${last}`);
const COMMIT = '8be21f0'.padEnd(40, '3');
const MINUTE = 60_000;
/** As the app writes a time on this machine. */
const shown = (time: string) => clock(at(time));

const checks = (failing: string[], done: string) => [...Array(12 - failing.length).fill('successful'), ...failing].map((name: string, index) => ({ remoteId: index + 1, name: failing.includes(name) ? name : `check ${index + 1}`,
  status: null, conclusion: null, detailsUrl: null, source: null, startedAt: null, completedAt: iso(done), category: failing.includes(name) ? 'failing' as const : 'successful' as const }));
const thread = (remoteId: number, line: number, time: string, body: string, resolved = false, outdated = false) => timelineActivity({ actor: 'jane-example', timestamp: iso(time), remoteId }, { path: 'src/payments.ts', line: outdated ? null : line, originalLine: line, side: 'RIGHT', resolved, outdated,
  diffHunk: '@@ -40,1 +40,4 @@ export async function pay(order: Order) {\n   const order = await load(id);\n+  for (const wait of [1, 5, 25]) {\n+    try { return await charge(order); }\n+    catch { await sleep(wait * 1000); }',
  comments: [timelineComment({ remoteId, reviewId: line === 42 ? 9 : 10, actor: 'jane-example', timestamp: iso(time), body })] });
const commit = (time: string, commitSha: string) => timelineActivity({ actor: 'Sam Example', eventType: 'committed', timestamp: iso(time), remoteId: null }, { commitSha, commitMessage: 'Never charge an order twice' });
const review = (time: string, state: string, remoteId: number, commitSha: string) => timelineActivity({ actor: 'jane-example', eventType: 'reviewed', timestamp: iso(time), remoteId, body: null }, { state, commitSha });

/** Whether the comment on line 42 is resolved, and whether whoever looks can push. */
let resolved = false, pushes = true;

/** Each pull request as GitHub has it by then. */
function pull(number: number, now: number, more: PullRequestDetailDto['recentActivity'] = []): PullRequestDetailDto {
  const base = { id: number, repo: 'owner/repo', number, htmlUrl: `https://github.com/owner/repo/pull/${number}`, author: 'sam-example', baseRef: 'main' };
  if (number === 43) return prDetail({ ...base, title: 'Raise the upload limit', headRef: 'upload-limit', additions: 57, deletions: 9, changedFiles: 5, checkRuns: checks(['test (node 22)'], '14:21'), recentActivity: [commit('13:00', 'c'.repeat(40)), commit('14:17', 'd'.repeat(40)), commit('14:18', 'e'.repeat(40))] });
  if (number === 44) return prDetail({ ...base, title: 'A setup page for new people', author: 'mira-example', headRef: 'setup', additions: 120, deletions: 4, changedFiles: 3, checkRuns: checks([], '12:00') });
  const merged = now >= at('17:55');
  const activity = [commit('16:10', 'a'.repeat(40)), thread(42, 42, '16:48', 'If the answer gets lost, the next try charges the card again. Each order needs its own key.', merged || resolved, now >= at('17:20')), review('16:48', 'COMMENTED', 9, 'a'.repeat(40)), commit('17:20', COMMIT), ...more,
    ...more.length > 0 ? [] : [review('17:33', 'APPROVED', 12, COMMIT)], timelineActivity({ actor: 'sam-example', eventType: 'merged', timestamp: iso('17:55'), remoteId: 13 })];
  const pushed = now >= at('17:20');
  return prDetail({ ...base, title: 'Retry failed payments', headRef: 'retries', viewerCanWrite: pushes, additions: pushed ? 102 : 38, deletions: pushed ? 18 : 6, changedFiles: pushed ? 6 : 2, checkRuns: checks([], pushed ? '17:25' : '16:30'), state: merged ? 'merged' : 'open',
    mergedAt: merged ? iso('17:55') : null, recentActivity: activity.filter(({ timestamp }) => Date.parse(timestamp ?? '') <= now) });
}

const step = (what: ChatWorkStep['what'], time: string, more: Partial<ChatWorkStep> = {}): ChatWorkStep => ({ what, at: at(time), ...more });
const START = step('start', '16:50'), READ = step('read', '16:52', { count: 7 }), CHANGE = step('change', '17:06', { count: 4, added: 64, removed: 12 });
const FIX: ChatWork = { kind: 'fix', pull: 'owner/repo#41', comments: [42], whom: [JANE.id], agent: true, again: false, steps: [START, READ, CHANGE, step('wait', '17:12')], now: { what: 'wait', since: at('17:12') } };
const TESTS: ChatWork = { ...FIX, steps: [START, READ, CHANGE, step('wait', '17:12', { took: 4 * MINUTE }), step('test', '17:16')], now: { what: 'test', since: at('17:16') } };
const { now: _now, ...REST } = FIX;
const PUSHED: ChatWork = { ...REST, steps: [...TESTS.steps.slice(0, 4), step('test', '17:16', { passed: true }), step('push', '17:20', { count: 1, commit: COMMIT })], end: { how: 'done', at: at('17:20') } };
const READS = [step('start', '17:22'), step('read', '17:24', { count: 5 }), step('check', '17:27'), step('person', '17:29')];
const REVIEW: ChatWork = { kind: 'review', pull: 'owner/repo#41', comments: [], whom: [SAM.id], agent: true, again: true, steps: READS, now: { what: 'person', since: at('17:29') } };
const { now: _then, ...ASKED } = REVIEW;
const APPROVED: ChatWork = { ...ASKED, steps: [...READS, step('post', '17:33', { verdict: 'approved' })], end: { how: 'done', at: at('17:33') } };

const say = (number: number, from: typeof SAM, time: string, text: string, work?: ChatWork): ChatMessage => ({ id: `message-${number}`, number, change: number, from, text, sentAt: at(time), deleted: false, reaches: [], reactions: [], ...work === undefined ? {} : { work, editedAt: work.end?.at ?? work.now?.since } });
const TALK = (fix: ChatWork | null, review: ChatWork | null) => [
  say(1, SAM, '16:31', `Could you take a look at ${PULL}?`), say(2, JANE, '16:48', `Almost there. One thing before I approve:\n\n${PULL}#discussion_r42`), say(3, SAM, '16:49', 'Good catch. My agent is on it.'),
  ...fix === null ? [] : [say(4, SAM, '16:50', '', fix)], say(5, JANE, '17:08', 'No rush. I’m around until six.'), say(6, JANE, '17:21', 'That was quick. Looking at it now.'), ...review === null ? [] : [say(7, JANE, '17:22', '', review)],
  say(8, JANE, '17:56', 'Same day. Let’s do it like this every time.'),
];
const talk = (id: string, members: ChatConversation['members'], messages: ChatMessage[], more: Partial<ChatConversation> = {}): ChatConversation => ({ id, status: 'open', members, unread: 0, mentions: 0, muted: false, pinned: false, pins: [], messages, whole: true, loading: false,
  past: null, threads: {}, latest: messages.at(-1)?.number ?? 0, change: 0, heard: 0, listed: true, ...more });
const TEAM = [SAM, JANE, MIRA, LEO, { id: 1005, login: 'ada-example' }, { id: 1006, login: 'noor-example' }];
const LEOS: ChatWork = { kind: 'review', pull: 'owner/repo#43', comments: [], whom: [SAM.id], agent: true, again: false, steps: [step('start', '14:09'), step('read', '14:10')], now: { what: 'read', since: at('14:10') } };
const CHECK: ChatWork = { kind: 'check', pull: 'owner/repo#43', comments: [], whom: [], agent: true, again: false, steps: [step('start', '14:22'), step('read', '14:22', { count: 3 }), step('change', '14:23')], now: { what: 'change', since: at('14:23') } };
const GROUP = (withWork = true) => [say(1, SAM, '14:05', 'https://github.com/owner/repo/pull/43 is ready. Five files, nothing scary.'), say(2, LEO, '14:09', 'I’ll take this one.'), ...withWork ? [say(3, LEO, '14:09', '', LEOS)] : [],
  say(4, JANE, '14:12', 'Good, then I’ll look at https://github.com/owner/repo/pull/44.'), say(5, SAM, '14:22', 'My agent is looking into the check.'), ...withWork ? [say(6, SAM, '14:22', '', CHECK)] : []];

function chatOf(you: typeof SAM, now: number, messages: ChatMessage[], group = GROUP()): ChatState {
  const other = you === SAM ? JANE : SAM;
  const read = (all: ChatMessage[]) => all.filter(({ sentAt }) => sentAt <= now);
  const [here, there] = [read(messages), read(group)];
  return { ...NO_CHAT, membership: you.login, link: 'connected', people: { privacy: { messages: 'shared', requests: 'anyone', findable: true, receipts: true }, notifications: { direct: true, mentions: true, groups: false, showText: false },
    friends: [{ github: other, shared: 3 }], incoming: [], outgoing: [], blocked: [], work: true },
  groups: { [TEAM_ID]: { id: TEAM_ID, name: 'owner/repo', general: GENERAL, muted: false, pinned: true, listed: true, people: TEAM.map(github => ({ github, admin: github === SAM })) } },
  conversations: Object.fromEntries([talk(TALK_ID, [{ github: you, read: here.at(-1)?.number ?? 0 }, { github: other, read: here.at(-1)?.number ?? 0 }], here, { pinned: true }),
    talk(GENERAL, [{ github: you, read: there.at(-1)?.number ?? 0 }], there, { topic: { group: TEAM_ID, name: 'General', last: there.at(-1)?.number ?? 0 } })].map(each => [each.id, each])) };
}

const calls: [string, ...unknown[]][] = [];
const zoomed: unknown[] = [];
let state = chatOf(JANE, at('16:49'), []);
let shares: SharedWork[] = [];
let tell: (next: SharedWork[]) => void = () => undefined;
let more: PullRequestDetailDto['recentActivity'] = [];
/** Why the next share or Resolve isn't taken. */
let refused: string | null = null;
const calledWith = (name: string) => calls.filter(([called]) => called === name).map(([, ...args]) => args);
const provider = (id: string, label: string, model: string) => ({ id, label, readiness: 'READY', diagnostic: '', selectedModel: model, selectedEffort: '', capabilities: { ...NO_AGENT_CAPABILITIES, permissionPolicies: ['AUTO'] },
  models: [{ id: model, name: model, description: '', efforts: [] }] });
const SETTINGS = { apiKeys: [], keyProviders: [], providers: [provider('codex', 'Codex', 'gpt-5.5'), provider('claude-code', 'Claude Code', 'opus')],
  agents: [{ type: 'DEVELOPMENT', explicit: true, configId: 'codex', label: 'Codex', model: 'gpt-5.5', modelLabel: '' }, { type: 'REVIEW', explicit: true, configId: 'claude-code', label: 'Claude Code', model: 'opus', modelLabel: '' }] };
const call = <T,>(name: string, answer: (...args: never[]) => T) => async (...args: never[]) => { calls.push([name, ...args]); return answer(...args); };

const { host, root } = createFixtureRoot('main');
const text = (selector: string, within: ParentNode = host) => element(selector, within).textContent ?? '';
/** What it says, without the letters that stand for a face. */
const words = (within: Element) => {
  const copy = within.cloneNode(true) as Element;
  for (const face of copy.querySelectorAll('.chat-work__by, .chat-work__face, .user-avatar, .avatar')) face.remove();
  return copy.textContent?.replace(/\s+/g, ' ').trim() ?? '';
};
const card = (index = 0) => [...host.querySelectorAll<HTMLElement>('.chat-work')][index];
const press = async (target: HTMLElement) => { flushSync(() => target.click()); await settle(); await settle(); };
const dialog = () => element<HTMLDialogElement>('dialog.sh-confirm-dialog');

/** The app as one of them has it at that time. */
async function show(you: typeof SAM, time: string, messages: ChatMessage[], { conversation = `${(you === SAM ? JANE : SAM).id}`, mine = [] as SharedWork[], group = GROUP() } = {}) {
  Date.now = () => at(time);
  shares = mine;
  state = chatOf(you, at(time), messages, group);
  await readChat();
  tell(shares);
  window.location.hash = `#/chats/${conversation}`;
  flushSync(() => root.render(<AgentAvailabilityProvider key={`${you.login} ${time} ${conversation}`}><ChatsPage /></AgentAvailabilityProvider>));
  await until(() => host.querySelector('.chat-embed .slate-prs') !== null, 'The pull request is read');
  await settle();
}

const shared = (id: string, conversation: string, about: Partial<SharedWork['about']> = {}): SharedWork => ({ id, conversation, over: false, source: { kind: 'task', taskId: 'task', workspaceId: 'repo', lane: 'codex' }, about: { kind: 'fix', pull: 'owner/repo#41', comments: [42], whom: [JANE.id], again: false, ...about } } as SharedWork);

export async function start(): Promise<void> {
  showPage();
  document.hasFocus = () => true;
  window.addEventListener(ZOOM_REFERENCE, event => { zoomed.push((event as CustomEvent).detail); });
  host.style.cssText = 'position:fixed;inset:0;display:block';
  const bridge: Record<string, unknown> = {
    getChat: async () => ({ number: 1, state }), chat: async () => undefined, getGitHubUserProfile: async () => null, listWorkspaces: async () => [{ id: 'repo', monitoredOwner: 'owner', monitoredRepo: 'repo' }],
    getDesktopGitHubViewer: async () => ({ accountId: 10, login: 'dana-example' }),
    fetchPullRequestDetailByRef: async (_repo: string, number: number) => { if (number === 99) throw new Error('Not Found'); return pull(number, Date.now(), more); }, fetchGitHubIssuePreview: async () => { throw new Error('Not Found'); },
    refreshPullRequestDetailByRef: async (_repo: string, number: number) => ({ full: true, detail: pull(number, Date.now(), more), status: null }),
    getModelSettings: async () => SETTINGS, refreshModelSettings: async () => SETTINGS, fetchMergeMode: async () => ({ mergeQueue: false }), fetchLocalMerge: async () => null,
    findPullRequestTask: async () => null, assignPullRequestAgent: call('assign', () => ({ taskId: 'task', workspaceId: 'repo' })), startAgentTurn: call('turn', () => ({ state: 'RUNNING' })),
    getAgentTask: async () => ({ id: 'task', workspaceId: 'repo', state: 'OPEN', version: 1, laneId: 'codex', checkoutRemovedAt: null, developmentContinuationUnfinished: false, mutationClaim: null }),
    findAgentReview: async () => null, startAgentReview: call('review', () => ({ id: 'review', workspaceId: 'repo' })),
    setReviewThreadResolved: call('resolve', ((_repo: string, _number: number, _comment: number, now: boolean) => {
      if (refused !== null) throw new Error(refused);
      resolved = now;
    }) as (...args: never[]) => void),
    getSharedWork: async () => shares, onSharedWork: (listener: typeof tell) => { tell = listener; return () => undefined; }, openInAppBrowser: call('browse', () => undefined),
    shareWork: call('share', ((request: ShareRequest) => {
      if (refused !== null) throw new Error(refused);
      const id = `shared-${shares.length + 1}`;
      shares = [{ ...request, id, over: false } as SharedWork, ...shares];
      tell(shares);
      return id;
    }) as (...args: never[]) => string),
    stopSharingWork: call('stop', ((id: string) => { shares = shares.map(each => each.id === id ? { ...each, over: true } : each); tell(shares); }) as (...args: never[]) => void),
  };
  Object.assign(window, { bridge: new Proxy(bridge, { get: (known, name) => name in known ? known[name as string]
    : String(name).startsWith('on') ? () => () => undefined : async () => { throw new Error(`No ${String(name)}`); } }) });
  localStorage.clear();
}

/** The author has the comment fixed from the chat, and says whether the reviewer sees how far it is. */
export async function fix(): Promise<void> {
  await show(SAM, '16:49', TALK(null, null));
  await until(() => host.querySelector('.chat-embed .lrc') !== null, 'The comment’s card');
  const foot = element('.chat-embed .lrc__foot', host);
  assert([...foot.querySelectorAll('button')].map(each => each.textContent).join() === 'Fix,Open pull request,Open on GitHub,Resolve', `What can be done with it: ${foot.textContent}`);
  assert(host.querySelector('.chat-embed__pull') === null, 'Nobody reviews their own pull request');
  await press(textButton('Fix', foot));
  await until(() => document.querySelector('dialog select') !== null, 'The agents are read');
  assert(text('h2', dialog()) === 'Start a task to fix this comment?' && text('p', dialog()) === 'It starts with jane-example’s comment and works on retries, the branch of #41.', `What starts: ${dialog().textContent}`);
  assert(element('[role=switch]', dialog()).getAttribute('aria-checked') === 'false', 'Nobody sees it unless it was chosen');
  assert(/^Share progress with jane-exampleIn this chat: .*Never its words or yours, commands, or code that isn’t pushed\.$/.test(text('.chat-show', dialog())), `Whom it shows what: ${text('.chat-show', dialog())}`);
  await press(element('[role=switch]', dialog()));
}
export async function fixed(): Promise<void> {
  await press(textButton('Start task', dialog()));
  await until(() => calledWith('share').length === 1, 'Its progress is shared');
  assert(calledWith('assign')[0][1] === 'owner/repo' && calledWith('turn').length === 1 && document.querySelector('dialog') === null, 'It started, and the dialog is gone');
  assert(JSON.stringify(calledWith('share')[0][0]) === JSON.stringify({ conversation: TALK_ID, source: { kind: 'task', taskId: 'task', workspaceId: 'repo', lane: 'codex' }, since: at('16:49'),
    about: { kind: 'fix', pull: 'owner/repo#41', comments: [42], whom: [JANE.id], again: false } }), `What is shared: ${JSON.stringify(calledWith('share')[0])}`);
  await press(textButton('Open task', element('.chat-embed .lrc__foot', host)));
  assert(JSON.stringify(zoomed.at(-1)) === JSON.stringify({ kind: 'task', taskId: 'task', workspaceId: 'repo' }) && calledWith('assign').length === 1, 'From then on it leads to its task');
}

/** It waits for its person, who answers in the task, and can stop showing it. */
export async function waits(): Promise<void> {
  await show(SAM, '17:14', TALK(FIX, null), { mine: [shared('message-4', TALK_ID)] });
  assert(/^Your agentFixes jane-example’s comment on payments\.ts:4224mWaiting for you, 2mAnswer/.test(words(card())), `Your own: ${words(card())}`);
  assert(text('.slate-convo .chat-work-row') === 'Your agent waits for you', `And in the list: ${text('.slate-convo')}`);
  await press(textButton('Answer', card()));
  assert((zoomed.at(-1) as { kind: string }).kind === 'task', 'Answer opens the task');
}
export async function stops(): Promise<void> {
  assert(text('.chat-work__seen', card()) === 'jane-example sees these stepsStop sharing', `Who sees it: ${text('.chat-work__seen', card())}`);
  await press(textButton('Stop sharing', card()));
  assert(calledWith('stop').at(-1)?.[0] === 'message-4' && card().querySelector('.chat-work__seen') === null, 'It isn’t shown any more');
}

/** The reviewer follows it, folded and unfolded. */
export async function live(): Promise<void> {
  await show(JANE, '17:17', TALK(TESTS, null));
  assert(/^sam-example’s agentFixes your comment on payments\.ts:4227mRunning the tests$/.test(words(card())), `Another’s: ${words(card())}`);
  assert(card().querySelectorAll('.chat-work__trail > span').length === 5 && card().querySelector('img[alt=""]') !== null && card().querySelector('.slate-agent-provider, [data-provider]') === null, 'Its steps so far, and not which agent it is');
  assert(host.querySelector('.slate-convo.is-unread, .slate-convo-unread') === null && text('.slate-convo .chat-work-row') === 'Agent is running the tests', `The list says how far it is, without a number: ${text('.slate-convo')}`);
  await press(element('.chat-work__fold', card()));
  const lines = [...card().querySelectorAll('.slate-tl-item')].map(line => [...line.querySelectorAll('.slate-tl-text, .slate-tl-aside')].map(part => part.textContent?.replace(/\s+/g, ' ').trim()).join('|'));
  assert(JSON.stringify(lines) === JSON.stringify([`Started|${shown('16:50')}`, `Read 7 files|${shown('16:52')}`, `Changed 4 files +64 −12|${shown('17:06')}`, `Waited for sam-example, 4m|${shown('17:12')}`, 'Running the tests|now']), `Each step with its time: ${JSON.stringify(lines)}`);
  assert(element('.chat-work__fold', card()).getAttribute('aria-expanded') === 'true', 'It says that it’s unfolded');
}

/** In a narrow window it's no wider than the chat, and what it says goes on another line. */
export async function narrow(): Promise<void> {
  const log = element('.chat-log', host);
  await until(() => getComputedStyle(element('.chat-links', host)).display === 'none', 'No room for the panel');
  assert(log.scrollWidth <= log.clientWidth && card().getBoundingClientRect().right <= log.getBoundingClientRect().right, `Nothing scrolls sideways: ${log.scrollWidth} in ${log.clientWidth}`);
}

/** Pushed: the reviewer sees what changed, and can review again. */
export async function done(): Promise<void> {
  await show(JANE, '17:20', TALK(PUSHED, null));
  await until(() => host.querySelector('.chat-embed__pull') !== null, 'What was pushed is read');
  await until(() => card().querySelector('button.slate-btn, .chat-work__now button') !== null, 'What to do next');
  assert(/Fixed your comment on payments\.ts:4230mPushed 8be21f0 Tests passedSee what changed$/.test(words(card())), `How it ended: ${words(card())}`);
  assert(text('.slate-convo .chat-work-row') === 'Agent fixed your comment', `In the list: ${text('.slate-convo')}`);
  assert(![...host.querySelectorAll('.slate-sysmsg')].some(line => line.textContent?.includes('pushed')), 'The card says that it pushed, so no line does');
  await press(textButton('See what changed', card()));
  assert(JSON.stringify(zoomed.at(-1)) === JSON.stringify({ kind: 'pull', repo: 'owner/repo', number: 41, commits: { first: COMMIT, last: COMMIT } }), `It opens on the new commit: ${JSON.stringify(zoomed.at(-1))}`);
}
export async function ask(): Promise<void> {
  await show(JANE, '17:21', TALK(PUSHED, null));
  await until(() => host.querySelector('.chat-embed__pull') !== null, 'What was pushed is read');
  await press(textButton('Review again', element('.chat-embed__pull', host)));
  await until(() => document.querySelector('dialog select') !== null, 'The agents are read');
  assert(text('h2', dialog()) === 'Review what changed in #41?' && text('p', dialog()) === '1 commit since your last review. The agent reads it first, then you decide what to post.', `What starts: ${dialog().textContent}`);
  assert(element<HTMLSelectElement>('select', dialog()).value === 'claude-code', 'The agent that reviews is picked');
  assert(/^Show sam-example how far the review isIn this chat: .*Never what it found, until you post it\.$/.test(text('.chat-show', dialog())), `Whom it shows what: ${text('.chat-show', dialog())}`);
  assert(element('[role=switch]', dialog()).getAttribute('aria-checked') === 'false', 'The other account’s choice to share stays with that account');
  await press(element('[role=switch]', dialog()));
}
export async function asked(): Promise<void> {
  const before = calledWith('share').length;
  refused = 'The server did not answer';
  await press(textButton('Start review', dialog()));
  await until(() => document.querySelector('dialog') === null, 'It started all the same');
  assert(calledWith('review').length === 1 && calledWith('share').length === before + 1, 'Once each');
  refused = null;
  await until(() => host.querySelector('.chat-embed__pull')?.textContent?.startsWith('Open review') === true || text('.chat-embed__pull footer').startsWith('Open review'), 'From then on it leads to the review');
  await press(textButton('Open review', element('.chat-embed__pull', host)));
  assert(JSON.stringify(zoomed.at(-1)) === JSON.stringify({ kind: 'review', workspaceId: 'repo', reviewId: 'review' }), 'It opens the review');
}

const thread42 = () => element('.chat-embed > .lrc', host);
/** What can be done with the comment, as far as it shows. */
const offers = () => [...thread42().querySelectorAll<HTMLElement>('.lrc__foot button')].filter(each => each.checkVisibility()).map(each => each.textContent).join();
const stands = () => thread42().querySelector('.lrc__resolved') === null ? 'open' : 'resolved';

/** The reviewer resolves her comment in the chat once it's fixed; what GitHub didn't take isn't claimed. */
export async function resolves(): Promise<void> {
  await show(JANE, '17:22', TALK(PUSHED, null));
  await until(() => host.querySelector('.chat-embed > .lrc') !== null, 'The comment’s card');
  assert(offers() === 'Open pull request,Open on GitHub,Resolve' && stands() === 'open', `Hers to resolve: ${offers()}`);
  refused = 'GitHub did not answer';
  await press(textButton('Resolve', thread42()));
  await until(() => thread42().querySelector('.lrc__foot [role=alert]')?.textContent === 'Not resolved. GitHub did not answer', 'Why it didn’t work');
  assert(stands() === 'open' && offers().endsWith('Resolve'), 'It’s still open, and can be tried again');
}
export async function resolvedIt(): Promise<void> {
  refused = null;
  const before = calledWith('resolve').length, target = textButton('Resolve', thread42());
  // GitHub answers before the second press of the double click, whose button then says Unresolve.
  for (const detail of [1, 2]) {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
    await settle();
  }
  assert(calledWith('resolve').length === before + 1, `Asked once: ${JSON.stringify(calledWith('resolve'))}`);
  await until(() => stands() === 'resolved' && offers().endsWith('Unresolve'), `It says so: ${offers()}`);
  assert(JSON.stringify(calledWith('resolve').at(-1)) === JSON.stringify(['owner/repo', 41, 42, true, { accountId: 10 }]) && thread42().querySelector('[role=alert]') === null, `What GitHub was asked: ${JSON.stringify(calledWith('resolve'))}`);
  await until(() => text('.chat-links').includes('jane-example on #41 · Resolved'), 'And so does the row beside the chat');
  const back = textButton('Unresolve', thread42());
  back.blur();
  await until(() => getComputedStyle(back).opacity === '0', 'Taking it back isn’t in the way');
}
export async function unresolves(): Promise<void> {
  const back = textButton('Unresolve', thread42());
  back.focus();
  await until(() => getComputedStyle(back).opacity === '1', 'The keyboard finds it');
  await press(back);
  await until(() => stands() === 'open' && offers().endsWith(',Resolve'), `Open again: ${offers()}`);
  assert(calledWith('resolve').at(-1)?.[3] === false && !resolved, 'GitHub has it so');
}
/** A narrow card keeps what can be done on one line; and whoever GitHub wouldn't let has no button. */
export async function slim(): Promise<void> {
  const foot = element('.lrc__foot', thread42());
  await until(() => offers() === 'Open pull request,Resolve', `Open on GitHub makes room: ${offers()}`);
  assert(foot.getBoundingClientRect().height < 40, `On one line: ${foot.getBoundingClientRect().height}`);
  pushes = false;
  // Later than a card keeps what it read.
  await show(JANE, '17:26', TALK(PUSHED, null));
  await until(() => host.querySelector('.chat-embed > .lrc') !== null, 'The comment’s card');
  assert(offers() === 'Open pull request', `Not hers to resolve: ${offers()}`);
  pushes = true;
}

/** The author follows the review, then the whole story of the pull request. */
export async function reviewed(): Promise<void> {
  await show(SAM, '17:30', TALK(PUSHED, REVIEW), { mine: [{ ...shared('message-4', TALK_ID), over: true } as SharedWork] });
  assert(/Pushed 8be21f0 Tests passedOpen task$/.test(words(card())), `Your own leads to its task: ${words(card())}`);
  assert(/^jane-example’s reviewLooks at what changed in #418mjane-example goes through its points$/.test(words(card(1))), `The review: ${words(card(1))}`);
  await press(element('.chat-work__fold', card(1)));
  assert(/The agent read what changed in 5 files.*The agent checked its points.*jane-example goes through them/.test(words(card(1))), `Its steps: ${words(card(1))}`);
}
/** The author sees that only the comment is left after the approval, and resolves it there: the comment's card says so, too. */
const nextSays = () => [...host.querySelectorAll('.chat-next .chat-two > span, .chat-next button')].map(each => each.textContent).join(' | ');
export async function last(): Promise<void> {
  await show(SAM, '17:45', TALK(PUSHED, null), { mine: [{ ...shared('message-4', TALK_ID), over: true } as SharedWork] });
  await until(() => nextSays() === '1 unresolved comment | jane-example on payments.ts:42 | Open | Resolve', `What the merge waits for: ${nextSays()}`);
  assert(stands() === 'open' && offers() === 'Open task,Open pull request,Open on GitHub,Resolve', `And on its card: ${offers()}`);
}
export async function lastDone(): Promise<void> {
  await press(textButton('Resolve', element('.chat-next', host)));
  await until(() => nextSays() === 'CI passed | 12 of 12 checks | Merge', `The merge is next: ${nextSays()}`);
  assert(stands() === 'resolved' && offers().endsWith('Unresolve'), `Its card says it, too: ${offers()}`);
}
export async function story(): Promise<void> {
  await show(SAM, '17:56', TALK(PUSHED, APPROVED), { mine: [{ ...shared('message-4', TALK_ID), over: true } as SharedWork] });
  await until(() => host.querySelector('.chat-links .agt-pr-icon.is-merged') !== null, 'It’s merged');
  assert([...host.querySelectorAll('.slate-sysmsg')].map(line => line.textContent).join().includes('You merged'), 'What GitHub tells is a line');
  assert(stands() === 'resolved' && offers() === 'Open task,Open pull request,Open on GitHub', `After the merge nothing is left to resolve: ${offers()}`);
  assert(![...host.querySelectorAll('.slate-sysmsg')].some(line => line.textContent?.includes('approved')), 'The review’s card says that it approved');
  await press(button('Show what happened with #41', host));
  const lines = [...host.querySelectorAll('.chat-story .slate-tl-item')].map(words);
  assert(JSON.stringify(lines) === JSON.stringify([`sam-example shared it here${shown('16:31')}`, `jane-example commented on payments.ts:42${shown('16:48')}`, `sam-example’s agent started on it${shown('16:50')}`, `sam-example’s agent pushed 1 commit${shown('17:20')}`,
    `jane-example’s agent read what changed${shown('17:24')}`, `jane-example approved${shown('17:33')}`, `sam-example merged it into main${shown('17:55')}`]), `The story: ${JSON.stringify(lines)}`);
  assert(text('.chat-story > p') === 'From sharing it to the merge: 1h 24m', `How long it took: ${text('.chat-story > p')}`);
}

/** In a group two are at work at once, and what GitHub tells stands between. */
export async function group(): Promise<void> {
  await show(JANE, '14:23', TALK(null, null), { conversation: `topic/${GENERAL}` });
  await until(() => host.querySelectorAll('.slate-sysmsg').length >= 2, 'What GitHub tells');
  const lines = [...host.querySelectorAll('.slate-sysmsg-text')].map(line => line.textContent?.replace(/\s+/g, ' ').trim());
  assert(JSON.stringify(lines) === JSON.stringify(['sam-example pushed 2 commits to #43', 'Checks failed on #43: test (node 22)']), `Pushes are one line, and a failed check: ${JSON.stringify(lines)}`);
  assert(/^leo-example’s reviewLooks at #4314mThe agent reads the change$/.test(words(card())), `One: ${words(card())}`);
  assert(/^sam-example’s agentFixes a failed check on #431mChanging the code$/.test(words(card(1))), `The other: ${words(card(1))}`);
}

const readers = (you: typeof SAM): Readers => ({ you, others: [you === SAM ? JANE : SAM] });
const ended = (how: NonNullable<ChatWork['end']>['how'], time: string, steps = FIX.steps.slice(0, 3)): ChatWork => ({ ...REST, steps, end: { how, at: at(time) } });
const HAND = { ...ASKED, again: false, agent: false, steps: [step('start', '17:05')], now: { what: 'person' as const, since: at('17:05') } };
const CHANGES: ChatWork = { ...ASKED, steps: [...READS, step('post', '17:36', { verdict: 'changes', count: 2 })], end: { how: 'done', at: at('17:36') } };
const CASES: [string, typeof SAM, typeof SAM, ChatWork, boolean?][] = [
  ['Asleep', JANE, SAM, { ...TESTS, awaySince: at('17:10') }], ['Stopped sharing', JANE, SAM, ended('unshared', '17:10')],
  ['Failed', JANE, SAM, ended('failed', '17:08')], ['Can’t open it', MIRA, SAM, { ...TESTS, pull: 'owner/other#99' }],
  ['Stopped', JANE, SAM, ended('stopped', '16:59')], ['By hand', SAM, JANE, HAND],
  ['Not pushed', JANE, SAM, ended('done', '17:16')], ['Approved', SAM, JANE, APPROVED],
  ['Waits for you', SAM, SAM, FIX, true], ['Changes', SAM, JANE, CHANGES],
];

/** Every other way it can stand. */
export async function cases(): Promise<void> {
  // Two comments of the review that asks for changes, of which each can be fixed.
  more = [thread(61, 12, '17:34', 'This leaks the key.'), thread(62, 77, '17:35', 'Name it after the order.'), review('17:36', 'CHANGES_REQUESTED', 10, COMMIT)];
  await show(SAM, '17:40', TALK(PUSHED, null));
  // What was read stays; only how long each goes on is by the clock.
  Date.now = () => at('17:17');
  flushSync(() => root.render(<AgentAvailabilityProvider key="cases"><div className="chat-log" style={{ display: 'grid', gridTemplateColumns: '460px 460px', gap: 24, padding: 24, alignContent: 'start' }}>
    {CASES.map(([name, you, from, work, own], index) => <div key={name} data-case={name}><WorkCard message={{ id: `case-${index}`, from, sentAt: at('16:50'), work } as WorkMessage} readers={readers(you)} share={own ? shared(`case-${index}`, TALK_ID) : undefined} conversation={TALK_ID} /></div>)}
    <div>{[FIX, TESTS, PUSHED].map((work, index) => <p key={index}><WorkRow {...workLine({ id: '', from: SAM, sentAt: 0, work }, readers(JANE))} /></p>)}</div>
  </div></AgentAvailabilityProvider>));
  const says = (name: string) => words(element(`[data-case="${name}"]`));
  await until(() => says('Asleep').includes('payments.ts:42') && says('Can’t open it').includes('can’t open') && says('Changes').includes('Fix'), 'Each is read');
  const wanted: Record<string, RegExp> = {
    Asleep: /20mPaused since [^.]+\. sam-example’s Mac is asleep or offline\.$/, 'Stopped sharing': /20msam-example stopped sharing at [^.]+\.$/, Failed: /18mDidn’t finish\. Nothing was pushed\.$/,
    'Can’t open it': /^sam-example’s agentWorks on a pull request you can’t open27mRunning the tests$/, Stopped: /9mStopped by sam-example\. Nothing was pushed\.$/, 'By hand': /^jane-example’s reviewLooks at #4112mjane-example reads the change$/,
    'Not pushed': /26mDone\. Not pushed yet\.$/, Approved: /11mApproved$/, 'Waits for you': /Waiting for you, 5mAnswerjane-example sees these stepsStop sharing$/, Changes: /14mAsked for changes, 2 commentsFix both$/,
  };
  for (const [name, words] of Object.entries(wanted)) assert(words.test(says(name)), `${name}: ${says(name)}`);
  assert([...host.querySelectorAll('.chat-work-row')].map(row => row.textContent).join() === 'Agent waits for an answer,Agent is running the tests,Agent fixed your comment', 'The list of chats');
}
/** What stands for a tone keeps apart from the card in the dark, too. */
export async function dark(): Promise<void> {
  document.documentElement.dataset.theme = 'green-dark';
  await settle();
}
export async function both(): Promise<void> {
  delete document.documentElement.dataset.theme;
  const turns = calledWith('turn').length;
  await press(textButton('Fix both', element('[data-case="Changes"]', host)));
  await until(() => document.querySelector('dialog select') !== null, 'The agents are read');
  assert(text('h2', dialog()) === 'Start a task to fix these 2 comments?', `Both at once: ${text('h2', dialog())}`);
  await press(textButton('Start task', dialog()));
  await until(() => calledWith('turn').length === turns + 1, 'One turn');
  const { message } = calledWith('turn').at(-1)?.[0] as { message: string };
  assert(message.includes('This leaks the key.') && message.includes('Name it after the order.') && message.includes('src/payments.ts:77'), `With both comments: ${message}`);
  more = [];
}

/** On the page of the work itself: each chat that mentioned its pull request, with a switch. */
export async function page(): Promise<void> {
  Date.now = () => at('17:17');
  localStorage.clear();
  state = chatOf(SAM, at('17:17'), TALK(TESTS, null), [...GROUP(), say(9, SAM, '15:00', `And ${PULL} needs a second pair of eyes.`)]);
  await readChat();
  shares = [shared('message-4', TALK_ID)];
  tell(shares);
  flushSync(() => root.render(<div key="page" style={{ display: 'flex', justifyContent: 'flex-end', padding: '10px 120px', borderBottom: '1px solid var(--border)' }}>
    <ShareProgress pull="owner/repo#41" source={{ kind: 'task', taskId: 'task', workspaceId: 'repo', lane: 'codex' }} kind="task" /></div>));
  await settle();
  const chip = () => element<HTMLButtonElement>('.chat-shared > button', host);
  assert(chip().textContent === 'Shared', 'It says that someone sees it');
  await press(chip());
  const rows = [...document.querySelectorAll('.chat-shared__chat')].map(row => `${words(row)} ${row.querySelector('[role=switch]')?.getAttribute('aria-checked')}`);
  assert(JSON.stringify(rows) === JSON.stringify(['jane-example true', 'owner/repo6 people false']), `Each chat it was mentioned in, the last first: ${JSON.stringify(rows)}`);
}
export async function paged(): Promise<void> {
  const toggles = () => [...document.querySelectorAll<HTMLButtonElement>('.chat-shared__chat [role=switch]')];
  await press(toggles()[1]);
  const [sent] = calledWith('share').at(-1) as [ShareRequest];
  assert(sent.conversation === GENERAL && sent.about.kind === 'fix' && sent.about.comments.join() === '42' && toggles()[1].getAttribute('aria-checked') === 'true', `The group sees the same work: ${JSON.stringify(sent)}`);
  await press(toggles()[0]);
  await press(toggles()[1]);
  assert(calledWith('stop').length >= 2 && element('.chat-shared > button', host).getAttribute('aria-label') === 'Share progress', 'Off in both, nobody sees it');
  refused = 'You can show at most 20 at once.';
  await press(toggles()[0]);
  await until(() => document.querySelector('.chat-shared__chat [role=alert]')?.textContent?.includes('at most 20') === true && toggles()[0].getAttribute('aria-checked') === 'false', 'Why it isn’t shown stands on its row');
  refused = null;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await until(() => document.querySelector('.chat-shared__chats') === null, 'Escape closes it');
}
