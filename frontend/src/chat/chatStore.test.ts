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
import { applyChat, NO_CHAT, type ChatEvent, type ChatSnapshot, type ChatUpdate } from '@shifting/remote/contracts';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** The window's side of chat, as it starts with this much kept on the Mac. */
async function start(bridge: object, kept = new Map<string, string>()) {
  vi.resetModules();
  vi.stubGlobal('window', { bridge, localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });
  return { ...await import('./chatStore'), kept };
}

const people = (messages: 'friends' | 'shared'): ChatEvent => ({ kind: 'state', privacy: { messages, requests: 'anyone', findable: false, receipts: true },
  notifications: { direct: true, mentions: true, groups: false, showText: false }, friends: [], incoming: [], outgoing: [], blocked: [] });

it('starts from what main holds, takes no update twice, and says who may message you as soon as the server answers', async () => {
  let tell: (update: ChatUpdate) => void = () => undefined;
  const snapshot = Promise.withResolvers<ChatSnapshot>();
  const chat = vi.fn(() => Promise.resolve());
  const { chatTold, turnOnChat } = await start({ chat, turnChat: () => Promise.resolve(null), getChat: () => snapshot.promise, onChat: (callback: typeof tell) => { tell = callback; return () => undefined; } });
  await turnOnChat('friends');
  const told = vi.fn();
  void chatTold().then(told);
  await Promise.resolve();
  // Main told of these while the window asked for its state: the first is in it already, so only the second adds to it.
  tell({ number: 4, events: [people('shared')] });
  tell({ number: 5, events: [{ kind: 'link', link: 'connected' }] });
  snapshot.resolve({ number: 4, state: applyChat(NO_CHAT, { kind: 'link', link: 'connecting' }) });
  await vi.waitFor(() => tell({ number: 5, events: [people('shared')] }));
  await new Promise(done => setTimeout(done, 0));
  expect(chat).not.toHaveBeenCalled();
  expect(told).not.toHaveBeenCalled();
  tell({ number: 6, events: [people('shared')] });
  expect(chat.mock.calls).toEqual([[{ kind: 'settings', privacy: { messages: 'friends', requests: 'anyone', findable: false, receipts: true }, notifications: { direct: true, mentions: true, groups: false, showText: false } }]]);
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
  const connects = () => hears({ kind: 'link', link: 'connecting' }, { kind: 'link', link: 'connected' }, people('shared'));
  const first = await start(bridge);
  await first.turnOnChat('friends');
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
  const watched = again.whenSent('none');
  await new Promise(done => setTimeout(done, 0));
  connects();
  expect(said()).toBe(3);
  expect(chat).toHaveBeenLastCalledWith(expect.objectContaining({ privacy: expect.objectContaining({ messages: 'friends' }) as unknown }));
  // Signed out, it's the next account's to choose.
  hears({ kind: 'link', link: 'off' });
  connects();
  expect(said()).toBe(3);
  void watched;
});

it('says a pending onboarding choice immediately when the first snapshot is already connected', async () => {
  const chat = vi.fn(() => Promise.resolve());
  const state = applyChat({ ...NO_CHAT, link: 'connected' }, people('shared'));
  const kept = new Map([['shifting.chat-who', JSON.stringify([['who', 'friends']])]]);
  const store = await start({ chat, getChat: async () => ({ number: 1, state }), onChat: () => undefined }, kept);
  void store.whenSent('none');
  await vi.waitFor(() => expect(chat).toHaveBeenCalledOnce());
  expect(chat).toHaveBeenCalledWith(expect.objectContaining({ privacy: expect.objectContaining({ messages: 'friends' }) as unknown }));
});

it('keeps unconfirmed privacy edits across a timeout and a delayed echo, only for the same account', async () => {
  vi.useFakeTimers();
  let tell: (update: ChatUpdate) => void = () => undefined;
  const chat = vi.fn(() => Promise.resolve());
  const state = applyChat({ ...NO_CHAT, link: 'connected' }, people('shared'));
  const store = await start({ chat, getChat: async () => ({ number: 1, state }), onChat: (callback: typeof tell) => { tell = callback; } });
  void store.whenSent('none');
  await vi.advanceTimersByTimeAsync(0);
  const first = expect(store.saveChatSettings({ privacy: { messages: 'friends' } })).rejects.toThrow('confirmed');
  await vi.advanceTimersByTimeAsync(2_001);
  await first;
  const second = store.saveChatSettings({ notifications: { direct: false } });
  const friends = people('friends');
  if (friends.kind !== 'state') throw new Error('Missing people');
  const both = { ...friends, notifications: { ...friends.notifications, direct: false } };
  expect(chat).toHaveBeenLastCalledWith({ kind: 'settings', privacy: both.privacy, notifications: both.notifications });
  tell({ number: 2, events: [friends] });
  tell({ number: 3, events: [both] });
  await second;
  const session = store.chatSession();
  const third = store.saveChatSettings({ privacy: { receipts: false } });
  tell({ number: 4, events: [{ kind: 'link', link: 'off' }, { kind: 'link', link: 'connected' }, people('shared')] });
  await expect(third).rejects.toThrow('account changed');
  await expect(store.saveChatSettings({ notifications: { direct: true } }, session)).rejects.toThrow('account changed');
  expect(chat).toHaveBeenCalledTimes(3);
});
