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
import type { SendState } from './MailComposer';
import type { Draft } from './mailFormat';

/** A mail being written, and how sending it goes. */
export type Writing = { draft: Draft; send: SendState };

// One for each email answered or forwarded, and one new mail for each account, until it is sent or discarded, also while Gmail is closed.
// Never saved: words nobody sent stay in memory.
let drafts: ReadonlyMap<string, Writing> = new Map();
const watchers = new Set<() => void>();

/** `source` is the email it answers or forwards; null is a new mail. */
export const draftKey = (profile: string, source: string | null) => `${profile}\n${source ?? ''}`;

export const writingAt = (key: string) => drafts.get(key);

export function keepWriting(key: string, writing: Writing | null): void {
  const next = new Map(drafts);
  if (writing === null) next.delete(key);
  else next.set(key, writing);
  drafts = next;
  watchers.forEach(changed => changed());
}

const watch = (changed: () => void) => { watchers.add(changed); return () => { watchers.delete(changed); }; };

/** Every mail being written, drawn again as one changes, also by a send that ends after its composer has gone. */
export const useDrafts = () => useSyncExternalStore(watch, () => drafts);
