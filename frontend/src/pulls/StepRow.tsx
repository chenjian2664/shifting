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
import { JiraIcon } from '@shifting/jira/renderer';
import { exactTime } from '@shifting/ui/displayText';
import { relativeTime } from '@shifting/ui/relativeTime';
import { RowLink, Spinner, TimelineQuote, WaitButton } from '@shifting/ui/slate';
import { pressedAway } from '@shifting/ui/usePopoverDismiss';
import { CircleDot, CircleQuestionMark, CircleSlash, Clock, CodeXml, Mail, Ticket, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import BotFace from '../BotFace';
import { openWebLink, zoomReference } from '../githubReference';
import { DRAWN_MS } from '../home/hold';
import { eventTime } from '../home/HomeCard';
import { laneLabel } from '../settings/model';
import { settingsRoute } from '../settings/routes';
import { openInSlack, showInSlack } from '../slack/showInSlack';
import { SlackMark } from '../slack/SlackMark';
import { useAsyncAction } from '../useAsyncAction';
import { GOALS_CHANGED } from '../workitems/changes';
import type { CloseRule } from '../workitems/contracts';
import { Verdict } from './DetailSection';
import { DOES, hasWords, isDue, StepForm, TicketRuleForm, useTold, type StepKind } from './PullStepForm';
import { unsentWords } from './ReviewDrafts';
import { stepQuote, stepSays, stepText, stepWords, ticketWords, type PullStep, type StepAction, type StepAnswer, type StepMoment, type StepPull, type StepTicket } from './steps';
import '../css/pull-details.css';
import '../css/pull-steps.css';

/** Opens where a step may have happened already: what its answer named, or else where it goes. Nothing when there is no such place. */
export function placeOf(step: PullStep): (() => Promise<unknown> | void) | undefined {
  const { action, result } = step;
  if (result !== null) return () => openResult(step);
  switch (action.kind) {
    case 'SLACK': return () => showInSlack(action.team, action.channel, action.thread);
    case 'TICKET_COMMENT': return async () => zoomReference({ kind: 'jira', connectionId: action.connectionId, cloudId: action.cloudId, issueId: action.issueId });
    case 'EMAIL': return () => window.bridge.openInAppBrowser(`https://mail.google.com/mail/?authuser=${encodeURIComponent(action.from)}#sent`);
    default: return undefined;
  }
}

/** Where the user signs in again, when that is what a step lacks. */
function signInOf(action: StepAction, why: string | null): (() => Promise<unknown> | void) | undefined {
  if (why === null || !/sign[- ]in|signed in|not connected/i.test(why)) return undefined;
  switch (action.kind) {
    // Only a Slack page in a group is read, so without one the user is led to where it is added.
    case 'SLACK': return () => showInSlack(action.team, action.channel, action.thread).catch(() => { window.location.hash = settingsRoute('slack'); });
    case 'EMAIL': return () => { window.location.hash = settingsRoute('google'); };
    case 'TASK': return undefined;
    default: return () => { window.location.hash = settingsRoute('jira'); };
  }
}

/** Opens what a step made: a task or a work item of Shifting's own, a message where Slack is signed in, or an address. */
function openResult({ action, result, workspaceId }: PullStep): Promise<unknown> | void {
  const made = result ?? '';
  const [, kind, id] = /^(task|work):(.+)$/.exec(made) ?? [];
  if (kind === 'task') return zoomReference({ kind, workspaceId, taskId: id });
  if (kind === 'work') return zoomReference({ kind, workspaceId, itemId: id });
  return action.kind === 'SLACK' ? openInSlack(action, made) : openWebLink(made);
}

export const STEP_ICONS: Record<StepKind, ReactNode> = {
  SLACK: <SlackMark aria-hidden="true" />, TICKET_COMMENT: <JiraIcon size={16} aria-hidden="true" />, NEW_TICKET: <Ticket aria-hidden="true" />, EMAIL: <Mail aria-hidden="true" />,
  TASK: <CodeXml aria-hidden="true" />,
};

type LineProps = {
  icon: ReactNode;
  name: string;
  says: string | null;
  /** All that it writes, under the row. */
  words?: string;
  title?: string;
  /** Stands out as something that did not work, and says why in full. */
  tone?: 'warning';
  /** What it says needs to be read to the end. */
  wraps?: boolean;
  /** Its name alone does, such as everybody who gets an email. */
  whole?: boolean;
  onOpen?: () => void;
  /** The one thing that it waits for. A button waits in its place for the promise its answer gives. */
  act?: { label: string; run: () => unknown };
  onLeaveOut?: () => unknown;
  /** The other answer, when both show under it. */
  other?: { label: string; run: () => unknown };
  busy?: boolean;
  /** Why the last answer did nothing. */
  error?: string | null;
  line?: RefObject<HTMLDivElement | null>;
};

/** Longer words fold here, behind a line that shows them all. */
const WORDS = 8;

/** For a button's `onClickCapture`: the row under it moves up once it is answered, so the second click of a double click must not answer the next one. */
export const once = (press: MouseEvent): void => { if (press.detail > 1) { press.preventDefault(); press.stopPropagation(); } };

export function StepLine({ icon, name, says, words, title, tone, wraps = tone !== undefined, whole = false, onOpen, act, other, onLeaveOut, busy = false, error = null, line }: LineProps) {
  const button = act !== undefined && <WaitButton variant="outline" size="xs" className="pull-step__act" busy={busy} onClickCapture={once} onClick={act.run}>{act.label}</WaitButton>;
  const all = words !== undefined && <TimelineQuote boxed={false} lines={WORDS} more="Show all that it writes" className="pull-step__words">{words}</TimelineQuote>;
  return <>
    <div ref={line} className={`pull-details__linked pull-step${other === undefined ? '' : ' is-asking'}${wraps ? ' is-told' : ''}${whole ? ' is-whole' : ''}`}>
      <RowLink onSelect={onOpen} className="pull-details__row is-tall" title={title}>
        <span className={`pull-details__state${tone === undefined ? '' : ` is-${tone}`}`}>{icon}</span>
        <span className="pull-details__name">{name}{says !== null && <small>{says}</small>}</span>
      </RowLink>
      {other === undefined ? button : <>{all}<div className="pull-step__answers">{button}<WaitButton variant="ghost" size="xs" busy={busy} onClickCapture={once} onClick={other.run}>{other.label}</WaitButton></div></>}
      {onLeaveOut !== undefined && <WaitButton variant="ghost" size="icon-xs" className="pull-details__again disabled:opacity-0" title="Leave this out" aria-label={`Leave out: ${name}`} busy={busy}
        onClickCapture={once} onClick={onLeaveOut}><X className="size-3.5" aria-hidden="true" /></WaitButton>}
    </div>
    {other === undefined && all}
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
  </>;
}

const CAME: Record<StepMoment, string> = { MERGED: 'Merged', OPENED: 'Opened', NOW: 'Planned' };

/** Why a step did not go by itself: what went wrong, or how long ago its moment was. */
export const whyItAsks = ({ detail, moment, since, updatedAt }: Pick<PullStep, 'detail' | 'moment' | 'since' | 'updatedAt'>): string =>
  detail ?? `${CAME[moment]} ${relativeTime(since ?? updatedAt)}`;

const done = <Verdict passed label="Done" />;
const warning = { icon: <TriangleAlert aria-hidden="true" />, tone: 'warning' as const };
const unknown = { icon: <CircleQuestionMark aria-hidden="true" />, tone: 'warning' as const };
const working = <Spinner size={16} />;

/** A row of a list that can open to change it. */
export type Changeable = {
  editing: boolean;
  onEdit: (editing: boolean) => void;
  /** Has everything that shows steps read again how things stand. */
  onChanged: () => Promise<void>;
  /** Under an answer: shows all that a step writes. */
  spelled?: boolean;
  /** Something is done to the whole list, so a row takes no answer of its own. */
  off?: boolean;
};

/** Which rows of a list are open. Several can be, so no row folds what stands in another one. */
export function useOpenRows(): { any: boolean; row: (id: string) => Pick<Changeable, 'editing' | 'onEdit'> } {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const row = (id: string) => ({
    editing: open.has(id),
    onEdit: (editing: boolean) => setOpen(now => new Set(editing ? [...now, id] : [...now].filter(each => each !== id))),
  });
  return { any: open.size > 0, row };
}

/** Once a form has closed, or a button did its work, and nothing else has the focus, the keyboard goes on where it left the list: at `button`. */
export function useFocusBack(open: boolean, button: () => HTMLElement | null | undefined, preventScroll = false): void {
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open && document.activeElement === document.body) button()?.focus({ preventScroll });
    was.current = open;
  });
}

/** Does `work`, after which how things stand is read again, also when it was refused because they had moved on. */
export async function changing(work: () => Promise<unknown>, onChanged: () => Promise<void>): Promise<void> {
  try { await work(); }
  catch (failure) {
    await onChanged();
    // What was read may take the place away where the reason is to stand, so that is drawn first.
    await new Promise(drawn => { setTimeout(drawn, DRAWN_MS); });
    throw failure;
  }
  await onChanged();
}

/** One answer at a time. */
function useAnswers({ editing, onEdit, onChanged, off = false }: Changeable) {
  const { busy, error, setError, run } = useAsyncAction();
  const line = useRef<HTMLDivElement>(null);
  const back = () => line.current?.querySelector('button');
  useFocusBack(editing, back);
  // The answer may take a while, and the user reads on somewhere else: after a press there, the keyboard is there too.
  const elsewhere = useRef(false);
  useEffect(() => {
    if (!busy) return undefined;
    elsewhere.current = false;
    const away = ({ target }: PointerEvent) => { if (!line.current?.contains(target as Node)) elsewhere.current = true; };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [busy]);
  useFocusBack(busy, () => elsewhere.current ? null : back(), true);
  const told = useTold(line);
  // What the key that pressed a button does while it stays down is not for the row that has the keyboard next.
  const press = (work: () => Promise<unknown> | void) => () => { pressedAway(); return run(work); };
  return {
    shared: { busy: busy || off, error, line },
    edit: () => { pressedAway(); setError(null); onEdit(true); },
    close: () => onEdit(false),
    open: press,
    answer: (work: () => Promise<unknown>) => press(() => changing(work, onChanged).catch(told('Couldn’t finish that step.'))),
  };
}

/** What nobody knows is looked at first. Then the user says that it is there, or has it done again. */
function useLook(about: string, place: (() => Promise<unknown> | void) | undefined, { open, found, again }: { open: (work: () => Promise<unknown> | void) => () => unknown; found: () => unknown; again: () => unknown }): Pick<LineProps, 'act' | 'other'> {
  const [looked, setLooked] = useState('');
  // Where Shifting cannot open the place, the user may still have looked there.
  if (place !== undefined && looked !== about) return { act: { label: 'Look', run: open(async () => { try { await place(); } finally { setLooked(about); } }) } };
  return { act: { label: 'It is there', run: found }, other: { label: 'Try again', run: again } };
}

/** What waits, asks or went wrong can be changed. */
const CHANGEABLE: ReadonlySet<PullStep['state']> = new Set(['IDEA', 'PLANNED', 'ASKS', 'FAILED', 'UNSURE'] as const);

/** One step: what it will do or what became of it. A click opens it to change it, or opens what it made. */
export function StepRow({ pull, tickets, step, spelled = false, ...row }: Changeable & { pull: StepPull; tickets: StepTicket[]; step: PullStep }) {
  const { shared: answers, edit, close, open, answer } = useAnswers(row);
  const { workspaceId, action, state, moment, detail, result } = step;
  const shared = { ...answers, whole: action.kind === 'EMAIL' };
  const answering = (what: StepAnswer) => window.bridge.answerPullStep(workspaceId, step.id, step.revision, what);
  const goes = answer(() => answering('send'));
  // What the user typed since is only in its form, so that opens and the older words do not go out.
  const send = () => hasWords(step) ? edit() : goes();
  const look = useLook(`${step.revision}`, placeOf(step), { open, found: answer(() => answering('found')), again: send });
  // Nobody can change what is under way. Its form is back once that ended, and leaves the keyboard wherever the user is by then.
  const away = useRef(false);
  away.current = row.editing && (away.current || !CHANGEABLE.has(state));
  if (row.editing && CHANGEABLE.has(state)) {
    const save = (when: StepMoment, next: StepAction, revision: number) => changing(() => window.bridge.changePullStep(workspaceId, step.id, { revision, moment: when, action: next }), row.onChanged);
    return <StepForm workspaceId={workspaceId} pull={pull} tickets={tickets} step={step} action={action} back={away.current} onSave={save} onClose={close} />;
  }
  const name = stepWords(action, result);
  const due = isDue(moment, pull);
  // A yes is for all that it writes, and so is a look before it goes, so nothing of that is cut off, here too.
  const full = spelled || state !== 'PLANNED' || step.waitsFor !== null;
  const said = full ? null : stepSays(action, pull.address);
  // The part of the page is about the merge. Under an answer, those for the opening stand by themselves.
  const opens = moment === 'OPENED' && !due && !spelled ? 'When it opens' : null;
  const tell = (...parts: (string | null)[]) => parts.filter(part => part !== null).join(' · ') || null;
  const words = full ? stepQuote(action, pull.address) : undefined;
  const change = {
    ...shared, words, onOpen: edit, onLeaveOut: answer(() => answering('leave-out')),
    title: `${action.kind === 'EMAIL' ? `To ${[...action.to, ...action.cc].join(', ')}\n\n` : ''}${stepText(action, pull.address)}`,
  };
  switch (state) {
    case 'IDEA': {
      const from = `from ${step.agent === null ? 'an agent' : laneLabel(step.agent)}`;
      return <StepLine {...change} onLeaveOut={undefined} icon={<BotFace who="dev" size={16} />} name={`${name.will}?`} says={step.asked ? tell(opens, 'Asks you first', said) : tell(opens, said, from)}
        act={{ label: due ? DOES[action.kind] : 'Add', run: send }} other={{ label: 'Leave out', run: change.onLeaveOut }} />;
    }
    case 'PLANNED': {
      const signIn = signInOf(action, step.waitsFor);
      return <StepLine {...change} icon={STEP_ICONS[action.kind]} name={name.will} says={step.waitsFor ?? tell(opens, said)} wraps={step.waitsFor !== null}
        act={signIn && { label: action.kind === 'SLACK' ? 'Open Slack' : 'Sign in', run: open(signIn) }} />;
    }
    case 'STARTED': return <StepLine {...shared} icon={working} name={name.will} says="Doing it now" />;
    case 'ASKS': return <StepLine {...change} icon={<Clock aria-hidden="true" />} name={`${name.will}?`} says={whyItAsks(step)} act={{ label: DOES[action.kind], run: send }} />;
    case 'DONE': return <StepLine {...shared} icon={done} name={name.done} says={[detail, eventTime(step.updatedAt)].filter(Boolean).join(' · ')} wraps={detail !== null}
      title={exactTime(step.updatedAt)} onOpen={result === null ? undefined : open(() => openResult(step))} />;
    case 'FAILED': {
      const signIn = signInOf(action, detail);
      const again = { label: 'Try again', run: send };
      return <StepLine {...change} {...warning} name={name.not} says={detail} {...signIn === undefined ? { act: again } : { act: { label: 'Sign in', run: open(signIn) }, other: again }} />;
    }
    case 'UNSURE': return <StepLine {...change} {...unknown} name={name.maybe} says={detail} {...look} />;
    case 'LEFT_OUT': return <StepLine {...shared} icon={<CircleSlash aria-hidden="true" />} name={`Left out: ${name.will}`} says={step.since === null ? detail : `Closed ${eventTime(step.since)}`} wraps />;
  }
}

/** Sentence case for a status that a site writes as it likes. */
const sentence = (status: string): string => status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();

/** Whether something happens to a ticket when the pull request merges, or did. */
export const hasTicketStep = ({ closing, comment }: StepTicket): boolean => closing !== null || comment !== null;
export const ticketDone = ({ closing, comment }: StepTicket): boolean => (closing === null || closing.stage === 'CLOSED') && (comment === null || comment.state === 'DONE');

/** Home and the work's own page have the same tickets, so they read them again, also when one stands otherwise after an attempt that failed. */
async function onTicket(workspaceId: string, work: () => Promise<unknown>): Promise<void> {
  try { await work(); }
  finally { window.dispatchEvent(new CustomEvent(GOALS_CHANGED, { detail: workspaceId })); }
}

/** Sets what happens to a ticket at the end, or that nothing does, as `revision` showed it. */
export async function setTicketRule(workspaceId: string, number: number | undefined, { kind, key, workItemId }: StepTicket, rule: CloseRule | null, revision: number): Promise<void> {
  await onTicket(workspaceId, () => number !== undefined ? window.bridge.setPullTicketRule(workspaceId, number, { kind, key, revision }, rule)
    : window.bridge.setWorkItemCloseRule(workspaceId, workItemId ?? '', revision, rule));
  // What was typed about it goes with the rule.
  if (rule === null) unsentWords('ticket', key).write('rule', undefined);
}

type TicketProps = Changeable & { workspaceId: string; pull: StepPull; ticket: StepTicket };

const ticketIcon = ({ kind }: StepTicket): ReactNode => kind === 'JIRA' ? <JiraIcon size={16} aria-hidden="true" /> : <CircleDot aria-hidden="true" />;
/** How its site has it now. */
const standsAt = ({ status }: StepTicket): string | null => status === '' ? null : `${sentence(status)} now`;

/** What happens to a ticket or an issue: its close rule, and the comment that the start of a task chose for the pull request's end. */
export function TicketRow(props: TicketProps) {
  const { closing, comment } = props.ticket;
  // The rule's own row tells of a comment that is still to come. One that went wrong is said, and can be put right, beside it.
  const apart = comment !== null && (closing === null || comment.state === 'FAILED' || comment.state === 'UNSURE');
  return <>{closing !== null && <RuleRow {...props} closing={closing} />}{apart && <CommentRow {...props} comment={comment} />}</>;
}

function CommentRow({ workspaceId, pull, ticket, comment, ...row }: TicketProps & { comment: NonNullable<StepTicket['comment']> }) {
  const { shared, open, answer } = useAnswers({ ...row, editing: false });
  const { label, url } = ticket;
  const { detail } = comment;
  const tell = (what: 'drop' | 'again' | 'found') => answer(() => window.bridge.answerPullComment(workspaceId, pull.number ?? 0, ticket.workItemId ?? '', comment.taskId, what));
  const show = url === null ? undefined : () => openWebLink(url);
  const look = useLook(`${ticket.revision}`, show, { open, found: tell('found'), again: tell('again') });
  const opens = show === undefined ? undefined : open(show), words = `“${ticket.says}”`;
  switch (comment.state) {
    case 'DONE': return <StepLine {...shared} icon={done} name={`Commented on ${label}`} says={standsAt(ticket)} onOpen={opens} />;
    case 'FAILED': return <StepLine {...shared} {...warning} name={`No comment on ${label}`} says={detail} words={words} onOpen={opens} act={{ label: 'Try again', run: tell('again') }} />;
    case 'UNSURE': return <StepLine {...shared} {...unknown} name={`Maybe commented on ${label}`} says={detail} words={words} onOpen={opens} {...look} />;
    default: return <StepLine {...shared} icon={ticketIcon(ticket)} name={`Comment on ${label}`} says="What became of the pull request" onOpen={opens} onLeaveOut={tell('drop')} />;
  }
}

function RuleRow({ workspaceId, pull, ticket, closing, spelled = false, ...row }: TicketProps & { closing: NonNullable<StepTicket['closing']> }) {
  const { shared, edit, close, open, answer } = useAnswers(row);
  const { comment, workItemId, label, kind, url } = ticket;
  const set = (rule: CloseRule | null, revision: number) => setTicketRule(workspaceId, pull.number, ticket, rule, revision);
  if (row.editing) return <TicketRuleForm ticket={ticket} onSave={(rule, revision) => changing(() => set(rule, revision), row.onChanged)} onClose={close} />;
  const icon = ticketIcon(ticket);
  const opens = url === null ? undefined : open(() => openWebLink(url));
  const { rule, stage, detail } = closing;
  const comments = rule.comment || comment?.state === 'PLANNED' || comment?.state === 'STARTED';
  const name = ticketWords(ticket, { ...rule, comment: comments });
  // The comment that the start of a task chose has a row of its own once it went wrong. What the rule posts, if anything then, is its own.
  const says = comment?.state === 'FAILED' || comment?.state === 'UNSURE' ? ticket.ruleSays : ticket.says;
  // As with any other step, a click that sends the comment has its words beside it.
  const full = spelled || stage === 'READY' || stage === 'FAILED';
  const change = { ...shared, title: comments ? says : ticket.title, words: full && comments ? `“${says}”` : undefined, onOpen: edit, onLeaveOut: answer(() => set(null, ticket.revision)) };
  const closes = (does: string) => ({ label: does, run: answer(() => onTicket(workspaceId, () => window.bridge.closeWorkItemSource(workspaceId, workItemId ?? ''))) });
  switch (stage) {
    // What really happened, which is less than the rule says when somebody had closed it already.
    case 'CLOSED': return <StepLine {...shared} icon={done} name={detail} says={ticket.closedAt === null ? null : eventTime(ticket.closedAt)} title={ticket.title} onOpen={opens} />;
    case 'FAILED': return <StepLine {...change} {...warning} name={kind === 'JIRA' ? `${label} not set to ${rule.status ?? 'Done'}` : `${label} not closed`} says={detail} act={closes('Try again')} />;
    case 'READY': return rule.mode === 'AUTO' ? <StepLine {...change} icon={icon} name={name} says={detail} wraps />
      : <StepLine {...change} icon={<Clock aria-hidden="true" />} name={`${name}?`} says={detail} wraps act={closes(kind === 'JIRA' ? 'Set' : 'Close')} />;
    case 'WAITING': {
      const ended = ticket.waitsFor.length === 0 && (pull.stands === 'MERGED' || pull.stands === 'CLOSED');
      return <StepLine {...change} icon={icon} name={name} wraps={ended}
        says={ended ? detail : ticket.waitsFor.length > 0 ? `Waits for ${ticket.waitsFor.join(', ')} too` : rule.mode === 'ASK' ? 'Asks you first' : spelled && comments ? null : standsAt(ticket)} />;
    }
  }
}
