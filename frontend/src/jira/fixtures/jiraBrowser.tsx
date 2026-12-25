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

import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import JiraScreen, { JiraTicketLayer } from '../JiraScreen';
import { KeptPage, LayerCovered } from '../../Zoom';
import { jiraConnection as connection, jiraDetail, jiraFields, jiraIssue, jiraPage } from './jira';
import { jiraRoute, type JiraIssue, type JiraIssueDetail, type JiraUser } from '../contracts';
import type { Bridge, CreateAgentTaskRequest, PullRequestDto, WorkspaceDto } from '../../types';
import type { WorkItemDto } from '../../workitems/contracts';
import { ticketEpicId } from '../../workspaces/epics';
import { createPreviewBridge, previewTask } from '../../agents/fixtures/previewBridge';
import { assert, changeInput, headerChoice, settle, until as untilSettled, element, runScenarios } from '../../fixtures/harness';
import { ZOOM_REFERENCE, type ZoomedReference } from '../../githubReference';
import { loadHandled, visibleAttention } from '../../home/attention';
import { loadPinned } from '../../home/pinned';
import { unsentWords } from '../../pulls/ReviewDrafts';
import { jiraAttentionItem } from '../attention';
import '../../css/base.css';
import '../../css/pulls.css';
import '../../css/agents.css';
import '../../css/reference-card.css';

let root: Root | null = null;
const calls: { name: string; args: unknown[] }[] = [];
let issue: JiraIssue;
let detail: JiraIssueDetail;
let commentFails = true;
let assignmentFails = false;
let taskRequest: CreateAgentTaskRequest | null = null;
const workspaces = [
  { id: 'workspace', name: 'Repository', monitoredOwner: 'owner', monitoredRepo: 'repository', hostingServer: { provider: 'GITHUB', webBaseUrl: 'https://github.com', apiBaseUrl: 'https://api.github.com' } },
  { id: 'other-workspace', name: 'Connectors', monitoredOwner: 'example', monitoredRepo: 'connectors', hostingServer: { provider: 'GITHUB', webBaseUrl: 'https://github.com', apiBaseUrl: 'https://api.github.com' } },
] as WorkspaceDto[];
const assignedTo = { id: 'workspace', name: 'Repository' };
const TICKET = { connectionId: 'connection', cloudId: 'site', issueId: jiraIssue.id };
const record = (name: string, ...args: unknown[]) => { calls.push({ name, args }); };
const button = (label: string, scope: ParentNode = document): HTMLButtonElement => {
  const found = [...scope.querySelectorAll<HTMLButtonElement>('button')].find(value => value.getAttribute('aria-label') === label || value.textContent?.trim() === label);
  assert(found !== undefined, `Missing button: ${label}`); return found;
};
const startDialog = () => element('.sh-confirm-dialog', document, 'Start dialog');
const assignButton = (): HTMLButtonElement => {
  const dialog = element('dialog.jira-assignment[open]', document, 'Workspace chooser is open');
  return button('Assign workspace', dialog);
};
const select = (label: string): HTMLSelectElement => {
  const found = document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`) ?? [...document.querySelectorAll('label')].find(value => value.textContent?.startsWith(label))?.querySelector('select');
  assert(found != null, `Missing selector: ${label}`); return found;
};
function choose(element: HTMLSelectElement, value: string) { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(element, value); element.dispatchEvent(new Event('change', { bubbles: true })); }
// Each test reports its own name, so most waits here go without a message of their own.
const until = (condition: () => boolean, message = 'UI did not settle') => untilSettled(condition, message);
/** The ticket's page once it has the ticket, which `scope` narrows to one of several. */
const page = () => element<HTMLElement>('.ticket-page', document, 'The ticket shows');
const titled = (scope: ParentNode = document) => scope.querySelector('.ticket-page .work-head__title') !== null;
const title = () => page().querySelector('.work-head__title > span')?.textContent;
const composer = () => element<HTMLTextAreaElement>('textarea[aria-label="Add a comment"]', page(), 'Comment composer exists');
/** One of the choices behind the header's "…". */
const more = async (label: string, scope: ParentNode = document) => { (await headerChoice(label, scope)).click(); await settle(); };
const refresh = async () => { const reads = calls.filter(call => call.name === 'detail').length; await more('Refresh'); await until(() => calls.filter(call => call.name === 'detail').length > reads); await settle(); };
const fact = (name: string) => [...page().querySelectorAll('.ticket-page__facts > :nth-child(odd)')].find(each => each.textContent === name)?.nextElementSibling;
const cards = () => document.querySelectorAll('.jira-card');
const menuItem = (text: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>('.jira-pop .slate-menu__item')].find(value => value.textContent?.includes(text));
  assert(found !== undefined, `Missing menu item: ${text}`); return found;
};
const statusFilter = (): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>('.jira-chip-button')].find(value => value.textContent?.startsWith('Status'));
  assert(found !== undefined, 'Status filter exists'); return found;
};
async function filterStatus(group: string) { statusFilter().click(); await settle(); menuItem(group).click(); await settle(); }
const press = (element: EventTarget, value: string, init: KeyboardEventInit = {}) => element.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...init }));
async function keyPress(keyCode: 'Enter' | 'Escape') {
  console.log(`input:${JSON.stringify({ type: 'keyDown', keyCode })}`);
  if (keyCode === 'Enter') console.log(`input:${JSON.stringify({ type: 'char', keyCode: '\r' })}`);
  console.log(`input:${JSON.stringify({ type: 'keyUp', keyCode })}`);
  await settle();
}
async function clickAt(x: number, y: number) {
  for (const type of ['mouseDown', 'mouseUp']) console.log(`input:${JSON.stringify({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })}`);
  await settle();
}

function currentIssues(): JiraIssue[] {
  return [issue,
    { ...issue, id: '1008', key: 'ENG-1008', title: 'Improve schema discovery for catalog listings', priority: { id: '2', name: 'Expedite' }, type: 'Task', status: { id: 'progress', name: 'In progress', category: 'indeterminate' }, task: { id: 'task-1008', workspaceId: 'workspace' }, workspace: { id: 'workspace', name: 'Repository' } },
    { ...issue, id: '1009', key: 'ENG-1009', title: 'Preserve timestamps when reading Iceberg metadata', type: 'Bug', priority: { id: '9', name: 'Low' }, assignee: { accountId: 'sam', displayName: 'Sam Rivera', avatarUrl: null }, status: { id: 'review', name: 'Awaiting review', category: 'indeterminate' } },
    { ...issue, id: '1010', key: 'ENG-1010', title: 'Handle empty partitions during schema inference', type: 'Task', status: { id: 'done', name: 'Resolved', category: 'done' }, completedAt: new Date().toISOString() }];
}
function completedIssues(): JiraIssue[] {
  const now = new Date();
  const date = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 10).toISOString();
  return [
    ['2001', 'Keep schema discovery stable for empty catalogs', date(0)],
    ['2002', 'Restore retry handling for expired credentials', date(-1)],
    ['2003', 'Use consistent timestamp precision in query results', date(-3)],
    ['2004', 'Reduce metadata calls when listing partitions', date(-8)],
    ['2005', 'Preserve catalog identifiers when names contain spaces', date(-30)],
    ['2006', 'Migrate legacy connector configuration', null],
  ].map(([id, title, completedAt]) => ({ ...issue, id: id ?? '', key: `ENG-${id}`, title: title ?? '', status: { id: 'done', name: 'Resolved', category: 'done' }, completedAt }));
}

/** Which ticket an action asks the app to open over the page. */
async function opened(action: () => void): Promise<string | null> {
  let id: string | null = null;
  const listen = (event: Event) => { const target = (event as CustomEvent<ZoomedReference>).detail; if (target.kind === 'jira') id = target.issueId; };
  window.addEventListener(ZOOM_REFERENCE, listen);
  action(); await settle();
  window.removeEventListener(ZOOM_REFERENCE, listen);
  return id;
}

/** One ticket over whichever page opened it. */
function Ticket() {
  const [open, setOpen] = useState(true);
  return open && <JiraTicketLayer location={TICKET} onClose={() => setOpen(false)} />;
}

/** Shows one unassigned ticket, or the tickets of a workspace. */
export async function mountPreview(offline = false, openIssue = true, body = jiraIssue.body) {
  root?.unmount(); document.body.innerHTML = ''; calls.length = 0; taskRequest = null; commentFails = true; assignmentFails = false;
  issue = { ...jiraIssue, body, workspace: openIssue ? null : assignedTo }; detail = jiraDetail(issue);
  const words = unsentWords(`jira/${issue.cloudId}`, issue.id); for (const key of words.keys()) words.write(key, undefined);
  window.location.hash = jiraRoute(undefined, assignedTo.id);
  const preview = createPreviewBridge('workspace');
  const fake = {
    ...preview,
    // No Epic here holds work, so unmarking needs no confirmation.
    listWorkItems: async () => [],
    listJiraConnections: async () => [connection, { ...connection, id: 'other', account: { accountId: 'sam', displayName: 'Sam Rivera', email: 'sam@example.org' }, sites: [{ id: 'other-site', name: 'Engineering', url: 'https://another.atlassian.net' }] }],
    listWorkspaceJiraIssues: async (_workspaceId, refresh) => { record('issues', refresh); return jiraPage([...currentIssues(), ...completedIssues()], { fetchedAt: issue.updatedAt }); },
    recordJiraRecentTouch: async () => {},
    getJiraIssue: async (location, refresh, automatic) => { if (offline && refresh) throw new Error('Jira is offline'); record('detail', location, refresh, automatic); return { ...detail, issue }; },
    assignJiraWorkspace: async (location, workspaceId) => { record('assign', location, workspaceId); if (assignmentFails) { assignmentFails = false; throw new Error('Workspace assignment failed'); } const workspace = workspaces.find(value => value.id === workspaceId); assert(workspace !== undefined, 'Selected workspace exists'); issue = { ...issue, workspace: { id: workspace.id, name: workspace.name } }; return { ...detail, issue }; },
    setJiraEpic: async (_location, isEpic) => { record('epic', isEpic); assert(!isEpic || issue.workspace !== null, 'Epic requires a saved workspace'); issue = { ...issue, isEpic }; return { ...detail, issue }; },
    unlinkJiraTask: async (location, taskId) => { record('unlink', location, taskId); assert(issue.task?.id === taskId, 'Unlink targets the displayed task'); issue = { ...issue, task: null }; return { ...detail, issue }; },
    updateJiraIssue: async (_location, fields, expectedUpdatedAt) => { record('fields', fields, expectedUpdatedAt); issue = { ...issue, ...'labels' in fields ? { labels: fields.labels as string[] } : {}, ...'summary' in fields ? { title: fields.summary as string } : {}, ...'assignee' in fields ? { assignee: null } : {} };
      detail = { ...detail, fields: jiraFields(issue) }; return { ...detail, issue }; },
    transitionJiraIssue: async (_location, id, fields, expectedUpdatedAt) => { record('transition', id, fields, expectedUpdatedAt); const transition = detail.transitions.find(value => value.id === id); assert(transition !== undefined, 'Known transition required'); issue = { ...issue, status: transition.to }; return { ...detail, issue }; },
    commentJiraIssue: async (_location, body, operationId, parentId, mentions) => { record('comment', body, operationId, parentId, mentions); if (commentFails) { commentFails = false; throw new Error('Connection lost; draft retained'); } detail = { ...detail, comments: [...detail.comments, { id: `posted-${detail.comments.length}`, parentId: parentId ?? null, body, author: { accountId: 'me', displayName: 'Alex Chen', avatarUrl: null }, created: issue.updatedAt, updated: issue.updatedAt, mine: true, editableText: body }] }; return { ...detail, issue }; },
    editJiraComment: async (_location, commentId, body, expectedUpdated) => { record('edit', commentId, body, expectedUpdated); detail = { ...detail, comments: detail.comments.map(value => value.id === commentId ? { ...value, body, editableText: body, updated: issue.updatedAt } : value) }; return { ...detail, issue }; },
    markJiraSeen: async (_place, ids) => { record('seen', ids); return ids.map(issueId => ({ issueId, lookedAt: '2026-09-25T00:00:00Z', changes: [] })); },
    findJiraPeople: async () => [],
    createLocalJiraChild: async (_location, id, title, description) => {
      record('local-child', title, description);
      return { id, workspaceId: 'workspace', isEpic: false, contextLinks: [], title, kind: 'DEVELOP', acceptanceCriteria: description, completionRule: 'MERGED_DELIVERY',
        state: 'PLANNED', revision: 0, links: [], history: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', priority: 'NORMAL', blockedBy: [] };
    },
    listJiraLinkTypes: async () => [{ id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, { id: '10003', name: 'Relates', inward: 'relates to', outward: 'relates to' }],
    linkJiraIssue: async (_location, typeId, outward, key) => { record('link', typeId, outward, key); detail = { ...detail, links: [...detail.links, { id: 'l3', relation: outward ? 'blocks' : 'is blocked by', issue: { id: '1013', key, title: 'Upgrade the metastore client', type: 'Task', status: { id: 'todo', name: 'To do', category: 'new' }, priority: null, assignee: null } }] }; return { ...detail, issue }; },
    listWorkspaces: async () => workspaces,
    itemStartOptions: async () => ({ kind: 'JIRA', sourceId: ticketEpicId(issue), label: issue.key,
      workspaceId: issue.workspace?.id ?? null, revision: null, completionRule: 'MERGED_DELIVERY', closeRule: null, closedWorkspaceIds: [] }),
    getAgentTask: async (taskId, workspaceId) => ({ ...previewTask(workspaceId, taskId), pullRequest: { number: 42, title: 'Improve schema discovery', state: 'open', draft: false } }),
    createAgentTask: async request => { taskRequest = request; return previewTask('workspace', request.taskId); },
    openInAppBrowser: async url => { record('browser', url); },
    openExternal: async url => { record('external', url); },
  } satisfies Partial<Bridge>;
  window.bridge = fake as unknown as Bridge;
  const host = document.createElement('div'); host.style.height = '100vh'; document.body.append(host); root = createRoot(host);
  const mounted = root; flushSync(() => mounted.render(openIssue ? <Ticket /> : <JiraScreen workspace={assignedTo} />));
  await until(() => openIssue ? titled() : cards().length === 3);
}

export async function run(richDescription: string): Promise<{ name: string; error?: string }[]> {
  const results = await runScenarios(Object.entries({
    async 'handles a ticket only after closing and records successful comments and global pins'() {
      await mountPreview();
      const key = `jira:${issue.cloudId}:${issue.id}`;
      assert(document.querySelector('.attention-visit-status') === null && loadHandled()[key] === undefined, 'Opening a ticket names no visit state and keeps its notification');
      await until(() => calls.some(call => call.name === 'seen' && JSON.stringify(call.args) === '[["1007"]]'), 'Opening it is a look at it');
      changeInput(composer(), 'First reply'); await settle(); button('Comment').click();
      await until(() => page().textContent?.includes('Connection lost') ?? false);
      issue = { ...issue, updatedAt: '2026-09-26T09:00:00Z' };
      button('Try again').click(); await until(() => calls.filter(call => call.name === 'comment').length === 2 && page().querySelector('.jira-said__failed') === null);
      assert(loadHandled()[key] === undefined, 'Successful comments keep the notification during the visit');
      changeInput(composer(), 'Second reply'); await settle(); press(composer(), 'Enter'); await settle();
      assert(composer().value === 'Second reply', 'Enter alone keeps typing');
      press(composer(), 'Enter', { metaKey: true }); await until(() => composer().value === '' && calls.filter(call => call.name === 'comment').length === 3);
      await more('Pin to the work list');
      assert(loadPinned().some(item => item.key === key), 'The header stores a global pin');
      await more('Unpin');
      const zoomHost = document.createElement('div'); document.body.append(zoomHost);
      const zoomRoot = createRoot(zoomHost);
      try {
        flushSync(() => zoomRoot.render(<JiraTicketLayer location={{ connectionId: issue.connectionId, cloudId: issue.cloudId, issueId: issue.id }} onClose={() => zoomRoot.unmount()} />));
        await until(() => titled(zoomHost));
        button('Close ticket', zoomHost).click();
        await until(() => loadHandled()[key]?.label === 'Posted 2 comments');
        assert(document.querySelector('.ticket-page') !== null && zoomHost.querySelector('.ticket-page') === null,
          'Closing a second view handles the ticket with only the successful comments while the original page remains mounted');
      }
      finally { zoomRoot.unmount(); zoomHost.remove(); }
      button('Close ticket').click(); await until(() => document.querySelector('.ticket-page') === null); await settle();
      assert(loadHandled()[key]?.label === 'Posted 2 comments', 'Closing acknowledges the visited ticket with its actual actions');
      assert(visibleAttention([jiraAttentionItem(issue)], loadHandled(), Date.now()).length === 0, 'The final displayed version stays handled');
      assert(visibleAttention([jiraAttentionItem({ ...issue, updatedAt: '2026-09-27T09:00:00Z' })], loadHandled(), Date.now()).length === 1,
        'Later ticket activity creates a new notification');
    },
    async 'renders Jira rich descriptions as headings, tables and formatted code'() {
      await mountPreview(false, true, richDescription);
      const description = element<HTMLElement>('[aria-label="Description"] .markdown-body', document, 'Description exists');
      const heading = description.querySelector('h2'); assert(heading?.textContent === 'Triage data', 'ADF heading retains its level and text');
      const table = element<HTMLElementTagNameMap['table']>('table', description, 'ADF table renders as a table');
      assert([...table.querySelectorAll('th')].map(cell => cell.textContent).join('|') === 'Metric|Value', 'Table retains its columns');
      assert(table.querySelector('td strong')?.textContent === 'Failures (7d)', 'Table retains bold metrics');
      assert([...table.querySelectorAll('code')].some(code => code.textContent === 'GENERIC_INTERNAL_ERROR'), 'Inline code preserves underscores');
      const code = description.querySelector('pre code[data-language="java"]'); assert(code?.textContent?.includes('setScale') ?? false, 'Java code remains a code block');
      assert(code?.querySelector('[class^="hljs-"]') !== null, 'Java code is highlighted');
      const paragraph = description.querySelector('p'); assert(paragraph !== null && heading !== null, 'Heading and paragraph have separate semantics');
      assert(parseFloat(getComputedStyle(heading).fontSize) > parseFloat(getComputedStyle(paragraph).fontSize), 'Heading has visual hierarchy');
      const body = element<HTMLElement>('.pull-detail__body', page()); assert(body.scrollWidth <= body.clientWidth + 1, 'Wide table and code stay inside the ticket');
    },
    async 'draws comments and changes on one line with their authors, times and replies'() {
      await mountPreview();
      const source = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#dbe8fb"/></svg>')}`;
      const riley = { accountId: 'riley', displayName: 'Riley Park', avatarUrl: source };
      const sam = { accountId: 'sam', displayName: 'Sam Rivera', avatarUrl: null };
      detail = { ...detail, comments: [
        { id: 'c0', parentId: null, author: riley, body: 'The connector now preserves the declared scale.', created: '2026-09-22T08:43:00Z', updated: '2026-09-22T08:43:00Z', mine: true, editableText: 'The connector now preserves the declared scale.' },
        { id: 'c1', parentId: null, author: sam, body: '[@Riley Park](https://example.atlassian.net/jira/people/riley) Thanks for fixing this.\n\nPlease preserve the existing null handling.', created: '2026-09-25T09:15:00Z', updated: '2026-09-25T09:15:00Z', mine: false, editableText: null },
        { id: 'c2', parentId: 'c0', author: sam, body: 'Confirmed on the custom build.', created: '2026-09-23T10:00:00Z', updated: '2026-09-23T10:00:00Z', mine: false, editableText: null },
      ], changes: [
        { id: '9.0', kind: 'PRIORITY', at: '2026-09-24T08:00:00Z', actor: riley, field: 'priority', from: 'High', to: 'Low', text: null },
        { id: '9.1', kind: 'OTHER', at: '2026-09-24T07:58:00Z', actor: riley, field: 'summary', from: 'Pushdown', to: 'Preserve pushdown', text: null },
      ] };
      await refresh(); await until(() => document.querySelectorAll('.jira-said').length === 2);
      const items = [...document.querySelectorAll<HTMLElement>('.jira-activity .slate-tl-item, .jira-looked')];
      const told = items.map(item => item.classList.contains('jira-looked') ? '—' : item.getAttribute('aria-label') ?? ['.slate-tl-actor', '.slate-tl-action'].map(part => item.querySelector(part)?.textContent).join(' '));
      assert(told.join('|') === 'Comment by Sam Rivera|—|Riley Park lowered the priority High → Low and renamed it to Preserve pushdown|Comment by Riley Park|Sam Rivera created the ticket', `The newest comes first, what one person did together is one line, and a line says where the viewer stopped: ${told.join('|')}`);
      const thread = element<HTMLElement>('[aria-label="Comment by Riley Park"]', document, 'The thread exists');
      const reply = element<HTMLElement>('[aria-label="Reply by Sam Rivera"]', thread, 'A reply stays with what it answers');
      const words = element<HTMLElement>('.jira-said__body .markdown-body', thread); const name = element<HTMLElement>('.slate-tl-actor', thread);
      assert(getComputedStyle(words).padding === '0px' && Math.abs(words.getBoundingClientRect().left - name.getBoundingClientRect().left) < 1, 'Comment text aligns with its author');
      assert(Math.abs(reply.getBoundingClientRect().left - words.getBoundingClientRect().left) < 1, 'A reply starts under the text it answers');
      const time = element<HTMLTimeElement>('[aria-label="Comment by Sam Rivera"] time', document, 'A comment has its time'); assert(time.dateTime === detail.comments[1].created, 'It is the time it was written');
      const avatar = element<HTMLElement>('[aria-label="Comment by Sam Rivera"] .jira-avatar', document, 'Author exists'); assert(avatar.textContent === 'SR' && avatar.title === 'Sam Rivera', 'Missing avatar shows author initials and full name');
      const image = thread.querySelector<HTMLImageElement>('.jira-avatar img'); await until(() => image?.naturalWidth === 32);
      assert(image?.width === 20 && image.height === 20 && image.referrerPolicy === 'no-referrer', 'Comment author images fit the avatar without sending a referrer');
      image.dispatchEvent(new Event('error')); await until(() => thread.querySelector('.jira-avatar')?.textContent === 'RP');
      assert(document.querySelector('[aria-label="Comment by Sam Rivera"] .md-mention')?.textContent === '@Riley Park', 'The entire mentioned name is one pill');
      assert(Boolean(element('.jira-composer', document).compareDocumentPosition(items[0]) & Node.DOCUMENT_POSITION_FOLLOWING), 'The box to write in stays before the conversation');
    },
    async 'replies inside a thread and edits only your own comments'() {
      await mountPreview(); commentFails = false;
      const person = (accountId: string, displayName: string): JiraUser => ({ accountId, displayName, avatarUrl: null });
      detail = { ...detail, comments: [
        { id: 'c0', parentId: null, author: person('reviewer', 'Sam Rivera'), body: 'Can you check the scale?', created: '2026-09-12T08:00:00Z', updated: '2026-09-12T08:00:00Z', mine: false, editableText: null },
        { id: 'c1', parentId: 'c0', author: person('me', 'Alex Chen'), body: 'On it.', created: '2026-09-12T09:00:00Z', updated: '2026-09-12T09:00:00Z', mine: true, editableText: 'On it.' },
        { id: 'c2', parentId: null, author: person('me', 'Alex Chen'), body: 'See [the PR](https://github.com/owner/repository/pull/1).', created: '2026-09-13T09:00:00Z', updated: '2026-09-13T09:00:00Z', mine: true, editableText: null },
      ] };
      await refresh(); await until(() => document.querySelectorAll('.jira-said').length === 2);
      const own = document.querySelector('[aria-label="Reply by Alex Chen"]'); const other = document.querySelector('[aria-label="Comment by Sam Rivera"]');
      assert(own !== null && other !== null && [...other.querySelectorAll('[aria-label^="Edit comment"]')].every(edit => own.contains(edit)), 'Only your own comments offer an edit action');
      button('Reply to Alex Chen', own).click(); await settle();
      const thread = document.querySelector<HTMLElement>('.jira-said__replies'); const replyBox = thread?.querySelector<HTMLTextAreaElement>('textarea');
      assert(thread !== null && replyBox != null && replyBox.placeholder === 'Reply to Alex Chen' && document.activeElement === replyBox, 'Reply opens focused at the end of its thread');
      changeInput(replyBox, 'Thanks @riv'); await settle();
      const mentions = element('[aria-label="Mention someone"]', thread, 'Typing after @ suggests people');
      const suggested = [...mentions.querySelectorAll('.jira-people__name')].map(name => name.textContent).join('|');
      assert(suggested === 'Sam Rivera', `Suggestions match a word of the name by prefix: ${suggested}`);
      press(replyBox, 'Enter'); await settle();
      assert(replyBox.value === 'Thanks @Sam Rivera ' && thread.querySelector('[aria-label="Mention someone"]') === null, 'Enter inserts the picked name and closes the list');
      changeInput(replyBox, 'Thanks @Sam Rivera, confirmed.'); await settle(); button('Reply', element('form', thread)).click(); await until(() => calls.some(call => call.name === 'comment'));
      const posted = calls.find(call => call.name === 'comment');
      assert(posted?.args[0] === 'Thanks @Sam Rivera, confirmed.' && posted.args[2] === 'c0', 'A reply to a reply is sent under the thread root');
      assert(JSON.stringify(posted.args[3]) === JSON.stringify({ '@Sam Rivera': 'reviewer' }), 'The picked name is sent as a Jira mention');
      await until(() => thread.querySelectorAll('.jira-said__reply').length === 2 && thread.querySelector('textarea') === null, 'Reply lands in its thread and closes the composer');
      button('Edit comment', own).click(); await settle();
      const editor = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit comment"]'); assert(editor?.value === 'On it.', 'Edit starts from the comment text');
      changeInput(editor, 'On it now.'); await settle(); button('Save').click(); await until(() => calls.some(call => call.name === 'edit'));
      const saved = calls.find(call => call.name === 'edit'); assert(saved?.args[0] === 'c1' && saved.args[1] === 'On it now.' && saved.args[2] === '2026-09-12T09:00:00Z', 'Edit sends the text and the version it started from');
      await until(() => document.querySelector('textarea[aria-label="Edit comment"]') === null && own.textContent?.includes('On it now.') === true, 'Edited text replaces the comment');
      button('Edit comment in Jira').click(); await until(() => calls.some(call => call.name === 'browser'));
      assert(calls.some(call => call.name === 'browser' && call.args[0] === `${jiraIssue.url}?focusedCommentId=c2`), 'A formatted comment opens in Jira for editing');
    },
    async 'finds, fills and clears fields and renames the ticket on its own page'() {
      await mountPreview();
      const row = (id: string) => element<HTMLElement>(`.jira-field-row[data-field="${id}"]`, page(), `${id} shows`);
      const find = element<HTMLInputElement>('input[aria-label="Find a field"]', page(), 'Fields can be searched');
      changeInput(find, 'fix'); await settle();
      assert([...page().querySelectorAll('.jira-field-row__name')].map(name => name.textContent).join('|') === 'Fix versions', 'An empty field is found by its name');
      changeInput(find, ''); await settle();
      element<HTMLButtonElement>('.jira-value', row('assignee')).click(); await settle();
      const someone = element<HTMLInputElement>('input[aria-label="Find assignee"]', page(), 'Assignee search exists');
      changeInput(someone, 'nobody by this name');
      await until(() => page().querySelector('.jira-field-menu')?.textContent?.includes('Nothing matches') === true, 'Typing narrows the assignable people');
      changeInput(someone, ''); await settle(); menuItem('No one').click();
      await until(() => calls.some(call => call.name === 'fields') && row('assignee').textContent?.includes('None') === true, 'A ticket can be nobody’s');
      element<HTMLButtonElement>('.jira-value', row('labels')).click(); await settle();
      const label = element<HTMLInputElement>('input[aria-label="Find labels"]', page(), 'Label editor exists');
      changeInput(label, 'connectors'); await settle(); press(label, 'Enter'); await settle();
      changeInput(label, 'flaky  test '); await settle(); press(label, 'Enter');
      await until(() => calls.filter(call => call.name === 'fields').length === 2);
      const sent = calls.filter(call => call.name === 'fields').map(call => JSON.stringify(call.args[0])).join('|');
      assert(sent === '{"assignee":null}|{"labels":["connectors","flaky-test"]}', `Only what changed is sent, with labels unique and spaceless: ${sent}`);
      assert(calls.find(call => call.name === 'fields')?.args[1] === jiraIssue.updatedAt, 'Updates carry the version the viewer saw');
      press(label, 'Escape'); await until(() => page().querySelector('.jira-field-menu') === null, 'Escape closes the menu, not the ticket');
      await more('Rename');
      const name = element<HTMLInputElement>('input[aria-label="Title"]', page(), 'The title is edited in its place');
      changeInput(name, 'Keep partition filters'); await settle(); press(name, 'Enter');
      await until(() => title() === 'Keep partition filters' && JSON.stringify(calls.filter(call => call.name === 'fields').at(-1)?.args[0]) === '{"summary":"Keep partition filters"}', 'Enter saves the new title');
      window.bridge.updateJiraIssue = async () => { throw new Error('Titles are locked during the release.'); };
      await more('Rename');
      const again = element<HTMLInputElement>('input[aria-label="Title"]', page()); changeInput(again, 'Something else'); await settle(); press(again, 'Enter');
      await until(() => page().querySelector('[role="alert"]')?.textContent === 'Jira kept the old title. Titles are locked during the release.' && title() === 'Keep partition filters', 'A refusal says so and keeps the old one');
    },
    async 'leaves the box free while a comment is on its way and gives failed words back'() {
      await mountPreview();
      let rejectComment: (error: Error) => void = () => { throw new Error('Comment was not started'); };
      window.bridge.commentJiraIssue = () => new Promise((_resolve, reject) => { rejectComment = reject; });
      changeInput(composer(), 'Keep these words if sending fails.'); await settle(); button('Comment').click(); await settle();
      const sent = element<HTMLElement>('[aria-label="Your comment"]', page(), 'The comment shows at once');
      assert(sent.textContent?.includes('Sending') === true && sent.textContent.includes('Keep these words') && composer().value === '' && !composer().disabled && document.activeElement === composer(), 'It says it is on its way, and another can be written');
      changeInput(composer(), 'A second thought.'); await settle();
      rejectComment(new Error('Comment failed')); await until(() => sent.querySelector('[role="alert"]')?.textContent?.startsWith('Not sent. Comment failed') === true, 'A failure says why');
      assert(composer().value === 'A second thought.', 'What is being written stays');
      button('Edit', sent).click(); await settle();
      assert(composer().value === 'Keep these words if sending fails.\n\nA second thought.' && page().querySelector('[aria-label="Your comment"]') === null, 'Its words come back to the box, before what is written there by now');
    },
    async 'requires transition fields and retains a failed comment operation'() {
      await mountPreview();
      const status = () => { const found = element<HTMLButtonElement>('.jira-status-button', document, 'Status control exists'); return found; };
      status().click(); await settle();
      assert([...document.querySelectorAll('.jira-status-menu .slate-menu__item')].map(item => item.textContent).join('|') === 'In progressStart progress|DoneMark done|DoneComplete with approvals', 'Each transition names the status it moves to');
      menuItem('Complete with approvals').click(); await settle(); assert(button('Complete with approvals').disabled, 'Complex required fields must be completed in Jira'); assert(document.body.textContent?.includes('must be completed in Jira') ?? false, 'Unsupported field explains how to complete the transition');
      button('Back').click(); await settle(); menuItem('Mark done').click(); await settle(); assert(button('Mark done').disabled, 'Required resolution prevents incomplete transition');
      choose(select('Resolution'), '1'); await settle(); button('Mark done').click(); await until(() => calls.some(call => call.name === 'transition'));
      const transition = calls.find(call => call.name === 'transition'); assert((transition?.args[1] as { resolution: string }).resolution === '1', 'Chosen transition fields are sent');
      await until(() => document.querySelector('.jira-status-menu') === null && status().textContent === 'Done', 'The ticket takes its new status');
      await settle(); status().click(); await settle(); menuItem('Start progress').click(); await until(() => calls.filter(call => call.name === 'transition').length === 2);
      const direct = calls.filter(call => call.name === 'transition')[1]; assert(direct.args[0] === 'start' && JSON.stringify(direct.args[1]) === '{}', 'A transition without a screen moves the ticket at once');
      changeInput(composer(), 'The fix is ready for review.'); await settle(); button('Comment').click(); await until(() => page().textContent?.includes('Connection lost') ?? false);
      assert(page().querySelector('.jira-said__failed') !== null && page().textContent?.includes('The fix is ready for review.') === true, 'A failed comment keeps its words'); button('Try again').click(); await until(() => page().querySelector('.jira-said__failed') === null);
      await until(() => page().querySelectorAll('.jira-said').length === 2, 'The comment joins the others');
      const attempts = calls.filter(call => call.name === 'comment'); assert(attempts.length === 2 && attempts[0].args[1] === attempts[1].args[1], 'Retry retains operation identity');
    },
    async 'assigns and changes the local workspace from the details without Jira writes'() {
      await mountPreview();
      issue = { ...issue, hasChildren: true, status: { id: 'done', name: 'Done', category: 'done' } }; detail = { ...detail, editableFields: [], fields: [] };
      await refresh(); await until(() => page().querySelector('.jira-status-button')?.textContent === 'Done');
      const assignment = () => document.querySelector<HTMLDialogElement>('dialog.jira-assignment[open]');
      changeInput(composer(), 'Keep my unsent reply.'); await settle();
      calls.length = 0;
      const workspace = () => element<HTMLButtonElement>('.ticket-page__facts > button', page(), 'Completed parent tickets allow local assignment even without editable Jira fields');
      assert(workspace().textContent === 'Choose one', 'An unassigned ticket says so');
      workspace().click(); await until(() => assignment() !== null && !select('Workspace').disabled);
      assert(select('Workspace').value === '' && assignButton().disabled, 'Unassigned tickets require an explicit workspace choice');
      choose(select('Workspace'), 'workspace'); await settle(); button('Close workspace assignment').click(); await until(() => assignment() === null);
      assert(issue.workspace === null && calls.length === 0 && composer().value === 'Keep my unsent reply.', 'Cancel keeps assignment and comment draft unchanged');
      workspace().click(); await until(() => assignment() !== null && !select('Workspace').disabled);
      choose(select('Workspace'), 'workspace'); await settle(); assignmentFails = true; assignButton().click();
      await until(() => assignment()?.textContent?.includes('Workspace assignment failed') ?? false);
      assert(select('Workspace').value === 'workspace' && issue.workspace === null && !assignButton().disabled, 'Failed save retains the selected workspace for retry');
      assignButton().click(); await until(() => assignment() === null && workspace().textContent === 'Repository');
      workspace().click(); await until(() => assignment() !== null && !select('Workspace').disabled);
      assert(select('Workspace').value === 'workspace' && assignButton().disabled, 'Existing assignment is selected and unchanged submission is disabled');
      choose(select('Workspace'), 'other-workspace'); await settle(); assignButton().click();
      await until(() => assignment() === null && workspace().textContent === 'Connectors');
      assert((issue as JiraIssue).workspace?.id === 'other-workspace' && composer().value === 'Keep my unsent reply.', 'Changing workspace preserves the ticket and comment draft');
      assert(calls.filter(call => call.name === 'assign').map(call => call.args[1]).join('|') === 'workspace|workspace|other-workspace', 'Only explicit assignment submissions save the chosen workspace');
      assert(!issue.isEpic && taskRequest === null && calls.every(call => call.name === 'assign'), 'Local assignment creates no Epic, task or Jira write');
    },
    async 'offers every workspace on an older Cloud host, which says nothing of limits'() {
      await mountPreview();
      const options = window.bridge.itemStartOptions;
      window.bridge.itemStartOptions = async ref => ({ ...await options(ref), closedWorkspaceIds: undefined });
      button('Choose one').click();
      await until(() => document.querySelector('dialog.jira-assignment[open]') !== null && !select('Workspace').disabled, 'The chooser opens, and the page stays');
      assert(select('Workspace').options.length === 1 + workspaces.length, `It leaves none out: ${select('Workspace').textContent}`);
    },
    async 'handles missing workspaces and keeps a linked task workspace read-only'() {
      await mountPreview();
      window.bridge.listWorkspaces = async () => [];
      button('Choose one').click();
      await until(() => document.querySelector('.jira-assignment')?.textContent?.includes('Watch a repository from Workspaces') ?? false);
      assert(assignButton().disabled && select('Workspace').value === '', 'No workspace cannot produce an assignment');
      button('Close workspace assignment').click(); await until(() => document.querySelector('.jira-assignment') === null);
      issue = { ...issue, workspace: { id: 'workspace', name: 'Repository' }, task: { id: 'task', workspaceId: 'workspace' } };
      await refresh(); await until(() => fact('Workspace')?.textContent === 'Repository' && fact('Workspace')?.tagName === 'SPAN', 'A linked development task owns its read-only workspace');
      assert(!calls.some(call => call.name === 'assign'), 'Nothing is assigned');
      const work = () => element<HTMLElement>('section[aria-label="Work on it"]', page(), 'The page names the work on it');
      await until(() => work().textContent?.includes('Improve schema discovery') === true && work().textContent?.includes('#42') === true, 'The linked task and its pull request stand on the page');
    },
    async 'unlinks a ticket task and starts a fresh attempt while preserving its workspace'() {
      await mountPreview();
      issue = { ...issue, workspace: { id: 'workspace', name: 'Repository' }, task: { id: 'unfinished-task', workspaceId: 'workspace' } };
      await refresh(); await until(() => page().querySelector('section[aria-label="Work on it"]') !== null);
      const unlink = window.bridge.unlinkJiraTask;
      window.bridge.unlinkJiraTask = async () => { throw new Error('Task link changed; refresh before unlinking'); };
      await more('Unlink the task');
      await until(() => page().textContent?.includes('Task link changed') ?? false);
      assert(issue.task?.id === 'unfinished-task' && button('Open task', page()) !== null, 'Failed unlink preserves the existing task link');
      window.bridge.unlinkJiraTask = unlink;
      await more('Unlink the task');
      await until(() => (issue as JiraIssue).task === null && page().querySelector('section[aria-label="Work on it"]') === null);
      assert((issue as JiraIssue).workspace?.id === 'workspace', 'Unlink retains the selected workspace');
      assert(calls.find(call => call.name === 'unlink')?.args[1] === 'unfinished-task', 'Unlink names exactly the previous task');
      button('Start task', page()).click(); await until(() => document.querySelector('.start-item__edit:enabled') !== null);
      button('Add instructions…').click(); await until(() => document.querySelector('.agt-compose.is-fat textarea') !== null);
      assert(document.querySelector('dialog[aria-label^="Assign workspace"]') === null, 'Restart reuses the selected workspace');
      const instructions = element<HTMLTextAreaElement>('.agt-compose.is-fat textarea', document, 'Task input exists');
      changeInput(instructions, 'Try a fresh approach.'); await settle();
      const send = element<HTMLButtonElement>('.agt-send', document, 'Task send exists');
      await until(() => !send.disabled); send.click(); await until(() => taskRequest !== null);
      const created = taskRequest as unknown as CreateAgentTaskRequest;
      assert(created.taskId !== 'unfinished-task' && created.jiraSource?.issueId === issue.id && created.jiraSource.replaces === undefined, 'Fresh task is linked to the same Jira ticket');
    },
    async 'assigns a workspace before Epic marking and preserves cancellation and failures'() {
      await mountPreview();
      const card = page();
      const epic = () => card.querySelector('.work-head__facts, .work-heading')?.textContent?.includes('Epic') === true;
      const assignment = () => document.querySelector<HTMLDialogElement>('dialog[aria-label="Assign workspace for ENG-1007"][open]');
      await more('Mark as Epic'); await until(() => assignment() !== null);
      assert(select('Workspace').value === '' && assignButton().disabled, 'Workspace is not inferred and confirmation requires a selection');
      await keyPress('Escape'); await until(() => assignment() === null);
      assert(card.isConnected, 'Escape closes only the workspace choice');
      assert(issue.workspace === null && !issue.isEpic && !calls.some(call => call.name === 'assign' || call.name === 'epic'), 'Cancel leaves assignment and Epic untouched');
      await more('Mark as Epic'); await until(() => assignment() !== null);
      choose(select('Workspace'), 'workspace'); await settle();
      assert(!calls.some(call => call.name === 'assign' || call.name === 'epic'), 'Selecting a workspace waits for explicit confirmation');
      assignmentFails = true; assignButton().click(); await until(() => assignment()?.textContent?.includes('Workspace assignment failed') ?? false);
      assert(select('Workspace').value === 'workspace' && issue.workspace === null && !issue.isEpic && !calls.some(call => call.name === 'epic'), 'Failed assignment retains the choice without marking Epic');
      assignButton().click(); await until(() => epic() && assignment() === null);
      assert(fact('Workspace')?.textContent === 'Repository', 'The ticket names its workspace');
      await more('Unmark as Epic'); await until(() => !epic());
      await more('Mark as Epic'); await until(epic);
      assert(assignment() === null && calls.filter(call => call.name === 'assign').length === 2, 'Saved workspace is reused for later Epic actions');
    },
    async 'chooses a workspace and starts directly from Jira with the confirmed updates'() {
      await mountPreview(); const pane = page();
      button('Start task', pane).click(); await until(() => document.querySelector('.start-item select') !== null);
      assert(select('Workspace').value === '' && button('Start task', startDialog()).disabled, 'Starting requires a deliberate workspace choice');
      choose(select('Workspace'), 'workspace'); await until(() => !button('Start task', startDialog()).disabled);
      button('Cancel', element('.sh-confirm-dialog', document, 'Start dialog')).click(); await settle();
      assert(issue.workspace === null && taskRequest === null && !calls.some(call => call.name === 'assign'), 'Cancel leaves the ticket untouched');
      button('Start task', pane).click(); await until(() => document.querySelector('.start-item select') !== null);
      choose(select('Workspace'), 'workspace'); await until(() => !button('Start task', startDialog()).disabled);
      document.querySelectorAll<HTMLInputElement>('.start-item__updates input')[1].click();
      choose(select('Move ticket to'), 'ASK'); await settle();
      button('Start task', startDialog()).click(); await until(() => taskRequest !== null, 'Start sends immediately with the selected workspace');
      const created = taskRequest as unknown as CreateAgentTaskRequest;
      assert(created.workspaceId === 'workspace' && created.jiraSource?.issueId === issue.id && created.itemSettings?.updates?.commentOnClose
        && created.itemSettings.updates.commentOnPublish && created.itemSettings.closeRule?.mode === 'ASK', 'Start sends both Jira comment settings and the close rule');
    },
    async 'moves a ticket whose own repository was closed to its site'() {
      const assignment = () => document.querySelector('dialog.jira-assignment[open]');
      await mountPreview();
      issue = { ...issue, workspace: { id: 'workspace', name: 'Repository' } }; detail = jiraDetail(issue);
      const options = window.bridge.itemStartOptions;
      window.bridge.itemStartOptions = async ref => ({ ...await options(ref), closedWorkspaceIds: ['workspace'] });
      const mounted = root; flushSync(() => mounted?.render(<Ticket key="assigned" />));
      const workspace = () => element<HTMLButtonElement>('.ticket-page__facts > button', page(), 'The ticket names its repository');
      await until(() => workspace().textContent === 'Repository');
      workspace().click(); await until(() => assignment() !== null && !select('Workspace').disabled);
      assert(select('Workspace').value === '' && assignButton().disabled, `Its own is no choice any more, and none is chosen for the user: ${select('Workspace').value}`);
      choose(select('Workspace'), 'other-workspace'); await settle(); assignButton().click();
      await until(() => assignment() === null && workspace().textContent === 'Connectors');
    },
    async 'sends a start again that failed after it had moved the ticket'() {
      await mountPreview(); const pane = page();
      button('Start task', pane).click(); await until(() => document.querySelector('.start-item select') !== null);
      choose(select('Workspace'), 'workspace'); await until(() => !button('Start task', startDialog()).disabled);
      const seen: (string | undefined)[] = [];
      const create = window.bridge.createAgentTask;
      window.bridge.createAgentTask = async request => {
        seen.push(request.jiraSource?.updatedAt);
        if (seen.length === 1) {
          // The task that did not start can still stand on the ticket for a moment.
          issue = { ...issue, updatedAt: '2026-09-27T09:00:00Z', status: { id: '3', name: 'In Progress', category: 'indeterminate' }, task: { id: 'going', workspaceId: 'workspace', ended: false } }; detail = jiraDetail(issue);
          throw new Error('Could not synchronize the repository');
        }
        if (request.jiraSource?.updatedAt !== issue.updatedAt) throw new Error('Refresh the ticket before starting');
        return create(request);
      };
      const before = window.location.hash;
      button('Start task', startDialog()).click();
      await until(() => document.body.textContent?.includes('The task did not start') === true, 'The start fails');
      await until(() => [...document.querySelectorAll('button')].some(each => each.textContent?.trim() === 'Try again') && calls.some(call => call.name === 'detail' && call.args[1] === true), 'The ticket is read again');
      await settle();
      assert(window.location.hash === before, `The user stays with their words: ${window.location.hash}`);
      button('Try again').click();
      await until(() => taskRequest !== null, `It starts with the ticket as it is now: ${seen.join()}`);
      assert(seen.at(-1) === '2026-09-27T09:00:00Z', `Not as it was: ${seen.join()}`);
    },
    async 'edits instructions without assigning the ticket until send'() {
      await mountPreview(); const pane = page();
      button('Start task', pane).click(); await until(() => document.querySelector('.start-item select') !== null);
      choose(select('Workspace'), 'workspace'); await until(() => document.querySelector('.start-item__edit:enabled') !== null);
      choose(select('Automation'), 'DRAFT_PR'); await settle();
      button('Add instructions…').click(); await until(() => document.querySelector('.agt-compose.is-fat textarea') !== null);
      assert(issue.workspace === null && !calls.some(call => call.name === 'assign'), 'Opening the composer does not write an assignment');
      assert(document.querySelector('.agt-issue-attachment .agt-pill__key')?.textContent === 'ENG-1007', 'Source stays above composer');
      const instructions = element<HTMLTextAreaElement>('.agt-compose.is-fat textarea', document, 'Task input exists'); changeInput(instructions, 'Implement the ticket and preserve compatibility.'); await settle();
      issue = { ...issue, title: 'Updated title from Jira', updatedAt: '2026-09-26T09:00:00Z' };
      button('Refresh development source').click(); await until(() => document.querySelector('.agt-issue-attachment')?.textContent?.includes('Updated title') ?? false);
      assert(instructions.value === 'Implement the ticket and preserve compatibility.', 'Source refresh preserves user instructions');
      const send = document.querySelector<HTMLButtonElement>('.agt-compose.is-fat button[aria-label="Start task"]') ?? document.querySelector<HTMLButtonElement>('.agt-send'); assert(send !== null, 'Task send exists');
      await until(() => !send.disabled); send.click(); await until(() => taskRequest !== null);
      const created = taskRequest as unknown as CreateAgentTaskRequest; assert(created.workspaceId === 'workspace' && created.jiraSource?.issueId === '1007' && created.issueSource === undefined, 'Canonical task request carries Jira metadata and chosen workspace');
      assert(created.itemSettings?.updates?.commentOnPublish && created.developmentAutomation?.level === 'DRAFT_PR', 'Edited instructions retain the Jira and automation settings');
      assert(created.jiraSource?.updatedAt === '2026-09-26T09:00:00Z', 'Launch uses the deliberately refreshed source');
      assert(!created.message.includes('https://'), 'User prompt does not direct remote ticket fetching');
    },
    async 'a start from Ask waits for the usual settings and keeps optional notes separate from instructions'() {
      const browserNotes = { conversationId: 'conversation', questionId: 'question', replyId: 'reply' };
      for (const include of [true, false]) {
        await mountPreview(false, false);
        issue = { ...issue, workspace: { id: 'workspace', name: 'Repository' } };
        const location = { connectionId: issue.connectionId, cloudId: issue.cloudId, issueId: issue.id };
        const host = document.createElement('div'); document.body.append(host);
        const layer = createRoot(host);
        try {
          flushSync(() => layer.render(<JiraTicketLayer location={location} start browserNotes={browserNotes} onClose={() => {}} />));
          await until(() => document.querySelector('.start-item__edit:enabled') !== null);
          const notes = [...document.querySelectorAll<HTMLLabelElement>('.start-item label')].find(label => label.textContent?.includes('from Ask'))?.querySelector('input');
          assert(notes?.checked && taskRequest === null, 'Even an assigned ticket waits for confirmation and offers the Ask notes');
          if (!include) { notes.click(); await settle(); }
          button('Start task', startDialog()).click(); await until(() => taskRequest !== null);
          const created = taskRequest as unknown as CreateAgentTaskRequest;
          assert(created.jiraSource?.issueId === issue.id && created.itemSettings?.sourceId === ticketEpicId(issue), 'The task has its source and settings');
          assert(created.message === `Implement ${issue.key}: ${issue.title}` && created.typed === '', 'The ordinary Jira instruction is sent, and none of it as the user’s words');
          assert(JSON.stringify(created.browserNotes) === JSON.stringify(include ? browserNotes : undefined), 'Only selected message ids are sent');
        }
        finally { layer.unmount(); host.remove(); }
      }
    },
    async 'a ticket kept behind another page does not start its task again'() {
      await mountPreview(false, false);
      issue = { ...issue, workspace: { id: 'workspace', name: 'Repository' } };
      const host = document.createElement('div'); document.body.append(host);
      const layer = createRoot(host);
      const show = (shown: boolean, start = false) => flushSync(() => layer.render(<KeptPage shown={shown}>
        <JiraTicketLayer location={{ connectionId: issue.connectionId, cloudId: issue.cloudId, issueId: issue.id }} start={start} onClose={() => {}} /></KeptPage>));
      try {
        show(true, true);
        await until(() => document.querySelector('.start-item__edit:enabled') !== null);
        button('Start task', startDialog()).click(); await until(() => taskRequest !== null);
        taskRequest = null;
        show(false); await settle();
        show(true);
        for (let frame = 0; frame < 20; frame++) await settle();
        assert(taskRequest === null && host.querySelector('dialog[open]') === null, 'Coming back shows the ticket, without its start dialog');
      }
      finally { layer.unmount(); host.remove(); }
    },
    async 'starts another attempt over an ended ticket task and otherwise opens that task'() {
      await mountPreview(false, false);
      issue = { ...issue, workspace: { id: 'workspace', name: 'Repository' }, task: { id: 'ended-task', workspaceId: 'workspace' } };
      const location = { connectionId: issue.connectionId, cloudId: issue.cloudId, issueId: issue.id };
      const zoomHost = document.createElement('div'); document.body.append(zoomHost);
      const zoomRoot = createRoot(zoomHost);
      const tasks: string[] = [];
      const listen = (event: Event) => { const target = (event as CustomEvent<ZoomedReference>).detail; if (target.kind === 'task') tasks.push(target.taskId); };
      window.addEventListener(ZOOM_REFERENCE, listen);
      try {
        flushSync(() => zoomRoot.render(<JiraTicketLayer key="open" location={location} start onClose={() => {}} />));
        await until(() => tasks.join() === 'ended-task');
        assert(document.querySelector('.agt-compose.is-fat') === null, 'Without another attempt the ticket opens its task');
        flushSync(() => zoomRoot.render(<JiraTicketLayer key="another" location={location} start draft="Try the other approach." replaces="ended-task" onClose={() => {}} />));
        await until(() => document.querySelector('.agt-compose.is-fat .ctx-chip__name')?.textContent === 'Try the other approach.');
        const send = document.querySelector<HTMLButtonElement>('.agt-compose.is-fat button[aria-label="Start task"]') ?? document.querySelector<HTMLButtonElement>('.agt-compose.is-fat .agt-send'); assert(send !== null, 'Task send exists');
        await until(() => !send.disabled); send.click(); await until(() => taskRequest !== null);
        const created = taskRequest as unknown as CreateAgentTaskRequest;
        assert(created.jiraSource?.replaces === 'ended-task' && created.jiraSource.issueId === issue.id, 'The request names the ended task the attempt replaces');
      }
      finally { window.removeEventListener(ZOOM_REFERENCE, listen); zoomRoot.unmount(); zoomHost.remove(); }
    },
    async 'starts the next task once the last one is over and still leads to the last'() {
      const over = () => { issue = { ...issue, workspace: { id: 'workspace', name: 'Repository' }, task: { id: 'last-task', workspaceId: 'workspace', ended: true } }; };
      const reads = () => {
        window.bridge.getAgentTask = async (id, workspaceId) => ({ ...previewTask(workspaceId, id), title: 'Read the upload limit from the settings' });
        window.bridge.listAgentTaskPullRequests = async () => [{ number: 40, state: 'merged', draft: false, mergedAt: new Date(Date.now() - 30 * 3_600_000).toISOString() } as PullRequestDto];
      };
      await mountPreview();
      reads(); over();
      await refresh(); await until(() => page().querySelector('.task-end time') !== null);
      const last = element<HTMLButtonElement>('section[aria-label="Work on it"] button:has(.task-end)', page(), 'The last task shows');
      assert(last.innerText.replace(/\s+/g, ' ') === 'Read the upload limit from the settings #40 merged yesterday' && last.querySelector('.agt-pr-icon.is-merged') !== null, `The page says how the last task ended: ${last.innerText}`);
      button('Start task', page()).click(); await until(() => document.querySelector('.start-item__edit:enabled') !== null);
      button('Start task', element('dialog[open]')).click(); await until(() => taskRequest !== null);
      assert((taskRequest as unknown as CreateAgentTaskRequest).jiraSource?.replaces === 'last-task', 'The next task names the one it follows');

      await mountPreview(false, false);
      reads(); over(); button('Refresh tickets').click(); await until(() => document.querySelector('.jira-card .task-end time') !== null);
      const card = element('.jira-card:has(.task-end)', document, 'The ticket has a card');
      assert(card.querySelector<HTMLElement>('.jira-task-line')?.innerText === '#40 merged yesterday', 'A card says how the task ended, beside the ticket’s own title');
      assert(button('Use agent to develop ENG-1007', card) !== null && card.querySelector('[aria-label="View task for ENG-1007"]') === null, 'The card starts the next task');
    },
    async 'keeps an Epic ticket and its work on one page, opening on Work only from the drawer'() {
      await mountPreview(false, false);
      issue = { ...issue, isEpic: true, workspace: { id: 'workspace', name: 'Repository' } };
      const work = (id: string, state: WorkItemDto['state']): WorkItemDto => ({
        id, workspaceId: 'workspace', isEpic: false, contextLinks: [], title: `Work ${id}`, kind: 'DEVELOP', acceptanceCriteria: '', completionRule: 'MERGED_DELIVERY', state, revision: 0,
        links: [], history: [], createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-09-02T00:00:00Z', priority: 'NORMAL', blockedBy: [], epicId: ticketEpicId(issue),
        epicRank: 0 });
      window.bridge = { ...window.bridge, listWorkItems: async () => [work('a', 'DONE'), work('b', 'PLANNED')] } as Bridge;
      const location = { connectionId: issue.connectionId, cloudId: issue.cloudId, issueId: issue.id };
      const epicHost = document.createElement('div'); document.body.append(epicHost);
      const epicRoot = createRoot(epicHost);
      const tabs = (): HTMLButtonElement[] => [...epicHost.querySelectorAll<HTMLButtonElement>('.epic-tabs button')];
      try {
        flushSync(() => epicRoot.render(<JiraTicketLayer key="drawer" location={location} onClose={() => {}} openOnWork />));
        await until(() => epicHost.querySelector('.epic-view .epic-row') !== null);
        const labels = tabs().map(tab => tab.textContent?.trim()).join('|');
        assert(labels === 'Ticket|Work1/2', `The page's tabs name the ticket and its work's progress: ${labels}`);
        assert(epicHost.querySelector('.work-heading .work-head__title') === null, 'Opened from the drawer, an Epic ticket shows its work');
        tabs()[0].click(); await settle();
        assert(epicHost.querySelector('.epic-view') === null && epicHost.querySelector('.work-heading .work-head__title > span')?.textContent === issue.title, 'The Ticket tab shows the ticket on the same page');
        flushSync(() => epicRoot.render(<JiraTicketLayer key="elsewhere" location={location} onClose={() => {}} />));
        await until(() => epicHost.querySelector('.work-heading .work-head__title') !== null && tabs().length === 2);
        assert(tabs()[0].getAttribute('aria-pressed') === 'true' && epicHost.querySelector('.epic-view') === null, 'Opened anywhere else, an Epic ticket shows itself first');
        tabs()[1].click(); await until(() => epicHost.querySelector('.epic-view .epic-row') !== null);
        assert(tabs()[1].getAttribute('aria-pressed') === 'true', 'Its Work tab is there too');
      }
      finally { epicRoot.unmount(); epicHost.remove(); }
    },
    async 'suspends Jira modals for the embedded browser without losing drafts or assignment'() {
      await mountPreview();
      const mounted = root; assert(mounted !== null, 'Screen is mounted');
      const browserOpen = async (open: boolean) => { flushSync(() => mounted.render(<LayerCovered.Provider value={open}><Ticket /></LayerCovered.Provider>)); await settle(); };
      // App always renders the screen under this provider; adding it later would remount the screen.
      await browserOpen(false); await until(titled);
      const pane = page(); const reply = composer();
      changeInput(reply, 'Keep this reply while I check Jira.'); await settle();
      button('Open ENG-1007 in Jira', pane).click(); await until(() => calls.some(call => call.name === 'browser' && call.args[0] === jiraIssue.url));
      await browserOpen(true);
      press(window, 'Escape'); await settle();
      assert(document.querySelector('dialog:modal') === null && page() === pane, 'The embedded browser is not blocked, and its Escape does not close the ticket');
      await browserOpen(false);
      assert(page() === pane && composer() === reply && reply.value === 'Keep this reply while I check Jira.', 'Returning shows the same ticket and unsent reply');
      await more('Mark as Epic'); await until(() => document.querySelector('dialog[aria-label="Assign workspace for ENG-1007"][open]') !== null);
      choose(select('Workspace'), 'workspace'); await settle();
      await browserOpen(true); assert(document.querySelector('dialog:modal') === null, 'Workspace assignment also releases the embedded browser');
      await browserOpen(false); assert(select('Workspace').value === 'workspace', 'Returning retains the pending workspace choice');
      assignButton().click(); await until(() => issue.isEpic && document.querySelector('dialog.jira-assignment') === null);
      await more('Unmark as Epic'); await until(() => !issue.isEpic);
      button('Start task', pane).click(); await until(() => document.querySelector('.start-item__edit:enabled') !== null);
      button('Add instructions…').click(); await until(() => document.querySelector('.agt-compose.is-fat textarea') !== null);
      const launch = element<HTMLDialogElement>('dialog[aria-label="Develop ENG-1007"]', document, 'Development dialog exists');
      const instructions = element<HTMLTextAreaElement>('.agt-compose textarea', launch, 'Development draft exists');
      const chip = launch.querySelector('.is-new-task .ctx-chip__name')?.textContent;
      assert(chip === `Implement ENG-1007: ${jiraIssue.title}` && String(instructions.value) === '', 'The ticket’s title stays out of the user’s own box');
      changeInput(instructions, 'Keep the partition column predicates intact.'); await settle();
      await browserOpen(true); assert(document.querySelector('dialog:modal') === null, 'The development dialog releases the browser');
      await browserOpen(false);
      assert(launch.matches(':modal') && document.querySelector('dialog[aria-label="Develop ENG-1007"]') === launch && instructions.value === 'Keep the partition column predicates intact.', 'Returning restores the same development dialog and draft');
      assert(launch.contains(document.activeElement), 'Restored development dialog stays above the ticket');
      assert(reply.value === 'Keep this reply while I check Jira.' && launch.querySelector('.jira-workspace')?.textContent?.includes('Repository'), 'Ticket reply and workspace survive the full browser round trip');
      const send = element<HTMLButtonElement>('.agt-compose button[aria-label="Start task"], .agt-send', launch, 'Task send exists');
      await until(() => !send.disabled); send.click(); await until(() => taskRequest !== null);
      const created = taskRequest as unknown as CreateAgentTaskRequest;
      assert(created.message === `${chip}\n\nKeep the partition column predicates intact.` && created.typed === 'Keep the partition column predicates intact.', 'Only the typed words count as the user’s');
    },
    async 'shows Jira card metadata, filters and completed tickets'() {
      await mountPreview(false, false);
      assert(document.querySelector('.jira-header h1')?.textContent === 'Jira', 'Native page is named Jira');
      const columns = [...document.querySelectorAll('.jira-column .jira-group-head__name')].map(value => value.textContent);
      assert(JSON.stringify(columns) === '["To do","In progress","In review","Done"]', 'All four groups are visible together');
      assert([...document.querySelectorAll('.jira-column .jira-status')].map(value => value.textContent).join('|') === 'Awaiting review', 'A card names its actual status only where it differs from its column');
      const card = element('.jira-card', document, 'Card exists');
      const title = card.querySelector('.jira-card__title'); assert(title?.textContent === jiraIssue.title && getComputedStyle(title).fontWeight === '400', 'Card title leads, in regular weight');
      assert(card.querySelector('[aria-label="Priority: High"]') !== null && card.querySelector('[aria-label="Assignee: Alex Chen"]')?.textContent === 'AC', 'Card exposes priority and assigned person');
      assert(document.querySelector('[aria-label="Priority: Expedite"]')?.classList.contains('is-neutral') ?? false, 'Tenant-specific priority ID never defines severity');
      const linked = element('.jira-card[aria-label^="ENG-1008:"]', document, 'Linked card exists');
      await until(() => linked.querySelector('.jira-task-line')?.textContent === 'PR #42· open', 'A card with a task names its pull request');
      assert(linked.querySelector('[aria-label="View task for ENG-1008"]') !== null, 'A card with a task opens it');
      await filterStatus('In progress'); assert(cards().length === 1 && statusFilter().textContent?.includes('In progress') === true, 'Status filters by workflow group');
      await filterStatus('All'); assert(cards().length === 3, 'All shows every group again');
      const search = element<HTMLInputElement>('input[aria-label="Search tickets"]', document, 'Search exists');
      press(window, '/'); await settle(); assert(document.activeElement === search, 'Slash jumps to search');
      changeInput(search, 'timestamps'); await settle(); assert(cards().length === 1 && document.querySelector('.jira-count-label')?.textContent === '1 ticket assigned to Repository', 'Search narrows the tickets and their count');
      changeInput(search, ''); await settle();
      button('Completed').click(); await until(() => document.querySelectorAll('.jira-list__group').length > 0);
      const groups = [...document.querySelectorAll('.jira-list__group .jira-group-head__name')].map(value => value.textContent);
      assert(groups.includes('Today') && groups.includes('Yesterday') && groups.includes('Earlier') && groups.includes('Completion date unavailable'), 'Completion groups expose recent and unknown dates');
      assert(document.querySelectorAll('.jira-row').length === 7 && document.querySelector('.jira-content [aria-label^="Use agent to develop"]') === null && document.querySelector('.jira-count-label')?.textContent === '7 tickets assigned to Repository', 'Completed rows do not offer new development');
      button('Open').click(); await until(() => document.querySelectorAll('.jira-column').length === 4);
      button('List view').click(); await settle(); assert(document.querySelector('.jira-list') !== null, 'List remains available');
      assert(await opened(() => document.querySelector<HTMLElement>('.jira-row[aria-label^="ENG-1009:"]')?.click()) === '1009', 'A row opens its ticket');
    },
    async 'loads assignee avatars and recovers from unavailable images'() {
      await mountPreview(false, false);
      const assignee = issue.assignee; assert(assignee !== null, 'Fixture has an assignee');
      const avatar = () => document.querySelector<HTMLElement>('[aria-label^="ENG-1007:"] .jira-avatar');
      const image = () => avatar()?.querySelector('img');
      const source = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="25" height="25"><rect width="25" height="25" fill="blue"/></svg>')}`;
      assert(avatar()?.textContent === 'AC' && !image(), 'Missing avatar retains initials without a GitHub request');
      issue = { ...issue, assignee: { ...assignee, avatarUrl: source } };
      button('Refresh tickets').click(); await until(() => image()?.naturalWidth === 25);
      const loaded = image(); assert(loaded !== null && loaded !== undefined, 'Jira avatar loads');
      assert(loaded.src === source && loaded.width === 20 && loaded.height === 20 && loaded.referrerPolicy === 'no-referrer', 'Avatar uses the supplied source in the existing circular slot');
      assert(avatar()?.title === 'Assignee: Alex Chen', 'Full assignee name remains available on hover');
      issue = { ...issue, assignee: { ...assignee, avatarUrl: 'data:image/png;base64,broken' } };
      button('Refresh tickets').click(); await until(() => !image() && avatar()?.textContent === 'AC');
      issue = { ...issue, assignee: { ...assignee, avatarUrl: source } };
      button('Refresh tickets').click(); await until(() => image()?.naturalWidth === 25);
      assert(image()?.src === source, 'A changed source retries the same assignee after failure');
      button('List view').click(); await settle(); assert(image()?.src === source, 'List cards use Jira avatars');
      button('Completed').click(); await until(() => document.querySelector('.jira-list__group .jira-avatar img') !== null);
      assert(document.querySelector<HTMLImageElement>('.jira-list__group .jira-avatar img')?.src === source, 'Completed rows use Jira avatars');
      button('Open').click(); await until(() => avatar() !== null);
      issue = { ...issue, assignee: null };
      button('Refresh tickets').click(); await until(() => avatar()?.getAttribute('aria-label') === 'Assignee: Unassigned');
      assert(avatar()?.querySelector('svg') !== null && !image(), 'Unassigned tickets retain the user icon');
    },
    async 'lists assigned workspace tickets across boards, sites and assignees'() {
      await mountPreview(false, false);
      const workspace = { id: 'workspace / one', name: 'Repository' };
      issue = { ...issue, workspace, assignee: null };
      const another = { ...issue, cloudId: 'other-site', connectionId: 'other', key: 'OPS-7', title: 'Work from another site' };
      let assigned = [issue, another, { ...completedIssues()[0], workspace }];
      let offline = false;
      calls.length = 0;
      window.bridge.listWorkspaceJiraIssues = async (id, refresh) => {
        record('workspace-issues', id, refresh);
        assert(id === workspace.id, 'Tickets are read by workspace identity');
        return jiraPage(assigned, { fetchedAt: null, error: offline && refresh ? 'Some tickets could not be refreshed. Showing saved tickets.' : null });
      };
      window.bridge.listJiraIssues = async () => { throw new Error('Workspace must not load filtered board tickets'); };
      window.location.hash = jiraRoute(undefined, workspace.id); await settle();
      const mounted = root; assert(mounted !== null, 'Screen is mounted');
      flushSync(() => mounted.render(<JiraScreen key="workspace" workspace={workspace} />));
      await until(() => cards().length === 2);
      assert(document.querySelector('.jira-count-label')?.textContent === '2 tickets assigned to Repository', 'All open assigned tickets are counted');
      assert(document.querySelector('.jira-error') === null && calls.every(call => call.name !== 'issues'), 'No board read is needed');
      assert(calls.filter(call => call.name === 'workspace-issues').every(call => call.args[1] === false), 'Opening the workspace reads saved tickets');
      await filterStatus('In progress'); assert(cards().length === 0, 'Status filters within the workspace tickets');
      await filterStatus('All');
      button('List view').click(); await settle();
      assert(document.querySelectorAll('.jira-list .jira-row').length === 2, 'Both sites remain visible in list view');
      assert(await opened(() => document.querySelector<HTMLElement>('.jira-row[aria-label^="ENG-1007:"]')?.click()) === '1007', 'A row opens its ticket');
      assert(await opened(() => button('Connector reliability', document.querySelector('.jira-row') ?? document).click()) === '1000', 'A parent opens as its own ticket');
      assert(await opened(() => { window.location.hash = jiraRoute({ connectionId: 'connection', cloudId: 'site', issueId: '1007' }, workspace.id); }) === '1007', 'So does the address of a ticket of this workspace');
      button('Completed').click();
      await until(() => document.querySelectorAll('.jira-row').length === 1 && document.querySelector('.jira-row .card-key')?.textContent === 'ENG-2001', 'Completed workspace tickets are separate');
      button('Open').click(); await until(() => document.querySelectorAll('.jira-row').length === 2);
      offline = true;
      button('Refresh tickets').click(); await until(() => document.querySelector('.slate-state')?.textContent?.includes('Showing saved tickets') === true);
      assert(document.querySelectorAll('.jira-row').length === 2, 'A failed refresh preserves assigned tickets');
      offline = false; assigned = [another];
      button('Refresh tickets').click(); await until(() => document.querySelectorAll('.jira-row').length === 1);
      assert(document.querySelector('.jira-row .card-key')?.textContent === 'OPS-7' && document.querySelector('.slate-state') === null, 'Reassigned tickets leave the old workspace');
    },
    async 'keeps a cached ticket visible offline'() {
      await mountPreview(true); await until(() => document.body.textContent?.includes('Jira is offline') ?? false);
      assert(title() === jiraIssue.title, 'Cached detail remains available offline');
      await more('Refresh');
      const toast = () => document.querySelector('.sh-toast:not([data-leaving]) .sh-toast__text')?.textContent;
      await until(() => toast() === 'Couldn’t refresh. Jira is offline', 'A refresh that failed says so from the header');
      assert(page().querySelector('.work-head__sign') !== null && page().querySelector('.pull-detail__error') === null, 'and the page does not say it again');
    },
    async 'names the ticket in the header once its title is out of sight'() {
      await mountPreview(false, true, 'Details\n\n'.repeat(80));
      const name = element('.work-head__here', page()), named = () => getComputedStyle(name).visibility === 'visible';
      assert(!named() && page().querySelector('.work-head__at')?.textContent?.endsWith(jiraIssue.key) === true, 'At its top the header says which ticket it is');
      element('.pull-detail__body', page()).scrollTop = 300;
      await until(named, 'Its name joins the header');
    },
    async 'shows a retryable failure and clears it on retry'() {
      await mountPreview(false, false);
      const listIssues = window.bridge.listWorkspaceJiraIssues;
      window.bridge.listWorkspaceJiraIssues = async (_workspaceId, refresh) => {
        if (refresh) throw new Error('Jira could not be reached.');
        return jiraPage([], { fetchedAt: null });
      };
      const mounted = root; assert(mounted !== null, 'Screen is mounted');
      flushSync(() => mounted.render(<JiraScreen key="failing" workspace={assignedTo} />));
      await until(() => cards().length === 0); button('Refresh tickets').click();
      await until(() => document.querySelector('.slate-state') !== null);
      assert(document.querySelector('.jira-content')?.textContent === 'Couldn’t load the ticketsJira could not be reached.Try again', `A failure is not mistaken for having no tickets: ${document.querySelector('.jira-content')?.textContent}`);
      let finish: (() => void) | undefined;
      window.bridge.listWorkspaceJiraIssues = async (workspaceId, refresh) => {
        if (refresh) await new Promise<void>(resolve => { finish = resolve; });
        return listIssues(workspaceId, refresh);
      };
      button('Try again').click(); await until(() => finish !== undefined);
      assert(document.querySelector('.slate-state') === null && cards().length === 3, 'The saved tickets take its place at once');
      finish?.(); await until(() => document.querySelector('.jira-content')?.getAttribute('aria-busy') === 'false');
      assert(document.querySelector('.slate-state') === null && cards().length === 3, 'and stay once Jira has answered');
    },
    async 'marks automatic detail refresh'() {
      const interval = window.setInterval;
      const clearInterval = window.clearInterval;
      const hidden = Object.getOwnPropertyDescriptor(document, 'hidden');
      let poll: (() => void) | undefined;
      window.setInterval = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
        if (delay === 60_000 && typeof handler === 'function') { poll = () => handler(...args); return -1; }
        return interval(handler, delay, ...args);
      }) as typeof window.setInterval;
      window.clearInterval = id => { if (id === -1) poll = undefined; else clearInterval(id); };
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      try {
        await mountPreview(); await settle(); calls.length = 0;
        assert(poll !== undefined, 'Visible ticket schedules automatic refresh');
        issue = { ...issue, title: 'Cached ticket updated during quiet hours' };
        poll(); await until(() => title() === issue.title); await settle();
        assert(calls.some(call => call.name === 'detail' && call.args[1] === true && call.args[2] === true), 'Timer labels detail request as automatic for the backend quiet-hours check');
        calls.length = 0; await more('Refresh');
        await until(() => calls.some(call => call.name === 'detail' && call.args[1] === true));
        assert(calls.some(call => call.name === 'detail' && call.args[1] === true && call.args[2] !== true), 'Explicit ticket refresh remains a manual remote request');
      }
      finally {
        root?.unmount(); root = null; window.setInterval = interval; window.clearInterval = clearInterval;
        if (hidden) Object.defineProperty(document, 'hidden', hidden); else Reflect.deleteProperty(document, 'hidden');
      }
    },
    async 'opens the whole card and gives the focus back when its ticket closes'() {
      await mountPreview(false, false);
      const card = element<HTMLElement>('.jira-card', document, 'Card exists');
      assert(card.getAttribute('role') === 'button' && card.tabIndex === 0, 'The whole card is one keyboard control');
      for (const selector of ['.jira-avatar', '.jira-priority']) {
        const target = element<HTMLElement>(selector, card, 'Card metadata exists');
        const bounds = target.getBoundingClientRect();
        assert(target.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)), 'Whole-card click target preserves native metadata hover tooltips');
      }
      const bounds = card.getBoundingClientRect();
      const asked: string[] = [];
      const listen = (event: Event) => { const target = (event as CustomEvent<ZoomedReference>).detail; if (target.kind === 'jira') asked.push(target.issueId); };
      window.addEventListener(ZOOM_REFERENCE, listen);
      const host = document.createElement('div'); document.body.append(host); const layer = createRoot(host);
      try {
        await clickAt(bounds.left + bounds.width / 2, bounds.bottom - 8);
        await until(() => asked.join() === '1007', 'Clicking the bottom of the card opens its ticket');
        card.focus();
        await keyPress('Enter'); await until(() => asked.join() === '1007,1007', 'Enter does too');
        flushSync(() => layer.render(<JiraTicketLayer location={TICKET} onClose={() => layer.render(null)} />));
        await until(titled);
        assert(page().contains(document.activeElement) && page().getAttribute('role') === 'dialog' && page().getAttribute('aria-label') === 'Ticket ENG-1007', 'The ticket takes the focus and says what it is');
        await keyPress('Escape'); await until(() => document.querySelector('.ticket-page') === null, 'Escape closes it');
        assert(document.activeElement === card, 'And gives the focus back to the card');
        button('Connector reliability', card).click(); await settle();
        assert(asked.at(-1) === '1000' && asked.length === 3, 'Parent ticket action remains independent of card click');
      }
      finally { window.removeEventListener(ZOOM_REFERENCE, listen); layer.unmount(); host.remove(); }
    },
    async 'lists subtasks and linked work items, creates a subtask and links a ticket'() {
      await mountPreview();
      const related = (id: string, key: string, title: string): JiraIssueDetail['children'][number] => ({ id, key, title, type: 'Subtask', status: { id: 'progress', name: 'In Progress', category: 'indeterminate' }, priority: { id: '2', name: 'P2' }, assignee: { accountId: 'sam', displayName: 'Sam Rivera', avatarUrl: null } });
      issue = { ...issue, hasChildren: true, workspace: { id: 'workspace', name: 'Repository' } };
      detail = { ...detail, children: [related('1011', 'ENG-1011', 'Test the rollout against the query history table of the online cluster before enabling remote split generation for every customer')],
        links: [{ id: 'l1', relation: 'relates to', issue: { ...related('1000', 'ENG-1000', 'Connector reliability'), type: 'Epic' } }, { id: 'l2', relation: 'is blocked by', issue: related('1012', 'ENG-1012', 'Upgrade the metastore client') }] };
      await refresh(); await until(() => document.querySelectorAll('.jira-part__row').length === 3);
      const subtasks = element<HTMLElement>('section[aria-label="Subtasks"]', document); const links = element<HTMLElement>('section[aria-label="Linked tickets"]', document);
      const order = [element('[aria-label="Description"]', document), subtasks, links, element('.jira-activity', document)];
      assert(order.every((section, index, all) => index === 0 || Boolean(all[index - 1].compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING)), 'Subtasks and links sit between the description and the activity');
      assert([...links.querySelectorAll('.jira-part__end')].map(end => end.textContent).join('|') === 'relates to|is blocked by', 'Each link says how this ticket reads it');
      const row = element<HTMLElement>('.jira-part__row', subtasks); const name = element<HTMLElement>('.jira-cut', row); const end = element<HTMLElement>('.jira-part__end', row);
      assert(row.textContent?.includes('ENG-1011') === true && end.textContent?.startsWith('In Progress') === true, 'A subtask row shows its key, title and status');
      assert(name.scrollWidth > name.clientWidth && end.getBoundingClientRect().right <= row.getBoundingClientRect().right && row.scrollWidth <= row.clientWidth + 1, 'A long title truncates and keeps the status inside the row');
      assert(await opened(() => row.click()) === '1011', 'A subtask opens as its own ticket over this one');

      button('Link a ticket').click(); await until(() => document.querySelector<HTMLSelectElement>('select[aria-label="How it is linked"]')?.options.length === 4);
      assert([...select('How it is linked').options].map(option => option.textContent).join('|') === 'This ticket…|blocks|is blocked by|relates to', 'A symmetric link type is offered once');
      const target = element<HTMLInputElement>('input[aria-label="Ticket to link"]', document, 'Link form asks for the other ticket');
      changeInput(target, 'https://example.atlassian.net/browse/eng-1013'); await settle(); assert(button('Link').disabled, 'A relationship is chosen explicitly');
      choose(select('How it is linked'), '10000:inward'); await settle(); button('Link').click(); await until(() => calls.some(call => call.name === 'link'));
      const linked = calls.find(call => call.name === 'link'); assert(linked?.args[0] === '10000' && linked.args[1] === false && linked.args[2] === 'ENG-1013', 'An inward relation sends the key a pasted link names');
      await until(() => document.querySelector('input[aria-label="Ticket to link"]') === null && links.querySelectorAll('.jira-part__row').length === 3, 'The link appears and the form closes');

      button('Add a subtask').click(); await until(() => document.querySelector('input[aria-label="New subtask"]') !== null);
      const summary = document.querySelector<HTMLInputElement>('input[aria-label="New subtask"]'); assert(summary !== null && document.activeElement === summary, 'The new subtask summary is focused');
      changeInput(summary, '  Verify the rollout flag '); await settle(); button('Create').click(); await until(() => calls.some(call => call.name === 'local-child'));
      const created = calls.find(call => call.name === 'local-child'); assert(created?.args[0] === 'Verify the rollout flag', 'Create saves the trimmed title locally');
      assert(detail.children.length === 1, 'No child was created in Jira');
      await until(() => document.querySelector('input[aria-label="New subtask"]') === null, 'The local creation form closes');
    },
    async 'rewrites Jira comments replies and edits only in their drafts'() {
      await mountPreview(); commentFails = false;
      const improved = 'Distributed split generation is not currently available in Harbor.';
      window.bridge.betterWords = async (...args) => { record('rewrite', ...args); return improved; };
      const form = element<HTMLFormElement>('.jira-composer', document, 'Comment editor exists');
      const input = composer();
      assert(button('Better words', form).disabled, 'An empty draft cannot be rewritten');
      changeInput(input, 'not available in Harbor'); await settle(); button('Better words', form).click();
      await until(() => input.value === improved && form.querySelector('.pr-better-words')?.textContent === 'Discard');
      assert(calls.find(call => call.name === 'rewrite')?.args.join('|') === 'not available in Harbor||', 'Unassigned Jira uses the helper without a repository or workspace');
      assert(!calls.some(call => call.name === 'comment'), 'Rewriting never sends a comment');
      input.focus(); document.execCommand('undo'); await until(() => input.value === 'not available in Harbor' && form.querySelector('.pr-better-words')?.textContent === 'Better words');
      button('Better words', form).click(); await until(() => input.value === improved && form.querySelector('.pr-better-words')?.textContent === 'Discard');
      button('Discard', form).click(); await until(() => input.value === 'not available in Harbor' && form.querySelector('.pr-better-words')?.textContent === 'Better words');
      button('Better words', form).click(); await until(() => input.value === improved && form.querySelector('.pr-better-words')?.textContent === 'Discard');
      button('Comment', form).click(); await until(() => input.value === '' && calls.some(call => call.name === 'comment'));
      assert(button('Better words', form).disabled && form.querySelector('.is-discard') === null, 'A sent draft resets the rewrite action');
      assert(calls.find(call => call.name === 'comment')?.args[0] === improved, 'Send publishes the rewritten draft');

      issue = { ...issue, workspace: { id: 'workspace', name: 'Repository' } };
      await refresh(); await until(() => fact('Workspace')?.textContent === 'Repository');
      button('Reply to Sam Rivera').click(); await settle();
      const replyForm = document.querySelector<HTMLFormElement>('.jira-said__replies form'); const reply = replyForm?.querySelector('textarea');
      assert(replyForm != null && reply != null, 'Reply editor exists');
      changeInput(reply, 'Harbor not have it'); await settle(); button('Better words', replyForm).click(); await until(() => reply.value === improved);
      const rewrite = calls.filter(call => call.name === 'rewrite').at(-1);
      assert(rewrite?.args[0] === 'Harbor not have it' && rewrite.args[1] === undefined && rewrite.args[2] === 'workspace', 'Reply uses the assigned workspace without a fabricated GitHub repository');
      assert(calls.filter(call => call.name === 'comment').length === 1, 'Rewriting a reply does not post it');
      assert(replyForm.scrollWidth <= replyForm.clientWidth + 1, 'Reply controls fit inside the input box');
      button('Reply', replyForm).click(); await until(() => document.querySelector('.jira-said__replies form') === null && calls.filter(call => call.name === 'comment').length === 2);
      assert(calls.filter(call => call.name === 'comment').at(-1)?.args[0] === improved, 'Reply submits the rewritten draft');

      const own = element('[aria-label="Comment by Alex Chen"]', document, 'Sent comment exists');
      button('Edit comment', own).click(); await settle();
      const editForm = own.querySelector<HTMLFormElement>('.jira-said__edit'); const editor = editForm?.querySelector('textarea');
      assert(editForm != null && editor != null, 'Own comment editor exists');
      changeInput(editor, 'still not available'); await settle(); button('Better words', editForm).click(); await until(() => editor.value === improved);
      assert(!calls.some(call => call.name === 'edit'), 'Rewriting an edit does not save it');
      button('Save', editForm).click(); await until(() => calls.some(call => call.name === 'edit'));
      assert(calls.find(call => call.name === 'edit')?.args[1] === improved, 'Save uses the rewritten edit');
    },
    async 'keeps Jira drafts after rewrite failures and ignores changed or closed replies'() {
      await mountPreview();
      button('Reply to Sam Rivera').click(); await settle();
      const form = document.querySelector<HTMLFormElement>('.jira-said__replies form'); const reply = form?.querySelector('textarea');
      assert(form != null && reply != null, 'Reply editor exists');
      changeInput(reply, 'keep my draft'); await settle();
      window.bridge.betterWords = async () => { throw new Error('The selected model is unavailable.'); };
      button('Better words', form).click(); await until(() => document.querySelector('[role="alert"]')?.textContent === 'The selected model is unavailable.');
      assert(reply.value === 'keep my draft' && !button('Better words', form).disabled, 'A failed rewrite keeps the draft available');
      let finish: (value: string) => void = () => { throw new Error('No pending rewrite'); };
      window.bridge.betterWords = () => new Promise(resolve => { finish = resolve; });
      button('Better words', form).click(); await settle(); assert(button('Better words', form).ariaDisabled === 'true' && !button('Better words', form).disabled, 'Pending rewrites cannot be repeated, and their button stays as it is');
      changeInput(reply, 'newer draft'); await settle(); finish('outdated rewrite'); await until(() => form.querySelector('.pr-better-words')?.ariaBusy === 'false');
      assert(String(reply.value) === 'newer draft', 'Late rewrite cannot overwrite typing');
      button('Better words', form).click(); await settle(); button('Cancel', form).click(); await until(() => document.querySelector('.jira-said__replies form') === null);
      button('Reply to Sam Rivera').click(); await settle();
      finish('closed draft rewrite'); await settle();
      assert(document.querySelector<HTMLTextAreaElement>('.jira-said__replies form textarea')?.value === '', 'Late rewrite cannot enter a reopened reply');
      assert(!calls.some(call => call.name === 'comment' || call.name === 'edit'), 'Rewrite failures and cancellation never write to Jira');
    },
  }), () => { root?.unmount(); root = null; });
  return results;
}
