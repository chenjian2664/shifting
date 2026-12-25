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
import { plural } from '@shifting/ui/displayText';
import { localDay } from '../assistant/model';
import { DEV, REVIEWER } from '../home/askInCard';
import { isPrivate, isSent, timelineEvent, timelineRows, type TimelineEventView } from '../home/timelineEvent';
import { laneLabel } from '../settings/model';
import type { PullRequestDetailDto, TimelineEntry, WorkRefDto } from '../types';

export type StoryRow = { id: string; at: string } & (
  /** `you` when the user wrote the first message; `words` are theirs alone. */
  | { kind: 'started'; you: boolean; task: WorkRefDto | null; from: WorkRefDto[]; words: string }
  | { kind: 'read'; agent: string; read: WorkRefDto[]; unread: WorkRefDto[] }
  | { kind: 'repaired'; agent: string; what: string; task: WorkRefDto | null }
  | { kind: 'ended'; merged: boolean; after: string; facts: NonNullable<TimelineEntry['facts']> | null }
  /** `planned` when a step of the pull request started it, not the user. */
  | { kind: 'went'; on: WorkRefDto[]; planned: boolean }
  /** One that is drawn as on Home. `folds` says it stands behind the pill. */
  | { kind: 'event'; row: TimelineEntry; view: TimelineEventView; folds: boolean });

/** What Shifting did for a pull request, from what started the work to what came next. */
export type PullStory = {
  /** What started the work, each once, the first first. */
  from: WorkRefDto[];
  /** The agents that worked on it by name, each once, and in how many tasks. */
  agents: string[];
  tasks: number;
  reviewed: boolean;
  next: WorkRefDto[];
  /** Oldest first. */
  rows: StoryRow[];
};

/** Rows with a sentence of their own here, and private talks, which the page has beside their comment and under Summary. */
const APART = /^(?:started|agent|read|unread|repair|result|went|discussion|review-message):/;
const isReview = ({ id, label }: TimelineEntry): boolean => id.startsWith('review-result:') || (id.startsWith('finished:') && label === 'Review finished');
/** The notice Home kept of a finished review; the review's own row is `review-result:` and its run alone. */
const isReviewNotice = ({ id }: TimelineEntry): boolean => /^review-result:[^:]+:/.test(id);

/** Whether a step of the pull request started what goes on from it. */
const isPlanned = ({ label }: TimelineEntry): boolean => label === 'Started';

const time = ({ at }: { at: string }): number => Date.parse(at);
/** What a row is about: a task's id in "agent:<id>". */
const subject = ({ id }: TimelineEntry): string => id.slice(id.indexOf(':') + 1);
const refKey = (ref: WorkRefDto): string => `${ref.kind}:${ref.name.toLowerCase()}`;
const once = (refs: WorkRefDto[]): WorkRefDto[] => [...new Map(refs.map(ref => [refKey(ref), ref])).values()];

/** The history has what stood beside the user's words as a quote after them, such as an attached page's text. */
function ownWords(text: string): string {
  const lines = text.split('\n');
  while (lines.at(-1)?.startsWith('>')) lines.pop();
  return lines.join('\n').trim();
}

function reviewView(row: TimelineEntry): TimelineEventView {
  const view = timelineEvent(row);
  // Only the run's own row lists its findings, one a line; any other text is a sentence.
  if (!row.id.startsWith('finished:')) return view;
  const [text, partial] = row.text.split(/( Coverage is incomplete\.)$/);
  const problems = text === 'No new findings.' ? 0 : text.split('\n').filter(line => line.trim() !== '').length;
  return { ...view, action: problems === 0 ? 'found nothing new' : `found ${plural(problems, 'problem')}`, attachment: partial === undefined ? undefined : { kind: 'quote', text: partial.trim() } };
}

/** The agent goes by its own name here, on the line and in every row. */
const named = (view: TimelineEventView, agent: string): TimelineEventView =>
  ({ ...view, actor: view.actor === DEV.name ? agent : view.actor, action: view.action.replace(DEV.name, agent) });

/** Null when the user's agents neither worked on the pull request nor reviewed it, nothing it came from is known and none of its steps was done. */
export function pullStory(answer: TimelineEntry[]): PullStory | null {
  const entries = timelineRows(answer).reverse();
  const of = (prefix: string): TimelineEntry[] => entries.filter(({ id }) => id.startsWith(`${prefix}:`));
  const find = (id: string): TimelineEntry | undefined => entries.find(entry => entry.id === id);
  const lane = (taskId: string): string | undefined => {
    const worked = find(`agent:${taskId}`);
    return worked === undefined ? undefined : laneLabel(worked.text);
  };
  const repairs = of('repair');
  const tasks = of('agent').filter(task => !repairs.some(repair => repair.taskId === subject(task)));
  /** The task a row belongs to. What is kept of a deleted task may not name it, and then it is the last of those that had begun. */
  const taskOf = (entry: TimelineEntry): string | undefined => {
    if (entry.taskId != null) return entry.taskId;
    const task = tasks.findLast(each => each.taskId == null && time(each) <= time(entry));
    return task === undefined ? undefined : subject(task);
  };
  const agentOf = (entry: TimelineEntry): string => {
    const taskId = taskOf(entry);
    return (taskId === undefined ? undefined : lane(taskId)) ?? (entries.some(each => each.reviewId != null && each.taskId === taskId) ? REVIEWER.name : DEV.name);
  };

  const own = new Set(tasks.flatMap(task => (task.links ?? []).map(refKey)));
  const starts = of('started');
  const from = once(starts.flatMap(start => start.links ?? [])).filter(ref => !own.has(refKey(ref)));
  const reviews = new Set(entries.filter(entry => isReview(entry) && !isReviewNotice(entry)).map(entry => entry.reviewId));
  const events = entries.filter(entry => isPrivate(entry) && !APART.test(entry.id) && !(isReviewNotice(entry) && reviews.has(entry.reviewId)));
  const reviewed = events.some(entry => isReview(entry) || entry.id.startsWith('review-stopped:'));
  const went = of('went');
  if (tasks.length === 0 && from.length === 0 && !reviewed && !events.some(isSent) && !went.some(isPlanned)) return null;

  const rows: StoryRow[] = [];
  const told = new Set<TimelineEntry | undefined>();
  for (const task of tasks) {
    const asked = of('request').find(request => taskOf(request) === subject(task));
    const you = asked !== undefined && !asked.label.startsWith('Shifting');
    const start = find(`started:TASK:${subject(task)}`);
    told.add(start);
    if (you) told.add(asked);
    rows.push({ kind: 'started', id: task.id, at: task.at, you, task: task.links?.[0] ?? null, from: start?.links ?? [], words: you ? ownWords(asked.text) : '' });
  }
  for (const start of starts) {
    const { id, at, links = [] } = start;
    if (links.length > 0 && !told.has(start)) rows.push({ kind: 'started', id, at, you: false, task: null, from: links, words: '' });
  }
  for (const taskId of new Set([...of('read'), ...of('unread')].map(subject))) {
    const read = find(`read:${taskId}`);
    const unread = find(`unread:${taskId}`);
    const entry = read ?? unread;
    if (entry !== undefined) rows.push({ kind: 'read', id: entry.id, at: entry.at, agent: lane(taskId) ?? DEV.name, read: read?.links ?? [], unread: unread?.links ?? [] });
  }
  const answered = events.findLast(entry => entry.id.startsWith('finished:') && !isReview(entry));
  for (const row of events) {
    if (told.has(row)) continue;
    // An answer Home kept of a task that is gone says how it was delivered in place of who gave it.
    const view = isReview(row) ? reviewView(row) : named(timelineEvent(row.id.startsWith('finished:') ? { ...row, label: DEV.name } : row), agentOf(row));
    rows.push({ kind: 'event', id: row.id, at: row.at, row, view, folds: !isReview(row) && !isSent(row) && row !== answered });
  }
  for (const { id, at, taskId, text, links } of repairs) rows.push({ kind: 'repaired', id, at, agent: lane(taskId ?? '') ?? 'CI Autofix', what: text, task: links?.[0] ?? null });
  for (const { id, at, label, text, facts } of of('result')) rows.push({ kind: 'ended', id, at, merged: label === 'Merged', after: text, facts: facts ?? null });
  for (const next of went) if (next.links !== undefined && next.links.length > 0) rows.push({ kind: 'went', id: next.id, at: next.at, on: next.links, planned: isPlanned(next) });
  rows.sort((left, right) => time(left) - time(right));
  // With nothing else to show there is nothing to fold it behind.
  const folds = rows.some(row => row.kind !== 'event' || !row.folds);
  return {
    from, agents: [...new Set(tasks.map(task => laneLabel(task.text)))], tasks: tasks.length, reviewed, next: once(went.flatMap(entry => entry.links ?? [])),
    rows: folds ? rows : rows.map(row => row.kind === 'event' ? { ...row, folds: false } : row),
  };
}

type End = { at: string | null; by: string | null };

/** When the pull request ended and who ended it, as its own page has it; both unknown until the host's event is read. */
export function pullEnd({ mergedAt, recentActivity }: Pick<PullRequestDetailDto, 'mergedAt' | 'recentActivity'>, merged: boolean): End {
  const event = recentActivity.findLast(activity => activity.eventType === (merged ? 'merged' : 'closed'));
  return { at: (merged ? mergedAt : null) ?? event?.timestamp ?? null, by: event?.actor || null };
}

const HOUR = 3_600_000;

/** How it stands, in the words of its line, such as "open for 2 days" and "merged the same day". Days are the calendar's, as in its history. */
export function pullStanding(ended: 'merged' | 'closed' | null, createdAt: string | null, endedAt: string | null, now: number): string {
  const from = Date.parse(createdAt ?? '');
  const to = ended === null ? now : Date.parse(endedAt ?? '');
  if (!(to >= from)) return ended ?? 'open';
  const days = (Date.parse(localDay(to)) - Date.parse(localDay(from))) / (24 * HOUR);
  if (ended !== null) return `${ended} ${days === 0 ? 'the same day' : `after ${plural(days, 'day')}`}`;
  const hours = Math.floor((to - from) / HOUR);
  return days > 0 ? `open for ${plural(days, 'day')}` : hours > 0 ? `open for ${plural(hours, 'hour')}` : 'just opened';
}
