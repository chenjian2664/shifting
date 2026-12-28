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
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkedChatWork, NO_CHAT, type ChatConversation, type ChatEvent, type ChatState, type ChatWork } from '@shifting/remote/contracts';
import type { PullRequestDetailDto } from '../types';
import { SharedWorkFeed, workNow, type KeptShare, type KeptWork, type ShareRequest, type SharedWork, type WorkProgress } from './sharedWork';

const TALK = '3f2504e0-4f89-41d3-9a0c-0305e82c3310';
const [JANE, SAM] = [{ id: 1002, login: 'jane-example' }, { id: 1003, login: 'sam-example' }];
const T0 = Date.UTC(2026, 11, 28, 8, 50);
const at = (minutes: number) => T0 + minutes * 60_000;
const FIX: ShareRequest = { conversation: TALK, source: { kind: 'task', taskId: 'task', workspaceId: 'ws' }, about: { kind: 'fix', pull: 'owner/repo#41', comments: [2100000001], whom: [JANE.id], again: false }, since: T0 };
const REVIEW: ShareRequest = { conversation: TALK, source: { kind: 'review', reviewId: 'review', workspaceId: 'workspace' }, about: { kind: 'review', pull: 'owner/repo#41', comments: [], whom: [JANE.id], again: true }, since: T0 };

type Activity = PullRequestDetailDto['recentActivity'];
const event = (eventType: string, actor: string, minutes: number, more: { remoteId?: number } & Record<string, unknown> = {}) => {
  const { remoteId = null, ...payload } = more;
  return { eventType, actor, timestamp: new Date(at(minutes)).toISOString(), remoteId, body: null, payload: { commitSha: null, state: null, comments: [], ...payload } } as unknown as Activity[number];
};
const commit = (sha: string, minutes: number) => event('committed', SAM.login, minutes, { commitSha: sha.repeat(40) });
const review = (id: number, state: string, minutes: number, by = SAM.login) => event('reviewed', by, minutes, { remoteId: id, state });
const thread = (reviewId: number, by = SAM.login) => event('review_thread', by, 0, { comments: [{ actor: by, reviewId }] });

/** A Mac with one chat, whose agent and pull request do what the test says. */
function connect(kept: KeptWork = { shares: [] }, people = 2, membershipId: string | null = 'first') {
  const said: { id: string; work: ChatWork }[] = [];
  let disk = structuredClone(kept);
  const seen: SharedWork[][] = [];
  const conversation = { id: TALK, members: [{ github: SAM }, { github: JANE }], messages: [], ...people > 2 ? { topic: { group: 'group', name: 'General', last: 0 } } : {} } as unknown as ChatConversation;
  const chat = { membershipId, now: { ...NO_CHAT, link: 'connected', people: {}, conversations: { [TALK]: conversation }, groups: { group: { people: Array.from({ length: people }, () => ({ github: JANE, admin: false })) } } } as unknown as ChatState, takesWork: true,
    share: vi.fn(async (id: string, _conversation: string, work: ChatWork) => {
      if (!chat.takesWork) throw new Error('Not connected');
      const sent = JSON.parse(JSON.stringify(work)) as ChatWork;
      expect(checkedChatWork(sent)).toEqual(sent);
      expect(JSON.stringify({ kind: 'share', id, conversation: TALK, work: sent }).length).toBeLessThan(1_100);
      said.push({ id, work: sent });
    }) };
  const world = { progress: null as WorkProgress | null, activity: [commit('a', -60)] as Activity, broken: false };
  const progress = vi.fn(async () => { if (world.broken) throw new Error('No backend'); return structuredClone(world.progress); });
  const feed = new SharedWorkFeed({ chat, progress, activity: async () => world.activity, kept: { read: () => structuredClone(disk), write: next => { disk = structuredClone(next); } }, changed: shares => { seen.push(shares); } });
  const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);
  return { feed, chat, world, said, seen, pass, progress, disk: () => disk, last: () => said.at(-1)?.work };
}
const doing = (what: NonNullable<ChatWork['now']>['what'], since: number, ...steps: ChatWork['steps']): WorkProgress => ({ kind: 'task', steps: [{ what: 'start', at: T0 }, ...steps], now: { what, since: at(since) } });

beforeEach(() => { vi.useFakeTimers({ now: T0 }); });
afterEach(() => { vi.useRealTimers(); });

it('shows a fix from its start to what it pushed, at once where it matters and else twice a minute', async () => {
  const { feed, world, said, pass, last, progress, seen } = connect();
  world.progress = doing('start', 0);
  const id = await feed.share(FIX);
  expect(await feed.share(structuredClone(FIX))).toBe(id);
  await pass(0);
  expect(said).toEqual([{ id, work: { ...FIX.about, agent: true, steps: [{ what: 'start', at: T0 }], now: { what: 'start', since: T0 } } }]);

  // A new kind of step matters; how many files it read by now can wait.
  world.progress = doing('read', 1, { what: 'read', at: at(1), count: 1 });
  await pass(5);
  expect(said).toHaveLength(2);
  for (let count = 2; count < 8; count++) {
    world.progress = doing('read', 1, { what: 'read', at: at(1), count });
    await pass(5);
  }
  expect(said).toHaveLength(3);
  expect(last()?.steps[1]).toEqual({ what: 'read', at: at(1), count: 7 });

  // Waiting for its person is said at once, and so is that it goes on.
  world.progress = { ...world.progress, now: { what: 'wait', since: at(2) } };
  await pass(5);
  expect(last()?.now?.what).toBe('wait');
  world.progress = doing('test', 3, { what: 'read', at: at(1), count: 7 }, { what: 'wait', at: at(2), count: 1, took: 60_000 });
  await pass(5);
  expect(last()?.now?.what).toBe('test');

  // Done and not pushed yet, it's still looked at; once it is, that's the end.
  world.progress = { ...world.progress, now: undefined, end: { how: 'done', at: at(4) } };
  await pass(5);
  expect(last()?.end).toEqual({ how: 'done', at: at(4) });
  expect(feed.list()[0].over).toBe(false);
  // Most push right away; after a while a look a minute is enough.
  progress.mockClear();
  await pass(60);
  expect(progress).toHaveBeenCalledTimes(12);
  await pass(900);
  progress.mockClear();
  await pass(60);
  expect(progress).toHaveBeenCalledTimes(1);
  world.activity = [commit('a', -60), commit('b', 3), commit('c', 4)];
  await pass(60);
  expect(last()?.steps.at(-1)).toEqual({ what: 'push', at: at(4), count: 2, commit: 'ccccccc' });
  expect(seen.at(-1)).toEqual([{ ...FIX, id, over: true }]);
  progress.mockClear();
  await pass(600);
  expect(progress).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('says less in a crowd, and never more than the server takes in a day', async () => {
  const { feed, world, said, pass } = connect(undefined, 60);
  world.progress = doing('read', 0, { what: 'read', at: T0, count: 1 });
  await feed.share(FIX);
  await pass(0);
  for (let count = 2; count < 122; count++) {
    world.progress = doing('read', 0, { what: 'read', at: T0, count });
    await pass(5);
  }
  expect(said.length).toBeLessThanOrEqual(7);
  // An agent that runs its tests every few seconds for a day.
  said.length = 0;
  for (let round = 0; round < 24 * 60 * 2; round++) {
    world.progress = doing('test', round, { what: 'test', at: at(round), count: round + 1, passed: round % 2 === 0 });
    await pass(30);
  }
  expect(said.length).toBeLessThan(3_000);
}, 30_000);

it('goes on after a restart, says it all again once the server is back, and rests while it can’t be reached', async () => {
  const first = connect();
  first.world.progress = doing('change', 5, { what: 'change', at: at(5) });
  const id = await first.feed.share(FIX);
  await first.pass(0);
  first.feed.close();

  const { feed, chat, world, said, pass, progress } = connect(first.disk());
  chat.takesWork = false;
  world.progress = doing('change', 5, { what: 'change', at: at(5) });
  await pass(60);
  expect(progress).not.toHaveBeenCalled();
  chat.takesWork = true;
  // The same as before, but the server had marked this Mac as away.
  feed.heard([{ kind: 'caughtUp' }]);
  await pass(0);
  expect(said).toEqual([{ id, work: first.said[0].work }]);
  await pass(30);
  expect(said).toHaveLength(1);
  // No backend for a moment costs nothing.
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  world.broken = true;
  world.progress = doing('test', 9, { what: 'change', at: at(5) }, { what: 'test', at: at(9), count: 1 });
  await pass(5);
  expect(said).toHaveLength(1);
  world.broken = false;
  await pass(5);
  expect(said).toHaveLength(2);
  expect(warned).toHaveBeenCalled();
  warned.mockRestore();
});

it('waits for the original membership before reopening a share after restart', async () => {
  const first = connect();
  const id = await first.feed.share(FIX);
  first.feed.close();
  for (const membership of ['first', 'another']) {
    const { feed, chat, pass, progress, said } = connect(first.disk(), 2, null);
    expect(feed.list()).toEqual([]);
    await pass(10);
    expect(progress).not.toHaveBeenCalled();
    chat.membershipId = membership;
    feed.heard([{ kind: 'caughtUp' }]);
    await pass(0);
    expect(said.map(item => item.id)).toEqual(membership === 'first' ? [id] : []);
    feed.close();
  }
  expect(connect({ shares: first.disk().shares }).feed.list()).toEqual([]);
});

it('discards requests and progress still pending when the same chat appears under another membership', async () => {
  const { feed, chat, pass, progress, said } = connect();
  await feed.share(FIX);
  const pending = Promise.withResolvers<WorkProgress>();
  progress.mockReturnValueOnce(pending.promise);
  await pass(0);
  expect(progress).toHaveBeenCalledOnce();
  const asked = feed.share(REVIEW);
  chat.membershipId = 'another';
  feed.heard([{ kind: 'caughtUp' }]);
  pending.resolve(doing('read', 1));
  await expect(asked).rejects.toThrow('This chat isn’t here any more.');
  await pass(10);
  expect(feed.list()).toEqual([]);
  expect(said).toEqual([]);
});

it('stops when its person says so, and where its message or its chat is gone', async () => {
  const { feed, chat, world, pass, last, disk } = connect();
  world.progress = doing('test', 1);
  const id = await feed.share(FIX);
  await pass(0);
  chat.takesWork = false;
  feed.stop(id);
  await pass(20);
  expect(last()?.end).toBeUndefined();
  // Said once the server hears it, with the time it was meant.
  chat.takesWork = true;
  await pass(20);
  expect(last()).toMatchObject({ steps: [{ what: 'start' }], end: { how: 'unshared', at: T0 } });
  expect(last()?.now).toBeUndefined();
  expect(feed.list()[0].over).toBe(true);

  // The same work can be shown again, in a message of its own.
  const again = await feed.share(FIX);
  expect(again).not.toBe(id);
  await pass(0);
  feed.heard([{ kind: 'messages', conversation: TALK, gap: false, messages: [{ id: again, deleted: true }] } as unknown as ChatEvent]);
  expect(disk().shares.map(share => share.id)).toEqual([id]);
  await feed.share(FIX);
  chat.now = { ...chat.now, conversations: {} };
  feed.heard([{ kind: 'caughtUp' }]);
  expect(disk().shares).toEqual([]);
  await expect(feed.share(FIX)).rejects.toThrow('This chat isn’t here any more.');
});

it('ends a review with the one its person posts, whatever the agent did', async () => {
  const { feed, world, pass, last } = connect();
  world.activity = [review(1, 'CHANGES_REQUESTED', -30), thread(1)];
  world.progress = { kind: 'review', steps: [{ what: 'start', at: T0 }, { what: 'read', at: T0, count: 5 }], now: { what: 'check', since: at(3) } };
  await feed.share(REVIEW);
  await pass(0);
  expect(last()).toMatchObject({ kind: 'review', again: true, now: { what: 'check' } });
  world.progress = { ...world.progress, steps: [...world.progress.steps, { what: 'check', at: at(3) }], now: { what: 'person', since: at(5) } };
  await pass(5);
  // A comment by itself may not be all of it, and what someone else posts isn't theirs.
  vi.setSystemTime(at(8));
  world.activity = [...world.activity, review(2, 'COMMENTED', 7), thread(2), review(3, 'APPROVED', 7, 'lee-example')];
  await pass(5);
  expect(last()).toMatchObject({ steps: [{ what: 'start' }, { what: 'read' }, { what: 'check' }, { what: 'person', at: at(5) }, { what: 'post', count: 1, verdict: 'commented' }], now: { what: 'person' } });
  world.activity = [...world.activity, review(4, 'CHANGES_REQUESTED', 9), thread(4)];
  await pass(5);
  expect(last()?.steps.at(-1)).toEqual({ what: 'post', at: at(9), count: 2, verdict: 'changes' });
  expect(last()?.end).toEqual({ how: 'done', at: at(9) });
});

it('never takes what was there before for new, though this Mac had none of it stored', async () => {
  const { feed, world, pass, last } = connect();
  world.activity = [];
  world.progress = { kind: 'task', steps: [{ what: 'start', at: T0 }], end: { how: 'done', at: at(1) } };
  await feed.share(FIX);
  await pass(0);
  world.activity = [commit('a', -60)];
  await pass(5);
  expect(last()?.steps).toHaveLength(1);
  world.activity = [commit('a', -60), commit('b', 1)];
  await pass(5);
  expect(last()?.steps.at(-1)).toMatchObject({ what: 'push', count: 1, commit: 'bbbbbbb' });
});

it('knows how each kind of work ends', () => {
  const share = { ...REVIEW, id: 'card', over: false, before: { commits: [], reviews: [] } };
  const read: WorkProgress = { kind: 'review', steps: [{ what: 'start', at: T0 }], now: { what: 'person', since: at(5) } };
  const work = (more: Partial<KeptShare>, progress: WorkProgress | null, activity: Activity, now = 10) => workNow({ ...share, ...more }, progress, activity, SAM.login, at(now));
  // Comments alone end it once no more came for a while, or with the pull request.
  expect(work({}, read, [review(2, 'COMMENTED', 7)], 17).end).toEqual({ how: 'done', at: at(7) });
  expect(work({}, read, [review(2, 'COMMENTED', 7), event('merged', JANE.login, 8)]).end).toEqual({ how: 'done', at: at(7) });
  expect(work({}, read, [event('closed', JANE.login, 8)])).toMatchObject({ end: { how: 'stopped', at: at(8) } });
  expect(work({}, { ...read, now: undefined, end: { how: 'failed', at: at(5) } }, [review(2, 'APPROVED', 7)])).toMatchObject({ steps: [{ what: 'start' }, { what: 'post', verdict: 'approved' }], end: { how: 'done' } });
  // By hand there's nothing but its start and what they post.
  const alone = { source: { kind: 'person' } as const };
  expect(work(alone, null, [])).toEqual({ ...REVIEW.about, agent: false, steps: [{ what: 'start', at: T0 }], now: { what: 'person', since: T0 } });
  expect(work(alone, null, [review(2, 'APPROVED', 7)])).toMatchObject({ steps: [{ what: 'start' }, { what: 'post' }], end: { how: 'done', at: at(7) } });
  // A task that was deleted stopped, with what was known of it; a CI fix says so itself.
  const said = work(FIX, doing('test', 2, { what: 'read', at: at(1), count: 3 }), []);
  expect(work({ ...FIX, said }, null, [])).toMatchObject({ steps: said.steps, end: { how: 'stopped', at: at(10) } });
  expect(work({ ...FIX, about: { ...FIX.about, kind: 'task', comments: [] } }, { ...doing('read', 1), kind: 'check' }, []).kind).toBe('check');
});

it('starts from what its person last asked for where nothing else is said', async () => {
  const { feed, world, pass, last } = connect();
  world.progress = doing('test', 2, { what: 'read', at: at(1), count: 3 });
  vi.setSystemTime(at(20));
  // Pushed since that began, though before anyone was shown.
  world.activity = [commit('a', -60), commit('b', 10)];
  await feed.share({ ...FIX, since: undefined });
  await pass(0);
  expect(last()?.steps.at(-1)).toMatchObject({ what: 'push', count: 1, commit: 'bbbbbbb' });
  world.progress = null;
  await expect(feed.share({ ...FIX, since: undefined, source: { kind: 'task', taskId: 'gone', workspaceId: 'ws' } })).rejects.toThrow('There’s nothing to show of it yet.');
});
