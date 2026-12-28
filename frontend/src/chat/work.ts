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
import type { ChatConversation, ChatGroup, ChatMessage, ChatWork, ChatWorkStep, RemoteGitHubUser } from '@shifting/remote/contracts';
import { clock, plural, shortSha } from '@shifting/ui/displayText';
import { relativeTime } from '@shifting/ui/relativeTime';
import { formatDuration } from '../agents/transcript';
import type { GitHubReference } from '../githubReference';

/** A message that shows how far its sender's work is. */
export type WorkMessage = Pick<ChatMessage, 'id' | 'from' | 'sentAt' | 'editedAt'> & { work: ChatWork };
export const showsWork = <M extends Partial<ChatMessage>>(message: M): message is M & WorkMessage => message.work !== undefined && message.deleted !== true;

/** The pull request it's on; each app reads the rest of it on GitHub itself. */
export function workPull({ pull }: ChatWork): GitHubReference {
  const [, owner, repo, number] = /^([^/]+)\/([^#]+)#(\d+)$/.exec(pull) ?? [];
  return { kind: 'pull', owner, repo, number: Number(number), href: `https://github.com/${owner}/${repo}/pull/${number}` };
}

const HOUR_MS = 3_600_000;
/** How long something took or goes on for: "27m", "1h 24m", "2d", and nothing in its first minute. */
export const lasted = (ms: number): string => ms < 60_000 ? '' : ms < HOUR_MS || ms >= 24 * HOUR_MS ? relativeTime(0, { suffix: false, now: ms }) : formatDuration(ms);

/** For how long it's been at it, or was. */
export const workTime = ({ steps, end, awaySince }: ChatWork, now: number): string => lasted((end?.at ?? awaySince ?? now) - steps[0].at);

export const stepOf = ({ steps }: ChatWork, what: ChatWorkStep['what']): ChatWorkStep | undefined => steps.find(step => step.what === what);

/** Whoever reads this, and what the others here are called. */
export type Readers = { you: RemoteGitHubUser; others: RemoteGitHubUser[] };
export const readersOf = (conversation: Pick<ChatConversation, 'members'>, group?: Pick<ChatGroup, 'people'>): Readers => {
  const [me, ...others] = conversation.members;
  return { you: me?.github ?? { id: 0, login: '' }, others: group?.people.map(({ github }) => github) ?? others.map(({ github }) => github) };
};

const VERDICTS = { approved: 'Approved', changes: 'Asked for changes', commented: 'Commented' };
const commented = (count: number | undefined): string => count === undefined ? '' : `, ${plural(count, 'comment')}`;

/** What its card says over the steps: whose it is, and what it's about up to where in the code, which the app knows from GitHub. */
export function workHead({ from, work }: WorkMessage, { you, others }: Readers): { who: string; about: string } {
  const mine = from.id === you.id;
  const { kind, agent, again, comments, whom, end } = work;
  const number = work.pull.slice(work.pull.indexOf('#'));
  const who = kind === 'review' || !agent ? mine ? 'Your review' : `${from.login}’s review` : mine ? 'Your agent' : `${from.login}’s agent`;
  // Until it's pushed nobody else has it.
  const done = end?.how === 'done' && stepOf(work, 'push') !== undefined;
  if (kind === 'review') return { who, about: again ? `Looks at what changed in ${number}` : `Looks at ${number}` };
  if (kind === 'task') return { who, about: `${done ? 'Worked' : 'Works'} on ${number}` };
  if (kind === 'check') return { who, about: `${done ? 'Worked on' : 'Fixes'} a failed check on ${number}` };
  const author = whom.length === 1 ? whom[0] === you.id ? 'your' : others.find(({ id }) => id === whom[0])?.login : undefined;
  const whose = author === undefined || author === 'your' ? author : `${author}’s`;
  const what = comments.length > 1 ? `${whose === undefined ? '' : `${whose} `}${comments.length} ${whose === undefined ? 'review ' : ''}comments` : whose === undefined ? 'a review comment' : `${whose} comment`;
  return { who, about: `${done ? 'Fixed' : 'Fixes'} ${what} on ` };
}

/** What was done, as a line of its own; `review` is about an agent someone goes over after it. */
export function stepWords(step: ChatWorkStep, { from, work }: WorkMessage, { you }: Readers): string {
  const who = from.id === you.id ? 'you' : from.login;
  const review = work.kind === 'review';
  const { count } = step;
  switch (step.what) {
    case 'start': return 'Started';
    case 'read': return review ? `The agent read ${count === undefined ? 'the change' : work.again ? `what changed in ${plural(count, 'file')}` : plural(count, 'file')}` : count === undefined ? 'Read the code' : `Read ${plural(count, 'file')}`;
    case 'change': return count === undefined ? 'Changed the code' : `Changed ${plural(count, 'file')}`;
    case 'test': return step.passed === undefined ? 'Ran the tests' : step.passed ? 'Tests passed' : 'Tests failed';
    case 'run': return 'Ran a command';
    case 'wait': return [`Waited for ${who}${count !== undefined && count > 1 ? ` ${count} times` : ''}`, lasted(step.took ?? 0)].filter(Boolean).join(', ');
    case 'check': return 'The agent checked its points';
    case 'person': return `${who === 'you' ? 'You' : who} went through them`;
    case 'push': return count === undefined ? 'Pushed its work' : `Pushed ${plural(count, 'commit')}`;
    case 'post': return `${VERDICTS[step.verdict ?? 'commented']}${commented(count)}`;
  }
}

const DOING = { start: 'Working', read: 'Reading the code', change: 'Changing the code', test: 'Running the tests', run: 'Running a command', push: 'Pushing its work' };

/** What goes on now; `after` its steps so far, which name what the last one is about. */
export function nowWords({ from, work }: WorkMessage, { you }: Readers, now: number, after = false): string {
  const { what, since } = work.now ?? { what: 'start', since: now };
  const mine = from.id === you.id;
  const review = work.kind === 'review';
  switch (what) {
    case 'wait': return [`Waiting for ${mine ? 'you' : from.login}`, lasted(now - since)].filter(Boolean).join(', ');
    case 'person': return work.agent ? `${mine ? 'You go' : `${from.login} goes`} through ${after && stepOf(work, 'check') !== undefined ? 'them' : 'its points'}` : mine ? 'You read the change' : `${from.login} reads the change`;
    case 'check': return 'The agent checks its points';
    case 'read': return review ? 'The agent reads the change' : DOING.read;
    case 'post': return DOING.start;
    default: return DOING[what];
  }
}

export type WorkMark = 'done' | 'failed' | 'stopped' | 'unshared' | 'away' | 'changes' | 'commented';

/** How it stands where nothing goes on: that it ended, or waits for its computer. Null while it does. */
export function restWords({ from, work }: WorkMessage, { you }: Readers): { mark: WorkMark; words: string } | null {
  const { end, awaySince, kind } = work;
  const mine = from.id === you.id;
  const review = kind === 'review';
  if (end === undefined) return awaySince === undefined ? null : { mark: 'away', words: `Paused since ${clock(awaySince)}. ${mine ? 'Your' : `${from.login}’s`} Mac is asleep or offline.` };
  const pushed = stepOf(work, 'push') !== undefined;
  const nothing = review || pushed ? '' : ' Nothing was pushed.';
  switch (end.how) {
    case 'done': {
      const post = stepOf(work, 'post');
      if (post !== undefined) return { mark: post.verdict === 'approved' ? 'done' : post.verdict === 'changes' ? 'changes' : 'commented', words: stepWords(post, { from, work, id: '', sentAt: 0 }, { you, others: [] }) };
      // An agent may only have asked something, or found nothing to fix.
      return { mark: 'done', words: pushed ? 'Pushed' : stepOf(work, 'change') === undefined ? 'Done. Nothing was changed.' : 'Done. Not pushed yet.' };
    }
    case 'failed': return { mark: 'failed', words: `${review ? 'The agent didn’t' : 'Didn’t'} finish.${nothing}` };
    case 'stopped': return { mark: 'stopped', words: review ? 'Ended without a review.' : `${mine ? 'You stopped it.' : `Stopped by ${from.login}.`}${nothing}` };
    case 'unshared': return { mark: 'unshared', words: `${mine ? 'You' : from.login} stopped sharing at ${clock(end.at)}.` };
  }
}

/** All of it on one line, for the list of chats: `tone` is how it stands, and `needs` that it waits for whoever reads this. */
export function workLine(message: WorkMessage, readers: Readers): { words: string; tone: 'going' | 'waits' | 'needs' | 'done' | 'rests' } {
  const { from, work } = message;
  const mine = from.id === readers.you.id;
  const agent = mine ? 'Your agent' : 'Agent';
  const number = work.pull.slice(work.pull.indexOf('#'));
  const { end, now, kind } = work;
  if (end !== undefined) {
    const push = stepOf(work, 'push'), post = stepOf(work, 'post');
    if (end.how === 'unshared') return { words: `${mine ? 'You stopped' : 'Stopped'} sharing progress on ${number}`, tone: 'rests' };
    if (end.how === 'failed') return { words: `${agent} didn’t finish`, tone: 'rests' };
    if (end.how === 'stopped') return { words: kind === 'review' ? `${mine ? 'Your review' : 'Review'} of ${number} ended` : `${agent} was stopped`, tone: 'rests' };
    if (post !== undefined) return { words: `${mine ? 'You: ' : ''}${post.verdict === 'approved' ? 'Approved' : post.verdict === 'changes' ? 'Asked for changes on' : 'Commented on'} ${number}`, tone: post.verdict === 'approved' ? 'done' : 'rests' };
    if (push === undefined) return { words: `${agent} is done, ${stepOf(work, 'change') === undefined ? 'nothing changed' : 'not pushed yet'}`, tone: 'rests' };
    const whose = work.whom.includes(readers.you.id) ? 'your' : 'a';
    return { words: kind === 'fix' ? `${agent} fixed ${work.comments.length > 1 ? `${work.comments.length} comments` : `${whose} comment`}` : `${agent} pushed to ${number}`, tone: 'done' };
  }
  if (work.awaySince !== undefined) return { words: work.agent ? `${agent} is paused` : `${mine ? 'Your review' : 'Review'} is paused`, tone: 'rests' };
  if (now?.what === 'wait') return mine ? { words: 'Your agent waits for you', tone: 'needs' } : { words: 'Agent waits for an answer', tone: 'waits' };
  if (now?.what === 'person') return { words: work.agent ? mine ? 'You go through the agent’s points' : 'Goes through the agent’s points' : mine ? 'You read the change' : `Reads ${number}`, tone: 'going' };
  if (kind === 'review') return { words: `${agent} ${now?.what === 'check' ? 'checks its points' : 'reads the change'}`, tone: 'going' };
  const words = nowWords(message, readers, 0);
  return { words: `${agent} is ${words[0].toLowerCase()}${words.slice(1)}`, tone: 'going' };
}

/** All of it on one line where it's quoted or pinned: whose work, and how it stands. */
export function workQuote(message: WorkMessage, readers: Readers): string {
  const { who } = workHead(message, readers);
  const push = message.work.end?.how === 'done' ? stepOf(message.work, 'push') : undefined;
  return `${who}: ${push?.commit !== undefined ? `Pushed ${shortSha(push.commit)}` : restWords(message, readers)?.words ?? nowWords(message, readers, 0)}`;
}
