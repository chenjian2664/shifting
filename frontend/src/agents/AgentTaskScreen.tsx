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

import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import type { IdeUnsavedChanges } from '../ide/contracts';
import UnsavedChanges from '../ide/UnsavedChanges';
import type { AttentionItem } from '../home/attention';
import { useAttentionVisit } from '../home/useAttentionVisit';
import type { DiffAgentComment } from '../pulls/PullChanges';
import { useLocalReviewThreads } from '../pulls/local-review/useLocalReviewThreads';
import { pullRequestDiffRevision, usePullRequestChanges } from '../pulls/usePullRequestChanges';
import { gitHubRetryAt, usePullRequestDetail } from '../pulls/usePullRequestDetail';
import { usePendingReviewComments } from '../pulls/usePendingReviewComments';
import { errorMessage } from '../errorMessage';
import { isDeepSeekKeyLane, laneLabel, providerAvailable } from '../settings/model';
import { settingsRoute } from '../settings/routes';
import type {
  AgentAttachmentDto,
  AgentCapabilitiesDto,
  AgentInputDeliveryDto,
  AgentPendingApprovalDto,
  AgentQueuedInputDraftDto,
  AgentProviderStatus,
  AgentProviderUnavailableDto,
  AgentQueuedInputDto,
  AgentRuntimeStopImpactDto,
  AgentTaskChangesDto,
  AgentTaskDto,
  AgentTurnDto,
  DevelopmentAutomationDto,
  ModelOptionDto,
  PullRequestDto,
  WorkspaceDto
} from '../types';
import { useNow } from '../useNow';
import { LayerCovered, useLeavePage } from '../Zoom';
import { RemovedFromQueue, type ApprovalDecider, type AttachmentPreview } from './AgentConversation';
import { AgentTaskBody } from './AgentTaskBody';
import type { ReviewCardFocus } from './InstructionCard';
import ProviderSignInDialog from './ProviderSignInDialog';
import { taskPullRequest } from './TaskPullRequestPanel';
import type { PanelTab, UtilityTab } from './TaskSidePanel';
import { taskAttentionAfterQueue, taskAttentionItem } from './attention';
import { NO_AGENT_CAPABILITIES } from './capabilities';
import { ciMessage, ciMessageUnavailable } from './ciAutofix';
import { agentProviderUnavailableFrom, alreadySent, CHECKING_ACCEPTANCE, unconfirmedRequest } from './contracts';
import { developmentQuestion, includesLevel, LOCAL_COMMITS_ONLY, stoppingEndsDevelopment } from './developmentAutomation';
import { revealPassage } from './discussions/DiscussableAnswer';
import { useTaskDiscussions } from './discussions/useTaskDiscussions';
import {
  abandonsUncertainInput,
  acceptsImages,
  agentTaskReducer,
  canComplete,
  canQueue,
  canSend,
  canSteer,
  createDraftSubmissionTracker,
  createTaskDraft,
  historyAfter,
  historyBefore,
  initialAgentTaskState,
  readRecentAgentHistory,
  retryableInput,
  runtimeStatus,
  startAgentTaskSession,
  unloadedTurnIds,
  wordsArrived,
  type AgentBridgePort,
  type DraftSubmissionTracker,
  type PendingMessage
} from './model';
import { prepareAgentInput, usePreparedAgentInput } from './preparedInput';
import { addToDraft, behindMessage, messageDraft, splitPages } from './pageBlocks';
import { commentFixInstructions, commentFixPrompt, requestTaskFix, type FixableComment } from './taskFix';
import { useBackgroundRead } from './useBackgroundRead';
import { turnKey } from './transcript';

interface AgentTaskScreenProps {
  workspaceId: string;
  taskId: string;
  /** Electron's bridge unless a test supplies its own. */
  bridge?: AgentBridgePort;
  /** The workspace the task runs in; names the repository a draft pull request targets. */
  workspace?: WorkspaceDto;
  /** Opens the provider settings used by authentication recovery. */
  onOpenSettings?: () => void;
  headerAction?: React.ReactNode;
}

type TaskConfirmation = { kind: 'stop'; impact: AgentRuntimeStopImpactDto; automation: boolean }
  | { kind: 'fail' };

function failureText(failure: unknown): string {
  const unavailable = agentProviderUnavailableFrom(failure);
  if (unavailable !== null) {
    const command = unavailable.signInCommand ? ` Run: ${unavailable.signInCommand}` : '';
    return `${laneLabel(unavailable.laneId)} is not ready — ${unavailable.diagnostic}${command}`;
  }
  const message = errorMessage(failure);
  return message.startsWith('Task version changed:') ? 'This task changed in the background. Your input is preserved; try again.' : message;
}

/**
 * The message is already in the transcript; what the notice adds is that the agent did not get it,
 * or that nobody can say. Neither is resent from here.
 */
function steerNotice(delivery: AgentInputDeliveryDto): string | null {
  if (delivery.state === 'DELIVERED') return null;
  return delivery.state === 'UNKNOWN'
    ? `The steer may not have reached the agent: ${delivery.failure ?? 'no answer'}. It is not sent again by itself.`
    : `The steer was not delivered: ${delivery.failure ?? delivery.state}`;
}

/** Replaces a possibly stale READY row with the typed refusal returned by the turn preflight. */
export function providerStatusFromUnavailable(
  unavailable: AgentProviderUnavailableDto,
  current: AgentProviderStatus | null,
  fallbackCapabilities: AgentCapabilitiesDto,
): AgentProviderStatus {
  const sameLane = current?.laneId === unavailable.laneId;
  return {
    laneId: unavailable.laneId,
    readiness: unavailable.readiness,
    version: sameLane ? current.version : null,
    diagnostic: unavailable.diagnostic,
    capabilities: sameLane ? current.capabilities : fallbackCapabilities,
    signInCommand: unavailable.signInCommand,
  };
}

export default function AgentTaskScreen({
  workspaceId,
  taskId,
  bridge: explicitBridge,
  workspace,
  onOpenSettings,
  headerAction,
}: AgentTaskScreenProps): React.JSX.Element {
  const [state, dispatch] = useReducer(agentTaskReducer, undefined, initialAgentTaskState);
  const [models, setModels] = useState<ModelOptionDto[]>([]);
  const [provider, setProvider] = useState('');
  const [providerStatus, setProviderStatus] = useState<AgentProviderStatus | null>(null);
  const [keyRemoved, setKeyRemoved] = useState(false);
  const [signingIn, setSigningIn] = useState<{ laneId: string; providerName: string } | null>(null);
  const [providerStatusTurnId, setProviderStatusTurnId] = useState<string | null>(null);
  const [automationDefaults, setAutomationDefaults] = useState<DevelopmentAutomationDto | null>(null);
  const [providerChecking, setProviderChecking] = useState(false);
  const [confirmation, setConfirmation] = useState<TaskConfirmation | null>(null);
  const [confirming, setConfirming] = useState(false);
  /** The turn Stop was pressed on, until that failed. */
  const [stoppingTurn, setStoppingTurn] = useState<string | null>(null);
  /** A question the screen asks in its own dialog before running the action it holds. */
  const [ask, setAsk] = useState<{ title: string; body: React.ReactNode; label: string; act: () => void } | null>(null);
  const confirmationRequestRef = useRef(0);
  const [composer] = useState(createTaskDraft);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const editingQueuedRef = useRef(false);
  /** The task whose box takes the keyboard as soon as it can: on a page that has just opened it is still off. */
  const takesKeyboard = useRef<string | null>(null);
  const attachmentPendingRef = useRef(false);
  // Fold choices are the user's, kept here so a live update can never override them.
  const [activityChoice, setActivityChoice] = useState<Record<string, boolean>>({});
  const [turnChoice, setTurnChoice] = useState<Record<string, boolean>>({});
  const [panelChoice, setPanelChoice] = useState<boolean | null>(null);
  // Unsaved Tears of time drafts in the side panel are dropped when the panel closes or the task screen is left.
  const codeUnsaved = useRef<IdeUnsavedChanges>({ files: [], drafts: 0 });
  const trackCodeUnsaved = useCallback((changes: IdeUnsavedChanges) => { codeUnsaved.current = changes; }, []);
  const withCodeDrafts = (act: () => void): void => {
    if (codeUnsaved.current.files.length === 0 && codeUnsaved.current.drafts === 0) { act(); return; }
    setAsk({
      title: 'Discard unsaved changes?',
      body: <UnsavedChanges {...codeUnsaved.current} />,
      label: 'Discard',
      act,
    });
  };
  useLeavePage(withCodeDrafts);
  const [ciFailure, setCiFailure] = useState<{ title: string; why: string } | null>(null);
  const [openAgent, setOpenAgent] = useState<string | null>(null);
  // Null until the person picks a view; until then the panel opens on the task's pull request, or on Changes without one.
  const [chosenPanelTab, setPanelTab] = useState<PanelTab | null>(null);
  const [utilityTabs, setUtilityTabs] = useState<UtilityTab[]>([]);
  // The view a Subagents or Discussions tab covers, shown again when that tab closes.
  const coveredTab = useRef<PanelTab>('changes');
  const openUtility = (tab: UtilityTab): void => {
    setUtilityTabs(open => (open.includes(tab) ? open : [...open, tab]));
    setPanelChoice(true);
    setPanelTab(tab);
  };
  // A fresh object per request: asking for the same discussion twice opens its card again.
  const [discussionFocus, setDiscussionFocus] = useState<{ id: string } | null>(null);
  const [reviewFocus, setReviewFocus] = useState<ReviewCardFocus | null>(null);
  const [logChoice, setLogChoice] = useState<string | null>(null);
  const [pullRequests, setPullRequests] = useState<PullRequestDto[]>([]);
  const pullRequestsShown = useRef(false);
  pullRequestsShown.current = pullRequests.length > 0;
  const [pullRequestError, setPullRequestError] = useState<string | null>(null);
  const [pullRequestLoading, setPullRequestLoading] = useState(false);
  const [pullRequestRefresh, setPullRequestRefresh] = useState(0);
  const pullRequestRefreshSeen = useRef(0);
  const [pullRequestRetry, setPullRequestRetry] = useState(0);
  // Whether a lookup has ever finished, so a later one refreshes under what is on screen instead
  // of replacing it with "Checking for a pull request…" again.
  const pullRequestChecked = useRef(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const historyRequestRef = useRef<symbol | null>(null);
  const followingHistory = useRef(true);
  const [readApprovals, setReadApprovals] = useState<{ turnId: string; open: AgentPendingApprovalDto[] } | null>(null);
  const [approvalReads, setApprovalReads] = useState(0);
  /** Answered here, so a list that was read before the answer does not bring them back. */
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [ciApprovalState, setCiApprovalState] = useState<{ runId: string; approvals: AgentPendingApprovalDto[] } | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  // Object URLs are browser resources: created when an image's bytes arrive, revoked when the
  // screen goes away or a draft is dropped, never left for the garbage collector to find.
  const [previews, setPreviews] = useState<Record<string, AttachmentPreview>>({});
  const previewsRef = useRef<Record<string, AttachmentPreview>>({});
  const ownedPreviewUrls = useRef(new Set<string>());
  const previewWork = useRef<Promise<void>>(Promise.resolve());
  previewsRef.current = previews;
  const running = runtimeStatus(state) === 'running';
  const covered = useContext(LayerCovered);
  // A finished turn's elapsed time is fixed by its events.
  const now = useNow(!covered && (running || state.task?.autoMerge?.state === 'READY'));
  // Resolved when used, not when rendered: the product route reaches Electron's bridge, and a
  // static render has no window to reach.
  const live = useCallback((): AgentBridgePort => explicitBridge ?? window.bridge, [explicitBridge]);
  const mountedRef = useRef(true);
  const actionRequestRef = useRef<symbol | null>(null);
  const sendRequestRef = useRef<symbol | null>(null);
  const currentTaskId = useRef(taskId);
  currentTaskId.current = taskId;
  const projectionRevisionRef = useRef(0);
  const submissionRef = useRef<DraftSubmissionTracker | null>(null);
  if (submissionRef.current === null) submissionRef.current = createDraftSubmissionTracker();
  const submissions = submissionRef.current;
  const addInput = (text: string, attachments: AgentAttachmentDto[]) => {
    const draft = stateRef.current;
    // A picture a web page attached is refused here, as the image button refuses one, when the task's model can't read it.
    if (attachments.length > 0 && !acceptsPictures(draft) && splitPages(text).pages.some(page => page.kind === 'picture')) {
      for (const attachment of attachments) void live().removeAgentAttachment(taskId, workspaceId, attachment.id).catch(() => {});
      dispatch({ type: 'notice/changed', notice: 'This task\'s model can\'t read pictures, so nothing was added. Pick a model that can, or describe what you see.' });
      return;
    }
    const message = addToDraft(composer.read(), text);
    // Like any action, what arrives replaces the last notice, such as a page picture refused just before.
    dispatch({ type: 'notice/changed', notice: null });
    submissions.draftChanged(taskId, message, [...draft.attachments, ...attachments].map(attachment => attachment.id));
    composer.write(message);
    dispatch({ type: 'attachments/added', attachments });
    takesKeyboard.current = taskId;
  };
  usePreparedAgentInput(taskId, addInput);
  // An uncertain message can turn up in the log after all. Then nothing is being checked any more, and its words leave the box they came
  // back to, so they are not sent twice. Words that were changed meanwhile are another message.
  const uncertain = useRef<PendingMessage | null>(null);
  useEffect(() => {
    const message = uncertain.current;
    uncertain.current = state.pendingMessage?.unconfirmed === true ? state.pendingMessage : null;
    if (message === null || state.pendingMessage !== null || !wordsArrived(message, state.events)) return;
    if (stateRef.current.notice === CHECKING_ACCEPTANCE) dispatch({ type: 'notice/changed', notice: null });
    const rest = behindMessage(composer.read(), message.text);
    if (rest === null) return;
    composer.write(rest);
    message.attachments.forEach(({ id }) => dispatch({ type: 'attachments/removed', attachmentId: id }));
  }, [composer, state.events, state.pendingMessage]);
  const inlineSending = useRef(false);
  const ciSending = useRef(false);
  const ciRequest = useRef<{ runId: string; message: string; key: string; expectedTurnId?: string } | null>(null);

  useLayoutEffect(() => {
    const input = composerRef.current, asked = takesKeyboard.current;
    if (asked === null || input === null || input.disabled) return;
    takesKeyboard.current = null;
    // Someone who writes somewhere else by then keeps it there.
    const held = document.activeElement;
    if (asked !== taskId || (document.hasFocus() && held !== input && held?.matches(':is(input, textarea, [contenteditable]):not([inert] *)') === true)) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });

  useEffect(() => {
    mountedRef.current = true;
    setHistoryLoading(false);
    // A hidden page comes back here keeping its state: a send the cleanup below orphaned no longer owns the composer,
    // and the reloaded history shows whatever it delivered.
    if (stateRef.current.sending) dispatch({ type: 'composer/sending', sending: false });
    if (stateRef.current.pendingMessage !== null) dispatch({ type: 'message/cleared' });
    const projectionRevision = projectionRevisionRef;
    return () => {
      mountedRef.current = false;
      historyRequestRef.current = null;
      actionRequestRef.current = null;
      sendRequestRef.current = null;
      projectionRevision.current++;
    };
  }, [taskId, workspaceId]);

  /** Reads one coherent server projection; a later request or mutation invalidates its result. */
  const refreshProjection = useCallback(async (turnId: string | null) => {
    const projectionRevision = ++projectionRevisionRef.current;
    const [task, turn, queue] = await Promise.all([
      live().getAgentTask(taskId, workspaceId),
      turnId === null ? Promise.resolve(null) : live().getAgentTurn(turnId),
      live().listAgentQueue(taskId, workspaceId),
    ]);
    if (!mountedRef.current || currentTaskId.current !== taskId || projectionRevision !== projectionRevisionRef.current) return;
    dispatch({ type: 'task/loaded', task });
    if (turn !== null) dispatch({ type: 'turn/changed', turn });
    dispatch({ type: 'queue/loaded', queue });
  }, [live, taskId, workspaceId]);

  /** Makes an accepted mutation authoritative immediately, even if an older read is still open. */
  const applyQueuedInput = useCallback((input: AgentQueuedInputDto) => {
    projectionRevisionRef.current++;
    dispatch({ type: 'queue/upserted', input });
  }, []);

  const removeQueuedInput = useCallback((queuedInputId: string) => {
    projectionRevisionRef.current++;
    dispatch({ type: 'queue/removed', queuedInputId });
  }, []);

  /** Task versions reject stale reads without discarding an unrelated queue refresh. */
  const applyTask = useCallback((task: AgentTaskDto) => {
    dispatch({ type: 'task/loaded', task });
  }, []);

  const applyTurn = useCallback((turn: AgentTurnDto) => {
    projectionRevisionRef.current++;
    dispatch({ type: 'turn/changed', turn });
  }, []);

  const taskKeyLane = isDeepSeekKeyLane(state.task?.laneId ?? '');
  const automationEligible = state.task?.interactive === true;
  // Nothing is read while the stream is down, and everything again once it is back.
  const online = state.connection !== 'reconnecting';
  const defaultsRead = useBackgroundRead(automationEligible && online, taskId, async current => {
    const defaults = await live().getDevelopmentAutomation();
    if (current()) setAutomationDefaults(defaults);
  });
  const automationSelection = state.task?.defaults.developmentAutomation ?? automationDefaults;
  const automationBlocked = automationEligible && automationSelection === null;
  const submissionAutomation = automationEligible && automationSelection !== null ? automationSelection : undefined;

  const taskLaneId = state.task?.laneId ?? null;
  // Gives up only when the task itself can't be followed; Try again starts over and waits for how that ends.
  const [stream, setStream] = useState({ settled: () => {} });
  const reconnect = () => new Promise<void>(settled => { setStream({ settled }); });
  useEffect(() => {
    // A link can leave several tasks underneath it. Stop their streams without unmounting drafts or interrupting a send.
    if (covered) return;
    let active = true;
    const session = startAgentTaskSession(live(), taskId, workspaceId, action => {
      if (action.type === 'history/loaded') setHistoryFailure(current => current?.direction === 'latest' ? null : current);
      dispatch(action);
    }, () => active, () => historyAfter(stateRef.current) === null);
    void session.then(stream.settled, stream.settled);
    return () => {
      active = false;
      stream.settled();
      void session.then((stop) => stop(), () => {});
    };
  }, [covered, live, stream, taskId, workspaceId]);

  /** The part of the log that could not be read. The end heals with the next live read; an older or a newer part waits for its reader. */
  const [historyFailure, setHistoryFailure] = useState<{ why: string; direction: 'older' | 'newer' | 'latest' } | null>(null);
  const loadHistory = async (direction: 'older' | 'newer' | 'latest'): Promise<void> => {
    if (historyRequestRef.current !== null && direction !== 'latest') return;
    const current = stateRef.current;
    const before = direction === 'older' ? historyBefore(current) : null;
    const after = direction === 'newer' ? historyAfter(current) : null;
    if ((direction === 'older' && before === null) || (direction === 'newer' && after === null)) return;
    const request = Symbol();
    historyRequestRef.current = request;
    const isCurrent = () => mountedRef.current && historyRequestRef.current === request;
    setHistoryLoading(true);
    setHistoryFailure(null);
    followingHistory.current = direction === 'latest';
    try {
      const history = direction === 'latest'
        ? await readRecentAgentHistory(live(), taskId)
        : { page: await live().readAgentHistory(taskId, before ?? undefined, after ?? undefined) };
      if (isCurrent()) dispatch({ type: 'history/loaded', ...history, direction });
    }
    catch (failure) {
      if (isCurrent()) setHistoryFailure({ why: errorMessage(failure), direction });
    }
    finally {
      if (isCurrent()) {
        historyRequestRef.current = null;
        setHistoryLoading(false);
      }
    }
  };

  const authenticationTurnId = state.turn?.failureKind === 'AUTHENTICATION_REQUIRED'
    ? state.turn.id
    : null;
  useEffect(() => {
    setProviderStatusTurnId(null);
  }, [authenticationTurnId, taskLaneId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const catalog = await live().getModelSettings(workspaceId);
      if (!active) return;
      const lane = catalog.providers.find((candidate) => candidate.id === taskLaneId);
      setModels(lane?.models ?? []);
      setProvider(lane?.label ?? (taskKeyLane ? 'DeepSeek' : ''));
      setKeyRemoved(lane === undefined && taskKeyLane);
      if (lane !== undefined) {
        dispatch({ type: 'capabilities/loaded', capabilities: lane.capabilities });
        setProviderStatus({
          laneId: lane.id,
          readiness: lane.readiness,
          version: lane.version,
          diagnostic: lane.diagnostic,
          capabilities: lane.capabilities,
          signInCommand: lane.signInCommand,
        });
      }
      else setProviderStatus(null);
    })().catch(() => { /* the composer then shows no catalog, which the list already explains */ });
    return () => { active = false; };
  }, [live, taskId, taskKeyLane, taskLaneId, workspaceId]);

  // Each message shows the settings its turn ran with, which only the durable turn records.
  const unloaded = unloadedTurnIds(state).join(',');
  // After a failed read the messages show as sent rather than staying hidden.
  const [failedTurns, setFailedTurns] = useState('');
  const turnsRead = useBackgroundRead(unloaded !== '' && online, unloaded, async current => {
    const turns = await Promise.all(unloaded.split(',').map((turnId) => live().getAgentTurn(turnId)))
      .catch((failure: unknown) => { setFailedTurns(unloaded); throw failure; });
    if (current()) turns.forEach((turn) => dispatch({ type: 'turn/loaded', turn }));
  });

  // Lifecycle and root-plan updates change durable task/turn facts, including the plan retained
  // beyond the transcript window, so each triggers a re-read.
  const { lifecycleEpoch } = state;
  const latestTurnId = state.task?.mutationClaim?.kind === 'TURN' ? state.task.mutationClaim.ownerId : state.latestTurnId;
  // Read again when the page comes back, too; until then what was open stays open, with its half-written answer.
  const pendingApprovals = useMemo(() => readApprovals?.turnId !== latestTurnId ? null
    : readApprovals.open.filter(({ approvalId }) => !answered.has(approvalId)), [answered, latestTurnId, readApprovals]);
  const repository = workspace === undefined ? null : `${workspace.monitoredOwner}/${workspace.monitoredRepo}`;
  const viewedItem = useRef<AttentionItem | null>(null);
  if (viewedItem.current !== null
    && (viewedItem.current.task?.dto.id !== taskId || viewedItem.current.workspaceId !== workspaceId)) viewedItem.current = null;
  if (state.task?.id === taskId && state.task.workspaceId === workspaceId && state.connection === 'open'
    && (latestTurnId === null || (state.turn?.id === latestTurnId && pendingApprovals !== null))) {
    // A transient reload must not end the visit or forget the activity already shown.
    viewedItem.current = taskAttentionItem(state.task, {
      lastMessage: null,
      latestTurn: state.turn,
      pendingApproval: pendingApprovals?.reduce<AgentPendingApprovalDto | null>((latest, approval) =>
        latest === null || approval.occurredAt > latest.occurredAt ? approval : latest, null) ?? null,
    }, {
      id: workspaceId,
      name: workspace?.name ?? '',
      repository: repository ?? '',
    });
  }
  const { status: attentionStatus, onAction: attentionAction } = useAttentionVisit(viewedItem.current);
  const facts = `${taskId} ${latestTurnId} ${lifecycleEpoch}`;
  const projectionRead = useBackgroundRead(!covered && online, facts, () => refreshProjection(latestTurnId));

  const approvalsRead = useBackgroundRead(!covered && online && latestTurnId !== null, `${facts} ${approvalReads}`, async current => {
    if (latestTurnId === null) return;
    const open = await live().readAgentPendingApprovals(taskId, latestTurnId);
    if (current()) setReadApprovals({ turnId: latestTurnId, open });
  });

  // Any ordinary turn can publish a PR, including a turn started outside the PR panel.
  const taskLoaded = state.task !== null;
  const pullRequestTurnId = state.turn?.id ?? null;
  const pullRequestTurnEndedAt = state.turn?.endedAt ?? null;
  const pullRequestTurnKnown = latestTurnId === null || latestTurnId === pullRequestTurnId;
  const taskPr = taskPullRequest(pullRequests, state.task?.pullRequest?.number);
  const panelTab: PanelTab = chosenPanelTab ?? (taskPr !== null ? 'pr' : 'changes');
  if (panelTab !== 'agents' && panelTab !== 'discussions') coveredTab.current = panelTab;
  // A task whose branch already has a pull request opens on it; from the first deliberate
  // open or close the panel is the user's, until they leave the task.
  const panelOpen = panelChoice ?? taskPr !== null;
  const canRefreshPullRequests = taskLoaded && state.connection === 'open' && pullRequestTurnKnown && !running;
  // A turn can change files through its shell, which no event names, so Git is asked again as each one ends until it finds some.
  // A checkout it does not answer for counts as changed, so its Changes view stays in reach.
  const [hasChanges, setHasChanges] = useState(false);
  const changesUnknown = taskLoaded && taskPr === null && !hasChanges;
  useEffect(() => {
    if (!changesUnknown) return;
    let active = true;
    const answer = (found: Record<string, AgentTaskChangesDto>) => {
      const changes = found[taskId];
      if (active) setHasChanges(changes === undefined || changes.uncommitted || changes.commits > 0);
    };
    void live().listAgentTaskChanges(workspaceId, [taskId]).then(answer, () => answer({}));
    return () => { active = false; };
  }, [changesUnknown, live, pullRequestTurnEndedAt, taskId, workspaceId]);
  const continuationUnfinished = state.task?.developmentContinuationUnfinished ?? false;
  const ciLive = state.task?.developmentCi != null && state.task.developmentCi.status !== 'FINISHED';
  const pollContinuation = (continuationUnfinished || ciLive) && state.task?.state === 'OPEN';
  const readCi = useRef(async () => {});
  useEffect(() => {
    if (!pollContinuation) { setCiApprovalState(null); setCiFailure(null); return; }
    if (covered) return;
    let active = true, misses = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = readCi.current = async () => {
      clearTimeout(timer);
      let title = 'Couldn’t refresh CI activity';
      try {
        const task = await live().getAgentTask(taskId, workspaceId);
        if (!active) return;
        dispatch({ type: 'task/loaded', task });
        if (task.state !== 'OPEN' || (!task.developmentContinuationUnfinished && (task.developmentCi == null || task.developmentCi.status === 'FINISHED'))) {
          setCiApprovalState(null);
          setCiFailure(null);
          return;
        }
        const ci = task.developmentCi;
        if (ci?.status === 'ACTIVE' && ci.agentTaskId !== null) {
          title = 'Couldn’t check whether CI Autofix asks you something';
          const run = await live().getCiAutofixRun(ci.runId);
          if (run.id !== ci.runId || run.parentTaskId !== taskId || run.workspaceId !== workspaceId || run.agentTaskId !== ci.agentTaskId) {
            throw new Error('CI run no longer belongs to this task');
          }
          const approvals = run.currentTurnId === null ? [] : await live().readAgentPendingApprovals(ci.agentTaskId, run.currentTurnId);
          if (active) setCiApprovalState({ runId: ci.runId, approvals });
        } else setCiApprovalState(null);
        misses = 0;
        if (active) setCiFailure(null);
      } catch (failure) {
        // The next read comes in five seconds, so one that fails says nothing yet.
        if (active && ++misses > 2) setCiFailure({ title, why: failureText(failure) });
      }
      if (active) timer = setTimeout(() => { void read(); }, 5000);
    };
    timer = setTimeout(() => { void read(); }, 5000);
    return () => { active = false; clearTimeout(timer); };
  }, [covered, live, taskId, workspaceId, pollContinuation]);
  const [ciStopping, setCiStopping] = useState(false);
  const stopCi = async (): Promise<void> => {
    const ci = stateRef.current.task?.developmentCi;
    if (ci == null || ci.status === 'FINISHED') return;
    setCiStopping(true);
    try {
      await live().cancelCiAutofixRun(ci.runId);
      const task = await live().getAgentTask(taskId, workspaceId);
      if (!mountedRef.current) return;
      dispatch({ type: 'task/loaded', task });
    } catch (failure) {
      if (mountedRef.current) dispatch({ type: 'notice/changed', notice: `Could not stop CI Autofix. ${failureText(failure)}` });
    } finally {
      if (mountedRef.current) setCiStopping(false);
    }
  };
  const cancelAutoMerge = useCallback(() => {
    live().cancelAgentAutoMerge(taskId, workspaceId)
      .then(task => { if (mountedRef.current) dispatch({ type: 'task/loaded', task }); })
      .catch(failure => { if (mountedRef.current) dispatch({ type: 'notice/changed', notice: `Could not stop auto-merge. ${failureText(failure)}` }); });
  }, [live, taskId, workspaceId]);
  // Review fixes and merges move in the background, so a task that uses them reads its status again every half minute.
  const pollDelivery = !covered && !pollContinuation && state.task?.state === 'OPEN' && automationSelection !== null
    && includesLevel(automationSelection.level, 'REVIEW_FIX');
  useEffect(() => {
    if (!pollDelivery) return;
    const timer = setInterval(() => {
      live().getAgentTask(taskId, workspaceId).then(task => { if (mountedRef.current) dispatch({ type: 'task/loaded', task }); }).catch(() => {});
    }, 30_000);
    return () => clearInterval(timer);
  }, [live, taskId, workspaceId, pollDelivery]);
  useEffect(() => {
    if (!taskLoaded) return;
    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const asked = pullRequestRefresh !== pullRequestRefreshSeen.current;
    pullRequestRefreshSeen.current = pullRequestRefresh;
    // Counts the pull request a previous lookup put on screen, so an unreachable backend stays quiet too.
    let shown = pullRequestsShown.current;
    setPullRequestLoading(true);
    const lookup = async (): Promise<void> => {
      const cached = await live().listAgentTaskPullRequests(taskId, workspaceId);
      if (!active) return;
      setPullRequests(cached);
      shown = cached.length > 0;
      // Saved associations are visible during a turn; remote discovery waits for it to settle.
      if (!canRefreshPullRequests) return;
      const found = await live().listAgentTaskPullRequests(taskId, workspaceId, true);
      if (active) {
        setPullRequests(found);
        setPullRequestError(null);
      }
    };
    void lookup()
      .catch((failure: unknown) => {
        if (!active) return;
        // A check nobody asked for stays quiet while the pull request is on screen, and one GitHub
        // paused for its rate limit runs again once the pause ends.
        if (asked || !shown) setPullRequestError(errorMessage(failure));
        const retryAt = gitHubRetryAt(failure);
        if (retryAt !== null) retry = setTimeout(() => setPullRequestRetry(value => value + 1), Math.max(0, retryAt - Date.now()) + 1_000);
      })
      .finally(() => {
        if (!active) return;
        pullRequestChecked.current = true;
        setPullRequestLoading(false);
      });
    return () => {
      active = false;
      clearTimeout(retry);
    };
  }, [live, taskLoaded, canRefreshPullRequests, pullRequestTurnId, pullRequestTurnEndedAt, pullRequestRefresh, pullRequestRetry, taskId, workspaceId,
    continuationUnfinished]);

  // The panel reads the pull request itself, so the detail and its diff are read here rather
  // than by the body, which stays a pure function of the state a test can hand it.
  // Every panel tab keeps the shared PR toolbar's permissions and status current.
  const detailSource = usePullRequestDetail(taskPr, {
    active: panelOpen,
    onDetail: () => { pullRequestChanges.retryFailedRead(); },
    onStatus: () => { pullRequestChanges.retryFailedRead(); },
  });
  const diffRevision = pullRequestDiffRevision(detailSource.detail, taskPr?.headPushedAt);
  const pullRequestChanges = usePullRequestChanges(taskPr, {
    active: panelOpen && (panelTab === 'files' || panelTab === 'changes'),
    revision: diffRevision,
  });
  const pendingReview = usePendingReviewComments(taskPr);
  const pullRequestDetail = {
    ...detailSource,
    refresh: async () => {
      const [unread] = await Promise.all([detailSource.refresh(), pendingReview.refresh()]);
      const unreadChanges = currentReviewKey.current === reviewKey ? await pullRequestChanges.refresh() : null;
      return unread ?? unreadChanges;
    },
  };
  const reviewKey = taskPr === null ? null : `${taskPr.repo.toLowerCase()}#${taskPr.number}`;
  const currentReviewKey = useRef(reviewKey);
  currentReviewKey.current = reviewKey;

  /** Runs one bridge command, surfacing its failure in the notice strip instead of losing it. */
  const run = useCallback(async (action: (current: () => boolean) => Promise<void>, requestRef = actionRequestRef) => {
    const request = Symbol();
    requestRef.current = request;
    projectionRevisionRef.current++;
    const current = () => mountedRef.current && currentTaskId.current === taskId && requestRef.current === request;
    dispatch({ type: 'notice/changed', notice: null });
    try {
      await action(current);
    }
    catch (failure) {
      if (!current()) return;
      dispatch({ type: 'notice/changed', notice: unconfirmedRequest(failure) ? CHECKING_ACCEPTANCE : failureText(failure) });
      // Another window or a background worktree operation can change durable task facts. Re-read them while
      // keeping the draft and its retry identity intact, so the next deliberate action can use
      // the newly observed version instead of conflicting forever.
      try {
        await refreshProjection(stateRef.current.latestTurnId);
      }
      catch {
        // The command's original failure is the useful notice; the live stream can reconnect the
        // projection later if this best-effort read also failed.
      }
    }
    finally {
      if (requestRef.current === request) requestRef.current = null;
    }
  }, [refreshProjection, taskId]);

  const refreshProviderStatus = useCallback(async (): Promise<AgentProviderStatus | null> => {
    const laneId = stateRef.current.task?.laneId;
    if (laneId === undefined) return null;
    const observedTurn = stateRef.current.turn;
    const observedAuthenticationTurnId = observedTurn?.failureKind === 'AUTHENTICATION_REQUIRED'
      ? observedTurn.id
      : null;
    const statuses = await live().refreshAgentProviderReadiness();
    const status = statuses.find((candidate) => candidate.laneId === laneId);
    if (status === undefined && isDeepSeekKeyLane(laneId)) {
      setKeyRemoved(true);
      setProviderStatus(null);
      setProviderStatusTurnId(null);
      return null;
    }
    if (status === undefined) throw new Error(`${laneLabel(laneId)} readiness was not returned`);
    setKeyRemoved(false);
    setProviderStatus(status);
    const currentTurn = stateRef.current.turn;
    setProviderStatusTurnId(currentTurn?.failureKind === 'AUTHENTICATION_REQUIRED'
      && currentTurn.id === observedAuthenticationTurnId
      ? currentTurn.id
      : null);
    dispatch({ type: 'capabilities/loaded', capabilities: status.capabilities });
    return status;
  }, [live]);

  const recordProviderUnavailable = useCallback((failure: unknown): boolean => {
    const unavailable = agentProviderUnavailableFrom(failure);
    if (unavailable === null) return false;
    setProviderStatus((current) => providerStatusFromUnavailable(
      unavailable,
      current,
      stateRef.current.capabilities ?? NO_AGENT_CAPABILITIES,
    ));
    setProviderStatusTurnId(null);
    if (isDeepSeekKeyLane(unavailable.laneId)) {
      void live().getModelSettings(workspaceId).then(catalog => {
        if (mountedRef.current) setKeyRemoved(!catalog.providers.some(provider => provider.id === unavailable.laneId));
      }).catch(() => {});
    }
    return true;
  }, [live, workspaceId]);

  const selectModel = (model: string, effort: string | null, serviceTier: string | null) => run(async () => {
    const task = state.task;
    if (task === null) return;
    // The response carries the bumped version; keeping the old one conflicts on the next change.
    const updated = await live().updateAgentTaskDefaults(taskId, workspaceId, task.version, {
      model,
      effort,
      serviceTier,
      permissionPolicy: task.defaults.permissionPolicy,
      developmentAutomation: task.defaults.developmentAutomation,
    });
    attentionAction('update');
    applyTask(updated);
  });

  const rename = (title: string) => run(async () => {
    const task = state.task;
    if (task === null) return;
    applyTask(await live().renameAgentTask(taskId, workspaceId, task.version, title));
    attentionAction('update');
  });

  const archive = (archived: boolean) => run(async () => {
    const task = state.task;
    if (task === null) return;
    applyTask(await live().archiveAgentTask(taskId, workspaceId, task.version, archived));
    attentionAction('update');
  });

  const startTurn = useCallback(async (message: string, typed: string | null, attachments: string[], idempotencyKey: string, expectedTaskVersion: number, current: () => boolean, developmentAutomation?: DevelopmentAutomationDto) => {
    try {
      const turn = await live().startAgentTurn({
        taskId,
        message,
        typed,
        expectedTaskVersion,
        developmentAutomation,
        idempotencyKey,
        attachments,
      });
      submissions.settled(idempotencyKey);
      if (!current()) return turn;
      attentionAction('prompt');
      applyTurn(turn);
      try {
        // Starting also bumps the task version. Keep the composer busy until that authoritative
        // version is adopted, otherwise an immediate Run next would submit the pre-start version.
        await refreshProjection(turn.id);
      }
      catch {
        // The accepted turn is still authoritative; lifecycle replay can repair this projection.
      }
      return turn;
    }
    catch (failure) {
      if (current()) recordProviderUnavailable(failure);
      throw failure;
    }
  }, [applyTurn, attentionAction, live, recordProviderUnavailable, refreshProjection, submissions, taskId]);

  /** One message is on its way at a time, so a repeated Enter before React commits cannot replace the request whose answer we await. */
  const runSend = (action: (current: () => boolean) => Promise<void>): Promise<void> =>
    // The request has a ref of its own: a rename or another task action must not take ownership of its draft and cleanup.
    sendRequestRef.current === null ? run(action, sendRequestRef) : Promise.resolve();

  /** Puts words and pictures back in the box, above what was written since. A page that has gone meanwhile hands them to the next one. */
  const giveBack = (words: string, attachments: AgentAttachmentDto[]): void => {
    if (!mountedRef.current || currentTaskId.current !== taskId) { prepareAgentInput(taskId, words, attachments); return; }
    composer.write(addToDraft(words, composer.read()));
    dispatch({ type: 'attachments/added', attachments });
  };

  /** Takes the draft out of the box, which keeps the keyboard. What it returns gives it back. */
  const takeDraft = (): (() => void) => {
    const words = composer.read().trim(), { attachments } = stateRef.current;
    composer.write('');
    composerRef.current?.focus();
    dispatch({ type: 'attachments/cleared' });
    return () => giveBack(words, attachments);
  };

  /**
   * Sends what the box holds, whichever of its three buttons did it. The message shows where it goes at the click, as local progress its
   * durable copy replaces; a development turn's request can return seconds after that. What did not get through comes back to the box.
   */
  const deliver = (delivery: PendingMessage['delivery'],
    submit: (message: string, idempotencyKey: string, attachments: string[], current: () => boolean) => Promise<void>): Promise<void> => runSend(async current => {
    const message = composer.read().trim(), { attachments } = stateRef.current, ids = attachments.map(attachment => attachment.id);
    const idempotencyKey = submissions.keyFor('send', taskId, taskId, message, ids);
    const restore = takeDraft();
    dispatch({ type: 'message/sent', text: message, attachments, delivery });
    dispatch({ type: 'composer/sending', sending: true, starting: delivery === 'TURN' });
    try {
      await submit(message, idempotencyKey, ids, current);
      submissions.settled(idempotencyKey);
    }
    catch (failure) {
      const unconfirmed = unconfirmedRequest(failure);
      // Sent before under this key, such as a Send whose answer was lost, so the draft is done; the notice says why nothing new was sent.
      if (alreadySent(failure)) submissions.settled(idempotencyKey);
      // A draft that comes back unchanged keeps its key for a retry. On another page it is a new message, so only one known unsent goes there.
      else if (current() || !unconfirmed) restore();
      if (current()) dispatch({ type: unconfirmed && delivery !== 'QUEUE' ? 'message/unconfirmed' : 'message/cleared' });
      throw failure;
    }
    finally {
      if (current()) dispatch({ type: 'composer/sending', sending: false });
    }
  });

  const sendToCi = (ciText: string): Promise<void> => runSend(async current => {
    const draft = stateRef.current, ci = draft.task?.developmentCi;
    if (ci == null || ciSending.current || attachmentPendingRef.current || confirmation !== null || confirming || ciFailure !== null
      || ciMessageUnavailable(draft, ciText) !== null) return;
    ciSending.current = true;
    dispatch({ type: 'composer/sending', sending: true });
    if (ciRequest.current?.runId !== ci.runId || ciRequest.current.message !== ciText) {
      ciRequest.current = { runId: ci.runId, message: ciText, key: crypto.randomUUID(),
        expectedTurnId: ci.status === 'ACTIVE' ? ci.currentTurnId ?? undefined : undefined };
    }
    const restore = takeDraft();
    try {
      // Retain both the delivery key and target on retry, even if polling shows a later repair turn.
      const result = await live().sendCiAutofixMessage(ci.runId, ciText, ciRequest.current.key, ciRequest.current.expectedTurnId);
      if (!current()) return;
      if (result.id !== ci.runId || result.parentTaskId !== taskId || result.workspaceId !== workspaceId) {
        throw new Error('CI run does not belong to this development task');
      }
      attentionAction('prompt');
      ciRequest.current = null;
      try { await refreshProjection(stateRef.current.latestTurnId); }
      catch { /* The CI service accepted the message; task polling will refresh its activity. */ }
    }
    catch (failure) {
      restore();
      throw failure;
    }
    finally {
      ciSending.current = false;
      if (current()) dispatch({ type: 'composer/sending', sending: false });
    }
  });

  const send = (): Promise<void> => {
    const { task, latestTurnId: shownTurnId } = stateRef.current, ciText = ciMessage(composer.read());
    if (ciText !== null) return sendToCi(ciText);
    if (task === null || attachmentPendingRef.current || automationBlocked || !canSend(stateRef.current, composer.read())) return Promise.resolve();
    return deliver('TURN', async (message, idempotencyKey, attachments, current) => {
      const turn = await startTurn(message, splitPages(message).words, attachments, idempotencyKey, task.version, current, submissionAutomation);
      // A retried key answered with the earlier attempt, which never reached the agent; the next Send is a new message.
      if (turn.state === 'FAILED' && turn.knownUnsent) throw new Error(`Not sent: ${turn.terminalReason ?? 'the agent did not start'}`);
      // A retried key answers with the turn it already started, whose durable message is already shown.
      if (current() && turn.id === shownTurnId) dispatch({ type: 'message/cleared' });
    });
  };

  const steer = (): Promise<void> => {
    const { turn } = stateRef.current;
    if (turn === null || attachmentPendingRef.current || ciMessage(composer.read()) !== null || !canSteer(stateRef.current, composer.read())) return Promise.resolve();
    return deliver('STEER', async (message, idempotencyKey, attachments) => {
      const delivery = await live().steerAgentTurn({ turnId: turn.id, message, typed: splitPages(message).words, idempotencyKey, attachments });
      const notice = steerNotice(delivery);
      if (notice === null) { attentionAction('prompt'); return; }
      // That was the last word on this key, so the same words are a new message.
      submissions.settled(idempotencyKey);
      throw new Error(notice);
    });
  };

  const queueNext = (): Promise<void> => {
    const { task } = stateRef.current;
    if (task === null || attachmentPendingRef.current || automationBlocked || ciMessage(composer.read()) !== null
      || !canQueue(stateRef.current, composer.read())) return Promise.resolve();
    return deliver('QUEUE', async (message, idempotencyKey, attachments, current) => {
      const queued = await live().queueAgentInput({
        taskId,
        workspaceId,
        message,
        typed: splitPages(message).words,
        expectedVersion: task.version,
        developmentAutomation: submissionAutomation,
        idempotencyKey,
        attachments,
      });
      attentionAction('prompt', 1, taskAttentionAfterQueue(viewedItem.current, queued));
      if (!current()) return;
      applyQueuedInput(queued);
      dispatch({ type: 'message/cleared' });
      // The write moved the task version; one ordered refresh adopts it and reconciles auto-start.
      try { await refreshProjection(stateRef.current.latestTurnId); }
      catch { /* The message is queued either way. */ }
    });
  };

  const taskCommentDisabled = state.task?.state !== 'OPEN' ? 'This task is closed.'
    : state.task?.developmentContinuationUnfinished ? 'Wait for the current follow-up to finish.'
    : state.connection !== 'open' ? 'Reconnect to the task before replying.'
    : state.sending ? 'Wait for the current submission to finish.'
    : !['idle', 'running'].includes(runtimeStatus(state)) ? 'Wait until this task can accept another message.' : null;
  const agentCommentDisabled = taskPr === null || taskPr.state === 'merged' || taskPr.state === 'closed'
    ? 'Code feedback requires an open pull request.' : taskCommentDisabled;
  const localReview = useLocalReviewThreads({ taskId, workspaceId }, {
    active: !covered && state.task?.interactive === true,
    bridge: explicitBridge,
    disabledReason: agentCommentDisabled,
    learningDisabledReason: taskCommentDisabled,
    onDispatch: async () => { attentionAction('prompt'); await refreshProjection(stateRef.current.latestTurnId); },
  });
  const discussions = useTaskDiscussions(
    state.task?.interactive === true ? { taskId, workspaceId } : null,
    {
      active: !covered && state.task?.interactive === true,
      bridge: explicitBridge,
      // A discussion is private and never reaches the provider, so a closed pull request is nothing to it.
      // What stops it is the task releasing the files the agent would read.
      disabledReason: state.task?.checkoutRemovedAt == null ? null
        : 'This task released its files, so its discussions are read-only.',
    });
  const createLocalReview = localReview.create;
  const sendAgentComment = useCallback(async (comment: DiffAgentComment) => {
    const task = stateRef.current.task;
    if (inlineSending.current) throw new Error('A code comment is already being sent.');
    if (task === null || task.state !== 'OPEN' || task.interactive !== true) throw new Error('Open a development task to send code feedback.');
    // A missing, merged or closed pull request is already the disabled reason.
    if (taskPr === null || agentCommentDisabled !== null || attachmentPendingRef.current) throw new Error(agentCommentDisabled ?? 'Wait for the attachment to finish.');
    inlineSending.current = true;
    dispatch({ type: 'composer/sending', sending: true, starting: true });
    try {
      await createLocalReview(comment, { taskId, workspaceId, repo: taskPr.repo, number: taskPr.number, expectedTaskVersion: task.version });
    }
    catch (failure) {
      recordProviderUnavailable(failure);
      await refreshProjection(stateRef.current.latestTurnId).catch(() => {});
      throw failure;
    }
    finally {
      inlineSending.current = false;
      dispatch({ type: 'composer/sending', sending: false });
    }
  }, [agentCommentDisabled, createLocalReview, recordProviderUnavailable, refreshProjection, taskId, taskPr, workspaceId]);

  const fixKeys = useRef(new Map<string, string>());
  const fixComment = useCallback(async (comment: FixableComment) => {
    const message = commentFixPrompt(comment);
    await requestTaskFix(live(), fixKeys.current, message, taskId, workspaceId, message, commentFixInstructions.trim());
    attentionAction('prompt');
    await refreshProjection(stateRef.current.latestTurnId).catch(() => {});
    return 'sent' as const;
  }, [attentionAction, live, refreshProjection, taskId, workspaceId]);

  /** Gives back what a queued message held, with its settings. */
  const takeBack = async (queuedInputId: string, draft: AgentQueuedInputDraftDto): Promise<void> => {
    const { attachments, latestTurnId: turnId } = stateRef.current;
    removeQueuedInput(queuedInputId);
    giveBack(messageDraft(draft.message, draft.typed), draft.attachments);
    attentionAction('update');
    submissions.draftChanged(taskId, composer.read(), [...attachments, ...draft.attachments].map(attachment => attachment.id));
    const { model, effort, serviceTier, permissionPolicy, developmentAutomation } = draft.settings;
    const defaults = { model, effort, serviceTier, permissionPolicy, developmentAutomation };
    const task = await live().getAgentTask(taskId, workspaceId);
    if (task.defaults.model !== model || task.defaults.effort !== effort || (task.defaults.serviceTier ?? null) !== (serviceTier ?? null)
      || task.defaults.permissionPolicy !== permissionPolicy || JSON.stringify(task.defaults.developmentAutomation) !== JSON.stringify(developmentAutomation)) {
      applyTask(await live().updateAgentTaskDefaults(taskId, workspaceId, task.version, defaults));
    }
    await refreshProjection(turnId);
  };

  /** The rows removed here. They leave at the click, and come back only if the removal fails. */
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  /** Those that can still come back, each with an offer of its own. */
  const [removed, setRemoved] = useState<{ id: string; done: Promise<unknown> }[]>([]);
  const withdraw = (queuedInputId: string) => setRemoved(current => current.filter(({ id }) => id !== queuedInputId));
  /** Several can go or come back at once, so each has a request of its own and says itself what went wrong. */
  const removeQueued = (queuedInputId: string) => run(async () => {
    const row = stateRef.current.queue.find(({ id }) => id === queuedInputId);
    const done = live().removeAgentQueuedInput(taskId, workspaceId, queuedInputId);
    setGone(current => new Set(current).add(queuedInputId));
    // One that may have reached the agent is given up for good.
    if (row?.state !== 'UNCERTAIN') setRemoved(current => [...current, { id: queuedInputId, done }]);
    composerRef.current?.focus();
    try { await done; }
    catch (failure) {
      setGone(current => new Set([...current].filter(id => id !== queuedInputId)));
      withdraw(queuedInputId);
      throw failure;
    }
    attentionAction('update');
    removeQueuedInput(queuedInputId);
    await refreshProjection(stateRef.current.latestTurnId);
  }, { current: null });

  const undoRemove = (message: typeof removed[number]) => run(async () => {
    takesKeyboard.current = taskId;
    withdraw(message.id);
    await message.done;
    await takeBack(message.id, await live().editAgentQueuedInput(taskId, workspaceId, message.id).catch((failure: unknown) => {
      setRemoved(current => [...current, message]);
      throw failure;
    }));
  }, { current: null });

  const editQueued = (queuedInputId: string) => run(async () => {
    const current = stateRef.current;
    const input = current.queue.find(input => input.id === queuedInputId);
    if (editingQueuedRef.current || current.sending || attachmentPendingRef.current || composer.read() !== '' || current.attachments.length > 0
      || current.task === null || input === undefined || input.turnId !== null || !['QUEUED', 'PAUSED'].includes(input.state)) return;
    editingQueuedRef.current = true;
    dispatch({ type: 'composer/sending', sending: true });
    try { await takeBack(queuedInputId, await live().editAgentQueuedInput(taskId, workspaceId, queuedInputId)); }
    finally {
      editingQueuedRef.current = false;
      takesKeyboard.current = taskId;
      dispatch({ type: 'composer/sending', sending: false });
    }
  });

  const steerQueued = (queuedInputId: string) => run(async () => {
    const current = stateRef.current;
    const input = current.queue.find(input => input.id === queuedInputId);
    if (input === undefined || input.turnId !== null || !canSteer(current, input.preview) || current.turn === null) return;
    if (input.settings.attachments.length > 0 && !acceptsImages(models, current.turn.settings?.model, current.capabilities)) return;
    dispatch({ type: 'composer/sending', sending: true });
    try {
      const delivery = await live().steerAgentQueuedInput(taskId, workspaceId, queuedInputId, current.turn.id);
      removeQueuedInput(queuedInputId);
      attentionAction(delivery.state === 'DELIVERED' ? 'prompt' : 'update');
      const notice = steerNotice(delivery);
      if (notice !== null) dispatch({ type: 'notice/changed', notice });
      await refreshProjection(current.latestTurnId);
    }
    finally {
      dispatch({ type: 'composer/sending', sending: false });
    }
  });

  const resumeQueue = () => run(async () => {
    const current = stateRef.current;
    if (runtimeStatus(current) !== 'idle' || current.task?.developmentContinuationUnfinished || developmentQuestion(current) !== null) return;
    try {
      const turn = await live().resumeAgentQueue(taskId, workspaceId);
      attentionAction('prompt');
      applyTurn(turn);
      await refreshProjection(turn.id);
    }
    catch (failure) {
      recordProviderUnavailable(failure);
      throw failure;
    }
  });

  const acceptsPictures = (current: typeof stateRef.current): boolean => !isDeepSeekKeyLane(current.task?.laneId ?? '')
    && (acceptsImages(models, current.task?.defaults.model, current.capabilities)
      || (runtimeStatus(current) === 'running' && current.capabilities?.steering === true && acceptsImages(models, current.turn?.settings?.model, current.capabilities)));
  const attach = (source: 'picker' | 'clipboard' = 'picker') => run(async () => {
    const current = stateRef.current;
    const status = runtimeStatus(current);
    if (attachmentPendingRef.current || current.sending || source === 'clipboard' && !acceptsPictures(current) || (status !== 'idle' && status !== 'running')) return;
    attachmentPendingRef.current = true;
    dispatch({ type: 'composer/sending', sending: true });
    try {
      const { attachments, text } = source === 'clipboard' ? { attachments: await live().pasteAgentAttachments(taskId, workspaceId), text: '' }
        : await live().pickAgentAttachments(taskId, workspaceId, acceptsPictures(current));
      if (mountedRef.current && stateRef.current.task?.id === taskId && (attachments.length > 0 || text !== '')) addInput(text, attachments);
    }
    finally {
      attachmentPendingRef.current = false;
      if (mountedRef.current) dispatch({ type: 'composer/sending', sending: false });
    }
  });

  const removeAttachment = (attachmentId: string) => run(async () => {
    const draft = stateRef.current;
    submissions.draftChanged(taskId, composer.read(), draft.attachments.filter((attachment) => attachment.id !== attachmentId).map((attachment) => attachment.id));
    dispatch({ type: 'attachments/removed', attachmentId });
    const preview = previewsRef.current[attachmentId];
    if (preview?.status === 'ready') {
      URL.revokeObjectURL(preview.url);
      ownedPreviewUrls.current.delete(preview.url);
    }
    setPreviews((current) => {
      const next = { ...current };
      delete next[attachmentId];
      return next;
    });
    await live().removeAgentAttachment(taskId, workspaceId, attachmentId);
  });

  // Keep only previews for the visible history window and drafts, with a fixed image count cap.
  const retainedImageIds = [...new Set([
    ...state.events.flatMap((event) => event.type === 'user_message' ? event.payload.attachments.map((attachment) => attachment.id) : []),
    ...state.attachments.map((attachment) => attachment.id),
    ...state.pendingMessage?.attachments.map((attachment) => attachment.id) ?? [],
  ])].slice(-16).join(',');
  useEffect(() => {
    let active = true;
    const ids = retainedImageIds === '' ? [] : retainedImageIds.split(',');
    const retained = new Set(ids);
    const current = previewsRef.current;
    for (const [id, preview] of Object.entries(current)) {
      if (!retained.has(id) && preview.status === 'ready') {
        URL.revokeObjectURL(preview.url);
        ownedPreviewUrls.current.delete(preview.url);
      }
    }
    const needed = ids.filter((id) => current[id] === undefined || current[id].status === 'loading');
    setPreviews(Object.fromEntries(ids.map((id) => [id, current[id] ?? { status: 'loading' as const }])));
    for (const id of needed) {
      // Decode one source image at a time; only 512px thumbnails remain in the renderer.
      previewWork.current = previewWork.current.then(async () => {
        if (!active) return;
        const image = await live().readAgentAttachment(taskId, workspaceId, id);
        if (!active) return;
        const bitmap = await createImageBitmap(new Blob([image.bytes as BlobPart], { type: image.mediaType }));
        try {
          if (!active) return;
          const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
          const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
          const context = canvas.getContext('2d');
          if (context === null) throw new Error('Image preview is unavailable');
          context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          const thumbnail = await canvas.convertToBlob({ type: 'image/png' });
          if (!active) return;
          const url = URL.createObjectURL(thumbnail);
          // Own the URL before React commits state, so an intervening unmount still releases it.
          ownedPreviewUrls.current.add(url);
          const loadOriginal = async (): Promise<Blob> => {
            const original = await live().readAgentAttachment(taskId, workspaceId, id);
            return new Blob([original.bytes as BlobPart], { type: original.mediaType });
          };
          setPreviews((loaded) => ({ ...loaded, [id]: { status: 'ready', url, loadOriginal } }));
        }
        finally { bitmap.close(); }
      }).catch(() => {
        if (active) setPreviews((loaded) => ({ ...loaded, [id]: { status: 'unavailable' } }));
      });
    }
    return () => { active = false; };
  }, [live, taskId, workspaceId, retainedImageIds]);

  useEffect(() => {
    const turnIds = new Set<string>();
    const blockIds = new Set<string>();
    for (const event of state.events) {
      turnIds.add(turnKey(event.turnId));
      blockIds.add(event.eventId);
    }
    setTurnChoice((choices) => Object.fromEntries(Object.entries(choices).filter(([id]) => turnIds.has(id))));
    setActivityChoice((choices) => Object.fromEntries(Object.entries(choices).filter(([id]) => blockIds.has(id))));
  }, [state.events]);

  useEffect(() => {
    const urls = ownedPreviewUrls.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const cancel = () => run(async () => {
    // The turn at work, or the next one when only its claim has been read.
    const turnId = state.turn?.endedAt === null ? state.turn.id : state.task?.mutationClaim?.ownerId;
    if (turnId === undefined) return;
    setStoppingTurn(turnId);
    composerRef.current?.focus();
    const turn = await live().cancelAgentTurn(turnId).catch((failure: unknown) => { setStoppingTurn(null); throw failure; });
    attentionAction('update');
    applyTurn(turn);
    try {
      await refreshProjection(turn.id);
    }
    catch {
      // Terminal lifecycle replay can repair a projection read that failed here.
    }
  });

  const completeTask = useCallback(() => run(async () => {
    await live().completeAgentTask(taskId, workspaceId);
    attentionAction('update');
    await refreshProjection(stateRef.current.latestTurnId);
  }), [attentionAction, live, refreshProjection, run, taskId, workspaceId]);

  const complete = (): void => {
    if (attachmentPendingRef.current || !canComplete(state)) return;
    if (!abandonsUncertainInput(state.queue)) { void completeTask(); return; }
    setAsk({
      title: 'Complete this task with an uncertain queued message?',
      body: <p>It will be marked abandoned and will never be retried.</p>,
      label: 'Complete task',
      act: () => { void completeTask(); },
    });
  };

  const cleanupWorktree = () => run(async () => {
    applyTask(await live().cleanupAgentTaskWorktree(taskId, workspaceId));
    attentionAction('update');
  });

  const stopServer = () => {
    const request = ++confirmationRequestRef.current;
    return run(async () => {
      const impact = await live().getAgentRuntimeStopImpact(taskId, workspaceId);
      if (mountedRef.current && request === confirmationRequestRef.current) {
        setConfirmation({ kind: 'stop', impact, automation: stoppingEndsDevelopment(stateRef.current, impact.activeTurnId) });
      }
    });
  };

  const markFailed = (): void => {
    if (stateRef.current.task?.developmentContinuationUnfinished) return;
    confirmationRequestRef.current++;
    dispatch({ type: 'notice/changed', notice: null });
    setConfirmation({ kind: 'fail' });
  };

  const confirmTaskAction = async (confirmed: TaskConfirmation): Promise<void> => {
    setConfirming(true);
    await run(async () => {
      const task = confirmed.kind === 'stop'
        ? await live().stopAgentRuntime(taskId, workspaceId, confirmed.impact.generation)
        : await live().markAgentTaskFailed(taskId, workspaceId, 'Marked failed by the user during recovery');
      setConfirmation(null);
      applyTask(task);
      attentionAction('update');
      await refreshProjection(stateRef.current.latestTurnId);
    });
    setConfirming(false);
  };

  const refreshProvider = () => run(async () => {
    setProviderChecking(true);
    try {
      await refreshProviderStatus();
    }
    finally {
      setProviderChecking(false);
    }
  });

  const retryLastMessage = useCallback(() => run(async isCurrent => {
    const current = stateRef.current;
    const task = current.task;
    const input = retryableInput(current);
    if (task === null
      || current.turn?.failureKind !== 'AUTHENTICATION_REQUIRED'
      || input === null
      || providerStatus === null
      || providerStatusTurnId !== current.turn.id
      || !providerAvailable(providerStatus.readiness)) return;
    const attachmentIds = input.attachments.map((attachment) => attachment.id);
    // Retrying the accepted input retains its publication choices, which may differ from the task defaults.
    const developmentAutomation = task.interactive
      ? current.turn.settings?.developmentAutomation ?? LOCAL_COMMITS_ONLY
      : undefined;
    // The failed turn's key is never reused. The tracker retains this new key only if this reply is
    // ambiguous, so a second confirmed click cannot create a duplicate retry turn.
    const idempotencyKey = submissions.keyFor('retry', task.id, taskId, input.text, attachmentIds);
    dispatch({ type: 'composer/sending', sending: true, starting: true });
    try { await startTurn(input.text, input.typed, attachmentIds, idempotencyKey, task.version, isCurrent, developmentAutomation); }
    finally { if (isCurrent()) dispatch({ type: 'composer/sending', sending: false }); }
  }, sendRequestRef), [providerStatus, providerStatusTurnId, run, startTurn, submissions, taskId]);

  // The guards run again on confirmation, so a turn that starts while the question is open cannot be retried behind it.
  const retryAuthentication = useCallback(() => {
    const input = retryableInput(stateRef.current);
    if (input === null) return;
    setAsk({
      title: 'Retry the last message?',
      body: <>
        <p>This creates a new turn and may run commands again.</p>
        <p style={{ whiteSpace: 'pre-wrap' }}>{input.text}</p>
      </>,
      label: 'Retry',
      act: () => { void retryLastMessage(); },
    });
  }, [retryLastMessage]);

  const decide: ApprovalDecider = async (approvalId, decision, answers) => {
    const held = document.activeElement;
    dispatch({ type: 'notice/changed', notice: null });
    try { await live().resolveAgentApproval(approvalId, decision, answers); }
    catch (failure) {
      // It may have been settled somewhere else, which only the next read can tell.
      setApprovalReads(count => count + 1);
      throw new Error(failureText(failure));
    }
    attentionAction('update');
    setAnswered(current => new Set(current).add(approvalId));
    // The pressed button goes with its card. The message box is the next thing to do, unless the user has gone on to something else.
    if (mountedRef.current && (document.activeElement === held || document.activeElement === document.body)) composerRef.current?.focus();
  };

  const currentCiApprovals = ciApprovalState?.runId === state.task?.developmentCi?.runId ? ciApprovalState : null;
  // Unread, unless CI Autofix is known to ask.
  const conversationApprovals = useMemo(() => {
    const ci = (currentCiApprovals?.approvals ?? []).filter(({ approvalId }) => !answered.has(approvalId))
      .map(approval => ({ ...approval, title: `CI Autofix · ${approval.title}` }));
    return pendingApprovals === null && ci.length === 0 ? null : [...pendingApprovals ?? [], ...ci];
  }, [answered, pendingApprovals, currentCiApprovals?.approvals]);

  /** What the page has given up on. Everything else it still tries by itself, and says nothing. */
  const again = (...reads: ReturnType<typeof useBackgroundRead>[]) => ({ why: reads.find(read => read.failure !== null)?.failure ?? null,
    onRetry: () => Promise.all(reads.filter(read => read.failure !== null).map(read => read.again())) });
  const gaveUp = [
    { title: state.historyPages.length === 0 ? 'Couldn’t open this task' : 'Lost the connection to this task',
      why: state.connection === 'failed' ? state.connectionDetail ?? '' : null, onRetry: reconnect },
    { title: 'Couldn’t load more activity', why: historyFailure?.why ?? null, onRetry: async () => historyFailure === null ? undefined : loadHistory(historyFailure.direction) },
    { title: 'Couldn’t check whether the agent asks you something', ...again(approvalsRead) },
    { title: ciFailure?.title ?? '', why: ciFailure?.why ?? null, onRetry: () => readCi.current() },
    { title: 'Couldn’t load your automation settings', ...again(defaultsRead) },
    { title: 'Couldn’t refresh this task', ...again(projectionRead, turnsRead) },
  ].find(({ why }) => why !== null) ?? null;

  // Stop shows at the press. The reply, and then the end of the turn, only confirm it.
  const stopping = state.turn !== null && state.turn.id === stoppingTurn && state.turn.cancellationRequestedAt === null
    ? { ...state, turn: { ...state.turn, cancellationRequestedAt: state.turn.createdAt } } : state;
  const shown = state.queue.some(({ id }) => gone.has(id)) ? { ...stopping, queue: state.queue.filter(({ id }) => !gone.has(id)) } : stopping;

  return (<>
    {signingIn !== null && (
      <ProviderSignInDialog
        laneId={signingIn.laneId}
        providerName={signingIn.providerName}
        bridge={live()}
        onClose={(signedIn) => {
          setSigningIn(null);
          if (signedIn) void refreshProvider();
        }}
      />
    )}
    <AgentTaskBody
      state={shown}
      failure={gaveUp}
      attentionStatus={attentionStatus}
      headerAction={headerAction}
      submissionBlocked={automationBlocked}
      onAskAgent={state.task?.interactive === true ? sendAgentComment : undefined}
      onAskAgentDisabled={agentCommentDisabled}
      onFixComment={state.task?.interactive === true ? fixComment : undefined}
      localReview={localReview}
      discussions={discussions}
      onSelectPassage={(passage, question) => discussions.open({ ...passage, question }).then(() => openUtility('discussions'))}
      discussionFocus={discussionFocus}
      onOpenDiscussion={id => { openUtility('discussions'); setDiscussionFocus({ id }); }}
      onJumpToPassage={revealPassage}
      automation={automationEligible ? automationSelection : undefined}
      historyLoading={historyLoading}
      durableTurnsLoading={unloaded !== '' && unloaded !== failedTurns}
      onLoadHistory={(direction) => { void loadHistory(direction); }}
      onFollowHistory={(following) => {
        const resumed = following && !followingHistory.current;
        followingHistory.current = following;
        // At the end no other part is missed.
        if (following) setHistoryFailure(null);
        if (resumed && stateRef.current.lastSequence > (stateRef.current.events.at(-1)?.sequence ?? 0)) void loadHistory('latest');
      }}
      pendingApprovals={conversationApprovals}
      models={models}
      provider={provider}
      providerStatus={providerStatus}
      keyRemoved={keyRemoved}
      providerStatusFresh={authenticationTurnId !== null && providerStatusTurnId === authenticationTurnId}
      providerChecking={providerChecking}
      composerRef={composerRef}
      onLeave={withCodeDrafts}
      onSend={() => { void send(); }}
      onCancel={() => { void cancel(); }}
      onComplete={complete}
      onCleanup={() => { void cleanupWorktree(); }}
      onDecide={decide}
      composer={composer}
      onCompose={(text) => {
        const draft = stateRef.current;
        // What is written while a message is on its way is another draft, and the message keeps its key for a retry.
        if (!draft.sending) submissions.draftChanged(taskId, text, draft.attachments.map((attachment) => attachment.id));
        composer.write(text);
      }}
      onSelectMcpServers={ids => run(async current => {
        const task = stateRef.current.task;
        if (!task || stateRef.current.sending) return;
        dispatch({ type: 'composer/sending', sending: true });
        try {
          const updated = await live().updateAgentTaskDefaults(taskId, workspaceId, task.version, { ...task.defaults, mcpServerIds: ids });
          if (current()) applyTask(updated);
        }
        finally { if (currentTaskId.current === taskId && mountedRef.current) dispatch({ type: 'composer/sending', sending: false }); }
      })}
      onSelectModel={(model, effort, serviceTier) => { void selectModel(model, effort, serviceTier); }}
      onStopServer={() => { void stopServer(); }}
      ciStopping={ciStopping}
      onStopCi={() => { void stopCi(); }}
      onCancelAutoMerge={cancelAutoMerge}
      onMarkFailed={markFailed}
      onRefreshProvider={() => { void refreshProvider(); }}
      onSignInProvider={taskKeyLane || providerStatus === null ? undefined
        : () => setSigningIn({ laneId: providerStatus.laneId, providerName: provider || laneLabel(providerStatus.laneId) })}
      onRetryAuthentication={retryAuthentication}
      onOpenSettings={taskKeyLane ? () => { window.location.hash = settingsRoute('models'); } : onOpenSettings}
      onRename={(title) => { void rename(title); }}
      onArchive={(archived) => { void archive(archived); }}
      now={now}
      activityChoice={activityChoice}
      turnChoice={turnChoice}
      previews={previews}
      onToggleActivity={(id, open) => setActivityChoice((choices) => ({ ...choices, [id]: open }))}
      onToggleTurn={(id, open) => setTurnChoice((choices) => ({ ...choices, [id]: open }))}
      onAttach={() => { void attach(); }}
      onPasteImages={() => { void attach('clipboard'); }}
      onRemoveAttachment={(attachmentId) => { void removeAttachment(attachmentId); }}
      panelOpen={panelOpen}
      openAgent={openAgent}
      panelTab={panelTab}
      reviewFocus={reviewFocus}
      onOpenReview={target => {
        setReviewFocus(current => ({ target, token: (current?.token ?? 0) + 1 }));
        setPanelChoice(true);
        setPanelTab('review');
        setOpenAgent(null);
      }}
      pullRequests={pullRequests}
      pullRequestError={pullRequestError ?? pendingReview.error}
      pullRequestLoading={pullRequestLoading}
      pullRequestChecked={pullRequestChecked.current}
      hasChanges={hasChanges}
      ciUnread={ciFailure !== null}
      ciSubmissionBlocked={confirmation !== null || confirming}
      onRefreshPullRequests={canRefreshPullRequests ? () => {
        setPullRequestRefresh((revision) => revision + 1);
        void pendingReview.refresh();
      } : undefined}
      pullRequestDetail={pullRequestDetail}
      pullRequestChanges={pullRequestChanges}
      pullRequestCommitRange={pullRequestChanges.commitRange}
      pullRequestPendingComments={pendingReview.comments}
      onPullRequestCommitRangeChange={pullRequestChanges.changeCommitRange}
      onPullRequestPendingCommentsChange={pendingReview.onChange}
      repository={repository}
      onTogglePanel={() => {
        if (!panelOpen) setPanelChoice(true);
        else withCodeDrafts(() => setPanelChoice(false));
      }}
      onCodeUnsavedChange={trackCodeUnsaved}
      onOpenAgent={(threadId) => { openUtility('agents'); setOpenAgent(threadId); }}
      onCloseAgent={() => setOpenAgent(null)}
      onSelectPanelTab={(tab) => { setPanelTab(tab); setOpenAgent(null); }}
      utilityTabs={utilityTabs}
      onCloseUtility={(tab) => {
        setUtilityTabs(open => open.filter(item => item !== tab));
        if (panelTab === tab) { setPanelTab(coveredTab.current); setOpenAgent(null); }
      }}
      logChoice={logChoice}
      onToggleLog={setLogChoice}
      onSteer={() => { void steer(); }}
      onQueue={() => { void queueNext(); }}
      onRemoveQueued={(queuedInputId) => { void removeQueued(queuedInputId); }}
      onEditQueued={(queuedInputId) => { void editQueued(queuedInputId); }}
      onSteerQueued={(queuedInputId) => { void steerQueued(queuedInputId); }}
      onResumeQueue={() => { void resumeQueue(); }}
    />
    {confirmation !== null && (
      <ConfirmDialog
        title={confirmation.kind === 'stop' ? confirmation.automation ? 'Stop automation?' : 'Stop this task’s agent?'
          : 'Mark task as failed?'}
        confirmLabel={confirmation.kind === 'fail' ? 'Mark as failed' : confirmation.automation ? 'Stop automation' : 'Stop agent'}
        pending={confirming}
        error={state.notice}
        destructive={confirmation.kind !== 'stop'}
        onConfirm={() => { void confirmTaskAction(confirmation); }}
        onCancel={() => setConfirmation(null)}
      >
        {confirmation.kind === 'stop' ? <>
          <p>Only this task is affected. Your conversation and files will be kept.</p>
          <p>{confirmation.impact.activeTurnId === null
            ? 'The last turn ended. This checks for and stops any remaining agent activity.'
            : 'The current response will be interrupted and pending approvals declined.'}</p>
          <p>{confirmation.automation
            ? 'This stops the current automation and keeps the task open. Once shutdown is verified, you can send another message here. The stopped work is not retried automatically.'
            : 'You can continue once Shifting confirms the agent has stopped.'}</p>
        </> : <>
          <p>This ends the task. You won’t be able to send more messages here.</p>
          <p>Your conversation and any uncommitted changes are kept. Shifting may remove a clean checkout, but keeps its branch.</p>
        </>}
      </ConfirmDialog>
    )}
    {ask !== null && (
      <ConfirmDialog
        title={ask.title}
        confirmLabel={ask.label}
        onConfirm={() => { const act = ask.act; setAsk(null); act(); }}
        onCancel={() => setAsk(null)}
      >
        {ask.body}
      </ConfirmDialog>
    )}
    {!covered && removed.map(message => <RemovedFromQueue key={message.id} onUndo={() => { void undoRemove(message); }} onDismiss={() => withdraw(message.id)} />)}
  </>);
}
