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
import type { GoogleMailSummary, GoogleMessage, GoogleStatus } from '@shifting/google/contracts';
import App from '../App';
import { parseAgentEventSequence } from '../agents/events';
import { agentTurn, createPreviewBridge, PREVIEW_CATALOG, previewTask } from '../agents/fixtures/previewBridge';
import { linksBlock } from '../agents/pageBlocks';
import { zoomReference } from '../githubReference';
import { startItemFixture } from '../home/fixtures/startItem';
import { jiraConnection, jiraDetail, jiraIssue } from '../jira/fixtures/jira';
import { reviewDraftFixture } from '../pulls/agent-review/fixtures/review';
import { entry } from '../pulls/fixtures/pullStory';
import { pr, prDetail, timelineActivity, timelineComment } from '../pulls/fixtures/pullRequest';
import { rule, SLACK as SLACK_STEP, step, ticket as stepTicket } from '../pulls/fixtures/pullStepsBrowser';
import type {
  AgendaDto, AgentTaskDto, AssistantViewDto, Bridge, CreateAgentTaskRequest, InAppBrowserState, InAppBrowserTab, PullRequestDetailDto, PullRequestDto, RepositoryIssueSnapshotDto,
  SlackCardDto, TimelineEntry, TurnStartDto,
} from '../types';
import { openInPlace } from '../workListOpening';
import { workspaceFixture } from '../workspaces/fixtures/workspace';
import { assert, changeInput, element, settle, until } from './harness';
import { createFixtureRoot } from './reactFixture';
import { workRef } from './workRefs';
import '../index.css';

// The website's pictures of the places where a task starts, and of what it ends in, each taken from the whole app over one made-up story:
// uploads over 10 MB fail without a reason. A ring stands around what to press. Once its picture is taken it is pressed: a task starts, its
// box opens, or the Assistant gets the words, each with what stood there.

const REPO = 'example/harbor';
const TITLE = 'Uploads over 10 MB fail without a reason';
const workspace = workspaceFixture({ id: 'ws1', name: REPO, selectedOwner: 'example', selectedRepo: 'harbor', monitoredOwner: 'example', monitoredRepo: 'harbor',
  lastCodeSyncAt: '2026-12-01T00:00:00Z' });
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const daysAgo = (days: number) => minutesAgo(days * 24 * 60);

const post = (ts: string, authorId: string, authorName: string, text: string, minutes: number) =>
  ({ ts, authorId, authorName, text, permalink: `https://example.slack.com/archives/C1/p${ts.replace('.', '')}`, sentAt: minutesAgo(minutes) });
const THREAD = [
  post('1796720000.000100', 'U1', 'Sam Ortiz', 'A customer’s 14 MB video fails to upload, and the page doesn’t say why. Is the limit 10 or 20 MB?', 14),
  post('1796720300.000100', 'U2', 'Riley Park', 'The docs say 20. The server seems to stop at 10.', 9),
];
const CARD: SlackCardDto = {
  key: 'slack:C1:1796720000.000100', serverId: 'T1', channelId: 'C1', channelName: '#uploads', threadTs: THREAD[0].ts, kind: 'MENTION', yours: false,
  group: null, handoff: null, posts: [THREAD[0]],
};
const HANDED = 'which limit is right, and where is it set?';

const SAM = { accountId: 'sam', displayName: 'Sam Ortiz', avatarUrl: null };
const TICKET = {
  ...jiraIssue, id: '10007', key: 'DEMO-7', url: 'https://example.atlassian.net/browse/DEMO-7', title: TITLE, type: 'Bug', labels: ['uploads'],
  parent: null, updatedAt: minutesAgo(90), body: 'A 14 MB video stops at 99% and the page only says that the upload failed.\n\n'
    + '- Say what went wrong and how large a file may be.\n- The docs promise 20 MB, so the server has to take that.',
  workspace: { id: workspace.id, name: REPO },
};
const TICKET_DETAIL = {
  ...jiraDetail(TICKET), project: 'Harbor', reporter: SAM, peopleFields: [], teamFields: [], attachments: [], fieldValues: [{ id: 'created', name: 'Created', value: daysAgo(2) }],
  comments: [{ id: 'c1', parentId: null, author: SAM, body: 'Support got three more of these this week.', created: minutesAgo(90), updated: minutesAgo(90), mine: false, editableText: null }],
};
const ISSUE: RepositoryIssueSnapshotDto['issues'][number] = {
  id: 41, epicId: 'ISSUE:github.com:41', number: 41, title: TITLE, author: 'riley', authorAvatarUrl: '', htmlUrl: `https://github.com/${REPO}/issues/41`, labels: ['bug'],
  assignees: [], commentCount: 2, createdAt: daysAgo(3), updatedAt: minutesAgo(120),
  body: 'Drop a 14 MB video on the upload page. It stops at 99% and only says **Upload failed**.\n\nExpected: the page says how large a file may be. The docs promise 20 MB.',
};
const ISSUE_DETAIL = { repositoryId: 100, issueNumber: ISSUE.number, timeline: [], currentType: null, availableTypes: [], refreshedAt: ISSUE.updatedAt, standing: null };

const ANA = { name: 'Ana Ruiz', email: 'ana@example.com' };
const YOU = { name: '', email: 'you@example.com' };
const GOOGLE: GoogleStatus = { connector: { state: 'READY', step: 0, failure: null }, signIn: null,
  accounts: [{ profile: 'p1', accountId: 'people/1', email: YOU.email, name: 'You', state: 'READY', problem: null }] };
const mail = (id: string, from: typeof ANA, subject: string, snippet: string, minutes: number, extra: Partial<GoogleMailSummary> = {}): GoogleMailSummary =>
  ({ id, threadId: id, from, subject, snippet, date: minutesAgo(minutes), unread: false, starred: false, attachments: false, ...extra });
const MAIL = mail('m1', ANA, 'Upload limit for the Friday demo', 'Our demo uploads a 14 MB video, and it fails without a reason.', 32);
const MAILBOX = [MAIL,
  mail('m2', { name: 'Riley Park', email: 'riley@example.com' }, 'Release notes for Thursday', 'Two lines are still missing.', 150),
  mail('m3', { name: 'Sam Ortiz', email: 'sam@example.com' }, 'Support hours over the holidays', 'We are two people from Monday on.', 1500)];
const LETTER: GoogleMessage = {
  id: MAIL.id, threadId: MAIL.threadId, from: ANA, to: [YOU], cc: [], replyTo: [], subject: MAIL.subject, date: MAIL.date, html: null, quoted: '', attachments: [], starred: false,
  text: 'Hi,\n\nour demo on Friday uploads a 14 MB video, and it fails without a reason. The limits page says 20 MB. Can it take that by Thursday?\n\nThank you\nAna',
};

const PAGE: InAppBrowserTab = { id: 'limits', url: 'https://wiki.example.com/uploads/limits', title: 'Upload limits', name: null, favicon: null, pinned: false, canGoBack: false,
  canGoForward: false, loading: false, error: null, audible: false, muted: false, spaceId: 'default', type: 'plain', history: false, zoom: 1 };
const PAGE_TEXT = 'Upload limits\nA single file may have up to 20 MB on every plan.\nA file that is larger is refused before it is sent, with the limit in the message.';
const PAGE_WORDS = 'Make the server take what this page promises';

const OPEN = 61, MERGED = 58;
const CHECKS = ['Build', 'Unit tests', 'Browser tests', 'Lint'].map((name, index) =>
  ({ remoteId: index + 1, name, status: 'completed', conclusion: 'success', category: 'successful' }) as PullRequestDetailDto['checkRuns'][number]);
const APPROVED = { reviewers: [{ login: 'riley', avatarUrl: null, state: 'APPROVED' }], approvalCount: 1, checkRuns: CHECKS, ciStatus: 'PASSING' as const, viewerCanWrite: true };
const PULLS: Record<number, Partial<PullRequestDetailDto>> = {
  [MERGED]: { ...APPROVED, state: 'merged', title: 'Raise the upload limit to 20 MB', additions: 38, deletions: 12, changedFiles: 4,
    createdAt: daysAgo(4), updatedAt: daysAgo(2), mergedAt: daysAgo(2), headRef: 'you/upload-limit',
    body: 'The server reads the limit from the settings and takes files up to 20 MB, as the docs promise.',
    recentActivity: [
      timelineActivity({ actor: 'riley', eventType: 'review_thread', timestamp: daysAgo(3) }, { path: 'src/upload/limits.ts', line: 12, side: 'RIGHT',
        comments: [timelineComment({ actor: 'riley', body: 'The page still says only “Upload failed”. A next step?', timestamp: daysAgo(3) })] }),
      timelineActivity({ actor: 'riley', eventType: 'merged', timestamp: daysAgo(2), remoteId: 9 }),
    ] },
  [OPEN]: { ...APPROVED, state: 'open', title: 'Say why an upload fails', additions: 126, deletions: 31, changedFiles: 7, createdAt: minutesAgo(200), updatedAt: minutesAgo(12),
    headRef: 'you/say-why-an-upload-fails', body: 'A file that was too large only said that the upload failed. The page now names the limit before anything is sent, '
      + 'and the server takes the 20 MB that the docs promise.\n\nFixes #41',
    recentActivity: [
      timelineActivity({ actor: 'riley', eventType: 'commented', timestamp: minutesAgo(40), body: 'Tried it with a 14 MB and a 24 MB video. The message is clear now.', remoteId: 21 }),
      timelineActivity({ actor: 'riley', eventType: 'reviewed', timestamp: minutesAgo(38), remoteId: 22 }, { state: 'APPROVED' }),
    ] },
};
const pull = (number: number) => prDetail({ id: number, repo: REPO, number, author: 'you', htmlUrl: `https://github.com/${REPO}/pull/${number}`, ...PULLS[number] });

const SLACK_REF = workRef('slack', 'Slack, #uploads', '', { address: THREAD[0].permalink });
const ANSWER_TASK = workRef('task', 'task:answer', 'Which upload limit is right?', { facts: '1 turn', workspaceId: workspace.id });
const TICKET_REF = workRef('jira', 'DEMO-7', TITLE, { facts: 'In progress · 2 comments', address: TICKET.url });
const ISSUE_REF = workRef('issue', `${REPO}#41`, TITLE, { facts: 'open · 2 comments', state: 'open', address: ISSUE.htmlUrl });
const PAGE_REF = workRef('page', PAGE.url, PAGE.title, { facts: '3 links', address: PAGE.url });
const MERGED_REF = workRef('pull', `${REPO}#${MERGED}`, 'Raise the upload limit to 20 MB', { facts: 'merged', state: 'merged',
  address: `https://github.com/${REPO}/pull/${MERGED}` });
const TASK = 'task-61', TASK_TITLE = 'Say why an upload fails';
const STORY: TimelineEntry[] = [
  { ...entry('agent:dev', '20T10:00', 'Worked on', 'codex', { links: [workRef('task', `task:${TASK}`, TASK_TITLE, { facts: '2 turns', workspaceId: workspace.id })] }),
    at: minutesAgo(230) },
  { ...entry('started:TASK:dev', '20T10:00', 'Started from', 'DEMO-7', { links: [SLACK_REF, ANSWER_TASK, TICKET_REF] }), at: minutesAgo(230) },
];

/** What the task on the ticket shows: how it began, what its agent was told, and the answer. */
const TOLD: TurnStartDto = { from: [TICKET_REF, ANSWER_TASK, SLACK_REF], links: [PAGE_REF, ISSUE_REF, MERGED_REF], more: 0, earlier: [], unread: [], again: false };
const PAGE_LINKS = linksBlock({ title: PAGE.title, url: PAGE.url,
  links: [{ url: TICKET.url, text: 'Known problem' }, { url: ISSUE.htmlUrl, text: 'Issue 41' }, { url: MERGED_REF.address ?? '', text: 'Limit raised' }] });
const PAGE_LINES = `Text of “${PAGE.title}” from ${PAGE.url}:\n\`\`\`\n${PAGE_TEXT}\n\`\`\`\n\n${PAGE_LINKS}`;
const event = (sequence: number, type: string, payload: object) => ({ schemaVersion: 2, eventId: `event-${sequence}`, sequence, taskId: TASK, turnId: 'turn-1', type, payload,
  occurredAt: minutesAgo(230 - sequence), source: { providerThreadId: 'thread-1', parentProviderThreadId: null, logicalAgentPath: null, providerTurnId: 'turn-1',
    providerItemId: `item-${sequence}`, providerEventId: `event-${sequence}` } });
const EVENTS = parseAgentEventSequence([
  event(1, 'user_message', { text: `Implement DEMO-7: ${TITLE}`, attachments: [], deliveryKind: 'TURN' }),
  event(2, 'lifecycle', { phase: 'TURN_STARTED', message: 'Started' }),
  event(3, 'file_change', { state: 'COMPLETED', relativePath: 'src/upload/limits.ts', change: 'MODIFIED', diff: '@@ -1 +1 @@' }),
  event(4, 'command', { state: 'COMPLETED', argv: ['npm', 'test'], output: '48 tests passed', exitCode: 0, truncated: false }),
  event(5, 'assistant_message', { messageKind: 'ANSWER', phase: 'FINAL', text: 'The server takes 20 MB since #58. What was left is the page, which kept a limit of its own.\n\n'
    + '- The page reads the limit from the server now.\n- A file that is too large is refused before it is sent, and the message says how large it may be.' }),
  event(6, 'lifecycle', { phase: 'TURN_COMPLETED', message: 'Completed' }),
]);
const devTask = (): AgentTaskDto => ({ ...previewTask(workspace.id, TASK), title: TASK_TITLE, generatedBranch: 'you/say-why-an-upload-fails', laneId: 'codex',
  defaults: { model: 'gpt-5.6-codex', effort: 'high', permissionPolicy: 'AUTO' } });

const agenda: AgendaDto = { day: new Date().toLocaleDateString('en-CA'), generatedAt: minutesAgo(60), calendar: null, stepUp: null, lesson: null, lessons: {}, stories: {}, reads: {},
  items: [], waiting: [] };
let browser: InAppBrowserState = { tabs: [], activeTabId: null, spaces: [{ id: 'default', name: 'Work' }], linksSpace: null };
let browserChanged: (state: InAppBrowserState) => void = () => {};
const setBrowser = (next: Partial<InAppBrowserState>) => { browser = { ...browser, ...next }; browserChanged(browser); };
let toggleBar: (open?: boolean) => void = () => {};
/** The tasks that the app asked for, and the messages the Assistant got. */
const started: CreateAgentTaskRequest[] = [];
const asked: unknown[][] = [];

/** A web page is a view of its own over the app's window, so the picture gets a stand-in at its place. */
function drawPage({ x, y, width, height }: { x: number; y: number; width: number; height: number }): void {
  const page = document.querySelector<HTMLElement>('#web-page') ?? document.body.appendChild(Object.assign(document.createElement('article'), { id: 'web-page' }));
  page.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:${width}px;height:${height}px;z-index:2147483000;overflow:hidden;box-sizing:border-box;padding:40px 48px;`
    + 'background:#f7f7f5;color:#22231f;font:15px/1.65 Georgia,serif';
  page.innerHTML = `<p style="margin:0 0 20px;font:12px ui-monospace,monospace;color:#77776f">wiki.example.com · Uploads</p>
    <h1 style="margin:0 0 14px;font:600 28px/1.25 Georgia,serif">Upload limits</h1>
    <p style="margin:0 0 14px">A single file may have up to <b>20 MB</b> on every plan.</p>
    <p style="margin:0 0 22px">A file that is larger is refused before it is sent, with the limit in the message.</p>
    <h2 style="margin:0 0 8px;font:600 18px/1.4 Georgia,serif">See also</h2>
    <ul style="margin:0;padding-left:20px;color:#2b5bb5"><li>DEMO-7 · Known problem</li><li>Issue 41 · ${TITLE}</li><li>Limit raised to 20 MB</li></ul>`;
}
const removePage = () => document.querySelector('#web-page')?.remove();

function installBridge(): void {
  const repository = { owner: 'example', repo: 'harbor' };
  const view: AssistantViewDto = { id: 'conv-1', model: null, running: false, waiting: [], items: [], rows: {}, assessing: 0 };
  const nothing = async () => {};
  const stubs = {
    ...createPreviewBridge(workspace.id),
    ...startItemFixture(workspace.id),
    itemStartOptions: async (ref: string) => ({ kind: ref.startsWith('jira:') ? 'JIRA' as const : 'ISSUE' as const, sourceId: ref, label: ref.startsWith('jira:') ? TICKET.key : `${REPO}#${ISSUE.number}`,
      workspaceId: workspace.id, revision: null, completionRule: 'MERGED_DELIVERY' as const, closeRule: null, closedWorkspaceIds: [] }),
    refreshModelSettings: async () => PREVIEW_CATALOG,
    listHostingAccounts: async () => [],
    hasPat: async () => true,
    getSetupPreferences: async () => ({ step: 'COMPLETE' as const, assistantEnabled: true }),
    getWindowState: async () => ({ fullScreen: false, focused: true }),
    onAssistantToggle: (listener: typeof toggleBar) => { toggleBar = listener; return () => {}; },
    stopFindInPage: nothing,
    listWorkspaces: async () => [workspace],
    getWorkspace: async () => workspace,
    getUserProfile: async () => ({ login: 'you', name: null, avatarUrl: '' }),
    getWorkspaceHostingViewer: async () => 'you',
    fetchWorkspaceHostingAttention: async () => ({ login: 'you', pullRequests: [] }),
    fetchAttentionPrs: async () => ({ etag: null, prs: [] }),
    listRunningTasks: async () => [],
    getAgendaToday: async () => agenda,
    homeDecisions: async () => [],
    saveDecisionEvents: nothing,
    recordRecentTouch: nothing,
    listUnifiedWorkItems: async () => [],
    getAssistantConversation: async () => view,
    listAssistantConversations: async () => [],
    sendAssistantMessage: async (...args: unknown[]) => { asked.push(args); return { itemId: 'item-1' }; },
    createAgentTask: async (request: CreateAgentTaskRequest) => { started.push(request); return { ...devTask(), id: request.taskId }; },
    // Slack
    getSlackCards: async () => [CARD],
    getSlackThread: async () => ({ channelId: 'C1', posts: THREAD }),
    getSlackGroupSettings: async () => [{ team: 'T1', name: 'Example', url: 'https://example.slack.com/', userId: 'U0', live: true, mentions: [], everyMinutes: 15,
      dms: 'EVERY_MESSAGE' as const, mpims: 'MENTIONS' as const, channels: {}, checkedAt: minutesAgo(3) }],
    cardThread: async (_key: string, create: boolean) => create ? 'conv-1' : null,
    cardTalk: async () => ({ answers: [], shares: [], offers: [], startsReview: false }),
    // Jira
    listJiraConnections: async () => [jiraConnection],
    listJiraAttention: async () => [],
    getJiraIssue: async () => TICKET_DETAIL,
    refreshJiraIssueByKey: async () => TICKET,
    recordJiraRecentTouch: nothing,
    // Issues
    fetchWorkspaceIssue: async (_workspace: string, number: number) => number === ISSUE.number ? ISSUE : Promise.reject(new Error(`#${number} is no issue`)),
    fetchWorkspaceIssues: async () => ({ repositoryId: 100, repository, issues: [ISSUE], page: 0, pageSize: 50, totalIssues: 1, hasMore: false, syncedAt: null }),
    fetchWorkspaceIssueAttention: async () => ({ etag: null, snapshot: null }),
    fetchWorkspaceIssueDetail: async () => ISSUE_DETAIL,
    refreshWorkspaceIssueDetail: async () => ISSUE_DETAIL,
    getWorkspaceMetadata: async () => ({ repositoryId: 100, repository, contributors: [], labels: [], topics: [], contributorsSyncedAt: null, labelsTopicsSyncedAt: null }),
    // Email
    getGoogleStatus: async () => GOOGLE,
    searchGoogleMail: async () => ({ mail: MAILBOX, nextPageToken: null }),
    openGoogleMail: async () => LETTER,
    getGoogleSenderLogo: async () => null,
    getGoogleAgentServer: async () => null,
    // Web pages
    getInAppBrowserState: async () => browser,
    onInAppBrowserState: (listener: (state: InAppBrowserState) => void) => { browserChanged = listener; return () => {}; },
    hideInAppBrowser: async () => setBrowser({ activeTabId: null }),
    mountInAppBrowser: async (_id: string, bounds: Parameters<typeof drawPage>[0]) => drawPage(bounds),
    setInAppBrowserBounds: async (_id: string, bounds: Parameters<typeof drawPage>[0]) => drawPage(bounds),
    unmountInAppBrowser: async () => removePage(),
    setInAppBrowserAppFocus: nothing,
    getWebDownloads: async () => [],
    getRecentWebPages: async () => [],
    listBookmarks: async () => ({ items: [], lastFolder: null }),
    getPageSelection: async () => ({ text: '', url: PAGE.url }),
    getClosedRepositories: async () => [],
    readInAppPageText: nothing,
    attachPageTextDraft: async () => ({ text: PAGE_LINES }),
    readInAppPage: async (_id: string, whole: boolean) => ({ url: PAGE.url, title: PAGE.title, ...whole ? { read: 'WHOLE' as const, text: PAGE_TEXT } : { read: 'LEFT_OUT' as const } }),
    // Pull requests
    fetchPullRequestDetailByRef: async (_repo: string, number: number) => pull(number),
    refreshPullRequestDetailByRef: async (_repo: string, number: number) => ({ full: true as const, detail: pull(number), status: null }),
    refreshAllPullRequestDetailByRef: async (_repo: string, number: number) => pull(number),
    findStoredPullRequest: async (_repo: string, number: number): Promise<PullRequestDto | null> => number in PULLS
      ? pr({ id: number, repo: REPO, number, author: 'you', title: PULLS[number].title ?? '', state: PULLS[number].state === 'merged' ? 'closed' : 'open' }) : null,
    getReviewDraft: async () => reviewDraftFixture(),
    fetchPrDiffFiles: async () => [],
    fetchPrDiffCommits: async () => [],
    setPrAttentionHandled: nothing,
    findAgentReview: async () => null,
    findTaskAgentReview: async () => null,
    listAgentReviews: async () => [],
    listLocalReviewComments: async () => [],
    fetchMergeMode: async () => ({ mergeQueue: false }),
    findPullRequestTask: async (_workspace: string, _repo: string, number: number) => number === OPEN ? { workspaceId: workspace.id, taskId: TASK } : null,
    getAgentTask: async () => devTask(),
    getAgentTurn: async () => agentTurn('COMPLETED', { taskId: TASK, start: TOLD, createdAt: minutesAgo(229), startedAt: minutesAgo(228), endedAt: minutesAgo(221) }),
    readAgentHistory: async () => ({ events: EVENTS, firstSequence: 1, lastSequence: EVENTS.length, beforeCursor: null, afterCursor: null, latestSequence: EVENTS.length }),
    subscribeAgentTask: async (taskId: string, _after: number | null, listener: Parameters<Bridge['subscribeAgentTask']>[2]) => {
      for (const state of ['connecting', 'open'] as const) listener({ subscriptionId: 'start-places', taskId, kind: 'state', state });
      return () => {};
    },
    decisionTimeline: async (work: string, story?: boolean) => story === true && work.endsWith(`#${OPEN}`) ? STORY : [],
    getPullTicketNews: async (_workspace: string, number: number) => number !== OPEN ? []
      : [{ key: 'DEMO-7', title: TITLE, status: 'In Progress', count: 2, connectionId: TICKET.connectionId, cloudId: TICKET.cloudId, issueId: TICKET.id }],
    getPullSteps: async (_workspace: string, number: number) => number !== OPEN ? { tickets: [], steps: [], waiting: [] } : { waiting: [],
      tickets: [stepTicket({ key: 'jira:site:10007', title: TITLE, url: TICKET.url, 
        closing: { rule: rule(), source: 'DEMO-7', stage: 'WAITING', detail: `Waiting on #${OPEN}.`, dismissed: false } })],
      steps: [step({ ...SLACK_STEP, to: 'Sam Ortiz in #uploads', text: 'Uploads up to 20 MB work now, and a larger file says why: {pull request}' }),
        step({ kind: 'TASK', title: 'Limit by plan', text: 'Read the limit from the plan.', agent: 'codex', model: 'gpt-5.6-codex', effort: 'high', draft: null })] },
    getPullMessages: async (_workspace: string, number: number) => number !== OPEN ? [] : [
      { key: 'slack', conversation: 'slack', kind: 'slack' as const, title: 'A customer’s 14 MB video fails to upload', who: 'Sam Ortiz in #uploads', how: 'ASKED' as const,
        at: minutesAgo(300), address: THREAD[0].permalink, place: null, answers: [minutesAgo(20)] },
      { key: 'mail', conversation: 'mail', kind: 'mail' as const, title: MAIL.subject, who: 'Ana Ruiz', how: 'READ' as const, at: minutesAgo(240),
        address: 'https://mail.google.com/', place: null, answers: [] },
    ],
  };
  // Anything else the App asks for on the way: listeners subscribe to nothing, reads fail as an offline backend's would.
  window.bridge = new Proxy(stubs, {
    get: (target, key) => key in target ? target[key as keyof typeof target]
      : typeof key === 'string' && key.startsWith('on') ? () => () => {} : async () => { missing.add(String(key)); throw new Error(`No ${String(key)} in this fixture`); },
  }) as unknown as Bridge;
}

const errors: string[] = [];
/** What the app asked for in vain, for the message of a failure. */
const missing = new Set<string>();
window.addEventListener('error', event => errors.push(event.message));
const inSight = <T extends HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)].filter(each => each.checkVisibility());
const says = (words: string) => document.body.innerText.includes(words);
const seen = (what: () => boolean, message: string) => until(what, message).catch((failure: unknown) => {
  throw new Error(`${String(failure)}\nerrors: ${errors.join(' | ')}\nasked in vain: ${[...missing].join(', ')}\nshown: ${document.body.innerText.slice(-1800)}`);
});
/** A button that a user could press now, by the words on it. */
const press = (label: string) => {
  const found = inSight<HTMLButtonElement>('button').find(each => !each.disabled && (each.textContent?.trim() === label || each.getAttribute('aria-label') === label));
  assert(found !== undefined, `“${label}” can be pressed: ${document.body.innerText.slice(0, 900)}`);
  return found;
};

const ring = Object.assign(document.createElement('div'), { popover: 'manual' });
/** Puts the ring of the picture around this, over everything else, once it stands still, and takes it away with the press. */
async function point(at: HTMLElement): Promise<HTMLElement> {
  at.scrollIntoView({ block: 'nearest' });
  for (let last = ''; last !== JSON.stringify(at.getBoundingClientRect());) {
    last = JSON.stringify(at.getBoundingClientRect());
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  const { left, top, width, height } = at.getBoundingClientRect();
  ring.style.cssText = `position:fixed;inset:auto;left:${left - 5}px;top:${top - 5}px;width:${width + 10}px;height:${height + 10}px;margin:0;padding:0;box-sizing:border-box;background:none;pointer-events:none;`
    + 'border:2px solid oklch(0.78 0.12 277);border-radius:12px;box-shadow:0 0 0 5px oklch(0.6 0.21 277 / 30%)';
  document.body.append(ring);
  ring.showPopover();
  at.addEventListener('click', () => ring.remove(), { once: true });
  return at;
}

/** The box of a new task, and what stands in it beside the words. */
const box = () => inSight<HTMLTextAreaElement>('[aria-label="Describe a task"]').at(0);
const chips = () => [...box()?.closest('.agt-compose')?.querySelectorAll<HTMLElement>('.ctx-chip') ?? []].map(chip => chip.innerText.replace(/\s+/g, ' ').trim());
const go = async (route: string) => { window.location.hash = route; await settle(); };

async function* places(): AsyncGenerator<string> {
  window.localStorage.clear();
  // The pages alone, so that their words are large enough to read.
  window.localStorage.setItem('shifting.work-list-hidden', 'true');
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  installBridge();
  window.history.replaceState(null, '', '#/home');
  const { root } = createFixtureRoot();
  flushSync(() => root.render(<App />));

  // A message in Slack, handed to an agent from its card.
  await seen(() => says('A customer’s 14 MB video'), 'Home shows the Slack message');
  await seen(() => says('Show 1 more reply'), 'And that the thread has more');
  press('Show 1 more reply').click();
  const reply = inSight<HTMLTextAreaElement>('textarea').find(each => each.placeholder.includes('@Assistant'));
  assert(reply !== undefined, 'The card takes a reply');
  changeInput(reply, `@Assistant ${HANDED}`);
  await seen(() => document.querySelector('.slack-token') !== null, 'The Assistant is who it goes to');
  const hand = await point(press('Ask Assistant'));
  yield 'slack';
  hand.click();
  await seen(() => asked.length === 1, 'The Assistant gets it');
  assert(asked[0][1] === HANDED && asked[0][3] === CARD.key, `With the words and the card: ${JSON.stringify(asked[0])}`);

  // A ticket.
  zoomReference({ kind: 'jira', connectionId: TICKET.connectionId, cloudId: TICKET.cloudId, issueId: TICKET.id });
  await seen(() => says('stops at 99% and the page only says'), 'The ticket opens');
  yield* fromItem('ticket', request => request.jiraSource?.issueId === TICKET.id);

  // An issue.
  await go('#/home');
  zoomReference({ kind: 'issue', repo: REPO, number: ISSUE.number, workspaceId: workspace.id });
  await seen(() => says('Drop a 14 MB video'), 'The issue opens');
  yield* fromItem('issue', request => request.issueSource?.number === ISSUE.number);

  // An email.
  await go('#/gmail');
  await seen(() => inSight('.gw-hit').length > 0, 'The mailbox shows');
  inSight('.gw-hit')[0].click();
  await seen(() => says('Can it take that by Thursday?'), 'The email opens');
  const mailed = await point(press('Ask about this'));
  yield 'email';
  mailed.click();
  await seen(() => chips().some(chip => chip.includes(MAIL.subject)), 'The new task is about the email');

  // A web page.
  setBrowser({ tabs: [PAGE], activeTabId: PAGE.id });
  await seen(() => document.querySelector('#web-page') !== null, 'The web page shows');
  press('Ask about this page').click();
  await seen(() => inSight('[aria-label="Your question"]').length > 0, 'Ask opens beside it');
  changeInput(element<HTMLTextAreaElement>('[aria-label="Your question"]'), PAGE_WORDS);
  await settle();
  const paged = await point(press('Start a task'));
  yield 'page';
  paged.click();
  await seen(() => chips().some(chip => chip.includes(PAGE.title)) && box()?.value.includes(PAGE_WORDS) === true, 'The new task has the page and the words');

  // A pull request that has merged.
  zoomReference({ kind: 'pull', repo: REPO, number: MERGED, workspaceId: workspace.id });
  await seen(() => says('takes files up to 20 MB, as the docs promise'), 'The merged pull request opens');
  await seen(() => inSight<HTMLButtonElement>('button').some(each => each.textContent === 'Start the next task' && !each.disabled), 'It offers the next task');
  const followed = await point(press('Start the next task'));
  yield 'pull';
  followed.click();
  await seen(() => chips().some(chip => chip.includes(`#${MERGED}`)) && chips().some(chip => chip.includes('open thread')), 'The new task has the pull request and its open thread');

  // The user's own words, from any page.
  await go('#/home');
  toggleBar(true);
  await seen(() => inSight('[aria-label="Ask the Assistant"]').length > 0, 'The Assistant’s bar opens');
  changeInput(element<HTMLTextAreaElement>('[aria-label="Ask the Assistant"]'), 'Say on the upload page how large a file may be');
  await settle();
  const said = await point(press('New task'));
  yield 'words';
  said.click();
  await seen(() => asked.length === 2, 'The Assistant gets the words');
  // Esc closes the answer, then folds the bar, which else lies over the next page.
  for (let step = 0; step < 3 && inSight('.ask-bar__panel, [aria-label="Ask the Assistant"]').length > 0; step++) {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await settle();
  }

  // What the agent knows.
  zoomReference({ kind: 'task', workspaceId: workspace.id, taskId: TASK });
  await seen(() => says('kept a limit of its own'), 'The task opens');
  await seen(() => inSight('.slate-lin-row').length > 0, 'It says what the agent was told');
  await point(inSight('.slate-lin-row')[0]);
  yield 'task';

  // Where it all comes together.
  openInPlace({ kind: 'pull', repo: REPO, number: OPEN, workspaceId: workspace.id }, true);
  await seen(() => says('names the limit before anything is sent'), 'The pull request opens');
  await seen(() => says('Limit by plan') && says('1 new reply'), 'Its details show what the merge sets off and the messages');
  ring.remove();
  // From the task on, so that the messages at the end are in the picture.
  inSight('.pull-details__section[aria-label="Task"]')[0].scrollIntoView({ block: 'start' });
  yield 'result';
}

/** Presses Start task on the page of an issue or a ticket, and once more in the dialog that asks for the agent. */
async function* fromItem(name: string, carries: (request: CreateAgentTaskRequest) => boolean): AsyncGenerator<string> {
  await settle();
  const start = await point(press('Start task'));
  yield name;
  const before = started.length;
  start.click();
  await seen(() => document.querySelector('dialog[open] .sh-button--primary:enabled') !== null, 'It asks which agent');
  element<HTMLButtonElement>('dialog[open] .sh-button--primary').click();
  await seen(() => started.length === before + 1, 'The task starts');
  assert(carries(started[before]), `It carries the ${name}: ${JSON.stringify(started[before])}`);
}

let walk: AsyncGenerator<string> | null = null;

/** Brings up the next place and returns the name of its picture, or null after the last one. */
export async function next(): Promise<string | null> {
  walk ??= places();
  const place = await walk.next();
  return place.done === true ? null : place.value;
}
