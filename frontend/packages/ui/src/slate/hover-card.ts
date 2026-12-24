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
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';

export type HoverCard = {
  /** The rectangle the open card is placed against; null while it is closed. */
  anchor: DOMRect | null;
  /** Set once the reader moves or resizes the card, which stops it closing on its own. */
  pinned: boolean;
  show: (element: Element, delay?: number) => void;
  hide: (delay?: number) => void;
  hold: () => void;
  close: () => void;
  pin: () => void;
  /** Focus back on the element the card was opened from. */
  restoreFocus: () => void;
  /** The card, where it is drawn outside its trigger. */
  card: RefObject<HTMLElement | null>;
};

/** How long the pointer stays off a card and its trigger before the card closes, and how long it is on something else with a card. */
const CLOSE_MS = 1_500, OTHER_MS = 120;

type OpenCard = { trigger: RefObject<Element | null>; card: RefObject<HTMLElement | null>; pinned: RefObject<boolean>; close: () => void };
/** The cards that show: one, those opened out of it, and what the reader pinned. The last opened is last. */
const openCards: OpenCard[] = [];
/** Whether an element is in a card, which may be drawn in its trigger. */
const holds = ({ trigger, card }: OpenCard, element: Node): boolean => (card.current ?? trigger.current)?.contains(element) === true;
/** What makes way for the card of an element: every other one, but for those the element is in and those the reader pinned. */
const others = (mine: OpenCard, element: Element): OpenCard[] =>
  openCards.slice(openCards.findLastIndex(each => holds(each, element)) + 1).filter(each => each !== mine && !each.pinned.current);

/** How far the pointer is from an open card. */
function away({ clientX: x, clientY: y }: PointerEvent, { trigger, card }: OpenCard): number {
  const box = (card.current ?? trigger.current)?.getBoundingClientRect();
  return box === undefined ? 0 : Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
}

/** The timing every hover card shares: one shows at a time, and only a card opened out of it lies over it. */
export function useHoverCard(openDelay = 350): HoverCard {
  const hideTimer = useRef(0);
  const callOff = useRef(() => {});
  const pinnedNow = useRef(false);
  const trigger = useRef<Element | null>(null);
  const card = useRef<HTMLElement | null>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [pinned, setPinned] = useState(false);

  const hold = useCallback(() => window.clearTimeout(hideTimer.current), []);
  const close = useCallback(() => {
    hold();
    callOff.current();
    pinnedNow.current = false;
    setPinned(false);
    setAnchor(null);
  }, [hold]);
  // Also when its page is only hidden, or it would still be there when the page comes back.
  useEffect(() => close, [close]);
  const [mine] = useState((): OpenCard => ({ trigger, card, pinned: pinnedNow, close }));
  const open = anchor !== null;
  useEffect(() => {
    if (!open || trigger.current === null) return undefined;
    others(mine, trigger.current).forEach(each => each.close());
    openCards.push(mine);
    // A press anywhere else closes the card and still does there what it was meant for. One in a card opened out of this one is not elsewhere.
    const pressed = ({ target }: PointerEvent) => {
      if (target instanceof Node && !trigger.current?.contains(target) && !openCards.slice(openCards.indexOf(mine)).some(each => holds(each, target))) close();
    };
    window.addEventListener('pointerdown', pressed, true);
    return () => {
      window.removeEventListener('pointerdown', pressed, true);
      openCards.splice(openCards.indexOf(mine), 1);
    };
  }, [close, mine, open]);
  const pin = useCallback(() => {
    hold();
    pinnedNow.current = true;
    setPinned(true);
  }, [hold]);
  const restoreFocus = useCallback(() => {
    if (trigger.current instanceof HTMLElement) trigger.current.focus();
  }, []);
  const show = useCallback((element: Element, delay = openDelay) => {
    hold();
    callOff.current();
    trigger.current = element;
    const rect = element.getBoundingClientRect();
    let closing = 0, opening = 0;
    const wait = () => {
      window.clearTimeout(closing);
      window.clearTimeout(opening);
      closing = window.setTimeout(() => others(mine, element).forEach(each => each.close()), OTHER_MS);
      opening = window.setTimeout(() => {
        callOff.current();
        // Something in it is pointed at and shows a card of its own.
        if (openCards.some(each => each !== mine && element.contains(each.trigger.current))) return;
        // A fresh hover opens a fresh card: whatever the reader did to the last one, including pinning it, is spent.
        pinnedNow.current = false;
        setPinned(false);
        // Measured again on opening, since the trigger may have grown meanwhile, such as a row unfolding its comment.
        setAnchor(element.isConnected ? element.getBoundingClientRect() : rect);
      }, delay);
    };
    // A pointer on its way to a card that shows only crosses this element.
    let last: PointerEvent | null = null;
    const moved = (event: PointerEvent) => {
      const before = last;
      last = event;
      if (before !== null && others(mine, element).some(each => away(event, each) < away(before, each))) wait();
    };
    window.addEventListener('pointermove', moved, true);
    callOff.current = () => { window.clearTimeout(closing); window.clearTimeout(opening); window.removeEventListener('pointermove', moved, true); };
    wait();
  }, [hold, mine, openDelay]);
  const hide = useCallback((delay = CLOSE_MS) => {
    hold();
    callOff.current();
    // A card the reader moved or resized stays put; the pointer has to leave it to reach what it covered.
    if (pinnedNow.current) return;
    hideTimer.current = window.setTimeout(() => setAnchor(null), delay);
  }, [hold]);

  return useMemo(
    () => ({ anchor, pinned, show, hide, hold, close, pin, restoreFocus, card }),
    [anchor, close, hide, hold, pin, pinned, restoreFocus, show],
  );
}
