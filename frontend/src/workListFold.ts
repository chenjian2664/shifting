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

/** Under this width of the window the page needs the work list's room; with a web page beside it, already under the second. */
const SMALL = 1180, SMALL_BESIDE = 1680;
const FOLDED_KEY = 'shifting.work-list-hidden', STAYS_KEY = 'shifting.work-list-stays';

/** Whether the user put the work list away, and whether they opened it in a small window, where it then stays. */
export type WorkListFold = { folded: boolean; stays: boolean };

export function readWorkListFold(): WorkListFold {
  try { return { folded: localStorage.getItem(FOLDED_KEY) === 'true', stays: localStorage.getItem(STAYS_KEY) === 'true' }; }
  catch { return { folded: false, stays: false }; }
}

export function saveWorkListFold({ folded, stays }: WorkListFold): void {
  try {
    localStorage.setItem(FOLDED_KEY, String(folded));
    localStorage.setItem(STAYS_KEY, String(stays));
  }
  catch { /* it still holds while Shifting runs */ }
}

/** Whether the list leaves its room to the page by itself. */
export function workListAside({ stays }: WorkListFold, windowWidth: number, pageBeside: boolean): boolean {
  return !stays && windowWidth < (pageBeside ? SMALL_BESIDE : SMALL);
}

/** What the user's press on the list's button makes of it. One that stepped aside by itself comes, and never does so again. */
export function pressWorkList(fold: WorkListFold, aside: boolean): WorkListFold {
  return aside ? { folded: false, stays: true } : { ...fold, folded: !fold.folded };
}
