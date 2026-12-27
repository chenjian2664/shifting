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
import { NATIVE_VIEWS, overlaps } from './nativeViews';

/** What crosses the window, as --motion-move has it: it slows as it gets there. */
const SLIDE: KeyframeAnimationOptions = { duration: 220, fill: 'forwards' }, easing = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
/** A part narrower than this keeps its own layout, so it moves whole; one that ends this close to the end of what it is in has nothing beside it. */
const NARROW = 200, BESIDE = 32;

/** A part of the page: what shows of it before the change, its box after it, and the parts in it. */
type Part = { element: Element; from: DOMRect; to: DOMRect; inside: Part[] };

let running: Animation[] = [];
/** Sets off a slide that waits for the page to settle. */
let setOff = () => {};

/** What shows of a part now, which a slide under way may cut. */
function shown(element: Element): DOMRect {
  const box = element.getBoundingClientRect(), cut = running.length === 0 ? null : /^inset\(\S+ ([\d.]+)px/.exec(getComputedStyle(element).clipPath);
  return cut === null ? box : new DOMRect(box.left, box.top, box.width - Number(cut[1]), box.height);
}

/** What the window shows beside the list, from the last page that fills it up. */
function pagesIn(shell: HTMLElement): Element[] {
  const pages = [...shell.querySelectorAll('.app-content, .zoom-card')].filter(page => page.checkVisibility());
  return pages.slice(Math.max(0, pages.findLastIndex(page => page.classList.contains('is-full'))));
}

/** What stands in the window and may be laid out anew. What is out of sight needs no motion. */
function partsOf(element: Element): Part[] {
  const from = shown(element);
  if (from.width === 0) return getComputedStyle(element).display === 'contents' ? [...element.children].flatMap(partsOf) : [];
  if (from.bottom < 0 || from.top > window.innerHeight) return [];
  // Words can't be moved apart from the box they are in.
  const words = [...element.childNodes].some(node => node instanceof Text ? node.data.trim() !== ''
    : node instanceof HTMLElement && node.tagName !== 'IMG' && getComputedStyle(node).display === 'inline');
  return [{ element, from, to: from, inside: words || from.width < NARROW || element instanceof SVGElement ? [] : [...element.children].flatMap(partsOf) }];
}

/** The boxes right in an element, also behind a wrapper that draws none of its own. */
const boxesIn = (element: Element): Element[] => [...element.children].flatMap(child => child.getBoundingClientRect().width > 0 ? [child]
  : getComputedStyle(child).display === 'contents' ? boxesIn(child) : []);

/** Reads where a part and what is in it end. True when every line still breaks where it did. */
function land(part: Part): boolean {
  part.to = part.element.getBoundingClientRect();
  const inside = part.inside.map(land);
  return Math.abs(part.to.height - part.from.height) < 1 && inside.every(Boolean);
}

/**
 * The motion of a part and of what is in it. Each goes along with the one it is in, `along` from its layout at the start and at the end, and moves
 * by itself only where that is not its way. `edge` is where the one it is in ended at first.
 */
function motionsOf({ element, from, to, inside }: Part, along: readonly [number, number], edge: number): [Element, Keyframe[]][] {
  const held = element.getBoundingClientRect(), resized = from.width >= NARROW && Math.abs(to.width - from.width) > 1, end = Math.min(edge, from.right, from.left + held.width);
  // What stood where this no longer reaches has nowhere to come from. It is there at once, and so are the words beside it.
  const lost = held.width < from.width - 1 && inside.some(part => part.inside.length === 0 && part.from.right > end + 1);
  const moving = lost ? inside.filter(part => part.inside.length > 0) : inside;
  // A card is fixed to the window and would lose its hold on it, so what it is in stays and only its own parts move.
  if (inside.length > 0 && element.querySelector('.zoom-card') !== null) return moving.flatMap(part => motionsOf(part, along, end));
  const side = resized && inside.length === 0 ? { center: 0.5, right: 1, end: 1 }[getComputedStyle(element).textAlign] ?? 0 : 0;
  const away = (at: DOMRect) => at.left + at.width * side - held.left - held.width * side;
  const far = [away(from), away(to)] as const;
  // It shows no more than it had room for, so it never runs over what stands beside it.
  const cut = resized && side === 0 && from.right < edge - BESIDE;
  const own = cut || far.some((at, index) => Math.abs(at - along[index]) >= 0.5);
  const card = element.classList.contains('zoom-card'), [start, arrival] = far.map((at, index) => `${at - along[index]}px 0`);
  const room = (at: DOMRect) => ({ clipPath: `inset(-8px ${Math.max(0, held.width - at.width)}px -8px -8px${card ? ' round var(--radius-xl)' : ''})` });
  // A page that lies over another one has its new width from the start. Its shadow is the sheet where it no longer reaches, or the other would show there.
  const sheet = element.classList.contains('is-full') && held.width < from.width ? { boxShadow: `${from.width - held.width}px 0 var(--background)` } : {};
  const frames: Keyframe[] = !cut ? [{ translate: start, ...sheet, easing }, { translate: arrival, ...sheet }]
    : card ? [{ translate: start, ...room(from), easing }, { translate: arrival, ...room(to) }]
      // Words are gone before what takes their place is there, and come back once it has left. Chrome leaves out a clip it animates by itself on a
      // part without a layer of its own; the outline, which isn't there, has the page animate it.
      : [{ translate: start, ...room(from), outlineOffset: 0, easing }, to.width < from.width ? { offset: 0.6, ...room(to) } : { offset: 0.2, ...room(from), easing },
        { translate: arrival, ...room(to), outlineOffset: '1px' }];
  const way = own ? far : along;
  // What the room brings in where something else still stands waits until that has left, or their words would lie over each other.
  const fresh = inside.length === 0 ? [] : boxesIn(element).filter(child => {
    if (inside.some(part => part.element === child)) return false;
    const { left, top, width, height } = child.getBoundingClientRect(), box = new DOMRect(left + way[0], top, width, height);
    return inside.some(part => overlaps(new DOMRect(part.from.left, part.to.top, part.to.width, part.to.height), box));
  });
  return [...own ? [[element, frames] as [Element, Keyframe[]]] : [], ...fresh.map(child => [child, [{ opacity: 0 }, { opacity: 0, offset: 0.4 }, {}]] as [Element, Keyframe[]]),
    ...moving.flatMap(part => motionsOf(part, way, end))];
}

/**
 * Hides the work list or brings it back. The page is laid out for its new room once, by `change`, and not on the way: the list slides over it, and
 * everything on it goes along from where it stood, whichever side it keeps to. A page that makes room keeps the layout it has until the list is
 * there, unless its lines break elsewhere. Called again half way, it turns round from there. At once with Reduce Motion, and where a view of
 * macOS's own would have to move. With `alone` that view and the page are where they go at once, clear of the list, which slides by itself: a web
 * page comes beside the app or goes back over it.
 */
export function slideWorkList(shell: HTMLElement, change: () => void, alone = false): void {
  setOff();
  const list = shell.querySelector<HTMLElement>('.app-sidebar');
  const still = list === null || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const listed = list?.checkVisibility() === true ? list.getBoundingClientRect() : null;
  const views = [...shell.querySelectorAll(NATIVE_VIEWS)].map(view => [view, view.getBoundingClientRect()] as const);
  const parts = still || alone ? [] : pagesIn(shell).flatMap(partsOf);
  running.forEach(each => each.cancel());
  running = [];
  delete shell.dataset.sliding;
  change();
  if (still || !alone && views.some(([view, from]) => { const to = view.getBoundingClientRect(); return to.left !== from.left || to.width !== from.width; })) return;

  const to = list.getBoundingClientRect(), from = listed ?? new DOMRect(to.left - to.width, 0, to.width);
  const keepsLayout = !alone && parts.map(land).every(Boolean) && to.left > from.left;
  if (keepsLayout) shell.dataset.sliding = 'over';
  // A page laid out anew may put its parts elsewhere once it knows its width. That is before the next frame, and this hears of it last.
  const settled = new ResizeObserver(() => setOff());
  setOff = () => {
    setOff = () => {};
    settled.disconnect();
    // Every part is read before any of it is moved, so the page is laid out once.
    if (!keepsLayout) parts.forEach(land);
    const { left } = list.getBoundingClientRect();
    const motions: [Element, Keyframe[]][] = [[list, [from, to].map(at => ({ translate: `${at.left - left}px 0`, easing }))],
      ...parts.flatMap(part => motionsOf(part, [0, 0], window.innerWidth))];
    const mine = running = motions.map(([element, frames]) => element.animate(frames, SLIDE));
    shell.dataset.sliding ??= '';
    void Promise.allSettled(mine.map(each => each.finished)).then(() => {
      if (running !== mine) return;
      delete shell.dataset.sliding;
      running.forEach(each => each.cancel());
      running = [];
    });
  };
  if (keepsLayout) setOff(); else settled.observe(shell);
}
