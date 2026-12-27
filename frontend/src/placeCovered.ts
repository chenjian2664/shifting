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
import { overlaps } from './nativeViews';

/**
 * Whether the app draws something over this place, where macOS would draw its view above it. Pages and cards come in the document in the order in
 * which they lie on each other, so what is open in one that comes before the place lies under it, unless the window draws it above everything.
 * A web page beside the app leaves the place free; only a panel of it can reach over.
 */
export function placeCovered(place: HTMLElement): boolean {
  return [...document.querySelectorAll('dialog:modal, [role="dialog"]:not([hidden]), [data-focus-break-entrance]')].some(part => {
    if (part.contains(place) || part.getClientRects().length === 0) return false;
    if (part.matches(':modal, :popover-open, [data-focus-break-entrance]')) return true;
    if (part.closest('.inapp-browser-overlay.is-beside') !== null) return overlaps(part.getBoundingClientRect(), place.getBoundingClientRect());
    const page = part.closest('.app-content, .app-shell, .zoom-layer');
    return page === null || page.contains(place) || (page.compareDocumentPosition(place) & Node.DOCUMENT_POSITION_FOLLOWING) === 0;
  });
}
