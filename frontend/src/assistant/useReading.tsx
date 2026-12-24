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
import { Button } from '@shifting/ui/slate';
import { ArrowDown } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { AssistantViewDto } from '../types';
import { onItsWay } from './useAssistant';

/** Closer to the end than this counts as being there. */
const NEAR = 80;
/** What is left of the conversation over the line it is read from. */
const OVER = 12;
/** As `--motion-move`, which a scroll can't take from the style sheet. */
const MOVE: KeyframeAnimationOptions & { duration: number } = { duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };

const still = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const end = (view: HTMLElement): number => view.scrollHeight - view.clientHeight;
/** Where something in the conversation starts, from the top of all of it. */
const topOf = (view: HTMLElement, part: Element): number => part.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop;
const questions = (view: HTMLElement): number[] => [...view.querySelectorAll('[data-question]')].map(each => topOf(view, each));
/** Where the next answer will start: in the place of what the reply says it does, or at the end. */
const nextAt = (view: HTMLElement): number => {
  const replying = view.querySelector('.assistant-replying');
  if (replying !== null) return topOf(view, replying);
  if (end(view) > 0) return view.scrollHeight;
  // What does not fill the view ends higher than the view does.
  const all = document.createRange();
  all.selectNodeContents(view);
  return all.getBoundingClientRect().bottom - view.getBoundingClientRect().top;
};
/** Whether what starts `at` is still below what the reader sees. */
const below = (view: HTMLElement, at: number): boolean => at > view.scrollTop + view.clientHeight - 2 * OVER;
/** Where to read what starts `at` from: the question it answers, when that is right over it, so both are in sight. */
const readFrom = (view: HTMLElement, at: number): number => {
  const asked = questions(view).findLast(each => each < at) ?? at;
  return (at - asked < view.clientHeight / 2 ? asked : at) - OVER;
};

/**
 * Reading a conversation in the element that scrolls it: the user's own message always comes into view, an answer starts at its first line,
 * and what comes while they read further up leaves them there. Gives the button that leads to it, for the end of that element.
 */
export function useReading(scroller: RefObject<HTMLElement | null>, conversation: string, chat: AssistantViewDto | null, on = true): ReactNode {
  const items = chat?.items ?? [];
  const newest = items.at(-1);
  const count = items.length;
  const mine = newest !== undefined && onItsWay(newest);
  // Words can go on their way before the conversation they go to was read.
  const read = items.some(item => !onItsWay(item));
  // What else makes the conversation longer while a reply is on its way.
  const written = `${chat?.running} ${chat?.steps?.length} ${chat?.log?.map(line => line.text).join('').length}`;
  const was = useRef<{ conversation: string; read: boolean; count: number; height: number; next: number } | null>(null);
  /** How far the reader is from the end, and where what came meanwhile starts. */
  const left = useRef(0);
  const unseen = useRef<number | null>(null);
  const glide = useRef(0);
  const growth = useRef<Animation | null>(null);
  const [news, setNews] = useState(false);

  const go = useCallback((view: HTMLElement, wanted: number, at = still()) => {
    const from = view.scrollTop;
    const to = Math.max(0, Math.min(end(view), wanted));
    cancelAnimationFrame(glide.current);
    glide.current = 0;
    left.current = end(view) - to;
    unseen.current = null;
    setNews(false);
    if (at || Math.abs(to - from) < 2) { view.scrollTop = to; return; }
    const start = performance.now();
    const step = (now: number) => {
      const part = Math.min(1, Math.max(0, now - start) / MOVE.duration);
      view.scrollTop = from + (to - from) * (1 - (1 - part) ** 3);
      glide.current = part < 1 ? requestAnimationFrame(step) : 0;
    };
    glide.current = requestAnimationFrame(step);
  }, []);

  useLayoutEffect(() => {
    const view = scroller.current;
    const before = was.current;
    if (!on || view === null) { was.current = null; return; }
    // A window still growing to the last answer grows on from where it is.
    const height = growth.current?.playState === 'running' ? view.offsetHeight : before?.height ?? 0;
    growth.current?.cancel();
    was.current = { conversation, read, count, height: view.offsetHeight, next: nextAt(view) };
    const opens = before === null || before.conversation !== conversation || !before.read;
    if (opens || mine && count > before.count) go(view, (questions(view).at(-1) ?? view.scrollHeight) - OVER, opens || still());
    else if (left.current < NEAR) go(view, count > before.count ? readFrom(view, before.next) : view.scrollHeight);
    else {
      left.current = end(view) - view.scrollTop;
      if (count > before.count && below(view, before.next)) {
        unseen.current ??= before.next;
        setNews(true);
      }
    }
    if (view.offsetHeight - height > 24 && before !== null && !still()) {
      // It is too short for what it holds until it is there, and a scroll bar that comes only for that would push the words aside.
      const overflowY = end(view) > 0 ? 'scroll' : 'hidden';
      growth.current = view.animate([{ height: `${height}px`, overflowY }, { height: `${view.offsetHeight}px`, overflowY }], MOVE);
    }
  }, [scroller, on, conversation, read, count, mine, written, go]);

  useEffect(() => {
    const view = scroller.current;
    if (!on || view === null) return;
    const look = () => {
      if (glide.current !== 0) return;
      left.current = end(view) - view.scrollTop;
      if (unseen.current === null || below(view, unseen.current)) return;
      unseen.current = null;
      setNews(false);
    };
    // A hand on the page ends a glide at once, wherever it is.
    const take = () => { cancelAnimationFrame(glide.current); glide.current = 0; };
    // Words typed under it make it shorter: whoever is at the end stays there.
    const sized = new ResizeObserver(() => {
      if (growth.current?.playState === 'running') return;
      if (was.current !== null) was.current.height = view.offsetHeight;
      if (glide.current === 0 && left.current < NEAR) view.scrollTop = end(view) - left.current;
    });
    sized.observe(view);
    view.addEventListener('scroll', look, { passive: true });
    for (const type of ['wheel', 'pointerdown', 'keydown']) view.addEventListener(type, take, { passive: true });
    return () => {
      take();
      sized.disconnect();
      view.removeEventListener('scroll', look);
      for (const type of ['wheel', 'pointerdown', 'keydown']) view.removeEventListener(type, take);
    };
  }, [scroller, on, conversation]);

  if (!news) return null;
  // A press on it leaves the caret in the box under the conversation.
  return <div className="assistant-news"><Button type="button" variant="outline" size="sm" className="dark:bg-popover" onMouseDown={event => event.preventDefault()} onClick={() => {
    if (scroller.current !== null) go(scroller.current, readFrom(scroller.current, unseen.current ?? scroller.current.scrollHeight));
  }}><ArrowDown aria-hidden="true" />{newest?.kind === 'RECEIPT' || newest?.kind === 'REPORT' ? 'Latest' : 'New answer'}</Button></div>;
}
