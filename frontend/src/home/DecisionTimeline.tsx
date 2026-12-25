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
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, GitPullRequest, History } from 'lucide-react';
import { Failure, Loading, Timeline as Rail, TimelineGroup, TimelineMore, TimelineQuote, type ContextWords } from '@shifting/ui/slate';
import { plural } from '@shifting/ui/displayText';
import { renderMarkdown } from '../agents/markdown';
import { useHostingPresentation } from '../pulls/PullRequestWorkspace';
import { ActivitySection, DecisionNowItem, type DecisionNow, type DecisionSince } from './HomeCard';
import { dayLabel, localDay } from '../assistant/model';
import { errorMessage } from '../errorMessage';
import { useLoaded } from '../settings/saves';
import { pollVisible } from '../ide/pollVisible';
import { QUESTION_NOTICE } from '../notices/contracts';
import type { DecisionEventDto, TimelineEntry } from '../types';
import { useAsk, useCardThread, type ThreadMessage } from './askInCard';
import type { Held } from './hold';
import { pullTarget } from './decisionWork';
import { EventRow } from './EventRow';
import { Fold, FoldEnd } from './Folds';
import { PullEventItem, PullParts, usePatchedActivity, waitedEvents, type PullDrawing } from './PullActivity';
import { pullEvents, readStoredPull, type PullEvent, type StoredPull } from './pullTimeline';
import { contextLine, useTaskActivity } from './taskActivity';
import { HISTORY_CHANGED, timelineEvent, timelineRows } from './timelineEvent';
import { stepTime } from './today';
import '../css/decision-timeline.css';

/** Only settled actions belong in the timeline. Undo removes a hold before it can leave a receipt. */
export function receiptEvent(held: Held): DecisionEventDto[] {
  if (held.event === undefined || held.doneAt === null || held.stopped === true || (held.phase !== 'done' && held.phase !== 'failed')) return [];
  const answer = held.chosen === undefined ? undefined : held.options?.[held.chosen];
  const label = held.phase === 'failed' ? 'Action failed' : answer !== undefined ? 'You answered' : held.done;
  const choice = answer !== undefined && held.event.id.startsWith(QUESTION_NOTICE) ? `${held.verdict} ${answer}` : answer;
  const text = held.phase === 'failed' ? [held.pending, held.error].filter(Boolean).join(' · ') : choice ?? held.reply ?? held.verdict;
  const id = held.phase === 'done' && held.resolutionId ? held.resolutionId : `decision:${held.key}:${held.at}`;
  return [{ ...held.event, id, at: new Date(held.doneAt).toISOString(), label: label.slice(0, 400), text: text.slice(0, 65536) }];
}

/** Home refreshes often. Send only new or revised facts, keyed independently of the order of a snapshot. */
export function useSaveEvents(events: DecisionEventDto[]): boolean {
  const known = useRef(new Map<string, string>());
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const changes = events.filter(event => {
      const key = JSON.stringify([event.work, event.id]);
      const value = JSON.stringify([event.label, event.title, event.text, event.taskId, event.reviewId]);
      if (known.current.get(key) === value) return false;
      known.current.set(key, value);
      return true;
    });
    if (changes.length === 0) return;
    const save = async () => {
      for (let i = 0; i < changes.length; i += 100) await window.bridge.saveDecisionEvents(changes.slice(i, i + 100));
      setFailed(false);
      window.dispatchEvent(new CustomEvent(HISTORY_CHANGED, { detail: new Set(changes.map(event => event.work)) }));
    };
    void save().catch(() => {
      setFailed(true);
      // A later snapshot can retry the same idempotent write without repeating the user's action.
      for (const event of changes) known.current.delete(JSON.stringify([event.work, event.id]));
    });
  });
  return failed;
}

/** Keep private discussion alongside the decision it informed, even after the card's conversation rotates. */
function conversation(first: DecisionEventDto, messages: ThreadMessage[]): DecisionEventDto[] {
  return messages.flatMap(message => message.id === 'sending' ? [] : [{
    ...first, id: `talk:${message.id}`, at: message.at, text: message.text.slice(0, 65536),
    label: message.mine ? 'You asked privately' : message.failed ? 'Reply failed' : `${message.from?.name ?? 'Assistant'} · Private reply`,
  }]);
}

/**
 * A request card's own request, the event its history ends in: `own` finds the pull request's event it stands for, newest first, which then
 * leaves the rail; the threads the request shows itself (`shown`, by id) leave a line at their place, and `item` draws the request.
 */
export type PinnedRequest = {
  own?: (events: PullEvent[]) => PullEvent | undefined;
  shown?: ReadonlySet<number | null>;
  item: (own: { event: PullEvent; drawing: PullDrawing } | undefined) => ReactNode;
  /** A thread's desk is open, which keeps the thread on screen. */
  open?: boolean;
};

export function DecisionTimeline({ selected, events, messages, now, request, talking = false, done = false }: {
  selected: DecisionEventDto; events: DecisionEventDto[]; messages: ThreadMessage[];
  /** On a decision card, the item that waits on the user, which its history ends in. */
  now?: DecisionNow;
  /** On a request card, as `now` is on an agent's question. */
  request?: PinnedRequest;
  /** The card's conversation shows in the card itself, so its messages stay out of the history while it does. */
  talking?: boolean;
  /** Its action ran, and the card says so before it goes. What that added to the history would push those words away. */
  done?: boolean;
}) {
  const talk = conversation(selected, messages);
  const failed = useSaveEvents(talk);
  const history = useHistory(selected, done);
  // Keyed by the work, not by its newest event: others writing on it must not take the box from the user who answers there.
  return <>
    <Timeline key={selected.work} event={selected} current={[...events, ...(talking ? [] : talk)]} now={now} request={request} talking={talking}
      {...history} />
    {failed && <p role="status" className="home-fold__note">Couldn’t save the conversation to this timeline.</p>}
  </>;
}

const NOTHING: StoredPull = { pull: null, activity: [] };

/** What is stored of its history, read now and then, and no more while it is `still`. */
function useHistory({ work, workspaceId }: DecisionEventDto, still = false) {
  const [saved, setSaved] = useState<TimelineEntry[] | null>(null);
  const [stored, setStored] = useState<StoredPull | null>(null);
  const [error, setError] = useState<string | null>(null);
  const read = useRef(async () => {});
  useEffect(() => {
    if (still) return undefined;
    let live = true;
    const pull = pullTarget({ work, workspaceId });
    let request = 0;
    const load = read.current = async () => {
      const version = ++request;
      const [history, remote] = await Promise.allSettled([window.bridge.decisionTimeline(work), pull === null ? NOTHING : readStoredPull(pull)]);
      if (!live || request !== version) return;
      const failed = [history, remote].find(each => each.status === 'rejected');
      setError(failed === undefined ? null : errorMessage(failed.reason));
      if (history.status === 'fulfilled') setSaved(history.value);
      if (remote.status === 'fulfilled') setStored(remote.value);
    };
    const stop = pollVisible(load, 60_000);
    const refresh = (event: Event) => {
      if (event instanceof CustomEvent && event.detail instanceof Set && event.detail.has(work)) void load();
    };
    window.addEventListener(HISTORY_CHANGED, refresh);
    return () => { live = false; stop(); window.removeEventListener(HISTORY_CHANGED, refresh); };
  }, [work, workspaceId, still]);
  return { saved, stored: stored ?? NOTHING, unread: saved === null || stored === null ? error : null, read: () => read.current() };
}

/** An event of a card's history: one of Shifting's own, or one of the pull request's. */
export type TimelineRow = { id: string; at: string; place: number } & ({ kind: 'own'; entry: TimelineEntry } | { kind: 'pull'; event: PullEvent });

/** Shifting's events and the pull request's as one history, newest first. */
const joined = (entries: TimelineEntry[], events: PullEvent[]): TimelineRow[] => [
  ...entries.map((entry): TimelineRow => ({ kind: 'own', id: entry.id, at: entry.at, place: Date.parse(entry.at), entry })),
  ...events.map((event): TimelineRow => ({ kind: 'pull', id: event.id, at: event.at, place: event.place, event })),
].sort((a, b) => b.place - a.place || a.id.localeCompare(b.id));

/** Whether an event is a review with this verdict. */
export const isReview = (event: PullEvent, state: 'APPROVED' | 'CHANGES_REQUESTED'): boolean =>
  event.kind === 'group' && event.activities[0].eventType === 'reviewed' && event.activities[0].payload.state?.toUpperCase() === state;

/**
 * The history without what it says twice: a request Decide queued for something on the pull request reads there as the person's own words,
 * and a Retry's receipt repeats the words it sent the task.
 */
export function withoutEchoes(rows: TimelineRow[]): TimelineRow[] {
  const pulled = new Set(rows.flatMap(row => row.kind === 'pull' ? [Date.parse(row.at)] : []));
  const sent = rows.flatMap(row => row.kind === 'own' && row.id.startsWith('request:') && row.entry.text.startsWith('Try again.') ? [Date.parse(row.at)] : []);
  return rows.filter(row => row.kind === 'pull' || !(row.id.startsWith('agenda:') && pulled.has(Date.parse(row.at)))
    && !(row.entry.label === 'Retried' && sent.some(at => Math.abs(Date.parse(row.at) - at) < RETRY_MS)));
}

/**
 * The user's own message to the turn a question ends, the last when they sent several, from rows newest first. A turn that Shifting, a rule
 * or another agent started has none.
 */
export const startedBy = (question: string, rows: TimelineEntry[]): TimelineEntry | undefined =>
  rows.find(row => row.id.startsWith(`${question.replace(QUESTION_NOTICE, 'request:')}:`) && timelineEvent(row).actor === 'You');

/** A Retry is sent, then its receipt is written, within this long. */
const RETRY_MS = 60_000;

type TimelineProps = {
  event: DecisionEventDto; current: TimelineEntry[]; saved: TimelineEntry[] | null; stored: StoredPull; now?: DecisionNow; request?: PinnedRequest;
  /** Why a part of it was never read, and a way to read it. */
  unread: string | null; read: () => Promise<void>;
  talking?: boolean;
};

/** How many events of a history show before the earlier ones are asked for. */
const ROWS_SHOWN = 8;

/** A card's history, with the pull request's parts drawn as on its page. */
function Timeline(props: TimelineProps) {
  return <PullParts target={pullTarget(props.event)}><Activity {...props} /></PullParts>;
}

/**
 * Slate's activity rail: oldest first, grouped by day, the last few events with the rest behind a pill. On a decision card it is
 * Slate's ActivityTimeline under its heading, ending in the item that waits on the user, which stands for the request the card shows;
 * that item carries the user's message it follows, the task's latest log and what others did on the pull request since it asked, read live
 * and never saved.
 */
function Activity({ event, current, saved, stored, unread, read, now, request, talking = false }: TimelineProps) {
  const [limit, setLimit] = useState(ROWS_SHOWN);
  const viewer = useAsk().viewer?.login;
  const { server } = useHostingPresentation();
  const [pullActivity, onUpdate] = usePatchedActivity(stored.activity);
  const activity = useTaskActivity(event);
  const target = pullTarget(event);
  const repo = target?.repo ?? undefined;
  const pinned = now !== undefined || request !== undefined;
  const asked = now === undefined ? NaN : Date.parse(now.at);
  const entries = timelineRows([...current, ...(saved ?? []), ...activity.rows]).filter(row => !pinned || (row.id !== event.id && !(talking && row.id.startsWith('talk:'))));
  const { pull } = stored;
  const drawing = pull === null ? null : { pull, viewer, webBaseUrl: server?.webBaseUrl, onUpdate };
  const events = pull === null ? [] : pullEvents({ pull, activity: pullActivity }, entries.map(row => Date.parse(row.at)), request?.shown);
  // A request stands for its own event, which the rail leaves out. What others did after a question shows in the question's own context instead.
  const own = request?.own?.(events.toReversed());
  // So does the user's message that led to it, until they answer and the context goes.
  const started = now === undefined || now.answered !== undefined ? undefined : startedBy(event.id, entries);
  const rows = withoutEchoes(joined(entries, events.filter(each => each !== own && !(Date.parse(each.at) > asked)))).filter(row => row.id !== started?.id);
  const active = new Set(now !== undefined ? [] : current.filter(row => !row.id.startsWith('talk:')).map(row => row.id));
  const failed = unread ?? activity.unread;
  const notes = failed !== null ? <Failure line className="px-0" title="Couldn’t load all of its history" why={failed} onRetry={() => Promise.all([unread !== null && read(), activity.unread !== null && activity.again()])} />
    : (saved === null || activity.loading) && <Loading className="p-0">Loading history…</Loading>;
  const item = (row: TimelineRow, last: boolean) => row.kind === 'own'
    ? <EventRow key={row.id} row={row.entry} repo={repo} current={active.has(row.id) && last} mixed={pull !== null} />
    : drawing !== null && <PullEventItem key={row.id} event={row.event} {...drawing} />;
  if (pinned) {
    const oldest = rows.toReversed();
    // The count is only whole once every page of the task's history is in.
    const meta = oldest.length === 0 || activity.earlier != null ? undefined
      : `${plural(oldest.length, 'event')} since ${new Date(oldest[0].at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
    const waited = now === undefined || drawing === null ? [] : waitedEvents(events, now.at, drawing);
    const since: DecisionSince = waited.length === 0 || now === undefined ? undefined
      : { icon: <GitPullRequest />, title: `On ${target === null ? 'the pull request' : `#${target.number}`} while it waited`, meta: `others, not ${now.who}`, events: waited };
    const message: ContextWords | undefined = started && { time: stepTime(started.at), dateTime: started.at,
      text: <TimelineQuote lines={4} boxed={false} more="Show the whole message">{renderMarkdown(started.text, repo)}</TimelineQuote> };
    // Under the user's message, only what the task did since.
    const log = started === undefined ? activity.lines : activity.lines.filter(line => Date.parse(line.at) >= Date.parse(started.at));
    // The request always ends the history. One older than the event above it says why it stands there.
    const older = now === undefined && event.label !== 'FYI' && Date.parse(event.at) < Math.max(...rows.map(row => Date.parse(row.at)));
    return <ActivitySection meta={meta} notes={notes} refit={now?.answered !== undefined} hold={request?.open}
      pinned={now !== undefined ? <DecisionNowItem now={now} asked={message} log={log.map(contextLine)} since={since} />
        : <>{older && <TimelineGroup label="Waiting on you" />}{request?.item(own === undefined || drawing === null ? undefined : { event: own, drawing })}</>}>
      {oldest.map((row, index) => item(row, index === oldest.length - 1))}
    </ActivitySection>;
  }
  const shown = rows.slice(0, limit).reverse();
  const hidden = rows.length - shown.length;
  const earlier = hidden > 0 ? () => setLimit(size => size + 24) : activity.earlier ?? undefined;
  return <>
    {notes}
    <Rail className="decision-timeline" aria-label="Activity, oldest first">
      {earlier !== undefined ? <TimelineMore count={hidden} onClick={earlier}>{hidden > 0 ? undefined : 'Earlier events'}</TimelineMore>
        : rows.length > ROWS_SHOWN && <TimelineMore count={rows.length - ROWS_SHOWN} open onClick={() => setLimit(ROWS_SHOWN)} />}
      {shown.flatMap((row, index) => {
        const day = localDay(row.at);
        const entry = item(row, index === shown.length - 1);
        return index === 0 || day !== localDay(shown[index - 1].at) ? [<TimelineGroup key={`day:${day}`} label={dayLabel(day)} />, entry] : [entry];
      })}
    </Rail>
    <FoldEnd item={event.work} name="timeline" label="Hide timeline" />
  </>;
}

/** A reply may have arrived after the last request left Decide. Reading an existing thread does not start one. */
function SavedTimeline({ event }: { event: DecisionEventDto }) {
  const pull = pullTarget(event);
  const ref = pull === null ? event.work : `pr:${pull.repo}#${pull.number}`;
  const { messages } = useCardThread(ref, false);
  const talk = conversation(event, messages);
  const failed = useSaveEvents(talk);
  const history = useHistory(event);
  return <>
    {failed && <p role="status" className="home-fold__note">Couldn’t save the conversation to this timeline.</p>}
    <Timeline key={event.taskId} event={event} current={talk} {...history} />
  </>;
}

/** Keep work accessible between asks without adding resolved actions to the Decide queue. */
export function TimelineList() {
  const [open, setOpen] = useState(false);
  const { value: rows, error: unread, read } = useLoaded(() => window.bridge.decisionTimelines(), false);
  useEffect(() => open ? pollVisible(read, 60_000) : undefined, [open, read]);
  return <>
    <button type="button" className="decision-history" aria-expanded={open} onClick={() => setOpen(!open)}>
      <History size={14} aria-hidden="true" />Decision history<span className="upfront__spacer" />
      {open ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
    </button>
    {open && <div className="decision-history__list">
      {rows === null ? unread === null ? <Loading className="p-0">Loading history…</Loading> : <Failure line className="px-0" title="Couldn’t load your decision history" why={unread} onRetry={read} />
        : rows.length === 0 ? <p>No open tasks or pull requests with decisions.</p> : rows.map(row => {
          const pull = pullTarget(row);
          return <Fold key={row.work} item={row.work} name="timeline" label={pull === null ? 'Task' : `${pull.repo}#${pull.number}`} hint={row.title}>
            {() => <SavedTimeline event={row} />}
          </Fold>;
        })}
    </div>}
  </>;
}
