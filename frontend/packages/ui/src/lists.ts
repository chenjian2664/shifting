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
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

// For lists that change while somebody looks at them: useStillRows says which rows to draw while a hand is at work in one, and useListMotion takes the
// rows drawn to their new places. Each works without the other.

type List = RefObject<HTMLElement | null>;

/** Rows hold still this long after the pointer last moved among them, and after it left. */
const RESTED_MS = 1_200, LEFT_MS = 300;

/**
 * The groups of a list to draw: while a hand is at work in it, as they were drawn last, so what the user aims at stays under the pointer. Each row keeps
 * its place and its group, one that is gone stays and a new one waits, but what a row says is always the latest. Once the hand has rested or left,
 * everything applies. The hand is the pointer moving, pressing or scrolling in the list, or a key pressed there. A list without groups is one group.
 */
export function useStillRows<Group extends { id: string; items: readonly unknown[] }>(list: List, groups: readonly Group[], { keyOf, view = '', hold, paged = false }: {
  /** What tells one row from another, in all groups. */
  keyOf: (item: Group['items'][number]) => string | number;
  /** What the list shows, such as its filter. The user changes that, so it applies at once. */
  view?: string;
  /** True holds the rows without a hand, as while the menu of one is open. False lets everything through, as right after the user changed the list there. */
  hold?: boolean;
  /** The list is read page by page as it scrolls. Rows after the last one drawn move none of them, so the next page shows under the hand too. */
  paged?: boolean;
}): readonly Group[] {
  const drawn = useRef({ view, groups });
  /** When the hand is no longer at work. */
  const until = useRef(0), wake = useRef(() => {});
  const [, look] = useState(0);
  const order = (all: readonly Group[]) => JSON.stringify(all.map(group => [group.id, group.items.map(keyOf)]));
  const last = drawn.current;
  // With nothing drawn yet there is no place to keep.
  const holding = (hold ?? performance.now() < until.current) && last.view === view && last.groups.some(group => group.items.length > 0) && order(last.groups) !== order(groups);
  let shown = groups;
  if (holding) {
    const items = new Map(groups.flatMap(group => group.items.map(item => [keyOf(item), item])));
    shown = last.groups.map(group => ({ ...group, ...groups.find(each => each.id === group.id), items: group.items.map(item => items.get(keyOf(item)) ?? item) }));
    if (paged) {
      const known = new Set(shown.flatMap(group => group.items.map(keyOf))), latest = groups.at(-1)?.items ?? [];
      const next = latest.slice(latest.findLastIndex(item => known.has(keyOf(item))) + 1);
      shown = shown.map((group, index) => index < shown.length - 1 ? group : { ...group, items: [...group.items, ...next] });
    }
  }
  useLayoutEffect(() => { drawn.current = { view, groups: shown }; });

  useEffect(() => {
    // Heard on the window, so the list may come and go.
    const inside = (node: EventTarget | null) => node instanceof Node && list.current?.contains(node) === true;
    const hand = (event: Event) => {
      if (inside(event.target)) until.current = performance.now() + RESTED_MS;
    };
    const left = ({ target, relatedTarget }: PointerEvent) => {
      if (!inside(target) || inside(relatedTarget)) return;
      until.current = Math.min(until.current, performance.now() + LEFT_MS);
      wake.current();
    };
    const signs = ['pointermove', 'pointerdown', 'wheel', 'keydown'];
    signs.forEach(sign => window.addEventListener(sign, hand, { capture: true, passive: true }));
    window.addEventListener('pointerout', left, true);
    return () => { signs.forEach(sign => window.removeEventListener(sign, hand, { capture: true })); window.removeEventListener('pointerout', left, true); };
  }, [list]);
  useEffect(() => {
    if (!holding || hold === true) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const rest = until.current - performance.now();
      if (rest > 0) timer = setTimeout(check, rest);
      else look(turn => turn + 1);
    };
    wake.current = check;
    check();
    return () => { clearTimeout(timer); wake.current = () => {}; };
  }, [holding, hold]);
  return shown;
}

/** More rows than this come or go at once: a whole new list is not a move. */
const MOST = 24;
const SLIDE = { id: 'list-slide', duration: 180, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
const FADE_IN = { duration: 140, easing: 'ease-out' }, FADE_OUT = { duration: 100, easing: 'ease-out', fill: 'forwards' as const };
const slideOf = (element: Element) => element.getAnimations().find(each => each.id === SLIDE.id);

/** A row and its box, from the list's top left corner: it is `seen` where a slide has brought it so far, and belongs at `top`. */
type Row = { element: HTMLElement; parent: HTMLElement | null; seen: number; top: number; left: number; width: number; height: number };

const elementsIn = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('[data-row]:not([data-leaving] *)')];

function rowsIn(host: HTMLElement): Map<string, Row> {
  const frame = host.getBoundingClientRect();
  return new Map(elementsIn(host).map(element => {
    const box = element.getBoundingClientRect(), seen = box.top - frame.top;
    const slid = slideOf(element) === undefined ? 0 : Number.parseFloat(getComputedStyle(element).translate.split(' ')[1] ?? '0');
    return [element.dataset.row ?? '', { element, parent: element.parentElement, seen, top: seen - slid, left: box.left - frame.left, width: box.width, height: box.height }];
  }));
}

/** The rows that pass others from one order to the other: all but the most that keep theirs. Of one that sinks past five, that one and not the five. */
function passing(before: readonly string[], now: readonly string[]): Set<string> {
  const places = new Map(before.map((key, place) => [key, place]));
  const longest = (runs: { keys: string[] }[]) => runs.reduce<string[]>((most, { keys }) => keys.length > most.length ? keys : most, []);
  // The most rows that keep their order and end with each.
  const runs: { place: number; keys: string[] }[] = [];
  for (const key of now) {
    const place = places.get(key);
    if (place !== undefined) runs.push({ place, keys: [...longest(runs.filter(run => run.place < place)), key] });
  }
  const still = longest(runs);
  return new Set(now.filter(key => places.has(key) && !still.includes(key)));
}

/** Keeps a scrolled list on what it shows, by the first row in view that stays in order. The browser holds it by a row too, but follows that one when it goes elsewhere. */
function holdView(host: HTMLElement, rows: Map<string, Row>, now: Map<string, Row>, over: Set<string>): void {
  for (const [key, was] of rows) {
    const row = now.get(key);
    if (row === undefined || over.has(key) || was.seen + was.height <= 0 || getComputedStyle(row.element).position === 'sticky') continue;
    host.scrollTop += row.top - was.top;
    return;
  }
}

/** Puts a row that is gone back where it was seen, as a picture nobody can reach or find by its key, until it has faded under the rows that close up. */
function leave(host: HTMLElement, { element, parent, seen, left, width, height }: Row): void {
  element.dataset.leaving = element.dataset.row;
  delete element.dataset.row;
  element.inert = true;
  Object.assign(element.style, { position: 'absolute', top: '0', left: '0', width: `${width}px`, height: `${height}px`, margin: '0', boxSizing: 'border-box' });
  (parent !== null && host.contains(parent) ? parent : host).append(element);
  // Back on the page its own animations start over; it keeps what it showed last.
  for (const each of element.getAnimations({ subtree: true })) if (each.effect?.getComputedTiming().endTime !== Infinity) each.finish();
  const frame = host.getBoundingClientRect(), box = element.getBoundingClientRect();
  Object.assign(element.style, { top: `${frame.top + seen - box.top}px`, left: `${frame.left + left - box.left}px` });
  void element.animate({ opacity: 0 }, FADE_OUT).finished.catch(() => {}).then(() => element.remove());
}

/**
 * Rows that change places slide there, a new one fades in, and one that is gone fades where it was while the others close up over it. A row that passes
 * others goes over them, so two lines never run through each other. A change on the way goes on from where the rows are, and a slide to a place that
 * has not changed just goes on. A list as tall as its rows closes up in step, and so does a box around it; a scrolled one keeps showing what it showed.
 * Rows of another `view`, such as another filter, stand at once. With Reduce Motion nothing slides, and a row that is gone is gone at once.
 *
 * Every row carries `data-row` with a key of its own, and so does what else stands in the list, such as a heading. The list is `position: relative`, and
 * a row that can pass others is positioned as well or stands in a grid or flex box. While they move, rows are as solid as `--row-surface`, the color
 * behind the list: the page's background unless the list names another. A heading that sticks has a `z-index` above 2, or they go over it.
 *
 * The hook belongs into the component that draws the rows, so that it hears of every change. A long list also says in `order` which rows it draws, so
 * that they are not measured where the page around them changes and they do not.
 */
export function useListMotion(list: List, view = '', order?: string): void {
  const drawn = useRef({ view, order }), seen = useRef<{ host: HTMLElement; frame: CSSNumberish | null; rows: Map<string, Row>; scrolled: boolean; room: number } | null>(null);
  const same = order !== undefined && order === drawn.current.order && view === drawn.current.view, host = same ? null : list.current;
  // No hook runs right before the page changes, so what is seen then is read here. That counts what moved since the last render: a scrolled list, or a
  // row that was opened in place. Until the next frame it stays what is seen, and reading it again would lay the page out for nothing.
  if (host !== null && (seen.current?.host !== host || seen.current.frame !== document.timeline.currentTime)) {
    seen.current = { host, frame: document.timeline.currentTime, rows: rowsIn(host), scrolled: host.scrollTop > 0, room: host.offsetHeight };
  }
  useLayoutEffect(() => {
    const another = drawn.current.view !== view, before = same ? null : seen.current;
    drawn.current = { view, order };
    if (before === null || before.host !== list.current) return;
    const { host, rows, scrolled, room } = before, keys = [...rows.keys()];
    if (!another && keys.join('\n') === [...new Set(elementsIn(host).map(element => element.dataset.row ?? ''))].join('\n')) return;
    seen.current = null;
    let now = rowsIn(host);
    const over = passing(keys, [...now.keys()]);
    if (scrolled && !another) { holdView(host, rows, now, over); now = rowsIn(host); }
    const fresh = [...now].filter(([key]) => !rows.has(key)).map(([, row]) => row);
    const gone = [...rows].filter(([key, { element }]) => !now.has(key) && !element.isConnected).map(([, row]) => row);
    // With no row left, what the page says instead takes their place.
    if (another || rows.size === 0 || now.size === 0 || fresh.length > MOST || gone.length > MOST) {
      for (const element of [host, ...[...now.values()].map(row => row.element)]) slideOf(element)?.finish();
      host.querySelectorAll('[data-leaving]:not([data-soft])').forEach(each => each.remove());
      return;
    }
    for (const { element } of fresh) element.animate([{ opacity: 0 }, {}], FADE_IN);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    slideOf(host)?.cancel();
    const closed = Number.parseFloat(getComputedStyle(host).height), more = room - host.offsetHeight;
    // Clipped, or a row that fades below its new end would bring a scroll bar. Scrolled, it would lose its place by that.
    if (more > 0 && host.scrollTop === 0) host.animate([{ height: `${closed + more}px`, overflow: 'clip' }, { height: `${closed}px`, overflow: 'clip' }], SLIDE);
    for (const row of gone) leave(host, row);

    // From or to a place far out of view, a row comes from or goes just over the edge.
    const inView = (place: number, height: number) => Math.min(Math.max(place, -height), Math.max(room, host.offsetHeight));
    const places = [...now.values()];
    [...now].forEach(([key, { element, top, height }], index) => {
      const was = rows.get(key), running = slideOf(element);
      if (was === undefined || running !== undefined && Math.abs(was.top - top) <= 1) return;
      running?.cancel();
      const from = inView(was.seen, height), to = inView(top, height);
      if (Math.abs(from - to) <= 1) return;
      const own = getComputedStyle(element).backgroundColor, surface = 'var(--row-surface, var(--background))';
      // The shadow closes the gap to the next row, or what fades under the rows shows there.
      const gap = Math.min(Math.max((places[index + 1]?.top ?? 0) - top - height, 0), height);
      const solid = { zIndex: over.has(key) ? 2 : 1, background: `linear-gradient(${own}, ${own}), ${surface}`, boxShadow: `0 ${gap}px ${surface}` };
      element.animate([{ translate: `0 ${from - top}px`, ...solid }, { translate: `0 ${to - top}px`, ...solid }], SLIDE);
    });
  });
}
