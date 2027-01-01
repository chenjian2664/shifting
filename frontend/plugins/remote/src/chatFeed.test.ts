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
import { applyChat, NEWEST, type ChatState, type ChatUpdate } from './chat';
import { ChatFeed, type ChatFeedHost, type ChatUnsent } from './chatFeed';
import { Memo } from './memo';

const TALK = '3f2504e0-4f89-41d3-9a0c-0305e82c3310';
const WORDS = '3f2504e0-4f89-41d3-9a0c-0305e82c3399';
const PICTURE = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3360', name: 'chart.png', size: 12, picture: { width: 4, height: 3 } };
const LOG = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3361', name: 'ci-retry.log', size: 5 };
const JANE = { id: 1002, login: 'jane-example' };
const SAM = { id: 1003, login: 'sam-example' };
const people = { kind: 'state', privacy: { messages: 'shared', requests: 'anyone', findable: true, receipts: true }, notifications: { direct: true, mentions: true, groups: false, showText: true },
  friends: [], incoming: [], outgoing: [], blocked: [], room: { used: 0, most: 300 } };
const talk = (more: object = {}) => ({ kind: 'conversation', id: TALK, status: 'open', members: [{ github: JANE, read: 0 }, { github: SAM, read: 0 }], unread: 1, mentions: 0, muted: false, pinned: false, ...more });
const messages = (number: number, from = SAM, more: object = {}) => ({ kind: 'messages', conversation: TALK, gap: false,
  messages: [{ id: `3f2504e0-4f89-41d3-9a0c-${String(number).padStart(12, '0')}`, number, change: number, from, text: `Message ${number} 👋`, reaches: [], sentAt: 1, deleted: false, reactions: [], ...more }] });

const acceptChunk: ChatFeedHost['fetchFile'] = async (_server, path, init) =>
  Response.json(Number(/at=(\d+)/.exec(path)?.[1] ?? 0) + (init.body as Uint8Array).length);

/** A helper that hands chat over as the real one does: what waits as bytes, a few at a time, so frames and characters are cut anywhere. */
function connect(most = 37, disk: { kept: Partial<ChatUnsent> } = { kept: {} }, github = JANE, membership: { key?: string; joinedAt?: number } = {}) {
  let waiting = Buffer.alloc(0);
  let state = 'connecting';
  let run: string | undefined;
  let memo: { keys: string[]; devices: object[] } | undefined;
  const sent: { kind: string; [field: string]: unknown }[] = [];
  const helper = vi.fn<ChatFeedHost['helper']>(async (operation, payload) => {
    if (operation === 'serverStatus') return { server: { host: 'chat.example.com', key: membership.key,
      account: { github, devices: [{ deviceID: WORDS.toUpperCase(), thisDevice: true, joinedAt: membership.joinedAt ?? 1 }] } } };
    if (operation === 'chatSend') {
      if (state !== 'connected') throw new Error('Chat isn’t connected now.');
      const { frame } = JSON.parse((payload as { frame: string }).frame) as { frame: { kind: string } };
      if (frame.kind === 'pass') void says({ kind: 'passed', token: 'Zk9TnC-1xUe_LwB7Aq3Vf0q3Vf0Zk9TnC-1xUe_LwB7' });
      else sent.push(frame);
      return {};
    }
    const frames = waiting.subarray(0, most);
    waiting = waiting.subarray(most);
    return { chat: { state, run, frames: frames.toString('base64'), memo }, moreChanges: waiting.length > 0 };
  });
  const updates: ChatUpdate[] = [];
  const notify = vi.fn<ChatFeedHost['notify']>();
  const fetchFile = vi.fn(acceptChunk);
  const feed = new ChatFeed({ helper, fetchFile, changed: update => { updates.push(update); }, repositories: async () => ['Example/Harbor', 'example/harbor', 'not a name'], notify,
    unsent: { read: () => disk.kept, write: next => { disk.kept = structuredClone(next); } } });
  const says = async (...frames: object[]) => {
    waiting = Buffer.concat([waiting, Buffer.from(frames.map(frame => `${JSON.stringify({ type: 'chat', frame })}\n`).join(''))]);
    await feed.hint();
  };
  const connected = async (id: string) => { state = 'connected'; run = id; waiting = Buffer.alloc(0); await feed.hint(); await vi.advanceTimersByTimeAsync(0); };
  return { feed, helper, fetchFile, sent, updates, notify, says, connected, drop: () => { state = 'connecting'; }, turnOff: () => { state = 'off'; return feed.hint(); }, setMemo: (next: typeof memo) => { memo = next; } };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] }); });
afterEach(() => { vi.useRealTimers(); });

it('says what this Mac works in and holds on each connection, and sends again what never came back', async () => {
  const { feed, sent, updates, says, connected, drop } = connect();
  // A frame of a later version is left out.
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await connected('one');
  expect(sent).toEqual([{ kind: 'catchUp', seen: [] }, { kind: 'repositories', repositories: ['example/harbor'] }]);
  await says(people, talk(), messages(1), { kind: 'later' }, { kind: 'caughtUp' });
  expect(feed.snapshot().state.conversations[TALK].messages[0].text).toBe('Message 1 👋');
  expect(warned).toHaveBeenCalledOnce();
  // Out of reach: the message waits, and goes once caught up again, under the same ID.
  drop();
  await feed.act({ kind: 'send', id: WORDS, conversation: TALK, text: 'Hi' });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(feed.snapshot().state.outbox).toEqual([{ id: WORDS, conversation: TALK, text: 'Hi', sentAt: expect.any(Number) as number, unsent: false }]);
  expect(feed.sendingStill).toBe(true);
  await expect(feed.act({ kind: 'mute', conversation: TALK, muted: true })).rejects.toThrow('Chat isn’t connected now.');
  sent.length = 0;
  await connected('two');
  expect(sent[0]).toEqual({ kind: 'catchUp', seen: [{ conversation: TALK, change: 1 }] });
  await says(talk(), { kind: 'caughtUp' });
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.at(-1)).toEqual({ kind: 'send', id: WORDS, conversation: TALK, text: 'Hi' });
  await says(messages(2, JANE, { id: WORDS }));
  expect(feed.snapshot().state.outbox).toEqual([]);
  expect(feed.sendingStill).toBe(false);
  expect(vi.getTimerCount()).toBe(1);
  // The window, which hears each event once, ends where main is.
  expect(updates.map(update => update.number)).toEqual(updates.map((_, index) => index + 1));
  const window = updates.flatMap(update => update.events).reduce<ChatState>(applyChat, { ...feed.snapshot().state, link: 'unknown', people: null, conversations: {}, outbox: [] });
  expect(window).toEqual(feed.snapshot().state);
  feed.close();
});

it('loads the first thread page through the wire validators, including a retry and an echoed reply', async () => {
  const { feed, helper, sent, says, connected } = connect();
  await connected('one');
  await says(people, talk(), messages(1, SAM, { id: WORDS }), { kind: 'caughtUp' });
  const older = { kind: 'older', conversation: TALK, thread: WORDS, before: NEWEST };
  const thread = () => feed.now.conversations[TALK].threads[WORDS];
  await expect(feed.act({ ...older, before: NEWEST + 1 })).rejects.toThrow();
  helper.mockRejectedValueOnce(new Error('Busy'));
  await expect(feed.act(older)).rejects.toThrow('Busy');
  expect(thread()).toMatchObject({ loading: false, failedBefore: NEWEST });
  await feed.act(older);
  expect(sent.at(-1)).toEqual(older);
  expect(thread().loading).toBe(true);
  await says({ ...messages(2, SAM, { thread: WORDS }), thread: WORDS, before: NEWEST });
  expect(thread()).toMatchObject({ loading: false, whole: true, messages: [{ number: 2 }] });
  const reply = messages(3, JANE, { thread: WORDS });
  const { id, text } = reply.messages[0];
  await feed.act({ kind: 'send', conversation: TALK, thread: WORDS, id, text });
  await says(reply);
  expect(feed.now.outbox).toEqual([]);
  expect(thread().messages.map(message => message.number)).toEqual([2, 3]);
  feed.close();
});

it('offers retry after a busy helper without waiting for a reconnect', async () => {
  const { feed, helper, sent, says, connected } = connect();
  await connected('one');
  await says(people, talk(), { kind: 'caughtUp' });
  const action = { kind: 'send', id: WORDS, conversation: TALK, text: 'Hi' };
  helper.mockRejectedValueOnce(new Error('Busy'));
  await feed.act(action);
  await vi.advanceTimersByTimeAsync(0);
  expect(feed.now.outbox).toMatchObject([{ unsent: true }]);
  await feed.act(action);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.filter(each => each.kind === 'send')).toEqual([action]);
  await says(messages(1, JANE, { id: WORDS }));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(feed.now.outbox).toEqual([]);
  feed.close();
});

it('restores a hidden topic from its history page without announcing old messages', async () => {
  const { feed, notify, says, connected } = connect();
  await connected('one');
  const topic = { group: WORDS, name: 'General', last: 6 };
  const standing = talk({ members: [{ github: JANE, read: 0 }], topic });
  await says({ ...people, notifications: { ...people.notifications, groups: true } }, { kind: 'caughtUp' }, { ...standing, status: 'hidden' });
  const restored = [1, 2, 3, 4, 5].map(number => messages(number).messages[0]);
  await says(standing, { ...messages(1), before: 6, messages: restored });
  expect(feed.now.conversations[TALK].change).toBe(0);
  const reply = messages(6, SAM, { thread: restored[0].id });
  await says({ ...reply, messages: [{ ...restored[0], change: 7 }, ...reply.messages] });
  expect(notify).not.toHaveBeenCalled();
  expect(feed.now.conversations[TALK].messages.map(message => message.number)).toEqual([1, 2, 3, 4, 5]);
  expect(feed.now.conversations[TALK].change).toBe(7);
  await says(messages(7, SAM, { change: 8, thread: restored[0].id, reaches: [JANE.id] }));
  expect(notify.mock.calls.map(([message]) => message.number)).toEqual([7]);
  feed.close();
});

it('sends what waited before what is written while the connection is new, each once', async () => {
  const { feed, sent, says, connected, drop } = connect();
  const [A, B, C, D] = [1, 2, 3, 4].map(number => `3f2504e0-4f89-41d3-9a0c-0305e82c338${number}`);
  const write = (id: string, text: string) => feed.act({ kind: 'send', id, conversation: TALK, text });
  const went = () => sent.filter(({ kind }) => kind === 'send').map(({ text }) => text);
  await connected('one');
  await says(people, talk(), { kind: 'caughtUp' });
  // It went, but nothing says that it arrived when the line drops.
  await write(A, 'A');
  drop();
  await feed.hint();
  await write(B, 'B');
  expect(went()).toEqual(['A']);
  sent.length = 0;
  await connected('two');
  await write(C, 'C');
  await vi.advanceTimersByTimeAsync(0);
  expect(went()).toEqual(['A', 'B', 'C']);
  await says(talk(), { kind: 'caughtUp' });
  await write(D, 'D');
  await vi.advanceTimersByTimeAsync(0);
  expect(went()).toEqual(['A', 'B', 'C', 'D']);
  // The server never said it has them: they can be sent again, which nothing else is then.
  await vi.advanceTimersByTimeAsync(20_000);
  expect(feed.snapshot().state.outbox.map(({ unsent }) => unsent)).toEqual([true, true, true, true]);
  sent.length = 0;
  await write(B, 'B');
  await vi.advanceTimersByTimeAsync(0);
  expect(went()).toEqual(['B']);
  feed.close();
});

it('goes on with what hadn’t gone when Shifting last ran, for the same person alone', async () => {
  const [ONE, TWO, THREE] = [1, 2, 3].map(number => `3f2504e0-4f89-41d3-9a0c-0305e82c337${number}`);
  const disk: { kept: Partial<ChatUnsent> } = { kept: {} };
  const first = connect(37, disk);
  await first.connected('one');
  await first.says(people, talk(), messages(1), { kind: 'caughtUp' });
  first.drop();
  await first.feed.act({ kind: 'send', id: ONE, conversation: TALK, text: 'One' });
  await first.feed.act({ kind: 'send', id: TWO, conversation: TALK, text: 'Two' });
  expect(first.feed.sendingFiles).toBe(false);
  first.feed.files.give(LOG.id, new Uint8Array(LOG.size));
  await first.feed.act({ kind: 'send', id: THREE, conversation: TALK, text: 'The log', files: [LOG] });
  expect(first.feed.sendingFiles).toBe(true);
  // It ends without a word, as in a crash, and starts again; its helper takes a while.
  const kept = structuredClone(disk.kept);
  const second = connect(37, disk);
  await second.turnOff();
  expect(disk.kept).toEqual(kept);
  await second.connected('two');
  expect(second.sent[0]).toEqual({ kind: 'catchUp', seen: [] });
  // The first one had arrived. A file was only in memory, so its message waits for its person.
  await second.says(people, talk(), messages(2, JANE, { id: ONE }), { kind: 'caughtUp' });
  await vi.advanceTimersByTimeAsync(0);
  expect(second.sent.filter(({ kind }) => kind === 'send')).toEqual([{ kind: 'send', id: TWO, conversation: TALK, text: 'Two' }]);
  await second.says(messages(3, JANE, { id: TWO }));
  expect(second.feed.snapshot().state.outbox.map(({ id, text, unsent }) => [id, text, unsent])).toEqual([[THREE, 'The log', true]]);
  expect(second.fetchFile).not.toHaveBeenCalled();
  expect(disk.kept.messages?.map(({ id }) => id)).toEqual([THREE]);
  // Nobody else on this Mac sends it, and none of it is left then.
  const other = connect(37, disk, SAM);
  await other.connected('three');
  expect([other.feed.snapshot().state.outbox, disk.kept]).toEqual([[], {}]);
  // Nor is it when its person turns chat off.
  disk.kept = kept;
  const third = connect(37, disk);
  third.drop();
  await third.feed.hint();
  await third.turnOff();
  expect(disk.kept).toEqual({});
  for (const { feed } of [first, second, other, third]) feed.close();
});

it.each([false, true])('replaces a restored file message once in the same thread, with a new file: %s', async attach => {
  const disk: { kept: Partial<ChatUnsent> } = { kept: {} };
  const thread = messages(1).messages[0].id;
  const original = { kind: 'send', id: WORDS, conversation: TALK, thread, replyTo: thread, text: 'The log' };
  const first = connect(4096, disk);
  await first.connected('one');
  await first.says(people, talk(), messages(1), { kind: 'caughtUp' });
  first.drop();
  await first.feed.hint();
  first.feed.files.give(LOG.id, new Uint8Array(LOG.size));
  await first.feed.act({ ...original, files: [LOG] });
  first.feed.close();

  const { feed, connected, says, sent } = connect(4096, disk);
  await connected('two');
  await says(people, talk(), messages(1), { kind: 'caughtUp' });
  expect(feed.now.outbox).toMatchObject([{ id: WORDS, text: original.text, unsent: true, missingFiles: true }]);
  const guard = { membership: feed.membershipId, retry: true };
  const action = attach ? { ...original, files: [PICTURE] } : original;
  if (attach) feed.files.give(PICTURE.id, new Uint8Array(PICTURE.size));
  await expect(feed.act(action, { ...guard, membership: 'other' })).rejects.toThrow('account changed');
  await expect(feed.act({ ...action, thread: TALK }, guard)).rejects.toThrow('no longer waiting');
  await feed.act(action, guard);
  await expect(feed.act(action, guard)).rejects.toThrow('no longer waiting');
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.filter(({ kind }) => kind === 'send')).toEqual([action]);
  expect(disk.kept.messages).toHaveLength(1);
  await says(messages(2, JANE, { id: WORDS, thread, text: original.text }));
  expect(feed.now.outbox).toEqual([]);
  expect(disk.kept).toEqual({});
  await expect(feed.act(action, guard)).rejects.toThrow('no longer waiting');
  feed.close();
});

it('keeps unsent messages and files with the same server key and device membership', async () => {
  const disk: { kept: Partial<ChatUnsent> } = { kept: {} };
  const membership = { key: 'a'.repeat(64), joinedAt: 10 };
  const first = connect(37, disk, JANE, membership);
  await first.connected('one');
  await first.says(people, talk(), { kind: 'caughtUp' });
  first.drop();
  await first.feed.hint();
  await first.feed.act({ kind: 'send', id: WORDS, conversation: TALK, text: 'For this server' });
  first.feed.files.give(LOG.id, new Uint8Array(5));
  const saved = structuredClone(disk.kept);
  const same = connect(37, disk, JANE, { ...membership, key: membership.key.toUpperCase() });
  expect(same.feed.membershipId).toBeNull();
  await same.connected('restart');
  expect(same.feed.membershipId).toEqual(first.feed.membershipId);
  expect(same.feed.now.membership).toEqual(first.feed.membershipId);
  expect(same.feed.now.outbox).toMatchObject([{ id: WORDS }]);
  same.feed.close();
  for (const changed of [{ ...membership, key: 'b'.repeat(64) }, { ...membership, joinedAt: 11 }]) {
    const next = connect(37, { kept: saved }, JANE, changed);
    await next.connected('restart');
    expect(next.feed.membershipId).not.toEqual(first.feed.membershipId);
    expect(next.feed.now.outbox).toEqual([]);
    next.feed.close();
  }
  membership.joinedAt++;
  await first.connected('another membership');
  await first.says(people, talk(), { kind: 'caughtUp' });
  expect(first.feed.now.outbox).toEqual([]);
  expect(first.feed.files.has(LOG)).toBe(false);
  expect(first.sent.filter(({ kind }) => kind === 'send')).toEqual([]);
  first.feed.close();
});

it('waits for an identified account before accepting chat history or replies', async () => {
  const membership = { joinedAt: 0 };
  const { feed, sent, connected, says } = connect(4096, { kept: {} }, JANE, membership);
  await connected('one');
  await says(people, talk(), { kind: 'caughtUp' });
  expect(feed.now.people).toBeNull();
  expect(feed.now.membership).toBeUndefined();
  await expect(feed.act({ kind: 'send', id: WORDS, conversation: TALK, text: 'Hello' })).rejects.toThrow('confirm your account');
  expect(feed.now.outbox).toEqual([]);
  membership.joinedAt = 1;
  await feed.hint();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toContainEqual({ kind: 'catchUp', seen: [] });
  await says(people, talk(), { kind: 'caughtUp' });
  expect(feed.now.membership).toBeDefined();
  expect(feed.now.conversations[TALK].id).toBe(TALK);
  feed.close();
});

it('does not send to a new connection while the helper is checking its account', async () => {
  const membership = { joinedAt: 1 };
  const { feed, helper, sent, connected, says } = connect(37, { kept: {} }, JANE, membership);
  await connected('one');
  await says(people, talk(), { kind: 'caughtUp' });
  let started: () => void = () => {};
  let resume: () => void = () => {};
  const checking = new Promise<void>(resolve => { started = resolve; });
  const finish = new Promise<void>(resolve => { resume = resolve; });
  const request = helper.getMockImplementation();
  if (!request) throw new Error('Missing helper');
  helper.mockImplementation(async (operation, payload) => {
    if (operation === 'serverStatus') {
      started();
      await finish;
    }
    return request(operation, payload);
  });
  const changing = connected('two');
  await checking;
  await feed.act({ kind: 'send', id: WORDS, conversation: TALK, text: 'For the original account' });
  await vi.advanceTimersByTimeAsync(0);
  membership.joinedAt++;
  resume();
  await changing;
  await says(people, talk(), { kind: 'caughtUp' });
  expect(sent.filter(({ kind }) => kind === 'send')).toEqual([]);
  expect(feed.now.outbox).toEqual([]);
  feed.close();
});

it('remembers what was a private note across a restart even when the server no longer names the memo', async () => {
  const disk: { kept: Partial<ChatUnsent> } = { kept: {} };
  const keys = [Buffer.alloc(32, 1).toString('base64')];
  const first = connect(37, disk);
  first.setMemo({ keys, devices: [] });
  await first.connected('one');
  await first.says({ ...people, memo: { conversation: TALK, github: JANE } }, { kind: 'caughtUp' });
  first.drop();
  await first.feed.hint();
  await first.feed.act({ kind: 'send', id: WORDS, conversation: TALK, text: 'For me alone' });
  first.feed.close();

  const next = connect(37, disk);
  await next.connected('two');
  await next.says(people, talk(), { kind: 'caughtUp' });
  await vi.advanceTimersByTimeAsync(0);
  expect(next.sent.filter(({ kind }) => kind === 'send')).toEqual([]);
  expect(next.feed.now.outbox).toMatchObject([{ id: WORDS, text: 'For me alone' }]);
  next.setMemo({ keys, devices: [] });
  await next.connected('three');
  await next.says(people, talk(), { kind: 'caughtUp' });
  await vi.advanceTimersByTimeAsync(0);
  expect(next.sent.filter(({ kind }) => kind === 'send')).toEqual([{ kind: 'send', id: WORDS, conversation: TALK, text: '', sealed: expect.any(String) as string }]);
  next.feed.close();
});

it('lets everything else go on in between, however much a server sends at once', async () => {
  const { feed, updates, says, connected } = connect(1_000_000);
  await connected('one');
  const before = updates.length;
  // The clock goes on as if each frame took a while.
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now += 10);
  const said = says(people, ...Array.from({ length: 40 }, (_, number) => ({ ...talk(), id: `3f2504e0-4f89-41d3-9a0c-${String(number).padStart(12, '0')}` })), { kind: 'caughtUp' });
  const seen: number[] = [];
  const look = setInterval(() => { seen.push(Object.keys(feed.snapshot().state.conversations).length); }, 10);
  await vi.advanceTimersByTimeAsync(5_000);
  await said;
  clearInterval(look);
  clock.mockRestore();
  expect([seen[0] < 10, new Set(seen).size > 5, seen.at(-1)]).toEqual([true, true, 40]);
  expect(updates.slice(before).flatMap(update => update.events.map(event => event.kind))).toEqual(['state', ...Array<string>(40).fill('conversation'), 'caughtUp']);
  feed.close();
});

it('says a message didn’t go when the server never sends it back', async () => {
  const { feed, sent, says, connected } = connect();
  await connected('one');
  await says(people, talk(), { kind: 'caughtUp' });
  await feed.act({ kind: 'send', id: WORDS, githubID: 1005, text: 'Hi' });
  await vi.advanceTimersByTimeAsync(20_000);
  expect(feed.snapshot().state.outbox[0].unsent).toBe(true);
  // It waits for its person now, whatever the connection does.
  sent.length = 0;
  await connected('two');
  await says(people, talk(), { kind: 'caughtUp' });
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.map(frame => frame.kind)).toEqual(['catchUp', 'repositories']);
  feed.discard(WORDS);
  expect(feed.snapshot().state.outbox).toEqual([]);
  await expect(feed.act({ kind: 'catchUp', seen: [] })).rejects.toThrow('Chat can’t send that.');
  feed.close();
});

it('settles an edit once the server sends it back, and says when it doesn’t', async () => {
  const { feed, sent, says, connected, drop } = connect();
  await connected('one');
  await says(people, talk(), messages(1, JANE), { kind: 'caughtUp' });
  const { id } = messages(1).messages[0];
  const saved = vi.fn();
  void feed.act({ kind: 'edit', id, text: 'Now' }).then(saved);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.at(-1)).toEqual({ kind: 'edit', id, text: 'Now' });
  // Someone reacts meanwhile, which brings the message as it was.
  await says(messages(1, JANE, { change: 2 }));
  await says(messages(1, SAM, { change: 2, text: 'Now' }));
  expect(saved).not.toHaveBeenCalled();
  await says(messages(1, JANE, { change: 3, text: 'Now', editedAt: 2 }));
  expect(saved).toHaveBeenCalledOnce();

  const refused = feed.act({ kind: 'edit', id, text: 'Later' });
  const told = expect(refused).rejects.toThrow('The server didn’t save your change.');
  await vi.advanceTimersByTimeAsync(20_000);
  await told;
  drop();
  await expect(feed.act({ kind: 'edit', id, text: 'Later' })).rejects.toThrow('Chat isn’t connected now.');
  expect(vi.getTimerCount()).toBe(1);
  feed.close();
});

it('drops pending edits on sign-out and ignores old frames still draining from the helper', async () => {
  const { feed, updates, says, connected, turnOff } = connect();
  await connected('one');
  await says(people, talk(), messages(1, JANE, { id: WORDS }), { kind: 'caughtUp' });
  const edit = feed.act({ kind: 'edit', id: WORDS, text: 'Later' });
  const result = expect(edit).rejects.toThrow('The chat account changed.');
  await vi.advanceTimersByTimeAsync(0);
  await turnOff();
  const count = updates.length;
  await says(people, talk(), messages(1, JANE, { id: WORDS, change: 2, text: 'Later' }));
  expect(feed.now).toMatchObject({ link: 'off', people: null, conversations: {} });
  expect(updates).toHaveLength(count);
  await result;
  expect(vi.getTimerCount()).toBe(1);
  feed.close();
});

it('notifies of new messages only, and as the person set it', async () => {
  const { feed, notify, says, connected } = connect();
  await connected('one');
  // What waited while Shifting was closed counts as unread, without a notification for each conversation.
  await says(people, talk(), messages(1), { kind: 'caughtUp' });
  expect(notify).not.toHaveBeenCalled();
  await says(messages(2));
  expect(notify.mock.calls).toEqual([[expect.objectContaining({ number: 2 }), expect.objectContaining({ id: TALK }), true, undefined]]);
  notify.mockClear();
  await says(messages(2, SAM, { change: 3, text: 'Edited' }), messages(4, JANE), talk({ muted: true }), messages(5), talk({ status: 'request' }), messages(6),
    talk({ members: [{ github: JANE, read: 7 }, { github: SAM }] }), messages(7), { ...people, notifications: { direct: false, mentions: true, groups: true, showText: false } }, talk(), messages(8));
  expect(notify).not.toHaveBeenCalled();
  // Missed while the connection was down, it's new when it comes.
  await says(people);
  await connected('two');
  await says(talk(), messages(9), { kind: 'caughtUp' });
  expect(notify.mock.calls).toEqual([[expect.objectContaining({ number: 9 }), expect.anything(), true, undefined]]);
  feed.close();
});

it('tells the person that someone came with their invite, once, and not of their own coming', async () => {
  const { feed, notify, says, connected } = connect();
  await connected('one');
  await says({ ...people, notifications: { ...people.notifications, showText: false } }, { kind: 'caughtUp' }, talk(), messages(1, SAM, { event: 'joined', text: 'jane-example' }));
  expect(notify.mock.calls).toEqual([[expect.objectContaining({ event: 'joined', from: SAM }), expect.objectContaining({ id: TALK }), false, undefined]]);
  await says(messages(1, SAM, { event: 'joined', text: 'jane-example', change: 2 }), messages(2, JANE, { event: 'joined', text: 'sam-example' }));
  expect(notify).toHaveBeenCalledTimes(1);
  feed.close();
});

it('notifies of what reaches the person in a group, muted or not, and of the rest only when asked', async () => {
  const { feed, notify, says, connected } = connect();
  const GROUP = '3f2504e0-4f89-41d3-9a0c-0305e82c3320';
  const topic = (last: number, muted = true) => talk({ members: [{ github: JANE, read: 0 }], topic: { group: GROUP, name: 'General', last }, muted });
  await connected('one');
  await says(people, topic(1), messages(1, SAM, { reaches: [JANE.id] }), { kind: 'caughtUp' });
  await says(topic(2), messages(2), topic(3), messages(3, SAM, { reaches: [SAM.id] }));
  expect(notify).not.toHaveBeenCalled();
  await says(topic(4), messages(4, SAM, { reaches: [JANE.id], thread: WORDS }));
  expect(notify.mock.calls.map(([message]) => message.number)).toEqual([4]);
  // A reaction to it later says nothing new.
  await says(messages(4, SAM, { reaches: [JANE.id], thread: WORDS, change: 5 }));
  await says({ ...people, notifications: { direct: true, mentions: false, groups: true, showText: true } });
  await says(topic(5), messages(5), topic(6, false), messages(6), topic(7, false), messages(7, SAM, { thread: WORDS }), topic(8, false), messages(8, SAM, { reaches: [JANE.id] }),
    topic(9, false), messages(9, SAM, { event: 'joined' }));
  expect(notify.mock.calls.map(([message]) => message.number)).toEqual([4, 6]);
  feed.close();
});

it('says nothing of someone blocked in a group, and doesn’t say words it covers', async () => {
  const { feed, notify, says, connected } = connect();
  const topic = (last: number) => talk({ members: [{ github: JANE, read: 0 }], topic: { group: '3f2504e0-4f89-41d3-9a0c-0305e82c3320', name: 'General', last } });
  const reaching = (number: number, more: object = {}) => messages(number, SAM, { reaches: [JANE.id], ...more });
  await connected('one');
  await says({ ...people, blocked: [{ github: SAM, shared: 0 }] }, topic(1), reaching(1), { kind: 'caughtUp' }, topic(2), reaching(2));
  expect(notify).not.toHaveBeenCalled();
  await says(people, topic(3), reaching(3, { offensive: true }), topic(4), reaching(4), { ...people, privacy: { ...people.privacy, cover: false } }, topic(5), reaching(5, { offensive: true }));
  expect(notify.mock.calls.map(([message, , showText]) => [message.number, showText])).toEqual([[3, false], [4, true], [5, true]]);
  feed.close();
});

it('tells only of the end of work, once something came of it, and only whom it was for', async () => {
  const { feed, notify, sent, says, connected, drop } = connect(4_096);
  const start = { what: 'start', at: 1 };
  const work = (more: object, whom = [JANE.id]) => ({ kind: 'fix', pull: 'owner/repo#41', comments: [1], whom, agent: true, again: false, steps: [start], ...more });
  const on = { now: { what: 'read', since: 1 } };
  const pushed = { steps: [start, { what: 'push', at: 5, count: 2, commit: '8be21f0' }], end: { how: 'done', at: 5 } };
  const shows = (change: number, more: object, from = SAM) => messages(5, from, { text: '', change, work: more });
  const told = () => notify.mock.calls.splice(0).map(([, , , group, news]) => [group, news?.from, news?.text]);
  await connected('one');
  await expect(feed.share(WORDS, TALK, work(on) as never)).rejects.toThrow('The server takes no work now.');
  await says({ ...people, work: true }, talk(), { kind: 'caughtUp' });
  await feed.share(WORDS, TALK, work(on) as never);
  expect(sent.at(-1)).toEqual({ kind: 'share', id: WORDS, conversation: TALK, work: work(on) });

  await says(shows(5, work(on)), shows(6, work({ now: { what: 'wait', since: 2 } })), shows(7, work({ end: { how: 'done', at: 3 } })), shows(8, work({ end: { how: 'failed', at: 3 } })));
  expect(told()).toEqual([]);
  await says(shows(9, work(pushed)), shows(10, work(pushed)), shows(11, work({ ...pushed, end: { how: 'unshared', at: 6 } })));
  expect(told()).toEqual([[undefined, 'sam-example’s agent', 'Fixed your comment and pushed 2 commits to #41']]);
  // Not to the one whose it is, nor to anyone else, nor where they want no messages told.
  await says(shows(12, work(on)), shows(13, work(pushed), JANE), shows(14, work(on)), shows(15, work(pushed, [SAM.id])), shows(16, work(on)), talk({ muted: true }), shows(17, work(pushed)), talk(), shows(18, work(on)));
  expect(told()).toEqual([]);
  // It ended while this Mac was away.
  drop();
  await connected('two');
  await says({ ...people, work: true }, talk(), shows(19, work({ kind: 'review', comments: [], steps: [start, { what: 'post', at: 7, count: 1, verdict: 'approved' }], end: { how: 'done', at: 7 } })), { kind: 'caughtUp' });
  expect(told()).toEqual([[undefined, 'sam-example', 'Approved #41: 1 comment']]);
  feed.close();
});

it('shows chat as off without a helper, and stops looking until it’s asked', async () => {
  const { feed, helper, updates } = connect();
  helper.mockRejectedValue(new Error('This build does not include the iPhone connection helper.'));
  await feed.hint();
  expect(updates).toEqual([{ number: 1, events: [{ kind: 'link', link: 'off' }] }]);
  helper.mockClear();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(helper).not.toHaveBeenCalled();
  feed.close();
});

it('asks again for what it holds once an admin says who this person is on GitHub', async () => {
  const { sent, says, connected } = connect();
  await connected('one');
  sent.length = 0;
  await says(people);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.map(frame => frame.kind)).toEqual(['catchUp', 'repositories']);
  // A later change of who's who asks for nothing.
  await says(people);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toHaveLength(2);
});

it('sends a message once its files are there, and others meanwhile, and leaves out what’s taken out', async () => {
  const { feed, fetchFile, sent, updates, says, connected } = connect();
  await connected('one');
  await says(people, talk(), { kind: 'caughtUp' });
  sent.length = 0;
  const outbox = () => feed.snapshot().state.outbox;
  const send = (files: object[], text = '') => feed.act({ kind: 'send', id: WORDS, conversation: TALK, text, files });
  // Nothing goes without its files.
  await expect(send([PICTURE])).rejects.toThrow('Those files aren’t here any more. Add them again.');
  expect(outbox()).toEqual([]);

  feed.files.give(PICTURE.id, new Uint8Array(12));
  feed.files.give(LOG.id, new Uint8Array(5));
  let slow: ((there: Response) => void) | null = null;
  fetchFile.mockImplementation((server, path, init) => path.startsWith(LOG.id) && (init.body as Uint8Array).length > 0 ? new Promise((resolve, reject) => {
    slow = resolve;
    init.signal?.addEventListener('abort', () => reject(new Error('stopped')));
  }) : acceptChunk(server, path, init));
  await send([PICTURE, LOG]);
  await vi.advanceTimersByTimeAsync(0);
  expect(outbox()).toEqual([expect.objectContaining({ files: [PICTURE, LOG], there: { [PICTURE.id]: 12, [LOG.id]: 0 }, unsent: false })]);
  await feed.act({ kind: 'send', id: PICTURE.id, conversation: TALK, text: 'Hi' });
  expect(sent).toEqual([{ kind: 'send', id: PICTURE.id, conversation: TALK, text: 'Hi' }]);
  // What the server let this Mac in with stays in main.
  expect(JSON.stringify(updates)).not.toContain('Zk9TnC');

  expect(slow).not.toBeNull();
  feed.leaveOut(WORDS, LOG.id);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.slice(1)).toEqual([{ kind: 'dropFile', id: LOG.id }, { kind: 'send', id: WORDS, conversation: TALK, text: '', files: [PICTURE] }]);
  expect(feed.files.has(PICTURE)).toBe(true);
  await says(messages(2, JANE, { id: WORDS, text: '', files: [PICTURE] }));
  expect(outbox().map(waiting => waiting.id)).toEqual([PICTURE.id]);
  expect(feed.files.has(PICTURE)).toBe(false);
  feed.close();
});

it('asks about files only where this connection’s server said it takes them', async () => {
  const { feed, sent, says, connected } = connect();
  const list = () => feed.act({ kind: 'listFiles', which: 'pictures', in: TALK, page: 0 });
  await connected('one');
  await says(people, talk(), { kind: 'caughtUp' });
  await list();
  expect(sent.at(-1)).toEqual({ kind: 'listFiles', which: 'pictures', in: TALK, page: 0 });
  // The server went back to a version without them.
  sent.length = 0;
  await connected('two');
  await expect(list()).rejects.toThrow('The server takes no files now.');
  const { room: _room, ...older } = people;
  await says(older, talk(), { kind: 'caughtUp' });
  await expect(list()).rejects.toThrow('The server takes no files now.');
  expect(sent.map(frame => frame.kind)).toEqual(['catchUp', 'repositories']);
  feed.close();
});

it('goes on with files after a lost connection, and says why the server takes none', async () => {
  const { feed, fetchFile, sent, says, connected, drop } = connect();
  await connected('one');
  await says(people, talk(), { kind: 'caughtUp' });
  fetchFile.mockRejectedValue(new Error('no line'));
  feed.files.give(LOG.id, new Uint8Array(5));
  await feed.act({ kind: 'send', id: WORDS, conversation: TALK, text: 'The log', files: [LOG] });
  drop();
  await feed.hint();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(feed.snapshot().state.outbox[0]).toMatchObject({ unsent: false });
  fetchFile.mockImplementation(acceptChunk);
  await connected('two');
  await says(people, talk(), { kind: 'caughtUp' });
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.at(-1)).toEqual({ kind: 'send', id: WORDS, conversation: TALK, text: 'The log', files: [LOG] });
  // Taken off, its files go from the server too.
  feed.discard(WORDS);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.at(-1)).toEqual({ kind: 'dropFile', id: LOG.id });
  expect(feed.files.has(LOG)).toBe(false);

  fetchFile.mockImplementation(async () => new Response(null, { status: 413 }));
  feed.files.give(PICTURE.id, new Uint8Array(12));
  await feed.act({ kind: 'send', id: WORDS, conversation: TALK, text: '', files: [PICTURE] });
  await vi.advanceTimersByTimeAsync(0);
  expect(feed.snapshot().state.outbox).toEqual([expect.objectContaining({ unsent: true, why: 'room' })]);
  // Without its only file nothing is left of it.
  feed.leaveOut(WORDS, PICTURE.id);
  expect(feed.snapshot().state.outbox).toEqual([]);
  feed.close();
});

it('keeps the memo sealed on the server and open here, and opens what waited once another device gives its key', async () => {
  const { feed, fetchFile, sent, notify, says, connected, drop, setMemo } = connect();
  const MEMO = '3f2504e0-4f89-41d3-9a0c-0305e82c3330';
  const [mine, phones] = [Buffer.alloc(32, 1), Buffer.alloc(32, 2)].map(key => key.toString('base64'));
  const device = { name: 'Studio Mac', kind: 'mac', thisDevice: true, hasKeys: true };
  const phone = new Memo();
  phone.take([phones], undefined);
  const note = (id: string, number: number, more: object) => ({ kind: 'messages', conversation: MEMO, gap: false, messages: [{ id, number, change: number, from: JANE, text: '', reaches: [], sentAt: number, deleted: false, reactions: [], ...more }] });
  const FROM_PHONE = '3f2504e0-4f89-41d3-9a0c-0305e82c3371';
  setMemo({ keys: [mine], devices: [device] });
  await connected('one');
  await says({ ...people, memo: { conversation: MEMO, github: JANE } }, note(FROM_PHONE, 1, { sealed: phone.words({ id: FROM_PHONE, text: 'From the train' }).sealed }), { kind: 'pins', conversation: MEMO, pins: [] }, { kind: 'caughtUp' });
  const memo = () => feed.snapshot().state.conversations[MEMO];
  expect(memo()).toMatchObject({ memo: true, status: 'open', unread: 0, members: [{ github: JANE }], messages: [{ text: '', sealed: expect.any(String) as string }] });
  await expect(feed.act({ kind: 'edit', id: FROM_PHONE, text: 'Hi' })).rejects.toThrow('This note is still locked here.');

  setMemo({ keys: [mine, phones], devices: [device, { ...device, name: 'iPhone', kind: 'phone', thisDevice: false }] });
  await feed.hint();
  expect([memo().messages[0].text, memo().messages[0].sealed]).toEqual(['From the train', undefined]);
  expect(feed.snapshot().state.memoDevices.map(each => each.name)).toEqual(['Studio Mac', 'iPhone']);

  // A note goes with its file, and the server gets neither's name or words.
  sent.length = 0;
  feed.files.give(LOG.id, new Uint8Array(5));
  await feed.act({ kind: 'send', id: WORDS, conversation: MEMO, text: 'The log', files: [LOG] });
  await vi.advanceTimersByTimeAsync(0);
  expect(feed.snapshot().state.outbox).toMatchObject([{ text: 'The log', files: [LOG], there: { [LOG.id]: 5 } }]);
  expect(fetchFile.mock.calls.at(-1)?.[1]).toBe(`${LOG.id}?size=42&at=0`);
  const send = sent[0] as unknown as { sealed: string };
  expect(send).toEqual({ kind: 'send', id: WORDS, conversation: MEMO, text: '', files: [{ id: LOG.id, name: 'sealed', size: 42 }], sealed: expect.any(String) as string });
  await says(note(WORDS, 2, { sealed: send.sealed, files: [{ id: LOG.id, name: 'sealed', size: 42 }] }));
  expect(feed.snapshot().state.outbox).toEqual([]);
  expect(memo().messages[1]).toMatchObject({ text: 'The log', files: [LOG] });
  // New words keep its file, and go sealed too.
  const saved = feed.act({ kind: 'edit', id: WORDS, text: 'Tuesday’s log' });
  await vi.advanceTimersByTimeAsync(0);
  const edit = sent.at(-1) as unknown as { sealed: string };
  expect(edit).toEqual({ kind: 'edit', id: WORDS, text: '', sealed: expect.any(String) as string });
  await says({ kind: 'pins', conversation: MEMO, pins: [{ message: note(WORDS, 2, { sealed: send.sealed, files: [{ id: LOG.id, name: 'sealed', size: 42 }] }).messages[0], by: JANE, at: 3 }] },
    note(WORDS, 2, { change: 3, editedAt: 3, sealed: edit.sealed, files: [{ id: LOG.id, name: 'sealed', size: 42 }] }));
  await saved;
  expect([memo().messages[1], memo().pins[0].message]).toEqual([1, 2].map(() => expect.objectContaining({ text: 'Tuesday’s log', files: [LOG] }) as unknown));
  // Among the files they sent it goes by its name, and one of a note further back by none.
  const row = { conversation: MEMO, message: WORDS, number: 2, from: JANE, sentAt: 2 };
  await says({ kind: 'listedFiles', which: 'mine', page: 0, count: 2, files: [{ ...row, file: { id: LOG.id, name: 'sealed', size: 42 } }, { ...row, message: messages(3).messages[0].id, number: 3, file: { id: PICTURE.id, name: 'sealed', size: 49 } }] });
  expect(feed.snapshot().state.files['mine '].files.map(({ file, to }) => [file.name, to])).toEqual([['ci-retry.log', 'Memo'], ['A file in your memo', 'Memo']]);
  expect(notify).not.toHaveBeenCalled();

  // It stays through a new connection. A Mac that has no key offers none, and what was written for it waits rather than go open.
  await connected('two');
  await says({ ...people, memo: { conversation: MEMO, github: JANE } }, { kind: 'caughtUp' });
  expect(memo().messages).toHaveLength(2);
  drop();
  await feed.hint();
  await feed.act({ kind: 'send', id: PICTURE.id, conversation: MEMO, text: 'For me alone' });
  setMemo(undefined);
  sent.length = 0;
  await connected('three');
  await says({ ...people, memo: { conversation: TALK, github: JANE } }, { kind: 'caughtUp' });
  await vi.advanceTimersByTimeAsync(0);
  expect(memo()).toBeUndefined();
  expect(sent.map(frame => frame.kind)).toEqual(['catchUp', 'repositories']);
  setMemo({ keys: [mine], devices: [device] });
  await connected('four');
  await says({ ...people, memo: { conversation: MEMO, github: JANE } }, { kind: 'caughtUp' });
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.at(-1)).toMatchObject({ kind: 'send', id: PICTURE.id, conversation: MEMO, text: '', sealed: expect.any(String) as string });
  feed.close();
});
