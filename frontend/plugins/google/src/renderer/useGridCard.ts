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
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { useEffect, useLayoutEffect, useRef } from 'react';

const within = (value: number, least: number, most: number) => Math.max(least, Math.min(value, most));

/**
 * A card over the Calendar's grid for the thing on it that opened it. The card stands `beside` that thing, or over it, and goes along when
 * the grid scrolls, out of sight together with it. Escape or a press anywhere else closes it, and the keyboard goes back to where it came
 * from. While `held`, by a question or by an answer on its way, only the card's own buttons close it, the grid under it takes no press, and it
 * stays in sight.
 */
export function useGridCard({ from, beside = false, held = false, covered = false, onClose, onEscape = onClose }: {
  /** What was pressed to open it. */
  from: HTMLElement;
  beside?: boolean;
  held?: boolean;
  /** Something stands over the card, such as its own form, and takes the keys and the presses. */
  covered?: boolean;
  onClose: () => void;
  /** One step back, for a card with a step of its own. */
  onEscape?: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const dismiss = usePopoverDismiss<HTMLDivElement>(event => {
    if (event instanceof KeyboardEvent) onEscape();
    // Pressed again, what opened the card closes it with its own click.
    else if (!held && !from.contains(event.target as Node)) onClose();
  });
  useLayoutEffect(() => covered || card.current === null ? undefined : dismiss(card.current), [covered, dismiss]);

  useLayoutEffect(() => {
    const own = card.current;
    const grid = own?.offsetParent;
    if (own === null || !(grid instanceof HTMLElement)) return undefined;
    const follow = () => {
      // What it stood by may be gone from the days that are shown; the card then stays where it is.
      if (!from.isConnected && own.style.top !== '') return;
      const [thing, area] = [from.getBoundingClientRect(), grid.getBoundingClientRect()];
      const [left, right, top] = [thing.left - area.left, thing.right - area.left, thing.top - area.top];
      const before = left - own.offsetWidth - 12;
      own.style.left = `${within(!beside ? left + 24 : before >= 8 ? before : right + 12, 8, area.width - own.offsetWidth - 8)}px`;
      own.style.top = `${within(beside ? top - 40 : top, 12, area.height - own.offsetHeight - 12)}px`;
    };
    follow();
    own.focus({ preventScroll: true });
    const sizes = new ResizeObserver(follow);
    sizes.observe(own);
    sizes.observe(grid);
    grid.addEventListener('scroll', follow, { capture: true, passive: true });
    return () => {
      sizes.disconnect();
      grid.removeEventListener('scroll', follow, { capture: true });
      // The keyboard goes back at once, and once more after the press that closed the card, which may take it nowhere.
      const back = () => { if (document.activeElement === document.body || own.contains(document.activeElement)) from.focus({ preventScroll: true }); };
      back();
      window.setTimeout(back);
    };
  }, [beside, card, from]);

  useEffect(() => {
    const own = card.current;
    const grid = own?.offsetParent;
    if (own === null || !(grid instanceof HTMLElement)) return undefined;
    const sight = new IntersectionObserver(([thing]) => { own.style.visibility = held || thing.isIntersecting || !from.isConnected ? '' : 'hidden'; });
    sight.observe(from);
    // A question that comes or goes takes the button that was pressed along, so the card keeps the keyboard.
    if (document.activeElement === document.body) own.focus({ preventScroll: true });
    // The second press of a double one comes where the first has just put the card, or a question in it, and is for neither.
    let fresh = true;
    const still = (event: MouseEvent) => {
      const second = fresh && event.detail > 1;
      fresh = second;
      if (!second && (!held || own.contains(event.target as Node))) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const presses = ['click', 'dblclick'] as const;
    presses.forEach(press => grid.addEventListener(press, still, true));
    return () => {
      sight.disconnect();
      presses.forEach(press => grid.removeEventListener(press, still, true));
    };
  }, [card, from, held]);

  return card;
}
