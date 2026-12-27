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
import { expect, it } from 'vitest';
import { pressWorkList, workListAside } from './workListFold';

it('steps aside in a small window, or beside a web page in a larger one, and comes back with the room', () => {
  const fold = { folded: false, stays: false };
  expect([1400, 1180, 1179, 1400].map(width => workListAside(fold, width, false))).toEqual([false, false, true, false]);
  expect([1680, 1679].map(width => workListAside(fold, width, true))).toEqual([false, true]);
});

it('never steps aside again once the user opened it in a small window, also after they put it away', () => {
  const opened = pressWorkList({ folded: false, stays: false }, true);
  expect(opened).toEqual({ folded: false, stays: true });
  expect(workListAside(opened, 1100, true)).toBe(false);
  const away = pressWorkList(opened, false);
  expect(away).toEqual({ folded: true, stays: true });
  expect(pressWorkList(away, false)).toEqual(opened);
});

it('comes with one press where the user had put it away before the window got small', () => {
  expect(pressWorkList({ folded: true, stays: false }, true)).toEqual({ folded: false, stays: true });
});
