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
/** The second press of a double click comes within this, and still means the button it came from, never what took its place. */
export const TWICE_MS = 400;

/**
 * A press that changed what stands under it. The second one of a double click, and the key held on, were meant for what stood there before, so
 * nothing hears them.
 */
export function pressedAway(): void {
  const spare = (event: Event) => { event.preventDefault(); event.stopPropagation(); };
  const click = (event: MouseEvent) => { if (event.detail > 1) spare(event); };
  const key = (event: KeyboardEvent) => { if (event.repeat) spare(event); else window.removeEventListener('keydown', key, true); };
  window.addEventListener('click', click, true);
  window.addEventListener('keydown', key, true);
  setTimeout(() => window.removeEventListener('click', click, true), TWICE_MS);
}
