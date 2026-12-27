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

import { Button, Failure, RefreshButton } from '@shifting/ui/slate';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { JiraHostProvider, JiraWorkspaceBadge, useJiraNote, type JiraHost } from '@shifting/jira/renderer';
import { TaskComposer, useAgentTaskCreation } from '../agents/AgentTasksView';
import { StartingAgentTask } from '../agents/StartingAgentTask';
import { StartItemDialog } from '../agents/StartItemDialog';
import type { BrowserNotes, ItemStartChoice, WorkspaceDto } from '../types';
import { workspaceAgentTaskRoute } from '../workspaces/model';
import { ClosedRepositories, JiraSites } from '../settings/SourceRepositories';
import { Dialog } from '../settings/primitives';
import { settingsRoute } from '../settings/routes';
import { useLoaded } from '../settings/saves';
import Toast from '../Toast';
import { LayerCovered } from '../Zoom';
import { zoomReference } from '../githubReference';
import { useRecentTouch } from '../recent/useRecentTouch';
import { completeAttentionVisit, recordAttentionAction, useAttentionVisit } from '../home/useAttentionVisit';
import { jiraAttentionItem } from './attention';
import { jiraIssueLocation, type JiraIssue, type JiraIssueDetail, type JiraLocation } from './contracts';
import { EpicTabs, workProgress } from '../workspaces/EpicTabs';
import { EpicWork } from '../workspaces/EpicView';
import { epicIdentity, ticketEpicId, useWorkItems } from '../workspaces/epics';
import { useUnmarkEpic } from '../workspaces/useUnmarkEpic';
import { workItemRoute } from '../workitems/contracts';
import MarkdownBody from '../pulls/MarkdownBody';
import BetterWordsButton from '../pulls/BetterWordsButton';
import { unsentWords, useReviewDraft } from '../pulls/ReviewDrafts';
import { errorMessage } from '../errorMessage';
import { openWebPage } from '../openWebPage';
import { useAsyncAction } from '../useAsyncAction';
import { useModalDialog } from '../useModalDialog';

const bridge = () => window.bridge;

/** Whether an agent can start on a ticket: only one whose last task is over, or that has none, without tickets under it, that is not done. */
export const canDevelop = (issue: JiraIssue) => (issue.task === null || issue.task.ended === true) && !issue.isEpic && !issue.hasChildren && issue.status.category !== 'done';

/**
 * Marks or unmarks an Epic. Without a workspace it asks for one first, and an Epic with work asks before it goes. `onEpic` rejects when it could
 * not be done; where no question is open to say why, `onFailed` hears it.
 */
export function useEpicMark(issue: JiraIssue | null, onEpic: () => Promise<void>, onFailed: (cause: unknown) => void, onAssigned?: (detail: JiraIssueDetail) => void): { mark: () => Promise<void>; dialog: ReactNode } {
  const [assigning, setAssigning] = useState(false);
  const unmark = useUnmarkEpic();
  return {
    mark: async () => {
      if (issue === null) return;
      if (!issue.isEpic && issue.workspace === null) { setAssigning(true); return; }
      try { await (issue.isEpic ? unmark.request(issue.workspace?.id ?? null, ticketEpicId(issue), onEpic) : onEpic()); }
      catch (cause) { onFailed(cause); }
    },
    dialog: <>{assigning && issue !== null && <JiraWorkspaceDialog issue={issue} onClose={() => setAssigning(false)} onAssigned={detail => { setAssigning(false); onAssigned?.(detail); void onEpic().catch(onFailed); }} />}{unmark.dialog}</>,
  };
}

export function JiraWorkspaceDialog({ issue, onClose, onAssigned }: { issue: JiraIssue; onClose: () => void; onAssigned: (detail: JiraIssueDetail) => void }) {
  const { value: read, error: unread, read: readAgain } = useLoaded(() => Promise.all([window.bridge.listWorkspaces(), window.bridge.itemStartOptions(`jira:${issue.cloudId}:${issue.id}`)]));
  const workspaces = read?.[0] ?? [];
  const closed = read?.[1].closedWorkspaceIds ?? [];
  const [workspaceId, setWorkspaceId] = useState(issue.workspace?.id ?? '');
  const { busy, error, run } = useAsyncAction();
  const covered = useContext(LayerCovered);
  const dialog = useModalDialog(undefined, !covered);
  const open = workspaces.filter(value => !closed.includes(value.id));
  // The ticket's own can be closed to its site since, and is no choice then.
  const chosen = open.some(value => value.id === workspaceId) ? workspaceId : '';
  const assign = () => run(async () => {
    const value = await window.bridge.assignJiraWorkspace(jiraIssueLocation(issue), chosen);
    recordAttentionAction(`jira:${issue.cloudId}:${issue.id}`, 'update', 1, jiraAttentionItem(value.issue));
    onAssigned(value);
  });
  return <dialog ref={dialog} aria-label={`Assign workspace for ${issue.key}`} data-soft="dialog" className="jira-launch jira-assignment" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header><h2>Assign a workspace</h2><Button variant="ghost" size="icon-sm" type="button" className="sh-iconbtn" aria-label="Close workspace assignment" disabled={busy} onClick={onClose}><X size={16} /></Button></header>
    <p>Choose the Shifting workspace for <strong>{issue.key}</strong>. This choice is saved for this ticket.</p>
    <div className="jira-assignment__fields">
      {unread !== null ? <Failure line className="px-0" title="Couldn’t load your workspaces" why={unread} onRetry={readAgain} />
        : <label>Workspace<select disabled={busy || read === null} value={chosen} onChange={event => setWorkspaceId(event.target.value)}><option value="" disabled>{read === null ? 'Loading workspaces…' : 'Choose the repository for this ticket'}</option>{open.map(value => <option value={value.id} key={value.id}>{value.name} · {value.monitoredOwner}/{value.monitoredRepo}</option>)}</select></label>}
      {read !== null && workspaces.length === 0 && <p className="jira-muted">Watch a repository from Workspaces to create a Shifting workspace, then try again.</p>}
      {workspaces.length > 0 && <ClosedRepositories count={workspaces.length - open.length} />}
    </div>
    {error !== null && <p className="dialog-error" role="alert">{error}</p>}
    <footer className="jira-actions"><Button variant="outline" size="sm" type="button" className="sh-button" disabled={busy} onClick={onClose}>Cancel</Button>
      <Button size="sm" type="button" className="sh-button sh-button--primary" pending={busy} disabled={!chosen || chosen === issue.workspace?.id} onClick={() => { void assign(); }}>Assign workspace</Button></footer>
  </dialog>;
}

// Ask belongs to the app. The Jira plugin still opens the ordinary ticket and its ordinary launch dialog.
const AskNotes = createContext<BrowserNotes | undefined>(undefined);

export function JiraLaunch({ issue: initialIssue, draft, replaces, send, onClose, onChanged }: {
  issue: JiraIssue; draft?: string; replaces?: string; send?: boolean; onClose: () => void; onChanged: (detail: JiraIssueDetail) => void;
}) {
  const [issue, setIssue] = useState(initialIssue);
  const browserNotes = useContext(AskNotes);
  const [configured, setConfigured] = useState<{ choice: ItemStartChoice; send: boolean; workspace: WorkspaceDto } | null>(null);
  // An Epic can already have supplied a reviewed instruction or explicitly requested a replacement attempt.
  if (configured === null && (!send && draft === undefined && replaces === undefined || issue.workspace === null)) {
    return <StartItemDialog itemRef={`jira:${issue.cloudId}:${issue.id}`} title={issue.title} allowEdit browserNotes={browserNotes} onCancel={onClose}
      onStart={(choice, start, workspace) => setConfigured({ choice, send: start, workspace })} />;
  }
  const workspace = configured?.workspace ?? issue.workspace;
  if (workspace === null) return null;
  return <JiraLaunchContent issue={issue} workspace={workspace} launch={configured?.choice} draft={draft} replaces={replaces} send={configured?.send ?? send}
    onClose={onClose} onChanged={detail => { setIssue(detail.issue); onChanged(detail); }} />;
}

function JiraLaunchContent({ issue, workspace, launch, draft, replaces, send, onClose, onChanged }: {
  issue: JiraIssue; workspace: NonNullable<JiraIssue['workspace']>; launch?: ItemStartChoice; draft?: string; replaces?: string; send?: boolean;
  onClose: () => void; onChanged: (detail: JiraIssueDetail) => void;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const covered = useContext(LayerCovered);
  const dialog = useModalDialog(undefined, !covered);
  /** Answers whether it could be read; the dialog says why not. */
  const refresh = async (follow: boolean): Promise<boolean> => {
    setRefreshing(true); setError(null);
    try {
      const detail = await window.bridge.getJiraIssue(jiraIssueLocation(issue), true);
      setError(detail.error); onChanged(detail);
      if (follow && detail.issue.task !== null && detail.issue.task.ended !== true && detail.issue.task.id !== replaces) window.location.hash = workspaceAgentTaskRoute(detail.issue.task.workspaceId, detail.issue.task.id);
      return detail.error === null;
    }
    catch (cause) { setError(errorMessage(cause)); return false; }
    finally { setRefreshing(false); }
  };
  // A start can move the ticket before it is stopped or fails, and only the ticket as it is now can be sent again.
  const ended = useRef(refresh);
  ended.current = refresh;
  // Not to the task it may still show: that one is on its way out, and the words are here.
  const onEnded = useCallback(() => { void ended.current(false); }, []);
  return <dialog ref={dialog} aria-label={`Develop ${issue.key}`} data-soft="dialog" className="jira-launch" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header><h2>Develop {issue.key}</h2><span className="jira-spacer" /><RefreshButton className="sh-iconbtn" aria-label="Refresh development source" title="Refresh ticket context" disabled={busy} onRefresh={() => refresh(true)} /><Button variant="ghost" size="icon-sm" type="button" className="sh-iconbtn" aria-label="Close development" disabled={busy} onClick={onClose}><X size={16} /></Button></header>
    <p>{issue.title}</p><JiraWorkspaceBadge workspace={workspace} />
    {launch === undefined && <p className="jira-muted">Starting moves a To Do ticket to In Progress. When this task publishes a PR, Shifting posts the link and a short status update on Jira.</p>}
    {error !== null && <p className="dialog-error" role="alert">{error}</p>}
    <JiraLaunchComposer key={workspace.id} issue={issue} workspaceId={workspace.id} launch={launch} draft={draft} replaces={replaces} send={send} refreshing={refreshing} onBusy={setBusy} onEnded={onEnded} />
  </dialog>;
}
function JiraLaunchComposer({ issue, workspaceId, launch, draft, replaces, send, onBusy, onEnded, refreshing }: {
  issue: JiraIssue; workspaceId: string; launch?: ItemStartChoice; draft?: string; replaces?: string; send?: boolean; onBusy: (busy: boolean) => void;
  /** A start ended without a task, so its message is in the box again or can be sent once more. */
  onEnded: () => void; refreshing: boolean;
}) {
  const created = useRef(false);
  const onOpenTask = useCallback((id: string) => { window.location.hash = workspaceAgentTaskRoute(workspaceId, id); }, [workspaceId]);
  const creation = useAgentTaskCreation({ workspaceId, bridge, sourceJira: issue, initialLaunch: launch, given: draft, replaces, autoStart: send, onOpenTask, onOpenCreatedTask: task => {
    created.current = true;
    recordAttentionAction(`jira:${issue.cloudId}:${issue.id}`, 'prompt');
    window.location.hash = workspaceAgentTaskRoute(task.workspaceId, task.id);
  } });
  const { composer, start } = creation;
  const openSettings = () => { window.location.hash = settingsRoute('ws-agents', workspaceId); };
  const starting = start !== null && start.trouble?.over !== true;
  const busy = composer.busy || starting;
  useEffect(() => { onBusy(busy); }, [busy, onBusy]);
  const wasStarting = useRef(false);
  useEffect(() => {
    if (wasStarting.current && !starting && !created.current) onEnded();
    wasStarting.current = starting;
  }, [starting, onEnded]);
  if (start !== null) return <StartingAgentTask {...composer} start={refreshing ? { ...start, onRetry: undefined } : start} onOpenSettings={openSettings} />;
  return <>{creation.error && <p className="dialog-error" role="alert">{creation.error}</p>}
    <TaskComposer {...composer} blocker={refreshing ? 'Refreshing ticket context…' : composer.blocker} onOpenSettings={openSettings} /></>;
}

/** Reading a ticket on its page counts as handling it once the page closes. */
export function useTicketActivity(issue: JiraIssue | null, location: JiraLocation, covered: boolean): () => void {
  useAttentionVisit(issue === null ? null : jiraAttentionItem(issue));
  useRecentTouch(issue && issue.id === location.issueId && !covered ? { type: 'JIRA', location } : null);
  return () => { if (issue !== null) void completeAttentionVisit(`jira:${issue.cloudId}:${issue.id}`); };
}

export function useEpic(issue: JiraIssue | null, source: ReactNode, showWork: boolean, onWork: (show: boolean) => void) {
  const epic = issue?.isEpic === true && issue.workspace ? { item: jiraAttentionItem(issue), workspaceId: issue.workspace.id } : null;
  const work = useWorkItems(epic?.workspaceId ?? null);
  return {
    available: epic !== null,
    tabs: epic === null ? null : <EpicTabs source={source} progress={workProgress(work.value, epicIdentity(epic.item))} work={showWork} onWork={onWork} />,
    content: epic === null ? null : <EpicWork epic={epic.item} workspaceId={epic.workspaceId} repository={null} work={work} onShowSource={() => onWork(false)} />,
  };
}

const jiraHost: JiraHost = {
  get bridge() { return window.bridge; },
  // Jira's sign-in and token pages open here too, like every other link; from the setup they leave the app.
  openExternal: url => openWebPage(url),
  openInAppBrowser: url => window.bridge.openInAppBrowser(url),
  settingsUrl: settingsRoute('jira'),
  generalSettingsUrl: settingsRoute('general'),
  openTicket: location => zoomReference({ kind: 'jira', ...location }),
  createLocalChild: (location, id, title, description) => window.bridge.createLocalJiraChild(location, id, title, description),
  openWorkItem: (workspaceId, id) => { window.location.hash = workItemRoute(workspaceId, id); },
  useCovered: () => useContext(LayerCovered),
  useUnsent: (at, key, initial) => useReviewDraft(key, initial, unsentWords(`jira/${at.cloudId}`, at.issueId)),
  acted: (action, issue) => recordAttentionAction(`jira:${issue.cloudId}:${issue.id}`, action, 1, jiraAttentionItem(issue)),
  Sites: JiraSites,
  Markdown: MarkdownBody,
  Dialog,
  BetterWords: BetterWordsButton,
};

/** What the last change to a ticket did, with a way back. */
function TicketNote() {
  const { note, dismiss } = useJiraNote();
  // A move learns whether it can be undone once Jira has made it, and then gets the usual time for it.
  return note === null ? null : <Toast key={note.key} text={note.text} onUndo={note.undo === null ? undefined : () => { dismiss(); note.undo?.(); }} onDismiss={dismiss} durationMs={note.undo === null ? 8000 : undefined} />;
}

/** Says it, once for the whole app: a page that is left takes neither the words nor the way back along. */
export function TicketNotes() {
  return <JiraHostProvider host={jiraHost}><TicketNote /></JiraHostProvider>;
}

export function JiraIntegration({ children, browserNotes }: { children: ReactNode; browserNotes?: BrowserNotes }) {
  return <AskNotes value={browserNotes}><JiraHostProvider host={jiraHost}>{children}</JiraHostProvider></AskNotes>;
}
