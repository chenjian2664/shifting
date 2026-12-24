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
import { overlaps, underNativeView } from './nativeViews';
import './css/tips.css';

/** How long the hand rests before the first tip, and how soon after one the next is there at once, so a row of icons can be read by sliding along it. */
const FIRST_MS = 400, NEXT_MS = 500;
/** How far a tip stands from its part and from the window's edge, and how large a part has its tip at the pointer instead of around its middle. */
const GAP = 6, EDGE = 4, WIDE = 280, TALL = 80;
/** A tip's size before its words are laid out. */
const ONE_LINE = { width: 80, height: 24 };
/** What has a tip: a title, or data-tip where the tip says something else than the title does. */
const NAMED = '[title]:not(iframe), [data-tip]';
/** Words and, in brackets at their end, the keys that do the same. */
const KEYS = /^(.*\S)\s+\(([⌘⌥⇧⌃←→↑↓][^()]*|(?:Esc|Escape|Enter|Space|Tab|(?:double )?Shift)(?:[ -][^()]*)?|[^\d\s()])\)$/;
const OPENED = 'shifting:tip';

/** Shows a part's tip by itself for `ms`, such as why what it waits for hasn't happened. */
export function openTip(part: Element, ms: number): void {
  part.dispatchEvent(new CustomEvent(OPENED, { bubbles: true, detail: ms }));
}

/**
 * Draws the app's tips from the titles its parts have, for the pointer and for the keyboard. While the pointer is on a part, its title is kept
 * back, since macOS would show it as well, and then given back as it was. A part whose tip has no place, such as one right over a web page,
 * keeps its title and with it the system's tip, which macOS draws over everything.
 */
export function watchTips(): () => void {
  /**
   * The part under the pointer; `titled`, whose title macOS would show there, the part itself or one it lies in; that title, kept back; and
   * whether the part has no other name.
   */
  let held: { part: Element; titled: Element | null; title: string; unnamed: boolean } | null = null;
  /** The part whose tip shows or is about to, and that tip. */
  let named: Element | null = null, tip: HTMLElement | null = null;
  let timer = 0, gone = -Infinity;
  /** A tip that opened by itself stays through what the user does elsewhere. */
  let opened = false;
  let pointer = { x: 0, y: 0 };
  /** Whether what is under the pointer came there without the hand, by a scroll or a click, and the part that was pressed last. */
  let still = false, pressed: Element | null = null;
  /** Whether a key is down that steps from one part to the next. */
  let steps = false;

  const words = (part: Element): string => (part.getAttribute('data-tip') ?? (held?.titled === part ? held.title : part.getAttribute('title')) ?? '').trim();

  /**
   * Where a part's tip shows: under it, else over it; beside the column for one of the rail's or a menu's, whose neighbours it would cover.
   * Null where it would lie under a view of macOS's or over an open menu.
   */
  const spot = (part: Element, { width, height }: { width: number; height: number }): DOMRect | null => {
    const box = part.getBoundingClientRect(), byHand = part.matches(':hover');
    const [left, right] = byHand && box.width > WIDE ? [pointer.x, pointer.x] : [box.left, box.right];
    const [top, bottom] = byHand && box.height > TALL ? [pointer.y, pointer.y + 14] : [box.top, box.bottom];
    const within = (at: number, size: number, room: number) => Math.max(EDGE, Math.min(at, room - size - EDGE));
    const column = part.closest('[data-tips="beside"], [role="menu"], [role="listbox"]')?.getBoundingClientRect();
    const places = [
      ...column === undefined ? [] : [column.right + GAP, column.left - width - GAP].map(x => [x, within((top + bottom - height) / 2, height, window.innerHeight)]),
      ...[bottom + GAP, top - height - GAP].flatMap(y => [(left + right - width) / 2, right - width, left].map(x => [within(x, width, window.innerWidth), y])),
    ].map(([x, y]) => new DOMRect(x, y, width, height)).filter(at => at.left >= EDGE && at.right <= window.innerWidth - EDGE && at.top >= EDGE && at.bottom <= window.innerHeight - EDGE);
    const menus = `[role="menu"], [role="listbox"], [popover]:popover-open:not(.slate-tip, [data-leaving])${part.ariaExpanded === 'true' ? ', [role="dialog"]' : ''}`;
    const open = [...document.querySelectorAll(menus)].filter(menu => !menu.contains(part) && menu.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      .map(menu => menu.getBoundingClientRect());
    return places.find(at => !open.some(menu => overlaps(menu, at)) && !underNativeView(at)) ?? null;
  };

  const hide = (): void => {
    window.clearTimeout(timer);
    seen.disconnect();
    if (tip !== null) gone = performance.now();
    tip?.remove();
    named = tip = null;
    opened = false;
  };
  const dismiss = (): void => { if (!opened) hide(); };
  /** Writes the tip and puts it in its place. */
  const draw = (): void => {
    if (named === null || tip === null) return;
    const [first, ...more] = words(named).split('\n'), [, before = first, keys] = KEYS.exec(first) ?? [];
    tip.replaceChildren(before);
    if (keys !== undefined) tip.append(Object.assign(document.createElement('span'), { textContent: keys }));
    if (more.length > 0) tip.append(Object.assign(document.createElement('div'), { textContent: more.join('\n') }));
    const place = first === '' ? null : spot(named, tip.getBoundingClientRect());
    if (place === null) {
      // More words than there is room for: the system's tip says them.
      if (held?.part === named) hold(null);
      return hide();
    }
    tip.style.left = `${place.left}px`;
    tip.style.top = `${place.top}px`;
  };
  const show = (part: Element, next: boolean): void => {
    // Gone or going meanwhile; or it has opened its menu, which says more than its name.
    if (!part.checkVisibility() || part.closest('[data-leaving]') !== null || part.matches('[aria-haspopup][aria-expanded="true"]')) return;
    named = part;
    tip = Object.assign(document.createElement('div'), { className: `slate-tip${next ? ' is-next' : ''}`, ariaHidden: 'true', popover: 'manual' });
    document.body.append(tip);
    // The top layer, so it stands over a dialog too.
    tip.showPopover();
    seen.observe(part);
    follow();
    draw();
  };
  const start = (part: Element): void => {
    hide();
    named = part;
    if (performance.now() - gone < NEXT_MS) show(part, true);
    else timer = window.setTimeout(() => show(part, false), FIRST_MS);
  };

  // A part that goes, or scrolls out of sight, takes its tip along.
  const seen = new IntersectionObserver(changes => { if (changes.at(-1)?.isIntersecting === false) hide(); });
  // The app may give a part another title while the tip shows or its own is kept back.
  const titles = new MutationObserver(() => {
    if (held !== null && held.titled?.getAttribute('title') !== '') keep(held);
    draw();
  });
  const follow = (): void => {
    titles.disconnect();
    for (const part of [held?.part, held?.titled, named]) if (part) titles.observe(part, { attributeFilter: ['title', 'data-tip'] });
  };

  /** Keeps back a title. An empty one stays, or that of what the part lies in would show; a part with no other name has it as its label meanwhile. */
  const keep = (from: NonNullable<typeof held>): void => {
    from.title = from.titled?.getAttribute('title') ?? '';
    if (from.title !== '') from.titled?.setAttribute('title', '');
    if (from.unnamed) from.part.ariaLabel = from.title || null;
  };
  /** Keeps back the title that shows at the part under the pointer, and gives the last one back. */
  const hold = (part: Element | null): void => {
    if (held !== null && held.title !== '' && held.titled?.getAttribute('title') === '') held.titled.setAttribute('title', held.title);
    if (held?.unnamed && held.part.ariaLabel === held.title) held.part.ariaLabel = null;
    const titled = part?.closest('[title]') ?? null;
    held = part && { part, titled, title: '', unnamed: titled === part && part.textContent?.trim() === '' && !part.matches('[aria-label], [aria-labelledby]') };
    if (held !== null) keep(held);
    follow();
  };
  const over = (target: EventTarget | null): void => {
    const near = target instanceof Element ? target.closest(NAMED) : null;
    if (near !== null && near === held?.part) return;
    const part = near !== null && words(near) !== '' && spot(near, ONE_LINE) !== null ? near : null;
    dismiss();
    pressed = null;
    hold(part);
    if (part !== null && !still) start(part);
  };

  const listeners: { [type: string]: (event: never) => void } = {
    pointerover: ({ x, y, target }: PointerEvent) => { pointer = { x, y }; over(target); },
    pointerout: ({ relatedTarget }: PointerEvent) => { if (relatedTarget === null) over(null); },
    pointermove: ({ x, y }: PointerEvent) => {
      pointer = { x, y };
      if (!still) return;
      still = false;
      if (held !== null && held.part !== pressed && held.part !== named) start(held.part);
    },
    pointerdown: () => {
      if (held !== null && held.part === named) hide(); else dismiss();
      still = true;
      pressed = held?.part ?? null;
    },
    wheel: () => { dismiss(); still = true; },
    scroll: ({ target }: Event) => { if (named !== null && target instanceof Node && target.contains(named)) dismiss(); },
    keydown: ({ key }: KeyboardEvent) => { dismiss(); steps = /^(Tab|Arrow.+|Home|End)$/.test(key); },
    keyup: () => { steps = false; },
    // Focus that comes back by itself, as from a closed dialog, names nothing: there would be no hand to take the name down.
    focusin: ({ target }: FocusEvent) => { if (steps && target instanceof Element && target.matches('button:focus-visible, a:focus-visible') && words(target) !== '') start(target); },
    focusout: ({ target }: FocusEvent) => { if (target === named && target !== held?.part) dismiss(); },
    [OPENED]: ({ target, detail }: CustomEvent<number>) => {
      if (!(target instanceof Element)) return;
      hide();
      show(target, false);
      opened = true;
      timer = window.setTimeout(hide, detail);
    },
  };
  const heard = Object.entries(listeners) as [string, EventListener][];
  // On the window, so a menu that keeps a key to itself is heard too.
  for (const [type, listener] of heard) window.addEventListener(type, listener, { capture: true, passive: true });
  window.addEventListener('blur', dismiss);
  return () => {
    for (const [type, listener] of heard) window.removeEventListener(type, listener, { capture: true });
    window.removeEventListener('blur', dismiss);
    hide();
    hold(null);
    titles.disconnect();
  };
}
