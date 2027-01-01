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
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { applied, applyChat, checkedChatAction, checkedChatWork, filesKey, NO_CHAT, receivedChat, type ChatEvent, type ChatMessage, type ChatPeople, type ChatState, type ChatWork } from './chat';

const TALK = '3f2504e0-4f89-41d3-9a0c-0305e82c3310';
const JANE = { id: 1002, login: 'jane-example' };
const SAM = { id: 1003, login: 'sam-example' };
const id = (number: number) => `3f2504e0-4f89-41d3-9a0c-${String(number).padStart(12, '0')}`;
const message = (number: number, change = number, more: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id: id(number), number, change, from: SAM, text: `Message ${number}`, reaches: [], sentAt: 1_000 + number, deleted: false, reactions: [], ...more });
const talk = (more: object = {}): ChatEvent => ({ kind: 'conversation', id: TALK, status: 'open', members: [{ github: JANE, read: 0 }, { github: SAM }], unread: 0, mentions: 0, muted: false, pinned: false, ...more });
const page = (messages: ChatMessage[], gap = false): ChatEvent => ({ kind: 'messages', conversation: TALK, messages, gap });
const asked = (messages: ChatMessage[], before: number, thread?: string): ChatEvent => ({ kind: 'messages', conversation: TALK, thread, messages, gap: false, before });
const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => message(from + index));
/** At once or one by one, the same comes of it, and what was there before stays as it was. */
const apply = (state: ChatState, ...events: ChatEvent[]) => {
  const before = structuredClone([state, NO_CHAT]);
  const own = new WeakSet<object>();
  const all = events.reduce((now, event) => applied(now, event, own), state);
  expect(all).toEqual(events.reduce(applyChat, state));
  expect([state, NO_CHAT]).toEqual(before);
  return all;
};
const numbers = (state: ChatState) => state.conversations[TALK].messages.map(each => each.number);
/** Caught up with messages 11 to 60, of a longer conversation. */
const started = apply(NO_CHAT, { kind: 'link', link: 'connected' }, { kind: 'run' }, talk(), page(run(11, 60), true), { kind: 'caughtUp' });

const folder = path.resolve(__dirname, '../../../../remote/protocol/examples/chat');

it('refreshes edited hits and drops deleted hits from both searches, even outside the open page', () => {
  const search = { kind: 'searched', query: 'MESSAGE 1', page: 0, more: false, hits: [1, 10, 11].map(number => ({ conversation: TALK, message: message(number) })) } as const;
  const open = apply(started, search, { ...search, in: TALK });
  const edited = message(1, 61, { text: '1 edited message' });
  const changed = apply(open, page([edited, message(10, 62, { text: 'different' }), message(11, 63, { text: '', deleted: true })]));
  const after = apply(changed, page([message(1)]));
  for (const result of [after.searched.everywhere, after.searched.within]) {
    expect(result?.hits).toEqual([{ conversation: TALK, message: edited }]);
  }
  const late = apply(after, { ...search, hits: [{ conversation: TALK, message: message(11) }] });
  expect(late.searched.everywhere?.hits).toEqual([]);
  const gap = apply(after, page([message(62)], true));
  expect(gap.searched.within?.hits).toEqual([]);
});

it('drops hidden replies from both searches even if the topic returns without that thread', () => {
  const hit = { conversation: TALK, message: message(61, 61, { thread: id(11) }) };
  const other = { conversation: id(99), message: message(62) };
  const search = { kind: 'searched' as const, query: 'message', page: 0, more: false, hits: [hit, other] };
  const visible = apply(started, talk({ id: other.conversation }), search, { ...search, in: TALK, hits: [hit] });
  const restored = apply(visible, talk({ status: 'hidden' }), talk());
  expect(restored.searched.within?.hits).toEqual([]);
  expect(restored.searched.everywhere?.hits).toEqual([other]);
});

it('forgets inaccessible hits and shared files on removal or reconnect and ignores late pages', () => {
  const group = { kind: 'group' as const, id: id(901), name: 'Harbor', general: TALK, people: [{ github: JANE, admin: true }], muted: false, pinned: false };
  const topic = talk({ topic: { group: group.id, name: 'General', last: 60 } });
  const other = { conversation: id(99), message: message(62) };
  const search = { kind: 'searched' as const, query: 'message', page: 0, more: false, hits: [{ conversation: TALK, message: message(1) }, other] };
  const listed = { kind: 'listedFiles' as const, which: 'others' as const, in: group.id, page: 0, count: 1,
    files: [{ file: { id: id(4), name: 'notes.txt', size: 4 }, conversation: TALK, message: id(1), number: 1, from: SAM, sentAt: 1 }] };
  const visible = apply(started, group, topic, talk({ id: other.conversation }), search, { ...search, in: group.id, hits: search.hits.slice(0, 1) }, listed,
    { kind: 'linked', group: group.id, code: 'link' });
  expect(visible.searched.everywhere?.hits).toHaveLength(2);
  expect(visible.files[filesKey(listed)].files).toHaveLength(1);
  for (const removed of [apply(visible, { kind: 'gone', group: group.id }), apply(visible, { kind: 'run' }, talk({ id: other.conversation }), { kind: 'caughtUp' })]) {
    for (const state of [removed, apply(removed, search, listed)]) {
      expect(state.searched.everywhere?.hits).toEqual([other]);
      expect(state.searched.within?.hits ?? []).toEqual([]);
      expect(state.files).toEqual({});
      expect(state.linked).toBeNull();
    }
  }
  const hidden = apply(visible, talk({ status: 'hidden' }), listed);
  expect(hidden.files[filesKey(listed)]).toMatchObject({ files: [], count: 0 });
});

it('reads every example of the protocol, and sends only what the server takes', () => {
  const fromServer = ['found', 'state', 'conversation', 'messages', 'caughtUp', 'group', 'gone', 'linked', 'looked', 'pins', 'searched', 'listedFiles', 'passed'];
  const names = readdirSync(folder).map(name => name.replace('.json', ''));
  expect(names).toEqual(expect.arrayContaining([...fromServer, 'send', 'catchUp']));
  for (const name of names) {
    const { frame } = JSON.parse(readFileSync(path.join(folder, `${name}.json`), 'utf8')) as { frame: { kind: string } };
    const read = fromServer.includes(name) ? receivedChat(frame) : checkedChatAction(frame);
    // Main itself says what this Mac works in and holds, how far its work is, and asks for a pass, so the window can't.
    if (['repositories', 'catchUp', 'pass', 'share'].includes(name)) expect(read, name).toBeNull();
    else expect(JSON.stringify(read).toLowerCase().length, name).toBe(JSON.stringify(frame).length);
  }
  // A field a later server adds is left out; one missing or of another kind drops the frame.
  expect(receivedChat({ kind: 'caughtUp', later: 1 })).toEqual({ kind: 'caughtUp' });
  for (const odd of [null, 'caughtUp', { kind: 'typing' }, { kind: 'constructor' }, { kind: 'conversation', id: TALK }, { kind: 'found', query: 'jane', people: [{ github: JANE }] }]) {
    expect(receivedChat(odd), JSON.stringify(odd)).toBeNull();
  }
  const send = { kind: 'send', id: id(1), conversation: TALK, text: 'Hi' };
  expect(checkedChatAction({ ...send, text: 'Two\nlines\tand 👍' })).not.toBeNull();
  const file = { id: id(2), name: 'ci-retry (1) – “new”.log', size: 20 * 1024 * 1024, words: { start: 'try 1', lines: 1 } };
  expect(checkedChatAction({ ...send, text: '', files: [file] })).not.toBeNull();
  for (const refused of [[], [file, file], Array.from({ length: 11 }, (_, index) => ({ ...file, id: id(index) })), ...[{ name: '../run.sh' }, { name: 'a\\b' }, { name: ' \u200b' }, { name: 'gnp.\u202eexe' }, { name: 'a'.repeat(256) },
    { size: 0 }, { size: 20 * 1024 * 1024 + 1 }, { picture: { width: 1, height: 1 } }, { words: { start: '\u001b[31mred', lines: 1 } }, { later: 1 }].map(odd => [{ ...file, ...odd }])]) {
    expect(checkedChatAction({ ...send, text: '', files: refused }), JSON.stringify(refused).slice(0, 200)).toBeNull();
  }
  for (const refused of [{ ...send, githubID: 1003 }, { kind: 'send', id: id(1), text: 'Hi' }, { ...send, text: ' \n' }, { ...send, text: 'a'.repeat(8001) }, { ...send, text: 'be\u0007ep' },
    { ...send, text: '\ud83d' }, { ...send, id: 'one' }, { ...send, later: 1 }, { kind: 'report', reason: 'spam', block: true }, { kind: 'report', message: id(1), githubID: 1003, reason: 'spam', block: true },
    { kind: 'report', message: id(1), reason: 'rude', block: true }, { kind: 'judge', report: id(1), verdict: 'ban' }, { kind: 'ask', githubID: 0 }, { kind: 'ask', githubID: 1003, note: '' }, { kind: 'read', conversation: TALK, number: 0 },
    { kind: 'find', query: 'a b' }, { kind: 'react', id: id(1), emoji: '👍 ', on: true }, { kind: 'settings', privacy: { messages: 'shared', requests: 'friends', findable: true, receipts: true },
      notifications: { direct: true, mentions: true, groups: false, showText: false } },
    { kind: 'rename', id: TALK, name: ' Harbor' }, { kind: 'rename', id: TALK, name: 'Har\nbor' }, { kind: 'addPeople', group: TALK, githubIDs: [] }, { kind: 'link', group: TALK, days: 31 },
    { kind: 'join', code: 'short' }, { kind: 'search', query: ' ', page: 0 }, { kind: 'search', query: 'a'.repeat(101), page: 0 }, { kind: 'search', query: 'wait', page: -1 }, { kind: 'listFiles', which: 'mine', in: TALK, page: 0 }, { kind: 'listFiles', which: 'pictures', page: 0 }, { kind: 'posted', id: id(1), url: 'https://example.com/example/harbor/pull/482#discussion_r1' }]) {
    expect(checkedChatAction(refused), JSON.stringify(refused)).toBeNull();
  }
});

it('says how far work is only as the server takes it, and reads what a later one adds', () => {
  const { frame: { work } } = JSON.parse(readFileSync(path.join(folder, 'share.json'), 'utf8')) as { frame: { work: ChatWork } };
  expect(checkedChatWork(work)).toEqual(work);
  const [first, ...rest] = work.steps;
  for (const refused of [{ ...work, awaySince: 1 }, { ...work, now: undefined }, { ...work, end: { how: 'done', at: 1 } }, { ...work, steps: rest }, { ...work, steps: [first, first] }, { ...work, pull: 'example/harbor' },
    { ...work, whom: [1, 1] }, { ...work, comments: [0] }, { ...work, command: 'npm test' }, { ...work, steps: [{ ...first, file: 'payments.ts' }] }, { ...work, steps: [{ ...first, commit: 'main' }] }]) {
    expect(checkedChatWork(refused), JSON.stringify(refused)).toBeNull();
  }
  expect(receivedChat({ kind: 'messages', conversation: TALK, gap: false, messages: [message(1, 1, { text: '', work: { ...work, awaySince: 5, later: 1 } as ChatWork })] }))
    .toMatchObject({ messages: [{ work: { ...work, awaySince: 5 } }] });
});

it('accepts a page of older suspensions only after the current report and while still an admin', () => {
  const { frame } = JSON.parse(readFileSync(path.join(folder, 'state.json'), 'utf8')) as { frame: ChatPeople };
  const first = { id: id(6), about: SAM, by: JANE, at: 6000, verdict: 'suspend' as const, suspended: true };
  const older = { ...first, id: id(4), about: { id: 1004, login: 'lee-example' }, at: 4000 };
  const reports = { waiting: [], done: [first], remaining: 1 };
  const admin = apply(started, { ...frame, kind: 'state', reports });
  const ask = { kind: 'listSuspensions', after: first.id };
  expect(checkedChatAction(ask)).toEqual(ask);
  expect(checkedChatAction({ ...ask, after: 'no' })).toBeNull();
  const next = { kind: 'suspensions' as const, after: first.id, done: [older], remaining: 0 };
  expect(receivedChat(next)).toEqual(next);
  expect(receivedChat({ ...next, done: Array(101).fill(older) })).toBeNull();
  expect(apply(admin, { ...next, after: id(7) })).toBe(admin);
  const all = apply(admin, next);
  expect(all.people?.reports).toEqual({ waiting: [], done: [first, older], remaining: 0 });
  expect(apply(all, next)).toBe(all);
  expect(apply(admin, { ...frame, kind: 'state', reports: undefined }, next).people?.reports).toBeUndefined();
});

it('leaves out what it can’t read, and nothing that came with it', () => {
  const lists = { state: ['friends', 'incoming', 'outgoing', 'blocked'], messages: ['messages'], pins: ['pins'], searched: ['hits'] };
  for (const [name, keys] of Object.entries(lists)) {
    const { frame } = JSON.parse(readFileSync(path.join(folder, `${name}.json`), 'utf8')) as { frame: Record<string, unknown[]> };
    const read = receivedChat(frame);
    for (const key of keys) {
      expect(receivedChat({ ...frame, [key]: [{ id: 'one' }, ...frame[key]] }), key).toEqual(name === 'messages' ? { ...read, skipped: 1 } : read);
      expect(receivedChat({ ...frame, [key]: { 0: frame[key][0] } }), key).toBeNull();
    }
  }
  // To an admin a report counts as long as one who made it can be read.
  const { frame: state } = JSON.parse(readFileSync(path.join(folder, 'state.json'), 'utf8')) as { frame: { reports: NonNullable<ChatPeople['reports']> } };
  const [first, ...rest] = state.reports.waiting;
  const odd = { id: 'one' } as never;
  expect(receivedChat({ ...state, reports: { waiting: [odd, { ...first, by: [odd] }, { ...first, by: [odd, ...first.by] }, ...rest], done: [odd, ...state.reports.done] } })).toEqual(receivedChat(state));
  // Nor does a time no clock shows cost more than the message that has it.
  for (const sentAt of [8.64e15 + 1, Number.MAX_SAFE_INTEGER, 1e300, 1.5, -1]) {
    expect(receivedChat({ kind: 'messages', conversation: TALK, gap: false, messages: [message(1, 1, { sentAt }), message(2, 2)] })).toMatchObject({ messages: [{ number: 2 }], skipped: 1 });
  }
  expect(receivedChat({ kind: 'messages', conversation: TALK, gap: false, messages: [message(1, 1, { sentAt: 8.64e15 })] })).toMatchObject({ messages: [{ sentAt: 8.64e15 }] });
  expect(new Date(8.64e15).toISOString()).toMatch(/^\+275760/);
  // A no-break space isn't blank to every server.
  const request = (note: string) => ({ id: id(1), person: { github: SAM, shared: 0 }, note, askedAt: 1 });
  const { frame } = JSON.parse(readFileSync(path.join(folder, 'state.json'), 'utf8')) as { frame: object };
  expect(receivedChat({ ...frame, incoming: [request('\u00a0'), request('Hello')] })).toMatchObject({ incoming: [request('Hello')] });
  expect(receivedChat({ kind: 'messages', conversation: TALK, gap: false, messages: [message(1, 1, { text: '\u00a0' })] })).toMatchObject({ messages: [{ number: 1 }] });
});

it('keeps searches, file lists and incoming pages within the wire limits', () => {
  for (const action of [{ kind: 'search', query: 'patch' }, { kind: 'listFiles', which: 'mine' }]) {
    expect(checkedChatAction({ ...action, page: 2000 })).not.toBeNull();
    expect(checkedChatAction({ ...action, page: 2001 })).toBeNull();
  }
  expect(checkedChatAction({ kind: 'send', conversation: TALK, id: id(1), text: '\u200b \u2060' })).toBeNull();
  expect(checkedChatAction({ kind: 'rename', id: TALK, name: 'Topic\u200b' })).toBeNull();
  expect(receivedChat({ kind: 'messages', conversation: TALK, gap: false, messages: run(1, 51) })).toBeNull();
  expect(receivedChat({ kind: 'searched', query: 'patch', page: 0, more: true, hits: Array(31).fill(null) })).toBeNull();
  expect(receivedChat({ kind: 'listedFiles', which: 'mine', page: 0, count: 101, files: Array(101).fill(null) })).toBeNull();
});

it('still asks for older messages where it can’t read one of a full page', () => {
  const full = (from: number, more: object) => {
    const messages = run(from, from + 49).map(each => each.number === from + 9 ? { ...each, event: 'called' } : each);
    return receivedChat({ kind: 'messages', conversation: TALK, gap: false, messages, ...more }) as ChatEvent;
  };
  expect(apply(started, full(61, { gap: true })).conversations[TALK]).toMatchObject({ whole: false });
  const far = apply(started, page(run(111, 160), true));
  const older = apply(far, full(61, { before: 111 }));
  expect(numbers(older)).toHaveLength(99);
  expect(older.conversations[TALK].whole).toBe(false);
  const open = apply(far, { kind: 'loading', conversation: TALK, thread: id(120) }, full(61, { before: 111, thread: id(120) }));
  expect(open.conversations[TALK].threads[id(120)].whole).toBe(false);
});

it('keeps messages in order, each as its latest change left it', () => {
  const later = apply(started, page([message(62, 62)]), page([message(61, 61)]), page([message(20, 64, { text: 'Edited' })]), page([message(20, 63, { text: 'Older words' })]));
  expect(numbers(later).slice(-3)).toEqual([60, 61, 62]);
  expect(later.conversations[TALK].messages.find(each => each.number === 20)?.text).toBe('Edited');
  expect(later.conversations[TALK].change).toBe(64);
});

it('puts an older page before what it holds, and leaves out news of a message it doesn’t hold', () => {
  // Message 3 changed while its page is asked for: without the ones between, it would hide that they're missing.
  const waiting = apply(started, { kind: 'loading', conversation: TALK }, page([message(3, 61, { text: 'Edited' })]));
  expect(numbers(waiting)[0]).toBe(11);
  expect(waiting.conversations[TALK]).toMatchObject({ loading: true, whole: false, change: 61 });
  // Message 5 changed too, before this Mac knew the chat: no news of it ever comes, and its page isn't news of it either.
  const answered = apply(waiting, asked([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(number => message(number, number === 3 ? 61 : number === 5 ? 70 : number)), 11));
  expect(numbers(answered)).toHaveLength(60);
  expect(answered.conversations[TALK]).toMatchObject({ loading: false, whole: true, change: 61 });
});

it('holds the messages around one far back until they meet the newest', () => {
  const far = apply(NO_CHAT, { kind: 'link', link: 'connected' }, { kind: 'run' }, talk(), page(run(501, 550), true), { kind: 'caughtUp' });
  const held = (state: ChatState) => {
    const { messages, past, whole, loading } = state.conversations[TALK];
    return [past && [past.messages[0].number, past.messages.at(-1)?.number, past.end, past.whole], messages[0].number, whole, loading];
  };
  // Jumped to 100: the page around it stands apart, grows both ways, and keeps up with news of what it holds.
  const jumped = apply(far, { kind: 'loading', conversation: TALK }, asked(run(76, 125), 126));
  expect(held(jumped)).toEqual([[76, 125, 126, false], 501, false, false]);
  const grown = apply(jumped, asked(run(26, 75), 76), asked(run(126, 175), 176), page([message(100, 560, { text: 'Edited' }), message(300, 561), message(551, 562)]));
  expect(held(grown)).toEqual([[26, 175, 176, false], 501, false, false]);
  expect(grown.conversations[TALK].past?.messages).toHaveLength(150);
  expect(grown.conversations[TALK].past?.messages.find(each => each.number === 100)?.text).toBe('Edited');
  expect(numbers(grown).at(-1)).toBe(551);
  // Another jump, out of its reach, takes its place; the start of the conversation is a page that isn't full.
  expect(held(apply(grown, asked(run(1, 20), 21)))).toEqual([[1, 20, 21, true], 501, false, false]);
  // Numbers skip where a thread's messages are, so a page can reach further than its last message.
  const met = apply(grown, asked([...run(152, 200), message(490)], 501));
  expect(held(met)).toEqual([null, 26, false, false]);
  expect(numbers(met).slice(-3)).toEqual([549, 550, 551]);
  // The rest of the newest ones comes meanwhile, as all of a memo does: it stays until they reach it.
  const behind = apply(grown, asked(run(451, 500), 501), asked(run(200, 450), 451));
  expect(held(behind)).toEqual([[26, 175, 176, false], 200, false, false]);
  expect(held(apply(behind, asked(run(150, 199), 200)))).toEqual([null, 26, false, false]);
  // Too much missed: nothing says what changed in it.
  expect(held(apply(grown, { kind: 'run' }, talk(), page(run(701, 750), true), { kind: 'caughtUp' }))).toEqual([null, 701, false, false]);
});

it('shows the original request as soon as the server restores its page after unblock', () => {
  const request = talk({ status: 'request' });
  const original = page([message(1)]);
  const blocked = apply(NO_CHAT, request, original, talk({ status: 'hidden' }));
  expect(blocked.conversations[TALK]).toBeUndefined();
  const restored = apply(blocked, request, original);
  expect(restored.conversations[TALK]).toMatchObject({ status: 'request', messages: [message(1)] });
});

it('updates muted mentions and replaces direct pins when a block changes without reconnecting', () => {
  const topic = id(90);
  const counts = (mentions: number) => talk({ id: topic, topic: { group: id(91), name: 'General', last: 1 }, muted: true, mentions, unread: mentions });
  const pin = { message: message(40), by: SAM, at: 40 };
  const before = apply(started, counts(1), { kind: 'pins', conversation: TALK, pins: [pin] });
  const blocked = apply(before, counts(0), talk(), { kind: 'pins', conversation: TALK, pins: [] });
  expect(blocked.conversations[topic]).toMatchObject({ muted: true, unread: 0, mentions: 0 });
  expect(blocked.conversations[TALK].pins).toEqual([]);
  const restored = apply(blocked, counts(1), talk(), { kind: 'pins', conversation: TALK, pins: [pin] });
  expect(restored).toEqual(before);
});

it('keeps what’s pinned as it stands now, and what a search found a page at a time', () => {
  const pin = (number: number) => ({ message: message(number), by: SAM, at: number });
  const pinned = apply(started, { kind: 'pins', conversation: TALK, pins: [pin(40), pin(5)] });
  // Message 5 isn't held here, and is still pinned.
  const later = apply(pinned, page([message(5, 61, { text: 'Edited' }), message(40, 62, { text: '', deleted: true })]));
  expect(later.conversations[TALK].pins.map(each => each.message.text)).toEqual(['Edited']);
  expect(apply(later, { kind: 'pins', conversation: TALK, pins: [] }).conversations[TALK].pins).toEqual([]);

  const found = (query: string, page: number, messages: ChatMessage[], within?: string): ChatEvent =>
    ({ kind: 'searched', query, in: within, page, hits: messages.map(each => ({ conversation: TALK, message: each })), more: true });
  const searched = apply(started, found('wait', 0, [message(60), message(50)]), found('wait', 1, [message(50), message(40)]), found('other', 2, [message(1)]), found('wait', 0, [message(20)], TALK));
  expect(searched.searched.everywhere?.hits.map(hit => hit.message.number)).toEqual([60, 50, 40]);
  expect(searched.searched.within?.hits.map(hit => hit.message.number)).toEqual([20]);
});

it('catches up from the last change it surely holds', () => {
  // Message 70 comes before the server got to what was missed, and the connection drops again.
  const cut = apply(started, { kind: 'run' }, talk(), page([message(70, 70)]));
  expect(cut.conversations[TALK].change).toBe(60);
  const caught = apply(cut, { kind: 'run' }, talk(), page([message(5, 66, { text: 'Edited' }), message(61, 61), message(70, 70)]), { kind: 'caughtUp' });
  expect(numbers(caught).slice(0, 1)).toEqual([11]);
  expect(numbers(caught).slice(-3)).toEqual([60, 61, 70]);
  expect(caught.conversations[TALK].change).toBe(70);
  // Too much missed: what's held before the newest page goes, since the ones between aren't there.
  const far = apply(started, { kind: 'run' }, talk(), page(run(101, 150), true), { kind: 'caughtUp' });
  expect(numbers(far)[0]).toBe(101);
  // The server says nothing of one with nothing in it, so there's nothing older to ask for or to wait for.
  expect(apply(NO_CHAT, { kind: 'run' }, talk(), { kind: 'caughtUp' }).conversations[TALK].whole).toBe(true);
  // It may have had the memo as a chat of theirs first, with words nobody sealed.
  const own = { kind: 'state', memo: { conversation: TALK, github: JANE } } as Extract<ChatEvent, { kind: 'state' }>;
  expect(started.conversations[TALK].messages).toHaveLength(50);
  expect(apply(started, own).conversations[TALK]).toMatchObject({ memo: true, messages: [] });
  expect(apply(started, own, page([message(1)]), own).conversations[TALK].messages).toHaveLength(1);
  // One the server no longer lists is gone, as is one hidden here or on another device.
  expect(apply(started, { kind: 'run' }, { kind: 'caughtUp' }).conversations).toEqual({});
  expect(apply(started, talk({ status: 'hidden' })).conversations).toEqual({});
  // Without members it's over: they left the server, whatever a search said before.
  const found = apply(started, { kind: 'found', query: 'sam', people: [{ github: SAM, shared: 1, askable: false }] });
  expect(apply(found, talk({ status: 'hidden' })).found).not.toBeNull();
  expect(apply(found, talk({ status: 'hidden', members: [] }))).toMatchObject({ conversations: {}, found: null });
});

it('holds a message until the server sends it back', () => {
  const sending = apply(started, { kind: 'sending', message: { id: id(61), conversation: TALK, text: 'Hi', sentAt: 1 } });
  expect(sending.outbox).toHaveLength(1);
  const unsent = apply(sending, { kind: 'unsent', id: id(61) });
  expect(unsent.outbox[0].unsent).toBe(true);
  // Trying again starts the wait again.
  expect(apply(unsent, { kind: 'sending', message: { id: id(61), conversation: TALK, text: 'Hi', sentAt: 1 } }).outbox).toEqual(sending.outbox);
  expect(apply(unsent, { kind: 'discard', id: id(61) }).outbox).toEqual([]);
  const echoed = apply(sending, page([message(61, 61, { from: JANE, text: 'Hi' })]));
  expect(echoed.outbox).toEqual([]);
  expect(numbers(echoed).at(-1)).toBe(61);
  expect(apply(echoed, { kind: 'link', link: 'off' })).toEqual({ ...NO_CHAT, link: 'off' });
});

it('only acknowledges a send from this person in the intended chat and thread', () => {
  const own = message(61, 61, { from: JANE });
  const other = id(702);
  const send = (to: object) => apply(started, talk({ id: other, members: [{ github: JANE }, { github: { id: 1004, login: 'lee-example' } }] }),
    { kind: 'sending', message: { id: own.id, text: own.text, sentAt: 1, ...to } });
  for (const waiting of [send({ conversation: TALK }), send({ githubID: SAM.id })]) {
    const wrong = apply(waiting, page([message(61)]), { kind: 'messages', conversation: other, gap: false, messages: [own] }, page([{ ...own, thread: id(5) }]));
    expect(wrong.outbox).toHaveLength(1);
    expect(apply(wrong, page([own])).outbox).toHaveLength(0);
  }
});

it('keeps a topic apart from its threads, and a group until it’s gone', () => {
  const HARBOR = id(900);
  const topic = (last: number, more: object = {}): ChatEvent => talk({ members: [{ github: JANE, read: 0 }], topic: { group: HARBOR, name: 'example/harbor#482', last }, ...more });
  const group: ChatEvent = { kind: 'group', id: HARBOR, name: 'example/harbor', general: id(901), people: [{ github: JANE, admin: true }], muted: false, pinned: false };
  const under = (number: number, change = number, more: Partial<ChatMessage> = {}) => message(number, change, { thread: id(11), ...more });
  const caught = apply(NO_CHAT, { kind: 'link', link: 'connected' }, { kind: 'run' }, group, topic(63), page(run(11, 60), true), { kind: 'caughtUp' });
  expect(caught.conversations[TALK]).toMatchObject({ latest: 63, threads: {} });
  // News of a thread nobody opened here only counts as heard; the message it's under says how many replies it has.
  const replies = { count: 1, lastNumber: 64, lastAt: 1, people: [SAM] };
  const news = apply(caught, topic(64), page([message(11, 64, { replies }), under(64, 65)]));
  expect(numbers(news)).toHaveLength(50);
  expect(news.conversations[TALK]).toMatchObject({ change: 65, latest: 64, threads: {}, whole: false });
  expect(news.conversations[TALK].messages[0].replies).toEqual(replies);
  // Opened, it's asked for: what comes meanwhile and its page end up in order, and the topic's own page is untouched.
  const open = apply(news, { kind: 'loading', conversation: TALK, thread: id(11) }, page([under(65, 67)]), asked([under(64, 65)], 65, id(11)));
  expect(open.conversations[TALK].threads[id(11)]).toMatchObject({ whole: true, loading: false });
  expect(open.conversations[TALK].threads[id(11)].messages.map(each => each.number)).toEqual([64, 65]);
  expect(numbers(open)).toHaveLength(50);
  // A resend of a message in a thread says nothing about the topic's older messages.
  expect(apply(open, page([under(65, 67)])).conversations[TALK].whole).toBe(false);
  // A gap may have skipped replies, so the thread is asked for again.
  expect(apply(open, { kind: 'run' }, group, topic(200), page([message(200)], true), { kind: 'caughtUp' }).conversations[TALK].threads).toEqual({});
  // Left, here or on another device, or while away: the group and its topics go.
  expect(apply(open, { kind: 'gone', group: HARBOR })).toMatchObject({ groups: {}, conversations: {} });
  expect(apply(open, { kind: 'run' }, { kind: 'caughtUp' })).toMatchObject({ groups: {}, conversations: {} });
});

it('says how far each file is, and lists files a page at a time', () => {
  const file = (number: number) => ({ id: id(number), name: `${number}.png`, size: 10 });
  const sending = apply(started, { kind: 'sending', message: { id: id(61), conversation: TALK, text: '', files: [file(1), file(2)], sentAt: 1 } }, { kind: 'uploaded', id: id(61), file: id(1), there: 10 },
    { kind: 'uploaded', id: id(61), file: id(2), there: 4 });
  expect(sending.outbox[0].there).toEqual({ [id(1)]: 10, [id(2)]: 4 });
  const left = apply(sending, { kind: 'leftOut', id: id(61), file: id(1) });
  expect(left.outbox[0].files).toEqual([file(2)]);
  expect(apply(left, { kind: 'leftOut', id: id(61), file: id(2) }).outbox).toEqual([]);
  const worded = apply(started, { kind: 'sending', message: { id: id(61), conversation: TALK, text: 'Hi', files: [file(1)], sentAt: 1 } }, { kind: 'leftOut', id: id(61), file: id(1) });
  expect(worded.outbox).toEqual([expect.objectContaining({ text: 'Hi', files: undefined })]);

  const list = (page: number, ...numbers: number[]): ChatEvent => ({ kind: 'listedFiles', which: 'pictures', in: TALK, page, count: 5,
    files: numbers.map(number => ({ file: file(number), conversation: TALK, message: id(number), number, from: SAM, sentAt: number })) });
  const shown = (state: ChatState) => state.files[filesKey({ which: 'pictures', in: TALK })]?.files.map(each => each.number);
  const listed = apply(started, list(1, 3), list(0, 5, 4), list(1, 4, 3), list(3, 1));
  expect(shown(listed)).toEqual([5, 4, 3]);
  expect(shown(apply(listed, list(0, 6, 5)))).toEqual([6, 5]);
  // Nothing came after them, though the server counts more: a page asked for again and again wouldn't bring it.
  expect(apply(listed, list(2)).files[filesKey({ which: 'pictures', in: TALK })]).toMatchObject({ page: 2, count: 3 });
});

it('removes files from unopened replies and ignores stale lists and messages after deletion', () => {
  const thread = id(12);
  const pictures = [91, 92].map(number => ({ id: id(number), name: `${number}.png`, size: 20, picture: { width: 2, height: 1 } }));
  const reply = message(61, 61, { thread, files: pictures });
  const files = pictures.map(file => ({ file, conversation: TALK, message: reply.id, thread, number: 61, from: SAM, sentAt: 1 }));
  const listed = { kind: 'listedFiles' as const, which: 'pictures' as const, in: TALK, page: 0, count: files.length, files };
  const mine = { ...listed, which: 'mine' as const, in: undefined };
  const open = apply(started, listed, mine);
  const changed = apply(open, page([{ ...reply, files: [pictures[1]], change: 62 }]));
  expect(changed.conversations[TALK].threads).toEqual({});
  for (const list of [listed, mine]) expect(changed.files[filesKey(list)]).toMatchObject({ count: 1, files: [files[1]] });
  const removed = apply(changed, page([{ ...reply, change: 63, deleted: true, files: undefined }]));
  for (const now of [removed, apply(removed, page([reply]), listed, mine)]) {
    for (const list of [listed, mine]) expect(now.files[filesKey(list)]).toMatchObject({ count: 0, files: [] });
  }
  const first = apply(started, page([{ ...reply, change: 62, files: undefined }]), listed);
  expect(first.files[filesKey(listed)]).toMatchObject({ count: 0, files: [] });
});

it('takes what a server sends without end, one copy for all that comes at once', () => {
  const many = (count: number, event: (number: number) => object) => Array.from({ length: count }, (_, number) => event(number) as ChatEvent);
  const chats = many(20_000, number => ({ ...talk(), id: id(number) }));
  const own = new WeakSet<object>();
  const started = performance.now();
  const full = [...chats, ...many(20_000, number => ({ ...page([message(number + 1)]), conversation: id(7) })), ...many(5_000, number => ({ ...page([message(1, number + 2)]), conversation: id(7) })),
    ...many(20_000, number => ({ kind: 'group', id: id(number), name: 'example/harbor' })), ...many(20_000, number => ({ kind: 'listedFiles', which: 'pictures', in: id(number), page: 0, count: 0, files: [] })),
    ...many(5_000, () => ({ kind: 'caughtUp' })), ...many(5_000, number => ({ kind: 'gone', group: id(30_000 + number) }))].reduce((state, event) => applied(state, event, own), NO_CHAT);
  // Minutes, with a copy for each.
  expect(performance.now() - started).toBeLessThan(20_000);
  expect([full.conversations, full.groups, full.files, full.conversations[id(7)].messages].map(each => Object.keys(each).length)).toEqual([20_000, 20_000, 20_000, 20_000]);
  expect(full.conversations[id(7)].messages[0].change).toBe(5_001);
  // Whatever came along with the end of it is gone with it.
  expect(Object.keys(apply(full, { kind: 'link', link: 'off' }, chats[1]).conversations)).toEqual([id(1)]);
}, 60_000);
