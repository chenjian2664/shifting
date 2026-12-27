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
import { useCallback, useRef } from 'react';

/** What is open, the last on top: the keys belong to that one alone, and a press in it leaves those under it open. */
const layers: HTMLElement[] = [];
/** What each of them was opened from. */
const openers = new WeakMap<HTMLElement, Element | null>();
/** What was open as a press began: one that closes is gone before the next hears of the same press. */
const during = new WeakMap<PointerEvent, HTMLElement[]>();
/** What the last one to close gave the keyboard back to. */
let gaveTo: Element | null = null;
/**
 * Whether `host` opened last of what still shows: a page that is kept for later keeps its open menu too. A dialog over it that has the
 * keyboard, such as the ⌘K one, keeps the keys.
 */
export const onTop = (host: HTMLElement): boolean => layers.findLast(each => each.checkVisibility({ visibilityProperty: true })) === host
  && document.activeElement?.closest('dialog:modal')?.contains(host) !== false;

/** One press does one thing: nobody hears the key that closed, picked or switched something again while it stays down. */
const repeats = (event: KeyboardEvent): void => {
  if (!event.repeat) { window.removeEventListener('keydown', repeats, { capture: true }); return; }
  event.preventDefault();
  event.stopImmediatePropagation();
};
export const spendKey = (): void => window.addEventListener('keydown', repeats, true);

/** The second press of a double one comes within this, and each one after it as soon again. They still mean the button the first was for, never what took its place. */
export const TWICE_MS = 400;
/** Until when the next click of a double one is such a press, and Return or Space pressed again. */
let clicks = 0, twice = 0;
/** Which of the two was pressed last, ⌘Return apart from Return, or none after a click, Tab or a letter. After those, Return is meant for what is there by then. */
let pressed = '';
/** What can be pressed, as a whole: a box in its label, but not one beside it, which hears of each press for itself, and what dims the page around a card. */
const PRESSED = 'button, a[href], summary, label:has(input), [role="button"], [role="option"], [data-dismiss]';
/** What the pointer pressed last, null for anything else, and until when the second press of a double click can come. */
let button: HTMLElement | null = null, soon = 0;
export const MODIFIERS: readonly string[] = ['Meta', 'Control', 'Alt', 'Shift'];

// There from the start, they hear a press before any menu or page does.
if (typeof document !== 'undefined') {
  for (const type of ['mousedown', 'click', 'dblclick'] as const) {
    window.addEventListener(type, event => {
      const at = event.target instanceof Element ? event.target.closest<HTMLElement>(PRESSED) : null;
      if (type === 'mousedown') {
        pressed = '';
        if (event.detail < 2) { button = at; soon = Date.now() + TWICE_MS; clicks = 0; }
      }
      // The button is gone or lies under something by then: a box took its place, or it was in a list or beside a card that closed. Those that
      // are pressed quickly one after another, such as the × of web pages, say so with the same `data-again`.
      const other = Date.now() < soon && at !== button && (button?.dataset.again === undefined || at?.dataset.again !== button.dataset.again);
      if (event.detail < 2 || Date.now() >= clicks && !other) return;
      clicks = Date.now() + TWICE_MS;
      event.preventDefault();
      event.stopPropagation();
    }, true);
  }
  window.addEventListener('keydown', event => {
    if (event.repeat) return;
    if (MODIFIERS.includes(event.key)) {
      // The app takes ⌘L and ⌘J before any page hears them, so all that comes here of those is the ⌘.
      if (event.key !== 'Shift' && !pressed.startsWith('⌘')) pressed = '';
      return;
    }
    // Among words a space is a letter like any other.
    const press = event.key === 'Enter' || event.key === ' ' && !isWords(event.target) ? `${event.metaKey ? '⌘' : ''}${event.key}` : '';
    const second = press !== '' && press === pressed && Date.now() < twice;
    pressed = press;
    twice = second ? Date.now() + TWICE_MS : 0;
    if (!second) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  // Nor are keys heard here that were pressed in a web page or in another app.
  window.addEventListener('focus', () => { pressed = ''; });
  // A field can hold half a message, so the key that led there does not send it, held on or pressed again.
  window.addEventListener('focusin', event => { if (pressed !== '' && isWords(event.target)) pressedAway(); });
}

/** For a button that moves away with what it is about: the next clicks in the same spot are for the list that holds it, which knows what they mean. */
export const pressedOn = (): void => { soon = 0; };

/** Whether words can be typed in `target`. */
function isWords(target: EventTarget | null): boolean {
  return target instanceof Element && target.matches(':read-write');
}

/** For a press that changed what is under the pointer: nobody hears the second one of a double click, which is no double click there either, nor the key that is held on. */
function clickedAway(): void {
  clicks = Date.now() + TWICE_MS;
  spendKey();
}

/** The same for one that changed what has the keyboard too: nobody hears a second Return or Space either. */
export function pressedAway(): void {
  clickedAway();
  twice = Date.now() + TWICE_MS;
}

/** Gives `button` the keyboard `host` had. One that is off while what was chosen in there is on its way gets it once it is on again, if nothing else has it by then. */
export function giveTo(button: HTMLElement, host: HTMLElement): void {
  const focus = () => button.focus({ preventScroll: true });
  // A card may show its buttons only while the pointer or the keyboard is in it, so it has the keyboard first.
  if (!button.checkVisibility()) button.closest<HTMLElement>('[tabindex]')?.focus({ preventScroll: true });
  focus();
  if (!button.matches(':disabled')) return;
  const change = new MutationObserver(() => {
    change.disconnect();
    if (document.activeElement === document.body || host.contains(document.activeElement)) focus();
  });
  change.observe(button, { attributeFilter: ['disabled'] });
}

/** Says on a box which corner of its button it hangs from, once it is placed: over the button where there was no room under it. */
function hangFrom(box: HTMLElement, button: Element): void {
  const at = box.getBoundingClientRect(), its = button.getBoundingClientRect();
  box.dataset.from = `${at.bottom <= its.bottom ? 'bottom' : 'top'} ${Math.abs(at.left - its.left) <= Math.abs(at.right - its.right) ? 'left' : 'right'}`;
}

/**
 * Closes a popover on an outside press or Escape, and gives the keyboard back to what had it before. It is open for as long as its element
 * has the ref this returns; one with the `popover` attribute shows itself in the top layer. It arrives from its button's side, `data-from`.
 * Escape listens on document, so a control in the popover hears it first, and the window listener that closes a zoomed or overlaid pull
 * request does not hear it at all.
 *
 * @param onClose closes it, or returns false where it stays open all the same
 * @param withTrigger treat the popover's parent, which holds its toggle button, as inside, so the toggle can close it
 */
export function usePopoverDismiss<T extends HTMLElement = HTMLDivElement>(onClose: (event: PointerEvent | KeyboardEvent) => unknown, withTrigger = false): (host: NoInfer<T>) => () => void {
  const latest = useRef(onClose), open = useRef(false), had = useRef<Element | null>(null), opener = useRef<Element | null>(null);
  latest.current = onClose;
  // Read while it is drawn too: a field in the popover that takes the focus has it before the ref is set.
  if (!open.current && typeof document !== 'undefined') had.current = document.activeElement;
  return useCallback((host: T) => {
    const press = (event: PointerEvent) => {
      const all = during.get(event) ?? [...layers];
      during.set(event, all);
      const target = event.target as Node, button = opener.current, over = all.slice(all.indexOf(host) + 1);
      const inside = [withTrigger ? host.parentElement : host, ...over].some(each => each?.contains(target));
      // The button that says it has this open closes it with the click that follows.
      if (inside || button?.ariaExpanded === 'true' && button.contains(target)) return;
      // One press closes one thing: a menu open in a box goes first and alone. One that hangs from a row of another menu goes with that menu, and
      // one that says nothing with `data-soft`, such as Find in page, stays.
      if (host.dataset.soft === 'popover' && over.some(each => each.dataset.soft !== undefined && (host.contains(each) || host.contains(openers.get(each) ?? null)))) return;
      const stays = latest.current(event) === false;
      // What dims the page around a card says so with `data-dismiss`, and closes the card with the next press.
      if (!stays && target instanceof Element && target.matches('[data-dismiss]')) event.preventDefault();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !onTop(host)) return;
      event.stopPropagation();
      // While an input method makes a word, the key is there to drop it.
      if (event.isComposing) return;
      event.preventDefault();
      spendKey();
      // Nothing has the keyboard once a part that had it is gone, such as Try again after it worked, or a blank part was pressed.
      if (document.activeElement === document.body && opener.current instanceof HTMLElement) giveTo(opener.current, host);
      latest.current(event);
    };
    // The button that had the keyboard; for a row of a menu that closed as this opened, that menu's own button. Where neither is there, as
    // when a choice failed and its menu is back, the button that opened it last.
    opener.current = [document.activeElement, had.current, had.current?.isConnected === false ? gaveTo : null, opener.current]
      .find(each => each !== null && each !== document.body && each.isConnected && !host.contains(each)) ?? null;
    const giveBack = () => {
      if (!host.contains(document.activeElement) || !(opener.current instanceof HTMLElement)) return;
      giveTo(opener.current, host);
      gaveTo = opener.current;
    };
    if (host.popover !== null) host.showPopover();
    const button = withTrigger ? host.parentElement : opener.current;
    if (button !== null) hangFrom(host, button);
    openers.set(host, opener.current);
    open.current = true;
    // One that becomes a popover only now, as details without room beside their page, lies under what is open in it.
    const within = layers.findIndex(each => host.contains(each));
    layers.splice(within === -1 ? layers.length : within, 0, host);
    window.addEventListener('pointerdown', press, true);
    document.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      document.removeEventListener('keydown', escape);
      layers.splice(layers.indexOf(host), 1);
      open.current = false;
      // What was picked in it may have stood right over a button of the page.
      if (host.matches(':hover')) clickedAway();
      giveBack();
      // React puts the focus back where it was if that is still on the page, as in a popover that is only hidden while it is closed. One that
      // stays in sight, as details with room beside their page again, keeps it.
      queueMicrotask(() => { if (!host.checkVisibility()) giveBack(); });
    };
  }, [withTrigger]);
}
