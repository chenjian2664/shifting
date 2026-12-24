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
