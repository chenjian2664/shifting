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
import { useSyncExternalStore } from 'react';
import { keptMap } from '../home/keptMap';
import { createListeners } from '../listeners';
import type { MessageFile } from './MessageFiles';
import { comeBack } from './model';

/** Words for a conversation that were not sent yet, kept on this Mac; the bar and the conversation's own page share them. */
const words = keptMap('shifting.assistant-drafts', 50, (value): value is string => typeof value === 'string');
/** What the bar's field holds, for a conversation that has no id yet. */
export const NEW = 'new';

export const useUnsentWords = (conversation: string): string => useSyncExternalStore(words.subscribe, () => words.get(conversation) ?? '', () => '');

export function keepUnsentWords(conversation: string, text: string): void {
  if (text === '') words.delete(conversation);
  else words.set(conversation, text);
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

/** Words that could not go, with their files, back in their box above what was put there since. */
export function giveBack(conversation: string, text: string, added: readonly MessageFile[] = []): void {
  keepUnsentWords(conversation, comeBack(text, words.get(conversation) ?? ''));
  if (added.length > 0) keepUnsentFiles(conversation, now => [...added, ...now]);
}
