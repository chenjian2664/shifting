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

const TURN: KeyframeAnimationOptions = { duration: 140, easing: 'cubic-bezier(.2, .8, .2, 1)' };
const isSoft = (node: Node): node is HTMLElement => node instanceof HTMLElement && node.dataset.soft !== undefined;
/** The soft elements a removed or added node stands for: itself, or what a wrapper that draws nothing holds. */
const softOf = (node: Node): HTMLElement[] => isSoft(node) ? [node] : node instanceof HTMLElement && node.style.display === 'contents' ? [...node.children].flatMap(softOf) : [];
const sameKind = (one: HTMLElement, other: HTMLElement): boolean => one.dataset.soft === other.dataset.soft && one.classList[0] === other.classList[0];
const leaving = (like: HTMLElement): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-soft][data-leaving]')].filter(old => sameKind(old, like));
/** Whether it is the overlay that a box lies on: a sheet's, or that of a dialog drawn by its page, which has no backdrop of its own. */
const isOverlay = (node: HTMLElement): boolean => node.dataset.soft === 'sheet' || node.dataset.soft === 'dialog' && !(node instanceof HTMLDialogElement);
/** What moves: the box on its overlay, or the element itself. */
const moving = (node: HTMLElement): Element => isOverlay(node) ? node.firstElementChild ?? node : node;

/** Where the scrim of a dialog goes on from. It has none until it is shown, so its arrival in css/motion.css is told instead of made here. */
const scrimFrom = (dialog: HTMLElement, opacity: string) => dialog.style.setProperty('--scrim-from', opacity);

/**
 * What React takes off the page leaves softly. An element with `data-soft` that was just removed goes back where it was as a picture of
 * itself, out of reach of the pointer, the keyboard and screen readers, plays its way out (css/motion.css) and is gone. The part it was
 * drawn by has already let go of it, so nothing waits for the motion. Opened again meanwhile, the new one turns round from where it is.
 */
export function watchSoft(): () => void {
  // A node put back on the page starts at the top of what it scrolled.
  const scrolled = new WeakMap<Element, [number, number]>();
  const onScroll = ({ target }: Event) => { if (target instanceof Element && target.closest('[data-soft]') !== null) scrolled.set(target, [target.scrollLeft, target.scrollTop]); };

  const leave = (node: HTMLElement, parent: Node, before: Node | null) => {
    if (!parent.isConnected) return;
    const places = [node, ...node.querySelectorAll('*')].flatMap(each => { const place = scrolled.get(each); return place === undefined ? [] : [[each, place] as const]; });
    node.inert = true;
    node.dataset.leaving = '';
    delete node.dataset.turned;
    node.ariaHidden = 'true';
    for (const each of [node, moving(node)]) { each.ariaModal = null; each.role = null; }
    parent.insertBefore(node, before?.parentNode === parent ? before : null);
    // The top layer keeps a dialog, or a menu that was there, over what it covered, wherever in the page it is drawn. One taken away while open is closed first.
    if (node instanceof HTMLDialogElement) { node.close(); node.popover = 'manual'; }
    if (node.popover !== null) node.showPopover();
    for (const [each, [left, top]] of places) { each.scrollLeft = left; each.scrollTop = top; }
    const way = [...new Set([node, moving(node)])].flatMap(each => each.getAnimations()).filter(each => each.effect?.getComputedTiming().iterations !== Infinity);
    void Promise.allSettled(way.map(each => each.finished)).then(() => node.remove());
  };

  const turnRound = (old: HTMLElement, fresh: HTMLElement) => {
    const { translate, transform } = getComputedStyle(moving(old)), opacity = Math.min(Number(getComputedStyle(moving(old)).opacity), Number(getComputedStyle(old).opacity));
    const travels = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    fresh.dataset.turned = '';
    moving(fresh).animate([{ opacity, ...travels ? { translate, transform } : {} }, {}], TURN);
    if (isOverlay(fresh)) fresh.animate([{ backgroundColor: getComputedStyle(old).backgroundColor }, {}], TURN);
    else if (fresh instanceof HTMLDialogElement) scrimFrom(fresh, getComputedStyle(old, '::backdrop').opacity);
  };

  const changes = new MutationObserver(records => {
    const gone: [HTMLElement, Node, Node | null][] = [], come: HTMLElement[] = [];
    for (const { target, addedNodes, removedNodes, nextSibling } of records) {
      for (const fresh of [...addedNodes].flatMap(softOf)) {
        if (fresh.dataset.leaving !== undefined) continue;
        come.push(fresh);
        const [old, ...others] = leaving(fresh);
        if (old !== undefined) turnRound(old, fresh);
        [old, ...others].forEach(each => each?.remove());
      }
      for (const node of [...removedNodes].flatMap(softOf)) if (node.dataset.leaving === undefined) gone.push([node, target, nextSibling]);
    }
    // One that only moved, or that another of its kind took the place of, has nothing to leave.
    for (const [node, parent, before] of gone) {
      if (node.isConnected) continue;
      const next = come.find(each => each.isConnected && sameKind(each, node));
      if (next === undefined) leave(node, parent, before);
      // The next step of a dialog or a sheet stands there at once, on the scrim that is there already.
      else if (node.dataset.soft === 'dialog' || node.dataset.soft === 'sheet') { next.dataset.turned = ''; scrimFrom(next, '1'); }
    }
  });
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  changes.observe(document.body, { childList: true, subtree: true });
  return () => { document.removeEventListener('scroll', onScroll, { capture: true }); changes.disconnect(); };
}

/** Says on the page whether the last press was a key or the pointer: what a key opens or moves is there at once. */
export function watchHands(): () => void {
  const by = (hand: string) => () => { document.documentElement.dataset.by = hand; };
  const keys = by('keys'), pointer = by('pointer');
  window.addEventListener('keydown', keys, true);
  window.addEventListener('pointerdown', pointer, true);
  return () => { window.removeEventListener('keydown', keys, true); window.removeEventListener('pointerdown', pointer, true); };
}
