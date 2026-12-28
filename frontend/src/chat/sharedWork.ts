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
import type { IpcMain } from 'electron';
import { checkedChatWork, type ChatEvent, type ChatState, type ChatWork, type ChatWorkStep } from '@shifting/remote/contracts';
import type { PullRequestDetailDto } from '../types';

/** What does the work: a task's agent, an agent's review, or the person alone. `lane` is the agent's own, whose logo only its person sees. */
export type WorkSource = { kind: 'task'; taskId: string; workspaceId: string; lane?: string } | { kind: 'review'; reviewId: string; workspaceId: string } | { kind: 'person' };
/** What someone shows of their work where. Without `since` it's what they last asked its agent for. */
export type ShareRequest = { conversation: string; source: WorkSource; about: Pick<ChatWork, 'kind' | 'pull' | 'comments' | 'whom' | 'again'>; since?: number };
/** As the window knows it: `id` is the message that shows it, and it's `over` once nothing more is said of it. */
export type SharedWork = ShareRequest & { id: string; over: boolean };
/** What the window can do with it. */
export type SharedWorkBridge = {
  getSharedWork: () => Promise<SharedWork[]>;
  onSharedWork: (callback: (shares: SharedWork[]) => void) => () => void;
  /** Shows how far this work is in that chat from now on; the message that shows it has the ID that comes back. */
  shareWork: (asked: ShareRequest) => Promise<string>;
  /** Says no more of it. Its message keeps the steps so far. */
  stopSharingWork: (id: string) => Promise<void>;
};
/** How far the backend says a task or a review is. */
export type WorkProgress = { kind: 'task' | 'check' | 'review' } & Pick<ChatWork, 'steps' | 'now' | 'end'>;
type Activity = PullRequestDetailDto['recentActivity'];

/** A share as this Mac keeps it. */
export type KeptShare = SharedWork & {
  /** What the message says now, once the server had it. */
  said?: ChatWork;
  /** What was on GitHub before the work began: its commits, and this person's reviews. */
  before?: { commits: string[]; reviews: number[] };
  /** Its person stopped showing it, which the server hasn't heard yet. */
  stoppedAt?: number;
};

export type KeptWork = { membership?: string; shares: KeptShare[] };

export type SharedWorkHost = {
  /** The chat, as main holds it. */
  chat: { readonly now: ChatState; readonly membershipId: string | null; readonly takesWork: boolean; share: (id: string, conversation: string, work: ChatWork) => Promise<void> };
  /** How far a task or a review is; null when there's none any more. */
  progress: (source: Exclude<WorkSource, { kind: 'person' }>, since: number | undefined) => Promise<WorkProgress | null>;
  /** What this Mac has stored of what happened on a pull request, without asking GitHub. */
  activity: (repository: string, number: number) => Promise<Activity>;
  kept: { read: () => KeptWork; write: (next: KeptWork) => void };
  /** Tells the window. */
  changed: (shares: SharedWork[]) => void;
};

const LOOK_MS = 5_000;
/** Once all of it ended a while ago, and may only still be pushed or tried again. */
const REST_MS = 60_000;
const ENDED_MS = 10 * 60_000;
/** What only counts on, or goes from one thing to the next and back, is told this often, and in a large group more rarely: the server takes so much from one person a day. */
const COUNTS_MS = 30_000;
const COUNTS_IN_A_CROWD_MS = 120_000;
const CROWD = 50;
/** What matters is told at once, so many times in a row, and one more each half minute. */
const MOST_AT_ONCE = 60;
/** Comments on their own may go on: a review of nothing else ends once none came for so long. */
const COMMENTS_MS = 10 * 60_000;
/** How long work that ended is still looked at: whoever tries again soon goes on with it, and what isn't pushed yet may be. */
const AGAIN_MS = 60 * 60_000;
const PUSHED_BY_MS = 7 * 24 * AGAIN_MS;
const MOST_KEPT = 50;
/** GitHub's clock and this Mac's may be so far apart. */
const CLOCKS_MS = 10 * 60_000;

const time = (timestamp: string | null): number => Date.parse(timestamp ?? '') || 0;
const same = (one: string | null, next: string): boolean => one?.toLowerCase() === next.toLowerCase();
const pushed = (activity: Activity): string[] => activity.flatMap(({ eventType, payload }) => eventType === 'committed' && payload.commitSha !== null ? [payload.commitSha] : []);
const reviewed = (activity: Activity, login: string): Activity => activity.filter(({ eventType, actor, remoteId }) => eventType === 'reviewed' && remoteId !== null && same(actor, login));
const VERDICTS: Record<string, ChatWorkStep['verdict']> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', COMMENTED: 'commented' };

/**
 * How far shared work is by now, from what its agent did and what came of it on GitHub since: commits for a task, and for a review the one its
 * person posted, which also ends it.
 */
export function workNow({ about, source, said, before, since }: KeptShare, progress: WorkProgress | null, activity: Activity, login: string, now: number): ChatWork {
  const start = progress?.steps[0]?.at ?? since ?? now;
  const agent = source.kind !== 'person';
  // Its task or review was deleted.
  if (agent && progress === null) return { ...about, agent, steps: said?.steps ?? [{ what: 'start', at: start }], end: said?.end ?? { how: 'stopped', at: now } };
  const steps: ChatWorkStep[] = [...progress?.steps ?? [{ what: 'start', at: start }]];
  // Older than that it came of something else, though this Mac may only hear of it now.
  const recent = activity.filter(({ timestamp }) => time(timestamp) >= start - CLOCKS_MS);
  let { now: doing, end }: Pick<ChatWork, 'now' | 'end'> = progress ?? { now: { what: 'person', since: start } };
  // What was said of a step stays, but for what was done again since.
  const known = (what: ChatWorkStep['what'], step: Partial<ChatWorkStep>, at: number) => {
    const was = said?.steps.find(each => each.what === what);
    return was !== undefined && Object.entries(step).every(([key, value]) => was[key as keyof ChatWorkStep] === value) ? was.at : at;
  };
  if (source.kind === 'task') {
    const commits = pushed(recent).filter(sha => before?.commits.includes(sha) !== true);
    const commit = commits.at(-1)?.slice(0, 7);
    if (commit !== undefined) {
      const step = { count: commits.length, commit };
      steps.push({ what: 'push', at: Math.max(start, known('push', step, end?.at ?? now)), ...step });
    }
  }
  else {
    const mine = reviewed(recent, login).filter(({ remoteId }) => before?.reviews.includes(remoteId ?? 0) !== true);
    const verdict = mine.findLast(({ payload }) => payload.state?.toUpperCase() !== 'COMMENTED') ?? mine.at(-1);
    const over = activity.find(({ eventType, timestamp }) => (eventType === 'merged' || eventType === 'closed') && time(timestamp) > start);
    if (verdict !== undefined) {
      const ids = new Set(mine.map(({ remoteId }) => remoteId));
      const count = activity.flatMap(({ eventType, payload }) => eventType === 'review_thread' ? payload.comments : []).filter(({ actor, reviewId }) => same(actor, login) && ids.has(reviewId)).length;
      const at = Math.max(start, time(mine.at(-1)?.timestamp ?? null));
      const ended = VERDICTS[verdict.payload.state?.toUpperCase() ?? ''] ?? 'commented';
      if (doing?.what === 'person' && agent) steps.push({ what: 'person', at: doing.since });
      steps.push({ what: 'post', at, ...count > 0 ? { count } : {}, verdict: ended });
      if (ended !== 'commented' || over !== undefined || now - at >= COMMENTS_MS) [doing, end] = [undefined, { how: 'done', at }];
    }
    else if (over !== undefined && end === undefined) [doing, end] = [undefined, { how: 'stopped', at: Math.max(start, time(over.timestamp)) }];
  }
  return { ...about, kind: about.kind === 'task' && progress?.kind === 'check' ? 'check' : about.kind, agent, steps, ...end === undefined ? { now: doing ?? { what: 'start', since: start } } : { end } };
}

/** Whether something changed that people wait for, rather than a count, or what an agent goes back and forth between. */
function matters(said: ChatWork, next: ChatWork): boolean {
  const facts = ({ steps, now, end, kind }: ChatWork) => JSON.stringify([kind, end, now?.what === 'wait', steps.map(({ what, passed, commit, verdict, at }) => [what, passed, commit, verdict, what === 'test' ? at : 0])]);
  return facts(said) !== facts(next);
}

/** Nothing more comes of it that its message has to say. */
function isOver({ end, steps }: ChatWork, now: number): boolean {
  if (end === undefined) return false;
  if (end.how === 'unshared' || steps.some(({ what }) => what === 'push' || what === 'post')) return true;
  return now - end.at >= (end.how === 'done' ? PUSHED_BY_MS : AGAIN_MS);
}

/**
 * Shows how far this Mac's work is in the chats its person chose, each in a message of its own, until it's over or they stop. It looks every few
 * seconds while there is any, goes on after a restart, and says it all again once the server is back: only then it knows this Mac is.
 */
export class SharedWorkFeed {
  private shares: KeptShare[] = [];
  private membership: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private looking: Promise<void> = Promise.resolve();
  /** What the server hears again, as it is by then. */
  private again = new Set<string>();
  private saidAt = 0;
  private spare = MOST_AT_ONCE;
  private sparedAt = Date.now();
  private closed = false;

  constructor(private readonly host: SharedWorkHost) {
    this.restore();
    this.follow();
  }

  /** Wait for the helper to identify the device before revealing or resuming saved work. */
  private restore(): boolean {
    const { membershipId } = this.host.chat;
    if (membershipId === this.membership) return false;
    this.membership = membershipId;
    const kept = this.host.kept.read();
    this.shares = membershipId !== null && kept.membership === membershipId ? kept.shares : [];
    this.again.clear();
    return kept.shares.length > 0;
  }

  close(): void {
    this.closed = true;
    if (this.timer !== null) clearTimeout(this.timer);
  }

  list(): SharedWork[] {
    return this.shares.map(({ id, conversation, source, about, since, over }) => ({ id, conversation, source, about, since, over }));
  }

  /** Shows it from now on; the same work in the same chat goes on in its message. */
  async share(asked: ShareRequest): Promise<string> {
    const membership = this.membership;
    if (membership === null || membership !== this.host.chat.membershipId) throw new Error('This chat isn’t here any more.');
    const known = this.shares.find(each => !each.over && each.stoppedAt === undefined && each.conversation === asked.conversation && JSON.stringify([each.source, each.about]) === JSON.stringify([asked.source, asked.about]));
    if (known !== undefined) return known.id;
    const [repository, number] = asked.about.pull.split('#');
    const login = this.login(asked.conversation);
    if (login === null) throw new Error('This chat isn’t here any more.');
    const activity = await this.host.activity(repository, Number(number)).catch((): Activity => []);
    // What a task did before it was shown counts from where its person last asked for something.
    const since = asked.since ?? (asked.source.kind === 'person' ? Date.now() : (await this.host.progress(asked.source, undefined))?.steps[0].at);
    if (since === undefined) throw new Error('There’s nothing to show of it yet.');
    if (membership !== this.host.chat.membershipId || this.login(asked.conversation) !== login) throw new Error('This chat isn’t here any more.');
    const earlier = asked.since === undefined ? activity.filter(({ timestamp }) => time(timestamp) < since) : activity;
    const id = crypto.randomUUID();
    this.shares.unshift({ ...asked, since, id, over: false, before: { commits: pushed(earlier), reviews: reviewed(earlier, login).map(({ remoteId }) => remoteId ?? 0) } });
    for (const old of this.shares.filter(each => each.over).slice(MOST_KEPT)) this.shares.splice(this.shares.indexOf(old), 1);
    this.keep();
    this.follow(0);
    return id;
  }

  /** Its message keeps the steps so far. */
  stop(id: unknown): void {
    const share = this.shares.find(each => each.id === id);
    if (share === undefined || share.over) return;
    share.stoppedAt ??= Date.now();
    this.keep();
    this.follow(0);
  }

  /** What happened to the chat, which may leave nowhere to show something. */
  heard(events: readonly ChatEvent[]): void {
    const { conversations } = this.host.chat.now;
    let changed = this.restore();
    for (const event of events) {
      if (event.kind === 'caughtUp') {
        changed = this.forget(({ conversation }) => conversations[conversation] === undefined) || changed;
        this.again = new Set(this.shares.filter(each => !each.over).map(each => each.id));
        this.follow(0);
      }
      if (event.kind === 'messages') changed = this.forget(({ id }) => event.messages.some(message => message.id === id && message.deleted)) || changed;
    }
    if (changed) this.keep();
  }

  private forget(gone: (share: KeptShare) => boolean): boolean {
    const left = this.shares.filter(share => !gone(share));
    if (left.length === this.shares.length) return false;
    this.shares.splice(0, this.shares.length, ...left);
    return true;
  }

  private login(conversation: string): string | null {
    return this.host.chat.now.conversations[conversation]?.members[0]?.github.login ?? null;
  }

  private keep(): void {
    try { this.host.kept.write({ membership: this.membership ?? undefined, shares: this.shares }); }
    catch (error) { console.warn('Unable to keep what’s shown of your work', error); }
    this.host.changed(this.list());
  }

  private follow(soon?: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = this.closed || this.shares.every(each => each.over) ? null : setTimeout(() => {
      this.looking = this.looking.then(() => this.lookAll());
      void this.looking.then(() => { if (this.timer === timer) this.follow(); });
    }, soon ?? (this.shares.some(({ over, said }) => !over && Date.now() - (said?.end?.at ?? Infinity) < ENDED_MS) ? LOOK_MS : REST_MS));
    const { timer } = this;
  }

  private async lookAll(): Promise<void> {
    if (!this.host.chat.takesWork) return;
    for (const share of [...this.shares]) {
      if (share.over || !this.shares.includes(share)) continue;
      try { await this.lookAt(share); }
      // The backend or the server isn't there; nothing is lost, as the next look says how far it is by then.
      catch (error) { console.warn('Unable to show how far work is', error); }
    }
  }

  private async lookAt(share: KeptShare): Promise<void> {
    const now = Date.now();
    const login = this.login(share.conversation);
    if (login === null) return;
    if (share.stoppedAt !== undefined) {
      if (share.said !== undefined) await this.say(share, { ...share.said, now: undefined, end: { how: 'unshared', at: share.stoppedAt } });
      share.over = true;
      this.keep();
      return;
    }
    const [repository, number] = share.about.pull.split('#');
    const progress = share.source.kind === 'person' ? null : await this.host.progress(share.source, share.since);
    const activity = await this.host.activity(repository, Number(number));
    if (!this.shares.includes(share) || share.stoppedAt !== undefined || this.membership !== this.host.chat.membershipId) return;
    const next = workNow(share, progress, activity, login, now);
    const { said } = share;
    const urgent = said === undefined || matters(said, next);
    if (this.again.has(share.id) || JSON.stringify(said) !== JSON.stringify(next) && this.may(share.conversation, urgent, now)) {
      await this.say(share, next);
      this.again.delete(share.id);
    }
    if (share.said !== undefined && isOver(share.said, now)) {
      share.over = true;
      this.keep();
    }
  }

  /** Whether one more change may go now; what doesn't matter leaves enough for what does. */
  private may(conversation: string, urgent: boolean, now: number): boolean {
    const more = Math.floor((now - this.sparedAt) / COUNTS_MS);
    this.spare = Math.min(MOST_AT_ONCE, this.spare + more);
    this.sparedAt += more * COUNTS_MS;
    const { conversations, groups } = this.host.chat.now;
    const people = groups[conversations[conversation]?.topic?.group ?? '']?.people.length ?? 2;
    if (this.spare < (urgent ? 1 : MOST_AT_ONCE / 2) || !urgent && now - this.saidAt < (people > CROWD ? COUNTS_IN_A_CROWD_MS : COUNTS_MS)) return false;
    this.spare--;
    this.saidAt = now;
    return true;
  }

  private async say(share: KeptShare, work: ChatWork): Promise<void> {
    await this.host.chat.share(share.id, share.conversation, work);
    share.said = work;
    this.keep();
  }
}

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const word = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[\w:.-]{1,200}$/.test(value)) throw new Error('Invalid work to share.');
  return value;
};

/** What the window asks to show, with nothing else in it. */
export function checkedShare(value: unknown): ShareRequest {
  const { conversation, source, about, since } = (value ?? {}) as { conversation?: unknown; source?: { kind?: unknown; taskId?: unknown; workspaceId?: unknown; lane?: unknown; reviewId?: unknown }; about?: object; since?: unknown };
  const work = checkedChatWork({ ...about, agent: true, steps: [{ what: 'start', at: 1 }], now: { what: 'start', since: 1 } });
  if (typeof conversation !== 'string' || !ID.test(conversation) || work === null || since !== undefined && (!Number.isSafeInteger(since) || (since as number) <= 0)) throw new Error('Invalid work to share.');
  const { kind, pull, comments, whom, again } = work;
  return { conversation, about: { kind, pull, comments, whom, again }, ...since === undefined ? {} : { since: since as number },
    source: source?.kind === 'task' ? { kind: 'task', taskId: word(source.taskId), workspaceId: word(source.workspaceId), ...source.lane === undefined ? {} : { lane: word(source.lane) } } : source?.kind === 'review' ? { kind: 'review', reviewId: word(source.reviewId), workspaceId: word(source.workspaceId) } : { kind: 'person' } };
}

export function registerSharedWork(ipc: Pick<IpcMain, 'handle'>, work: SharedWorkFeed): void {
  ipc.handle('chat-work:get', () => work.list());
  ipc.handle('chat-work:share', (_event, asked: unknown) => work.share(checkedShare(asked)));
  ipc.handle('chat-work:stop', (_event, id: unknown) => work.stop(id));
}
