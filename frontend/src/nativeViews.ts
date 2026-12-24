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
 * Where macOS draws a view of its own over the window: a web page, the code editor, an artifact. Nothing of the app's shows on top of it, and it
 * can't move or fade along with what is around it, so a change that would move it is made at once. Whatever draws such a view says so on its place
 * with `data-native-view`.
 */
export const NATIVE_VIEWS = '[data-native-view]';
/** An empty place is one that shows, or its picture. */
const SHOWN = `${NATIVE_VIEWS}:not(:has(> :not(.inapp-browser__frozen)))`;

export const overlaps = (a: DOMRect, b: DOMRect): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Whether what the app draws here lies under such a view, where nobody sees it. */
export const underNativeView = (box: DOMRect): boolean =>
  [...document.querySelectorAll<HTMLElement>(SHOWN)].some(view => view.checkVisibility() && overlaps(view.getBoundingClientRect(), box));
