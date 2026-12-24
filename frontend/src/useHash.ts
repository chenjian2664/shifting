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

const subscribe = (changed: () => void) => {
  window.addEventListener('hashchange', changed);
  return () => window.removeEventListener('hashchange', changed);
};

let kept: string | null = null;

/** Keeps every page at `hash` while the window's address is ahead of what can show; null lets them follow it again. */
export function keepHash(hash: string | null): void {
  kept = hash;
}

/** Whether the address names what was asked for and is not on screen yet. */
export const hashAhead = (): boolean => kept !== null;

/** The route on screen, which the window's address can be ahead of. */
export const shownHash = (): string => kept ?? window.location.hash;

/** The route on screen, read again each time it changes. */
export function useHash(): string {
  return useSyncExternalStore(subscribe, shownHash, () => '');
}
