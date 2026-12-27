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
import { useCallback, useLayoutEffect, useRef } from 'react';
import { MODIFIERS, onTop, spendKey, usePopoverDismiss } from './usePopoverDismiss';

/** What the keys stop at: the rows, and a button in one that is a stop of its own, such as Zoom's − and +. */
const ROW = '.slate-menu__item, [role="menuitem"]';
const OFF = ':disabled, [aria-disabled="true"]';
const CHOSEN = '[aria-checked="true"], [aria-selected="true"], [aria-pressed="true"]';

/** Whether `at` is the menu or a part of it, not of a list open inside it. */
const isOf = (host: HTMLElement, at: Element): boolean => at.closest('[data-soft]') === host;
/** The row `at` is in, if it can be picked now. */
const rowAt = (host: HTMLElement, at: EventTarget | null): HTMLElement | null => {
  const row = at instanceof Element ? at.closest<HTMLElement>(ROW) : null;
  return row !== null && isOf(host, row) && !row.matches(OFF) ? row : null;
};
const rowsOf = (host: HTMLElement): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(ROW)].filter(each => rowAt(host, each) === each && each.checkVisibility());
const chosenOf = (rows: HTMLElement[]): HTMLElement | undefined => rows.find(each => each.matches(CHOSEN));
/** What a row says, without the picture's initial or the time in front of it. */
const wordsOf = (row: HTMLElement): string => (row.ariaLabel ?? (row.querySelector('.slate-menu__label') ?? row).textContent ?? '').trim().toLowerCase();
const isLit = (row: HTMLElement): boolean => row.dataset.lit !== undefined;
/** Whether the keyboard is with the menu itself or nowhere, not with another control, such as the menu's own search field. */
const hasKeys = (host: HTMLElement, at: Element | null): boolean => at === null || at === document.body || at === host || at.matches(ROW) && isOf(host, at);

/** Lights `row` alone. The keyboard goes with it, but never away from another control; a field of the menu's own then tells which row is lit. */
function light(host: HTMLElement, row: HTMLElement | null, scroll = false): void {
  for (const each of host.querySelectorAll('[data-lit]')) if (each !== row && isOf(host, each)) each.removeAttribute('data-lit');
  row?.setAttribute('data-lit', '');
  const at = document.activeElement;
  if (onTop(host) && hasKeys(host, at)) (row ?? host).focus({ preventScroll: !scroll });
  else if (at instanceof HTMLInputElement && host.contains(at)) {
    if (row !== null) row.id ||= crypto.randomUUID();
    at.setAttribute('aria-activedescendant', row?.id ?? '');
    if (scroll) row?.scrollIntoView({ block: 'nearest' });
  }
}

/**
 * What every menu does besides its rows (`slate-menu__item`), on the element that says `data-soft`. ↑ ↓ Home End and first letters go through
 * the rows, and the pointer and the keys share one lit row; a key that opened it finds the chosen row lit, or the first. The menu hears a key
 * before anything behind it: Escape closes it alone, Tab goes on from its button, and a shortcut such as ⌘K finds it closed. A search field of
 * its own keeps the letters, and ↵ in it picks the lit row. What `usePopoverDismiss` says of presses, focus and `withTrigger` holds here too.
 */
export function useMenu<T extends HTMLElement = HTMLDivElement>(onClose: (event: PointerEvent | KeyboardEvent) => void, withTrigger = false): (host: NoInfer<T>) => () => void {
  const dismiss = usePopoverDismiss<T>(onClose, withTrigger);
  const latest = useRef(onClose), menu = useRef<T | null>(null), byKeys = useRef(false);
  /** Whether the light is where the menu put it: no key and no move of the pointer came since. */
  const untouched = useRef(false);
  latest.current = onClose;

  // A key opened it, or the lit row went, as when one list takes another's place or while a tick is saved: the keyboard stays in the menu.
  const settle = useCallback(() => {
    const host = menu.current, at = document.activeElement, waits = untouched.current && at?.hasAttribute('data-lit') === true;
    if (host === null || !onTop(host) || !(waits || at === document.body || at === host && byKeys.current)) return;
    const rows = rowsOf(host), lit = rows.find(isLit), chosen = chosenOf(rows);
    // The chosen row can come after the first, as when both are read.
    if (waits && (chosen === undefined || chosen === lit)) return;
    if (rows.length === 0) { host.focus({ preventScroll: true }); return; }
    untouched.current ||= lit === undefined;
    light(host, byKeys.current ? (waits ? chosen : lit) ?? chosen ?? rows[0] : null, true);
  }, []);
  useLayoutEffect(settle);

  return useCallback((host: T) => {
    const keys = (event: KeyboardEvent) => {
      if (!onTop(host) || event.isComposing) return;
      const at = document.activeElement, rows = rowsOf(host), lit = rows.findIndex(isLit);
      const other = hasKeys(host, at) ? null : at;
      if (event.metaKey || event.ctrlKey || event.altKey) {
        if (other === null && !MODIFIERS.includes(event.key)) latest.current(event);
        return;
      }
      if (!event.repeat) untouched.current = false;
      if (event.key === 'Tab') {
        event.stopPropagation();
        // With nothing but rows in it, the menu closes first, so the keyboard is on its button when the browser takes it one further.
        if (host.querySelector(`:is(input, select, textarea, button, a[href]):not(${ROW}, :disabled)`) === null) { latest.current(event); return; }
        // Else the rows are one stop on the way, the lit one, the chosen one or the first, and lit only while the keyboard is there.
        const stop = rows[lit] ?? chosenOf(rows) ?? rows[0];
        for (const each of rows) { each.tabIndex = each === stop ? 0 : -1; delete each.dataset.lit; }
        other?.removeAttribute('aria-activedescendant');
        setTimeout(() => { if (host.isConnected && !host.contains(document.activeElement)) latest.current(event); });
        return;
      }
      const typing = other instanceof HTMLInputElement && host.contains(other) && ['text', 'search'].includes(other.type);
      const across = host.ariaOrientation === 'horizontal';
      const step = event.key === 'ArrowDown' || across && event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || across && event.key === 'ArrowLeft' ? -1 : 0;
      const picks = event.key === 'Enter' || event.key === ' ' && !typing;
      // Another control's keys are its own, and so is ↵ in a field with a form, unless the arrows went from it to a row.
      if (other !== null && event.key !== 'Escape' && !(typing && (step !== 0 || picks && lit >= 0 && (byKeys.current || !host.contains(other.form))))) return;
      event.stopPropagation();
      event.preventDefault();
      byKeys.current = true;
      if (event.key === 'Escape') { spendKey(); latest.current(event); }
      // The key that opened the menu may still be down: it picks nothing.
      else if (picks) { if (!event.repeat) { spendKey(); rows[lit]?.click(); } }
      else if (step !== 0) {
        // From a field the arrows start at what it finds, which stands under it, not at what the menu offers above.
        const below = typing ? rows.filter(row => (other.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) : [], from = below.length > 0 ? below : rows;
        light(host, lit < 0 ? chosenOf(from) ?? from.at(step > 0 ? 0 : -1) ?? null : rows[(lit + step + rows.length) % rows.length], true);
      }
      else if (event.key === 'Home' || event.key === 'End') light(host, rows.at(event.key === 'Home' ? 0 : -1) ?? null, true);
      else if (event.key.length === 1) {
        const named = [...rows.slice(lit + 1), ...rows].find(each => wordsOf(each).startsWith(event.key.toLowerCase()));
        if (named !== undefined) light(host, named, true);
      }
    };
    const point = ({ target }: Event) => { if (target instanceof Element && isOf(host, target)) light(host, rowAt(host, target)); };
    const touch = (event: Event) => { untouched.current = false; point(event); };
    const move = (event: Event) => { byKeys.current = false; touch(event); };
    const leave = () => light(host, null);
    // The light goes where Tab takes the keyboard, and VoiceOver, with no key and no pointer. What the menu gives it to is lit already.
    // A field of the menu's own lights rows without it, and the menu itself holds it while they are off.
    const follow = (event: Event) => {
      if (event.target === host || !(event.target instanceof HTMLElement) || event.target instanceof HTMLInputElement) return;
      (isLit(event.target) ? point : touch)(event);
    };
    const close = dismiss(host);
    // Its rows may be drawn by a part of it, which is drawn again without the menu.
    const drawn = new MutationObserver(settle);
    drawn.observe(host, { childList: true, subtree: true, attributeFilter: ['aria-checked', 'aria-selected', 'aria-pressed'] });
    menu.current = host;
    // One that was only hidden meanwhile begins anew.
    for (const row of host.querySelectorAll('[data-lit]')) row.removeAttribute('data-lit');
    byKeys.current = document.documentElement.dataset.by === 'keys';
    untouched.current = false;
    host.tabIndex = -1;
    // Words being typed keep the caret, as in a field that shows what fits under it.
    if (!host.contains(document.activeElement) && document.activeElement?.matches('input, textarea, [contenteditable]') !== true) host.focus({ preventScroll: true });
    chosenOf(rowsOf(host))?.scrollIntoView({ block: 'nearest' });
    window.addEventListener('keydown', keys, true);
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerleave', leave);
    host.addEventListener('focusin', follow);
    // A press lights its row too: the one VoiceOver makes has no pointer that was there before.
    host.addEventListener('click', touch, true);
    return () => {
      drawn.disconnect();
      window.removeEventListener('keydown', keys, true);
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerleave', leave);
      host.removeEventListener('focusin', follow);
      host.removeEventListener('click', touch, true);
      menu.current = null;
      close();
    };
  }, [dismiss, settle]);
}
