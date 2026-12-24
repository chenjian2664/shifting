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
import { useLayoutEffect, useRef, type RefObject } from 'react';

// The keyboard in My work's lists, which are drawn by the page and by Jira's plugin. Each row begins with the button that picks it.

const HIT = '.mw-row:not([data-leaving]) > .mw-row__hit, .jira-news__row > .jira-news__hit';
const hitsIn = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>(HIT)];
const at = (hits: readonly HTMLElement[], node: Node | null) => hits.findIndex(hit => hit.parentElement?.contains(node) === true);
const picked = (hits: readonly HTMLElement[]) => hits.findIndex(hit => hit.getAttribute('aria-pressed') === 'true');

/** The row the keyboard is on: the one that holds the focus, or with nothing focused the one that is picked. */
export function rowUnder(list: HTMLElement, target: HTMLElement): HTMLElement | null {
  const hits = hitsIn(list);
  return hits[target === document.body ? picked(hits) : at(hits, target)]?.parentElement ?? null;
}

/** Takes the keyboard to the row above or below the one it is on, and answers with that row. `follows` says the details show the picked row. */
export function stepRow(list: HTMLElement, target: HTMLElement, down: boolean, follows: boolean): HTMLElement | null {
  const hits = hitsIn(list), lit = picked(hits);
  const own = target === document.body ? lit : at(hits, target);
  const after = own >= 0 ? own + 1 : hits.findIndex(hit => (target.compareDocumentPosition(hit) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
  // The picked row has left the list, so the one that took its place has not been shown yet.
  const next = !down ? (own >= 0 ? own : after) - 1 : follows && own >= 0 && lit < 0 ? own : after < 0 ? hits.length - 1 : after;
  const hit = hits[Math.min(Math.max(next, 0), hits.length - 1)];
  hit?.focus({ preventScroll: true });
  hit?.parentElement?.scrollIntoView({ block: 'nearest' });
  return hit?.parentElement ?? null;
}

/** Keeps the keyboard's place: when the row it is on leaves, it goes on from the one that took its place. */
export function useKeptPlace(list: RefObject<HTMLElement | null>): void {
  const last = useRef<{ row: Element | null; at: number }>({ row: null, at: 0 });
  useLayoutEffect(() => {
    if (list.current === null) return;
    const hits = hitsIn(list.current), focused = document.activeElement, on = at(hits, focused);
    const { row, at: was } = last.current;
    if (on >= 0) last.current = { row: hits[on].parentElement, at: on };
    else if (focused !== document.body) last.current = { row: null, at: 0 };
    // A row that has left may still be on the page as the picture that fades.
    else if (row !== null && (!row.isConnected || row.matches('[data-leaving]'))) hits[Math.min(was, hits.length - 1)]?.focus({ preventScroll: true });
  });
}
