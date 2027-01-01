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

import { Failure, Loading, RefreshMark } from '@shifting/ui/slate';
import McpServerPicker from './McpServerPicker';
import { plural } from '@shifting/ui/displayText';
import { Archive, ArchiveRestore, CircleCheck, CodeXml, FileDiff, GitPullRequest, Globe, Pin, PinOff, SquarePen } from 'lucide-react';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import '../css/agents.css';
import { inShort } from '../ErrorDetails';
import type { IdeUnsavedChanges } from '../ide/contracts';
import { useUsedName } from '../lastUsed';
import { useNoticeSource } from '../notices/useNoticeSource';
import type { CommitRange, DiffAgentComment } from '../pulls/PullChanges';
import { usePointTarget } from '../assistant/pointTargets';
import { say } from '../said';
import StarButton from '../starred/StarButton';
import { useTaskBrowser } from '../taskBrowser/TaskBrowserPanel';
import { pullOn, ShareProgress } from '../chat/ShareProgress';
import { PendingReviewComments, type PendingReviewCommentChange } from '../pulls/ReviewDrafts';
import type { LocalReviewThreads } from '../pulls/local-review/types';
import { isDeepSeekKeyLane, providerAvailable } from '../settings/model';
import type { AddedFile, AgentAttachmentDto, AgentPendingApprovalDto, AgentProviderStatus, DevelopmentAutomationDto, InlineReviewCommentDto, ModelOptionDto, PullRequestDto, RelatedPullRequestDto } from '../types';
import {
  AgentConversation,
  ConversationComposer,
  ConversationQueue,
  modelName,
  runsWith,
  useApprovalReads,
  useConversationHistory,
  type ApprovalDecider,
  type AttachmentPreview,
  type ConversationQueuedInput,
  type UseAgain
} from './AgentConversation';
import { AutomationControl, AutomationPill } from './AutomationControl';
import { PlanButton, type PlanState } from './PlanButton';
import { PlannedSteps, usePlannedSteps } from './PlannedSteps';
import { OfferedBackport, useBackportOffers } from '../pulls/EarlyBackport';
import { BackportChainCard, useBackportChains } from './BackportChains';
import { BackportStart } from './BackportStart';
import type { ReviewCardFocus, ReviewRequestTarget } from './instruction';
import { TaskPill } from './TaskPill';
import { TaskSourceAttachment } from './TaskSourceAttachment';
import { useTaskWorkItem } from './WorkItemPrompt';
import { useComposerLesson } from '../pulls/guide/useComposerLesson';
import { lessonContext, lessonSource } from './lessonContext';
import { LinkedWorkCard, LinkedWorkRequest, SplitChips, SplitWaitPills, useLinkedWorkspaceWork } from './LinkedWorkspaceWork';
import { taskInputs } from './lineage';
import RunNumbers, { runUsage } from './RunNumbers';
import { sameRelated, useRelatedPullRequests } from './RelatedPullRequests';
import { LostMark, TaskBar } from './TaskTopBar';
import { issuePage, pullPage, useOpenPages } from './useOpenPages';
import { PullRequestChip } from '../pulls/PullRequestChip';
import PullRequestHeader, { LineDelta, type PrivateThreadsChoice, type PullHeaderHost } from '../pulls/PullRequestHeader';
import { setPinned, usePinnedItems } from '../home/pinned';
import { useRenameDraft } from '../renameDraft';
import { openInPlace } from '../workListOpening';
import { ZoomAsPage } from '../Zoom';
import TaskPaneDivider, { useTaskPane } from './TaskPaneDivider';
import { NO_PULL_REQUEST_CHANGES, NO_PULL_REQUEST_DETAIL, samePullRequest, taskPullRequest, type TaskPullRequestChanges, type TaskPullRequestDetail } from './TaskPullRequestPanel';
import { ProviderRecoveryCard, RecoveryCard, TerminalSummary } from './TaskRecovery';
import TaskSidePanel, { type PanelTab, type UtilityTab } from './TaskSidePanel';
import { ciActivity, ciMessage, ciMessageUnavailable, ciWaitsWithoutYou } from './ciAutofix';
import { pasteImage } from './clipboard';
import { cacheJiraLinks, zoomReference } from '../githubReference';
import { automationSteps, developmentQuestion, mergeLabel } from './developmentAutomation';
import type { SelectedPassage } from './discussions/DiscussableAnswer';
import { discussionTurnSummaries } from './discussions/DiscussionsPanel';
import { DiscussionLesson } from './discussions/DiscussionLesson';
import type { TaskDiscussions } from './discussions/useTaskDiscussions';
import { renderMarkdown } from './markdown';
import { notHeld } from './pageBlocks';
import { draftOf, prepareAgentInput } from './preparedInput';
import {
  acceptsImages,
  canComplete,
  canQueue,
  canSend,
  canSteer,
  historyAfter,
  historyBefore,
  retryableInput,
  runtimeStatus,
  type AgentRuntimeStatus,
  type AgentTaskState,
  type TaskDraft,
} from './model';
import type { FixableComment } from './taskFix';
import { taskArchived } from './taskStatus';
import type { GaveUp } from './useBackgroundRead';
import { activeAgents, currentPlan, projectAgents, projectTranscript, settleFinalTurn, withApprovalAuthority, type PlanStep, type TranscriptTurn } from './transcript';
import { contextLine, taskLog } from '../home/taskActivity';

const STATUS_LABELS: Record<AgentRuntimeStatus, string> = {
  loading: 'Connecting',
  idle: 'Idle',
  running: 'Running',
  closing: 'Closing',
  recovery: 'Shutdown blocked',
  completed: 'Completed',
  failed: 'Failed',
};

/** Why Complete is unavailable, told on the button rather than left to be guessed. */
function completeTitle(status: AgentRuntimeStatus, state: AgentTaskState): string {
  if (state.task?.developmentContinuationUnfinished) return 'Available when automation finishes';
  switch (status) {
    case 'idle':
      return canComplete(state)
        ? 'Mark it complete'
        : 'Run or remove every waiting queued message first';
    case 'recovery':
      return 'Available after agent shutdown is verified';
    case 'closing':
      return 'Closing…';
    default:
      return 'Available when the task is idle';
  }
}

/** The task's part of the header's menu. A choice without a handler is left out, as in a static render. */
export function taskMenu(state: AgentTaskState, { pinned, onPin, onRename, onOpenCode, onOpenBrowser, onFindPull, finding = false, onComplete, onArchive }: {
  /** Given while the task has no pull request. */
  onFindPull?: () => void;
  /** It is being looked for. */
  finding?: boolean;
  pinned: boolean;
  onPin?: () => void;
  onRename?: () => void;
  /** Given while no pill opens the task's side: nothing has changed and there is no pull request. */
  onOpenCode?: () => void;
  onOpenBrowser?: () => void;
  onComplete: () => void;
  onArchive?: (archived: boolean) => void;
}): NonNullable<PullHeaderHost['taskChoices']> {
  const { task } = state;
  if (task === null) return [];
  const archived = taskArchived(task);
  return [
    ...onRename === undefined ? [] : [{ id: 'rename', label: 'Rename', icon: <SquarePen aria-hidden="true" />, hint: '', run: onRename }],
    ...onPin === undefined ? [] : [{ id: 'pin-task', label: pinned ? 'Unpin the task' : 'Pin the task', icon: pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />, hint: '', run: onPin }],
    ...onOpenCode === undefined ? [] : [{ id: 'open-code', label: 'Open the code', icon: <CodeXml aria-hidden="true" />, hint: '', run: onOpenCode }],
    ...onOpenBrowser === undefined ? [] : [{ id: 'open-browser', label: 'Open browser', icon: <Globe aria-hidden="true" />, hint: '', run: onOpenBrowser }],
    ...onFindPull === undefined ? [] : [{ id: 'find-pull', label: 'Look for its pull request', icon: <GitPullRequest aria-hidden="true" />, hint: finding ? 'Looking…' : '', disabled: finding, run: onFindPull }],
    ...task.state !== 'OPEN' ? [] : [{ id: 'complete', label: 'Mark complete', icon: <CircleCheck aria-hidden="true" />, hint: '', title: completeTitle(runtimeStatus(state), state),
      disabled: state.sending || !canComplete(state), run: onComplete }],
    ...onArchive === undefined ? [] : [{ id: 'archive', label: archived ? 'Restore' : 'Archive', icon: archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />, hint: '',
      disabled: state.sending, run: () => onArchive(!archived) }],
  ];
}

function TaskQueue({ composer, editEnabled, ...props }: React.ComponentProps<typeof ConversationQueue> & { composer: TaskDraft }) {
  const isEmpty = () => composer.read() === '';
  const empty = useSyncExternalStore(composer.subscribe, isEmpty, isEmpty);
  return <ConversationQueue {...props} editEnabled={editEnabled && empty} />;
}

function DraftControls({ composer, children }: { composer: TaskDraft; children: (text: string) => React.ReactNode }) {
  const text = useSyncExternalStore(composer.subscribe, composer.read, composer.read);
  return children(text);
}

/** The task view renders supplied task state; AgentTaskScreen owns its stream, actions, and clock. */
export function AgentTaskBody({
  state, failure = null, models, onSend: send, onCancel, onComplete, onDecide, composer, onCompose, onSelectModel, onSelectMcpServers,
  discussions, onSelectPassage, onOpenDiscussion, onJumpToPassage, onHoverDiscussion, discussionFocus,
  onStopServer, onMarkFailed, onRename, onArchive, composerRef,
  provider = '',
  providerStatus = null,
  keyRemoved = false,
  providerStatusFresh = false,
  providerChecking = false,
  onRefreshProvider = () => {},
  onSignInProvider,
  onRetryAuthentication = () => {},
  onOpenSettings,
  now = Date.now(),
  activityChoice = {},
  turnChoice = {},
  previews = {},
  panelOpen = false,
  openAgent = null,
  panelTab = 'pr',
  pullRequests = [],
  pullRequestError = null,
  pullRequestLoading = false,
  pullRequestChecked = false,
  hasChanges = false,
  ciUnread = false,
  ciSubmissionBlocked = false,
  ciStopping = false,
  onStopCi = () => {},
  onCancelAutoMerge = () => {},
  onRefreshPullRequests,
  pullRequestDetail = NO_PULL_REQUEST_DETAIL,
  pullRequestChanges = NO_PULL_REQUEST_CHANGES,
  pullRequestCommitRange = null,
  pullRequestPendingComments = [],
  onPullRequestCommitRangeChange = () => {},
  onPullRequestPendingCommentsChange = () => {},
  repository = null,
  logChoice = null,
  onToggleLog = () => {},
  onToggleActivity = () => {},
  onToggleTurn = () => {},
  onAttach,
  onPasteImages,
  onRemoveAttachment = () => {},
  onTogglePanel = () => {},
  onLeave = act => act(),
  onCodeUnsavedChange,
  onOpenAgent = () => {},
  onCloseAgent = () => {},
  onSelectPanelTab = () => {},
  utilityTabs = [],
  onCloseUtility = () => {},
  onSteer: steer = () => {},
  onQueue = () => {},
  onRemoveQueued = () => {},
  onEditQueued,
  onSteerQueued = () => {},
  onResumeQueue = () => {},
  onCleanup = async () => {},
  historyLoading = false,
  durableTurnsLoading = false,
  onLoadHistory = () => {},
  onFollowHistory = () => {},
  pendingApprovals = null,
  automation,
  headerAction,
  attentionStatus,
  submissionBlocked = false,
  onAskAgent, onAskAgentDisabled, onFixComment, localReview, reviewFocus, onOpenReview,
}: {
  state: AgentTaskState;
  /** The task's accepted automation, null while it loads; absent for a task without automation. */
  automation?: DevelopmentAutomationDto | null;
  headerAction?: React.ReactNode;
  /** What the page has given up on; what it still tries by itself it doesn't tell. */
  failure?: GaveUp | null;
  attentionStatus?: string;
  submissionBlocked?: boolean;
  onAskAgent?: (comment: DiffAgentComment) => Promise<void>;
  onAskAgentDisabled?: string | null;
  onFixComment?: (comment: FixableComment) => Promise<'sent'>;
  localReview?: LocalReviewThreads;
  discussions?: TaskDiscussions;
  onSelectPassage?: (passage: SelectedPassage, question: string, files?: AddedFile[]) => Promise<unknown>;
  onOpenDiscussion?: (discussionId: string) => void;
  /** The discussion a transcript footer asked to see, which opens its card in the panel. */
  discussionFocus?: { id: string } | null;
  onJumpToPassage?: (target: { turnId: string; discussionId?: string }) => void;
  onHoverDiscussion?: (discussionId: string | null) => void;
  reviewFocus?: ReviewCardFocus | null;
  onOpenReview?: (target: ReviewRequestTarget) => void;
  models: ModelOptionDto[];
  historyLoading?: boolean;
  durableTurnsLoading?: boolean;
  onLoadHistory?: (direction: 'older' | 'newer' | 'latest') => void;
  onFollowHistory?: (following: boolean) => void;
  pendingApprovals?: AgentPendingApprovalDto[] | null;
  /** The lane's label, as the heading of its model list. */
  provider?: string;
  /** Fresh status for the immutable task lane, used only by typed authentication recovery. */
  providerStatus?: AgentProviderStatus | null;
  /** The task's key lane is absent from the current catalog after its key was removed. */
  keyRemoved?: boolean;
  /** A readiness probe completed after the typed failed turn currently on screen. */
  providerStatusFresh?: boolean;
  providerChecking?: boolean;
  onRefreshProvider?: () => void;
  /** Opens the provider's own sign-in terminal; absent when no bridge can open one. */
  onSignInProvider?: () => void;
  onRetryAuthentication?: () => void;
  onOpenSettings?: () => void;
  /** Asks about unsaved work first, when leaving for another page. */
  onLeave?: (act: () => void) => void;
  onSend: () => void;
  onCancel: () => void;
  onComplete: () => void;
  onDecide: ApprovalDecider;
  composer: TaskDraft;
  onCompose: (text: string) => void;
  onSelectMcpServers?: (ids: string[]) => Promise<void>;
  onSelectModel: (model: string, effort: string | null, serviceTier: string | null) => void;
  onStopServer: () => void;
  onMarkFailed: () => void;
  /** A person's name for the task; absent while the task is still loading or in a static render. */
  onRename?: (title: string) => void;
  /** Shelves the task or brings it back; absent while the task is still loading or in a static render. */
  onArchive?: (archived: boolean) => void;
  composerRef?: React.Ref<HTMLTextAreaElement>;
  /** The clock reading the elapsed times are drawn against; ticks once a second while a turn runs. */
  now?: number;
  /** Whether the user opened or folded an activity group, by block id; live updates never change it. */
  activityChoice?: Record<string, boolean>;
  turnChoice?: Record<string, boolean>;
  /** Object URLs for stored images, by attachment id; owned and revoked by the wrapper. */
  previews?: Record<string, AttachmentPreview>;
  panelOpen?: boolean;
  /** Which subagent the panel is showing, by thread id; null lists them all. */
  openAgent?: string | null;
  onToggleActivity?: (id: string, open: boolean) => void;
  onToggleTurn?: (id: string, open: boolean) => void;
  onAttach?: () => void;
  onPasteImages?: (pictures: File[], toCi: boolean) => void;
  onRemoveAttachment?: (attachmentId: string) => void;
  onTogglePanel?: () => void;
  onCodeUnsavedChange?: (changes: IdeUnsavedChanges) => void;
  onOpenAgent?: (threadId: string) => void;
  onCloseAgent?: () => void;
  /** Which side-panel tab is showing, and the pull requests found on the task's branch. */
  panelTab?: PanelTab;
  pullRequests?: PullRequestDto[];
  pullRequestError?: string | null;
  pullRequestLoading?: boolean;
  pullRequestChecked?: boolean;
  /** Whether the task's checkout holds changes, for the pill that opens them. */
  hasChanges?: boolean;
  /** What CI Autofix does could not be read, so nothing is sent to it. */
  ciUnread?: boolean;
  ciSubmissionBlocked?: boolean;
  /** CI Autofix watches the pull request beside the task; this stops its current run. */
  ciStopping?: boolean;
  onStopCi?: () => void;
  onCancelAutoMerge?: () => void;
  onRefreshPullRequests?: () => unknown;
  /** What the wrapper has read for the panel's pull request; this body reads nothing itself. */
  pullRequestDetail?: TaskPullRequestDetail;
  pullRequestChanges?: TaskPullRequestChanges;
  pullRequestCommitRange?: CommitRange;
  pullRequestPendingComments?: InlineReviewCommentDto[];
  onPullRequestCommitRangeChange?: (range: CommitRange) => void;
  onPullRequestPendingCommentsChange?: PendingReviewCommentChange;
  /** The repository a pull request from this task targets, named in the no-pull-request state. */
  repository?: string | null;
  onSelectPanelTab?: (tab: PanelTab) => void;
  /** The Subagents and Discussions tabs the conversation opened; none until it opens one. */
  utilityTabs?: UtilityTab[];
  onCloseUtility?: (tab: UtilityTab) => void;
  logChoice?: string | null;
  onToggleLog?: (choice: string) => void;
  /** Steer sends the draft into the running turn; Run next queues it behind that turn. */
  onSteer?: () => void;
  onQueue?: () => void;
  onRemoveQueued?: (queuedInputId: string) => unknown;
  onEditQueued?: (queuedInputId: string) => unknown;
  onSteerQueued?: (queuedInputId: string) => unknown;
  onResumeQueue?: () => unknown;
  /** Retries safe checkout removal for a terminal task whose first attempt failed. */
  onCleanup?: () => Promise<void>;
}): React.JSX.Element {
  const linkedWork = useLinkedWorkspaceWork(state.task?.workspaceId, state.task?.id);
  const workItem = useTaskWorkItem(state.task?.workspaceId, {
    taskId: state.task?.issueSource == null && state.task?.jiraSource == null ? state.task?.id : undefined,
  });
  const backports = useBackportChains(state.task?.workspaceId);
  const offers = useBackportOffers(state.task?.workspaceId, state.task?.id);
  const backport = backports.chains.find(view => view.chain.hops.some(hop => hop.taskId !== null && hop.taskId === state.task?.id));
  const sidePanel = useTaskPane();
  const browser = useTaskBrowser(state.task?.interactive ? state.task.id : undefined);
  const before = historyBefore(state);
  const after = historyAfter(state);
  const scroll = useConversationHistory(state.events, state.turn?.endedAt, {
    before, after, loading: historyLoading, onLoad: onLoadHistory, onFollow: onFollowHistory,
  });
  const { following, followSend, loadHistory } = scroll;
  useNoticeSource(state.task?.id ?? null);
  const approvalReads = useApprovalReads(useMemo(() => pendingApprovals?.map((approval) => approval.approvalId) ?? [], [pendingApprovals]));
  const atLatest = after === null && (following || (state.events.at(-1)?.sequence ?? 0) >= state.lastSequence);
  const hasHistoryPages = state.historyPages.length > 0;
  const terminalTask = state.task !== null && state.task.state !== 'OPEN';
  const project = useCallback((threadId: string | null): TranscriptTurn[] => {
    const projected = projectTranscript(state.events, threadId, state.turns, before === null, atLatest);
    return hasHistoryPages ? withApprovalAuthority(projected, approvalReads, after === null && !terminalTask) : projected;
  }, [state.events, state.turns, before, after, atLatest, hasHistoryPages, approvalReads, terminalTask]);
  const projectedTurns = useMemo(() => project(null), [project]);
  const turns = useMemo(() => projectedTurns.map((turn, index) => (
    terminalTask && index === projectedTurns.length - 1
      ? settleFinalTurn(turn, state.task?.terminalAt ?? null, state.task?.state === 'COMPLETED')
      : turn
  )), [projectedTurns, terminalTask, state.task?.terminalAt, state.task?.state]);
  // The group header names the answer a thread hangs under; a turn that has left the loaded window
  // has no ordinal and no synopsis, and the panel then draws no header rather than a useless one.
  const discussionTurns = useMemo(() => discussionTurnSummaries(turns), [turns]);
  const onSend = (): void => { followSend(); send(); };
  const onSteer = (): void => { followSend(); steer(); };
  const supportsNestedAgents = state.capabilities?.nestedAgentActivity === true;
  const activeAgentTurnId = !hasHistoryPages ? undefined : state.turn?.state === 'RUNNING' ? state.turn.id : null;
  const agents = useMemo(() => supportsNestedAgents ? projectAgents(state.events, activeAgentTurnId, after === null) : [],
    [supportsNestedAgents, state.events, activeAgentTurnId, after]);
  const agentTranscript = useMemo(() => !supportsNestedAgents || !panelOpen || openAgent === null ? [] : project(openAgent),
    [supportsNestedAgents, panelOpen, openAgent, project]);
  const agentLabels = useMemo(() => Object.fromEntries(agents.map((agent) => [agent.threadId, agent.label])), [agents]);
  const working = useMemo(() => activeAgents(agents), [agents]);
  // A child the summary names but the events no longer hold: its steps were cleaned up.
  const expiredChildren = (supportsNestedAgents ? state.task?.summary?.children ?? [] : [])
    .filter((child) => !agents.some((agent) => agent.threadId === child.threadId));
  const visiblePanelTab: PanelTab = supportsNestedAgents || panelTab !== 'agents' ? panelTab : 'pr';
  const taskPr = taskPullRequest(pullRequests, state.task?.pullRequest?.number);
  const resultBranch = state.task?.summary?.resultBranch ?? null;
  /** The chip and a transcript link both open the panel on the pull request, never another tab. */
  const showPullRequest = (view: PanelTab = 'pr'): void => {
    browser.hide();
    pages.showOwn();
    onSelectPanelTab(view);
    if (!panelOpen) onTogglePanel();
  };
  /**
   * A link to this task's own pull request reads in the panel instead of leaving for the provider.
   * The task route does not change, and every other link keeps its ordinary behaviour. It runs in the
   * capture phase because a pull request title link navigates from its own click handler, which runs first.
   */
  const selectPullRequestTab = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (taskPr === null || event.defaultPrevented || event.metaKey || event.ctrlKey) return;
    const link = (event.target as Element | null)?.closest?.('a');
    if (link === null || link === undefined || !samePullRequest(link.getAttribute('href'), taskPr)) return;
    event.preventDefault();
    showPullRequest();
  };
  const status = runtimeStatus(state);
  const { planned, changed: stepsChanged } = usePlannedSteps(state.task, status === 'running');
  const keyLane = isDeepSeekKeyLane(state.task?.laneId ?? '');
  const automationActive = state.task?.developmentContinuationUnfinished === true;
  const [mcpOpen, setMcpOpen] = useState(false);
  const mcpDisabled = state.sending || status !== 'idle' || automationActive;
  const mcpPicker = state.task?.interactive && onSelectMcpServers ? <McpServerPicker workspaceId={state.task.workspaceId} laneId={state.task.laneId}
    selected={state.task.defaults.mcpServerIds ?? []} onChange={onSelectMcpServers} disabled={mcpDisabled} open={mcpOpen} onOpenChange={setMcpOpen} /> : null;
  const currentCi = state.task?.developmentCi?.status === 'FINISHED' ? null : state.task?.developmentCi;
  // Shown only on the composer's automation chip: the stopped step turns red and its hover says why.
  const automationFailure = !automationActive && state.developmentProgress?.message.startsWith('Automation stopped.') ? state.developmentProgress.message : null;
  const terminal = status === 'completed' || status === 'failed';
  const waiting = pendingApprovals !== null ? pendingApprovals.length > 0
    : turns.some((turn) => turn.blocks.some((block) => block.kind === 'approval' && block.actionable && block.outcome === null));
  // Read only while something waits on the user, so a running turn's every event does not project the log again.
  const asking = useMemo(() => ({ who: 'Dev agent', log: waiting ? taskLog(state.events).map(contextLine) : [] }), [waiting, state.events]);
  const question = developmentQuestion(state);
  const generatedActivity = state.turn?.developmentOrigin?.kind === 'AUTO_COMMIT' ? 'Committing'
    : state.turn?.developmentOrigin?.kind === 'PRIVACY_REPAIR' ? 'Checking for private information'
    : state.turn?.developmentOrigin?.kind === 'CREATE_DRAFT_PR' ? 'Creating draft PR'
    : state.turn?.developmentOrigin?.kind === 'REFINE_SUMMARY' ? 'Refining summary…' : null;
  const ciWaiting = pendingApprovals?.some(approval => approval.taskId !== state.task?.id) ?? false;
  const ciQuiet = currentCi != null && ciWaitsWithoutYou(currentCi);
  const pillTone = ciWaiting || (currentCi?.status === 'PAUSED' && !ciQuiet) ? 'amber' : 'blue';
  const ciPausedWhy = currentCi?.status === 'PAUSED' && !ciQuiet ? currentCi.summary ?? undefined : undefined;
  const autoMerge = state.task?.autoMerge;
  const automationPill = status === 'idle' && automationActive
    ? <AutomationPill tone={pillTone} label={currentCi != null ? ciWaiting ? 'Needs approval' : ciActivity(currentCi) : 'Automation active'} title={ciPausedWhy}
      stopLabel="Stop automation" stopTitle="Stop automation · your draft is kept" stopDisabled={state.sending || ciSubmissionBlocked} onStop={onStopServer} />
    // A quiet pause has a collapsible report below.
    : !terminal && !automationActive && currentCi != null && !ciQuiet && status !== 'recovery'
      ? <AutomationPill tone={pillTone} label={ciWaiting ? 'Needs approval' : ciActivity(currentCi)} title={ciPausedWhy}
        stopLabel="Stop CI Autofix" stopTitle={ciStopping ? 'Stopping…' : 'Stop CI Autofix'} stopDisabled={ciStopping} onStop={onStopCi} />
      : !terminal && (autoMerge?.state === 'READY' || autoMerge?.state === 'MERGING')
        ? <AutomationPill tone="blue" label={mergeLabel(autoMerge, now)} stopLabel="Stop auto-merge"
          stopTitle="Stop auto-merge · the pull request stays open" stopDisabled={autoMerge.state === 'MERGING'} onStop={onCancelAutoMerge} />
        : null;
  const automationControl = automation === undefined ? undefined
    : automation === null ? <Loading className="p-0 text-xs">Loading automation settings…</Loading>
    : <AutomationControl value={automation} status={automationSteps({
      level: automation.level,
      generated: status === 'running' ? state.turn?.developmentOrigin?.kind ?? null : null,
      delivered: !automationActive && automationFailure === null && state.turn?.state === 'COMPLETED' && state.turn.developmentResult?.readyForDelivery === true,
      failure: automationFailure,
      pullRequest: taskPr,
      ci: state.task?.developmentCi ?? null,
      reviewFix: state.task?.reviewFix ?? null,
      reviewRound: state.task?.reviewRound ?? null,
      autoMerge: autoMerge ?? null,
      now,
    })} />;
  // A task that never loaded and will not be read again says so rather than spinning as Connecting.
  const unopened = state.task === null && state.connection === 'failed';
  const statusLabel = unopened ? 'Couldn’t open' : question !== null ? 'Waiting for your response'
    : status === 'running' && waiting ? 'Needs approval'
    : status === 'running' && generatedActivity !== null ? generatedActivity
    : STATUS_LABELS[status];
  const statusText = state.turn === null
    ? statusLabel
    : `${statusLabel} · turn ${state.turn.state.toLowerCase()}`;
  const planOf = (id: string | null): PlanStep[] | null => (id === null ? null : state.turn?.id === id ? state.turn.plan : state.turns[id]?.plan)
    ?? (after === null ? currentPlan(id === null ? turns : turns.filter(turn => turn.turnId === id))?.steps ?? null : null);
  const latestTurnId = state.task?.mutationClaim?.kind === 'TURN' ? state.task.mutationClaim.ownerId
    : state.latestTurnId ?? state.turn?.id ?? (after === null ? turns.at(-1)?.turnId ?? null : null);
  // A turn automation starts, such as the one that commits, has no plan of its own and keeps the one it follows up.
  const followsUp = state.turn?.id === latestTurnId ? state.turn?.developmentOrigin?.parentUserTurnId ?? null : null;
  const planTurnId = planOf(latestTurnId) === null && followsUp !== null ? followsUp : latestTurnId;
  const plan = !terminal && state.capabilities?.structuredPlans === true ? planOf(planTurnId) ?? [] : [];
  const planState: PlanState = planTurnId !== latestTurnId ? 'still'
    : question !== null || (status === 'running' && waiting) ? 'waiting'
    : status === 'running' ? 'running'
    : status === 'recovery' || state.turn?.state === 'FAILED' ? 'failed' : 'still';
  const nextImagesAccepted = !keyLane && acceptsImages(models, state.task?.defaults.model, state.capabilities);
  const activeImagesAccepted = !keyLane && acceptsImages(models, state.turn?.settings?.model, state.capabilities);
  const imagesAccepted = nextImagesAccepted || (status === 'running' && state.capabilities?.steering === true && activeImagesAccepted);
  const attachTitle = imagesAccepted ? 'Add files or photos (⌘U), or paste a picture with ⌘V'
    : `Add files (⌘U); ${status === 'running' ? 'neither the current nor the next model' : `${modelName(models, state.task?.defaults.model ?? null)} doesn’t`} read${status === 'running' ? 's' : ''} pictures`;
  const joining = state.pendingMessage?.delivery === 'QUEUE' ? state.pendingMessage : null;
  // What waits behind the turn, and last the message on its way there.
  const queue: ConversationQueuedInput[] = [...state.queue.map(input => ({
    ...input,
    preview: localReview?.threads.flatMap(thread => thread.messages).find(message => message.queuedInputId === input.id)?.body ?? input.preview,
    attachmentCount: input.settings.attachments.length,
    steerBlockedReason: input.settings.attachments.length > 0 && !activeImagesAccepted ? 'The running turn’s model does not accept images' : undefined,
    modelLabel: state.task !== null && runsWith(models, input.settings) === runsWith(models, state.task.defaults) ? undefined : runsWith(models, input.settings),
  })), ...joining === null ? [] : [{ id: 'pending-message', state: 'SENDING', preview: joining.text, attachmentCount: joining.attachments.length }]];
  const hasDraftImages = state.attachments.length > 0;
  const steerImageBlocked = hasDraftImages && !activeImagesAccepted;
  const queueImageBlocked = hasDraftImages && !nextImagesAccepted;
  const authenticationFailure = state.turn?.failureKind === 'AUTHENTICATION_REQUIRED';
  const providerBlocked = keyRemoved || (providerStatus !== null && !providerAvailable(providerStatus.readiness));
  const providerRecoveryRequired = status === 'idle' && !automationActive && (authenticationFailure || providerBlocked);
  // Without the message box there is no place for words to come back to.
  const useAgain: UseAgain | undefined = terminal || status === 'recovery' || providerRecoveryRequired ? undefined
    // The log keeps of a picture what the box shows of one.
    : (text, attachments) => {
      if (state.task === null) return;
      const draft = draftOf(state.task.id), held = draft.files().map(({ id }) => id);
      prepareAgentInput(state.task.id, notHeld(draft.read(), text), (attachments as AgentAttachmentDto[]).filter(({ id }) => !held.includes(id)));
    };
  const helping = working.length === 0 ? null : `${plural(working.length, 'subagent')} still working`;
  const providerStartBlocked = providerBlocked || (authenticationFailure && !providerStatusFresh);
  const authenticationRetry = authenticationFailure ? retryableInput(state) : null;
  const usage = useMemo(() => runUsage(state.events, state.turn?.id ?? null), [state.events, state.turn?.id]);
  const runModel = state.turn?.settings?.model;
  const asPage = useContext(ZoomAsPage);
  const task = state.task;
  const learn = useComposerLesson({
    // Only interactive tasks have a working copy available to Learn.
    subject: !task?.workspaceId ? null : task.interactive === false
      ? { workspaceId: task.workspaceId, topicId: '' } : { workspaceId: task.workspaceId, taskId: task.id },
    title: task?.title ?? null,
    backLabel: 'Back to task',
    context: () => [question, task?.title, lessonSource(task?.issueSource ?? task?.jiraSource, workItem).slice(0, 3000), lessonContext(turns)].filter(Boolean).join('\n\n'),
  });
  // The conversation folds away beside the pull request; without the panel it is all there is.
  const [talkOpen, setTalkOpen] = useState(true);
  const browserSelected = browser.shown !== null;
  const talkShown = talkOpen || !panelOpen || browserSelected;
  const revealBrowser = useRef(onTogglePanel);
  revealBrowser.current = () => { if (!panelOpen) onTogglePanel(); };
  useEffect(() => { if (browserSelected) revealBrowser.current(); }, [browserSelected]);
  const related = useRelatedPullRequests(task?.interactive === true ? task.workspaceId : undefined, task?.interactive === true ? task.id : undefined);
  const source = task === null ? null : taskInputs(task).find(input => input.target?.kind === 'issue') ?? null;
  const pages = useOpenPages(task?.id, visiblePanelTab, source?.target?.kind === 'issue' ? issuePage(source.target, source.title) : null,
    () => { if (!panelOpen) onTogglePanel(); });
  // Each opens its view beside the conversation, and closes the panel while that view is the one in front.
  const panelPill = (view: PanelTab, pressed: boolean) => ({ pressed, onClick: () => { if (pressed) onTogglePanel(); else showPullRequest(view); } });
  const ownView = panelOpen && pages.shown === null && !browser.shown ? visiblePanelTab : null;
  const size = pullRequestDetail.detail;
  const edited = useMemo(() => state.events.some(event => event.type === 'file_change'), [state.events]);
  const showsChanges = hasChanges || edited || taskPr !== null;
  // On the left what the task is about and what it made; on the right what it is doing now.
  const context = <div className="agt-auto-row"><div className="agt-auto-row__line">
    <div className="agt-auto-row__work">
      {task !== null && <TaskSourceAttachment workspaceId={task.workspaceId} repository={repository} issue={task.issueSource} jira={task.jiraSource} workItem={workItem} />}
      {status !== 'loading' && taskPr !== null && <PullRequestChip pullRequest={taskPr} detail={size} {...panelPill('pr', ownView === 'pr')} />}
      {status !== 'loading' && showsChanges && <TaskPill className="agt-changes-chip" title="Changes" aria-label="Changes"
        {...panelPill(taskPr === null ? 'changes' : 'files', ownView === 'changes' || ownView === 'files')}>
        <FileDiff className="agt-pill__icon" aria-hidden="true" />{size === null ? 'Changes' : <LineDelta additions={size.additions} deletions={size.deletions} />}
      </TaskPill>}
    </div>
    <div className="agt-auto-row__now">
      {plan.length > 0 && <PlanButton key={planTurnId} steps={plan} state={planState} repository={repository} />}
      {!terminal && <SplitWaitPills taskId={task?.id} links={linkedWork.links} />}
      {automationPill}
      {status === 'running' && <RunNumbers waits={waiting} startedAt={state.turn?.startedAt ?? state.turn?.createdAt ?? null} usage={usage} model={runModel == null ? null : modelName(models, runModel)} />}
    </div>
  </div></div>;
  const [privateThreadsChoice, setPrivateThreadsChoice] = useState<PrivateThreadsChoice | null>(null);
  // Another pull request opens in a tab of its own; a linked task without one opens over this task.
  const pickRelated = (item: RelatedPullRequestDto): void => {
    if (item.pullRequest === null) {
      if (item.task !== null) zoomReference({ kind: 'task', workspaceId: item.task.workspaceId, taskId: item.task.taskId });
      return;
    }
    if (taskPr !== null && sameRelated(item, taskPr)) { showPullRequest(); return; }
    if (!talkShown) { zoomReference({ kind: 'pull', repo: item.repo, number: item.pullRequest.number }); return; }
    browser.hide();
    pages.show(pullPage(item.repo, item.pullRequest.number, item.pullRequest.title ?? undefined));
    if (!panelOpen) onTogglePanel();
  };
  const rename = useRenameDraft(task?.title ?? 'Agent task', task === null ? undefined : onRename);
  const pin = task === null ? null : { key: `task:${task.id}`, title: task.title, reference: 'Task', target: { kind: 'task' as const, workspaceId: task.workspaceId, taskId: task.id } };
  const pinned = usePinnedItems().some(item => item.key === pin?.key);
  useUsedName(pin?.key ?? null, { type: 'TASK', title: pin?.title ?? '', repo: repository, reasonLabel: 'Task' });
  /** Nothing of the task could be read, so its page has nothing else to show. */
  const unread = state.connection === 'failed' && state.historyPages.length === 0;
  const needsYou = question !== null || waiting || browser.tab?.page?.mode === 'asking';
  const taskStatus = needsYou ? 'needs-you' as const : status === 'running' ? 'running' as const : null;
  // Asked for in the menu, it is looked for with nothing else in sight, so the menu's button shows that and one line says what came of it.
  const [look, setLook] = useState<{ taskId: string; read: boolean } | null>(null);
  const looking = look !== null && look.taskId === task?.id;
  const findPull = async (taskId: string): Promise<void> => { setLook({ taskId, read: false }); await onRefreshPullRequests?.(); setLook(now => now?.taskId === taskId ? { taskId, read: true } : now); };
  useEffect(() => {
    if (look?.read !== true || pullRequestLoading) return;
    setLook(null);
    // One that is found stands under the conversation from now on, and another task may be open by then.
    if (look.taskId !== task?.id || taskPr !== null) return;
    say(pullRequestError === null ? 'No pull request on its branch yet' : `Couldn’t look for its pull request. ${inShort(pullRequestError)}`);
  }, [look, task?.id, pullRequestLoading, taskPr, pullRequestError]);
  const taskChoices = taskMenu(state, { pinned, onPin: pin === null ? undefined : () => setPinned(pin, !pinned), onRename: onRename === undefined ? undefined : rename.start,
    onOpenBrowser: !panelOpen && browser.enabled ? browser.show : undefined,
    onOpenCode: showsChanges || panelOpen ? undefined : () => showPullRequest('code'), onFindPull: task !== null && taskPr === null && onRefreshPullRequests !== undefined ? () => { void findPull(task.id); } : undefined, finding: looking, onComplete, onArchive });
  // Closing the conversation leaves the pull request, whose details lead back to it.
  const closeTalk = (): void => { showPullRequest(); setTalkOpen(false); };
  const named = useRef<HTMLHeadingElement>(null);
  usePointTarget(named, task === null ? null : { kind: 'task', ref: `task:${task.id}`, label: task.title });
  const bar = <TaskBar status={taskStatus} menu={taskChoices} sign={<RefreshMark className="work-head__sign" reading={looking} failed={looking ? null : pullRequestError} />} onClose={taskPr === null || status === 'loading' ? undefined : closeTalk} actions={panelOpen ? undefined : headerAction}
    star={<>{task !== null && <ShareProgress pull={pullOn(taskPr)} source={{ kind: 'task', taskId: task.id, workspaceId: task.workspaceId, lane: task.laneId }} kind="task" />}{task !== null && taskPr === null && <StarButton card={{ target: { kind: 'task', workspaceId: task.workspaceId, taskId: task.id }, title: task.title, meta: repository === null ? 'Task' : `Task · ${repository}` }} />}</>}
    title={rename.editing ? <input className="work-head__rename" {...rename.inputProps} />
      : <h1 ref={named} className={`task-bar__title${task?.titleSource === 'PROVISIONAL' ? ' is-provisional' : ''}`} title={task?.title}>{task?.title ?? 'Agent task'}</h1>}
    marks={<>
      <SplitChips taskId={task?.id} links={linkedWork.links} incoming={linkedWork.incoming} onShowSplits={() => showPullRequest()} />
      {attentionStatus && <span className="attention-visit-status" role="status">{attentionStatus}</span>}
      <LostMark lost={state.connection === 'reconnecting' || state.gap} />
    </>} />;
  return (
    <PendingReviewComments value={{ target: taskPr, comments: pullRequestPendingComments, onChange: onPullRequestPendingCommentsChange }}>
    <DiscussionLesson value={task ? learn : null}>
    <div className="agt-screen">
      {learn.reader}
      <div className="agt-body" onClickCapture={selectPullRequestTab}>
      <section className="agt-task-column" aria-label="Agent conversation" hidden={!talkShown}>
      {bar}
      {state.notice !== null && <div className="agt-notice" role="alert">{state.notice}</div>}

      <AgentConversation
        start={backport === undefined ? null : <BackportStart view={backport} index={backport.chain.hops.findIndex(hop => hop.taskId === state.task?.id)} />}
        turnRequest={(turnId, prompt) => linkedWork.incoming?.turnId === turnId ? <LinkedWorkRequest work={linkedWork.incoming} prompt={prompt} /> : null}
        turnFooter={turnId => <>{linkedWork.links.filter(work => work.sourceTaskId === state.task?.id && work.sourceTurnId === turnId)
          .map(work => <LinkedWorkCard key={`${work.createdAt}:${work.targetWorkspaceId}`} work={work} />)}
          {backports.chains.filter(view => view.chain.requestingTaskId === state.task?.id && view.chain.acceptances[0]?.turnId === turnId)
            .map(view => <BackportChainCard key={view.chain.id} view={view} />)}
          {offers.filter(offer => offer.turnId === turnId && state.task !== null).map(offer => <OfferedBackport key={offer.number} workspaceId={state.task?.workspaceId ?? ''} number={offer.number} first={offer.destination} />)}
          {state.task !== null && <PlannedSteps task={state.task} planned={planned} turnId={turnId} onChanged={stepsChanged} />}</>}
        turns={turns} repository={repository} durableTurns={state.turns} durableTurnsLoading={durableTurnsLoading} models={models} now={now} scroll={scroll} workspaceId={state.task?.workspaceId} asking={asking} helping={helping} onUseAgain={useAgain}
        localReview={localReview} onOpenReview={onOpenReview && (target => { browser.hide(); onOpenReview(target); })} issueSource={state.task?.issueSource} jiraSource={state.task?.jiraSource} workItem={workItem}
        planTurnId={plan.length > 0 ? planTurnId : null} discussions={discussions?.discussions} discussionBusy={discussions?.busy}
        onSelectPassage={onSelectPassage && ((...args) => { browser.hide(); return onSelectPassage(...args); })}
        onOpenDiscussion={onOpenDiscussion && (id => { browser.hide(); onOpenDiscussion(id); })}
        generatedBranch={state.task?.generatedBranch}
        connection={state.connection} running={status === 'running' || state.starting} activeTurn={state.turn} activeTurnId={state.turn?.id ?? state.latestTurnId}
        waiting={waiting} gap={state.gap} pendingMessage={state.pendingMessage} activityChoice={activityChoice} turnChoice={turnChoice}
        previews={previews} agentLabels={agentLabels} pendingApprovals={pendingApprovals ?? []}
        onToggleTurn={onToggleTurn} onToggleActivity={onToggleActivity} onDecide={onDecide} onOpenAgent={thread => { browser.hide(); onOpenAgent(thread); }}
        transcriptFooter={helping !== null && status !== 'running' && <div className="agt-barrier is-calm">{helping}</div>}
        empty={unread && failure !== null ? <Failure {...failure} /> : undefined}>
      {/* Bounded: the status and turn state change a handful of times, streamed text never lands here. */}
      <div className="agt-status" role="status" aria-live="polite">{statusText}</div>

      {failure !== null && !unread && <Failure line {...failure} />}
      {terminal && state.task !== null && <TerminalSummary task={state.task} repository={repository} onCleanup={onCleanup} />}

      {currentCi?.status === 'PAUSED' && currentCi.canMessage && currentCi.summary !== null
        && <div className="agt-barrier is-calm" role="status">
          {renderMarkdown(currentCi.summary, repository)}
          <p className="agt-barrier__hint">Reply with @ci in the message box.</p>
        </div>}

      {ciQuiet && currentCi.summary !== null
        && <details key={currentCi.runId} className="agt-barrier is-calm">
          <summary>{automationActive ? 'CI report' : 'Watching CI'}</summary>
          <div className="agt-barrier__hint">{renderMarkdown(currentCi.summary, repository)}</div>
        </details>}

      {!terminal && automationActive && currentCi == null && status !== 'recovery' && state.developmentProgress?.message
        && <div className="agt-barrier" role="status">{state.developmentProgress.message}</div>}

      {!terminal && queue.length > 0 && (
        <TaskQueue composer={composer} queue={queue}
          running={status === 'running'}
          idle={status === 'idle'}
          resumeBlocked={providerStartBlocked || automationActive || question !== null}
          resumeBlockedReason={question !== null ? 'Answer the agent’s question before resuming earlier queued messages'
            : automationActive ? 'Available when automation finishes' : undefined}
          onRemove={onRemoveQueued}
          onEdit={onEditQueued}
          editEnabled={!state.sending && state.attachments.length === 0 && status !== 'closing'}
          steerEnabled={canSteer(state, state.queue[0]?.preview ?? '')}
          onSteer={onSteerQueued}
          onResume={onResumeQueue}
        />
      )}

      {status === 'recovery' && state.task !== null && (
        <RecoveryCard task={state.task} turn={state.turn} working={working} onStopServer={onStopServer} onMarkFailed={onMarkFailed} />
      )}

      <DraftControls composer={composer}>{text => {
        const ciText = ciMessage(text);
        const routedToCi = ciText !== null;
        const ciUnavailable = ciMessageUnavailable(state, ciText);
        return <>
          {providerRecoveryRequired && !routedToCi && (
            <ProviderRecoveryCard
              provider={provider}
              laneId={state.task?.laneId ?? ''}
              status={providerStatus}
              keyRemoved={keyRemoved}
              statusFresh={providerStatusFresh}
              failedTurn={authenticationFailure}
              checking={providerChecking}
              input={authenticationRetry}
              sending={state.sending}
              onRefresh={onRefreshProvider}
              onRetry={onRetryAuthentication}
              onOpenSettings={onOpenSettings}
              onSignIn={onSignInProvider}
            />
          )}
          {context}
          {!terminal && status !== 'recovery' && (!providerRecoveryRequired || routedToCi) && (
            <ConversationComposer
              learn={task ? learn : undefined}
              automation={automationControl}
              mcp={routedToCi ? null : mcpPicker}
              onOpenMcp={routedToCi || mcpPicker === null || mcpDisabled ? undefined : () => setMcpOpen(true)}
              mentions={state.task?.interactive === true} routedToCi={routedToCi}
              searchIn={state.task?.interactive === true && !routedToCi ? state.task.workspaceId ?? undefined : undefined}
              ciMessageHint={routedToCi ? ciUnavailable ?? (currentCi?.status === 'ACTIVE' ? 'Steer the running CI agent' : 'Send to CI Autofix') : undefined}
              placeholder={question !== null ? 'Waiting for your response…'
                : status === 'idle' && automationActive && !routedToCi ? 'Draft your next message…' : undefined}
              value={text} onChange={onCompose} onSend={onSend} onStop={automationActive ? onStopServer : onCancel} onSteer={onSteer} onQueue={onQueue}
              running={status === 'running'} sending={state.sending} starting={state.starting}
              stopLabel={automationActive ? 'Stop automation' : undefined}
              stopTitle={automationActive ? 'Stops automation and keeps this task open after its agents stop' : undefined}
              stopping={state.turn?.cancellationRequestedAt != null}
              disabled={status === 'closing' || state.connection === 'connecting'}
              sendEnabled={routedToCi ? ciUnavailable === null && !ciUnread && !ciSubmissionBlocked : canSend(state, text) && !submissionBlocked}
              steerEnabled={!routedToCi && canSteer(state, text) && !steerImageBlocked} queueEnabled={!routedToCi && canQueue(state, text) && !queueImageBlocked && !submissionBlocked}
              connection={state.connection} closing={status === 'closing'}
              composerRef={composerRef}
              onEditQueued={onEditQueued !== undefined && state.queue[0]?.turnId === null
                && ['QUEUED', 'PAUSED'].includes(state.queue[0].state) ? () => onEditQueued(state.queue[0].id) : undefined}
              onPaste={event => {
                cacheJiraLinks(event.clipboardData.getData('text/plain'));
                pasteImage(event, !state.sending, onPasteImages && (pictures => onPasteImages(pictures, routedToCi)));
              }}
              steerTitle={steerImageBlocked ? 'The running turn’s model does not accept images'
                : state.capabilities?.steering === true ? 'Sends into the running turn now' : 'This provider cannot take input into a running turn'}
              queueTitle={queueImageBlocked ? 'The next-turn model does not accept images' : 'Runs after this turn finishes'}
              attachments={state.attachments} previews={previews} onRemoveAttachment={onRemoveAttachment}
              onAttach={onAttach} attachEnabled={!routedToCi} attachTitle={routedToCi ? 'CI Autofix accepts text only' : onAttach === undefined ? undefined : attachTitle}
              models={models} provider={provider} model={state.task?.defaults.model ?? null}
              effort={state.task?.defaults.effort} serviceTier={state.task?.defaults.serviceTier} onSelectModel={onSelectModel} />
          )}
        </>;
      }}</DraftControls>
      </AgentConversation>
      </section>
      {panelOpen && state.task !== null && (
        <>
          {talkShown && <TaskPaneDivider pane={sidePanel} />}
          <TaskSidePanel
            browser={browser}
            turnId={status === 'running' && state.turn?.cancellationRequestedAt == null ? state.turn?.id ?? state.latestTurnId : null}
            discussions={discussions}
            discussionTurns={discussionTurns}
            discussionFocus={discussionFocus}
            onJumpToPassage={onJumpToPassage}
            onHoverDiscussion={onHoverDiscussion}
            agents={agents}
            openAgent={supportsNestedAgents ? openAgent : null}
            expiredChildren={expiredChildren}
            deleteAfter={state.task.deleteAfter}
            transcript={agentTranscript}
            historyUnloaded={before !== null || after !== null}
            onLoadEarlier={() => loadHistory('older')}
            historyLoading={historyLoading}
            now={now}
            tab={visiblePanelTab}
            task={state.task}
            pullRequest={taskPr}
            pullRequestError={pullRequestError}
            pullRequestLoading={pullRequestLoading}
            pullRequestChecked={pullRequestChecked}
            onRefreshPullRequests={onRefreshPullRequests}
            pullRequestDetail={pullRequestDetail}
            pullRequestChanges={pullRequestChanges}
            pullRequestCommitRange={pullRequestCommitRange}
            pullRequestPendingComments={pullRequestPendingComments}
            localReview={localReview}
            reviewFocus={reviewFocus}
            onAskAgent={state.task?.state === 'OPEN' ? onAskAgent : undefined}
            onAskAgentDisabled={onAskAgentDisabled}
            onFixComment={state.task?.state === 'OPEN' ? onFixComment : undefined}
            onPullRequestCommitRangeChange={onPullRequestCommitRangeChange}
            onPullRequestPendingCommentsChange={onPullRequestPendingCommentsChange}
            workspaceId={state.task.workspaceId}
            branch={resultBranch}
            repository={repository}
            activityChoice={activityChoice}
            onOpenAgent={onOpenAgent}
            onCloseAgent={onCloseAgent}
            onToggleActivity={onToggleActivity}
            onDecide={onDecide}
            onSelectTab={tab => { browser.hide(); onSelectPanelTab(tab); }}
            onCodeUnsavedChange={onCodeUnsavedChange}
            width={talkShown ? sidePanel.width : null}
            showAgents={supportsNestedAgents}
            utilityTabs={utilityTabs}
            onCloseUtility={onCloseUtility}
            related={related}
            pages={pages}
            onPickRelated={pickRelated}
            renderHeader={taskPr === null ? undefined : host => <PullRequestHeader key={`${taskPr.repo.toLowerCase()}#${taskPr.number}`} {...host} pr={taskPr} detail={pullRequestDetail.detail}
              workspaceId={task?.workspaceId} threads={privateThreadsChoice} taskChoices={host.beside ? undefined : taskChoices} refreshing={pullRequestDetail.loading}
              onRefresh={pullRequestDetail.refresh} onDetailUpdate={pullRequestDetail.update} />}
            taskStatus={taskStatus} ciStopping={ciStopping} onStopCi={onStopCi}
            onShowTask={() => setTalkOpen(true)}
            onFillWindow={closeTalk}
            onClose={onTogglePanel}
            actions={headerAction}
            onOpenReviewTask={target => onLeave(() => openInPlace(target, asPage))}
            onPrivateThreads={setPrivateThreadsChoice}
            logChoice={logChoice}
            onToggleLog={onToggleLog}
          />
        </>
      )}
      </div>
    </div>
    </DiscussionLesson>
    </PendingReviewComments>
  );
}
