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
import { runBrowserFixture, deadline } from './fixtures/browserFixture';

const fixture = { prefix: 'shifting-screen-history-', entry: 'src/fixtures/screenHistoryBrowser.tsx', global: 'ScreenHistoryTests', styles: true, width: 1460, height: 800,
  // A hidden window has no focus of its own, and its page hears of none.
  setup: `window.webContents.debugger.attach();
    window.webContents.once('dom-ready', () => window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }));` };

it('goes back and forward through pages, cards, places and web pages in one history', async () => {
  const results = await runBrowserFixture<{ name: string }[]>(fixture);
  expect(results.map(result => result.name)).toEqual(['pages and places', 'cards', 'web pages', 'search over a web page', 'beside the app', 'chat notifications']);
}, deadline(30_000));

it('returns to a workspace from the pull request over it', async () => {
  const results = await runBrowserFixture<{ name: string }[]>({ ...fixture, body: `const results = await window.webContents.executeJavaScript('ScreenHistoryTests.runWorkspace()');` });
  expect(results.map(result => result.name)).toEqual(['name in the header', 'workspace switcher', 'Workspaces in the column', 'shortcut of Workspaces', 'all workspaces', 'a double click']);
}, deadline(30_000));

it('brings the last three pages back as they were left', async () => {
  const results = await runBrowserFixture<{ name: string }[]>({ ...fixture, body: `const results = await window.webContents.executeJavaScript('ScreenHistoryTests.runPlaces()');` });
  expect(results.map(result => result.name)).toEqual(['scroll and tab', 'unsent text', 'three stay ready']);
}, deadline(30_000));
