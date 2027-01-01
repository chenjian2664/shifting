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

import { Button, Failure, Loading } from '@shifting/ui/slate';
import { CircleDot, Eye, FileDiff, FileText, GitPullRequest, Globe, Maximize2 } from 'lucide-react';
import React, { Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { TaskBrowserPanel, type useTaskBrowser } from '../taskBrowser/TaskBrowserPanel';
import { parseGitHubReference, resolveGitHubReference, zoomReference } from '../githubReference';
import { DetailsButton, useHeading, useScrolled } from '../WorkHeader';
import { KeptPage, LayerCovered, PageInTab, PageView, ZoomAsPage } from '../Zoom';
import type { IdeUnsavedChanges } from '../ide/contracts';
import { privateThreadSource } from '../pulls/PrivateThread';
import PullBrief from '../pulls/PullBrief';
import { RelatedPullRequestScope } from '../pulls/PullRequestWorkspace';
import { PendingReviewCards, pendingManualComments, pullReviewThreads, type CommitRange, type DiffAgentComment } from '../pulls/PullChanges';
import DetailSkeleton, { DetailsSkeleton } from '../pulls/DetailSkeleton';
import MergeButton, { MergePlace } from '../pulls/MergeBox';
import { reviewerOf } from '../pulls/reviewerOf';
import PullDetails, { PullColumns, TaskButtons, usePullDetails, type PullWork } from '../pulls/PullDetails';
import { LineDelta, type PrivateThreadsChoice, type PullHeaderHost } from '../pulls/PullRequestHeader';
import { usePullRequestTaskActions } from '../pulls/PullRequestTaskActions';
import { useViewer } from '../pulls/useViewer';
import { reviewStanding, reviewWaits, SubmitReviewButton } from '../pulls/PullsScreen';
import type { PendingReviewCommentChange } from '../pulls/ReviewDrafts';
import PullRequestViews, { ChangesTools, viewCounts, type HeaderTab } from '../pulls/PullRequestViews';
import { AddPage, PageTabs, type PageTab } from './TaskTopBar';
import { parsePullRequestRef, RelatedPrList, sameRelated, type useRelatedPullRequests } from './RelatedPullRequests';
import RelatedPrView from './RelatedPrView';
import { TaskEndLine } from './TaskEnd';
import { issuePage, pullPage, type OpenPage, type useOpenPages } from './useOpenPages';
import AgentReviewTab, { LocalComments, ReviewStartFrame, type ReviewNavigationTarget } from '../pulls/agent-review/AgentReviewTab';
import { TaskSummary, type TaskReviewOptions } from '../pulls/agent-review/TaskReviewSummary';
import type { AgentReviewDto } from '../pulls/agent-review/contracts';
import { mergeReviewFindings, reviewWithDraft } from '../pulls/agent-review/model';
import { relativeTime } from '@shifting/ui/relativeTime';
import { taskInputs } from './lineage';
import { useLanding } from '../pulls/useLanding';
import { useReviewDraft } from '../pulls/usePendingReviewComments';
import CodeTestsTab from '../pulls/code-tests/CodeTestsTab';
import WorktreeChanges from '../pulls/code-tests/WorktreeChanges';
import type { CodeHostRef } from '../pulls/code-tests/contracts';
import type { LocalReviewThreadDto, LocalReviewThreads } from '../pulls/local-review/types';
import { useLocalReviewThreads } from '../pulls/local-review/useLocalReviewThreads';
import { canSubmitReview } from '../pulls/model';
import type { AgentChildSummaryDto, AgentTaskDto, InlineReviewCommentDto, PullRequestDto, RelatedPullRequestDto } from '../types';
import { laneLabel } from '../settings/model';
import { workspaceReviewTaskRoute } from '../workspaces/model';
import type { PageTarget } from '../workListOpening';
import { useOutputWheel, type ApprovalDecider } from './AgentConversation';
import type { ReviewCardFocus } from './instruction';
import SubagentsPanel from './SubagentsPanel';
import { NoPullRequestView, TaskChangesView, TaskPullRequestView, type TaskPullRequestChanges, type TaskPullRequestDetail } from './TaskPullRequestPanel';
import { findConversationReview } from './agentConversations';
import { ciRow } from './ciAutofix';
import { DiscussionsPanel } from './discussions/DiscussionsPanel';
import type { TaskDiscussions } from './discussions/useTaskDiscussions';
import { useReviewCardFocus } from './reviewCardNavigation';
import type { FixableComment } from './taskFix';
import { agentDisplayName, type AgentNode, type TranscriptTurn } from './transcript';
import { useRestart } from './useBackgroundRead';

export type PanelTab = 'pr' | 'files' | 'changes' | 'review' | 'code' | 'agents' | 'discussions';
/** Panel tabs that exist only once the conversation opens them, and close on their own ×. */
export type UtilityTab = Extract<PanelTab, 'agents' | 'discussions'>;

/**
 * The pages' tabs and the pull request's header stay put while only the selected view scrolls.
 *
 * The diff brings its own toolbar and scroller, so it mounts flush and fills the frame instead
 * of sitting inside a second scroller with its own padding.
 */
function PanelFrame({ ref, label, head, details, aside, width, onScrollCapture, flush = false, kept = null, keptShown = false, children }: {
  ref: Ref<HTMLElement>;
  label: string;
  head: ReactNode;
  details: ReturnType<typeof usePullDetails>;
  /** The pull request's details, beside its own views. */
  aside?: ReactNode;
  width: number | null;
  onScrollCapture: ReturnType<typeof useScrolled>['onScrollCapture'];
  flush?: boolean;
  /**
   * The bodies kept mounted once visited, so their place, open files and drafts survive tab switches. They sit in the same
   * frame after the one header, so switching tabs never remounts the header or the frame the resize divider measures.
   */
  kept?: React.ReactNode;
  keptShown?: boolean;
  children?: React.ReactNode;
}): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null);
  useOutputWheel(scrollRef);
  return (
    <aside ref={ref} className={`agt-panel${width === null ? ' is-alone' : ''}`} aria-label={label} style={width === null ? undefined : { width }} onScrollCapture={onScrollCapture}>
      {head}
      <PullColumns details={details} aside={aside}>
        {kept !== null && <div className="agt-panel__flush" hidden={!keptShown}>{kept}</div>}
        {keptShown ? null : flush
          ? <div className="agt-panel__flush">{children}</div>
          : <div className="agt-panel__scroll" ref={scrollRef}>{children}</div>}
      </PullColumns>
    </aside>
  );
}

const EMPTY_VIEWS = [
  { view: 'overview', tab: 'pr', label: 'Overview', title: 'Look for its pull request, or link another', icon: <GitPullRequest aria-hidden="true" /> },
  { view: 'review', tab: 'review', label: 'Agent review', title: 'Have its changes reviewed, or a brief written', icon: <FileText aria-hidden="true" /> },
] as const;

/**
 * The side panel: the subagents this task delegated to, with one agent's own transcript when it
 * is opened, and the pull requests on the task's branch.
 *
 * Opening an agent filters the task's existing events by its thread; it is not another route and
 * not a second subscription. Once retention has removed the transcript the agent is still listed
 * from the task's kept summary, and opening it says its activity expired rather than inventing it.
 */
export default function TaskSidePanel({
  browser, turnId,
  discussions, onJumpToPassage, onHoverDiscussion, discussionTurns, discussionFocus,
  agents, openAgent, expiredChildren, deleteAfter, transcript, now, tab: requestedTab, task = null, pullRequest,
  pullRequestError, pullRequestLoading, pullRequestChecked, onRefreshPullRequests,
  pullRequestDetail, pullRequestChanges, pullRequestCommitRange, pullRequestPendingComments,
  onPullRequestCommitRangeChange, onPullRequestPendingCommentsChange, workspaceId, branch, repository,
  activityChoice, onOpenAgent, onCloseAgent, onToggleActivity, onDecide, onSelectTab,
  onAskAgent, onAskAgentDisabled, onFixComment, localReview, reviewFocus, onCodeUnsavedChange,
  width, showAgents, utilityTabs, onCloseUtility, related, pages, onPickRelated: pickRelated, renderHeader, taskStatus, ciStopping = false, onStopCi, onShowTask, onFillWindow, onClose, actions, onOpenReviewTask, onPrivateThreads, logChoice = null, onToggleLog = () => {}, historyUnloaded = false, onLoadEarlier = () => {}, historyLoading = false,
}: {
  agents: AgentNode[];
  browser: ReturnType<typeof useTaskBrowser>;
  turnId: string | null;
  historyUnloaded?: boolean;
  historyLoading?: boolean;
  onLoadEarlier?: () => void;
  openAgent: string | null;
  expiredChildren: AgentChildSummaryDto[];
  deleteAfter: string | null;
  transcript: TranscriptTurn[];
  now: number;
  tab: PanelTab;
  /** The task whose worktree Tears of time reads. */
  task?: AgentTaskDto | null;
  /** The pull request on this task's branch, or null while the branch has none. */
  pullRequest: PullRequestDto | null;
  pullRequestError: string | null;
  pullRequestLoading: boolean;
  /** Whether a lookup has already answered, so a later one refreshes under the panel it filled. */
  pullRequestChecked: boolean;
  onRefreshPullRequests?: () => unknown;
  pullRequestDetail: TaskPullRequestDetail;
  pullRequestChanges: TaskPullRequestChanges;
  pullRequestCommitRange: CommitRange;
  pullRequestPendingComments: InlineReviewCommentDto[];
  onPullRequestCommitRangeChange: (range: CommitRange) => void;
  onPullRequestPendingCommentsChange: PendingReviewCommentChange;
  workspaceId?: string;
  /** The task's result branch and the repository a draft would target, for the empty state. */
  branch: string | null;
  repository: string | null;
  activityChoice: Record<string, boolean>;
  onOpenAgent: (threadId: string) => void;
  onCloseAgent: () => void;
  onToggleActivity: (id: string, open: boolean) => void;
  onDecide: ApprovalDecider;
  onSelectTab: (tab: PanelTab) => void;
  onAskAgent?: (comment: DiffAgentComment) => Promise<void>;
  onAskAgentDisabled?: string | null;
  onFixComment?: (comment: FixableComment) => Promise<'sent'>;
  localReview?: LocalReviewThreads;
  discussions?: TaskDiscussions;
  onJumpToPassage?: (target: { turnId: string; discussionId?: string }) => void;
  onHoverDiscussion?: (discussionId: string | null) => void;
  /** The answers the loaded transcript holds, so a thread's card can name the one it hangs under. */
  discussionTurns?: { turnId: string; ordinal: number; synopsis: string }[];
  /** The discussion a transcript footer asked to see, which opens its card. */
  discussionFocus?: { id: string } | null;
  reviewFocus?: ReviewCardFocus | null;
  /** Unsaved Tears of time files and text drafts, so the screen can identify what would be dropped. */
  onCodeUnsavedChange?: (changes: IdeUnsavedChanges) => void;
  /** Null while the panel has the page to itself. */
  width: number | null;
  showAgents: boolean;
  /** The Subagents and Discussions tabs the conversation opened, in the order it opened them. */
  utilityTabs: UtilityTab[];
  onCloseUtility: (tab: UtilityTab) => void;
  /** The pull requests around the task, and the pages open in tabs besides its own. */
  related: ReturnType<typeof useRelatedPullRequests>;
  pages: ReturnType<typeof useOpenPages>;
  onPickRelated: (item: RelatedPullRequestDto) => void;
  /** The header of the task's own pull request; absent before it has one. */
  renderHeader?: (host: PullHeaderHost) => ReactNode;
  taskStatus: 'running' | 'needs-you' | null;
  /** Stops the task's CI run; its failure shows in the conversation. */
  onStopCi?: () => void;
  ciStopping?: boolean;
  /** Brings the conversation back beside the pull request. */
  onShowTask: () => void;
  /** Leaves the pull request the whole window. */
  onFillWindow: () => void;
  /** Closes the panel, once its last tab is closed. */
  onClose: () => void;
  /** The window's own controls. */
  actions?: ReactNode;
  onOpenReviewTask: (target: PageTarget) => void;
  onPrivateThreads: (choice: PrivateThreadsChoice | null) => void;
  /** The agent whose log the user opened, or "!thread" for one they folded; live agents open by default. */
  logChoice?: string | null;
  onToggleLog?: (choice: string) => void;
}): React.JSX.Element {
  const codeAvailable = workspaceId !== undefined && task !== null && task.checkoutRemovedAt === null;
  const selected = requestedTab === 'changes' && pullRequest !== null ? 'files' : requestedTab;
  const tab = browser.shown ? 'browser' : selected;
  // Mounted on first visit and then kept, like the PR page's Tears of time tab.
  const [codeVisited, setCodeVisited] = useState(false);
  if (tab === 'code' && !codeVisited) setCodeVisited(true);
  const [changesVisited, setChangesVisited] = useState(false);
  if (tab === 'changes' && !changesVisited) setChangesVisited(true);
  const [summaryVisited, setSummaryVisited] = useState(false);
  if (tab === 'review' && !summaryVisited) setSummaryVisited(true);
  const reviewContainer = useRef<HTMLDivElement>(null);
  useReviewCardFocus(reviewContainer, reviewFocus, tab === 'review');
  const [projectedReview, setReview] = useState<AgentReviewDto | null>(null);
  const { draft } = useReviewDraft(pullRequest, workspaceId);
  const review = useMemo(() => reviewWithDraft(projectedReview, draft), [projectedReview, draft]);
  const updateReview = useCallback((value: AgentReviewDto) => setReview(current => mergeReviewFindings(current, value)), []);
  const [reviewLoading, setReviewLoading] = useState(true);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewRun, readReviewAgain] = useRestart();
  const [reviewNavigation, setReviewNavigation] = useState<ReviewNavigationTarget | null>(null);
  const [focusFindingId, setFocusFindingId] = useState<string | null>(null);
  const [changesToolbar, setChangesToolbar] = useState<HTMLElement | null>(null);
  const navigateToChanges = (target: ReviewNavigationTarget): void => {
    setReviewNavigation(target);
    setFocusFindingId(null);
    if (pullRequest !== null) onPullRequestCommitRangeChange(null);
    onSelectTab(pullRequest === null ? 'changes' : 'files');
  };
  const showReviewedChanges = review !== null && (!codeAvailable || reviewNavigation !== null);
  const changesHost: CodeHostRef | null = showReviewedChanges ? { kind: 'review', reviewId: review.id }
    : codeAvailable ? { kind: 'task', taskId: task.id, workspaceId } : null;
  const prRepo = pullRequest?.repo;
  const prNumber = pullRequest?.number;
  const covered = React.useContext(LayerCovered);
  const prLocalReview = useLocalReviewThreads(prRepo === undefined || prNumber === undefined ? null : {
    repo: prRepo, number: prNumber, workspaceId,
  }, { active: !covered });
  // The task hook accepts new comments immediately; the PR hook adds discussions from other tasks.
  const localSources = new Map<string, { thread: LocalReviewThreadDto; actions: LocalReviewThreads }>();
  for (const source of [localReview, prLocalReview]) {
    if (source === undefined) continue;
    for (const thread of source.threads) {
      if (thread.repo.toLowerCase() === prRepo?.toLowerCase() && thread.number === prNumber
        && (localSources.get(thread.id)?.thread.version ?? -1) < thread.version) {
        localSources.set(thread.id, { thread, actions: source });
      }
    }
  }
  const localThreads: LocalReviewThreads = {
    threads: [...localSources.values()].map(value => value.thread).sort((left, right) => left.createdAt.localeCompare(right.createdAt)),
    viewer: localReview?.viewer ?? prLocalReview.viewer,
    // Replies go to this task's agent, so they wait for what the task waits for, such as a running follow-up.
    disabledReason: localReview?.disabledReason,
    learningDisabledReason: localReview?.learningDisabledReason,
    onReply: (id, body) => (localSources.get(id)?.actions ?? prLocalReview).onReply(id, body),
    onResolve: (id, resolved) => (localSources.get(id)?.actions ?? prLocalReview).onResolve(id, resolved),
    onRetry: (id, messageId) => (localSources.get(id)?.actions ?? prLocalReview).onRetry(id, messageId),
  };
  // Questions once asked on the agent's own summary cards belong to the task alone; they stay listed with its private comments.
  const cardQuestions = localReview?.threads.filter(thread => thread.learningAnchor != null) ?? [];
  const actionsOf = (id: string): LocalReviewThreads => localReview !== undefined && cardQuestions.some(thread => thread.id === id) ? localReview : localThreads;
  const summaryThreads: LocalReviewThreads = cardQuestions.length === 0 ? localThreads : {
    ...localThreads, threads: [...cardQuestions, ...localThreads.threads],
    onReply: (id, body) => actionsOf(id).onReply(id, body),
    onResolve: (id, resolved) => actionsOf(id).onResolve(id, resolved),
    onRetry: (id, messageId) => actionsOf(id).onRetry(id, messageId),
  };
  const reviewIdentity = `${workspaceId ?? ''}:${task?.id ?? `${prRepo ?? ''}#${prNumber ?? ''}`}`;
  const loadedReviewIdentity = useRef(reviewIdentity);
  useEffect(() => {
    if (loadedReviewIdentity.current !== reviewIdentity) { setReview(null); setReviewError(null); }
    loadedReviewIdentity.current = reviewIdentity;
    setReviewLoading(true);
    setReviewNavigation(null);
    setFocusFindingId(null);
    if (workspaceId === undefined || (!task?.interactive && (prRepo === undefined || prNumber === undefined))) {
      setReviewLoading(false);
      reviewRun.settled();
      return;
    }
    let active = true;
    void findConversationReview(window.bridge, workspaceId, task?.interactive ? task.id : undefined,
      prRepo === undefined || prNumber === undefined ? undefined : { repo: prRepo, number: prNumber })
      .then(value => { if (active) { setReview(value); setReviewError(null); } })
      .catch(failure => { if (active) setReviewError(failure instanceof Error ? failure.message : 'Unable to load review'); })
      .finally(() => { reviewRun.settled(); if (active) setReviewLoading(false); });
    return () => { active = false; };
  }, [workspaceId, prRepo, prNumber, reviewRun, task?.id, task?.interactive, reviewIdentity]);
  // A brief can be there before a review or a pull request is. The Summary itself reads it again.
  const [briefed, setBriefed] = useState(false);
  const mayBeBriefed = pullRequest === null && task?.interactive === true ? task.id : null;
  useEffect(() => {
    if (mayBeBriefed === null || workspaceId === undefined) return undefined;
    let live = true;
    void Promise.resolve().then(() => window.bridge.getBrief(workspaceId, { taskId: mayBeBriefed }))
      .then(brief => { if (live) setBriefed(brief.pages.length > 0 || brief.writingSince !== null); }, () => {});
    return () => { live = false; };
  }, [mayBeBriefed, workspaceId]);
  // This task's agent replies on findings from its own turns, which the review's events never report. Re-reading the review whenever the
  // active turn changes shows a finished turn's replies, also when a queued turn starts right behind it.
  const shownReview = useRef(review);
  shownReview.current = review;
  const activeTurn = task?.mutationClaim?.kind === 'TURN' ? task.mutationClaim.ownerId : null;
  useEffect(() => {
    const shown = shownReview.current;
    if (shown === null) return;
    void Promise.resolve().then(() => window.bridge.getAgentReview(shown.id))
      .then(value => setReview(current => current?.id === shown.id ? mergeReviewFindings(current, value) : current), () => {});
  }, [activeTurn]);
  const privateThreads = discussions === undefined || pullRequest === null || task?.interactive !== true ? undefined
    : { ...privateThreadSource(discussions, pullRequest, undefined, workspaceId), agent: 'DEVELOPER' as const, taskId: task.id, fix: onFixComment, fixDisabledReason: onAskAgentDisabled };
  const agentCount = agents.length + expiredChildren.length;
  const shownUtilities = utilityTabs.filter(utility => (utility === 'agents' ? showAgents : discussions !== undefined));
  const ownRepo = pullRequest?.repo ?? repository ?? '';
  const beside = width !== null;
  const utility = tab === 'agents' || tab === 'discussions' || tab === 'browser' ? tab : null;
  // Another page stays in its tab while one of the conversation's own is in front.
  const page = utility === null && beside ? pages.shown : null;
  const ownView = useRef<PanelTab>('pr');
  if (selected !== 'agents' && selected !== 'discussions') ownView.current = selected;
  const view: HeaderTab | null = tab === 'agents' || tab === 'discussions' || tab === 'browser' ? null : tab === 'pr' ? 'overview' : tab;
  const details = usePullDetails(view, pullRequest === null ? 'task' : `${pullRequest.repo}#${pullRequest.number}`);
  const { scrolled, onScrollCapture } = useScrolled(tab, String(prNumber ?? ''));
  const [heading, setHeading] = useHeading();
  const pageView = useContext(PageView);
  const viewerLogin = useViewer(true)?.login;
  const { detail } = pullRequestDetail;
  const authored = pullRequest !== null && (pullRequest.origin === 'AUTHORED'
    || (viewerLogin !== undefined && (detail ?? pullRequest).author?.toLowerCase() === viewerLogin.toLowerCase()));
  const pullRequestNotice = pullRequestError !== null
    ? onRefreshPullRequests === undefined ? <div className="agt-note" role="status">Couldn’t refresh this task’s pull request. {pullRequestError}</div>
      : <Failure line title="Couldn’t refresh this task’s pull request" why={pullRequestError} onRetry={onRefreshPullRequests} />
    : pullRequest === null && pullRequestLoading && !pullRequestChecked
      ? <Loading className="px-0.5 py-2">Checking for a pull request…</Loading>
      : null;
  const frameRef = useRef<HTMLElement>(null);
  const lines = useLanding(frameRef, pullRequest === null ? null : `${pullRequest.repo.toLowerCase()}#${pullRequest.number}`, detail !== null, pullRequestDetail.error !== null);
  const reviewable = pullRequest !== null && (detail ?? pullRequest).state?.toLowerCase() === 'open';
  const reviewReady = reviewWaits(pullRequestPendingComments, review);
  const ownReview = pullRequest === null || authored ? null : reviewStanding(pullRequest, detail, viewerLogin);
  const submitReview = reviewable && <SubmitReviewButton pr={pullRequest} detail={detail} quiet={ownReview === 'approved' && !reviewReady}
    review={review} onReviewChange={updateReview} pendingComments={pullRequestPendingComments} onReviewSubmitted={pullRequestDetail.replace} />;
  const taskActions = usePullRequestTaskActions({
    repo: prRepo, number: prNumber, title: pullRequest?.title, pr: pullRequest, authored, open: reviewable, workspaceId, loading: reviewLoading, contextError: reviewError, review, existingTask: task?.interactive === true && task.state !== 'COMPLETED',
    onRetryContext: () => { void readReviewAgain(); }, onOpen: onOpenReviewTask,
  });
  const openPage = (target: OpenPage): void => {
    if (utility !== null) onSelectTab(ownView.current);
    pages.show(target, ownView.current);
  };
  const openInput: NonNullable<PullWork['onOpenInput']> = ({ target, title }) => {
    // A Jira ticket has no tab here; it opens over the task.
    if (!beside || pageView === null || target.kind === 'jira') zoomReference(target);
    else openPage(issuePage(target, title));
  };
  const findings = review === null ? null : reviewerOf(review);
  // The user's turn stops a repair, so what the task itself does comes first.
  const ci = taskStatus === null ? ciRow(task?.developmentCi) : null;
  const work: PullWork = {
    tasks: [
      ...task?.interactive === true ? [{ kind: 'development' as const, title: task.title, agent: laneLabel(task.laneId), status: (beside ? null : taskStatus) ?? ci?.status ?? null,
        says: taskStatus === 'running' ? 'Working' : taskStatus === 'needs-you' ? 'Needs you' : ci?.says ?? relativeTime(task.updatedAt), open: beside, onOpen: onShowTask,
        end: task.terminalAt === null ? undefined : <TaskEndLine task={task} pull={null} />,
        stopCi: ci?.stoppable && onStopCi !== undefined ? { busy: ciStopping, error: null, run: onStopCi } : undefined }] : [],
      ...review !== null && findings !== null ? [{ kind: 'review' as const, title: findings.title, status: findings.status, says: findings.says, open: false,
        onOpen: () => onOpenReviewTask({ kind: 'review', workspaceId: review.workspaceId, reviewId: review.id }) }] : [],
    ],
    start: taskActions.choices, notes: taskActions.notes, task, related, onPick: pickRelated, onOpenInput: openInput,
  };
  const openReference = async (text: string): Promise<boolean> => {
    if (browser.enabled && task && /^(?:http:\/\/)?(?:localhost|127\.0\.0\.1):\d+(?:[/?#]|$)/i.test(text)) {
      await window.bridge.openTaskBrowser(task.id, text, browser.tab?.page?.id);
      browser.show();
      return true;
    }
    const pull = parsePullRequestRef(text);
    if (pull !== null) { openPage(pullPage(pull.repo, pull.number)); return true; }
    const reference = parseGitHubReference(text);
    const found = reference === null ? null : await resolveGitHubReference(reference);
    if (reference !== null && found?.kind === 'issue' && found.workspaceId) {
      openInput({ kind: 'issue', label: `#${reference.number}`, title: found.issue.title, target: { kind: 'issue', workspaceId: found.workspaceId, repo: `${reference.owner}/${reference.repo}`, number: reference.number } });
      return true;
    }
    if (reference !== null && found?.kind === 'pull') { openPage(pullPage(`${reference.owner}/${reference.repo}`, reference.number)); return true; }
    if (!/^https?:\/\//i.test(text)) return false;
    await window.bridge.openInAppBrowser(text);
    return true;
  };
  const closeOwn = (): void => {
    if (pages.pages.length === 0 && shownUtilities.length === 0 && !browser.tab) { onClose(); return; }
    pages.closeOwn();
    if (pages.pages.length === 0 && !browser.shown) {
      if (browser.tab) browser.show();
      else onSelectTab(shownUtilities[0]);
    }
  };
  const closePage = (key: string): void => {
    if (!pages.own && pages.pages.length === 1 && shownUtilities.length === 0) {
      if (browser.tab) browser.show();
      else onClose();
    }
    pages.close(key);
  };
  const closeBrowser = (): void => {
    browser.close();
    if (!pages.own && pages.pages.length === 0 && shownUtilities.length === 0) { pages.showOwn(); onClose(); }
  };
  const pageTab = (open: OpenPage): PageTab => ({ key: open.key, label: open.label, title: open.title, onClose: () => closePage(open.key),
    icon: open.target.kind === 'pull' ? <GitPullRequest aria-hidden="true" /> : <CircleDot aria-hidden="true" /> });
  const localPage = browser.tab?.page;
  const tabs: PageTab[] = [
    ...pages.pages.filter(open => open.key === pages.source?.key).map(pageTab),
    ...!pages.own ? [] : [{ key: 'own', label: pullRequest === null ? 'Changes' : `#${pullRequest.number}`, title: pullRequest?.title ?? 'This task’s changes',
      icon: pullRequest === null ? <FileDiff aria-hidden="true" /> : <GitPullRequest aria-hidden="true" />, onClose: closeOwn }],
    ...browser.tab ? [{ key: 'browser', label: 'Browser', caption: localPage?.title,
      title: localPage?.title ? `${localPage.title} · ${localPage.origin}` : localPage?.origin ?? 'Local browser',
      icon: <Globe aria-hidden="true" />, onClose: closeBrowser }] : [],
    ...pages.pages.filter(open => open.key !== pages.source?.key).map(pageTab),
    ...shownUtilities.map(open => ({ key: open, label: open === 'agents' ? 'Subagents' : 'Discussions',
      count: open === 'agents' ? agentCount : discussions?.discussions.length ?? 0, onClose: () => onCloseUtility(open) })),
  ];
  const selectTab = (key: string): void => {
    if (key === 'browser') { browser.show(); return; }
    if (key === 'agents' || key === 'discussions') { onSelectTab(key); return; }
    if (utility !== null) onSelectTab(ownView.current);
    const target = pages.pages.find(open => open.key === key);
    if (target === undefined) pages.showOwn();
    else pages.show(target, ownView.current);
  };
  const known = (key: string): boolean => tabs.some(open => open.key === key);
  /** The views that hold nothing before there is a pull request. They leave the row to the others, and + opens them. */
  const empty = pullRequest !== null ? [] : EMPTY_VIEWS.filter(each => each.view !== view
    && (each.view === 'overview' ? related.items.length === 0 : review === null && !briefed && !summaryVisited));
  const add = <AddPage onOpen={openReference} choices={[
    ...browser.enabled ? [{ id: 'browser', label: 'Browser', icon: <Globe aria-hidden="true" />, run: browser.show }] : [],
    // Without a pull request there are no details to list it in.
    ...pullRequest !== null || review === null || findings === null ? [] : [{ id: 'review', label: findings.title, icon: <Eye aria-hidden="true" />,
      run: () => onOpenReviewTask({ kind: 'review', workspaceId: review.workspaceId, reviewId: review.id }) }],
    ...empty.map(({ view: id, tab: opens, ...choice }) => ({ id, ...choice, run: () => { pages.showOwn(); onSelectTab(opens); } })),
    ...pages.own ? [] : [{ id: 'own', label: pullRequest === null ? 'Changes' : `#${pullRequest.number} ${pullRequest.title}`, icon: pullRequest === null ? <FileDiff aria-hidden="true" /> : <GitPullRequest aria-hidden="true" />,
      run: () => { if (utility !== null) onSelectTab(ownView.current); pages.showOwn(); } }],
    ...related.items.flatMap(item => item.pullRequest === null || (pullRequest !== null && sameRelated(item, pullRequest)) || known(pullPage(item.repo, item.pullRequest.number).key) ? []
      : [{ id: `${item.repo}#${item.pullRequest.number}`, label: `#${item.pullRequest.number} ${item.pullRequest.title}`, icon: <GitPullRequest aria-hidden="true" />, run: () => pickRelated(item) }]),
    ...(task === null ? [] : taskInputs(task)).flatMap(({ target, ...input }) => target?.kind !== 'issue' ? [] : [{ id: input.label ?? 'issue', label: [input.label, input.title].filter(Boolean).join(' '),
      icon: <CircleDot aria-hidden="true" />, run: () => openInput({ ...input, target }) }]),
  ]} />;
  const fill = page === null ? pullRequest === null || utility !== null ? null : onFillWindow
    : () => zoomReference(page.target);
  const strip = beside && <PageTabs tabs={tabs} active={utility ?? page?.key ?? 'own'} onSelect={selectTab} add={add} tools={<>
    {fill !== null && <Button variant="ghost" size="icon-sm" type="button" className="page-tabs__fill" aria-label="Fill the window" title={page === null ? 'Fill the window' : 'Open on its own page'} onClick={fill}><Maximize2 aria-hidden="true" /></Button>}
    {page === null && utility === null && pullRequest !== null && <DetailsButton shown={details.shown} onToggle={details.onToggle} />}
    {actions}
  </>} />;
  const views = <PullRequestViews without={empty.map(each => each.view)} label="Side panel" changes={pullRequest === null ? 'changes' : 'files'} tab={view} counts={pullRequest === null ? undefined : viewCounts(pullRequest, detail)}
    onTab={key => { if (key !== 'backport') onSelectTab(key === 'overview' ? 'pr' : key); }} codeDisabled={codeAvailable ? undefined : 'The task’s worktree is unavailable'}
    end={pullRequest !== null && <LineDelta additions={(detail ?? pullRequest).additions} deletions={(detail ?? pullRequest).deletions} />} />;
  const conflictFix = task?.interactive === true && workspaceId !== undefined ? { workspaceId, developerTask: { workspaceId, taskId: task.id, ended: task.state === 'COMPLETED' }, authored } : undefined;
  const header = renderHeader?.({ beside, compact: tab !== 'pr' || scrolled, heading: tab === 'pr' ? heading : null, views,
    details: { shown: details.shown, over: details.over, onToggle: details.onToggle, status: taskStatus },
    act: <>
      <TaskButtons tasks={work.tasks} start={work.start} />
      {(reviewReady || !authored) && submitReview}
      {pullRequest !== null && (detail === null ? <MergePlace pr={pullRequest} quiet={ownReview === 'awaited'} /> : <MergeButton key={detail.id} pr={pullRequest} detail={detail} quiet={ownReview === 'awaited'} conflictFix={conflictFix} mergeVerdict={review?.mergeVerdict}
        onRefresh={pullRequestDetail.refresh} onDetailUpdate={pullRequestDetail.update} />)}
    </>,
    actions: beside ? undefined : actions }) ?? views;
  const changesRow = <ChangesTools onToolbar={setChangesToolbar}>{!reviewReady && authored && submitReview}</ChangesTools>;
  const aside = pullRequest !== null && (detail === null ? <DetailsSkeleton lines={lines} /> : <PullDetails pr={pullRequest} detail={detail} work={work} contributorsWorkspaceId={workspaceId} workspaceId={workspaceId}
    onRefresh={pullRequestDetail.refresh} onDetailUpdate={pullRequestDetail.update} />);
  // In its own header, a page of the pull request's shows its details; a page without them shows their button in the strip alone.
  const frame = { ref: frameRef, width, details: utility === null ? details : { ...details, shown: false }, onScrollCapture };
  const codeBody = !codeAvailable && tab === 'code' ? <div className="agt-panel__empty">The task&apos;s worktree is unavailable.</div>
    : codeAvailable && (codeVisited || tab === 'code') ? (
    <div className="pull-detail__code" hidden={tab !== 'code'}>
      <CodeTestsTab
        detail={detail ?? undefined}
        workspaceId={workspaceId}
        review={review}
        task={task}
        onReviewChange={updateReview}
        active={tab === 'code'}
        ownReviewStream
        onUnsavedChange={onCodeUnsavedChange}
        comments={detail === null || pullRequest === null ? undefined : {
          repo: pullRequest.repo,
          number: pullRequest.number,
          workspaceId,
          canReview: canSubmitReview(pullRequest, detail),
          threads: pullReviewThreads(pullRequest, detail, workspaceId, pullRequestDetail.refresh, pullRequestDetail.update),
          viewer: null,
          pending: pullRequestPendingComments,
          onPendingChange: onPullRequestPendingCommentsChange,
          onDetailChange: pullRequestDetail.replace,
          localReview: localThreads,
          onAskAgent: onAskAgentDisabled == null ? onAskAgent : undefined,
          onOpenFindingInReview: findingId => { setFocusFindingId(findingId); onSelectTab('review'); },
        }} />
    </div>
  ) : null;
  const taskReview: TaskReviewOptions | undefined = task !== null && task.interactive && workspaceId !== undefined
    && (review === null || review.sourceTaskId === task.id) ? {
    workspaceId, active: tab === 'review', onReviewChange: setReview,
    focusFindingId, focusReviewCard: reviewFocus, onNavigateToChanges: navigateToChanges,
  } : undefined;
  const pendingReview = pullRequest === null ? undefined : { count: pendingManualComments(draft?.items ?? []).length, cards: <PendingReviewCards items={draft?.items ?? []}
    repository={pullRequest.repo} number={tab === 'review' ? pullRequest.number : undefined} route={workspaceId} onChange={onPullRequestPendingCommentsChange} /> };
  const summaryRepo = pullRequest?.repo ?? repository ?? '';
  // A development task's work has a brief, which is its pull request's too once it has one; any other task has none.
  const briefWorkspace = task?.interactive === true ? workspaceId : undefined;
  // The frame does not scroll: the brief's page is a native view, which cannot sit inside a scroller.
  const summaryBody = summaryVisited ? <div className="pull-detail__body pull-detail__review" ref={reviewContainer} hidden={tab !== 'review'}>
    {task !== null && taskReview !== undefined
      ? <TaskSummary key={task.id} task={task} options={taskReview} repo={summaryRepo}
        pull={pullRequest === null ? null : { number: pullRequest.number, headSha: detail?.headSha ?? null, title: detail?.title ?? null, author: detail?.author ?? null }} pending={pendingReview} localReview={summaryThreads} />
      : <PullBrief workspaceId={briefWorkspace} repo={summaryRepo} number={pullRequest?.number} title={detail?.title} author={detail?.author} taskId={briefWorkspace === undefined ? undefined : task?.id}
        headSha={detail?.headSha ?? null} active={tab === 'review'}>
        {brief => review !== null
          ? <AgentReviewTab detail={detail ?? undefined} workspaceId={workspaceId} viewer={null} review={review} onReviewChange={updateReview} brief={brief}
            pending={pendingReview} localReview={summaryThreads} focusFindingId={focusFindingId} ownStream={tab === 'review'}
            onOpenWorkspace={() => { window.location.hash = workspaceReviewTaskRoute(review.workspaceId, review.id); }} onNavigateToChanges={navigateToChanges} />
          : <ReviewStartFrame brief={brief} after={<LocalComments localReview={summaryThreads} />}>
            {reviewError !== null ? <Failure line title="Couldn’t load the review" why={reviewError} onRetry={readReviewAgain} />
              : pullRequest !== null && reviewLoading ? <Loading className="px-3 py-2">Loading review cards…</Loading>
              : <div className="sm-row"><span className="sm-muted">No review yet.</span></div>}
          </ReviewStartFrame>}
      </PullBrief>}
  </div> : null;
  const changesBody = pullRequest === null && changesVisited ? <div className="pull-detail__changes" hidden={tab !== 'changes'}>
    {changesHost !== null ? <WorktreeChanges key={changesHost.kind === 'review' ? changesHost.reviewId : changesHost.taskId}
        reviewNavigation={reviewNavigation} review={review} onReviewChange={updateReview}
        onOpenInReview={findingId => { setFocusFindingId(findingId); onSelectTab('review'); }}
        host={changesHost} active={tab === 'changes'} toolbarTarget={changesToolbar} />
    : <div className="agt-panel__empty">The task&apos;s worktree is unavailable.</div>}
  </div> : null;
  const unreadPull = (line = false) => pullRequestDetail.error !== null && <Failure line={line} title="Couldn’t load the pull request" why={pullRequestDetail.error} onRetry={pullRequestDetail.refresh} />;
  const pullViews = pullRequest !== null && <Fragment key={`${pullRequest.repo.toLowerCase()}#${pullRequest.number}`}>
    <KeptPage shown={tab === 'pr' && page === null}>
      {detail === null ? <DetailSkeleton pr={pullRequest} lines={lines} onHeading={beside ? undefined : setHeading} onRetry={pullRequestDetail.refresh}>
        {pullRequestNotice}
        {unreadPull()}
      </DetailSkeleton> : <div className="pull-detail__body">
        {pullRequestNotice}
        <TaskPullRequestView localReview={localThreads} privateThreads={privateThreads}
          pr={pullRequest}
          workspaceId={workspaceId}
          onHeading={beside ? undefined : setHeading}
          detail={detail}
          onRefresh={pullRequestDetail.refresh}
          onDetailUpdate={pullRequestDetail.update}
          onDetailChange={pullRequestDetail.replace}
          onPrivateThreads={onPrivateThreads}
        />
      </div>}
    </KeptPage>
    <KeptPage shown={tab === 'files' && page === null}>
      {pullRequestNotice}
      {unreadPull(true)}
      <TaskChangesView
        pr={pullRequest}
        detail={detail}
        changes={pullRequestChanges}
        toolbarTarget={changesToolbar}
        workspaceId={workspaceId}
        commitRange={pullRequestCommitRange}
        reviewDraft={draft}
        pendingComments={pullRequestPendingComments}
        localReview={localThreads}
        agentReview={review === null ? undefined : { review, viewer: null, navigation: reviewNavigation,
          onReviewChange: setReview, onOpenInReview: findingId => { setFocusFindingId(findingId); onSelectTab('review'); } }}
        onAskAgent={onAskAgent}
        onAskAgentDisabled={onAskAgentDisabled}
        onCommitRangeChange={onPullRequestCommitRangeChange}
        onPendingCommentsChange={onPullRequestPendingCommentsChange}
        onRefresh={pullRequestDetail.refresh}
        onDetailUpdate={pullRequestDetail.update}
        onDetailChange={pullRequestDetail.replace}
      />
    </KeptPage>
  </Fragment>;
  const browserBody = browser.tab && <KeptPage shown={tab === 'browser'}>
    <TaskBrowserPanel key={browser.tab.page?.id ?? 'empty'} tab={browser.tab} turnId={turnId} />
  </KeptPage>;
  const keptPanels = { kept: <>{codeBody}{summaryBody}{changesBody}{pullViews}{browserBody}</>,
    keptShown: tab === 'browser' || tab === 'code' || tab === 'review' || tab === 'changes' || (pullRequest !== null && (tab === 'pr' || tab === 'files')) };
  // One shape on every page, so moving between them keeps the tabs mounted.
  const pageHead = <>{strip}{null}{null}</>;
  const ownHead = (toolbar: ReactNode = null) => <>{strip}{pullRequest === null ? <div className="agt-panel__one">{header}{toolbar}</div> : <>{header}{toolbar}</>}{taskActions.dialog}</>;
  if (tab === 'browser') return <PanelFrame key="panel" label="Browser" head={pageHead} {...frame} {...keptPanels} />;
  if (page !== null) {
    const { target } = page;
    // Mentions and manual links have no task. Only reuse this workspace for its own repository.
    const relatedTo = target.kind !== 'pull' ? undefined : related.items.find(item => sameRelated(item, target));
    const pageWorkspaceId = target.kind !== 'pull' ? undefined : relatedTo?.task?.workspaceId ?? (target.repo.toLowerCase() === ownRepo.toLowerCase() ? workspaceId : undefined);
    return <PanelFrame key="panel" label={page.title ?? page.label} head={pageHead} {...frame} details={{ ...details, shown: false }} {...keptPanels} keptShown={false} flush>
      {target.kind === 'pull'
        ? <RelatedPullRequestScope key={`${pageWorkspaceId ?? ''}:${page.key}`} workspaceId={pageWorkspaceId} repository={target.repo}>
            <RelatedPrView repo={target.repo} number={target.number} work={{ tasks: [], start: [], task: null, related, onPick: pickRelated }} />
          </RelatedPullRequestScope>
        : <PageInTab.Provider value><ZoomAsPage.Provider value><div className="page-in-tab" key={page.key}>{pageView?.(target, () => closePage(page.key))}</div></ZoomAsPage.Provider></PageInTab.Provider>}
    </PanelFrame>;
  }
  if (tab === 'discussions' && discussions !== undefined) {
    return <PanelFrame key="panel" label="Discussions" head={pageHead} {...frame} {...keptPanels}>
      <DiscussionsPanel discussions={discussions} repository={repository} turns={discussionTurns} focus={discussionFocus}
        onJump={onJumpToPassage} onHover={onHoverDiscussion} />
    </PanelFrame>;
  }
  if (keptPanels.keptShown) return <PanelFrame key="panel"
    label={tab === 'code' ? 'Editor' : tab === 'review' ? 'Agent review' : tab === 'pr' ? `Pull request #${prNumber}` : 'Changes'}
    head={ownHead(tab === 'changes' || tab === 'files' || (tab === 'code' && reviewable) ? changesRow : null)}
    aside={aside} {...frame} flush {...keptPanels} />;
  if (tab === 'pr') {
    return (
      <PanelFrame key="panel" label="Pull request" head={ownHead()} aside={aside} {...frame} {...keptPanels}>
        {pullRequestNotice ?? <>
          <NoPullRequestView branch={branch} onCheck={onRefreshPullRequests} checking={pullRequestLoading} />
          {task?.interactive === true && <div className="rel-nopr"><RelatedPrList items={related.items} current={null} ownRepo={ownRepo} onPick={pickRelated}
            onLink={related.link} onUnlink={related.unlink} /></div>}
        </>}
      </PanelFrame>
    );
  }
  if (tab === 'files') {
    return (
      <PanelFrame key="panel" label="Changes" head={ownHead(changesRow)} aside={aside} {...frame} {...keptPanels}>
        {pullRequestNotice ?? <div className="agt-muted agt-panel__empty">No changes yet — this task&apos;s branch has no pull request.</div>}
      </PanelFrame>
    );
  }
  const agentLabel = agents.find(agent => agent.threadId === openAgent)?.label
    ?? expiredChildren.find(agent => agent.threadId === openAgent)?.label ?? 'Agent';
  return <PanelFrame key="panel" label={openAgent === null ? 'Subagents' : `Agent: ${agentDisplayName(agentLabel)}`} head={pageHead} {...frame} {...keptPanels}>
    <SubagentsPanel agents={agents} openAgent={openAgent} expiredChildren={expiredChildren} deleteAfter={deleteAfter}
      transcript={transcript} now={now} repository={repository} activityChoice={activityChoice}
      onOpenAgent={onOpenAgent} onCloseAgent={onCloseAgent} onToggleActivity={onToggleActivity} onDecide={onDecide}
      logChoice={logChoice} onToggleLog={onToggleLog} historyUnloaded={historyUnloaded}
      onLoadEarlier={onLoadEarlier} historyLoading={historyLoading} />
  </PanelFrame>;
}
