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
import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildBrowserFixture, deadline } from '../../fixtures/browserFixture';

/** `over` when the pointer counts as being on the box, which then answers it, `checked` when its check is drawn. */
type State = { ticked: boolean; ticks: number; open: boolean; over: boolean; height: number; checked: boolean };

let fixture: Awaited<ReturnType<typeof buildBrowserFixture>>;
beforeAll(async () => {
  fixture = await buildBrowserFixture({ prefix: 'shifting-tick-finding-', entry: 'src/pulls/agent-review/fixtures/tickFindingBrowser.tsx', global: 'TickFindingTests', styles: true, charset: true, width: 760, height: 600 });
}, deadline(30_000));
afterAll(() => fixture?.dispose());

/** Real presses at these places, counted from the middle of the box, with how the card stands after each. */
const press = (places: readonly (readonly [number, number])[], busy = false) => fixture.run<State[]>({ body: `
  const js = code => window.webContents.executeJavaScript(code), wait = ms => new Promise(done => setTimeout(done, ms));
  const box = await js('TickFindingTests.open(${busy})');
  const results = [];
  for (const [right, down] of ${JSON.stringify(places)}) {
    const at = { x: Math.round(box.x + right), y: Math.round(box.y + down) };
    window.webContents.sendInputEvent({ type: 'mouseMove', ...at });
    await wait(60);
    const { over } = await js('TickFindingTests.state()');
    window.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...at });
    window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at });
    await wait(60);
    results.push({ ...await js('TickFindingTests.state()'), over });
  }` });

it('takes a near miss as a tick, and folds the card only beyond it', async () => {
  const around = await press([[0, 0], [13, 0], [-13, 0], [0, 13], [0, -13], [13, 13], [-13, -13]]);
  expect(around.map(each => each.ticked)).toEqual([true, false, true, false, true, false, true]);
  expect(around.map(each => each.checked)).toEqual(around.map(each => each.ticked));
  expect(around.map(each => each.ticks)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(around.every(each => each.open && each.over && each.height === around[0].height)).toBe(true);

  const [beyond] = await press([[60, 0]]);
  expect(beyond).toMatchObject({ ticked: false, ticks: 0, open: false, over: false });
}, deadline(30_000));

it('does nothing at all while the box cannot be ticked', async () => {
  const waiting = await press([[0, 0], [13, 0]], true);
  expect(waiting.every(each => each.open && !each.ticked && each.ticks === 0)).toBe(true);
}, deadline(30_000));

it('leaves the keyboard on a box that is ticked, and ticks it once', async () => {
  const results = await fixture.run({ body: `const results = await window.webContents.executeJavaScript('TickFindingTests.byKeyboard()');` });
  expect(results).toEqual({ meanwhile: true, after: true, ticks: 1, ticked: true });
}, deadline(30_000));
