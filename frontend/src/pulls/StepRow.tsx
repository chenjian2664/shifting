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
import { relativeTime } from '@shifting/ui/relativeTime';
import { Button, RowLink } from '@shifting/ui/slate';
import { CircleDot, CircleQuestionMark, CircleSlash, Clock, ListChecks, LoaderCircle, Mail, Ticket, TriangleAlert, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import BotFace from '../BotFace';
import { openWebLink, zoomReference } from '../githubReference';
import { eventTime } from '../home/HomeCard';
import { laneLabel } from '../settings/model';
import { showInSlack } from '../slack/showInSlack';
import { SlackMark } from '../slack/SlackMark';
import { useAsyncAction } from '../useAsyncAction';
import type { CloseRule } from '../workitems/contracts';
import { Verdict } from './DetailSection';
import { StepForm, TicketRuleForm, type StepKind, type StepPull } from './PullStepForm';
import { stepSays, stepWords, ticketWords, type PullStep, type StepAction, type StepMoment, type StepTicket } from './steps';
import '../css/pull-details.css';
import '../css/pull-steps.css';

/** Where a step went, for a look whether it arrived. */
function placeOf(action: StepAction): (() => Promise<unknown> | void) | undefined {
  switch (action.kind) {
    case 'SLACK': return () => showInSlack(action.team, action.channel, action.thread);
    case 'TICKET_COMMENT': return async () => zoomReference({ kind: 'jira', connectionId: action.connectionId, cloudId: action.cloudId, issueId: action.issueId });
    case 'EMAIL': return () => window.bridge.openInAppBrowser(`https://mail.google.com/mail/?authuser=${encodeURIComponent(action.from)}#sent`);
    default: return undefined;
  }
}

/** Opens what a step made: a task or a work item of Shifting's own, or an address. */
function openResult(result: string, workspaceId: string): Promise<void> | void {
  const [, kind, id] = /^(task|work):(.+)$/.exec(result) ?? [];
  return kind === 'task' ? zoomReference({ kind, workspaceId, taskId: id }) : kind === 'work' ? zoomReference({ kind, workspaceId, itemId: id }) : openWebLink(result);
}

export const STEP_ICONS: Record<StepKind, ReactNode> = {
  SLACK: <SlackMark aria-hidden="true" />, TICKET_COMMENT: <JiraIcon size={16} aria-hidden="true" />, NEW_TICKET: <Ticket aria-hidden="true" />, EMAIL: <Mail aria-hidden="true" />,
  TASK: <ListChecks aria-hidden="true" />,
};

type LineProps = {
  icon: ReactNode;
  name: string;
  says: string | null;
  title?: string;
  /** Stands out as something that did not work. */
  tone?: 'warning';
  onOpen?: () => void;
  /** The one thing that it waits for. */
  act?: { label: string; run: () => void };
  onLeaveOut?: () => void;
  /** The other answer, when both show under it. */
  other?: { label: string; run: () => void };
  busy?: boolean;
  /** Why the last answer did nothing. */
  error?: string | null;
};

export function StepLine({ icon, name, says, title, tone, onOpen, act, other, onLeaveOut, busy = false, error = null }: LineProps) {
  const button = act !== undefined && <Button variant="outline" size="xs" type="button" className="pull-step__act" disabled={busy} onClick={act.run}>{act.label}</Button>;
  return <>
    <div className={`pull-details__linked pull-step${other === undefined ? '' : ' is-asking'}`}>
      <RowLink onSelect={onOpen} className="pull-details__row is-tall" title={title}>
        <span className={`pull-details__state${tone === undefined ? '' : ` is-${tone}`}`}>{icon}</span>
        <span className="pull-details__name">{name}{says !== null && <small>{says}</small>}</span>
      </RowLink>
      {other === undefined ? button : <span className="pull-step__answers">{button}<Button variant="ghost" size="xs" type="button" disabled={busy} onClick={other.run}>{other.label}</Button></span>}
      {onLeaveOut !== undefined && <button type="button" className="pull-details__again" title="Leave this out" aria-label={`Leave out: ${name}`} disabled={busy} onClick={onLeaveOut}>
        <X aria-hidden="true" /></button>}
    </div>
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
  </>;
}

const CAME: Record<StepMoment, string> = { MERGED: 'Merged', OPENED: 'Opened', NOW: 'Planned' };

/** Why a step did not go by itself: what went wrong, or how long ago its moment was. */
export const whyItAsks = ({ detail, moment, since, updatedAt }: Pick<PullStep, 'detail' | 'moment' | 'since' | 'updatedAt'>): string =>
  detail ?? `${CAME[moment]} ${relativeTime(since ?? updatedAt, { style: 'long' })}`;

const done = <Verdict passed label="Done" />;
const warning = { icon: <TriangleAlert aria-hidden="true" />, tone: 'warning' as const };
const working = <span className="sh-spinner is-spinning"><LoaderCircle size={16} aria-hidden="true" /></span>;

/** A row of a list in which one at a time is open to change it. */
export type Changeable = {
  workspaceId: string;
  editing: boolean;
  onEdit: (editing: boolean) => void;
  /** Has everything that shows steps read again how things stand. */
  onChanged: () => Promise<void>;
};

/** One answer at a time, after which how things stand is read again, also when it was refused because they had moved on. */
function useAnswers({ onEdit, onChanged }: Changeable) {
  const { busy, error, setError, run } = useAsyncAction();
  return {
    busy, error,
    edit: () => { setError(null); onEdit(true); },
    cancel: () => { setError(null); onEdit(false); },
    open: (work: () => Promise<unknown> | void) => () => { void run(async () => { await work(); }); },
    answer: (work: () => Promise<unknown>) => () => {
      void run(async () => {
        try { await work(); onEdit(false); }
        finally { await onChanged(); }
      });
    },
  };
}

/** One step: what it will do or what became of it. A click opens it to change it, or opens what it made. */
export function StepRow({ pull, tickets, step, spelled, ...row }: Changeable & { pull: StepPull; tickets: StepTicket[]; step: PullStep; /** Says what a task is asked. */ spelled?: boolean }) {
  const { workspaceId, editing } = row;
  const { busy, error, edit, cancel, open, answer } = useAnswers(row);
  /** The attempt that the user has looked for. */
  const [looked, setLooked] = useState(-1);
  const { action, state, detail, result } = step;
  const say = (what: Parameters<typeof window.bridge.answerPullStep>[3], revision = step.revision) => window.bridge.answerPullStep(workspaceId, step.id, revision, what);
  if (editing) {
    const save = (moment: StepMoment, next: StepAction) => answer(async () => {
      const { revision } = await window.bridge.changePullStep(workspaceId, step.id, { revision: step.revision, moment, action: next });
      if (state !== 'PLANNED') await say(state === 'IDEA' ? 'accept' : 'send', revision);
    })();
    return <StepForm workspaceId={workspaceId} pull={pull} tickets={tickets} step={step} action={action} busy={busy} error={error} onSave={save} onCancel={cancel} />;
  }
  const words = stepWords(action, result);
  const says = stepSays(action, pull.address, spelled);
  const shared = { busy, error, title: action.kind === 'EMAIL' ? `To ${[...action.to, ...action.cc].join(', ')}` : state === 'DONE' ? new Date(step.updatedAt).toLocaleString() : undefined };
  const change = { ...shared, onOpen: edit, onLeaveOut: answer(() => say('leave-out')) };
  const send = (label: string) => ({ label, run: answer(() => say('send')) });
  switch (state) {
    case 'IDEA': return <StepLine {...shared} onOpen={edit} icon={<BotFace who="dev" size={16} />} name={`${words.will}?`} says={`${says} · from ${step.agent === null ? 'an agent' : laneLabel(step.agent)}`}
      act={{ label: 'Add', run: answer(() => say('accept')) }} other={{ label: 'Leave out', run: change.onLeaveOut }} />;
    case 'PLANNED': return <StepLine {...change} icon={STEP_ICONS[action.kind]} name={words.will} says={step.waitsFor ?? says} />;
    case 'STARTED': return <StepLine {...shared} icon={working} name={words.will} says="Doing it now" />;
    case 'ASKS': return <StepLine {...change} icon={<Clock aria-hidden="true" />} name={`${words.will}?`} says={whyItAsks(step)} act={send('Send')} />;
    case 'DONE': return <StepLine {...shared} icon={done} name={words.done} says={[detail, eventTime(step.updatedAt)].filter(Boolean).join(' · ')}
      onOpen={result === null ? undefined : open(() => openResult(result, workspaceId))} />;
    case 'FAILED': return <StepLine {...change} {...warning} name={words.not} says={detail} act={send('Try again')} />;
    case 'UNSURE': {
      const place = result === null ? placeOf(action) : () => openResult(result, workspaceId);
      const maybe = { ...change, ...warning, icon: <CircleQuestionMark aria-hidden="true" />, name: words.maybe, says: detail };
      if (place !== undefined && looked !== step.revision) return <StepLine {...maybe} act={{ label: 'Look', run: open(async () => { await place(); setLooked(step.revision); }) }} />;
      return <StepLine {...maybe} act={{ label: 'It is there', run: answer(() => say('found')) }} other={{ label: 'Try again', run: answer(() => say('send')) }} />;
    }
    case 'LEFT_OUT': return <StepLine {...shared} icon={<CircleSlash aria-hidden="true" />} name={`Left out: ${words.will}`} says={step.since === null ? detail : `Closed ${eventTime(step.since)}`} />;
  }
}

/** Sentence case for a status that a site writes as it likes. */
const sentence = (status: string): string => status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();

/** Whether something happens to a ticket when the pull request merges, or did. */
export const hasTicketStep = ({ closing, comment }: StepTicket): boolean => closing !== null || (comment !== null && comment.state !== 'LEFT_OUT');
export const ticketDone = ({ closing, comment }: StepTicket): boolean => closing === null ? comment?.state === 'DONE' : closing.stage === 'CLOSED';

/** What happens to a ticket or an issue: its close rule, or only the comment that the start of a task chose for the pull request's end. */
export function TicketRow({ number, ended, ticket, ...row }: Changeable & { /** Null while there is no pull request. */ number: number | null; ended: boolean; ticket: StepTicket }) {
  const { workspaceId, editing } = row;
  const { busy, error, edit, cancel, open, answer } = useAnswers(row);
  const { closing, comment, workItemId, label, kind, url, status } = ticket;
  const tell = (what: 'drop' | 'again') => window.bridge.answerPullComment(workspaceId, number ?? 0, workItemId ?? '', comment?.taskId ?? '', what);
  const set = (rule: CloseRule | null) => answer(async () => {
    // Without a comment means neither the rule's nor the one that the start chose.
    if (comment?.state === 'PLANNED' && rule?.comment !== true) await tell('drop');
    if (number !== null) await window.bridge.setPullTicketRule(workspaceId, number, { kind, key: ticket.key, revision: ticket.revision }, rule);
    else await window.bridge.setWorkItemCloseRule(workspaceId, workItemId ?? '', ticket.revision, rule);
  })();
  if (editing) return <TicketRuleForm ticket={ticket} number={number} busy={busy} error={error} onSave={set} onCancel={cancel} />;
  const icon = kind === 'JIRA' ? <JiraIcon size={16} aria-hidden="true" /> : <CircleDot aria-hidden="true" />;
  const shared = { busy, error, title: ticket.title };
  const show = url === null ? undefined : open(() => openWebLink(url));
  const stands = status === '' ? null : `${sentence(status)} now`;
  if (closing === null) {
    switch (comment?.state) {
      case undefined:
      case 'LEFT_OUT': return null;
      case 'DONE': return <StepLine {...shared} icon={done} name={`Commented on ${label}`} says={stands} onOpen={show} />;
      case 'FAILED':
      case 'UNSURE': return <StepLine {...shared} {...warning} name={`${comment?.state === 'FAILED' ? 'No comment on' : 'Maybe commented on'} ${label}`} says={comment?.detail ?? null} onOpen={show}
        act={{ label: 'Try again', run: answer(() => tell('again')) }} />;
      default: return <StepLine {...shared} icon={icon} name={`Comment on ${label}`} says="What became of the pull request" onOpen={show} onLeaveOut={answer(() => tell('drop'))} />;
    }
  }
  const { rule, stage, detail } = closing;
  const words = ticketWords(ticket, { ...rule, comment: rule.comment || comment?.state === 'PLANNED' || comment?.state === 'DONE' });
  const change = { ...shared, onOpen: edit, onLeaveOut: () => set(null) };
  const close = (name: string) => ({ label: name, run: answer(() => window.bridge.closeWorkItemSource(workspaceId, workItemId ?? '')) });
  switch (stage) {
    case 'CLOSED': return <StepLine {...shared} icon={done} name={words} says={ticket.closedAt === null ? null : eventTime(ticket.closedAt)} onOpen={show} />;
    case 'FAILED': return <StepLine {...change} {...warning} name={kind === 'JIRA' ? `${label} not set to ${rule.status ?? 'Done'}` : `${label} not closed`} says={detail} act={close('Try again')} />;
    case 'READY': return rule.mode === 'AUTO' ? <StepLine {...shared} icon={working} name={words} says="Doing it now" />
      : <StepLine {...change} icon={<Clock aria-hidden="true" />} name={`${words}?`} says={detail} act={close(kind === 'JIRA' ? 'Set' : 'Close')} />;
    case 'WAITING': return <StepLine {...change} icon={icon} name={words}
      says={ticket.waitsFor.length > 0 ? `Waits for ${ticket.waitsFor.join(', ')} too` : ended ? detail : rule.mode === 'ASK' ? 'Asks you first' : stands} />;
  }
}
