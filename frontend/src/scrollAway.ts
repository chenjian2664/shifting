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
import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Scrolls a page at once by what something on it is `away` from its place. A page that ends before that gets the room below that it needs, which
 * goes again as the page is scrolled back or grows.
 */
export function scrollAway(page: HTMLElement, away: () => number): void {
  page.style.paddingBottom = '';
  page.scrollTop += away();
  if (away() < 1) return;
  const own = parseFloat(getComputedStyle(page).paddingBottom);
  page.style.paddingBottom = `${page.clientHeight}px`;
  page.scrollTop += away();
  const fit = () => {
    const room = page.scrollTop + page.clientHeight - page.scrollHeight + parseFloat(page.style.paddingBottom);
    page.style.paddingBottom = room > own ? `${room}px` : '';
    page.onscroll = room > own ? fit : null;
  };
  fit();
}

/**
 * A page that was behind another view comes back at what was at its top, whatever came in above that meanwhile. While it is in sight the browser
 * holds the place by itself. `inView` names what is in view, first what the page is held by.
 */
export function usePlaceBehind(page: RefObject<HTMLElement | null>, inView: (page: HTMLElement) => HTMLElement[]): void {
  const left = useRef<[part: HTMLElement, top: number][]>([]);
  useLayoutEffect(() => {
    const host = page.current;
    if (host === null) return undefined;
    const topOf = (part: HTMLElement) => part.getBoundingClientRect().top - host.getBoundingClientRect().top;
    const [part, top] = left.current.find(([each]) => each.checkVisibility()) ?? [];
    if (part !== undefined && top !== undefined && Math.abs(topOf(part) - top) >= 1) scrollAway(host, () => topOf(part) - top);
    // At the very top it stays there, as the browser has it too, so what is new above shows.
    return () => { left.current = host.scrollTop === 0 ? [] : inView(host).map(each => [each, topOf(each)]); };
  }, [page, inView]);
}
