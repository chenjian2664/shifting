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

import { clock, exactTime, plural, shortDate } from '@shifting/ui/displayText';
import type { BotName } from '../BotFace';
import type { JiraTaskSource } from '../jira/contracts';
import { JiraIcon } from '@shifting/jira/renderer';
import { ArrowDown,BookMarked,BookOpen,Check,ChevronsDownUp,CircleAlert,CircleDot,CircleDashed,CircleEllipsis,CircleQuestionMark,CircleStop,CircleX,CornerDownRight,FilePenLine,FolderOpen,Globe,Image,ListChecks,ListEnd,ListPlus,MessageCircleQuestion,MessageSquare,MessageSquareReply,Pencil,Search,ShieldCheck,ShieldX,Sparkle,SquareTerminal,Trash2,TriangleAlert,Wrench,type LucideIcon } from 'lucide-react';
import hljs from 'highlight.js/lib/common';
import React,{ useCallback,useEffect,useId,useLayoutEffect,useMemo,useRef,useState } from 'react';
import { Chevron } from '../Chevron';
import { Critter,randomCritter,type CritterKind } from './Critter';
import '../css/agents.css';
import { displayModelName } from '../settings/model';
import { ruleFacts, useRuleSource } from '../rules/messageRule';
import { ruleRoute } from '../settings/routes';
import LocalReviewThreadCard from '../pulls/local-review/LocalReviewThreadCard';
import type { LocalReviewMessageDto, LocalReviewThreads } from '../pulls/local-review/types';
import { findingFixRequest } from '../pulls/local-review/conversation';
import { commentFixRequest, conflictFixRequest, goOnRequest, heldRequest, homeFixRequest, queuedTitle, reviewFixRequest, reviewRoundRequest, rulesCheckRequest, slackHandoffRequest } from './taskFix';
import { linkIssueNumbers } from '../pulls/MarkdownBody';
import { TO_AGENT } from './pasted';
import PickedText from './PickedText';
import StartedWith from './StartedWith';
import { errorMessage } from '../errorMessage';
import { useTimeLeft } from '../useNow';
import { stepTime } from '../home/today';
import { Button, Choice, ChoiceGroup, DecisionRequest, QuestionContext, Spinner, Textarea, useWaiting, WaitButton, type ContextLogLine } from '@shifting/ui/slate';
import { useListMotion } from '@shifting/ui/lists';
import { pressedAway } from '@shifting/ui/usePopoverDismiss';
import { MEMORY_CHANGED } from '../memory/model';
import type { AddedFile, AgentIssueSourceDto,AgentApprovalDecision,AgentAttachmentDto,AgentPendingApprovalDto,AgentQueuedInputDto,AgentStreamConnectionState,AgentTaskDefaultsDto,AgentTurnDto,AssistantSuggestionDto,ModelOptionDto,ModelProviderDto } from '../types';
import { AgentMark } from './AgentMark';
import AssistantNotes from './AssistantNotes';
import { developmentTurnRequest } from './developmentRequest';
import { ciAutofixRequest } from './ciAutofix';
import { assistantAnswer, workflowRequest } from './WorkflowRequest';
import type { AgentEventEnvelope } from './events';
import { captureHistoryAnchors,restoreHistoryAnchor,type HistoryScrollAnchor } from './historyScroll';
import { ImageAttachment } from './ImageAttachment';
import { renderMarkdown } from './markdown';
import { DiscussableAnswer, type SelectedPassage } from './discussions/DiscussableAnswer';
import type { TaskDiscussionDto } from './discussions/contracts';
import { DECIDE_FOR_ME, unconfirmedRequest } from './contracts';
import { useAssistantSuggestion } from './assistantSuggestion';
import { approvalDecisions, approvalQuestions, questionAnswers, type ApprovalQuestion, type PendingMessage } from './model';
import type { QuestionFiles } from '../assistant/questionFiles';
import type { ComposerLesson } from '../pulls/guide/useComposerLesson';
import Composer, { ComposerAttachments, StopButton } from '../Composer';
import PageChips from './PageChips';
import { shownPicks } from './composerPicks';
import { useWorkSearch } from './useWorkSearch';
import { LEARN_COMMAND } from './useTaskSuggestions';
import { lessonPages } from './lessonContext';
import { joinPages, splitPages, type PageBlock } from './pageBlocks';
import { prepareAgentInput } from './preparedInput';
import { AttachButton } from './AddWork';
import ComposerModelControls from './ComposerModelControls';
import { WorkItemPrompt, type TaskWorkItem } from './WorkItemPrompt';
import { ApprovalCard } from './ApprovalCard';
import { askedLine, WriteCard, writeAsked } from './WriteCard';
import { WorkingLabel } from '../NavRow';
import Toast from '../Toast';
import TurnReceipt from './TurnReceipt';
import { InstructionCard } from './InstructionCard';
import { factTime, quotedTitle, type Instruction, type InstructionFact, type InstructionLink, type ReviewRequest, type ReviewRequestTarget } from './instruction';
import { agentDisplayName,agentName,activitySummary,itemKey,memberFailed,projectTranscript,rememberedMemory,SETTLED,subagentStands,turnKey,turnLabel,turnStatus,type ActivityBlock,type ActivityMember,type ApprovalBlock,type ApprovalReads,type CommandAction,type CommandMember,type FileMember,type PlanStep,type ToolMember,type TranscriptTurn,type TurnBlock } from './transcript';

/**
 * Sends a decision. The card that asked waits for it, and says itself why it did not get through. Answers accompany a question tool's
 * allow; every other approval sends the decision alone.
 */
export type ApprovalDecider = (approvalId: string, decision: AgentApprovalDecision, answers?: Record<string, string>) => Promise<void>;

/** Puts a sent message and what was attached to it back into the message box. */
export type UseAgain = (text: string, attachments: TranscriptTurn['users'][number]['attachments']) => void;

/** What the screen knows about one attachment's image: still loading, an object URL, or gone. */
export type AttachmentPreview = { status: 'notLoaded' } | { status: 'loading' } | { status: 'ready'; url: string; loadOriginal?: () => Promise<Blob> } | { status: 'unavailable' };

/** A stored image as a tile: the picture when its bytes arrived, otherwise its name and state. */
function AttachmentTile({ attachment, preview, compact = false }: {
  attachment: { id: string; name: string; mediaType: string };
  preview: AttachmentPreview | undefined;
  compact?: boolean;
}): React.JSX.Element {
  const state = preview?.status ?? 'notLoaded';
  if (preview?.status === 'ready') {
    return <ImageAttachment url={preview.url} loadOriginal={preview.loadOriginal} name={attachment.name} compact={compact} />;
  }
  if (compact) {
    return <span className={`agt-image-placeholder is-${state}`} role="img" aria-label={`${attachment.name}: ${state}`}>
      <Image aria-hidden="true" />
      <span>{state === 'unavailable' ? 'Unavailable' : state === 'notLoaded' ? 'Preview not loaded' : 'Loading…'}</span>
    </span>;
  }
  return (
    <span className={`agt-file is-${state}`} title={attachment.mediaType}>
      {attachment.name}{state === 'unavailable' ? ' · unavailable' : state === 'notLoaded' ? ' · preview not loaded' : ''}
    </span>
  );
}

/** The catalog's display name for a model id; the raw slug is never shown as a label. */
export function modelName(models: ModelOptionDto[], id: string | null): string {
  if (id === null || id === '') return 'No model';
  return displayModelName(models.find((model) => model.id === id)?.name ?? id);
}

export function serviceTierName(models: ModelOptionDto[], model: string | null, tier: string | null | undefined): string {
  if (tier == null) return '';
  return models.find((option) => option.id === model)?.serviceTiers?.find((option) => option.id === tier)?.name ?? 'Custom speed';
}

/** "5.6 Terra high · Fast": the model, its effort and its speed. */
export function runsWith(models: ModelOptionDto[], { model, effort, serviceTier }: Pick<AgentTaskDefaultsDto, 'model' | 'effort' | 'serviceTier'>): string {
  return `${modelName(models, model)}${effort === null ? '' : ` ${effort}`}${serviceTier == null ? '' : ` · ${serviceTierName(models, model, serviceTier)}`}`;
}

function turnRequestFor(turnRequest: ((turnId: string, prompt: string) => React.ReactNode) | undefined, turnId: string | null) {
  return turnRequest === undefined || turnId === null ? undefined : (prompt: string) => turnRequest(turnId, prompt);
}

/** "Today 16:31", or the date when the message is older than today. */
export function stamp(iso: string, now: number): string {
  const at = new Date(iso);
  const today = new Date(now);
  const sameDay = at.getFullYear() === today.getFullYear()
    && at.getMonth() === today.getMonth() && at.getDate() === today.getDate();
  const day = sameDay ? 'Today' : shortDate(at);
  return `${day} ${clock(iso)}`;
}

export function Glyph({ icon: Icon, className = '' }: { icon: LucideIcon; className?: string }): React.JSX.Element {
  return <span className={`agt-icon${className === '' ? '' : ` ${className}`}`} aria-hidden="true"><Icon /></span>;
}

function memberState(member: ActivityMember): 'running' | 'ok' | 'failed' | 'unknown' {
  if (member.kind === 'file') return 'ok';
  if (member.state === 'UNKNOWN') return 'unknown';
  if (member.state === 'STARTED' || member.state === 'PROGRESS') return 'running';
  return memberFailed(member) ? 'failed' : 'ok';
}

function currentActivity(members: ActivityMember[]): ActivityMember | undefined {
  const running = members.filter((member) => memberState(member) === 'running');
  // An uncorrelated Claude heartbeat has no command details; it must not hide named work.
  return running.findLast((member) => member.kind !== 'tool' || member.name !== 'Bash' || member.description?.trim()) ?? running.at(-1);
}

function runningActivityLabel(member: ActivityMember): string {
  if (member.kind !== 'file' && member.description?.trim()) return member.description;
  if (member.kind === 'command') {
    const action = member.actions.find((action) => action.kind !== 'OTHER');
    if (action?.kind === 'READ') return `Reading ${action.name ?? action.path ?? 'file'}`;
    if (action?.kind === 'SEARCH') return `Searching ${action.query ?? action.name ?? 'files'}`;
    if (action?.kind === 'LIST_FILES') return `Listing ${action.name ?? action.path ?? 'files'}`;
    return member.command.trim() === '' ? 'Running command' : `Running ${member.command}`;
  }
  if (member.kind === 'tool') {
    if (member.name === 'Bash') return 'Running command';
    if (member.name === 'Task' && member.summary.trim() !== '' && member.summary !== member.name) return member.summary;
  }
  return memberLabel(member);
}

/** Providers namespace their MCP tools as `mcp__<server>__<tool>`; a row shows the tool. */
function toolLabel(name: string): string {
  return name.replace(/^mcp__.+?__/, '');
}

/** The line a Shifting tool's JSON result gives for what it did, such as "Read Foo.java · lines 1–40". */
function activityLine(summary: string): string | null {
  if (!summary.startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(summary);
    const line = typeof parsed === 'object' && parsed !== null && 'activityLine' in parsed ? parsed.activityLine : null;
    return typeof line === 'string' && line.trim() !== '' ? line : null;
  }
  catch {
    return null;
  }
}

/** A tool payload is usually JSON; folded output reads it as a document rather than one line. */
function toolDetail(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return text;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  }
  catch {
    return text;
  }
}

function LiveActivity({ label, waits, still: rests, critter }: {
  label: string | null;
  /** It goes on once the user has answered. */
  waits: boolean;
  still: boolean;
  critter: CritterKind;
}): React.JSX.Element {
  return <div className="agt-live" role="status" aria-live="polite" aria-label={label ?? (waits ? 'Waiting for your answer' : 'Agent working')}>
    <Critter kind={critter} moving={!rests} />
    {label !== null && <span className="agt-live__label">{label}</span>}
  </div>;
}

const ACTION_VERBS = { READ: 'Read', LIST_FILES: 'Listed', SEARCH: 'Searched', OTHER: '' } as const;

const ACTION_ICONS: Record<CommandAction['kind'], LucideIcon> = {
  READ: BookOpen,
  LIST_FILES: FolderOpen,
  SEARCH: Search,
  OTHER: SquareTerminal,
};

const TOOL_ICONS: Record<string, LucideIcon> = {
  Read: BookOpen,
  Grep: Search,
  Glob: FolderOpen,
  'Web search': Globe,
  WebSearch: Globe,
  WebFetch: Globe,
  'Image view': Image,
  'Context compaction': ChevronsDownUp,
  'Automatic approval': ShieldCheck,
};

/** Activity type is the primary icon; a live/failing state temporarily overrides it. */
export function ActivityIcon({ member, action }: { member: ActivityMember; action?: CommandAction['kind'] }): React.JSX.Element {
  const state = memberState(member);
  if (state === 'running') return <span className="agt-icon"><Spinner size={16} /></span>;
  if (state === 'failed') return <Glyph icon={CircleX} className="is-failed" />;
  if (member.kind === 'command') return <Glyph icon={ACTION_ICONS[action ?? 'OTHER']} />;
  if (member.kind === 'file') return <Glyph icon={FilePenLine} />;
  return <Glyph icon={TOOL_ICONS[member.name] ?? Wrench} />;
}

export function useOutputWheel(containerRef: React.RefObject<HTMLElement | null>, scrollIntent?: React.RefObject<number>): void {
  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;
    // Wheel gestures navigate messages; an output scrollbar remains an explicit choice.
    const scrollOutput = (event: WheelEvent): void => {
      if (!(event.target instanceof Element) || event.target.closest('.agt-pre') === null || event.deltaY === 0) return;
      event.preventDefault();
      if (scrollIntent !== undefined) scrollIntent.current = Math.sign(event.deltaY);
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientHeight : 1;
      container.scrollTop += event.deltaY * scale;
    };
    container.addEventListener('wheel', scrollOutput, { passive: false });
    return () => container.removeEventListener('wheel', scrollOutput);
  }, [containerRef, scrollIntent]);
}

/** One row of the opened log: what was done, what is worth knowing about it, and the arrow to its output if it has any. */
function LogRow({ children, output }: { children: React.ReactNode; output?: React.ReactNode }): React.JSX.Element {
  return output == null ? <div className="agt-act__row">{children}</div>
    : <details className="agt-out"><summary className="agt-act__row">{children}<Chevron size={12} /></summary>{output}</details>;
}

/** A command has one result, even when the provider describes several actions within it. A good one says nothing more than what it did. */
function CommandRow({ member }: { member: CommandMember }): React.JSX.Element {
  // hljs escapes the source it highlights, so its markup carries no shell text as HTML.
  const shell = useMemo(
    () => member.command === '' ? null : hljs.highlight(member.command, { language: 'bash', ignoreIllegals: true }).value,
    [member.command]);
  const parsed = member.description === null ? member.actions.filter((action) => action.kind !== 'OTHER') : [];
  return (
    <LogRow output={shell === null && !member.output ? undefined : <pre className="agt-pre is-shell">
      <span className="agt-out__label">Shell{member.cwd !== null && member.cwd !== '.' ? ` · ${member.cwd}` : ''}</span>
      {shell !== null && <span className="agt-out__cmd">$ <code className="hljs" dangerouslySetInnerHTML={{ __html: shell }} /></span>}
      <span className="agt-out__stream">
        {member.output}
        {member.truncated && <span className="agt-muted"> … truncated</span>}
      </span>
    </pre>}>
      {parsed.map((action, index) => (
        <React.Fragment key={index}>
          <ActivityIcon member={member} action={action.kind} />
          <span className="agt-act__label">{actionLabel(action)}</span>
        </React.Fragment>
      ))}
      {(parsed.length === 0 || member.actions.some((action) => action.kind === 'OTHER')) && (
        <><ActivityIcon member={member} /><span className="agt-act__label">{member.description ?? 'Ran command'}</span></>
      )}
      {memberFailed(member) && member.exitCode !== null && <span className="agt-act__fact">exit {member.exitCode}</span>}
    </LogRow>
  );
}

/** What one parsed fragment acted on: a file, or a query and where it looked. */
function actionTarget(action: CommandAction): string {
  return action.kind === 'SEARCH'
    ? `${action.query ?? action.name ?? 'files'}${action.path === null ? '' : ` in ${action.path}`}`
    : action.name ?? action.path ?? (action.kind === 'READ' ? 'file' : 'files');
}

/** One parsed fragment as its row reads it: "Read src/auth.ts", "Searched token in src". */
function actionLabel(action: CommandAction): string {
  return `${ACTION_VERBS[action.kind]} ${actionTarget(action)}`;
}

/** What a command's row calls itself: the provider's own label, else what it parsed the shell as. */
function commandLabel(member: CommandMember): string {
  const parsed = member.actions.find((action) => action.kind !== 'OTHER');
  return member.description ?? (parsed === undefined ? 'Ran command' : actionLabel(parsed));
}

// Codex runs each command through a login shell; a step shows the command inside it.
const LOGIN_SHELL = /^\S*\/(?:ba|z)?sh -l?c (["'])([\s\S]*)\1$/;

/** A command as its step names it: what runs inside Codex's login shell. */
export const shellCommand = (command: string): string => command.replace(LOGIN_SHELL, '$2');

/** A task card's step; it ran from its first event to its last, and endedAt is null while it still runs. */
export type TaskStep = { text: string; startedAt: number; endedAt: number | null };

/** The newest step of the task's own agent in these events, as a task card's log line shows it: what it acted on. */
export function latestStep(events: AgentEventEnvelope[]): TaskStep | null {
  const block = projectTranscript(events).at(-1)?.blocks.findLast((each) => each.kind === 'activity');
  const member = block?.kind === 'activity' ? currentActivity(block.members) ?? block.members.at(-1) : undefined;
  return member === undefined ? null : taskStep(member, events);
}

function taskStep(member: ActivityMember, events: AgentEventEnvelope[]): TaskStep | null {
  // A member is named for its first event in these events, and its later events share that event's item.
  const first = events.find((event) => event.eventId === member.id);
  if (first === undefined) return null;
  const last = events.findLast((event) => itemKey(event) === itemKey(first)) ?? first;
  const times = { startedAt: Date.parse(first.occurredAt), endedAt: memberState(member) === 'running' ? null : Date.parse(last.occurredAt) };
  if (member.kind === 'file') return { text: member.path, ...times };
  if (member.kind === 'tool') {
    // A described tool step says what it read or searched in a parsed command's verbs; the step shows what follows the verb.
    const label = runningActivityLabel(member);
    const verb = (['READ', 'LIST_FILES', 'SEARCH'] as const).find((kind) => label.startsWith(`${ACTION_VERBS[kind]} `));
    return { text: verb === undefined ? label : label.slice(ACTION_VERBS[verb].length + 1), ...times };
  }
  const action = member.description === null ? member.actions.find((each) => each.kind !== 'OTHER') : undefined;
  const text = action === undefined ? member.description ?? shellCommand(member.command) : actionTarget(action);
  return { text: text || 'Running command', ...times };
}

const CHANGE_VERBS: Record<string, string> = { ADDED: 'Added', MODIFIED: 'Edited', DELETED: 'Deleted', RENAMED: 'Renamed' };

/** An edit's row: the file, its folder and how many lines changed. The diff is behind it. */
function FileRow({ member }: { member: FileMember }): React.JSX.Element {
  const slash = member.path.lastIndexOf('/');
  return (
    <LogRow output={member.diff === null ? undefined : <pre className="agt-pre is-diff">{member.diff}</pre>}>
      <ActivityIcon member={member} />
      <span className="agt-act__label" title={member.path}>{CHANGE_VERBS[member.change] ?? member.change} {member.path.slice(slash + 1)}</span>
      {slash > 0 && <span className="agt-act__fact">{member.path.slice(0, slash)}</span>}
      {member.diff !== null && <span className="agt-act__lines"><span className="agt-added">+{member.added}</span> <span className="agt-removed">−{member.removed}</span></span>}
    </LogRow>
  );
}

/** Undo for what an agent remembered, bound to the transcript's workspace; null where the transcript has none. */
const MemoryUndo = React.createContext<((memoryId: string) => Promise<void>) | null>(null);

/** What an agent remembered, with Undo: a memory it saved goes, and one it updated gets its previous version back. */
function RememberedRow({ memory }: { memory: { updated: boolean; id: string; text: string } }): React.JSX.Element {
  const undo = React.useContext(MemoryUndo);
  const [state, setState] = useState<'idle' | 'busy' | 'undone'>('idle');
  const [error, setError] = useState<string | null>(null);
  const revert = (): void => {
    if (undo === null) return;
    setState('busy');
    setError(null);
    undo(memory.id).then(() => setState('undone'), (cause: unknown) => { setState('idle'); setError(errorMessage(cause)); });
  };
  return (
    <div className="agt-act__row agt-remembered">
      <BookMarked size={14} aria-hidden="true" className="agt-remembered__icon" />
      <span className="agt-remembered__text" title={memory.id}>{memory.updated ? 'Updated' : 'Remembered'}: {memory.text}</span>
      {undo !== null && (state === 'undone' ? <span className="agt-muted">Undone</span>
        : <Button variant="ghost" size="xs" type="button" pending={state === 'busy'} onClick={revert}>Undo</Button>)}
      {error !== null && <span className="agt-remembered__error" role="alert">{error}</span>}
    </div>
  );
}

/** A one-line result stays on the row; anything longer folds like a command's output. */
function ToolRow({ member }: { member: ToolMember }): React.JSX.Element {
  const remembered = rememberedMemory(member);
  if (remembered !== null) return <RememberedRow memory={remembered} />;
  const summary = member.summary === member.name || member.summary === toolLabel(member.name) ? '' : member.summary;
  const folds = summary.length > 80 || summary.includes('\n');
  return (
    <LogRow output={folds ? <pre className="agt-pre">{toolDetail(summary)}</pre> : undefined}>
      <ActivityIcon member={member} />
      {/* A Shifting tool says what the call read or saved; the tool's name stays on hover. */}
      <span className="agt-act__label" title={member.description === null ? undefined : toolLabel(member.name)}>{member.description ?? toolLabel(member.name)}</span>
      {!folds && summary !== '' && <span className="agt-act__fact">{summary}</span>}
    </LogRow>
  );
}

function MemberRow({ member }: { member: ActivityMember }): React.JSX.Element {
  return member.kind === 'command' ? <CommandRow member={member} /> : member.kind === 'file' ? <FileRow member={member} /> : <ToolRow member={member} />;
}

/**
 * Contiguous activity as one folded line: what is running right now while something is, and the
 * sentence its members add up to once nothing is. Opening it lists those members, each still
 * folded over its own output, so a log is only ever read on purpose.
 */
function ActivityView({ block, expanded, onToggle }: {
  block: ActivityBlock;
  expanded: boolean;
  onToggle: () => void;
}): React.JSX.Element {
  const current = currentActivity(block.members);
  const label = current === undefined ? activitySummary(block.members) : runningActivityLabel(current);
  const failed = current === undefined ? block.members.filter(memberFailed).length : 0;
  // What the agent remembered stays in sight while the group is folded, so Undo is one click away.
  const remembered = block.members.flatMap((member) => {
    const memory = member.kind === 'tool' ? rememberedMemory(member) : null;
    return memory === null ? [] : [{ key: member.id, memory }];
  });
  return (
    <div className={`agt-act${current === undefined ? '' : ' is-running'}`}>
      <button type="button" className="agt-act__fold" aria-expanded={expanded} onClick={onToggle} title={failed === 0 ? label : `${label} · ${failed} failed`}>
        <Chevron open={expanded} />
        <span>{label}{failed > 0 && <span className="agt-act__failed"> · {failed} failed</span>}</span>
      </button>
      {expanded && <div className="agt-act__body">{block.members.map((member) => <MemberRow key={member.id} member={member} />)}</div>}
      {!expanded && remembered.length > 0 && <div className="agt-act__body">{remembered.map(item => <RememberedRow key={item.key} memory={item.memory} />)}</div>}
    </div>
  );
}

/** A compact activity label for the review log. */
export function memberLabel(member: ActivityMember): string {
  if (member.kind === 'command') return commandLabel(member);
  if (member.kind === 'tool') return member.description ?? activityLine(member.summary) ?? toolLabel(member.name);
  return `${CHANGE_VERBS[member.change] ?? member.change} ${member.path}`;
}

export function PlanSteps({ steps, historical = false, repository }: { steps: PlanStep[]; historical?: boolean; repository?: string | null }): React.JSX.Element {
  return (
    <div className="agt-plan__steps">
      {steps.map((step, index) => {
        const running = step.state === 'IN_PROGRESS' && !historical;
        return <div className={`agt-plan__step is-${step.state.toLowerCase().replace('_', '-')}`} key={index}>
          {running
            ? <span className="agt-icon"><Spinner size={16} /></span>
            : <Glyph icon={step.state === 'COMPLETED' ? Check : step.state === 'IN_PROGRESS' ? CircleEllipsis : CircleDashed} className={step.state === 'COMPLETED' ? 'is-ok' : 'is-pending'} />}
          <span className={`agt-plan__text${running ? ' slate-shimmer' : ''}`}>{linkIssueNumbers(step.text, repository)}</span>
        </div>;
      })}
    </div>
  );
}

const OUTCOME_LABELS: Record<string, string> = {
  ALLOWED: 'Allowed once',
  DENIED: 'Denied',
  EXPIRED: 'Expired',
  CANCELLED: 'Cancelled',
};

function pendingApprovalBlock(approval: AgentPendingApprovalDto): ApprovalBlock {
  return {
    kind: 'approval', id: approval.approvalId, approvalId: approval.approvalId, taskId: approval.taskId,
    title: approval.title, detail: approval.detail, approvalKind: approval.approvalKind,
    scope: approval.scope, sandboxed: approval.sandboxed, agent: agentName(approval.source),
    decisions: approval.availableDecisions, actionable: approval.actionable,
    outcome: null, forTask: false, at: approval.occurredAt,
  };
}

/** Deadlines come from the live pending list: transcript events carry none, and a settled card then shows no countdown. */
const ApprovalDeadlines = React.createContext<ReadonlyMap<string, string>>(new Map());

function ApprovalTimeLeft({ approvalId }: { approvalId: string }): React.JSX.Element | null {
  const expiresAt = React.useContext(ApprovalDeadlines).get(approvalId);
  const left = useTimeLeft(expiresAt);
  if (expiresAt === undefined || left === null) return null;
  return <span className={`agt-appr__left${left.urgent ? ' is-urgent' : ''}`} title={`The agent stops waiting at ${clock(expiresAt)}`}>{left.text} left</span>;
}

export function PendingApprovalCard({ approval, onDecide }: {
  approval: AgentPendingApprovalDto;
  onDecide: ApprovalDecider;
}): React.JSX.Element {
  return <ApprovalView block={pendingApprovalBlock(approval)} onDecide={onDecide} />;
}

/** On a task's own page: who asks there, and the task's log, which an open question's context is built from when it shows. */
export type QuestionAsking = { who: string; log: ContextLogLine[] };

const Asking = React.createContext<(QuestionAsking & { turns: TranscriptTurn[] }) | null>(null);

/** Claude ends the label of the option it recommends with this. */
const RECOMMENDED = /\s*\(recommended\)$/i;

/** The agent's own words just before it asked, in the turn that asked. */
function askedWords(turns: TranscriptTurn[], approvalId: string): string | null {
  for (const turn of turns) {
    const at = turn.blocks.findIndex((block) => block.kind === 'approval' && block.approvalId === approvalId);
    if (at < 0) continue;
    const words = turn.blocks.slice(0, at).findLast((block) => block.kind === 'text' && block.role === 'commentary' && block.text.trim() !== '');
    return words?.kind === 'text' ? words.text.trim() : null;
  }
  return null;
}

/** Half-written answers by request. A card goes away with its page or with its part of the log, and goes on from here when it is back. */
const halfWritten = new Map<string, { chosen: Record<string, string[]>; typed: Record<string, string> }>();

/**
 * A question Claude asked, as Slate's DecisionRequest in place of an allow over raw tool input: the question, on a task's own page why it
 * asks and what it did just before, its own options with the user's words as one more, then Send.
 */
function QuestionView({ block, questions, allow, deny, suggestion, sent, failure, onDecide }: {
  block: ApprovalBlock;
  questions: ApprovalQuestion[];
  allow: AgentApprovalDecision;
  deny: AgentApprovalDecision;
  suggestion: AssistantSuggestionDto | null;
  sent: AgentApprovalDecision | null;
  failure: string | null;
  onDecide: (decision: AgentApprovalDecision, answers?: Record<string, string>) => void;
}): React.JSX.Element {
  const [chosen, setChosen] = useState<Record<string, string[]>>(halfWritten.get(block.approvalId)?.chosen ?? {});
  const [typed, setTyped] = useState<Record<string, string>>(halfWritten.get(block.approvalId)?.typed ?? {});
  // A ChoiceGroup whose value is cleared shows its own last pick again, so words typed over a pick start a new group.
  const [cleared, setCleared] = useState<Record<string, number>>({});
  const answers = questionAnswers(questions, chosen, typed);
  const asking = React.useContext(Asking);
  // The Assistant's pick comes in while the card waits; it fills only a card the user has not started answering.
  const touched = useRef(halfWritten.has(block.approvalId));
  useEffect(() => {
    if (suggestion?.pick !== 'ANSWER' || touched.current) return;
    setChosen(Object.fromEntries(Object.entries(suggestion.answers).map(([question, label]) => [question, [label]])));
  }, [suggestion]);
  useEffect(() => { if (touched.current) halfWritten.set(block.approvalId, { chosen, typed }); }, [block.approvalId, chosen, typed]);
  // On a one-answer question the typed answer is one more choice, so picking one clears the other.
  const pick = (question: ApprovalQuestion, label: string): void => {
    touched.current = true;
    if (!question.multiSelect) setTyped((current) => ({ ...current, [question.question]: '' }));
    setChosen((current) => {
      const picked = current[question.question] ?? [];
      if (!question.multiSelect) return { ...current, [question.question]: [label] };
      return { ...current, [question.question]: picked.includes(label) ? picked.filter((one) => one !== label) : [...picked, label] };
    });
  };
  const type = (question: ApprovalQuestion, text: string): void => {
    touched.current = true;
    if (!question.multiSelect && (chosen[question.question] ?? []).length > 0) {
      setChosen((current) => ({ ...current, [question.question]: [] }));
      setCleared((current) => ({ ...current, [question.question]: (current[question.question] ?? 0) + 1 }));
    }
    setTyped((current) => ({ ...current, [question.question]: text }));
  };
  const [first] = questions;
  const single = questions.length === 1;
  const who = asking?.who;
  const words = asking === null ? null : askedWords(asking.turns, block.approvalId);
  // Its last words stand under the steps, not among them too.
  const repeated = asking?.log.findLast((line) => line.kind === 'message' && typeof line.text === 'string' && line.text.trim() === words);
  const recommended = <><Sparkle aria-hidden="true" />Recommended</>;
  const shown = ({ label, description }: ApprovalQuestion['options'][number]) => ({ title: label.replace(RECOMMENDED, ''),
    description: description === '' ? undefined : description, badge: RECOMMENDED.test(label) ? recommended : undefined });
  const answer = (question: ApprovalQuestion): React.JSX.Element => {
    const picked = chosen[question.question] ?? [];
    const own = typed[question.question] ?? '';
    return (
      <div className="agt-ask__question" key={question.question} inert={sent !== null}>
        {!single && <p className="agt-ask__asked">{question.question}</p>}
        {question.multiSelect
          // Slate's Choice is one answer of several; a question that takes several draws the same rows as checkboxes.
          ? <div className="slate-choices" role="group" aria-label={question.question}>
            {question.options.map((option) => {
              const on = picked.includes(option.label);
              const { title, description, badge } = shown(option);
              return <button key={option.label} type="button" role="checkbox" aria-checked={on} data-checked={on ? '' : undefined}
                className="slate-choice agt-ask__check" onClick={() => pick(question, option.label)}>
                <span className="slate-choice-dot" aria-hidden="true" />
                <span className="slate-choice-body"><span className="slate-choice-title">{title}</span>
                  {description !== undefined && <span className="slate-choice-desc">{description}</span>}</span>
                {badge !== undefined && <span className="slate-choice-badge">{badge}</span>}
              </button>;
            })}
          </div>
          : <ChoiceGroup key={cleared[question.question] ?? 0} aria-label={question.question} value={picked[0]} onValueChange={(label) => pick(question, label)}>
            {question.options.map((option) => <Choice key={option.label} value={option.label} {...shown(option)} />)}
          </ChoiceGroup>}
        <Textarea {...TO_AGENT} className={`min-h-9 resize-none py-[7px] own-answer${own.trim() === '' ? '' : ' is-picked'}`} rows={1} aria-label={`Your own answer: ${question.question}`}
          // Words typed on a question that takes several answers go with the picks, not instead of them.
          placeholder={who === undefined || question.multiSelect ? 'Or type your own answer' : `Or tell ${who} what to do instead`}
          // The backend drops an answer over 8 KiB, which would send the question back unanswered.
          maxLength={4000} value={own} onChange={(event) => type(question, event.target.value)} />
      </div>
    );
  };
  return (
    <div className="agt-appr agt-ask" role="group" aria-label={`Question: ${first.question}`}>
      <DecisionRequest
        question={single ? first.question : who === undefined ? undefined : `${who} has ${plural(questions.length, 'question')} before it goes on.`}
        context={asking !== null && <QuestionContext folded log={asking.log.filter((line) => line !== repeated)}
          last={words === null ? undefined : { text: words, time: stepTime(block.at), dateTime: block.at }} />}
        actions={<>
          <Button size="sm" type="button" pending={sent === allow} disabled={sent === deny || questions.some((question) => answers[question.question] === undefined)}
            aria-label={`Send answer: ${first.question}`} onClick={() => onDecide(allow, answers)}>Send answer</Button>
          <Button size="sm" variant="ghost" type="button" pending={sent === deny} disabled={sent === allow} aria-label={`Dismiss question: ${first.question}`}
            onClick={() => onDecide(deny)}>Dismiss</Button>
          <NotSent failure={failure} />
          <ApprovalTimeLeft approvalId={block.approvalId} />
        </>}>
        {questions.map(answer)}
        {suggestion?.pick === 'ANSWER' && <AssistantPick verb="Suggested" because={suggestion.because} />}
      </DecisionRequest>
    </div>
  );
}

/** What the Assistant would decide on a card that waits for the user, and why, from the user's own requests in the task. */
function AssistantPick({ verb, because }: { verb: string; because: string }): React.JSX.Element {
  return <div className="agt-appr__pick">
    <Glyph icon={Sparkle} />
    <span className="agt-appr__pick-verb">{verb}</span>
    <span className="agt-appr__pick-why">{because}</span>
  </div>;
}

/** Why the last answer did not reach the agent, beside the buttons that send it again. */
function NotSent({ failure }: { failure: string | null }): React.JSX.Element | null {
  return failure === null ? null : <span className="agt-appr__failed" role="alert"><CircleAlert aria-hidden="true" /><span>{failure}</span></span>;
}

type WrongTarget = { approvalId: string } | { answerTurnId: string };
type WrongState = 'idle' | 'busy' | 'done' | 'failed';
const WRONG_LABELS: Record<WrongState, string> = { idle: 'Wrong', busy: 'Wrong', done: 'Marked wrong', failed: 'Retry' };
const WRONG_TITLES: Record<WrongState, string> = {
  idle: 'The Assistant should not have decided this; it asks you next time', busy: 'Marking it wrong…',
  done: 'The Assistant asks you about these next time', failed: 'Could not mark it wrong; try again',
};

/** Tells the Assistant an answer it gave for the user was wrong, which moves that kind of decision down to asking first. */
function useWrongMark(): [WrongState, (target: WrongTarget) => void] {
  const [state, setState] = useState<WrongState>('idle');
  const mark = useCallback((target: WrongTarget) => {
    const send = window.bridge?.markAssistantDecisionWrong;
    if (send === undefined) { setState('failed'); return; }
    setState('busy');
    void send(target).then(() => setState('done'), () => setState('failed'));
  }, []);
  return [state, mark];
}

export function WrongDecision({ target }: { target: WrongTarget }): React.JSX.Element {
  const [state, mark] = useWrongMark();
  if (state === 'done') return <span className="agt-wrong" title={WRONG_TITLES.done}>{WRONG_LABELS.done}</span>;
  return <Button variant="ghost" size="xs" type="button" className="agt-wrong hover:text-destructive" pending={state === 'busy'} title={WRONG_TITLES[state]}
    onClick={() => mark(target)}>{WRONG_LABELS[state]}</Button>;
}

/**
 * An approval or a question, from the card that asks to the one line it becomes. The pressed button waits in its place and nothing else can
 * be pressed. The line comes from the decision made here, so it is there with the reply, and the event that follows changes nothing.
 */
function ApprovalView({ block, onDecide }: { block: ApprovalBlock; onDecide?: ApprovalDecider }): React.JSX.Element {
  const [answer, setAnswer] = useState<{ decision: AgentApprovalDecision; arrived: boolean } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const asking = React.useContext(Asking);
  const decide = (decision: AgentApprovalDecision, answers?: Record<string, string>): void => {
    if (onDecide === undefined) return;
    setAnswer({ decision, arrived: false });
    setFailure(null);
    onDecide(block.approvalId, decision, answers).then(() => { halfWritten.delete(block.approvalId); setAnswer({ decision, arrived: true }); }, (cause: unknown) => {
      setAnswer(null);
      setFailure(unconfirmedRequest(cause) ? errorMessage(cause) : `Not sent. ${errorMessage(cause)}`);
    });
  };
  // As the log says it, or as it was decided here until the log does.
  const settled = block.outcome !== null && (answer === null || block.outcome !== SETTLED) ? block
    : answer !== null && (answer.arrived || block.outcome !== null)
      ? { ...block, outcome: answer.decision === 'DENY' ? 'DENIED' : 'ALLOWED', forTask: answer.decision === 'ALLOW_FOR_TASK' } : null;
  // It ended before the answer was sent, such as when its time ran out. The words written for it go to the message box.
  const missed = answer === null && block.outcome !== null && block.outcome !== SETTLED;
  useEffect(() => {
    const written = missed ? halfWritten.get(block.approvalId) : undefined;
    if (written === undefined) return;
    halfWritten.delete(block.approvalId);
    const words = Object.values(written.typed).map(text => text.trim()).filter(text => text !== '').join('\n\n');
    if (words !== '' && block.outcome !== 'ALLOWED') prepareAgentInput(block.taskId, words);
  }, [block.approvalId, block.outcome, block.taskId, missed]);
  // The card closes over its line as it was asked.
  const card = useRef({ block, asking });
  if (settled === null) card.current = { block, asking };
  const [open, setOpen] = useState(settled === null);
  if (settled === null && !open) setOpen(true);
  return <div className={`agt-settle${open && settled !== null ? ' is-closing' : ''}`}>
    {settled !== null && <SettledApproval block={settled} failure={settled.outcome === SETTLED ? failure : null} />}
    {open && <Asking.Provider value={card.current.asking}>
      <div className="agt-settle__card" inert={settled !== null} onAnimationEnd={event => { if (event.target === event.currentTarget) setOpen(false); }}>
        <OpenApproval block={card.current.block} sent={answer?.decision ?? null} failure={failure} onDecide={decide} />
      </div>
    </Asking.Provider>}
  </div>;
}

function SettledApproval({ block, failure }: {
  block: ApprovalBlock;
  /** Why the answer given here did not count, until the log says how the request ended. */
  failure: string | null;
}): React.JSX.Element {
  const questions = approvalQuestions(block);
  const asked = block.approvalKind === 'TOOL' ? writeAsked(block) : null;
  const allowed = block.outcome === 'ALLOWED';
  const decided = allowed && block.authorization?.ruleId === DECIDE_FOR_ME;
  const outcome = decided && block.authorization != null
    ? `Decided for you${block.authorization.reason == null ? '' : ` · ${block.authorization.reason}`}`
    : allowed && block.authorization != null ? `Allowed under ${block.authorization.ruleName}`
    : allowed && questions.length > 0 ? 'Answered'
    : block.outcome === 'DENIED' && questions.length > 0 ? 'Dismissed'
    : allowed && block.forTask ? 'Allowed for this task'
      : OUTCOME_LABELS[block.outcome ?? ''] ?? block.outcome;
  return (
    <div className="agt-appr-done" role="group" aria-label={`Approval: ${block.title}`}>
      {/* A denial is the user's own choice, so it isn't red. */}
      <Glyph icon={allowed ? ShieldCheck : ShieldX} className={allowed ? 'is-ok' : 'is-pending'} />
      <span>{outcome} —</span>
      {/* The tool input is only readable as a question once it is one. The words of a write are in its tip. */}
      <span className={questions.length > 0 || asked !== null ? undefined : 'agt-mono'} title={asked === null ? undefined : block.detail}>
        {questions.length > 0 ? questions.map((question) => question.question).join(' ') : asked !== null ? askedLine(asked) : block.detail}
      </span>
      {decided && <WrongDecision target={{ approvalId: block.approvalId }} />}
      <NotSent failure={failure} />
    </div>
  );
}

function OpenApproval({ block, sent, failure, onDecide }: {
  block: ApprovalBlock;
  /** The decision on its way. */
  sent: AgentApprovalDecision | null;
  failure: string | null;
  onDecide: (decision: AgentApprovalDecision, answers?: Record<string, string>) => void;
}): React.JSX.Element {
  const decisions = approvalDecisions(block);
  const questions = approvalQuestions(block);
  const suggestion = useAssistantSuggestion(block.actionable ? block.approvalId : null);
  const allow = decisions.find((choice) => choice.decision === 'ALLOW');
  const deny = decisions.find((choice) => choice.decision === 'DENY');
  if (questions.length > 0 && allow !== undefined && deny !== undefined) {
    return <QuestionView block={block} questions={questions} allow={allow.decision} deny={deny.decision} suggestion={suggestion} sent={sent} failure={failure} onDecide={onDecide} />;
  }
  const asked = block.approvalKind === 'TOOL' ? writeAsked(block) : null;
  if (asked !== null && allow !== undefined && deny !== undefined) {
    return <WriteCard asked={asked} label={block.title} left={<ApprovalTimeLeft approvalId={block.approvalId} />} sent={sent === null ? null : sent === allow.decision ? 'allow' : 'deny'}
      failure={<NotSent failure={failure} />} onAllow={() => onDecide(allow.decision)} onDeny={() => onDecide(deny.decision)}>
      {suggestion?.pick === 'ALLOW' && <AssistantPick verb="Would allow" because={suggestion.because} />}</WriteCard>;
  }
  return <ApprovalCard block={block} left={<ApprovalTimeLeft approvalId={block.approvalId} />} sent={sent} failure={<NotSent failure={failure} />} onDecide={onDecide}>
    {suggestion?.pick === 'ALLOW' && <AssistantPick verb="Would allow" because={suggestion.because} />}</ApprovalCard>;
}

export function BlockView({ block, repository, activityChoice, agentLabels, onToggleActivity, onDecide, onOpenAgent }: {
  block: TurnBlock;
  /** `owner/repo` a bare `#1234` in the text refers to. */
  repository?: string | null;
  activityChoice: Record<string, boolean>;
  agentLabels: Record<string, string>;
  onToggleActivity: (id: string, open: boolean) => void;
  onDecide?: ApprovalDecider;
  onOpenAgent?: (threadId: string) => void;
}): React.JSX.Element | null {
  switch (block.kind) {
    case 'text': {
      const markdown = renderMarkdown(block.text, repository);
      if (block.role === 'reasoning') return <div className="agt-reasoning">{markdown}</div>;
      if (block.role === 'planText') {
        return (
          <div className="agt-plan">
            <div className="agt-plan__head"><Glyph icon={ListChecks} /><span className="agt-label">Plan</span></div>
            <div className="agt-text">{markdown}</div>
          </div>
        );
      }
      return <div className="agt-text">{markdown}</div>;
    }
    case 'plan':
      if (block.steps.length === 0) return null;
      return (
        <div className="agt-plan">
          <PlanSteps steps={block.steps} historical={block.historical} repository={repository} />
        </div>
      );
    case 'activity': {
      const expanded = activityChoice[block.id] === true;
      return <ActivityView block={block} expanded={expanded} onToggle={() => onToggleActivity(block.id, !expanded)} />;
    }
    case 'approval':
      return <ApprovalView block={block} onDecide={onDecide} />;
    case 'agents':
      return <AgentsRow block={block} agentLabels={agentLabels} onOpenAgent={onOpenAgent} />;
    case 'error':
      return <div className="agt-error" role="alert"><Glyph icon={CircleAlert} className="is-failed" /><span>{block.message}{block.retryable ? ' — retrying' : ''}</span></div>;
    case 'note':
      return <div className="agt-note"><Glyph icon={TriangleAlert} className="is-warn" /><span>{linkIssueNumbers(block.text, repository)}</span></div>;
    default:
      return <></>;
  }
}

/** How each subagent of a log stands, for the one row that names it; null outside a log. */
const Subagents = React.createContext<{ stands: ReturnType<typeof subagentStands>; over: boolean } | null>(null);

/** A log whose subagents each have one row, which keeps its place and says what became of them. */
export function SubagentRows({ blocks, over, children }: { blocks: TurnBlock[]; over: boolean; children: React.ReactNode }): React.JSX.Element {
  const value = useMemo(() => ({ stands: subagentStands(blocks), over }), [blocks, over]);
  return <Subagents.Provider value={value}>{children}</Subagents.Provider>;
}

const SUBAGENT_MARKS = { started: <Spinner size={14} />, finished: <Check aria-hidden="true" />, failed: <CircleX className="is-failed" aria-hidden="true" />, stopped: <CircleStop aria-hidden="true" /> };

function AgentsRow({ block, agentLabels, onOpenAgent }: {
  block: TurnBlock & { kind: 'agents' };
  agentLabels: Record<string, string>;
  onOpenAgent?: (threadId: string) => void;
}): React.JSX.Element | null {
  const log = React.useContext(Subagents);
  const threadIds = block.threadIds.filter(threadId => (log?.stands.get(threadId)?.row ?? block.id) === block.id);
  if (threadIds.length === 0) return null;
  return <div className="agt-agents">{threadIds.map((threadId) => {
    const label = agentLabels[threadId] ?? 'Agent';
    const phase = log?.stands.get(threadId)?.phase ?? block.phase;
    // Whoever is still at it once the log ends is only heard of later.
    const stands = phase !== 'started' ? phase : log?.over === false ? 'at work' : null;
    const says = stands === null ? '' : `, ${stands}`;
    return <button type="button" className="agt-agent-chip" key={threadId} onClick={() => onOpenAgent?.(threadId)} aria-label={`${agentDisplayName(label)}${says}`} title={`Open this agent${says}`}>
      <AgentMark name={label} />{agentDisplayName(label)}{stands !== null && SUBAGENT_MARKS[phase]}
    </button>;
  })}</div>;
}

const PENDING = 'pending-message';

/** A message on its way, as the log will hold it. */
function sentMessage({ text, attachments, delivery }: PendingMessage, now: number): TranscriptTurn['users'][number] {
  return { id: PENDING, text, attachments, delivery, at: new Date(now).toISOString() };
}

const still = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** What a turn did, line by line. When it folds by itself the lines in sight close over a moment, so what stays is seen to stay. */
function TurnLog({ open, soft, children }: { open: boolean; soft: boolean; children: () => React.ReactNode }): React.JSX.Element | null {
  const box = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(open);
  if (drawn !== open && (open || !soft)) setDrawn(open);
  useLayoutEffect(() => {
    const log = box.current, view = log?.closest('.agt-transcript');
    if (open || !drawn || log === null || view == null) return undefined;
    const { top, bottom } = log.getBoundingClientRect(), sight = view.getBoundingClientRect(), fromTop = top >= sight.top;
    const height = fromTop ? Math.min(bottom, sight.bottom) - top : bottom - sight.top;
    if (height <= 0 || still()) { setDrawn(false); return undefined; }
    log.style.justifyContent = fromTop ? 'flex-start' : 'flex-end';
    // It stays closed until it is taken away, or its whole height would be back for a frame.
    const closing = log.animate({ height: [`${height}px`, '0px'], opacity: [1, 0] }, { duration: 220, easing: 'cubic-bezier(.4, 0, .15, 1)', fill: 'forwards' });
    closing.onfinish = () => setDrawn(false);
    return () => closing.cancel();
  }, [open, drawn]);
  return drawn ? <div ref={box} className={`agt-log${open ? '' : ' is-closing'}`} inert={!open}>{children()}</div> : null;
}

/** Mirrors SentWords: what the message is about on the first line, the person's words after what their agent reads first. */
const localReviewPrompt = /^Private (?:local review comment|learning discussion|review finding|shared talk) (\S+)\.\n[\s\S]*?\n\nUser comment:\n([\s\S]*)$/;

export function TurnView({ turn, agent = 'dev', repository, workItem, first, open, now, models, durableTurns, durableTurnsLoading = false, activityChoice, previews, agentLabels, onToggle, onToggleActivity, onDecide, onOpenAgent, generatedRequest = false, generatedBranch = null, turnRequest, localReview, discussions, reviewRequests, issueSource, jiraSource, onOpenReview, onOpenDiscussion, onSelectPassage, discussionBusy = false, focusedDiscussion, onHoverDiscussion, latest = false, atWork = false, followed = true, chosen = false, sending = null, starting, planInButton = false, before, onUseAgain, children }: {
  localReview?: LocalReviewThreads;
  discussions?: TaskDiscussionDto[];
  onOpenDiscussion?: (discussionId: string) => void;
  focusedDiscussion?: string | null;
  onHoverDiscussion?: (discussionId: string | null) => void;
  onSelectPassage?: (passage: SelectedPassage, question: string, files?: AddedFile[]) => Promise<unknown>;
  /** Another discussion on the task is being answered. */
  discussionBusy?: boolean;
  /** Draws the turn's opening request in place of the bubble; gets the exact prompt the agent received. */
  turnRequest?: (prompt: string) => React.ReactNode;
  reviewRequests?: readonly ReviewRequest[];
  issueSource?: AgentIssueSourceDto | null;
  jiraSource?: JiraTaskSource | null;
  onOpenReview?: (target: ReviewRequestTarget) => void;
  latest?: boolean;
  /** The agent is at it now. */
  atWork?: boolean;
  /** Its reader is at the end of the log. Nothing folds under one who reads further up. */
  followed?: boolean;
  /** Open or folded because the user said so. */
  chosen?: boolean;
  /** A message on its way into this turn, after all it has done so far. */
  sending?: PendingMessage | null;
  /** How far a turn is that has not begun, such as "Sending…". Its head says so, so nothing is pushed down when the work starts. */
  starting?: string | null;
  /** The button above the composer shows this turn's plan, so its log leaves it out. */
  planInButton?: boolean;
  /** The record of the turn above it, to say what is new in this one. */
  before?: AgentTurnDto;
  /** Puts a message back into the box; given for the turn that ends the log. */
  onUseAgain?: UseAgain;
  children?: React.ReactNode;
  generatedRequest?: boolean;
  generatedBranch?: string | null;
  turn: TranscriptTurn;
  /** Whose work it is. */
  agent?: BotName;
  repository?: string | null;
  workItem?: TaskWorkItem | null;
  first: boolean;
  open: boolean;
  now: number;
  models: ModelOptionDto[];
  durableTurns: Record<string, AgentTurnDto>;
  /** Missing durable turns are still being read; see AgentConversation. */
  durableTurnsLoading?: boolean;
  activityChoice: Record<string, boolean>;
  previews: Record<string, AttachmentPreview>;
  agentLabels: Record<string, string>;
  onToggle: () => void;
  onToggleActivity: (id: string, open: boolean) => void;
  onDecide?: ApprovalDecider;
  onOpenAgent?: (threadId: string) => void;
}): React.JSX.Element {
  const asking = (block: TurnBlock): boolean => block.kind === 'approval' && block.actionable && block.outcome === null;
  const [wrong, markWrong] = useWrongMark();
  const [watched, setWatched] = useState(atWork);
  if (atWork && !watched) setWatched(true);
  const waiting = turn.blocks.some(asking);
  const running = turn.startedAt !== null && turn.endedAt === null;
  const live = running && !waiting;
  const begun = turn.startedAt !== null || turn.blocks.length > 0;
  // A message sent while the log runs ends the log so far, which then reads as finished work, and starts a
  // section of its own: the agent's work after it shows under it, not under the turn's opening message.
  const sections: Array<{ key: string; from: number; users: Array<[TranscriptTurn['users'][number], number]> }> = [{ key: '', from: 0, users: [] }];
  turn.users.forEach((user, index) => {
    const from = user.blocksBefore ?? 0;
    const last = sections[sections.length - 1];
    if (from === last.from) last.users.push([user, index]);
    else sections.push({ key: user.id, from, users: [[user, index]] });
  });
  const [earlierOpen, setEarlierOpen] = useState<Record<string, boolean>>({});
  // A part that ends under someone who reads further up stays open, as a whole turn does.
  const newest = sections[sections.length - 1].key;
  const [part, setPart] = useState(newest);
  if (part !== newest) {
    setPart(newest);
    if (open && !followed) setEarlierOpen({ ...earlierOpen, [part]: true });
  }
  const durable = turn.turnId === null ? undefined : durableTurns[turn.turnId];
  // What the agent got comes into the turn's record a moment after the turn is there.
  const [unstarted, setUnstarted] = useState(false);
  if (atWork && durable !== undefined && durable.start == null && !unstarted) setUnstarted(true);
  const opening = turn.users[0];
  const failed = turn.outcome === 'failed' || turn.outcome === 'interrupted';
  // A turn that failed says why in the line that ends it, so not in one of its own above that too.
  const last = turn.blocks.at(-1), reason = failed && last?.kind === 'error' ? last : null;
  const failedAgents = [...subagentStands(turn.blocks).values()].filter(({ phase }) => phase === 'failed').length;
  const model = durable?.settings ? runsWith(models, durable.settings) : null;
  // Development follow-up and CI repair prompts open with these lines. They only delay the message; the
  // durable turn alone decides between card and bubble, so a typed lookalike still shows as sent.
  const openingPending = durableTurnsLoading && durable === undefined && turn.turnId !== null && /^(?:Shifting · |Verified current CI context:\n)/.test(opening?.text ?? '');
  const [rule, refreshRule] = useRuleSource(durable?.id, durable?.rule);
  const generated = opening?.delivery !== 'TURN' ? null : developmentTurnRequest(durable, opening.text, generatedBranch) ?? workflowRequest(durable, opening.text)
    ?? assistantAnswer(durable, opening.text) ?? ciAutofixRequest(durable, opening.text);
  // Legacy source responses lack the ID; ordinal 1 is known only when history includes its beginning.
  const jiraRequest = jiraSource != null && turn.turnId != null && (jiraSource.initialTurnId != null
    ? turn.turnId === jiraSource.initialTurnId : first && turn.ordinal === 1);
  const issueRequest = issueSource != null && turn.turnId != null && (issueSource.initialTurnId != null
    ? turn.turnId === issueSource.initialTurnId : first && turn.ordinal === 1);
  /** What a message stands for when it is not the user's own words: the card that shows it in their place. */
  const requestOf = (user: TranscriptTurn['users'][number], index: number) => {
    const linked = (message: LocalReviewMessageDto) => message.author === 'USER'
      && (message.messageEventId === user.id || (index === 0 && user.delivery !== 'STEER' && turn.turnId !== null && message.turnId === turn.turnId));
    // A thread read links a sent reply to its turn only on its next poll. Until then the prompt names its
    // thread, an id nobody types, and ends with the reply, so the card shows from the first frame.
    const sent = localReviewPrompt.exec(user.text);
    const localThread = localReview?.threads.find(thread => thread.messages.some(linked))
      ?? (sent === null ? undefined : localReview?.threads.find(thread => thread.id === sent[1]));
    const localMessage = localThread?.messages.find(linked)
      ?? localThread?.messages.findLast(message => message.author === 'USER' && message.body === sent?.[2]);
    const reviewRequest = reviewRequests?.find(message => message.messageEventId === user.id
      || (index === 0 && user.delivery !== 'STEER' && turn.turnId !== null && message.turnId === turn.turnId));
    const startsTurn = index === 0 && user.delivery === 'TURN';
    const openingRequest = startsTurn ? turnRequest?.(user.text) ?? null : null;
    const reviewed = reviewRequest ?? findingFixRequest(user.text, durable?.taskId);
    const firstWords = localThread?.messages.find(message => message.author === 'USER');
    const found: Instruction | null = localThread !== undefined && localReview !== undefined ? {
      icon: localMessage !== undefined && firstWords?.id === localMessage.id ? MessageCircleQuestion : MessageSquareReply,
      title: quotedTitle(localMessage?.body ?? sent?.[2] ?? firstWords?.body ?? ''), from: 'you',
      about: localThread.learningAnchor?.title ?? `${localThread.path.slice(localThread.path.lastIndexOf('/') + 1)}:${localThread.line}`,
      card: <LocalReviewThreadCard {...localReview} thread={localThread} />,
      // A code thread lives in Changes, not Summary, so only its card here has it, with the whole thread and Reply.
      links: onOpenReview === undefined || !localThread.learningAnchor ? [] : [{ label: 'Open in Agent review', onActivate: () => onOpenReview({ kind: 'local', threadId: localThread.id }) }],
    } : openingRequest !== null ? null
      : startsTurn && jiraRequest && jiraSource != null ? { icon: JiraIcon, title: `Start on “${jiraSource.title}”`, from: 'you', about: jiraSource.key }
      : startsTurn && issueRequest && issueSource != null ? { icon: CircleDot, title: `Start on “${issueSource.title}”`, from: 'you', about: `${issueSource.repo.slice(issueSource.repo.indexOf('/') + 1)} #${issueSource.number}` }
      : reviewed ?? commentFixRequest(user.text) ?? reviewFixRequest(user.text) ?? heldRequest(user.text) ?? rulesCheckRequest(user.text) ?? reviewRoundRequest(user.text) ?? goOnRequest(user.text)
        ?? conflictFixRequest(user.text) ?? homeFixRequest(user.text) ?? slackHandoffRequest(user.text) ?? (index === 0 ? generated : null);
    const byRule = index === 0 && user.delivery !== 'STEER' ? rule : null;
    if (found === null) return { sent, localThread, startsTurn, openingRequest, byRule, instruction: null };
    const target = reviewed?.target, answerTurnId = found.from === 'assistant' ? turn.turnId : null;
    const links: InstructionLink[] = [...found.links ?? [],
      ...onOpenReview === undefined || target === undefined ? [] : [{ label: target.kind === 'finding' ? 'Open the finding' : 'Open in Agent review', onActivate: () => onOpenReview(target) }],
      ...answerTurnId === null ? [] : [{ label: wrong === 'idle' ? 'That was wrong' : WRONG_LABELS[wrong], title: WRONG_TITLES[wrong], onActivate: () => { if (wrong === 'idle' || wrong === 'failed') markWrong({ answerTurnId }); } }],
      ...byRule === null ? [] : [{ label: 'See all it did', title: 'What this rule did, in Settings', onActivate: () => { window.location.hash = ruleRoute(byRule.id); } }]];
    const sentAt = Number.isNaN(Date.parse(user.at)) ? null : factTime(exactTime(user.at));
    const facts: InstructionFact[] = [...found.facts ?? [], ...byRule !== null ? ruleFacts(byRule, user.at)
      : found.because !== undefined ? [['Started by', [found.because, sentAt].filter(Boolean).join(' · ')] as InstructionFact] : sentAt === null ? [] : [['Sent', sentAt] as InstructionFact]];
    const instruction: Instruction = { ...found, links, facts, ...byRule === null ? {} : { from: 'rule' as const, name: `Your rule “${byRule.name}”` } };
    return { sent, localThread, startsTurn, openingRequest, byRule, instruction };
  };
  const ownWords = (): boolean => {
    if (generatedRequest || opening === undefined) return false;
    const { sent, openingRequest, instruction } = requestOf(opening, 0);
    return sent === null && openingRequest === null && instruction === null;
  };
  const renderUser = (user: TranscriptTurn['users'][number], index: number): React.ReactNode => {
    const { sent, startsTurn, openingRequest, byRule, instruction } = requestOf(user, index);
    const way = user.id === PENDING ? sending?.unconfirmed ? 'Checking acceptance…' : 'Sending…' : user.delivery === 'STEER' ? 'Steered into the running turn' : 'Queued';
    // Pages the message attached show as the chips its composer showed; their pictures leave the row of images.
    const { words, pages } = splitPages(user.text);
    const pictureNames = new Set(pages.flatMap(page => page.kind === 'picture' ? [page.name] : []));
    const images = user.attachments.filter(attachment => !pictureNames.has(attachment.name));
    const files = images.length > 0 && <div className="agt-user__files">
      {images.map(attachment => <AttachmentTile key={attachment.id} attachment={attachment} preview={previews[attachment.id]} />)}
    </div>;
    const pageChips = <PageChips pages={pages} thumbnail={name => {
      const picture = user.attachments.find(attachment => attachment.name === name);
      const preview = picture === undefined ? undefined : previews[picture.id];
      return preview?.status === 'ready' ? preview.url : undefined;
    }} />;
    return (
      <React.Fragment key={user.id}>
        {first && index === 0 && <div className="agt-stamp">{stamp(user.at, now)}</div>}
        {startsTurn && openingPending ? null : instruction !== null ? (
          <div className="agt-user" data-history-anchor={user.id}>
            <InstructionCard {...instruction} note={user.id === PENDING ? way : undefined} onOpen={byRule === null ? undefined : refreshRule} prompt={user.text}>{files}</InstructionCard>
          </div>
        ) : <div className="agt-user" data-history-anchor={user.id}>
          {openingRequest !== null ? openingRequest : (
            <WorkItemPrompt source={first && turn.ordinal === 1 && startsTurn && !generatedRequest ? workItem : null} attachments={files}>
              <div className="agt-user__bubble">
                {generatedRequest && startsTurn && (
                  <div className="agt-user__attribution">Shifting · Review request</div>
                )}
                {pageChips}
                {files}
                {(sent?.[2] ?? words) !== '' && <div><PickedText text={sent?.[2] ?? words} plain={part => linkIssueNumbers(part, repository)} /></div>}
                {user.delivery !== 'TURN' && (
                  <div className="agt-muted agt-small agt-user__delivery">
                    <Glyph icon={user.delivery === 'STEER' ? CornerDownRight : ListPlus} />
                    <span>{way}</span>
                  </div>
                )}
              </div>
            </WorkItemPrompt>
          )}
        </div>}
        {user.brief != null && <AssistantNotes notes={user.brief} />}
      </React.Fragment>
    );
  };
  return (
    <section className={`agt-turn${latest ? ' is-latest' : ''}${waiting ? ' is-asking' : ''}`} data-history-anchor={turnKey(turn.turnId)} aria-label={turn.ordinal > 0 ? `Turn ${turn.ordinal}` : 'Turn'}>
      <SubagentRows blocks={turn.blocks} over={turn.endedAt !== null}>{sections.map((section, sectionIndex) => {
        const next = sections[sectionIndex + 1];
        const current = next === undefined;
        const sectionOpen = current ? open : earlierOpen[section.key] ?? false;
        const startedAt = sectionIndex === 0 ? turn.startedAt : section.users[0][0].at;
        const span: TranscriptTurn = current ? { ...turn, startedAt } : { ...turn, startedAt, endedAt: next.users[0][0].at, outcome: 'completed' };
        const blocks = turn.blocks.slice(section.from, next?.from).filter(block => block !== reason && !(planInButton && block.kind === 'plan'));
        // Pending questions have no duplicate card above the transcript, so they show in a folded log too.
        const asked = waiting ? blocks.filter(asking) : [];
        const status = !begun ? starting : sectionIndex === 0 ? turnLabel(span, now, current && waiting) : turnStatus(span, now, current && waiting) ?? 'Working';
        return <React.Fragment key={section.key}>
          {section.users.map(([user, index]) => renderUser(user, index))}
          {sectionIndex === 0 && agent === 'dev' && durable?.start != null && <StartedWith start={durable.start} repository={repository} arrives={unstarted} />}
          {status != null && (
            <button type="button" className="agt-turn__head" aria-expanded={sectionOpen} disabled={!begun}
              onClick={current ? onToggle : () => setEarlierOpen(choice => ({ ...choice, [section.key]: !sectionOpen }))} title={begun ? "Show or hide this turn's log" : undefined}>
              {current && (live || !begun) ? <WorkingLabel className="agt-turn__label" text={status} /> : <span className="agt-turn__label">{status}</span>}
              {begun && <Chevron open={sectionOpen} />}
            </button>
          )}
          <TurnLog open={sectionOpen || asked.length > 0} soft={watched && (current ? !chosen : earlierOpen[section.key] === undefined)}>{() => (sectionOpen || asked.length === 0 ? blocks : asked).map((block) => (
            <div key={block.id} data-history-anchor={'anchorId' in block ? block.anchorId : block.id}><BlockView
              block={block}
              repository={repository}
              activityChoice={activityChoice}
              agentLabels={agentLabels}
              onToggleActivity={onToggleActivity}
              onDecide={onDecide}
              onOpenAgent={onOpenAgent}
            /></div>
          ))}</TurnLog>
        </React.Fragment>;
      })}</SubagentRows>
      {turn.answer !== null && (
        <div className="agt-answer" data-history-anchor={turn.answer.anchorId ?? turn.answer.id}>
          <DiscussableAnswer
            turnId={turn.turnId}
            text={turn.answer.text}
            repository={repository}
            streaming={!turn.answer.complete}
            discussions={(discussions ?? []).filter(discussion => discussion.turnId === turn.turnId)}
            focused={focusedDiscussion}
            busy={discussionBusy}
            onSelect={onSelectPassage}
            onOpen={onOpenDiscussion}
            onHover={onHoverDiscussion}
          />
        </div>
      )}
      {turn.endedAt !== null && <TurnReceipt turn={turn} durable={durable} model={model} isNewModel={before?.settings != null && model !== runsWith(models, before.settings)}
        failure={reason?.message ?? null} failedAgents={failedAgents} watched={watched}
        onAgain={failed && onUseAgain !== undefined && ownWords() ? () => onUseAgain(opening.text, opening.attachments) : undefined} />}
      {sending !== null && renderUser(sentMessage(sending, now), turn.users.length)}
      {children}
    </section>
  );
}

export type ConversationQueuedInput = {
  id: string;
  preview: string;
  state: AgentQueuedInputDto['state'] | null;
  pauseReason?: string | null;
  attachmentCount?: number;
  /** What it will run with, where that is not what the task runs with. */
  modelLabel?: string;
  turnId?: string | null;
  steerBlockedReason?: string;
};

const QUEUE_LABELS: Record<string, string> = {
  STARTING: 'Starting',
  PAUSED: 'Paused',
  UNCERTAIN: 'Delivery uncertain',
};

/**
 * What waits behind the current turn, as the design draws it: one row per message, tucked under
 * the composer while a turn runs, and as bordered rows once the queue has stopped. A paused row
 * offers to resume the queue; an uncertain one, which may or may not have reached the agent, is
 * only ever discarded by hand.
 */
export function ConversationQueue({ queue, running, idle, resumeBlocked, resumeBlockedReason, steerEnabled = false, editEnabled = false, onEdit, onSteer, onRemove, onResume }: {
  queue: ConversationQueuedInput[];
  running: boolean;
  idle: boolean;
  resumeBlocked: boolean;
  resumeBlockedReason?: string;
  steerEnabled?: boolean;
  onSteer?: (queuedInputId: string) => unknown;
  onRemove: (queuedInputId: string) => unknown;
  editEnabled?: boolean;
  onEdit?: (queuedInputId: string) => unknown;
  onResume?: () => unknown;
}): React.JSX.Element | null {
  const list = useRef<HTMLDivElement>(null);
  // A message on its way is there at the click, and the queued one takes its place in one step.
  useListMotion(list, String(queue.some(input => input.state === 'SENDING')));
  if (queue.length === 0) return null;
  const head = queue[0];
  // The next row comes where this one was.
  const remove = (id: string) => () => { pressedAway(); return onRemove(id); };
  return (
    <div ref={list} className={`agt-queue${running ? ' is-attached' : ''}`} aria-label="Queued messages">
      {queue.map((input) => {
        const state = input.state ?? 'UNKNOWN';
        return (
          <div key={input.id} data-row={input.id} className={`agt-queue__row is-${state.toLowerCase()}`}>
            {state === 'QUEUED' || state === 'STARTING' || state === 'SENDING'
              ? <MessageSquare aria-hidden="true" className="agt-queue__icon" />
              : <CornerDownRight aria-hidden="true" className="agt-queue__icon" />}
            {(state in QUEUE_LABELS || state === 'UNKNOWN') && (
              <span className="agt-queue__pill" title={input.pauseReason ?? undefined}>{QUEUE_LABELS[state] ?? 'Waiting'}</span>
            )}
            {state === 'STARTING' && <Spinner className="agt-muted" />}
            <span className="agt-queue__text" title={queuedTitle(input.preview) ?? shownPicks(input.preview).text}>
              {queuedTitle(input.preview) ?? <PickedText text={input.preview} />}
              {state === 'UNCERTAIN' && <span className="agt-muted"> — never re-sends by itself</span>}
            </span>
            {(input.attachmentCount ?? 0) > 0 && (
              <span className="agt-queue__meta">{(input.attachmentCount ?? 0)} {(input.attachmentCount ?? 0) === 1 ? 'image' : 'images'}</span>
            )}
            {input.modelLabel !== undefined && <span className="agt-queue__meta">{input.modelLabel}</span>}
            {state === 'SENDING' && <span className="agt-queue__meta is-sending">Sending…</span>}
            {state !== 'SENDING' && state !== 'STARTING' && <span className="agt-queue__acts">
              <span className="agt-queue__tools">
                {onEdit !== undefined && input.turnId == null && (state === 'QUEUED' || state === 'PAUSED') && (
                  <WaitButton variant="ghost" size="icon-xs" className="agt-queue__button" aria-label="Edit queued message" disabled={!editEnabled} onClick={() => onEdit(input.id)}
                    title={editEnabled ? 'Move to composer to edit (↑ in an empty composer)' : 'Send or clear the current draft before editing a queued message'}><Pencil className="size-3.5" aria-hidden="true" /></WaitButton>
                )}
                {(state === 'QUEUED' || state === 'PAUSED' || state === 'UNKNOWN') && (
                  <WaitButton variant="ghost" size="icon-xs" className="agt-queue__button" aria-label="Remove from queue" title="Remove" onClick={remove(input.id)}>
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </WaitButton>
                )}
              </span>
              {running && onSteer !== undefined && input.turnId == null && ['QUEUED', 'PAUSED', 'UNKNOWN'].includes(state) && (
                <WaitButton variant="ghost" size="xs" className="agt-queue__button" disabled={!steerEnabled || input.steerBlockedReason !== undefined} onClick={() => onSteer(input.id)}
                  title={input.steerBlockedReason ?? (steerEnabled ? 'Sends this queued message into the running turn now' : 'Steering is unavailable for the current turn')}>Steer</WaitButton>
              )}
              {state === 'PAUSED' && input.id === head.id && idle && onResume !== undefined && (
                <WaitButton variant="ghost" size="xs" className="agt-queue__button" disabled={resumeBlocked} onClick={onResume}
                  title={resumeBlocked ? resumeBlockedReason ?? 'Check provider readiness before resuming the queue' : undefined}>Resume queue</WaitButton>
              )}
              {state === 'UNCERTAIN' && (
                <WaitButton variant="ghost" size="xs" className="agt-queue__button text-destructive" onClick={remove(input.id)}>Discard</WaitButton>
              )}
            </span>}
          </div>
        );
      })}
    </div>
  );
}

/** For a few seconds a message taken out of the queue can come back. */
export function RemovedFromQueue({ onUndo, onDismiss }: { onUndo: () => void; onDismiss: () => void }): React.JSX.Element {
  return <Toast text="Removed from the queue" durationMs={5000} onUndo={onUndo} onDismiss={onDismiss} />;
}

export type ConversationHistory = {
  before: string | null;
  after: string | null;
  loading: boolean;
  onLoad: (direction: 'older' | 'newer' | 'latest') => void;
  onFollow: (following: boolean) => void;
};

/** The open question at the end of the log, in the last turn or after it. */
function openQuestion(log: HTMLElement): Element | null {
  const tail = log.lastElementChild, turn = tail?.previousElementSibling;
  return (turn?.classList.contains('is-asking') === true ? turn : tail)?.querySelector('.agt-settle__card:not([inert])') ?? null;
}

/** Whether `field` is one in the log itself, for a reply or for what someone asks about a passage. The answer the log waits for at its end is another matter. */
const writesIn = (log: HTMLElement, field: Element | null): boolean =>
  field !== null && log.contains(field) && field.matches('input, textarea, [contenteditable]') && openQuestion(log)?.contains(field) !== true;

/**
 * Follows the bottom; a glide still under way is retargeted rather than cut short by a jump. A question that is taller than the view is
 * shown from its top instead, and wherever its reader is between that and the bottom, they stay.
 */
function pinBottom(container: HTMLElement, glide: React.RefObject<boolean>): void {
  const question = openQuestion(container), end = container.scrollHeight - container.clientHeight;
  const from = question === null ? end : Math.min(end, container.scrollTop + question.getBoundingClientRect().top - container.getBoundingClientRect().top - 16);
  if (glide.current && from - container.scrollTop > 1) {
    container.scrollTo({ top: from, behavior: 'smooth' });
    return;
  }
  glide.current = false;
  if (from === end) container.scrollTop = container.scrollHeight;
  else if (container.scrollTop < from) container.scrollTop = from;
}

/** Keeps what the durable approval reads have said; `open` names the requests of the latest one. */
export function useApprovalReads(open: readonly string[]): ApprovalReads {
  const named = useRef(new Set<string>());
  return useMemo(() => {
    const waiting = new Set(open), settled = new Set([...named.current].filter(id => !waiting.has(id)));
    open.forEach(id => named.current.add(id));
    return { waiting, settled };
  }, [open]);
}

/** Of what opens so much has to be in sight, or it comes up. */
const GLANCE = 120;
/** The button that leads back to the end stands over the last lines; with its margins it takes this much. */
const LATEST_ROOM = 56;

/** Shared user-intent scrolling; streamed output and folding must not move someone reading history. */
export function useConversationHistory(events: AgentEventEnvelope[], endedAt: string | null | undefined, history: ConversationHistory) {
  const transcriptRef = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [following, setFollowing] = useState(true);
  const scrollIntent = useRef(0);
  const previousScrollTop = useRef(0);
  // A message sent from the live edge glides from the bottom to the top instead of appearing there.
  const glide = useRef(false);
  const [sends, setSends] = useState(0);
  // On the way down by hand; the end reached that way is followed again, also when the browser scrolls on after the key or the wheel.
  const downward = useRef(false);
  // What had the keyboard when the end was last followed. Someone who went on from a field in the log has left it, though it may have it still.
  const left = useRef<Element | null>(null);
  useOutputWheel(transcriptRef, scrollIntent);
  const pendingHistory = useRef<{ events: AgentEventEnvelope[]; anchors: HistoryScrollAnchor[]; direction: 'older' | 'newer' } | null>(null);
  const followingChange = useRef<(next: boolean) => void>(() => {});
  const { before, after, loading, onLoad, onFollow } = history;
  const changeFollowing = (next: boolean): void => {
    follow.current = next;
    left.current = document.activeElement;
    if (!next && glide.current) {
      glide.current = false;
      // The browser glides on past a step of the wheel unless it is told to stop where it is.
      const container = transcriptRef.current;
      container?.scrollTo({ top: container.scrollTop, behavior: 'instant' });
    }
    setFollowing(next);
    onFollow(next);
  };
  /** Follows the end from here on; the pin runs after the next render, even if no event changed. */
  const resume = (soft: boolean): void => {
    glide.current = soft && !still();
    scrollIntent.current = 0;
    pendingHistory.current = null;
    if (after !== null || loading) onLoad('latest');
    changeFollowing(true);
    setSends(count => count + 1);
  };
  const followSend = (): void => resume(follow.current);
  /** Glides when the end is within a screen, so you see where you went, and jumps over anything longer. */
  const toLatest = (): void => {
    const container = transcriptRef.current;
    const near = container !== null && after === null && container.scrollHeight - container.scrollTop <= 2 * container.clientHeight;
    resume(near);
    // From inside a tall question the way on is to its answer.
    if (near) container.scrollTo({ top: container.scrollHeight, behavior: still() ? 'instant' : 'smooth' });
  };
  /**
   * A row that opens or folds keeps its place, and the log stops running on under someone who reads it, unless its end is still in sight.
   * What would open below the edge comes up, never so far that its row leaves.
   */
  const keepPlace = (row: Element, container: HTMLElement): void => {
    const { top } = row.getBoundingClientRect(), height = container.scrollHeight;
    follow.current = false;
    downward.current = false;
    requestAnimationFrame(() => {
      container.scrollTop += row.getBoundingClientRect().top - top;
      const atEnd = after === null && container.scrollHeight - container.scrollTop - container.clientHeight <= 1;
      changeFollowing(atEnd);
      const view = container.getBoundingClientRect(), at = row.getBoundingClientRect(), grown = container.scrollHeight - height;
      const room = view.bottom - LATEST_ROOM - at.bottom;
      if (!atEnd && room < Math.min(grown, GLANCE)) container.scrollBy({ top: Math.min(grown - room, at.top - view.top - 8), behavior: still() ? 'instant' : 'smooth' });
    });
  };
  followingChange.current = changeFollowing;
  /** Keeps the end in sight. Under someone who writes in the log it runs on instead, and Latest leads there. */
  const pin = useCallback((): void => {
    const container = transcriptRef.current;
    if (!follow.current || container === null) return;
    const field = document.activeElement;
    if (field !== left.current && writesIn(container, field)) followingChange.current(false);
    else pinBottom(container, glide);
  }, []);
  useEffect(() => {
    // A conversation opens at its end, which its parent has to know too. A page that was kept while another was on screen comes back as it was left.
    followingChange.current(follow.current);
    const container = transcriptRef.current;
    if (container === null) return undefined;
    // The box under the log grows as you type, and the last words move up with it instead of going behind it.
    const observer = new ResizeObserver(pin);
    observer.observe(container);
    return () => observer.disconnect();
  }, [pin]);
  const loadHistory = (direction: 'older' | 'newer' | 'latest'): void => {
    if (loading || (direction === 'older' && before === null) || (direction === 'newer' && after === null)) return;
    scrollIntent.current = 0;
    const container = transcriptRef.current;
    changeFollowing(direction === 'latest');
    pendingHistory.current = container !== null && direction !== 'latest'
      ? { events, anchors: captureHistoryAnchors(container), direction } : null;
    onLoad(direction);
  };
  useLayoutEffect(() => {
    const container = transcriptRef.current;
    if (container === null) return;
    const pending = pendingHistory.current;
    if (pending !== null && pending.events !== events) {
      restoreHistoryAnchor(container, pending.anchors);
      pendingHistory.current = null;
      if (pending.direction === 'newer' && after === null && container.scrollHeight - container.scrollTop - container.clientHeight <= 1) followingChange.current(true);
    }
    else if (follow.current) pin();
    else if (pending === null && after === null && container.scrollHeight <= container.clientHeight) followingChange.current(true);
  }, [events, after, endedAt, pin, sends]);
  useEffect(() => {
    // An immediate failure can batch loading=true/false into one render.
    if (!loading) pendingHistory.current = null;
  });
  useLayoutEffect(() => {
    const container = transcriptRef.current;
    if (following && container !== null) pinBottom(container, glide);
  }, [following]);
  const scrollHistory = (container: HTMLDivElement, direction: number): void => {
    if (direction === 0) return;
    downward.current = direction > 0;
    const atBottom = container.scrollHeight - container.scrollTop - container.clientHeight <= 1;
    if (direction < 0) {
      if (container.scrollTop <= 0 && scrollIntent.current === -1) scrollIntent.current = 0;
      if (!atBottom || container.scrollHeight > container.clientHeight || before !== null) changeFollowing(false);
      if (container.scrollTop < 400 && before !== null) loadHistory('older');
    }
    else if (atBottom) {
      if (scrollIntent.current === 1) scrollIntent.current = 0;
      if (after !== null) loadHistory('newer');
      else if (pendingHistory.current === null) changeFollowing(true);
    }
    else changeFollowing(false);
  };
  const transcriptProps = {
    ref: transcriptRef,
    onWheel: (event: React.WheelEvent<HTMLDivElement>) => {
      scrollIntent.current = Math.sign(event.deltaY);
      scrollHistory(event.currentTarget, scrollIntent.current);
    },
    onClick: (event: React.MouseEvent<HTMLDivElement>) => {
      const row = event.target instanceof Element ? event.target.closest('[aria-expanded], summary') : null;
      if (row !== null) keepPlace(row, event.currentTarget);
    },
    onPointerDown: () => { scrollIntent.current = 2; },
    onPointerUp: () => { scrollIntent.current = 0; },
    onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget) return;
      const direction = ['ArrowUp', 'PageUp', 'Home'].includes(event.key) ? -1
        : ['ArrowDown', 'PageDown', 'End', ' '].includes(event.key) ? 1 : 0;
      scrollIntent.current = direction;
      scrollHistory(event.currentTarget, direction);
    },
    onScrollEnd: () => { glide.current = false; },
    onScroll: (event: React.UIEvent<HTMLDivElement>) => {
      const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
      if (scrollHeight - scrollTop - clientHeight <= 1 && downward.current && !follow.current && after === null && pendingHistory.current === null) changeFollowing(true);
      const intent = scrollIntent.current === 2 ? Math.sign(scrollTop - previousScrollTop.current) : scrollIntent.current;
      previousScrollTop.current = scrollTop;
      if (scrollIntent.current !== 2) scrollIntent.current = 0;
      scrollHistory(event.currentTarget, intent);
      if (pendingHistory.current !== null) pendingHistory.current.anchors = captureHistoryAnchors(event.currentTarget);
    },
  };
  return { following, followSend, toLatest, pin, loadHistory, transcriptProps, events, before, after, loading };
}

/** The way back to the end, for someone who reads further up: an arrow, with words only when the agent waits for them there. */
function LatestButton({ shown, asks, onPress }: { shown: boolean; asks: boolean; onPress: () => void }): React.JSX.Element {
  return <div className={`agt-latest${shown ? ' is-shown' : ''}`} inert={!shown}>
    {/* Solid in the dark too, over the words it covers. The press leaves the keyboard where it is, usually in the message box. */}
    <Button type="button" variant="outline" size={asks ? 'sm' : 'icon-sm'} className="dark:bg-popover" title={asks ? undefined : 'Latest'} aria-label={asks ? 'Needs your answer' : 'Latest'} onMouseDown={event => event.preventDefault()} onClick={onPress}>
      {asks && <span className="agt-latest__words"><CircleQuestionMark aria-hidden="true" />Needs your answer</span>}
      <ArrowDown aria-hidden="true" />
    </Button>
  </div>;
}

/** A sent message as the newest turn, until its durable event replaces it. */
function pendingTurn(message: PendingMessage, now: number): TranscriptTurn {
  return { turnId: null, ordinal: 0, blocks: [], answer: null, startedAt: null, endedAt: null, outcome: null, users: [sentMessage(message, now)] };
}

export function AgentConversation({
  start = null, turns, agent, repository, durableTurns, durableTurnsLoading = false, models, now, scroll, connection, running, activeTurn, activeTurnId = activeTurn?.id, waiting, gap = false, pendingMessage = null,
  activityChoice, turnChoice, onToggleTurn, onToggleActivity, onDecide,
  previews = {}, agentLabels = {}, pendingApprovals = [], generatedTurnIds, generatedBranch,
  onOpenAgent, children, transcriptFooter, turnFooter, turnRequest, localReview, discussions, reviewRequests, issueSource, jiraSource, onOpenReview, onOpenDiscussion, onSelectPassage, discussionBusy, focusedDiscussion, onHoverDiscussion, label = 'Task transcript', empty = <div className="agt-empty">No activity yet.</div>,
  workspaceId, workItem, asking, planTurnId = null, helping = null, onUseAgain,
}: {
  turns: TranscriptTurn[];
  /** Who answers here: the dev agent, unless it says so. */
  agent?: BotName;
  /** `owner/repo` a bare `#1234` in the transcript refers to. */
  repository?: string | null;
  durableTurns: Record<string, AgentTurnDto>;
  /**
   * Only a turn's durable record says Shifting generated its request, so until that record arrives
   * a generated-looking opening message waits rather than showing the raw prompt the card replaces.
   */
  durableTurnsLoading?: boolean;
  models: ModelOptionDto[];
  now: number;
  scroll: ReturnType<typeof useConversationHistory>;
  connection: AgentStreamConnectionState;
  running: boolean;
  activeTurn: { id: string; state: string; cancellationRequestedAt: string | null } | null;
  activeTurnId?: string | null;
  waiting: boolean;
  gap?: boolean;
  /** Shown at once as local progress; it is not a transcript event. */
  pendingMessage?: PendingMessage | null;
  activityChoice: Record<string, boolean>;
  turnChoice: Record<string, boolean>;
  onToggleTurn: (id: string, open: boolean) => void;
  onToggleActivity: (id: string, open: boolean) => void;
  onDecide: ApprovalDecider;
  previews?: Record<string, AttachmentPreview>;
  agentLabels?: Record<string, string>;
  pendingApprovals?: AgentPendingApprovalDto[];
  generatedTurnIds?: ReadonlySet<string>;
  generatedBranch?: string | null;
  onOpenAgent?: (threadId: string) => void;
  children: React.ReactNode;
  transcriptFooter?: React.ReactNode;
  turnFooter?: (turnId: string) => React.ReactNode;
  turnRequest?: (turnId: string, prompt: string) => React.ReactNode;
  localReview?: LocalReviewThreads;
  discussions?: TaskDiscussionDto[];
  onOpenDiscussion?: (discussionId: string) => void;
  focusedDiscussion?: string | null;
  onHoverDiscussion?: (discussionId: string | null) => void;
  onSelectPassage?: (passage: SelectedPassage, question: string, files?: AddedFile[]) => Promise<unknown>;
  /** Another discussion on the task is being answered. */
  discussionBusy?: boolean;
  reviewRequests?: readonly ReviewRequest[];
  issueSource?: AgentIssueSourceDto | null;
  jiraSource?: JiraTaskSource | null;
  onOpenReview?: (target: ReviewRequestTarget) => void;
  label?: string;
  /** What stands in a log without anything in it. */
  empty?: React.ReactNode;
  /** The workspace whose memory a Remembered row's Undo changes; without it the rows show no Undo. */
  workspaceId?: string | null;
  workItem?: TaskWorkItem | null;
  /** On a task's own page, an open question also says why it asks and what the task did just before. */
  asking?: QuestionAsking;
  /** The turn whose plan the button above the composer shows. */
  planTurnId?: string | null;
  /** Who else is still at it, such as "2 subagents still working". */
  helping?: string | null;
  /** Puts the words of a turn that failed back into the message box; left out while there is none to write in. */
  onUseAgain?: UseAgain;
  /** What came before the first turn; shown once the oldest history is. */
  start?: React.ReactNode;
}): React.JSX.Element {
  const onItsWay = scroll.after === null || scroll.following ? pendingMessage : null;
  // A steer goes into the turn at work, and a message to run next shows in the queue.
  const steering = onItsWay?.delivery === 'STEER' ? onItsWay : null;
  const pending = onItsWay?.delivery === 'TURN' ? onItsWay : null;
  const liveTurn = turns.find(turn => turn.turnId === activeTurnId), newest = turns.at(-1);
  /** The newest turn has only its message so far. */
  const unbegun = newest !== undefined && newest.startedAt === null && newest.endedAt === null && newest.blocks.length === 0 && newest.answer === null;
  // Picked per log, not per live line: the line remounts as it moves between turns.
  const [critter] = useState(randomCritter);
  // A short hiccup heals by itself, so it says nothing.
  const reconnecting = useWaiting(connection === 'reconnecting' || gap, 2000), lost = reconnecting || connection === 'failed';
  const liveLabel = lost ? reconnecting ? 'Reconnecting…' : 'Disconnected'
    : pending !== null ? pending.unconfirmed ? 'Checking acceptance…' : 'Sending…'
    : waiting ? null
      // The task is at work and this record has ended, so the next turn is starting and its own record is on its way.
      : activeTurn !== null && activeTurn.state !== 'RUNNING' && activeTurn.state !== 'ACCEPTED' ? 'Starting…'
        : activeTurn?.cancellationRequestedAt != null ? 'Stopping…'
          : unbegun || activeTurn?.state === 'ACCEPTED' ? 'Starting…'
            : liveTurn?.endedAt != null ? 'Finishing…' : null;
  // Until the turn begins its head says how far it is, and the line that lives needs no words.
  const inHead = pending !== null || unbegun;
  // A pending send stays visible while returning from older history; other live work belongs to the latest page.
  const liveActivity = (running || pending !== null) && (scroll.after === null || pending !== null)
    && <LiveActivity label={inHead ? null : liveLabel ?? (waiting ? null : helping)} waits={waiting} still={waiting || lost} critter={critter} />;
  /** The turn whose message has a screen of room under it. */
  const room = useRef<string | null>(null);
  // Nothing folds under someone who reads further up: a turn that ends meanwhile stays open.
  const atWork = newest !== undefined && (newest.endedAt === null || newest.answer === null) ? turnKey(newest.turnId) : null;
  const [wasAtWork, setWasAtWork] = useState(atWork);
  const [keptOpen, setKeptOpen] = useState<readonly string[]>([]);
  if (atWork !== wasAtWork) {
    if (wasAtWork !== null && !scroll.following) setKeptOpen([...keptOpen, wasAtWork]);
    setWasAtWork(atWork);
  }
  const [endHidden, setEndHidden] = useState(false);
  const tailRef = useRef<HTMLDivElement>(null), endRef = useRef<HTMLSpanElement>(null), sizes = useRef<ResizeObserver>(null);
  const { pin, transcriptProps: { ref: transcriptRef } } = scroll;
  // What a turn was given and what it used come with its own record, which is read after the log.
  useLayoutEffect(pin, [durableTurns, pin]);
  useLayoutEffect(() => {
    const tail = tailRef.current, end = endRef.current, transcript = transcriptRef.current;
    if (tail === null || end === null || transcript === null) return undefined;
    // Trailing notices share the latest turn's reserved viewport instead of pushing its request off the top.
    const size = sizes.current = new ResizeObserver(() => { transcript.style.setProperty('--agt-tail', `${tail.offsetHeight}px`); pin(); });
    size.observe(tail);
    const sight = new IntersectionObserver(entries => setEndHidden(!entries[entries.length - 1].isIntersecting), { root: transcript, rootMargin: '0px 0px 40px' });
    sight.observe(end);
    return () => { size.disconnect(); sight.disconnect(); };
  }, [pin, transcriptRef]);
  // Its Send stays at the lower edge while a question is longer than the view, so there is nothing to lead to.
  const [answerSeen, setAnswerSeen] = useState(false);
  useEffect(() => {
    const send = waiting && transcriptRef.current !== null ? openQuestion(transcriptRef.current)?.querySelector('.agt-ask .slate-dreq-actions') : null;
    if (send == null) { setAnswerSeen(false); return undefined; }
    const sight = new IntersectionObserver(entries => setAnswerSeen(entries[entries.length - 1].isIntersecting), { root: transcriptRef.current });
    sight.observe(send);
    return () => sight.disconnect();
  }, [waiting, turns, pendingApprovals, transcriptRef]);
  const toLatest = (): void => {
    scroll.toLatest();
    const field = waiting ? transcriptRef.current?.querySelector<HTMLElement>('.agt-ask textarea') : null;
    // Pressed with a key the button goes with the keyboard on it, which then stays in the log.
    (field ?? (document.activeElement?.closest('.agt-latest') == null ? null : transcriptRef.current))?.focus({ preventScroll: true });
  };
  const missing = scroll.after !== null ? []
    : pendingApprovals.filter(({ approvalId }) => !turns.some(turn => turn.blocks.some(block => block.kind === 'approval' && block.approvalId === approvalId)));
  const overdue = useWaiting(missing.length > 0, 5000);
  /** Requests that have no place in the log, such as a subagent's, stand at its end. One whose own line is still on its way waits for it a while. */
  const unplaced = missing.filter(({ approvalId, taskId, occurredAt }) => {
    const last = scroll.events.findLast(event => event.taskId === taskId);
    return lost || overdue || last === undefined || Date.parse(last.occurredAt) > Date.parse(occurredAt)
      || scroll.events.some(event => event.type === 'approval_requested' && event.payload.approvalId === approvalId);
  });
  const undo = useMemo(() => workspaceId == null ? null : async (memoryId: string): Promise<void> => {
    await window.bridge.undoRememberedMemory(workspaceId, memoryId);
    window.dispatchEvent(new CustomEvent(MEMORY_CHANGED, { detail: workspaceId }));
  }, [workspaceId]);
  const deadlines = useMemo(() => new Map(pendingApprovals.map(approval => [approval.approvalId, approval.expiresAt])), [pendingApprovals]);
  const askingTurns = useMemo(() => asking === undefined ? null : { ...asking, turns }, [asking, turns]);
  return (
    <MemoryUndo.Provider value={undo}>
    <ApprovalDeadlines.Provider value={deadlines}>
    <Asking.Provider value={askingTurns}>
    <div className="agt-conversation">
      {scroll.loading && <div className="agt-history-edge" role="status">Loading activity…</div>}
      <div className="agt-transcript" role="log" aria-label={label} tabIndex={0} {...scroll.transcriptProps}
        onAnimationStart={({ animationName, target }) => { if (animationName === 'started-with-comes' && target instanceof Element) sizes.current?.observe(target); }}
        onTransitionEnd={event => { if (event.propertyName === 'min-height') room.current = null; }}>
        {turns.length === 0 && connection === 'connecting' && (
          <div className="agt-skeleton">
            <div className="agt-skeleton__note">Connecting — loading task history…</div>
            <div className="agt-skeleton__bar is-1" /><div className="agt-skeleton__bar is-2" />
            <div className="agt-skeleton__bar is-3" /><div className="agt-skeleton__block" />
          </div>
        )}
        {scroll.before === null && start}
        {turns.length === 0 && pending === null && connection !== 'connecting'
          ? !start && empty
          : turns.map((turn, index) => {
            const id = turnKey(turn.turnId);
            const open = turnChoice[id] ?? (turn.endedAt === null || turn.answer === null || keptOpen.includes(id));
            const latest = scroll.after === null && pending === null && index === turns.length - 1;
            // A request has a screen of room under it until its reply starts, so sending lifts it to the top. Then the room closes, and
            // output stays just above the composer. It never closes under someone who scrolls up, also half way.
            const waits = latest && turn.blocks.length === 0 && turn.answer === null;
            if (waits) room.current = id;
            const reserve = latest && room.current === id && (waits || !scroll.following);
            // A log that was read without a turn's end looks the same as one of a turn at work, until the turn's own record is there.
            const recorded = turn.turnId !== null && (turn.turnId === activeTurn?.id || durableTurns[turn.turnId] !== undefined);
            return <TurnView key={id} turn={turn} agent={agent} repository={repository} workItem={workItem} first={index === 0} open={open} now={now}
              models={models} durableTurns={durableTurns} durableTurnsLoading={durableTurnsLoading} activityChoice={activityChoice}
              previews={previews} agentLabels={agentLabels} onToggle={() => onToggleTurn(id, !open)}
              onToggleActivity={onToggleActivity} onDecide={onDecide} onOpenAgent={onOpenAgent}
              localReview={localReview} discussions={discussions} onOpenDiscussion={onOpenDiscussion} onSelectPassage={onSelectPassage}
              discussionBusy={discussionBusy} focusedDiscussion={focusedDiscussion} onHoverDiscussion={onHoverDiscussion}
              turnRequest={turnRequestFor(turnRequest, turn.turnId)}
              reviewRequests={reviewRequests} issueSource={issueSource} jiraSource={jiraSource} onOpenReview={onOpenReview} latest={reserve} atWork={running && latest && recorded && turn.endedAt === null} followed={scroll.following} chosen={id in turnChoice}
              sending={index === turns.length - 1 ? steering : null} starting={latest && liveActivity !== false ? liveLabel : null}
              planInButton={turn.turnId !== null && turn.turnId === planTurnId}
              before={durableTurns[turns[index - 1]?.turnId ?? '']} onUseAgain={latest ? onUseAgain : undefined}
              generatedRequest={turn.turnId !== null && generatedTurnIds?.has(turn.turnId)} generatedBranch={generatedBranch}>
              {turn.turnId !== null && turnFooter?.(turn.turnId)}
              {latest && liveActivity}
            </TurnView>;
          })}
        {pending !== null && <TurnView key="pending-message" turn={pendingTurn(pending, now)} agent={agent} repository={repository} first={turns.length === 0} open now={now}
          models={models} durableTurns={durableTurns} activityChoice={activityChoice} previews={previews} agentLabels={agentLabels}
          onToggle={() => {}} onToggleActivity={onToggleActivity} latest starting={liveLabel}>
          {liveActivity}
        </TurnView>}
        {turns.length === 0 && pending === null && liveActivity}
        {/* Kept outside the latest turn so a new turn cannot remount a card holding a reply draft. */}
        <div className="agt-transcript-tail" ref={tailRef}>
          {unplaced.map(approval => <PendingApprovalCard key={approval.approvalId} approval={approval} onDecide={onDecide} />)}
          {localReview?.threads.filter(thread => thread.messages.some(message => message.author === 'USER'
            && message.turnId === null && message.deliveryState !== 'REMOVED' && message.deliveryState !== 'ABANDONED')).map(thread => (
            <div className="agt-local-review" key={thread.id} data-history-anchor={`local-review-${thread.id}`}>
              <LocalReviewThreadCard {...localReview} thread={thread} />
            </div>
          ))}
          {transcriptFooter}
          <span ref={endRef} />
        </div>
      </div>
      <LatestButton shown={!scroll.following && !answerSeen && (endHidden || scroll.after !== null)} asks={waiting} onPress={toLatest} />
      <div className="agt-bottom">{children}</div>
    </div>
    </Asking.Provider>
    </ApprovalDeadlines.Provider>
    </MemoryUndo.Provider>
  );
}

/** Completed after @: CI Autofix anywhere in a message; a split only where the message begins, where the agent reads it. */
const MENTIONS = [
  { name: 'ci', label: 'CI Autofix', anywhere: true },
  { name: 'split-work', label: 'Its own task and pull request', anywhere: false },
] as const;
/** Completed after / where the message begins; it opens a control instead of reaching the agent. */
const MCP_COMMAND = { name: 'mcp', label: 'Choose MCP servers for this conversation', anywhere: false } as const;
const LEARN = { name: LEARN_COMMAND.name, label: LEARN_COMMAND.detail, anywhere: false };
type Mention = { value: string; start: number; end: number; prefix: '@' | '/'; options: { name: string; label: string; anywhere: boolean }[] };

/** Task and reviewer actions around the shared message composer. */
export function ConversationComposer({
  value, onChange, onSend, onStop, onSteer, onQueue, onEditQueued, running, sending, starting = sending, disabled,
  sendEnabled, steerEnabled, queueEnabled, models, model, effort, serviceTier, provider = '',
  onSelectModel, providers, laneId, onSelectProvider, onAttach, attachEnabled = false,
  attachTitle = 'Files can’t be added here', attachments = [], previews = {}, onRemoveAttachment, automation, mcp,
  composerRef, onPaste, files, connection, closing = false, mentions = false, searchIn, onOpenMcp, routedToCi = false, ciMessageHint,
  placeholder, learn,
  steerTitle = 'Sends into the running turn now', queueTitle = 'Runs after this turn finishes',
  stopLabel = 'Stop this turn', stopTitle = 'Interrupts the running turn and waits for its work to stop', stopping = false, turnControls = true,
}: {
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  onSteer: () => void;
  onQueue: () => void;
  onEditQueued?: () => void;
  running: boolean;
  /** A message is on its way: the buttons wait, and the next words can be written. */
  sending: boolean;
  /** That message starts a turn, which reads as running before it can be stopped cleanly; a steer or a queued one changes nothing for Stop. */
  starting?: boolean;
  disabled: boolean;
  sendEnabled: boolean;
  steerEnabled: boolean;
  queueEnabled: boolean;
  models: ModelOptionDto[];
  model: string | null;
  effort?: string | null;
  serviceTier?: string | null;
  provider?: string;
  onSelectModel?: (model: string, effort: string | null, serviceTier: string | null) => void;
  providers?: ModelProviderDto[];
  laneId?: string;
  onSelectProvider?: (laneId: string) => void;
  onAttach?: () => void;
  attachEnabled?: boolean;
  attachTitle?: string;
  attachments?: AgentAttachmentDto[];
  previews?: Record<string, AttachmentPreview>;
  onRemoveAttachment?: (attachmentId: string) => void;
  automation?: React.ReactNode;
  mcp?: React.ReactNode;
  composerRef?: React.Ref<HTMLTextAreaElement>;
  onPaste?: React.ClipboardEventHandler<HTMLTextAreaElement>;
  /** Files that wait with the words until they are sent, for an agent whose messages keep none beforehand. */
  files?: QuestionFiles;
  learn?: ComposerLesson;
  placeholder?: string;
  connection: AgentStreamConnectionState;
  closing?: boolean;
  /** Completes @ci and @split-work; on for the user's own task conversation. */
  mentions?: boolean;
  /** The repository whose issues, tickets, work items and pull requests can be added, where the agent can open them. */
  searchIn?: string;
  /** Offers /mcp, which opens the MCP server picker. */
  onOpenMcp?: () => void;
  routedToCi?: boolean;
  ciMessageHint?: string;
  steerTitle?: string;
  queueTitle?: string;
  stopLabel?: string;
  stopTitle?: string;
  /** Stop was pressed, and the turn has not ended yet. */
  stopping?: boolean;
  /** The model, attachment, steer and queue controls; off for a conversation that has none of them. */
  turnControls?: boolean;
}): React.JSX.Element {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const nextCaret = useRef<number | null>(null);
  const dismissedMention = useRef<{ value: string; start: number; end: number } | null>(null);
  const mentionId = useId();
  const [mention, setMention] = useState<Mention | null>(null);
  const [chosen, setChosen] = useState(0);
  // What pages attached waits after the words as chips; the field holds only the words.
  const { words, pages } = splitPages(value);
  const latest = useRef(value);
  latest.current = value;
  const learning = learn?.matches(words) === true;
  const taskFiles = attachments.length > 0 || pages.some(page => page.kind === 'file' || page.kind === 'upload' || page.kind === 'picture');
  const submit = () => {
    if (learning && learn?.start(words, () => {
      if (latest.current !== value) return;
      onChange(joinPages('', pages));
      files?.clear();
    }, files?.files, { context: lessonPages(pages) })) return;
    onSend();
  };
  const work = useWorkSearch({
    draft: words, onDraftChange: text => onChange(joinPages(text, pages)), inputRef, workspaceId: searchIn, disabled: searchIn === undefined || sending || disabled || closing,
    onAttach: (files !== undefined || attachEnabled) ? files?.attach ?? onAttach : undefined,
  });
  // As the field shows them: what was picked stands there with its title.
  const field = work.box.value;
  const { change } = work;
  const pictured = (name: string) => attachments.find(attachment => attachment.name === name);
  const pictureNames = new Set(pages.flatMap(page => page.kind === 'picture' ? [page.name] : []));
  const removePage = (page: PageBlock): void => {
    const picture = page.kind === 'picture' ? pictured(page.name) : undefined;
    if (picture !== undefined) onRemoveAttachment?.(picture.id);
    onChange(joinPages(words, pages.filter(each => each !== page)));
  };
  const activeMention = (mentions || mention?.prefix === '/') && !disabled && mention?.value === field ? mention : null;
  const active = activeMention === null ? null : activeMention.options[Math.min(chosen, activeMention.options.length - 1)];
  const setComposerRef = useCallback((input: HTMLTextAreaElement | null) => {
    inputRef.current = input;
    if (typeof composerRef === 'function') return composerRef(input);
    if (composerRef !== undefined && composerRef !== null) composerRef.current = input;
  }, [composerRef]);
  const updateMention = (input: HTMLTextAreaElement): void => {
    const caret = input.selectionStart;
    const dismissed = dismissedMention.current;
    if (dismissed?.value === input.value && dismissed.start === caret && dismissed.end === input.selectionEnd) return;
    dismissedMention.current = null;
    const command = onOpenMcp === undefined && !learn ? null : /^\s*\/(\S*)$/.exec(input.value.slice(0, caret));
    const match = command ?? /(?:^|\s)@([^\s@]*)$/.exec(input.value.slice(0, caret));
    const suffix = input.value.slice(caret).match(/^\S*/)?.[0] ?? '';
    const start = caret - (match?.[1].length ?? 0) - 1;
    const typed = ((match?.[1] ?? '') + suffix).toLowerCase();
    const options = match === null ? [] : command !== null
      ? [...(onOpenMcp ? [MCP_COMMAND] : []), ...(learn && typed !== LEARN.name ? [LEARN] : [])].filter(each => each.name.startsWith(typed))
      : MENTIONS.filter(each => each.name.startsWith(typed) && (each.anywhere || input.value.slice(0, start).trim() === ''));
    setChosen(0);
    setMention((mentions || command !== null) && !composing.current && caret === input.selectionEnd && options.length > 0
      ? { value: input.value, start, end: caret + suffix.length, prefix: command === null ? '@' : '/', options }
      : null);
  };
  const select = (name: string): void => {
    if (activeMention === null) return;
    if (activeMention.prefix === '/' && name === MCP_COMMAND.name) {
      change((field.slice(0, activeMention.start) + field.slice(activeMention.end)).trimStart());
      setMention(null);
      onOpenMcp?.();
      return;
    }
    const prefix = `${field.slice(0, activeMention.start)}${activeMention.prefix}${name} `;
    nextCaret.current = prefix.length;
    change(prefix + field.slice(activeMention.end));
    setMention(null);
  };
  useLayoutEffect(() => {
    if (nextCaret.current === null || inputRef.current === null) return;
    inputRef.current.focus();
    inputRef.current.setSelectionRange(nextCaret.current, nextCaret.current);
    nextCaret.current = null;
  });
  return (
    <div className="agt-compose-dock is-task" data-main-composer="">
      <Composer variant="thin" inputRef={setComposerRef} value={field} inlineHighlights={work.box.inlineHighlights} busy={sending} disabled={disabled}
        aria-label="Message the agent" placeholder={connection === 'connecting' ? 'Connecting…' : closing ? 'Closing…'
          : placeholder ?? (running && turnControls && !routedToCi ? 'Add to this turn, or line up the next one' : 'Send a follow-up…')}
        onSubmit={submit} submitEnabled={learning ? !disabled && !closing && !sending : sendEnabled} showSubmit={learning || !running || routedToCi}
        submitContent={learning ? <><LEARN_COMMAND.icon size={14} aria-hidden="true" />Learn</> : undefined}
        submitLabel={learning ? 'Start lesson' : routedToCi ? 'Send to CI agent' : 'Send message'} submitTitle={learning ? LEARN.label : routedToCi ? 'Send to CI agent' : 'Send'}
        header={<>
          <PageChips pages={pages} disabled={sending} onRemove={removePage} thumbnail={name => {
            const picture = pictured(name);
            const preview = picture === undefined ? undefined : previews[picture.id];
            return preview?.status === 'ready' ? preview.url : undefined;
          }} />
          <ComposerAttachments items={attachments.filter(attachment => !pictureNames.has(attachment.name)).map(attachment => ({ id: attachment.id, name: attachment.name,
            preview: <AttachmentTile attachment={attachment} preview={previews[attachment.id]} compact /> }))}
            disabled={sending} onRemove={onRemoveAttachment} />
          {files?.chips}
          {work.list}
          {activeMention !== null && <div className="agt-mentions" id={mentionId} role="listbox" aria-label="Mentions">
            {activeMention.options.map(each => <button key={each.name} type="button" id={`${mentionId}-${each.name}`} role="option"
              aria-selected={each === active} tabIndex={-1} onMouseDown={event => event.preventDefault()} onClick={() => select(each.name)}>
              {activeMention.prefix}{each.name}<span>{each.label}</span>
            </button>)}
          </div>}
        </>}
        notice={<>
          {learning && taskFiles && <div className="agt-compose__hint" role="status">Task files stay in this draft. You can attach them again in Learn.</div>}
          {ciMessageHint && <div className="agt-compose__hint" id={`${mentionId}-hint`} role="status">{ciMessageHint}</div>}
          {files?.error && <p className="assistant-error" role="alert">{files.error}</p>}
        </>}
        aria-autocomplete={mentions || learn || onOpenMcp !== undefined || searchIn !== undefined ? 'list' : undefined} aria-controls={activeMention !== null ? mentionId : work.box['aria-controls']}
        aria-activedescendant={active !== null ? `${mentionId}-${active.name}` : work.box['aria-activedescendant']}
        aria-describedby={ciMessageHint ? `${mentionId}-hint` : undefined}
        onChange={event => { work.box.onChange?.(event); updateMention(event.currentTarget); }} onPaste={files?.paste ?? onPaste}
        onFocus={event => { work.box.onFocus?.(event); updateMention(event.currentTarget); }} onSelect={event => { work.box.onSelect?.(event); updateMention(event.currentTarget); }}
        onBlur={event => { work.box.onBlur?.(event); setMention(null); }}
        onCompositionStart={event => { work.box.onCompositionStart?.(event); composing.current = true; setMention(null); }}
        onCompositionEnd={event => { work.box.onCompositionEnd?.(event); composing.current = false; updateMention(event.currentTarget); }}
        onKeyDown={event => {
          work.box.onKeyDown(event);
          if (event.defaultPrevented) return;
          if (activeMention !== null && active !== null) {
            if (event.key === 'Escape') {
              event.preventDefault();
              dismissedMention.current = { value: field, start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd };
              setMention(null);
              return;
            }
            if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
              event.preventDefault(); select(active.name); return;
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const count = activeMention.options.length;
              setChosen((activeMention.options.indexOf(active) + (event.key === 'ArrowDown' ? 1 : count - 1)) % count);
              return;
            }
          }
          if (event.key === 'ArrowUp' && value === '' && attachments.length === 0 && !sending && !event.repeat
            && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && onEditQueued !== undefined) {
            event.preventDefault();
            onEditQueued();
          }
        }}
        trailingActions={running && <>
          {turnControls && !routedToCi && !learning && <>
            <button type="button" className="agt-send is-label agt-steer" disabled={!steerEnabled || value.trim() === ''} title={steerTitle} onClick={onSteer}>
              <CornerDownRight size={16} aria-hidden="true" />Steer</button>
            <button type="button" className="agt-compose__chip" disabled={!queueEnabled || value.trim() === ''} title={queueTitle} onClick={onQueue}>
              <ListEnd size={16} aria-hidden="true" /><span className="agt-compose__word is-last">Run next</span></button>
          </>}
          <StopButton variant="thin" label={stopLabel} title={stopTitle} disabled={starting} stopping={stopping} onStop={onStop} />
        </>}
        add={turnControls && (searchIn !== undefined ? work.add : <AttachButton title={files === undefined ? attachTitle : 'Add files or photos (⌘U)'} enabled={(files !== undefined || attachEnabled) && !sending && !disabled && !closing}
          onAttach={files?.attach ?? onAttach} />)}
        end={turnControls && <ComposerModelControls models={models} model={model} effort={effort} serviceTier={serviceTier} provider={provider}
          providers={providers} laneId={laneId} onSelectProvider={onSelectProvider} onSelectModel={onSelectModel}
          disabled={sending || disabled || closing} modelLabel="Model and effort for the next message" />}>
        {turnControls && <>
          {automation}
          {mcp}
        </>}
      </Composer>
    </div>
  );
}
