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
import { useEffect, type RefObject } from 'react';

const firstShown = (root: Element, parts: string) => [...root.querySelectorAll<HTMLElement>(parts)].find(each => each.checkVisibility());

/** A line of code, by the number that chooses it. */
export const lineButton = (row: Element | null) => [...row?.querySelectorAll<HTMLElement>('.is-line button') ?? []].at(-1);

/** What holds the parts of a page: a comment, a card, a thread, a finding, and the place that one card gives to another. */
const HOLDS = '.lrc-message, .pr-card, .lrc, .fc, .pr-timeline__slot';

/**
 * Where the keyboard rests in one of them: on the comment itself, in a thread or a finding on its box, on what opens that, or on its head. While
 * somebody is still `typing` it rests on the thread, since a space on the head would fold away what was just asked.
 */
function restIn(home: HTMLElement, typing: boolean): HTMLElement | null | undefined {
  if (home.matches('.lrc-message, .pr-card')) return home;
  const head = () => firstShown(home, 'summary');
  return firstShown(home, '.pr-card') ?? firstShown(home, '.lrc__foot textarea, .lrc__ask, .fc__foot > .fc-act:not(.is-tog):enabled') ?? (typing ? head()?.closest<HTMLElement>('.lrc, .fc') : head());
}

/** Where the keyboard may go once a part is gone: to what held it, from the inside out, to the line of code over it, or to the page's own box. */
function placesOf(part: Element, page: HTMLElement): (() => HTMLElement | null | undefined)[] {
  const homes: HTMLElement[] = [];
  for (let home = part.closest<HTMLElement>(HOLDS); home !== null; home = home.parentElement?.closest<HTMLElement>(HOLDS) ?? null) homes.push(home);
  let line: Element | null = part.closest('tr');
  while (line !== null && !line.hasAttribute('data-diff-row')) line = line.previousElementSibling;
  // Whoever is still typing must not go on in another box.
  const typing = part instanceof HTMLTextAreaElement;
  return [...homes.map(home => () => restIn(home, typing)), () => lineButton(line), () => homes.at(-1)?.isConnected === false && !typing ? firstShown(page, ':is(.pr-composer, .pr-review-sheet__content > .comment-box) textarea') : null];
}

/**
 * When the part with the keyboard leaves a page of comments, such as a box that closes or a button that did its work, the keyboard stays where
 * that was, so the next key goes on from there.
 */
export function useKeptKeyboard(page: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const host = page.current;
    if (host === null) return undefined;
    let places: ReturnType<typeof placesOf> = [];
    const come = ({ target }: FocusEvent) => { places = placesOf(target as Element, host); };
    const go = ({ target, relatedTarget }: FocusEvent) => {
      // A menu gives it back to its button itself.
      const over = (target as Element).closest('[data-soft]');
      if (relatedTarget !== null || over !== null && over !== host && host.contains(over)) return;
      const from = places;
      // Whoever took the part away may have a place for it.
      queueMicrotask(() => {
        if (document.activeElement !== document.body || (target as Element).checkVisibility()) return;
        for (const place of from) {
          const next = place();
          if (next?.checkVisibility() !== true) continue;
          if (next.matches('.lrc-message, .pr-card, .lrc, .fc')) next.tabIndex = -1;
          next.focus({ preventScroll: true });
          return;
        }
      });
    };
    host.addEventListener('focusin', come);
    host.addEventListener('focusout', go);
    return () => { host.removeEventListener('focusin', come); host.removeEventListener('focusout', go); };
  }, [page]);
}
