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
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import type { About } from '../ContextChip';
import { forgetKept, useKept } from '../home/hold';
import { keptMap } from '../home/keptMap';
import { createListeners } from '../listeners';
import type { MessageFile } from './MessageFiles';
import { comeBack } from './model';

/**
 * Words not sent yet, kept on this Mac under what they are for: a conversation, a task whose next turn they start, or NEW. Every box for it
 * shares them.
 */
const words = keptMap('shifting.assistant-drafts', 50, (value): value is string => typeof value === 'string');
/** What the bar's field holds, for a conversation that has no id yet. */
export const NEW = 'new';

export const useUnsentWords = (id: string): string => useSyncExternalStore(words.subscribe, () => words.get(id) ?? '', () => '');

export function keepUnsentWords(id: string, text: string): void {
  if (text !== '') { words.set(id, text); return; }
  words.delete(id);
  keys.delete(id);
}

/** What the words of a box are about, such as an event or a mail, as its chip says. It waits with them, or Enter would ask about something else. */
const subjects = keptMap('shifting.assistant-about', 50, (value): value is About => typeof value === 'object' && value !== null && 'words' in value);

export function useUnsentAbout(id: string): About | null {
  // The box comes up, and nothing was asked yet about what its chip says: that does not wait.
  useLayoutEffect(() => { if ((words.get(id) ?? '').trim() === '') subjects.delete(id); }, [id]);
  return useSyncExternalStore(subjects.subscribe, () => subjects.get(id) ?? null, () => null);
}

export function keepUnsentAbout(id: string, about: About | null): void {
  if (about === null) subjects.delete(id);
  else subjects.set(id, about);
}

const keys = new Map<string, { text: string; key: string }>();
/** What a task's words go under: the same key until they went, so a send repeated after its answer was lost arrives once. */
export function keyOf(task: string, text: string): string {
  const last = keys.get(task);
  if (last?.text === text) return last.key;
  const key = crypto.randomUUID();
  keys.set(task, { text, key });
  return key;
}

/** A task took these words: they leave its box, unless others stand there by now, and said again they are a new message. */
export function letGo(task: string, sent: string): void {
  if (keys.get(task)?.text === sent) keys.delete(task);
  if (words.get(task)?.trim() === sent) words.delete(task);
}

// ponytail: files left in a conversation that is never opened again wait in main until the app reloads; let go of them if they pile up.
const files = new Map<string, readonly MessageFile[]>();
const { subscribe, notify } = createListeners();
const NONE: readonly MessageFile[] = [];

/** The files the bar holds for a conversation's next words, while the app runs. */
export const useUnsentFiles = (conversation: string): readonly MessageFile[] => useSyncExternalStore(subscribe, () => files.get(conversation) ?? NONE, () => NONE);

export function keepUnsentFiles(conversation: string, change: (now: readonly MessageFile[]) => readonly MessageFile[]): void {
  files.set(conversation, change(files.get(conversation) ?? NONE));
  notify();
}

/** Words that could not go, with their files and what they are about, back in their box above what was put there since. */
export function giveBack(id: string, text: string, added: readonly MessageFile[] = [], about: About | null = null): void {
  keepUnsentWords(id, comeBack(text, words.get(id) ?? ''));
  if (added.length > 0) keepUnsentFiles(id, now => [...added, ...now]);
  if (about !== null && subjects.get(id) === undefined) subjects.set(id, about);
}

/** What waits for one goes in front of what waits for another, as for a conversation that never began, which nothing leads back to. */
export function moveUnsentWords(from: string, to: string): void {
  const moved = words.get(from) ?? '', about = subjects.get(from) ?? null, added = files.get(from) ?? NONE;
  keepUnsentWords(from, '');
  keepUnsentAbout(from, null);
  files.delete(from);
  if (moved !== '' || added.length > 0) giveBack(to, moved, added, about);
}

/** What the user may change in an offer, as they left it: its card goes with the bar or the page it stands on, and comes back with it until it is `answered`. */
export function useOffered<T>(offer: string, answered: boolean, name: string, offered: T): [T, (value: T) => void] {
  useEffect(() => { if (answered) forgetKept(offer); }, [answered, offer]);
  return useKept(offer, name, offered);
}
