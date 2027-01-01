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
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { applied, chatMembershipId, NO_CHAT, type ChatAction, type ChatEvent, type ChatMembership, type ChatMessage, type ChatNotifications, type ChatPrivacy, type ChatState, type ChatUpdate, type ChatWho } from '@shifting/remote/contracts';
import { errorMessage } from '../errorMessage';
import { keptMap } from '../home/keptMap';
import { createListeners } from '../listeners';

// The window's copy of the chat main keeps: main's state as it opened, then each event main applies to its own.
let state = NO_CHAT;
/** The last update held; null until main said where it stands, while `early` keeps what comes meanwhile. */
let held: number | null = null;
let early: ChatUpdate[] = [];
/** Why main couldn't say where it stands. */
let unread: string | null = null;
let started = false;
const { subscribe: listen, notify } = createListeners();
const reset = createListeners();
export const onChatReset = reset.subscribe;
const listeners = new Set<(event: ChatEvent) => void>();
export function onChatEvent(listener: (event: ChatEvent) => void): () => void {
  start();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
let session = 0;
export const chatSession = (): number => session;
export const currentChat = (): ChatState => state;
type Delivery = { conversation: string; message: ChatMessage };
const deliveries = new Map<string, (delivery: Delivery | null) => void>();
/** Who may message you, as chosen when chat was turned on, until the server says so, too: a connection, or Shifting, can end before it heard. */
type Choice = { membership: string; messages: ChatWho };
const chosen = keptMap('shifting.chat-who', 1, (value): value is Choice => typeof value === 'object' && value !== null
  && 'membership' in value && typeof value.membership === 'string' && 'messages' in value && (value.messages === 'friends' || value.messages === 'shared' || value.messages === 'anyone'));

function resetSession(before: ChatState): void {
  // Before the first connection, off can just mean the helper hasn't answered yet.
  if (before.people !== null || before.membership !== undefined) chosen.delete('who');
  pending = null;
  session++;
  for (const finish of deliveries.values()) finish(null);
  reset.notify();
}

function take(update: ChatUpdate): void {
  if (held === null) early.push(update);
  else if (update.number > held) {
    held = update.number;
    const own = new WeakSet<object>();
    for (const event of update.events) {
      const before = state;
      state = applied(state, event, own);
      if (event.kind === 'link' && event.link === 'off' || before.membership !== undefined && before.membership !== state.membership) {
        resetSession(before);
      }
      if (event.kind === 'messages' && deliveries.size > 0) {
        for (const message of event.messages) deliveries.get(message.id)?.({ conversation: event.conversation, message });
      }
      if (event.kind === 'discard') deliveries.get(event.id)?.(null);
      if (event.kind === 'state') reconcileSettings();
      for (const listener of listeners) listener(event);
    }
    notify();
  }
}

/** Asks main where it stands: once as the window first shows any of it, and again where that failed. */
export async function readChat(): Promise<void> {
  try {
    const snapshot = await window.bridge.getChat();
    if (held !== null && snapshot.number < held) return;
    const before = state;
    held = snapshot.number;
    state = snapshot.state;
    if (before.membership !== undefined && before.membership !== state.membership) resetSession(before);
    reconcileSettings();
    unread = null;
    for (const update of early) take(update);
    early = [];
  }
  catch (failure) { unread = errorMessage(failure); }
  notify();
}

function start(): void {
  if (!started) {
    started = true;
    // A window whose bridge has no chat (a test's, say) shows none.
    Promise.resolve().then(() => { window.bridge.onChat(take); return readChat(); }).then(() => { if (chosen.get('who') !== undefined) told = sayWho(); }).catch(() => undefined);
  }
}

function subscribe(listener: () => void): () => void {
  start();
  return listen(listener);
}

/** One part of the chat, drawn again when it changes; `select` returns what the state holds or a plain value, never a new object. */
export function useChat<T>(select: (state: ChatState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(NO_CHAT));
}

export const useChatUnread = (): string | null => useSyncExternalStore(subscribe, () => unread, () => null);

/** Watch before sending. An echo can arrive after its thread was unloaded, or before the send call returns. */
export function whenSent({ id, conversation, thread }: { id: string; conversation?: string; thread?: string }, signal?: AbortSignal): Promise<Delivery | null> {
  return new Promise(resolve => {
    const sender = state.conversations[conversation ?? '']?.members[0]?.github.id;
    start();
    const cancel = () => finish(null);
    const finish = (delivery: Delivery | null) => {
      if (delivery !== null && (delivery.conversation !== conversation || delivery.message.thread !== thread || delivery.message.from.id !== sender)) return;
      deliveries.delete(id);
      signal?.removeEventListener('abort', cancel);
      resolve(delivery);
    };
    deliveries.set(id, finish);
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, { once: true });
  });
}

/** Asks the server for one thing, says whether it went, and keeps why it couldn't; what changed comes back through `useChat`. */
export function useChatAct() {
  const [error, setError] = useState<string | null>(null);
  const connected = useChat(({ link }) => link === 'connected');
  // Once the server is back, a reason from before is not true any more.
  useEffect(() => { if (connected) setError(null); }, [connected]);
  const act = useCallback((action: ChatAction): Promise<boolean> => window.bridge.chat(action).then(() => { setError(null); return true; }, failure => { setError(errorMessage(failure)); return false; }), []);
  return { act, error };
}

/** How long a change waits for the server's news of it, which mostly comes just after the answer. */
const NEWS_MS = 2_000;
export class UnconfirmedSettings extends Error {}
const holds = <T extends object>(kept: T, part: Partial<T>) => (Object.keys(part) as (keyof T)[]).every(key => kept[key] === part[key]);

type Changes = { privacy: Partial<ChatPrivacy>; notifications: Partial<ChatNotifications> };
let pending: Changes | null = null;
export const pendingSettings = (): Changes | null => pending;
const confirmed = ({ privacy, notifications }: Changes) => state.people !== null && holds(state.people.privacy, privacy) && holds(state.people.notifications, notifications);

function reconcileSettings(): void {
  if (state.people === null || pending === null) return;
  const { privacy, notifications } = pending;
  const rest = <T extends object>(saved: T, edits: Partial<T>): Partial<T> => {
    const remaining = { ...edits };
    for (const key of Object.keys(edits) as (keyof T)[]) if (saved[key] === edits[key]) delete remaining[key];
    return remaining;
  };
  pending = confirmed(pending) ? null : { privacy: rest(state.people.privacy, privacy), notifications: rest(state.people.notifications, notifications) };
}

export function discardChatSettings(changes: Changes): void {
  if (pending !== changes) return;
  pending = null;
  notify();
}

/** A settings write replaces the whole record. Only a fresh choice can widen a confirmed audience or turn sharing on. */
function restrictions(privacy: ChatPrivacy): Changes {
  const choice = chosen.get('who');
  const messages = pending?.privacy.messages ?? (choice?.membership === state.membership ? choice?.messages : undefined);
  const audience = { friends: 0, shared: 1, anyone: 2 };
  return {
    privacy: {
      ...(messages !== undefined && audience[messages] < audience[privacy.messages] ? { messages } : {}),
      ...(pending?.privacy.requests === 'shared' ? { requests: 'shared' } : {}),
      ...(pending?.privacy.findable === false ? { findable: false } : {}),
      ...(pending?.privacy.receipts === false ? { receipts: false } : {}),
      ...(pending?.privacy.cover === true && privacy.cover !== undefined ? { cover: true } : {}),
    },
    notifications: Object.fromEntries(Object.entries(pending?.notifications ?? {}).filter(([, enabled]) => !enabled)),
  };
}

export async function saveChatSettings(part: Partial<Changes>, owner = session): Promise<void> {
  const { people, membership } = state;
  if (people === null || membership === undefined || owner !== session) throw new Error('The chat account changed.');
  const limits = restrictions(people.privacy);
  const next = { privacy: { ...limits.privacy, ...part.privacy }, notifications: { ...limits.notifications, ...part.notifications } };
  await window.bridge.chat({ kind: 'settings', privacy: { ...people.privacy, ...next.privacy }, notifications: { ...people.notifications, ...next.notifications } }, { membership });
  if (owner === session && part.privacy?.messages !== undefined) chosen.delete('who');
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const look = () => {
    if (owner !== session) reject(new Error('The chat account changed.'));
    else if (confirmed(next)) resolve();
  };
  const stop = subscribe(look);
  const timer = setTimeout(() => reject(new UnconfirmedSettings('The server hasn’t confirmed your chat settings.')), NEWS_MS);
  look();
  try { await promise; }
  finally {
    stop();
    clearTimeout(timer);
    if (owner === session) {
      pending = { privacy: { ...pending?.privacy, ...part.privacy }, notifications: { ...pending?.notifications, ...part.notifications } };
      reconcileSettings();
      notify();
    }
  }
}

/** Settles once the server keeps who may message you, where that was left to say. */
let told: Promise<unknown> = Promise.resolve();
let saying: Promise<void> | null = null;

/** Says it once with each connection, until the server's own word is what was chosen. */
function sayWho(): Promise<void> {
  return saying ??= new Promise<void>(resolve => {
    let said = false;
    const look = () => {
      const { people, link, membership } = state;
      const choice = chosen.get('who');
      if (choice === undefined || membership !== undefined && (membership !== choice.membership || people?.privacy.messages === choice.messages)) {
        chosen.delete('who');
        stop();
        resolve();
      }
      else if (link !== 'connected') said = false;
      else if (membership !== undefined && people !== null && !said) {
        said = true;
        const limits = restrictions(people.privacy);
        void window.bridge.chat({ kind: 'settings', privacy: { ...people.privacy, ...limits.privacy, messages: choice.messages },
          notifications: { ...people.notifications, ...limits.notifications } }, { membership }).catch(() => undefined);
      }
    };
    const stop = subscribe(look);
    look();
  }).finally(() => { saying = null; });
}

/** Turns chat on; who may message you, once chosen, is said as soon as the server answers, wherever the window is by then. */
export async function turnOnChat(messages: ChatWho | null, enrollment: ChatMembership | null): Promise<void> {
  if (messages !== null) {
    if (enrollment === null) throw new Error('Wait for the server to confirm this device, then try again.');
    chosen.set('who', { membership: await chatMembershipId(enrollment), messages });
    told = sayWho();
  }
  else chosen.delete('who');
  try { await window.bridge.turnChat(true); }
  catch (failure) {
    chosen.delete('who');
    throw failure;
  }
}

/** Before Shifting starts again: what turning chat on left to say is said, or ten seconds went by without the server. */
export const chatTold = (): Promise<unknown> => Promise.race([told, new Promise(done => { setTimeout(done, 10_000); })]);
