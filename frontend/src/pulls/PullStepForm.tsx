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
import { Button, SegmentedControl, Textarea } from '@shifting/ui/slate';
import { useEffect, useState, type ReactNode } from 'react';
import ComposerModelControls from '../agents/ComposerModelControls';
import { itemStartProviders, launchReady, useLaunchChoice } from '../agents/StartDevelopmentDialog';
import { errorMessage } from '../errorMessage';
import type { JiraConnection } from '../jira/contracts';
import { laneModels } from '../settings/model';
import type { SlackGroupChannelDto, SlackGroupWorkspaceDto } from '../types';
import type { CloseRule } from '../workitems/contracts';
import type { SlackPlace } from './messages';
import { withAddress, type PullStep, type StepAction, type StepMoment, type StepTicket } from './steps';

export type StepKind = StepAction['kind'];
type Of<K extends StepKind> = Extract<StepAction, { kind: K }>;
/** The pull request that a step is for. `ended`, merged or closed, nothing can wait for its merge any more. */
export type StepPull = { title: string; address: string; ended: boolean; /** Absent while there is none. */ number?: number };

/** A ticket's place in Jira, from the key that a work item has for it. */
function jiraPlace(ticket: StepTicket): { connectionId: string; cloudId: string; issueId: string } {
  const [connectionId, cloudId, ...issue] = ticket.key.split(':');
  return { connectionId, cloudId, issueId: issue.join(':') };
}

const jiraTickets = (tickets: StepTicket[]): StepTicket[] => tickets.filter(ticket => ticket.kind === 'JIRA');

/** An empty step of a kind, with what is known of it. */
export function newStep(kind: StepKind, tickets: StepTicket[]): StepAction {
  const ticket = jiraTickets(tickets)[0] as StepTicket | undefined;
  const place = ticket === undefined ? { connectionId: '', cloudId: '', issueId: '' } : jiraPlace(ticket);
  switch (kind) {
    case 'SLACK': return { kind, team: '', channel: '', thread: null, to: '', text: '' };
    case 'TICKET_COMMENT': return { kind, ...place, key: ticket?.label ?? '', text: '' };
    case 'NEW_TICKET': return { kind, connectionId: place.connectionId, cloudId: place.cloudId, project: ticket?.label.replace(/-\d+$/, '') ?? '', type: '', title: '', body: '', relates: ticket?.label ?? null };
    case 'EMAIL': return { kind, from: '', to: [], cc: [], subject: '', body: '' };
    case 'TASK': return { kind, title: '', text: '', agent: null, model: null, effort: null };
  }
}

const blank = (value: string): boolean => value.trim() === '';

function ready(action: StepAction): boolean {
  switch (action.kind) {
    case 'SLACK': return action.channel !== '' && !blank(action.text);
    case 'TICKET_COMMENT': return action.issueId !== '' && !blank(action.text);
    case 'NEW_TICKET': return action.cloudId !== '' && action.project !== '' && action.type !== '' && !blank(action.title);
    case 'EMAIL': return action.from !== '' && action.to.length > 0 && action.to.every(address => /^[^\s@]+@[^\s@]+$/.test(address)) && !blank(action.subject) && !blank(action.body);
    case 'TASK': return !blank(action.text);
  }
}

/** What the button that does it at once says. */
const NOW: Record<StepKind, string> = { SLACK: 'Send', TICKET_COMMENT: 'Comment', NEW_TICKET: 'Create', EMAIL: 'Send', TASK: 'Start' };
const AS_YOU: Partial<Record<StepKind, string>> = { SLACK: 'Posts as you', TICKET_COMMENT: 'Comments as you', NEW_TICKET: 'Creates it as you', EMAIL: 'Sends as you' };
const NAMES: Record<StepKind, string> = { SLACK: 'Slack message', TICKET_COMMENT: 'Comment', NEW_TICKET: 'New ticket', EMAIL: 'Email', TASK: 'Task' };

/** The words a message starts with until the user writes their own. */
const firstWords = ({ title, address }: StepPull, moment: StepMoment): string => `${moment === 'NOW' ? '' : 'Merged: '}${title} ${address}`;

const MOMENTS: readonly { value: StepMoment; label: string }[] = [{ value: 'MERGED', label: 'When it merges' }, { value: 'NOW', label: 'Now' }];

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="pull-step__field"><span>{label}</span>{children}</label>;
}

/** A new step, or one to change: all that it will do, in its exact words, and when. */
export function StepForm({ workspaceId, pull, tickets, step, first = 'MERGED', action: initial, busy, error, onSave, onCancel }: {
  workspaceId: string;
  pull: StepPull;
  tickets: StepTicket[];
  /** The one to change; null for a new one. */
  step: PullStep | null;
  /** When a new one happens unless the user says otherwise. */
  first?: StepMoment;
  action: StepAction;
  busy: boolean;
  error: string | null;
  onSave: (moment: StepMoment, action: StepAction) => void;
  onCancel: () => void;
}) {
  const [moment, setMoment] = useState<StepMoment>(step?.moment ?? (pull.ended ? 'NOW' : first));
  const [action, setAction] = useState<StepAction>(() => step === null ? startWith(initial, firstWords(pull, pull.ended ? 'MERGED' : moment), pull.title) : readable(initial, pull.address));
  const [refused, setRefused] = useState<string | null>(null);
  const waits = step !== null && step.state !== 'PLANNED' && step.state !== 'IDEA';
  const now = moment === 'NOW' || waits;
  const chooseMoment = (next: StepMoment) => {
    // Words that nobody touched go with the moment: "Merged" is not true yet when it goes out now.
    const [before, after] = [firstWords(pull, moment), firstWords(pull, next)];
    if (action.kind === 'EMAIL' && action.body === before) setAction({ ...action, body: after });
    if ((action.kind === 'SLACK' || action.kind === 'TICKET_COMMENT') && action.text === before) setAction({ ...action, text: after });
    setMoment(next);
  };
  const fields = { action, busy, onRefused: setRefused };
  return <form className="pull-step__form" aria-label={NAMES[action.kind]} onSubmit={event => { event.preventDefault(); if (ready(action) && !busy) onSave(moment, step === null ? action : kept(initial, action, pull.address)); }}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel(); } }}>
    {action.kind === 'SLACK' && <SlackFields {...fields} action={action} workspaceId={workspaceId} number={pull.number} onChange={setAction} />}
    {action.kind === 'TICKET_COMMENT' && <CommentFields {...fields} action={action} tickets={jiraTickets(tickets)} onChange={setAction} />}
    {action.kind === 'NEW_TICKET' && <TicketFields {...fields} action={action} workspaceId={workspaceId} tickets={jiraTickets(tickets)} onChange={setAction} />}
    {action.kind === 'EMAIL' && <MailFields {...fields} action={action} onChange={setAction} />}
    {action.kind === 'TASK' && <TaskFields {...fields} action={action} workspaceId={workspaceId} onChange={setAction} />}
    {!pull.ended && !waits && <SegmentedControl aria-label="When" className="pull-step__when" options={MOMENTS} value={moment} onValueChange={chooseMoment} />}
    {(error ?? refused) !== null && <div className="pull-details__error" role="alert">{error ?? refused}</div>}
    <footer><Button size="sm" type="submit" disabled={busy || !ready(action)}>{now ? waits && step.state !== 'ASKS' ? 'Try again' : NOW[action.kind] : step === null || step.state === 'IDEA' ? 'Add' : 'Save'}</Button>
      <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={onCancel}>Cancel</Button>
      {AS_YOU[action.kind] !== undefined && <small>{AS_YOU[action.kind]}</small>}</footer>
  </form>;
}

/** With the first words in the places that hold some. */
function startWith(action: StepAction, words: string, title: string): StepAction {
  switch (action.kind) {
    case 'SLACK':
    case 'TICKET_COMMENT': return { ...action, text: words };
    case 'EMAIL': return { ...action, subject: title, body: words };
    default: return action;
  }
}

/** The step as the user reads it, with the pull request's address in its words. */
function readable(action: StepAction, address: string): StepAction {
  return 'body' in action ? { ...action, body: withAddress(action.body, address) } : { ...action, text: withAddress(action.text, address) };
}

/** Words that the user left alone stay as they were written, so they are still their writer's. */
function kept(before: StepAction, after: StepAction, address: string): StepAction {
  if ('body' in before && 'body' in after) return withAddress(before.body, address) === after.body ? { ...after, body: before.body } : after;
  if ('text' in before && 'text' in after) return withAddress(before.text, address) === after.text ? { ...after, text: before.text } : after;
  return after;
}

const slackKey = ({ team, channel, thread }: Pick<SlackPlace, 'team' | 'channel' | 'thread'>): string => `${team} ${channel} ${thread ?? ''}`.trimEnd();

type FieldsProps<K extends StepKind> = { action: Of<K>; busy: boolean; onChange: (action: Of<K>) => void; onRefused: (why: string | null) => void };

/** The threads that belong to the pull request first, then every channel the user is in. */
function SlackFields({ action, busy, workspaceId, number, onChange, onRefused }: FieldsProps<'SLACK'> & { workspaceId: string; number?: number }) {
  const [threads, setThreads] = useState<SlackPlace[]>([]);
  const [workspaces, setWorkspaces] = useState<{ workspace: SlackGroupWorkspaceDto; channels: SlackGroupChannelDto[] }[] | null>(null);
  useEffect(() => {
    if (number === undefined) return;
    let live = true;
    void window.bridge.getPullMessages(workspaceId, number).then(messages => {
      if (live) setThreads([...new Map(messages.flatMap(({ place }) => place === null ? [] : [[slackKey(place), place]])).values()]);
    }, () => {});
    return () => { live = false; };
  }, [workspaceId, number]);
  // Where it was asked is the likeliest place to answer.
  useEffect(() => { if (action.channel === '' && threads.length > 0) onChange({ ...action, ...threads[0] }); }, [action, threads, onChange]);
  useEffect(() => {
    let live = true;
    void window.bridge.getSlackGroupSettings().then(found => Promise.all(found.filter(workspace => workspace.live).map(async workspace => ({ workspace, channels: await window.bridge.listSlackGroupChannels(workspace.team) }))))
      .then(found => { if (live) setWorkspaces(found); }, failure => { if (live) { setWorkspaces([]); onRefused(errorMessage(failure)); } });
    return () => { live = false; };
  }, [onRefused]);
  const value = slackKey(action);
  const groups: { label: string; places: SlackPlace[] }[] = [
    ...threads.length === 0 ? [] : [{ label: 'About this pull request', places: threads }],
    ...(workspaces ?? []).map(({ workspace, channels }) => ({ label: workspace.name, places: channels.map(({ id, name }) => ({ team: workspace.team, channel: id, thread: null, to: `#${name}` })) })),
  ];
  const places = groups.flatMap(group => group.places);
  return <>
    <Field label="To"><select value={value} disabled={busy} onChange={event => {
      const place = places.find(each => slackKey(each) === event.target.value);
      if (place !== undefined) onChange({ ...action, ...place });
    }}>
      {places.every(place => slackKey(place) !== value) && <option value={value}>{action.to !== '' ? action.to : workspaces === null ? 'Reading channels…' : 'Choose a channel'}</option>}
      {groups.map(({ label, places: inside }) => <optgroup key={label} label={label}>
        {inside.map(place => <option key={slackKey(place)} value={slackKey(place)}>{place.to}</option>)}
      </optgroup>)}
    </select></Field>
    <Field label="Message"><Textarea value={action.text} maxLength={5000} disabled={busy} onChange={event => onChange({ ...action, text: event.target.value })} /></Field>
  </>;
}

function CommentFields({ action, busy, tickets, onChange }: FieldsProps<'TICKET_COMMENT'> & { tickets: StepTicket[] }) {
  return <>
    {tickets.length > 1 && <Field label="Ticket"><select value={action.key} disabled={busy} onChange={event => {
      const ticket = tickets.find(({ label }) => label === event.target.value);
      if (ticket !== undefined) onChange({ ...action, ...jiraPlace(ticket), key: ticket.label });
    }}>
      {tickets.every(ticket => ticket.label !== action.key) && <option value={action.key}>{action.key}</option>}
      {tickets.map(ticket => <option key={ticket.key} value={ticket.label}>{ticket.label} · {ticket.title}</option>)}
    </select></Field>}
    <Field label={`Comment on ${action.key}`}><Textarea value={action.text} maxLength={32_000} disabled={busy} onChange={event => onChange({ ...action, text: event.target.value })} /></Field>
  </>;
}

function TicketFields({ action, busy, workspaceId, tickets, onChange, onRefused }: FieldsProps<'NEW_TICKET'> & { workspaceId: string; tickets: StepTicket[] }) {
  const [connections, setConnections] = useState<JiraConnection[]>([]);
  const [types, setTypes] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let live = true;
    void window.bridge.listJiraConnections().then(found => { if (live) setConnections(found.filter(connection => connection.state === 'connected')); }, failure => { if (live) onRefused(errorMessage(failure)); });
    return () => { live = false; };
  }, [onRefused]);
  const sites = connections.flatMap(connection => connection.sites.map(site => ({ connectionId: connection.id, cloudId: site.id, name: site.name })));
  const { connectionId, cloudId, project } = action.cloudId === '' && sites.length > 0 ? { ...action, ...sites[0] } : action;
  // Asked for as the project is typed, so the wait is for the last letter.
  useEffect(() => {
    setTypes([]);
    onRefused(null);
    if (cloudId === '' || project === '') return;
    let live = true;
    const timer = setTimeout(() => {
      void window.bridge.workItemJiraTypes(workspaceId, connectionId, cloudId, project).then(found => { if (live) setTypes(found); }, failure => { if (live) onRefused(errorMessage(failure)); });
    }, 400);
    return () => { live = false; clearTimeout(timer); };
  }, [workspaceId, connectionId, cloudId, project, onRefused]);
  // The first type stands until the user takes another, and saving needs one that the project has.
  const type = types.some(({ id }) => id === action.type) ? action.type : types[0]?.id ?? '';
  useEffect(() => {
    if (types.length > 0 && (type !== action.type || cloudId !== action.cloudId)) onChange({ ...action, connectionId, cloudId, type });
  }, [types, type, action, connectionId, cloudId, onChange]);
  const related = action.relates ?? tickets[0]?.label;
  return <>
    {sites.length > 1 && <Field label="Site"><select value={`${connectionId} ${cloudId}`} disabled={busy} onChange={event => {
      const site = sites.find(each => `${each.connectionId} ${each.cloudId}` === event.target.value);
      if (site !== undefined) onChange({ ...action, connectionId: site.connectionId, cloudId: site.cloudId, type: '' });
    }}>{sites.map(site => <option key={`${site.connectionId} ${site.cloudId}`} value={`${site.connectionId} ${site.cloudId}`}>{site.name}</option>)}</select></Field>}
    <div className="pull-step__pair">
      <Field label="Project"><input value={project} maxLength={32} disabled={busy} onChange={event => onChange({ ...action, connectionId, cloudId, project: event.target.value.toUpperCase().trim(), type: '' })} /></Field>
      <Field label="Type"><select value={type} disabled={busy || types.length === 0} onChange={event => onChange({ ...action, type: event.target.value })}>
        {types.length === 0 && <option value="">{project === '' ? '' : 'Reading…'}</option>}
        {types.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></Field>
    </div>
    <Field label="Title"><input value={action.title} maxLength={250} disabled={busy} onChange={event => onChange({ ...action, title: event.target.value })} /></Field>
    <Field label="Description"><Textarea value={action.body} maxLength={32_000} disabled={busy} onChange={event => onChange({ ...action, body: event.target.value })} /></Field>
    {related !== undefined && <label className="pull-step__check"><input type="checkbox" checked={action.relates !== null} disabled={busy} onChange={event => onChange({ ...action, relates: event.target.checked ? related : null })} />
      Linked to {related}</label>}
  </>;
}

const addresses = (typed: string): string[] => typed.split(/[\s,;]+/).filter(address => address !== '');

function MailFields({ action, busy, onChange, onRefused }: FieldsProps<'EMAIL'>) {
  const [accounts, setAccounts] = useState<string[]>([]);
  const [to, setTo] = useState(action.to.join(', '));
  useEffect(() => {
    let live = true;
    void window.bridge.getGoogleStatus().then(status => { if (live) setAccounts(status.accounts.map(account => account.email)); }, failure => { if (live) onRefused(errorMessage(failure)); });
    return () => { live = false; };
  }, [onRefused]);
  useEffect(() => { if (action.from === '' && accounts.length > 0) onChange({ ...action, from: accounts[0] }); }, [action, accounts, onChange]);
  const senders = action.from === '' || accounts.includes(action.from) ? accounts : [action.from, ...accounts];
  return <>
    {senders.length > 1 && <Field label="From"><select value={action.from} disabled={busy} onChange={event => onChange({ ...action, from: event.target.value })}>
      {senders.map(account => <option key={account} value={account}>{account}</option>)}</select></Field>}
    <Field label="To"><input type="text" inputMode="email" value={to} disabled={busy} onChange={event => { setTo(event.target.value); onChange({ ...action, to: addresses(event.target.value) }); }} /></Field>
    {action.cc.length > 0 && <Field label="Cc"><input type="text" value={action.cc.join(', ')} disabled={busy} readOnly /></Field>}
    <Field label="Subject"><input value={action.subject} maxLength={1000} disabled={busy} onChange={event => onChange({ ...action, subject: event.target.value })} /></Field>
    <Field label="Message"><Textarea value={action.body} maxLength={32_000} disabled={busy} onChange={event => onChange({ ...action, body: event.target.value })} /></Field>
  </>;
}

/** What the task is called until it starts: the first line of what it is asked. */
function titleOf(words: string): string {
  const line = words.trim().split('\n')[0];
  return line.length <= 80 ? line : `${line.slice(0, 80).replace(/\s+\S*$/, '')}…`;
}

function TaskFields({ action, busy, workspaceId, onChange }: FieldsProps<'TASK'> & { workspaceId: string }) {
  const [preferred] = useState(() => action.agent === null || action.model === null ? undefined : { laneId: action.agent, model: action.model, effort: action.effort });
  const choice = useLaunchChoice(workspaceId, preferred);
  const providers = choice.providers === null ? null : itemStartProviders(choice.providers, workspaceId);
  const picked = launchReady(providers, choice.laneId, choice.model);
  const { laneId, model, effort } = choice.launch;
  useEffect(() => {
    if (picked && (laneId !== action.agent || model !== action.model || effort !== action.effort)) onChange({ ...action, agent: laneId, model, effort });
  }, [picked, laneId, model, effort, action, onChange]);
  return <>
    <Field label="What it should do"><Textarea value={action.text} maxLength={32_000} disabled={busy} autoFocus onChange={event => onChange({ ...action, text: event.target.value, title: titleOf(event.target.value) })} /></Field>
    {providers !== null && <div className="pull-step__agent"><ComposerModelControls models={laneModels(providers, choice.laneId)} model={choice.model} effort={choice.effort} providers={providers} laneId={choice.laneId}
      disabled={busy} modelLabel="Model and effort" onSelectProvider={choice.onSelectLane} onSelectModel={(next, level) => { choice.onSelectModel(next); choice.onSelectEffort(level ?? ''); }} /></div>}
  </>;
}

/** What happens to a ticket or an issue once the pull request delivers it. */
export function TicketRuleForm({ ticket, number, busy, error, onSave, onCancel }: { ticket: StepTicket; number: number | null; busy: boolean; error: string | null; onSave: (rule: CloseRule) => void; onCancel: () => void }) {
  const rule = ticket.closing?.rule;
  const [status, setStatus] = useState(rule?.status ?? '');
  const [comment, setComment] = useState(rule === undefined ? true : rule.comment || ticket.comment !== null);
  const [mode, setMode] = useState<CloseRule['mode']>(rule?.mode ?? 'AUTO');
  return <form className="pull-step__form" aria-label={`When it merges: ${ticket.label}`} onSubmit={event => {
    event.preventDefault();
    if (!busy) onSave({ mode, status: blank(status) ? null : status.trim(), comment, includeUnmerged: rule?.includeUnmerged ?? false });
  }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel(); } }}>
    {ticket.kind === 'JIRA' && <Field label={`Set ${ticket.label} to`}><input value={status} maxLength={100} placeholder="Done" disabled={busy} autoFocus onChange={event => setStatus(event.target.value)} /></Field>}
    <label className="pull-step__check"><input type="checkbox" checked={comment} disabled={busy} onChange={event => setComment(event.target.checked)} />With a comment that links {number === null ? 'the pull request' : `#${number}`}</label>
    <SegmentedControl aria-label="How" className="pull-step__when" options={[{ value: 'AUTO', label: 'By itself' }, { value: 'ASK', label: 'Ask me first' }]} value={mode} onValueChange={setMode} />
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
    <footer><Button size="sm" type="submit" disabled={busy}>{rule === undefined ? 'Add' : 'Save'}</Button><Button variant="ghost" size="sm" type="button" disabled={busy} onClick={onCancel}>Cancel</Button></footer>
  </form>;
}
