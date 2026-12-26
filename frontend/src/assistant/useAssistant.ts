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
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { pollVisible } from '../ide/pollVisible';
import { errorMessage } from '../errorMessage';
import { isInView, useShowsHold } from '../home/hold';
import { usePutAway } from '../home/useTodayAgenda';
import { createListeners } from '../listeners';
import { say } from '../said';
import type { MessageFile } from './MessageFiles';
import type { AssistantAskDto, AssistantIntent, AssistantItemDto, AssistantSummaryDto, AssistantTargetDto, AssistantViewDto } from '../types';

/** How often the open panel looks again while a reply is being written. */
const RUNNING_POLL_MS = 1000;
/** And otherwise, so what a task writes back into the conversation shows while the panel stays open. */
const OPEN_POLL_MS = 5000;

const ON_ITS_WAY = 'sending:';
/** Whether a message is drawn before the server has it. */
export const onItsWay = (item: AssistantItemDto): boolean => item.id.startsWith(ON_ITS_WAY);

/**
 * What was last sent to a conversation, in that order: on its way while `going`, for which its pages are read first, and until then `drop`
 * still lets go of it; then `taken` at that turn, or `refused` for that reason. Every view of the conversation has it, also one opened meanwhile.
 */
type Sent = { key: string; item: AssistantItemDto; going?: Promise<unknown>; drop?: () => void; taken?: number; refused?: string };
const NONE: readonly Sent[] = [];
// ponytail: what was sent last to each conversation written in, until the app reloads.
const sent = new Map<string, readonly Sent[]>();
const { subscribe, notify } = createListeners();
const sentTo = (conversation: string): readonly Sent[] => sent.get(conversation) ?? NONE;

function keep(conversation: string, messages: readonly Sent[]): void {
  sent.set(conversation, messages);
  notify();
}

/** What a box in view shows: why the last message to its conversation was refused. */
const refusals = (conversation: string): string => `refused:${conversation}`;

const change = (conversation: string, key: string, now: Partial<Sent>): void =>
  keep(conversation, sentTo(conversation).map(message => message.key === key ? { ...message, ...now } : message));

/** The reason of a refusal goes with the view that showed it, and once something else is asked for. The key stays, for the same words. */
function told(conversation: string): void {
  for (const message of sentTo(conversation)) if (message.refused) change(conversation, message.key, { refused: '' });
}

/** Counts reads and what was taken, so a read knows what it must have. */
let turn = 0;

/** A question about open pages: what its bubble says of them at once, and their text, which is read only then, so it is the pages as they are. */
type PageAsk = { shown: AssistantAskDto; read: () => Promise<AssistantAskDto> };

export type Assistant = {
  /** The conversation on screen, with what is on its way to it; null until it has been read. */
  view: AssistantViewDto | null;
  /** Why the conversation on screen could not be read, while there is nothing of it to show. */
  unread: string | null;
  /** The most recent conversations, newest first. */
  conversations: AssistantSummaryDto[];
  /** Why the last thing the user asked for failed; background reads stay quiet. */
  error: string | null;
  /** A message is on its way, and the next one waits for it. It doesn't wait while the pages of that message are still read. */
  sending: boolean;
  /** A foreground reply is being written in the selected conversation. */
  busy: boolean;
  /** Resolves whether the message was taken, so the composer gets back the words of one that was not. */
  send: (typed: string, visible: string[], onScreen: string | null, ask?: PageAsk, intent?: AssistantIntent, target?: AssistantTargetDto,
    files?: readonly MessageFile[], lead?: string) => Promise<boolean>;
  stop: () => void;
  /** Stop was pressed, and what it ends has not ended yet. */
  stopping: boolean;
  /** Answers the last message again after its reply failed. */
  retry: () => Promise<void>;
  /** Reads the conversation again, such as after a card's button left a receipt. */
  refresh: () => Promise<unknown>;
};

/**
 * One conversation and the history while the panel is open: read on open, focus and a switch of conversation, every second while a reply
 * runs, and every five seconds otherwise, for the reports tasks write. A conversation id nobody wrote in yet reads as empty, and the first
 * message begins it. A message stands in the conversation from the moment it is sent, and gives way to the server's own copy of it.
 * `boxed` is whether its box is there, with the reason of a refusal under it. Where none is in view, the window says it. `box` is the box
 * itself where the page can hide it without a word, as a narrow window does.
 */
export function useAssistant(open: boolean, conversation: string, boxed?: boolean, box?: RefObject<HTMLElement | null>): Assistant {
  // The reason stands in every box of its conversation, and in this one under whatever conversation it shows by then.
  const self = useId();
  useShowsHold(boxed === true ? refusals(conversation) : null);
  useShowsHold(boxed === true ? refusals(self) : null);
  const tells = boxed !== undefined;
  const [read, setRead] = useState<{ view: AssistantViewDto; asked: number } | null>(null);
  const [conversations, setConversations] = useState<AssistantSummaryDto[]>([]);
  const [error, setError] = useState<{ conversation: string; message: string } | null>(null);
  const [unread, setUnread] = useState<{ conversation: string; message: string } | null>(null);
  const [stopped, setStopped] = useState<string | null>(null);
  const applied = useRef(0);
  const here = useRef(conversation);
  here.current = conversation;
  // What was sent from this view, which stands there even before the conversation was read.
  const own = useRef(new Set<string>());
  const last = useSyncExternalStore(subscribe, () => sentTo(conversation), () => NONE);

  const load = useCallback(async (): Promise<AssistantViewDto | null> => {
    const asked = ++turn;
    try {
      const [view, recent] = await Promise.all([window.bridge.getAssistantConversation(conversation), window.bridge.listAssistantConversations()]);
      // One asked for later may have answered first, and what was sent elsewhere is read when the user is back there.
      if (asked > applied.current && here.current === conversation) {
        applied.current = asked;
        setRead({ view, asked });
        setConversations(recent);
        setUnread(null);
      }
      return view;
    }
    catch (failure) {
      // What is on screen stays through a failed read, and the next read retries; only a conversation with nothing to show says so.
      setUnread({ conversation, message: errorMessage(failure) });
      return null;
    }
  }, [conversation]);

  useEffect(() => {
    if (!open) return;
    void load();
    const focused = () => { void load(); };
    window.addEventListener('focus', focused);
    return () => window.removeEventListener('focus', focused);
  }, [load, open]);

  // What was read for the conversation before a switch stays off screen until the new one arrives.
  const held = read?.view.id === conversation ? read : null;
  const view = useMemo<AssistantViewDto | null>(() => {
    const now = held?.view ?? null;
    // A read asked for after it was taken has it, or it is gone there too.
    const coming = last.filter(message => message.refused === undefined && now?.items.some(item => item.key === message.key) !== true
      && !(message.taken !== undefined && held !== null && held.asked > message.taken)).map(message => message.item);
    if (coming.length === 0 || now === null && !coming.some(item => own.current.has(item.key ?? ''))) return now;
    const base = now ?? { id: conversation, assessing: 0, model: null, running: false, waiting: [], items: [], rows: {} };
    return { ...base, running: true, items: [...base.items, ...coming], waiting: [...base.waiting, ...coming.slice(base.running ? 0 : 1).map(item => item.id)] };
  }, [conversation, held, last]);

  // A reply in another conversation still moves the history's spinner.
  const running = view?.running === true || (view?.assessing ?? 0) > 0 || conversations.some(each => each.running);
  // A reply sent from Home with Async on runs while the Assistant is closed; it is followed until it ends.
  useEffect(() => open || running ? pollVisible(async () => { await load(); }, running ? RUNNING_POLL_MS : OPEN_POLL_MS) : undefined, [load, open, running]);

  usePutAway(read?.view.items ?? []);
  useEffect(() => () => told(conversation), [conversation]);

  const act = useCallback(async (action: () => Promise<unknown>): Promise<void> => {
    setError(null);
    told(conversation);
    try { await action(); }
    catch (failure) { setError({ conversation, message: errorMessage(failure) }); }
    finally { await load(); }
  }, [conversation, load]);

  /** `lead` is what the bar says in front of the words, such as the mail they are about: only `typed` counts as the user's. */
  const send = useCallback(async (typed: string, visible: string[], onScreen: string | null, ask?: PageAsk, intent?: AssistantIntent,
    target?: AssistantTargetDto, files: readonly MessageFile[] = [], lead = '') => {
    const text = lead + typed;
    // One that was refused keeps its key, so sending it again cannot add it twice if the first one did arrive.
    const before = sentTo(conversation);
    const key = before.find(message => message.refused !== undefined && message.item.text === text)?.key ?? crypto.randomUUID();
    const item: AssistantItemDto = { id: ON_ITS_WAY + key, key, conversationId: conversation, at: new Date().toISOString(), kind: 'USER', text, ask: ask?.shown, target,
      files: files.map(({ id, title, picture }) => ({ path: id, title, picture: picture ? id : null, bytes: 0 })), targets: {}, notReady: false, receipt: null, list: null, draft: null, report: null };
    const added = files.length === 0 ? undefined : files.map(({ id, title }) => ({ id, title }));
    const { promise: dropped, resolve: drop } = Promise.withResolvers<null>();
    const going = (async (): Promise<string | null> => {
      const about = await Promise.race([ask?.read(), dropped]);
      // Nobody asked it, so there is nothing to say of it.
      if (about === null) return '';
      if (about !== undefined) change(conversation, key, { drop: undefined });
      await window.bridge.sendAssistantMessage(conversation, text, visible, onScreen, key, undefined, about, intent, target, added, typed);
      return null;
    })().catch(errorMessage);
    own.current.add(key);
    setError(null);
    keep(conversation, [...before.filter(message => message.going !== undefined), { key, item, going, drop: ask === undefined ? undefined : () => drop(null) }]);
    const failure = await going;
    const taken = ++turn;
    const now = await load();
    // It may have arrived though its answer was lost.
    const refused = failure === null || now?.items.some(each => each.key === key) === true ? undefined : failure;
    change(conversation, key, { going: undefined, ...refused === undefined ? { taken } : { refused } });
    // The box its words are back in can be under another conversation by now.
    if (refused && here.current !== conversation) setError({ conversation: here.current, message: refused });
    const seen = box?.current?.checkVisibility() !== false && (isInView(refusals(conversation)) || isInView(refusals(self)));
    if (refused && tells && !seen) say(`Couldn’t ask the Assistant. ${refused}`);
    return refused === undefined;
  }, [box, conversation, load, self, tells]);

  // What is being answered stops at once, and a question whose pages are still read never goes: its words come back. What is on its way is
  // waited for, or its reply would start after all.
  const stop = useCallback(() => {
    setStopped(conversation);
    void act(async () => {
      const going = sentTo(conversation).flatMap(({ going: sending, drop }) => { drop?.(); return drop === undefined ? sending ?? [] : []; });
      await window.bridge.stopAssistant(conversation);
      if (going.length === 0) return;
      await Promise.all(going);
      await window.bridge.stopAssistant(conversation);
    }).finally(() => setStopped(null));
  }, [act, conversation]);
  const retry = useCallback(() => act(() => window.bridge.retryAssistant(conversation)), [act, conversation]);

  return { view, unread: view === null && unread?.conversation === conversation ? unread.message : null, conversations,
    error: error?.conversation === conversation ? error.message : last.findLast(message => message.refused)?.refused ?? null,
    sending: last.some(message => message.going !== undefined && message.drop === undefined), busy: held?.view.running === true, send, stop,
    stopping: stopped === conversation, retry, refresh: load };
}
