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
import { CircleAlert } from 'lucide-react';
import { useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import { relativeTime } from '@shifting/ui/relativeTime';
import { Button, useWaiting } from '@shifting/ui/slate';
import { errorMessage } from '../errorMessage';
import { say } from '../said';
import { LayerCovered } from '../Zoom';
import type { InlineReviewCommentDto, PullCommentTarget, PullRequestDetailDto, PullRequestViewer, PullTimelineCommentDto } from '../types';
import { movedSelection } from './lineWords';
import { EMPTY_TIMELINE_PAYLOAD } from './model';
import { type DraftStorage, type Subject, wordsOf } from './ReviewDrafts';
import { asPosted } from './wordsPictures';

/** Where words go: into the conversation, a thread, onto lines of a file, in the place of a comment's own, or out with a review's verdict. */
export type Destination =
  | { kind: 'comment' }
  | { kind: 'reply'; thread: number }
  | { kind: 'line'; comment: InlineReviewCommentDto; patch: string | null; key: string }
  | { kind: 'edit'; target: PullCommentTarget; commentId: number }
  | { kind: 'review'; state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' };

/** What the host shows in such a place, and of a comment on lines which ones it was written on. */
type Shown = Pick<PullTimelineCommentDto, 'remoteId' | 'actor' | 'body'> & { lines?: string };
const linesOf = (path: string | null, side: string | null, line: number | null) => `${path}:${side}:${line}`;

/** Words on their way to the host. They stand where they will be until the host shows them there itself. */
export type Outgoing = {
  id: number;
  to: Destination;
  body: string;
  viewer: PullRequestViewer | null;
  state: 'sending' | 'sent' | 'failed';
  error: string | null;
  /** What the host showed there already, so an older comment in the same words is not taken for this one. */
  known: ReadonlySet<number | null>;
  /** Sends words that were not taken, unless the host turns out to have them. */
  again: () => void;
  /** Lets them go: their writer has them back, or the host shows them, as `remoteId`. */
  drop: (remoteId?: number | null) => void;
};

/** A comment, review or thread as the page draws it, which may be the viewer's own on its way. */
export type Activity = PullRequestDetailDto['recentActivity'][number] & { outgoing?: Outgoing };

const KEY = 'outgoing';
const NONE: readonly Outgoing[] = [];
const on = (page: DraftStorage) => (page.read(KEY) ?? NONE) as readonly Outgoing[];
/** Every page that words were sent to, with the turn that the next ones wait for. */
const turns = new Map<DraftStorage, Promise<unknown>>();
/** Each mark on a page that nothing lies over, and the words it stands on. */
const marks = new Map<HTMLElement, number>();
const WORDS = { comment: 'comment', line: 'comment', reply: 'reply', edit: 'edited comment', review: 'review' };
let last = 0;

const same = (left: string | null, right: string) => (left ?? '').replaceAll('\r\n', '\n').trim() === right.trim();

/**
 * Whether this is what became of the words. Once the host has taken them, whatever new there is of their writer's is, however it is spelled.
 * Before, it has to be in the same words, and on the same lines, since one may say "Same here" on many.
 */
const became = ({ to, body, viewer, known, state }: Outgoing, { remoteId, actor, body: shown, lines }: Shown) => !known.has(remoteId)
  && (viewer === null || actor?.toLowerCase() === viewer.login.toLowerCase())
  && (state === 'sent' || same(shown, asPosted(body)) && (to.kind !== 'line' || lines === linesOf(to.comment.path, to.comment.side, to.comment.line)));

/**
 * Sends words to a pull request's or an issue's page. How it went, they say themselves where they stand, or the window does when they show
 * nowhere, and the answer is whether the host took them. `there` is what the host shows in that place now. `post` puts its answer on the page.
 * `look` reads the place anew, before words are sent a second time. `after` hears of the end of every try. Words that are `held` where they were
 * written leave the page when they were not taken, and what went wrong is for their holder.
 */
export function send(subject: Subject, { there, ...words }: Pick<Outgoing, 'to' | 'body' | 'viewer'> & { there: readonly Shown[] },
  { post, look, after = () => {}, held = false }: { post: () => Promise<unknown>; look?: () => Promise<readonly Shown[]>; after?: () => void; held?: boolean }): Promise<boolean> {
  const page = wordsOf(subject);
  const id = ++last;
  const change = (next: (list: readonly Outgoing[]) => readonly Outgoing[]) => page.write(KEY, next(on(page)));
  const set = (fields: Pick<Outgoing, 'state' | 'error'> & Partial<Pick<Outgoing, 'body'>>) => change(list => list.map(each => each.id === id ? { ...each, ...fields } : each));
  const deliver = (again: boolean) => {
    // One after the other, so they arrive in the order they were written, and the last answer holds all of them.
    const turn = (turns.get(page) ?? Promise.resolve()).then(async () => {
      try {
        const sent = on(page).find(each => each.id === id);
        const arrived = sent === undefined || (again && look !== undefined && (await look()).some(each => became(sent, each)));
        if (!arrived) await post();
        // GitLab carries out a command such as "/label ~bug" and makes no comment of it. Where a host does make one, its answer on the page has it by now.
        if (words.body.startsWith('/')) change(list => list.filter(each => each.id !== id));
        // Its pictures stand at the host by now, and their names are free for the next words.
        else set({ state: 'sent', error: null, body: asPosted(words.body) });
        return true;
      }
      catch (failure) {
        if (held) {
          change(list => list.filter(each => each.id !== id));
          throw failure;
        }
        // Only its answer did not arrive: a page has found the words at the host meanwhile.
        if (!on(page).some(each => each.id === id)) return true;
        const error = errorMessage(failure);
        set({ state: 'failed', error });
        // Behind another view, under a card, in a thread that is folded or on a page that was left they say it to nobody.
        if (![...marks].some(([mark, each]) => each === id && mark.checkVisibility())) say(`Couldn’t send your ${WORDS[words.to.kind]} on #${subject.number}. ${error}`);
        return false;
      }
    });
    turns.set(page, turn.catch(() => {}));
    void turn.then(after, after);
    return turn;
  };
  change(list => [...list, { ...words, id, state: 'sending', error: null, known: new Set(there.map(each => each.remoteId)),
    again: () => { set({ state: 'sending', error: null }); void deliver(true); },
    // Two comments in the same words cannot both have become this one.
    drop: remoteId => change(all => all.filter(each => each.id !== id).map(each => remoteId == null ? each : { ...each, known: new Set([...each.known, remoteId]) })),
  }]);
  return deliver(false);
}

/** The words on their way to one place that the host does not show there yet; `there` is what it shows. */
export function useOutgoing(subject: Subject, is: (to: Destination) => boolean, there: readonly Shown[]): readonly Outgoing[] {
  const page = wordsOf(subject);
  const read = () => on(page);
  const list = useSyncExternalStore(page.listen, read, read).filter(each => is(each.to));
  const arrived = new Map<Outgoing, Shown>(), taken = new Set<Shown>();
  for (const each of list) {
    // Words that were not taken and stand there by now, because they were sent anew, are not a second comment.
    const again = each.state === 'failed', shown = there.find(one => became(each, one) && (again || !taken.has(one)));
    if (shown === undefined) continue;
    arrived.set(each, shown);
    if (!again) taken.add(shown);
  }
  useEffect(() => arrived.forEach((shown, each) => each.drop(each.state === 'failed' ? null : shown.remoteId)));
  return arrived.size === 0 ? list : list.filter(each => !arrived.has(each));
}

/** How many words the host has not taken yet, on any page. */
export const unsentCount = (): number => [...turns.keys()].flatMap(on).filter(each => each.state !== 'sent').length;

/** Whether words that the host did not take stand in such a place. */
export const failedIn = (page: DraftStorage, is: (to: Destination) => boolean): boolean => on(page).some(each => each.state === 'failed' && is(each.to));

/** What was written into the conversation of this page and is not known to have arrived. */
export const unconfirmedComments = (subject: Subject): string[] => on(wordsOf(subject))
  .filter(each => each.to.kind === 'comment' && each.state !== 'sent').map(each => each.body);

/** What a host makes of a review. GitLab has no such thing: the words become a comment there, and the approval a note. */
export const reviewsOf = ({ recentActivity }: Pick<PullRequestDetailDto, 'recentActivity'>) => recentActivity.filter(each => ['reviewed', 'commented', 'system_note'].includes(each.eventType));

/** What the host will show for the words, before it does: a comment, a review, or the thread that a comment on lines opens. */
export function outgoingActivity(outgoing: Outgoing): Activity {
  const { to, body, viewer } = outgoing;
  const activity = { actor: viewer?.login ?? 'You', timestamp: null, remoteId: null, outgoing };
  const payload = { ...EMPTY_TIMELINE_PAYLOAD, actorAvatarUrl: viewer?.avatarUrl ?? null };
  if (to.kind === 'review') return { ...activity, eventType: 'reviewed', body, payload: { ...payload, state: to.state } };
  if (to.kind !== 'line') return { ...activity, eventType: 'commented', body, payload };
  const { path, side, line, startLine } = to.comment;
  return { ...activity, eventType: 'review_thread', body: null, payload: { ...payload, path, side, line, startLine, originalLine: line, originalStartLine: startLine, diffHunk: to.patch,
    comments: [{ ...activity, actorAvatarUrl: payload.actorAvatarUrl, actorBot: false, body, htmlUrl: null, reviewId: null, inReplyToId: null, reactions: [] }] } };
}

const NOWHERE: Subject = { id: '', number: 0 };

/**
 * A pull request's threads, with those that the viewer's comments on lines will open, for as long as they are on their way. Such a comment goes
 * along with its lines into the file as `patchOf` has it by now.
 */
export function useOutgoingThreads<T extends { pr: Subject; activities: Activity[] }>(threads: T | undefined, patchOf: (path: string) => string | null | undefined): T | undefined {
  const outgoing = useOutgoing(threads?.pr ?? NOWHERE, to => to.kind === 'line', (threads?.activities ?? []).flatMap(({ payload: { path, side, line, originalLine, comments } }) =>
    comments.map(comment => ({ ...comment, lines: linesOf(path, side, originalLine ?? line) }))));
  if (threads === undefined || outgoing.length === 0) return threads;
  return { ...threads, activities: [...threads.activities, ...outgoing.map(outgoingActivity).map(activity => {
    const { path, side, originalLine, originalStartLine, diffHunk } = activity.payload;
    const at = movedSelection(diffHunk, patchOf(path ?? '') ?? null, { side: side === 'LEFT' ? 'LEFT' : 'RIGHT', start: originalStartLine ?? originalLine ?? 0, end: originalLine ?? 0 });
    return { ...activity, payload: { ...activity.payload, line: at?.end ?? null, startLine: at === null || at.start === at.end ? null : at.start } };
  })] };
}

/** How it went stands where the time of the words will: on their way, or not sent, with why and the two ways on. */
export function OutgoingMark({ outgoing: { id, to, state, error, body, again, drop }, edit }: {
  outgoing: Outgoing;
  /** Takes the words back into the box they came from; without it that box is not on this page. `blocked` says why it cannot now. */
  edit?: { take: (words: string, to: Destination) => void; blocked?: string | null };
}) {
  const waits = useWaiting(state === 'sending'), failed = state === 'failed', covered = useContext(LayerCovered);
  const mark = useRef<HTMLTimeElement>(null);
  useEffect(() => {
    const stands = mark.current;
    if (stands === null || covered) return undefined;
    marks.set(stands, id);
    return () => { marks.delete(stands); };
  }, [id, failed, covered]);
  if (!failed) return <time ref={mark} role="status">{state === 'sent' ? relativeTime(Date.now()) : waits ? 'Sending…' : ''}</time>;
  // The press leaves the keyboard in the box, where the next words may be half written.
  const keepKeyboard = { onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault() };
  return <>
    <span ref={mark} className="pr-outgoing" role="alert" title={error ?? undefined}><CircleAlert size={14} aria-hidden="true" />Not sent</span>
    <span className="pr-outgoing__why" title={error ?? undefined}>{error}</span>
    <span className="pr-outgoing__acts">
      {edit !== undefined && <Button variant="ghost" size="xs" type="button" {...keepKeyboard} disabled={edit.blocked != null} title={edit.blocked ?? 'Put the words back in the box'}
        onClick={() => { drop(); edit.take(body, to); }}>Edit</Button>}
      <Button variant="outline" size="xs" type="button" {...keepKeyboard} onClick={again}>Try again</Button>
    </span>
  </>;
}
