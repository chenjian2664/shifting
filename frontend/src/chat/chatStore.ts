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
import { applied, NO_CHAT, type ChatAction, type ChatMessage, type ChatNotifications, type ChatPrivacy, type ChatState, type ChatUpdate, type ChatWho } from '@shifting/remote/contracts';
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
/** Who may message you, as chosen when chat was turned on, until the server says so, too: a connection, or Shifting, can end before it heard. */
const chosen = keptMap('shifting.chat-who', 1, (value): value is ChatWho => value === 'friends' || value === 'shared' || value === 'anyone');

function take(update: ChatUpdate): void {
  if (held === null) early.push(update);
  else if (update.number > held) {
    held = update.number;
    const own = new WeakSet<object>();
    const { people } = state;
    for (const event of update.events) state = applied(state, event, own);
    // Off once the server had said who's here: signed out, so what was chosen isn't the next account's. Before that it's only how a start can begin.
    if (people !== null && state.link === 'off') chosen.delete('who');
    notify();
  }
}

/** Asks main where it stands: once as the window first shows any of it, and again where that failed. */
export async function readChat(): Promise<void> {
  try {
    const snapshot = await window.bridge.getChat();
    held = snapshot.number;
    state = snapshot.state;
    unread = null;
    for (const update of early) take(update);
    early = [];
  }
  catch (failure) { unread = errorMessage(failure); }
  notify();
}

function subscribe(listener: () => void): () => void {
  const stop = listen(listener);
  if (!started) {
    started = true;
    // A window whose bridge has no chat (a test's, say) shows none.
    Promise.resolve().then(() => { window.bridge.onChat(take); return readChat(); }).then(() => { if (chosen.get('who') !== undefined) told = sayWho(); }).catch(() => undefined);
  }
  return stop;
}

/** One part of the chat, drawn again when it changes; `select` returns what the state holds or a plain value, never a new object. */
export function useChat<T>(select: (state: ChatState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(NO_CHAT));
}

export const useChatUnread = (): string | null => useSyncExternalStore(subscribe, () => unread, () => null);

/** The message sent under `id` once the server has it; null when it was taken off the outbox instead. */
export function whenSent(id: string): Promise<ChatMessage | null> {
  return new Promise(resolve => {
    let waited = false;
    const look = () => {
      const message = Object.values(state.conversations).flatMap(held => [held, ...Object.values(held.threads)]).flatMap(held => held.messages).find(each => each.id === id);
      const waits = state.outbox.some(waiting => waiting.id === id);
      if (message === undefined && (waits || !waited)) { waited ||= waits; return; }
      stop();
      resolve(message ?? null);
    };
    const stop = subscribe(look);
    look();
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
const holds = <T extends object>(kept: T, part: Partial<T>) => (Object.keys(part) as (keyof T)[]).every(key => kept[key] === part[key]);

/** Changes who can reach you or what notifies you, over what holds by then. It has once the window's own copy says so. */
export async function saveChatSettings({ privacy = {}, notifications = {} }: { privacy?: Partial<ChatPrivacy>; notifications?: Partial<ChatNotifications> }): Promise<void> {
  const { people } = state;
  if (people === null) return;
  await window.bridge.chat({ kind: 'settings', privacy: { ...people.privacy, ...privacy }, notifications: { ...people.notifications, ...notifications } });
  const { promise, resolve } = Promise.withResolvers<void>();
  const look = () => { if (state.people !== null && holds(state.people.privacy, privacy) && holds(state.people.notifications, notifications)) resolve(); };
  const stop = subscribe(look), timer = setTimeout(resolve, NEWS_MS);
  look();
  await promise;
  stop();
  clearTimeout(timer);
}

/** Settles once the server keeps who may message you, where that was left to say. */
let told: Promise<unknown> = Promise.resolve();
let saying: Promise<void> | null = null;

/** Says it once with each connection, until the server's own word is what was chosen. */
function sayWho(): Promise<void> {
  return saying ??= new Promise<void>(resolve => {
    let said = false;
    const look = () => {
      const { people, link } = state;
      const messages = chosen.get('who');
      if (messages === undefined || people?.privacy.messages === messages) {
        chosen.delete('who');
        stop();
        resolve();
      }
      else if (link !== 'connected') said = false;
      else if (people !== null && !said) {
        said = true;
        void window.bridge.chat({ kind: 'settings', privacy: { ...people.privacy, messages }, notifications: people.notifications }).catch(() => undefined);
      }
    };
    const stop = subscribe(look);
  }).finally(() => { saying = null; });
}

/** Turns chat on; who may message you, once chosen, is said as soon as the server answers, wherever the window is by then. */
export async function turnOnChat(messages: ChatWho | null): Promise<void> {
  if (messages !== null) {
    chosen.set('who', messages);
    told = sayWho();
  }
  try { await window.bridge.turnChat(true); }
  catch (failure) {
    chosen.delete('who');
    throw failure;
  }
}

/** Before Shifting starts again: what turning chat on left to say is said, or ten seconds went by without the server. */
export const chatTold = (): Promise<unknown> => Promise.race([told, new Promise(done => { setTimeout(done, 10_000); })]);
