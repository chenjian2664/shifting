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
import { afterEach, expect, it, vi } from 'vitest';
import { applyChat, chatMembershipId, NO_CHAT, type ChatEvent, type ChatSnapshot, type ChatUpdate, type ChatWho } from '@shifting/remote/contracts';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** The window's side of chat, as it starts with this much kept on the Mac. */
async function start(bridge: object, kept = new Map<string, string>()) {
  vi.resetModules();
  vi.stubGlobal('window', { bridge, localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });
  return { ...await import('./chatStore'), kept };
}

const enrollment = { server: 'chat.example.com', from: 1, deviceID: 'mac', joinedAt: 42 };
const people = (messages: ChatWho): Extract<ChatEvent, { kind: 'state' }> => ({ kind: 'state', privacy: { messages, requests: 'anyone', findable: false, receipts: true },
  notifications: { direct: true, mentions: true, groups: false, showText: false }, friends: [], incoming: [], outgoing: [], blocked: [] });

it('starts from what main holds, takes no update twice, and says who may message you as soon as the server answers', async () => {
  let tell: (update: ChatUpdate) => void = () => undefined;
  const snapshot = Promise.withResolvers<ChatSnapshot>();
  const chat = vi.fn(() => Promise.resolve());
  const { chatTold, turnOnChat } = await start({ chat, turnChat: () => Promise.resolve(null), getChat: () => snapshot.promise, onChat: (callback: typeof tell) => { tell = callback; return () => undefined; } });
  await turnOnChat('friends', enrollment);
  const membership = await chatMembershipId(enrollment);
  const told = vi.fn();
  void chatTold().then(told);
  await Promise.resolve();
  // Main told of these while the window asked for its state: the first is in it already, so only the second adds to it.
  tell({ number: 4, events: [people('shared')] });
  tell({ number: 5, events: [{ kind: 'link', link: 'connected' }] });
  snapshot.resolve({ number: 4, state: applyChat({ ...NO_CHAT, membership }, { kind: 'link', link: 'connecting' }) });
  await vi.waitFor(() => tell({ number: 5, events: [people('shared')] }));
  await new Promise(done => setTimeout(done, 0));
  expect(chat).not.toHaveBeenCalled();
  expect(told).not.toHaveBeenCalled();
  tell({ number: 6, events: [people('shared')] });
  expect(chat.mock.calls).toEqual([[{ kind: 'settings', privacy: { messages: 'friends', requests: 'anyone', findable: false, receipts: true }, notifications: { direct: true, mentions: true, groups: false, showText: false } }, { membership }]]);
  await Promise.resolve();
  expect(told).not.toHaveBeenCalled();
  tell({ number: 7, events: [people('friends')] });
  await vi.waitFor(() => expect(told).toHaveBeenCalled());
  // Once the server keeps it, a later change is the person's own.
  tell({ number: 8, events: [people('shared')] });
  expect(chat).toHaveBeenCalledOnce();
});

it('says who may message you with each connection until the server keeps it, also after Shifting started again, but never for another account', async () => {
  let tell: (update: ChatUpdate) => void = () => undefined;
  let number = 0;
  const hears = (...events: ChatEvent[]) => tell({ number: ++number, events });
  const chat = vi.fn(() => Promise.reject(new Error('The connection closed')));
  const bridge = { chat, turnChat: () => Promise.resolve(null), getChat: () => Promise.resolve({ number, state: NO_CHAT }), onChat: (callback: typeof tell) => { tell = callback; return () => undefined; } };
  const said = () => chat.mock.calls.length;
  const membership = await chatMembershipId(enrollment);
  const connects = () => hears({ kind: 'membership', id: membership }, { kind: 'link', link: 'connecting' }, { kind: 'link', link: 'connected' }, people('shared'));
  const first = await start(bridge);
  await first.turnOnChat('friends', enrollment);
  await new Promise(done => setTimeout(done, 0));
  hears({ kind: 'link', link: 'connecting' }, { kind: 'link', link: 'off' });
  connects();
  hears(people('shared'));
  expect(said()).toBe(1);
  hears({ kind: 'link', link: 'connecting' });
  connects();
  expect(said()).toBe(2);

  // Shifting ends before the server heard.
  const again = await start(bridge, first.kept);
  const watched = again.whenSent({ id: 'none' });
  await new Promise(done => setTimeout(done, 0));
  connects();
  expect(said()).toBe(3);
  expect(chat).toHaveBeenLastCalledWith(expect.objectContaining({ privacy: expect.objectContaining({ messages: 'friends' }) as unknown }), { membership });
  // Signed out, it's the next account's to choose.
  hears({ kind: 'link', link: 'off' });
  connects();
  expect(said()).toBe(3);
  void watched;
});

it('says a pending onboarding choice immediately when the first snapshot is already connected', async () => {
  const chat = vi.fn(() => Promise.resolve());
  const membership = await chatMembershipId(enrollment);
  const state = applyChat({ ...NO_CHAT, link: 'connected', membership }, people('shared'));
  const kept = new Map([['shifting.chat-who', JSON.stringify([['who', { membership, messages: 'friends' }]])]]);
  const store = await start({ chat, getChat: async () => ({ number: 1, state }), onChat: () => undefined }, kept);
  void store.whenSent({ id: 'none' });
  await vi.waitFor(() => expect(chat).toHaveBeenCalledOnce());
  expect(chat).toHaveBeenCalledWith(expect.objectContaining({ privacy: expect.objectContaining({ messages: 'friends' }) as unknown }), { membership });
});

it('never applies onboarding to a different membership after a restart without a sign-out event', async () => {
  const chat = vi.fn(() => Promise.resolve());
  const first = await start({ chat, turnChat: async () => null, getChat: async () => ({ number: 0, state: NO_CHAT }), onChat: () => undefined });
  await expect(first.turnOnChat('anyone', null)).rejects.toThrow('confirm this device');
  await first.turnOnChat('anyone', enrollment);
  for (const other of [{ server: 'other.example.com' }, { from: 2 }, { joinedAt: 43 }, { key: 'a'.repeat(64) }, { deviceID: 'another' }]) {
    const membership = await chatMembershipId({ ...enrollment, ...other });
    const state = applyChat({ ...NO_CHAT, link: 'connected', membership }, people('friends'));
    const store = await start({ chat, getChat: async () => ({ number: 1, state }), onChat: () => undefined }, new Map(first.kept));
    void store.whenSent({ id: 'none' });
    await new Promise(done => setTimeout(done, 0));
    expect(store.currentChat().membership).toBe(membership);
    expect(chat).not.toHaveBeenCalled();
  }
});

it('keeps unconfirmed privacy edits across a timeout and a delayed echo, only for the same account', async () => {
  vi.useFakeTimers();
  let tell: (update: ChatUpdate) => void = () => undefined;
  const chat = vi.fn(() => Promise.resolve());
  const state = applyChat({ ...NO_CHAT, link: 'connected', membership: 'first' }, people('shared'));
  const store = await start({ chat, getChat: async () => ({ number: 1, state }), onChat: (callback: typeof tell) => { tell = callback; } });
  void store.whenSent({ id: 'none' });
  await vi.advanceTimersByTimeAsync(0);
  const first = expect(store.saveChatSettings({ privacy: { messages: 'friends' } })).rejects.toThrow('confirmed');
  await vi.advanceTimersByTimeAsync(2_001);
  await first;
  tell({ number: 2, events: [{ kind: 'link', link: 'connecting' }, { kind: 'link', link: 'connected' }, people('shared')] });
  const second = store.saveChatSettings({ notifications: { direct: false } });
  const friends = people('friends');
  const both = { ...friends, notifications: { ...friends.notifications, direct: false } };
  expect(chat).toHaveBeenLastCalledWith({ kind: 'settings', privacy: both.privacy, notifications: both.notifications }, { membership: 'first' });
  tell({ number: 3, events: [friends] });
  tell({ number: 4, events: [both] });
  await second;
  const session = store.chatSession();
  const third = store.saveChatSettings({ privacy: { receipts: false } });
  tell({ number: 5, events: [{ kind: 'link', link: 'off' }, { kind: 'link', link: 'connected' }, people('shared')] });
  await expect(third).rejects.toThrow('account changed');
  await expect(store.saveChatSettings({ notifications: { direct: true } }, session)).rejects.toThrow('account changed');
  expect(chat).toHaveBeenCalledTimes(3);
});

it.each(['discard', 'retry'])('waits for an explicit %s of a wider audience after timeout, reconnect and an unrelated write', async decision => {
  vi.useFakeTimers();
  let tell: (update: ChatUpdate) => void = () => undefined;
  const chat = vi.fn(() => Promise.resolve());
  const friends = people('friends');
  const state = applyChat({ ...NO_CHAT, link: 'connected', membership: 'first' }, friends);
  const store = await start({ chat, getChat: async () => ({ number: 1, state }), onChat: (callback: typeof tell) => { tell = callback; } });
  void store.whenSent({ id: 'none' });
  await vi.advanceTimersByTimeAsync(0);
  const wider = { privacy: { messages: 'anyone' as const, receipts: true, findable: true }, notifications: { showText: true } };
  const first = expect(store.saveChatSettings(wider)).rejects.toThrow('confirmed');
  await vi.advanceTimersByTimeAsync(2_001);
  await first;
  tell({ number: 2, events: [{ kind: 'link', link: 'connecting' }, { kind: 'link', link: 'connected' }, friends] });
  const second = store.saveChatSettings({ notifications: { direct: false } });
  const notifications = { ...friends.notifications, direct: false };
  expect(chat).toHaveBeenLastCalledWith({ kind: 'settings', privacy: friends.privacy, notifications }, { membership: 'first' });
  tell({ number: 3, events: [{ ...friends, notifications }] });
  await second;
  const changes = store.pendingSettings();
  expect(changes).toEqual({ privacy: { messages: 'anyone', findable: true }, notifications: { showText: true } });
  if (!changes) throw new Error('Missing changes');
  if (decision === 'discard') {
    store.discardChatSettings(changes);
    expect(chat).toHaveBeenCalledTimes(2);
  }
  else {
    const retry = store.saveChatSettings(changes);
    const saved = { privacy: { ...friends.privacy, ...changes.privacy }, notifications: { ...notifications, ...changes.notifications } };
    expect(chat).toHaveBeenLastCalledWith({ kind: 'settings', ...saved }, { membership: 'first' });
    tell({ number: 4, events: [{ ...friends, ...saved }] });
    await retry;
  }
  expect(store.pendingSettings()).toBeNull();
});

it('confirms delivery only from the original member in the selected conversation and thread', async () => {
  const you = { id: 1, login: 'you-example' };
  const other = { id: 2, login: 'other-example' };
  const state = applyChat({ ...NO_CHAT, membership: 'first' }, { kind: 'conversation', id: 'topic', members: [{ github: you }], status: 'open', unread: 0, mentions: 0, muted: false, pinned: false });
  let tell: (update: ChatUpdate) => void = () => undefined;
  const store = await start({ getChat: async () => ({ number: 1, state }), onChat: (callback: typeof tell) => { tell = callback; } });
  void store.whenSent({ id: 'none' });
  await vi.waitFor(() => expect(store.currentChat().membership).toBe('first'));
  const sent = { id: 'one', conversation: 'topic', thread: 'parent' };
  const message = { id: sent.id, thread: sent.thread, number: 1, change: 1, from: you, text: 'Hello', reaches: [], sentAt: 1, deleted: false, reactions: [] };
  const echo = { kind: 'messages' as const, conversation: sent.conversation, messages: [message], gap: false };
  const delivered = store.whenSent(sent);
  tell({ number: 2, events: [{ ...echo, conversation: 'elsewhere' }, { ...echo, messages: [{ ...message, from: other }, { ...message, thread: 'other' }] }, echo] });
  await expect(delivered).resolves.toEqual({ conversation: 'topic', message });
  const pending = store.whenSent(sent);
  tell({ number: 3, events: [{ kind: 'membership', id: 'second' }, echo] });
  await expect(pending).resolves.toBeNull();
});
