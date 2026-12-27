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
import { pressedAway, spendKey } from '@shifting/ui/usePopoverDismiss';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import ComposerModelControls from '../agents/ComposerModelControls';
import { TO_AGENT } from '../agents/pasted';
import { itemStartProviders, launchReady, useLaunchChoice } from '../agents/StartDevelopmentDialog';
import { sameJson } from '../dataCache';
import { errorMessage } from '../errorMessage';
import { DRAWN_MS } from '../home/hold';
import { say } from '../said';
import type { JiraConnection } from '../jira/contracts';
import { laneModels } from '../settings/model';
import type { PullRequestDetailDto, PullRequestDto, SlackGroupChannelDto, SlackGroupWorkspaceDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import type { CloseRule } from '../workitems/contracts';
import type { PullMessage, SlackPlace } from './messages';
import { displayState } from './PullRequestHeader';
import { unsentWords } from './ReviewDrafts';
import { isStale, stepText, withAddress, type PullStep, type StepAction, type StepMoment, type StepPull, type StepTicket } from './steps';

export type StepKind = StepAction['kind'];
type Of<K extends StepKind> = Extract<StepAction, { kind: K }>;

/** A pull request as its own page has it. */
export function stepPull(pr: PullRequestDto, detail: PullRequestDetailDto): StepPull {
  const state = displayState(pr, detail);
  return {
    title: detail.title ?? pr.title ?? '', address: detail.htmlUrl ?? pr.htmlUrl ?? '', number: detail.number,
    stands: state === 'Merged' ? 'MERGED' : state === 'Closed' ? 'CLOSED' : state === 'Draft' ? 'DRAFT' : 'OPEN',
  };
}

/** Whether the moment of a step is here, so that it is done as soon as the user says yes to it. */
export const isDue = (moment: StepMoment, { stands }: StepPull): boolean => moment === 'NOW' || stands === 'MERGED' || moment === 'OPENED' && stands !== null && stands !== 'DRAFT';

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
const ADDRESS = /^[^\s@]+@[^\s@]+$/;

function ready(action: StepAction): boolean {
  switch (action.kind) {
    case 'SLACK': return action.channel !== '' && !blank(action.text);
    case 'TICKET_COMMENT': return action.issueId !== '' && !blank(action.text);
    case 'NEW_TICKET': return action.cloudId !== '' && action.project !== '' && action.type !== '' && !blank(action.title);
    case 'EMAIL': return action.from !== '' && action.to.length > 0 && action.to.every(address => ADDRESS.test(address)) && !blank(action.subject) && !blank(action.body);
    case 'TASK': return !blank(action.text);
  }
}

/** What the button that does it at once says. */
export const DOES: Record<StepKind, string> = { SLACK: 'Send', TICKET_COMMENT: 'Comment', NEW_TICKET: 'Create', EMAIL: 'Send', TASK: 'Start' };
const AS_YOU: Partial<Record<StepKind, string>> = { SLACK: 'Posts as you', TICKET_COMMENT: 'Comments as you', NEW_TICKET: 'Creates it as you', EMAIL: 'Sends as you' };
const NAMES: Record<StepKind, string> = { SLACK: 'Slack message', TICKET_COMMENT: 'Comment', NEW_TICKET: 'New ticket', EMAIL: 'Email', TASK: 'Task' };

/** The words a message starts with until the user writes their own. "Merged" is said only when that is true by then. */
const firstWords = ({ title, address, stands }: StepPull, moment: StepMoment): string => `${stands === 'MERGED' || moment === 'MERGED' ? 'Merged: ' : ''}${title} ${address}`;

const MOMENTS: Record<StepMoment, string> = { OPENED: 'When it opens', MERGED: 'When it merges', NOW: 'Now' };

/** What the user typed in a form and has not saved. A page that closes, or a form that folds away, loses none of it; Cancel does. */
const typed = new Map<string, { moment: StepMoment; action: StepAction; revision: number }>();

/** Whether other words that the user typed for a step wait in its form. */
export const hasWords = ({ workspaceId, id }: PullStep): boolean => typed.has(`${workspaceId} ${id}`);

/** Whether words that the user typed for the merge of a pull request wait in a form that they folded away. */
export const keepsWords = (workspaceId: string, number: number): boolean => [...typed.keys()].some(key => key.startsWith(`${workspaceId} ${number} MERGED `));

/** The focus goes into a form as it opens, unless it is only `back`, and all of it into view. Escape then folds the form away, and not the page around it. */
function useFormFocus(back = false): RefObject<HTMLFormElement | null> {
  const form = useRef<HTMLFormElement>(null);
  // A page that was put away and is back has its forms as they were left.
  const opened = useRef(back);
  useEffect(() => {
    const host = form.current;
    if (opened.current || host === null) return undefined;
    opened.current = true;
    (host.querySelector<HTMLElement>('select, textarea, input:not([type="checkbox"])') ?? host).focus({ preventScroll: true });
    // It grows by what it still reads. Once the user does something, there or anywhere else, nothing moves under their hands.
    const height = new ResizeObserver(() => host.scrollIntoView({ block: 'nearest' })), acts = ['keydown', 'input', 'mousedown', 'wheel'];
    height.observe(host);
    const stop = () => {
      height.disconnect();
      for (const type of acts) window.removeEventListener(type, stop, true);
    };
    for (const type of acts) window.addEventListener(type, stop, { capture: true, passive: true });
    return stop;
  }, []);
  return form;
}

/** A form that is `busy` stays on Escape, to say how it went. */
function onKey(event: KeyboardEvent, busy: boolean, fold: () => void): void {
  // What a form does cannot be taken back, so only its button does it.
  if (event.key === 'Enter' && event.target instanceof HTMLElement && event.target.matches('input, select, .pull-step__people')) event.preventDefault();
  // An input method takes Escape to drop what it offers.
  if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
  event.preventDefault();
  event.stopPropagation();
  // Held on, it would go to the page around it next.
  spendKey();
  if (!busy) fold();
}

/** For why something did nothing, which stands in `place`. Once the user has gone on and does not see that any more, the window says it, after `what`. */
export function useTold(place: RefObject<HTMLElement | null>): (what: string) => (failure: unknown) => never {
  return what => failure => {
    // The reason comes under its foot, or under the words that a row shows whole. That may be put away, scrolled off or under a card.
    const words = place.current?.nextElementSibling, foot = words?.matches('.pull-step__words') === true ? words : place.current, at = foot?.getBoundingClientRect();
    if (at === undefined || foot?.contains(document.elementFromPoint((at.left + at.right) / 2, at.bottom - 1)) !== true) say(`${what} ${errorMessage(failure).replace(' Look at it again.', '')}`);
    // The last row in sight has no room for it.
    else setTimeout(() => { if (foot?.nextElementSibling?.matches('[role="alert"]') === true) foot.nextElementSibling.scrollIntoView({ block: 'nearest' }); }, DRAWN_MS);
    throw failure;
  };
}

/**
 * Once the user was told that something changed meanwhile, what they save next is meant for how it stood by then, which `take` hears of. What comes after that is a
 * change they know nothing of, so it is told, too.
 */
function useToldOf(error: string | null, revision: number, take: (revision: number) => void): void {
  const now = useRef({ revision, take });
  now.current = { revision, take };
  useEffect(() => { if (error !== null && isStale(error)) now.current.take(now.current.revision); }, [error]);
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="pull-step__field"><span>{label}</span>{children}</label>;
}

/** A new step, or one to change: all that it will do, in its exact words, and when. */
export function StepForm({ workspaceId, pull, tickets, step, first = 'MERGED', action: initial, back, onSave, onClose }: {
  workspaceId: string;
  pull: StepPull;
  tickets: StepTicket[];
  /** The one to change; null for a new one. */
  step: PullStep | null;
  /** When a new one happens unless the user says otherwise. */
  first?: StepMoment;
  action: StepAction;
  /** It was open before, and away while its step was under way. */
  back?: boolean;
  /** Saves it as `revision` showed it. */
  onSave: (moment: StepMoment, action: StepAction, revision: number) => Promise<void>;
  onClose: () => void;
}) {
  const ended = pull.stands === 'MERGED' || pull.stands === 'CLOSED';
  // A step keeps its name when its pull request opens and gets a number.
  const key = `${workspaceId} ${step?.id ?? `${pull.number ?? ''} ${first} ${initial.kind}`}`;
  const [start] = useState(() => {
    const moment = step?.moment ?? (ended ? 'NOW' : first);
    return { moment, action: step === null ? startWith(initial, firstWords(pull, moment), pull.title) : readable(initial, pull.address), revision: step?.revision ?? 0 };
  });
  const [moment, setMoment] = useState(typed.get(key)?.moment ?? start.moment);
  const [action, setAction] = useState(typed.get(key)?.action ?? start.action);
  const [revision, setRevision] = useState(typed.get(key)?.revision ?? start.revision);
  const [refused, setRefused] = useState<string | null>(null);
  const { busy, error, run } = useAsyncAction();
  const form = useFormFocus(back), told = useTold(form);
  useEffect(() => {
    if (said(action) === said(start.action)) typed.delete(key);
    else typed.set(key, { moment, action, revision });
  }, [key, start, moment, action, revision]);
  useToldOf(error, step?.revision ?? 0, setRevision);
  const waits = step !== null && step.state !== 'PLANNED' && step.state !== 'IDEA';
  const chooseMoment = useCallback((next: StepMoment) => {
    // Words that nobody touched go with the moment.
    const [before, after] = [firstWords(pull, moment), firstWords(pull, next)];
    setAction(now => now.kind === 'EMAIL' && now.body === before ? { ...now, body: after }
      : (now.kind === 'SLACK' || now.kind === 'TICKET_COMMENT') && now.text === before ? { ...now, text: after } : now);
    setMoment(next);
  }, [pull, moment]);
  // There is no merge to come any more, also for words that were typed while there was.
  useEffect(() => { if (pull.stands === 'CLOSED' && moment !== 'NOW') chooseMoment('NOW'); }, [pull.stands, moment, chooseMoment]);
  // The next task goes on from the pull request, so it needs one.
  const moments: StepMoment[] = ended ? [] : [...step?.moment === 'OPENED' && pull.stands !== 'OPEN' ? ['OPENED' as const] : [], 'MERGED', ...action.kind === 'TASK' && pull.stands === null ? [] : ['NOW' as const]];
  const does = !isDue(moment, pull) ? step === null || step.state === 'IDEA' ? 'Add' : 'Save' : waits && step.state !== 'ASKS' ? 'Try again' : DOES[action.kind];
  const wrong = error ?? refused ?? step?.detail ?? null;
  const fields = { action, busy, onRefused: setRefused };
  const save = () => {
    if (busy || !ready(action)) return;
    // What stands here next hears neither the rest of a double click nor the key that is held on.
    pressedAway();
    void run(async () => {
      await onSave(moment, step === null ? action : kept(initial, action, pull.address), revision).catch(told('Couldn’t save the step.'));
      // Something else may have been written since, in a form that was opened again meanwhile. That stays.
      if (said(typed.get(key)?.action ?? action) === said(action)) typed.delete(key);
      onClose();
    });
  };
  return <form ref={form} tabIndex={-1} className="pull-step__form" aria-label={NAMES[action.kind]} onSubmit={event => { event.preventDefault(); save(); }} onKeyDown={event => onKey(event, busy, onClose)}>
    {action.kind === 'SLACK' && <SlackFields {...fields} action={action} workspaceId={workspaceId} number={pull.number} onChange={setAction} />}
    {action.kind === 'TICKET_COMMENT' && <CommentFields {...fields} action={action} tickets={jiraTickets(tickets)} onChange={setAction} />}
    {action.kind === 'NEW_TICKET' && <TicketFields {...fields} action={action} workspaceId={workspaceId} tickets={jiraTickets(tickets)} onChange={setAction} />}
    {action.kind === 'EMAIL' && <MailFields {...fields} action={action} onChange={setAction} />}
    {action.kind === 'TASK' && <TaskFields {...fields} action={action} workspaceId={workspaceId} onChange={setAction} />}
    {moments.length > 1 && <SegmentedControl aria-label="When" className="pull-step__when" options={moments.map(value => ({ value, label: MOMENTS[value], disabled: busy }))} value={moment} onValueChange={chooseMoment} />}
    {wrong !== null && <div className="pull-details__error" role="alert">{wrong}</div>}
    <footer><Button size="sm" type="submit" pending={busy} disabled={!ready(action)}>{does}</Button>
      <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={() => { pressedAway(); typed.delete(key); onClose(); }}>Cancel</Button>
      {AS_YOU[action.kind] !== undefined && <small>{AS_YOU[action.kind]}</small>}</footer>
  </form>;
}

/** What the user can have typed. */
const said = (action: StepAction): string => `${action.kind === 'EMAIL' ? action.to.join() : ''} ${stepText(action, '')}`;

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

/** How much of a thread's first words tells it from the next one. */
const HINT = 40;
/** Where it was asked is the likeliest place to answer. */
const LIKELY: PullMessage['how'][] = ['ASKED', 'SENT', 'READ'];

/** The threads that belong to the pull request first, then every channel the user is in. */
function SlackFields({ action, busy, workspaceId, number, onChange, onRefused }: FieldsProps<'SLACK'> & { workspaceId: string; number?: number }) {
  const [threads, setThreads] = useState<(PullMessage & { place: SlackPlace })[]>([]);
  const [workspaces, setWorkspaces] = useState<{ workspace: SlackGroupWorkspaceDto; channels: SlackGroupChannelDto[]; failed: string | null }[] | null>(null);
  useEffect(() => {
    if (number === undefined) return;
    let live = true;
    void window.bridge.getPullMessages(workspaceId, number, false).then(messages => {
      // A channel itself stands among the channels. A conversation of two has no thread.
      const talks = messages.flatMap(({ place, ...message }) => place === null || place.thread === null && place.to.startsWith('#') ? [] : [{ ...message, place }])
        .sort((one, other) => LIKELY.indexOf(one.how) - LIKELY.indexOf(other.how));
      if (live) setThreads(talks.filter((message, index) => talks.findIndex(({ place }) => slackKey(place) === slackKey(message.place)) === index));
    }, () => {});
    return () => { live = false; };
  }, [workspaceId, number]);
  // Any other place is the user's to choose.
  const asked = threads.find(({ how }) => how === 'ASKED')?.place;
  useEffect(() => { if (action.channel === '' && asked !== undefined) onChange({ ...action, ...asked }); }, [action, asked, onChange]);
  useEffect(() => {
    let live = true;
    void window.bridge.getSlackGroupSettings().then(found => Promise.all(found.map(workspace => window.bridge.listSlackGroupChannels(workspace.team)
      .then(channels => ({ workspace, channels, failed: null }), (failure: unknown) => ({ workspace, channels: [], failed: errorMessage(failure) })))))
      .then(found => { if (live) setWorkspaces(found); }, failure => { if (live) { setWorkspaces([]); onRefused(errorMessage(failure)); } });
    return () => { live = false; };
  }, [onRefused]);
  const value = slackKey(action);
  const several = (workspaces ?? []).length > 1;
  const groups: { label: string; places: (SlackPlace & { hint: string })[]; failed: string | null }[] = [
    ...threads.length === 0 ? [] : [{
      label: 'About this pull request', failed: null,
      places: threads.map(({ place, how, title }) => ({ ...place, hint: how === 'ASKED' ? ' where it was asked' : ` · ${title.length <= HINT ? title : `${title.slice(0, HINT).trimEnd()}…`}` })),
    }],
    // A channel's name alone does not say which of two workspaces has it.
    ...(workspaces ?? []).map(({ workspace, channels, failed }) => ({
      label: workspace.name, failed, places: channels.map(({ id, name }) => ({ team: workspace.team, channel: id, thread: null, to: several ? `#${name} in ${workspace.name}` : `#${name}`, hint: '' })),
    })),
  ];
  const places = groups.flatMap(group => group.places);
  return <>
    <Field label="To"><select value={value} disabled={busy} onChange={event => {
      const place = places.find(each => slackKey(each) === event.target.value);
      if (place !== undefined) onChange({ ...action, team: place.team, channel: place.channel, thread: place.thread, to: place.to });
    }}>
      {places.every(place => slackKey(place) !== value) && <option value={value}>{action.to !== '' ? action.to : workspaces === null ? 'Reading channels…' : 'Choose a channel'}</option>}
      {groups.map(({ label, places: inside, failed }) => <optgroup key={label} label={label}>
        {inside.map(place => <option key={slackKey(place)} value={slackKey(place)}>{place.to}{place.hint}</option>)}
        {failed !== null && <option value={`failed ${label}`} disabled>{failed}</option>}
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
  // Null while they are read.
  const [types, setTypes] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => {
    let live = true;
    void window.bridge.listJiraConnections().then(found => { if (live) setConnections(found.filter(connection => connection.state === 'connected')); }, failure => { if (live) onRefused(errorMessage(failure)); });
    return () => { live = false; };
  }, [onRefused]);
  const sites = connections.flatMap(connection => connection.sites.map(site => ({ connectionId: connection.id, cloudId: site.id, name: site.name })));
  const { connectionId, cloudId, project } = action.cloudId === '' && sites.length > 0 ? { ...action, ...sites[0] } : action;
  // Asked for as the project is typed, so the wait is for the last letter.
  useEffect(() => {
    setTypes(null);
    onRefused(null);
    if (cloudId === '' || project === '') return;
    let live = true;
    const timer = setTimeout(() => {
      void window.bridge.workItemJiraTypes(workspaceId, connectionId, cloudId, project).then(found => { if (live) setTypes(found); }, failure => { if (live) { setTypes([]); onRefused(errorMessage(failure)); } });
    }, 400);
    return () => { live = false; clearTimeout(timer); };
  }, [workspaceId, connectionId, cloudId, project, onRefused]);
  // The first type stands until the user takes another, and saving needs one that the project has.
  const found = types ?? [];
  const type = found.some(({ id }) => id === action.type) ? action.type : found[0]?.id ?? '';
  useEffect(() => {
    if (type !== '' && (type !== action.type || cloudId !== action.cloudId)) onChange({ ...action, connectionId, cloudId, type });
  }, [type, action, connectionId, cloudId, onChange]);
  const related = action.relates ?? tickets[0]?.label;
  return <>
    {sites.length > 1 && <Field label="Site"><select value={`${connectionId} ${cloudId}`} disabled={busy} onChange={event => {
      const site = sites.find(each => `${each.connectionId} ${each.cloudId}` === event.target.value);
      if (site !== undefined) onChange({ ...action, connectionId: site.connectionId, cloudId: site.cloudId, type: '' });
    }}>{sites.map(site => <option key={`${site.connectionId} ${site.cloudId}`} value={`${site.connectionId} ${site.cloudId}`}>{site.name}</option>)}</select></Field>}
    <div className="pull-step__pair">
      <Field label="Project"><input value={project} maxLength={32} disabled={busy} onChange={event => onChange({ ...action, connectionId, cloudId, project: event.target.value.toUpperCase().trim(), type: '' })} /></Field>
      <Field label="Type"><select value={type} disabled={busy || found.length === 0} onChange={event => onChange({ ...action, type: event.target.value })}>
        {found.length === 0 && <option value="">{cloudId === '' || project === '' ? '' : types === null ? 'Reading…' : 'No types to choose from'}</option>}
        {found.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></Field>
    </div>
    <Field label="Title"><input value={action.title} maxLength={250} disabled={busy} onChange={event => onChange({ ...action, title: event.target.value })} /></Field>
    <Field label="Description"><Textarea value={action.body} maxLength={32_000} disabled={busy} onChange={event => onChange({ ...action, body: event.target.value })} /></Field>
    {related !== undefined && <label className="pull-step__check"><input type="checkbox" checked={action.relates !== null} disabled={busy} onChange={event => onChange({ ...action, relates: event.target.checked ? related : null })} />
      Linked to {related}</label>}
  </>;
}

/** People as they are typed or, from a mail program, pasted: "Name <address>". */
const addresses = (typed: string): string[] => typed.replace(/(?:"[^"]*"\s*|(?<![^\s,;])(?:[^\s"<>,;@]+\s+)*)<([^<>]*)>/g, ' $1 ').split(/[\s,;]+/).filter(address => address !== '');

function MailFields({ action, busy, onChange, onRefused }: FieldsProps<'EMAIL'>) {
  const [accounts, setAccounts] = useState<string[]>([]);
  const [to, setTo] = useState(action.to.join(', '));
  // Said once the user goes on to something else, and not at every letter.
  const [left, setLeft] = useState(false);
  const wrong = left ? action.to.filter(address => !ADDRESS.test(address)) : [];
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
    <Field label="To"><textarea className="pull-step__people" rows={1} inputMode="email" value={to} disabled={busy} aria-invalid={wrong.length > 0} onBlur={() => setLeft(true)}
      onChange={event => { setLeft(false); setTo(event.target.value); onChange({ ...action, to: addresses(event.target.value) }); }} />
      {wrong.length > 0 && <small className="pull-details__error" role="alert">No email address: {wrong.join(', ')}</small>}</Field>
    {action.cc.length > 0 && <Field label="Cc"><textarea className="pull-step__people" rows={1} value={action.cc.join(', ')} disabled={busy} readOnly /></Field>}
    <Field label="Subject"><input value={action.subject} maxLength={1000} disabled={busy} onChange={event => onChange({ ...action, subject: event.target.value })} /></Field>
    <Field label="Message"><Textarea value={action.body} maxLength={32_000} disabled={busy} onChange={event => onChange({ ...action, body: event.target.value })} /></Field>
  </>;
}

/** What the task is called until it starts: the first line of what it is asked, without the marks of a paste. */
function titleOf(words: string): string {
  const line = words.replace(/[“”]/g, '').trim().split('\n')[0];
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
    <Field label="What it should do"><Textarea {...TO_AGENT} value={action.text} maxLength={32_000} disabled={busy} onChange={event => {
      const text = event.target.value;
      // A name that somebody gave it stays.
      onChange({ ...action, text, title: action.title === '' || action.title === titleOf(action.text) ? titleOf(text) : action.title });
    }} /></Field>
    {providers !== null && <div className="pull-step__agent"><ComposerModelControls models={laneModels(providers, choice.laneId)} model={choice.model} effort={choice.effort} providers={providers} laneId={choice.laneId}
      disabled={busy} modelLabel="Model and effort" onSelectProvider={choice.onSelectLane} onSelectModel={(next, level) => { choice.onSelectModel(next); choice.onSelectEffort(level ?? ''); }} /></div>}
  </>;
}

/** What a ticket's form holds, for the ticket as `revision` showed it. */
type RuleFields = { status: string; comment: boolean; mode: CloseRule['mode']; revision: number; /** Typed about a rule, and not to add one. */ ruled: boolean };
const sameRule = (one: RuleFields | undefined, other: RuleFields): boolean => sameJson({ ...one, revision: 0, ruled: false }, { ...other, revision: 0, ruled: false });

/** What happens to a ticket or an issue once the pull request delivers it. */
export function TicketRuleForm({ ticket, onSave, onClose }: { ticket: StepTicket; /** Saves it as `revision` showed the ticket. */ onSave: (rule: CloseRule, revision: number) => Promise<void>; onClose: () => void }) {
  const rule = ticket.closing?.rule;
  const [start] = useState<RuleFields>(() => ({ status: rule?.status ?? '', comment: rule === undefined ? true : rule.comment || ticket.comment !== null, mode: rule?.mode ?? 'AUTO', revision: ticket.revision, ruled: rule !== undefined }));
  // As in a step's form, a page that closes loses none of it.
  const words = unsentWords('ticket', ticket.key);
  const [fields, setFields] = useState(() => {
    const kept = words.read('rule') as RuleFields | undefined;
    // What was typed about a rule goes with it, whoever took it away.
    return kept === undefined || kept.ruled && rule === undefined ? start : kept;
  });
  const { status, comment, mode, revision } = fields;
  const change = (next: Partial<RuleFields>) => setFields(now => ({ ...now, ...next }));
  useEffect(() => { words.write('rule', sameRule(fields, start) ? undefined : fields); }, [words, fields, start]);
  const { busy, error, run } = useAsyncAction();
  const form = useFormFocus(), told = useTold(form);
  useToldOf(error, ticket.revision, revision => change({ revision }));
  const leave = () => { pressedAway(); words.write('rule', undefined); onClose(); };
  const save = () => {
    if (busy) return;
    pressedAway();
    void run(async () => {
      await onSave({ mode, status: blank(status) ? null : status.trim(), comment, includeUnmerged: rule?.includeUnmerged ?? false }, revision).catch(told(`Couldn’t save what happens to ${ticket.label}.`));
      if (sameRule(words.read('rule') as RuleFields | undefined, fields)) words.write('rule', undefined);
      onClose();
    });
  };
  return <form ref={form} tabIndex={-1} className="pull-step__form" aria-label={`When it merges: ${ticket.label}`} onSubmit={event => { event.preventDefault(); save(); }} onKeyDown={event => onKey(event, busy, onClose)}>
    {ticket.kind === 'JIRA' && <Field label={`Set ${ticket.label} to`}><input value={status} maxLength={100} placeholder="Done" readOnly={busy} onChange={event => change({ status: event.target.value })} /></Field>}
    <label className="pull-step__check"><input type="checkbox" checked={comment} disabled={busy} onChange={event => change({ comment: event.target.checked })} />With a comment</label>
    {comment && <p className="pull-step__says">“{ticket.ruleSays}”</p>}
    <SegmentedControl aria-label="How" className="pull-step__when" options={[{ value: 'AUTO', label: 'By itself', disabled: busy }, { value: 'ASK', label: 'Ask me first', disabled: busy }]} value={mode} onValueChange={next => change({ mode: next })} />
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
    <footer><Button size="sm" type="submit" pending={busy}>{rule === undefined ? 'Add' : 'Save'}</Button><Button variant="ghost" size="sm" type="button" disabled={busy} onClick={leave}>Cancel</Button></footer>
  </form>;
}
