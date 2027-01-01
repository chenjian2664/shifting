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
import { Failure } from '@shifting/ui/slate';
import { laneDefaults } from '../../settings/model';
import { useMemo, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { PanelExtraTab } from '../../agents/TaskTopBar';
import type { UtilityTab } from '../../agents/TaskSidePanel';
import { DiscussionsPanel, discussionTurnSummaries } from '../../agents/discussions/DiscussionsPanel';
import { DiscussionLesson } from '../../agents/discussions/DiscussionLesson';
import { revealPassage } from '../../agents/discussions/DiscussableAnswer';
import { useTaskDiscussions } from '../../agents/discussions/useTaskDiscussions';
import type { QuestionFiles } from '../../assistant/questionFiles';
import { reviewThreadBridge } from '../PrivateThread';
import SubagentsPanel from '../../agents/SubagentsPanel';
import type { ReviewRequestTarget } from '../../agents/instruction';
import { AgentConversation, ConversationComposer, ConversationQueue, useApprovalReads, useConversationHistory, type ApprovalDecider, type ConversationHistory, type ConversationQueuedInput } from '../../agents/AgentConversation';
import { PlanButton } from '../../agents/PlanButton';
import { lessonContext } from '../../agents/lessonContext';
import { useComposerLesson } from '../guide/useComposerLesson';
import { reviewLesson, reviewLessonContext } from './reviewLesson';
import { currentPlan, projectAgents, projectTranscript, withApprovalAuthority } from '../../agents/transcript';
import type { AgentEventEnvelope } from '../../agents/events';
import type { PendingMessage } from '../../agents/model';
import type { GaveUp } from '../../agents/useBackgroundRead';
import type { AgentPendingApprovalDto, AgentStreamConnectionState, AgentTurnDto, ModelOptionDto, ModelProviderDto } from '../../types';
import type { AgentReviewDto, ReviewFindingDto, ReviewModelSelection } from './contracts';
import type { LocalReviewThreads } from '../local-review/types';
import { askQueues, reviewConversationEvents, reviewRecoveryRequired, reviewRequests } from './model';

const EMPTY_HISTORY: ConversationHistory = { before: null, after: null, loading: false, onLoad: () => {}, onFollow: () => {} };

/** The workspace supplies destinations; the conversation retains its one stream and inspection state. */
export type ReviewConversationPanel = {
  tabTarget: HTMLElement | null;
  bodyTarget: HTMLElement | null;
  active: UtilityTab | null;
  onSelect: (tab: UtilityTab) => void;
  onClose: (tab: UtilityTab) => void;
};

/** Review owns its scoped actions; Tasks owns the shared conversation presentation. */
export default function ReviewActivity({
  review, lesson = reviewLesson(review), events, turns, models, providers, onSelectModel, pendingApprovals, now, composer, busy,
  localReview, findingCard, onOpenReview, conversationPanel, pendingMessage = null, failure = null,
  connection = 'open', gap = false, history = EMPTY_HISTORY, lastSequence = events.at(-1)?.sequence ?? 0,
  reviewSequence = lastSequence,
  files, composerRef, onCompose, onSend, onSteer, onQueue, onStop, onDecide, onRemoveQueued, onSteerQueued, onResumeQueue,
}: {
  review: AgentReviewDto;
  lesson?: ReturnType<typeof reviewLesson>;
  localReview?: LocalReviewThreads;
  /** The finding's own card, so a question about it opens on the same card as Summary and Changes. */
  findingCard?: (finding: ReviewFindingDto) => ReactNode;
  onOpenReview?: (target: ReviewRequestTarget) => void;
  conversationPanel?: ReviewConversationPanel;
  /** What the conversation is about, shown above the composer the way a development task shows its pull request. */
  events: AgentEventEnvelope[];
  pendingMessage?: PendingMessage | null;
  turns: Record<string, AgentTurnDto>;
  models: ModelOptionDto[];
  providers?: ModelProviderDto[];
  onSelectModel?: (selection: ReviewModelSelection) => void;
  pendingApprovals: AgentPendingApprovalDto[];
  now: number;
  composer: string;
  busy: boolean;
  /** What the page has given up on; what it still tries by itself it doesn't tell. */
  failure?: GaveUp | null;
  connection?: AgentStreamConnectionState;
  /** Something came that the log does not hold yet. */
  gap?: boolean;
  history?: ConversationHistory;
  lastSequence?: number;
  /** User inputs beyond this point still need their saved review-card identity. */
  reviewSequence?: number;
  /** What goes with the next message. */
  files?: QuestionFiles;
  composerRef?: RefObject<HTMLTextAreaElement | null>;
  onCompose: (text: string) => void;
  onSend: () => void;
  onSteer: () => void;
  onQueue: () => void;
  onStop: () => void;
  onDecide: ApprovalDecider;
  onRemoveQueued: (queuedInputId: string) => unknown;
  onSteerQueued?: (queuedInputId: string) => unknown;
  onResumeQueue?: () => unknown;
}) {
  const selectedLane = review.task.selectionLaneId ?? review.task.laneId;
  const selectedProvider = providers?.find(provider => provider.id === selectedLane);
  const [activityChoice, setActivityChoice] = useState<Record<string, boolean>>({});
  const [turnChoice, setTurnChoice] = useState<Record<string, boolean>>({});
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [discussionsOpen, setDiscussionsOpen] = useState(false);
  const [discussionFocus, setDiscussionFocus] = useState<{ id: string } | null>(null);
  const [hoveredDiscussion, setHoveredDiscussion] = useState<string | null>(null);
  const discussionBridge = useMemo(() => reviewThreadBridge(review.id), [review.id]);
  const discussions = useTaskDiscussions({ taskId: review.task.id, workspaceId: review.workspaceId }, {
    active: conversationPanel !== undefined,
    bridge: discussionBridge,
    disabledReason: review.state === 'CLOSED' ? 'This review has ended, so its discussions are read-only.' : null,
  });
  const openDiscussion = (id: string): void => {
    setDiscussionsOpen(true);
    setDiscussionFocus({ id });
    conversationPanel?.onSelect('discussions');
  };
  const [openAgent, setOpenAgent] = useState<string | null>(null);
  const [logChoice, setLogChoice] = useState<string | null>(null);
  const latestTurn = Object.values(turns).at(-1);
  const approvalReads = useApprovalReads(useMemo(() => pendingApprovals.map(approval => approval.approvalId), [pendingApprovals]));
  const requests = useMemo(() => reviewRequests(review), [review]);
  const visibleEvents = useMemo(() => reviewConversationEvents(events, requests, reviewSequence), [events, requests, reviewSequence]);
  const visiblePendingMessage = pendingMessage !== null && visibleEvents.some(event => event.type === 'user_message' && event.sequence > pendingMessage.after)
    ? null : pendingMessage;
  const scroll = useConversationHistory(visibleEvents, latestTurn?.endedAt, history);
  const live = history.after === null && review.activeTurn !== null;
  const atLatest = history.after === null && (scroll.following || (events.at(-1)?.sequence ?? 0) >= lastSequence);
  const projected = useMemo(() => withApprovalAuthority(projectTranscript(visibleEvents, null, turns, history.before === null, atLatest), approvalReads, live),
    [visibleEvents, turns, history.before, live, atLatest, approvalReads]);
  const learn = useComposerLesson({ ...lesson, context: () => {
    // Use the visible cards for generated review turns and their structured responses.
    const cardTurns = new Set(requests.map(request => request.turnId).filter(Boolean));
    const chat = projected.filter(turn => !cardTurns.has(turn.turnId));
    return [lessonContext(chat), reviewLessonContext(review)].filter(Boolean).join('\n\n');
  } });
  const agents = useMemo(() => review.task.nestedAgents ? projectAgents(events, review.activeTurn?.id ?? null, history.after === null) : [],
    [review.task.nestedAgents, events, review.activeTurn?.id, history.after]);
  const showingAgent = conversationPanel?.bodyTarget != null && conversationPanel.active === 'agents';
  const agentTranscript = useMemo(() => !showingAgent || openAgent === null ? []
    : withApprovalAuthority(projectTranscript(events, openAgent, turns, history.before === null, history.after === null), approvalReads, live),
  [showingAgent, openAgent, events, turns, history.before, history.after, live, approvalReads]);
  const agentLabels = useMemo(() => Object.fromEntries(agents.map(agent => [agent.threadId, agent.label])), [agents]);
  const discussionTurns = useMemo(() => discussionTurnSummaries(projected), [projected]);
  const openSubagent = (threadId: string): void => {
    setOpenAgent(threadId);
    setAgentsOpen(true);
    conversationPanel?.onSelect('agents');
  };
  const toggleActivity = (id: string, open: boolean): void => setActivityChoice(choices => ({ ...choices, [id]: open }));
  // What the agent itself does: a review that needs no turn of it runs beside this conversation.
  const running = askQueues(review);
  const recovery = reviewRecoveryRequired(review);
  const waiting = review.pendingApprovals > 0 || pendingApprovals.length > 0;
  const plan = review.state !== 'CLOSED' && history.after === null ? currentPlan(projected)?.steps ?? [] : [];
  const planTurnId = plan.length > 0 ? projected.at(-1)?.turnId ?? null : null;
  /** Nothing of the conversation could be read, so its log has nothing else to show. */
  const unread = failure !== null && connection === 'failed' && events.length === 0;
  const ready = composer.trim() !== '' && !busy && !recovery && review.state !== 'CLOSED' && connection === 'open';
  const send = (): void => { scroll.followSend(); onSend(); };
  const steer = (): void => { scroll.followSend(); onSteer(); };

  return (
    <DiscussionLesson value={learn}>
    {learn.reader}
    {conversationPanel !== undefined && <>
      {conversationPanel.tabTarget !== null && createPortal(<>
        {review.task.nestedAgents && agentsOpen && <PanelExtraTab active={conversationPanel.active === 'agents'} onSelect={() => conversationPanel.onSelect('agents')}
          extra={{ key: 'agents', label: 'Subagents', count: agents.length,
            onClose: () => { setAgentsOpen(false); setOpenAgent(null); conversationPanel.onClose('agents'); } }} />}
        {discussionsOpen && <PanelExtraTab active={conversationPanel.active === 'discussions'} onSelect={() => conversationPanel.onSelect('discussions')}
          extra={{ key: 'discussions', label: 'Discussions', count: discussions.discussions.length,
            onClose: () => { setDiscussionsOpen(false); conversationPanel.onClose('discussions'); } }} />}
      </>, conversationPanel.tabTarget)}
      {conversationPanel.bodyTarget !== null && conversationPanel.active === 'agents' && createPortal(
        <SubagentsPanel agents={agents} openAgent={openAgent} expiredChildren={[]} deleteAfter={null}
          transcript={agentTranscript}
          now={now} repository={review.repo} activityChoice={activityChoice} onOpenAgent={openSubagent} onCloseAgent={() => setOpenAgent(null)}
          onToggleActivity={toggleActivity} onDecide={onDecide} logChoice={logChoice} onToggleLog={setLogChoice}
          historyUnloaded={history.before !== null || history.after !== null} historyLoading={history.loading}
          onLoadEarlier={() => scroll.loadHistory('older')} />, conversationPanel.bodyTarget)}
      {conversationPanel.bodyTarget !== null && conversationPanel.active === 'discussions' && createPortal(
        <DiscussionsPanel discussions={discussions} repository={review.repo} focus={discussionFocus}
          turns={discussionTurns} onJump={revealPassage} onHover={setHoveredDiscussion} />, conversationPanel.bodyTarget)}
    </>}
    <AgentConversation
      turns={projected} agent="reviewer" repository={review.repo} durableTurns={turns} models={models} now={now} scroll={scroll} workspaceId={review.workspaceId}
      discussions={discussions.discussions} discussionBusy={discussions.busy}
      onSelectPassage={conversationPanel === undefined || discussions.disabledReason !== null ? undefined
        : async (passage, question, files) => { const discussion = await discussions.open({ ...passage, question, ...files && { files } }); openDiscussion(discussion.id); }}
      onOpenDiscussion={openDiscussion} focusedDiscussion={hoveredDiscussion} onHoverDiscussion={setHoveredDiscussion}
      localReview={localReview} reviewRequests={findingCard === undefined ? requests : requests.map(request => {
        const target = request.target;
        const finding = target?.kind === 'finding' ? review.findings.find(item => item.id === target.findingId) : undefined;
        // The finding's own card has the question and all that was said on it.
        return finding === undefined ? request : { ...request, card: findingCard(finding), items: undefined, facts: undefined };
      })} onOpenReview={onOpenReview}
      connection={connection} gap={gap} running={running} activeTurn={review.activeTurn} waiting={waiting} pendingMessage={visiblePendingMessage}
      activityChoice={activityChoice} turnChoice={turnChoice} pendingApprovals={pendingApprovals}
      generatedTurnIds={new Set(review.shiftingTurnIds)} label="Review agent conversation" planTurnId={planTurnId}
      onToggleTurn={(id, open) => setTurnChoice(choices => ({ ...choices, [id]: open }))}
      agentLabels={agentLabels} onOpenAgent={conversationPanel !== undefined && review.task.nestedAgents ? openSubagent : undefined}
      onToggleActivity={toggleActivity}
      onDecide={onDecide} empty={unread ? <Failure {...failure} /> : undefined}>
      {failure !== null && !unread && <Failure line {...failure} />}
      <ConversationQueue
        queue={review.queuedInputIds.map((id): ConversationQueuedInput => {
          const message = review.messages.find(message => message.queuedInputId === id);
          // A turn that did not succeed pauses every waiting message, with one reason.
          return { id, state: review.queuePause === null ? null : 'PAUSED', pauseReason: review.queuePause, preview: message?.body ?? 'Queued message', turnId: message?.turnId };
        })}
        running={running} idle={!running && !recovery} resumeBlocked={recovery}
        steerEnabled={!busy && !recovery && connection === 'open' && review.task.steering && review.activeTurn?.state === 'RUNNING'}
        onSteer={onSteerQueued}
        onRemove={onRemoveQueued}
        onResume={onResumeQueue} />
      {recovery && <div className="agt-notice" role="status">
        Recovery required. The last turn ended, but runtime cleanup is unverified. New messages wait until cleanup is verified.
      </div>}
      {plan.length > 0 && <div className="agt-auto-row">
        <PlanButton key={planTurnId} steps={plan} repository={review.repo}
          state={running ? waiting ? 'waiting' : 'running' : recovery || latestTurn?.state === 'FAILED' ? 'failed' : 'still'} />
      </div>}
      {review.state !== 'CLOSED' && !recovery && (
        <ConversationComposer
          learn={learn}
          files={files} composerRef={composerRef} value={composer} onChange={onCompose} onSend={send} onStop={onStop} onSteer={steer} onQueue={onQueue}
          stopping={review.activeTurn?.cancellationRequestedAt != null}
          running={running} sending={busy} starting={busy && pendingMessage !== null} disabled={connection === 'connecting'}
          sendEnabled={ready && !running && review.task.mutationClaim === null}
          steerEnabled={ready && running && review.task.steering && review.activeTurn?.state === 'RUNNING'}
          queueEnabled={ready && running && review.activeTurn !== null}
          steerTitle={review.task.steering ? 'Sends into the running turn now' : 'This provider cannot take input into a running turn'}
          connection={connection} models={providers === undefined ? models : selectedProvider?.models ?? []} model={review.task.model} provider={selectedProvider?.label ?? review.task.laneLabel}
          effort={review.task.effort} serviceTier={review.task.serviceTier}
          providers={providers} laneId={selectedLane}
          onSelectProvider={onSelectModel === undefined ? undefined : laneId => {
            const defaults = laneDefaults(providers ?? [], laneId);
            onSelectModel({ laneId, model: defaults.model, effort: defaults.effort || null, serviceTier: null });
          }}
          onSelectModel={onSelectModel === undefined ? undefined : (model, effort, serviceTier) => onSelectModel({ laneId: selectedLane, model, effort, serviceTier })} />
      )}
    </AgentConversation>
    </DiscussionLesson>
  );
}
