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
import { pressedAway } from '@shifting/ui/usePopoverDismiss';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { overlaps, underNativeView } from './nativeViews';
import './css/toasts.css';

type Props = {
  text: string;
  onUndo?: () => void;
  /** What the action button says; it undoes by default. */
  actionLabel?: string;
  onDismiss: () => void;
  /** Only where the usual time doesn't fit: long enough to read the words, or to reach the button. */
  durationMs?: number;
};

/** After the pointer or the keyboard has left it, a toast stays at least this long. */
const AFTER_MS = 2000;

/** The dialogs that are open over the window, the one on top last. */
const dialogs: HTMLElement[] = [];

/** The one place toasts stand, so a second one goes above the first instead of over it. */
export function toastStack(): HTMLElement {
  // Inside the app's window it leaves the page beside it alone.
  const dialog = dialogs.at(-1), host = dialog ?? document.querySelector('.browser-workspace') ?? document.body;
  const stack = document.querySelector<HTMLElement>('.sh-toasts') ?? document.createElement('div');
  if (stack.parentElement === host) return stack;
  // It may stand at the head of the window, and does so in its new place too.
  stack.classList.add('sh-toasts');
  // Screen readers follow a region that was there before its words.
  stack.ariaLive = 'polite';
  // A press on a button here leaves the keyboard where it is, as in words being typed.
  stack.onmousedown = event => { if (event.target instanceof Element && event.target.closest('button') !== null) event.preventDefault(); };
  // What stands there already does not arrive again.
  for (const toast of stack.children) toast.setAttribute('data-turned', '');
  host.append(stack);
  stack.popover = dialog === undefined ? null : 'manual';
  if (dialog !== undefined) stack.showPopover();
  return stack;
}

/** Nothing but a dialog can be reached while it is open over the window, so the toasts stand in it, until the returned function takes them out again. */
export function toastsIn(dialog: HTMLElement): () => void {
  // One that is opened with another one in it lies under that.
  const inner = dialogs.findIndex(each => dialog.contains(each));
  dialogs.splice(inner < 0 ? dialogs.length : inner, 0, dialog);
  const move = () => { if (document.querySelector('.sh-toasts') !== null) toastStack(); };
  move();
  return () => {
    if (!dialogs.includes(dialog)) return;
    dialogs.splice(dialogs.indexOf(dialog), 1);
    move();
  };
}

/** Stands the toasts where they all show: at the foot of the window, above a composer there, or at its head when a view of macOS's lies at the foot. */
export function place(toast: HTMLElement): void {
  const stack = toast.parentElement;
  if (stack === null) return;
  stack.classList.remove('is-high');
  stack.style.bottom = '';
  const { left, width } = toast.getBoundingClientRect(), { top, height } = stack.getBoundingClientRect(), box = new DOMRect(left, top, width, height);
  if (underNativeView(box)) { stack.classList.add('is-high'); return; }
  // The chips over a docked composer belong to it.
  const composers = [...document.querySelectorAll<HTMLElement>('.agt-compose, .agt-dock__inner, .agt-bottom')].filter(each => each.checkVisibility()).map(each => each.getBoundingClientRect())
    .filter(each => overlaps(each, box));
  if (composers.length > 0) stack.style.bottom = `${window.innerHeight - Math.min(...composers.map(each => each.top)) + 8}px`;
}

/**
 * A short line at the foot of the window, with a way back or on when there is one. Its time stops while the pointer or the keyboard is on it,
 * and the ring shows how much of it is left for the button. Render with a per-message `key`, so a new message starts its own time.
 */
export default function Toast({ text, onUndo, actionLabel = 'Undo', onDismiss, durationMs = onUndo === undefined ? Math.max(2600, 1500 + 50 * text.length) : 6000 }: Props) {
  const toast = useRef<HTMLDivElement>(null), ring = useRef<SVGCircleElement>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  const [pointed, setPointed] = useState(false), [focused, setFocused] = useState(false);
  const held = pointed || focused, left = useRef(durationMs);

  // ponytail: placed once, as it comes. A page or a composer that opens under it later isn't followed; a toast is gone in seconds.
  useLayoutEffect(() => { if (toast.current !== null) place(toast.current); }, []);
  useEffect(() => { left.current = durationMs; }, [durationMs]);
  useEffect(() => {
    // As Slate's ring that empties: with Reduce Motion it steps down with the seconds.
    const easing = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? `steps(${Math.ceil(left.current / 1000)})` : 'linear';
    const drain = ring.current?.animate([{ strokeDashoffset: Math.max(0, 1 - left.current / durationMs) }, { strokeDashoffset: 1 }], { duration: left.current, fill: 'forwards', easing });
    if (held) { drain?.pause(); return () => drain?.cancel(); }
    const from = performance.now(), timer = window.setTimeout(() => dismiss.current(), left.current);
    return () => { drain?.cancel(); window.clearTimeout(timer); left.current = Math.max(AFTER_MS, left.current - (performance.now() - from)); };
  }, [held, durationMs]);

  return createPortal(
    <div ref={toast} data-soft="toast" className="sh-toast" onPointerEnter={() => setPointed(true)} onPointerLeave={() => setPointed(false)}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
      {onUndo && <svg className="sh-toast__ring" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.5" /><circle ref={ring} cx="7" cy="7" r="5.5" pathLength="1" /></svg>}
      <span className="sh-toast__text">{text}</span>
      {onUndo && <button className="sh-toast__undo" type="button" onClick={() => { onUndo(); pressedAway(); }}>{actionLabel}</button>}
    </div>,
    toastStack(),
  );
}
