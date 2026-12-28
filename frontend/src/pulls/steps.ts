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
import { senderSite } from '@shifting/google/contracts';
import { laneLabel } from '../settings/model';
import { parseClosing, type CloseRule } from '../workitems/contracts';
import { count, list, object, oneOf, optionalCount, optionalText, text } from './wireParse';

const MOMENTS = ['NOW', 'OPENED', 'MERGED'] as const;
const STATES = ['IDEA', 'PLANNED', 'ASKS', 'STARTED', 'DONE', 'FAILED', 'UNSURE', 'LEFT_OUT'] as const;

export type StepMoment = (typeof MOMENTS)[number];
export type StepState = (typeof STATES)[number];

/** What a step does. Its words may hold {@link PULL_REQUEST} where the address of the pull request belongs. */
export type StepAction =
  | { kind: 'SLACK'; team: string; channel: string; thread: string | null; to: string; text: string }
  | { kind: 'TICKET_COMMENT'; connectionId: string; cloudId: string; issueId: string; key: string; text: string }
  | { kind: 'NEW_TICKET'; connectionId: string; cloudId: string; project: string; type: string; title: string; body: string; relates: string | null }
  | { kind: 'EMAIL'; from: string; to: string[]; cc: string[]; subject: string; body: string }
  | { kind: 'TASK'; title: string; text: string; agent: string | null; model: string | null; effort: string | null;
    /** What an agent wrote it down from in a talk with the user; null when they wrote it alone, and left out by a host on an older release. Each thing is a pick, as `composerPicks.ts` has it. */
    draft?: { works: string | null; added: string[] } | null };

/** The next task as it is written down; `delivers` is the pick that it is for. */
export type NextTaskDraft = { title: string; text: string; delivers: string | null };

export type NextTaskMessage = { role: 'USER' | 'AGENT'; text: string; draft: NextTaskDraft | null };

/** The agent's answer, with everything that the draft may retell and what it was written from. */
export type NextTaskReply = { message: string; draft: NextTaskDraft | null; added: string[]; read: string[] };

/** The pull request that a step is for and how it stands, which is null while there is none. */
export type StepPull = { title: string; address: string; stands: 'DRAFT' | 'OPEN' | 'MERGED' | 'CLOSED' | null; number?: number };

/** Something that is done once for a pull request. */
export type PullStep = {
  id: string;
  /** The workspace it was planned in. Another one may watch the same repository. */
  workspaceId: string;
  turnId: string | null;
  moment: StepMoment;
  action: StepAction;
  state: StepState;
  /** Why it waits for the user, failed or was left out, or what a done one lacks. */
  detail: string | null;
  /** The address of what it made, or where to look while nobody knows whether it did. */
  result: string | null;
  revision: number;
  updatedAt: string;
  /** What holds it back although its moment has come. */
  waitsFor: string | null;
  /** When its moment was, while it asks the user, or when the pull request closed without it. */
  since: string | null;
  /** The account of the agent that planned it. */
  agent: string | null;
  /** Its pull request, as it stood when the step was read. */
  pull: StepPull | null;
  /** The user wants it, so while it waits for their yes it asks them once its moment comes. An agent's own idea only waits. */
  asked: boolean;
};

/** A ticket or an issue that the pull request is for, and where the rule that closes it stands. */
export type StepTicket = {
  kind: 'ISSUE' | 'JIRA';
  key: string;
  label: string;
  title: string;
  url: string | null;
  status: string;
  workItemId: string | null;
  revision: number;
  /** What a comment on it says once the pull request merges, as things stand. */
  says: string;
  /** The same for the comment of its rule, which is all that goes out once the user sets one. */
  ruleSays: string;
  closing: ReturnType<typeof parseClosing> | null;
  /** The other pull requests that have to end first. */
  waitsFor: string[];
  closedAt: string | null;
  /** The comment on it that the start of a task chose for the pull request's end. */
  comment: { taskId: string; state: StepState; detail: string | null } | null;
};

/** All that a pull request's merge sets off: its tickets, its steps, and the tasks that wait for it. */
export type PullSteps = { tickets: StepTicket[]; steps: PullStep[]; waiting: { workspaceId: string; taskId: string; title: string }[] };

/** A ticket whose rule an agent set in a turn. It is `first` when nothing was chosen for the ticket before, so taking the rule away undoes the turn. */
export type RuledTicket = { turnId: string; ticket: StepTicket; first: boolean; pull: StepPull | null };

/** What a task planned for its pull request, also before there is one, each at the turn that did. */
export type TaskSteps = { steps: PullStep[]; tickets: RuledTicket[] };

/** Fired after the user answered or changed a step, so whatever shows steps reads them again. */
export const STEPS_CHANGED = 'shifting:steps-changed';

/** A step that waits for the user's click after its moment: they wanted to be asked, or it came too late to go by itself, failed, or may have happened already. */
export type WaitingStep = PullStep & {
  state: 'ASKS' | 'FAILED' | 'UNSURE';
  question: string;
  /** All that goes out, to the letter. */
  words: string;
  button: string;
  /** What Shifting does on that button, then what it did. */
  doing: string;
  done: string;
};

/** What waits for one pull request, or for a task that has none yet. */
export type WaitingSteps = {
  key: string;
  workspaceId: string;
  repository: string | null;
  number: number | null;
  /** The task, while it has no pull request. */
  taskId: string | null;
  title: string;
  steps: WaitingStep[];
};

/** Whether something was refused since a step or a ticket was not as the user saw it any more. */
export const isStale = (why: string): boolean => why.includes('changed meanwhile');

/** What the user says to a step that waits: do it now, it is there already, or do not do it. */
export type StepAnswer = 'send' | 'found' | 'leave-out';

export type StepBridge = {
  /** The planned steps that wait for the user's click after their moment, by pull request. */
  listWaitingSteps: () => Promise<WaitingSteps[]>;
  /** Answers a step as `revision` showed it. Resolves once it has ended, with what waits then, which has the step again when it did not go. */
  answerWaitingStep: (id: string, revision: number, answer: StepAnswer) => Promise<WaitingSteps[]>;
  getPullSteps: (workspaceId: string, number: number) => Promise<PullSteps>;
  getTaskSteps: (workspaceId: string, taskId: string) => Promise<TaskSteps>;
  addPullStep: (workspaceId: string, number: number, step: { moment: StepMoment; action: StepAction }) => Promise<PullStep>;
  /** Has an agent write down the next task of a pull request in a talk. It plans nothing. */
  draftNextTask: (workspaceId: string, number: number, request: { key: string; agent: string; model: string; effort: string | null; messages: NextTaskMessage[]; added: string[] }) => Promise<NextTaskReply>;
  stopNextTaskDraft: (key: string) => Promise<void>;
  changePullStep: (workspaceId: string, id: string, step: { revision: number; moment: StepMoment; action: StepAction }) => Promise<PullStep>;
  /** Adds an agent's idea, sends what waits for the user, says that an unsure one is there, or leaves a step out. */
  answerPullStep: (workspaceId: string, id: string, revision: number, answer: StepAnswer) => Promise<void>;
  setPullTicketRule: (workspaceId: string, number: number, ticket: { kind: StepTicket['kind']; key: string; revision: number }, rule: CloseRule | null) => Promise<void>;
  /** The comment that a task's start chose for the pull request's end: drops it, posts it again after it failed, or says that an unsure one is there. */
  answerPullComment: (workspaceId: string, number: number, workItemId: string, taskId: string, answer: 'drop' | 'again' | 'found') => Promise<void>;
};

function parseTalked(value: unknown): Extract<StepAction, { kind: 'TASK' }>['draft'] {
  if (value == null) return null;
  const talked = object(value, 'talk of a task');
  return { works: optionalText(talked.works, 'what a task delivers'), added: list(talked.added, 'picks', pick => text(pick, 'pick')) };
}

export function parseNextTaskReply(value: unknown): NextTaskReply {
  const reply = object(value, 'answer about the next task');
  const draft = reply.draft == null ? null : object(reply.draft, 'next task');
  return {
    message: text(reply.message, 'answer'), added: list(reply.added, 'picks', pick => text(pick, 'pick')), read: list(reply.read, 'what was read', name => text(name, 'name')),
    draft: draft === null ? null : { title: text(draft.title, 'title of the next task'), text: text(draft.text, 'text of the next task'), delivers: optionalText(draft.delivers, 'what the next task delivers') },
  };
}

function parseAction(value: unknown): StepAction {
  const action = object(value, 'step action');
  const kind = oneOf(action.kind, ['SLACK', 'TICKET_COMMENT', 'NEW_TICKET', 'EMAIL', 'TASK'] as const, 'step kind');
  const read = (name: string) => text(action[name], `step ${name}`);
  const some = (name: string) => optionalText(action[name], `step ${name}`);
  const addresses = (name: string) => list(action[name], `step ${name}`, address => text(address, 'step address'));
  switch (kind) {
    case 'SLACK': return { kind, team: read('team'), channel: read('channel'), thread: some('thread'), to: read('to'), text: read('text') };
    case 'TICKET_COMMENT': return { kind, connectionId: read('connectionId'), cloudId: read('cloudId'), issueId: read('issueId'), key: read('key'), text: read('text') };
    case 'NEW_TICKET': return { kind, connectionId: read('connectionId'), cloudId: read('cloudId'), project: read('project'), type: read('type'), title: read('title'), body: read('body'),
      relates: some('relates') };
    case 'EMAIL': return { kind, from: read('from'), to: addresses('to'), cc: addresses('cc'), subject: read('subject'), body: read('body') };
    case 'TASK': return { kind, title: read('title'), text: read('text'), agent: some('agent'), model: some('model'), effort: some('effort'), draft: parseTalked(action.draft) };
  }
}

function parsePull(value: unknown): StepPull | null {
  if (value == null) return null;
  const pull = object(value, 'step pull request');
  return { number: count(pull.number, 'pull request'), title: text(pull.title, 'pull request title'), address: text(pull.address, 'pull request address'),
    stands: oneOf(pull.stands, ['DRAFT', 'OPEN', 'MERGED', 'CLOSED'] as const, 'pull request state') };
}

export function parsePullStep(value: unknown): PullStep {
  const planned = object(value, 'planned step');
  const step = object(planned.step, 'step');
  return {
    id: text(step.id, 'step'), workspaceId: text(step.workspaceId, 'step workspace'), turnId: optionalText(step.turnId, 'step turn'), moment: oneOf(step.moment, MOMENTS, 'step moment'), action: parseAction(step.action),
    state: oneOf(step.state, STATES, 'step state'), detail: optionalText(step.detail, 'step detail'), result: optionalText(step.result, 'step result'),
    revision: count(step.revision, 'step revision'), updatedAt: text(step.updatedAt, 'step time'), waitsFor: optionalText(planned.waitsFor, 'step wait'),
    since: optionalText(planned.since, 'step moment'), agent: optionalText(planned.agent, 'step agent'), pull: parsePull(planned.pull),
    asked: step.said != null || step.shownFirst === true,
  };
}

export function parseWaitingSteps(value: unknown): WaitingSteps {
  const waiting = object(value, 'waiting steps');
  return {
    key: text(waiting.key, 'waiting steps key'), workspaceId: text(waiting.workspaceId, 'waiting steps workspace'), repository: optionalText(waiting.repository),
    number: optionalCount(waiting.number), taskId: optionalText(waiting.taskId), title: text(waiting.title, 'waiting steps title'),
    steps: list(waiting.steps, 'waiting steps', entry => {
      const asked = object(entry, 'waiting step');
      const step = parsePullStep(asked);
      return {
        ...step, state: oneOf(step.state, ['ASKS', 'FAILED', 'UNSURE'] as const, 'step state'), question: text(asked.question, 'step question'), words: text(asked.words, 'step words'),
        button: text(asked.button, 'step button'), doing: text(asked.doing, 'step under way'), done: text(asked.done, 'step done'),
      };
    }),
  };
}

function parseTicket(value: unknown): StepTicket {
  const ticket = object(value, 'ticket');
  const comment = ticket.comment == null ? null : object(ticket.comment, 'ticket comment');
  return {
    kind: oneOf(ticket.kind, ['ISSUE', 'JIRA'] as const, 'ticket kind'), key: text(ticket.key, 'ticket key'), label: text(ticket.label, 'ticket label'), title: text(ticket.title, 'ticket title'),
    url: optionalText(ticket.url, 'ticket address'), status: text(ticket.status, 'ticket status'), workItemId: optionalText(ticket.workItemId, 'ticket work'),
    revision: count(ticket.revision, 'ticket revision'), says: text(ticket.says, 'ticket comment'), ruleSays: text(ticket.ruleSays, 'comment of the rule'), closing: ticket.closing == null ? null : parseClosing(ticket.closing),
    waitsFor: list(ticket.waitsFor, 'ticket waits', name => text(name, 'pull request')), closedAt: optionalText(ticket.closedAt, 'ticket time'),
    comment: comment === null ? null : { taskId: text(comment.taskId, 'task'), state: oneOf(comment.state, STATES, 'comment state'), detail: optionalText(comment.detail, 'comment detail') },
  };
}

export function parsePullSteps(value: unknown): PullSteps {
  const steps = object(value, 'steps');
  return {
    tickets: list(steps.tickets, 'step tickets', parseTicket),
    steps: list(steps.steps, 'planned steps', parsePullStep),
    waiting: list(steps.waiting, 'waiting tasks', value => {
      const task = object(value, 'waiting task');
      return { workspaceId: text(task.workspaceId, 'workspace'), taskId: text(task.taskId, 'task'), title: text(task.title, 'task title') };
    }),
  };
}

export function parseTaskSteps(value: unknown): TaskSteps {
  const planned = object(value, 'steps of a task');
  return {
    steps: list(planned.steps, 'planned steps', parsePullStep),
    tickets: list(planned.tickets, 'planned tickets', entry => {
      const ruled = object(entry, 'planned ticket');
      return { turnId: text(ruled.turnId, 'turn'), ticket: parseTicket(ruled.ticket), first: ruled.first === true, pull: parsePull(ruled.pull) };
    }),
  };
}

/** Twin of StepAction.PULL_REQUEST: where the address goes in words that were written before there was one. */
const PULL_REQUEST = '{pull request}';

export const withAddress = (words: string, address: string): string => address === '' ? words : words.replaceAll(PULL_REQUEST, address);

/**
 * Twin of StepAction.Email.people and namesFor: everybody who gets it, and who only gets a copy. A colleague goes by name, anybody else by the whole address, and
 * where anybody can have an address nobody is a colleague.
 */
function mailNames({ from, to, cc }: { from: string; to: string[]; cc: string[] }): string {
  const domain = senderSite(from) === null ? null : from.slice(from.lastIndexOf('@'));
  const names = (people: string[]) => new Intl.ListFormat('en-GB').format(people.map(person => domain !== null && person.endsWith(domain) ? person.slice(0, -domain.length) : person));
  return `${names(to)}${cc.length === 0 ? '' : ` (copy to ${names(cc)})`}`;
}

/** What a step does, said before it is done, once it is, when it was not, and when nobody knows. */
export function stepWords(action: StepAction, result: string | null = null): { will: string; done: string; not: string; maybe: string } {
  switch (action.kind) {
    case 'SLACK': return { will: `Tell ${action.to}`, done: `Told ${action.to}`, not: `Not sent to ${action.to}`, maybe: `Maybe sent to ${action.to}` };
    case 'TICKET_COMMENT': return { will: `Comment on ${action.key}`, done: `Commented on ${action.key}`, not: `No comment on ${action.key}`, maybe: `Maybe commented on ${action.key}` };
    case 'NEW_TICKET': {
      const key = /\/browse\/([^/?#]+)/.exec(result ?? '')?.[1];
      return { will: `Create a ticket in ${action.project}`, done: `Created ${key ?? `a ticket in ${action.project}`}`, not: `No ticket created in ${action.project}`,
        maybe: `Maybe created a ticket in ${action.project}` };
    }
    case 'EMAIL': {
      const names = mailNames(action);
      return { will: `Email ${names}`, done: `Emailed ${names}`, not: `Not sent to ${names}`, maybe: `Maybe sent to ${names}` };
    }
    case 'TASK': return { will: `Start “${action.title}”`, done: `Started “${action.title}”`, not: `Not started: “${action.title}”`, maybe: `Maybe started “${action.title}”` };
  }
}

const agentOf = (action: StepAction): string => action.kind === 'TASK' && action.agent !== null ? laneLabel(action.agent) : '';

// The main process reads this file too, so it leaves the composer's own reader of picks alone.
const pickParts = (pick: string): [label: string, kind: string] => { const [, label = '', kind = ''] = /^\[([^\]\n]+)\]\((\w+):/.exec(pick) ?? []; return [label, kind]; };
/** The things that the task hears of beside its words, since those may retell them. Twin of WaitingSteps.words. */
const aboutOf = ({ draft }: Extract<StepAction, { kind: 'TASK' }>): string[] => draft == null ? [] : [...new Set([...draft.works === null ? [] : [draft.works], ...draft.added])].map(pick => pickParts(pick)[0]);

/** All that it writes, to the letter. */
export function stepText(action: StepAction, address: string): string {
  const about = action.kind === 'TASK' ? aboutOf(action) : [];
  const words = action.kind === 'NEW_TICKET' ? [action.title, action.body] : action.kind === 'EMAIL' ? [action.subject, action.body]
    : [action.text, about.length === 0 ? '' : `What it is about: ${about.join(', ')}`];
  return withAddress(words.filter(part => part !== '').join('\n\n'), address);
}

/** The same as a quote, with the agent of a task. */
export const stepQuote = (action: StepAction, address: string): string => `“${stepText(action, address)}”${agentOf(action) === '' ? '' : ` · ${agentOf(action)}`}`;

/** What people call the thing that a task delivers: the number or key that ends its label, or the title of one that has none. */
function workName(works: string | null): string {
  const [label, kind] = pickParts(works ?? '');
  return kind === 'work' ? label : label.slice(label.lastIndexOf(' ') + 1);
}

/** How its words begin, in one line. A task goes by its agent and by what it delivers. */
export function stepSays(action: StepAction, address: string): string {
  const agent = agentOf(action);
  if (action.kind === 'TASK') return [workName(action.draft?.works ?? null), agent, 'goes on from here'].filter(part => part !== '').join(' · ');
  const words = action.kind === 'NEW_TICKET' ? action.title : action.kind === 'EMAIL' ? action.body : action.text;
  return `“${withAddress(words, address).replace(/\s+/g, ' ').trim()}”`;
}

/** What the close rule of a ticket or an issue does. */
export function ticketWords({ kind, label }: Pick<StepTicket, 'kind' | 'label'>, rule: Pick<CloseRule, 'status' | 'comment'>): string {
  return `${kind === 'JIRA' ? `Set ${label} to ${rule.status ?? 'Done'}` : `Close ${label}`}${rule.comment ? ', with a comment' : ''}`;
}
