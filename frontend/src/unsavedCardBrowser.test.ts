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
import { deadline, runBrowserFixture, type ScenarioResult } from './fixtures/browserFixture';

const fixture = { prefix: 'shifting-unsaved-card-', entry: 'src/fixtures/unsavedCardBrowser.tsx', global: 'UnsavedCard', styles: true, width: 1460, height: 800, timeoutMs: 80_000,
  // A hidden window has no focus of its own, and its page hears of none.
  setup: `window.webContents.debugger.attach();
    window.webContents.once('dom-ready', () => window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }));` };
const WAYS = ['the place under it', 'another place', 'the shortcut of the place under it', 'the shortcut of another place', 'Back, pressed twice', 'a row of the work list', 'a link to the page under it',
  'a link where every page fills the app', 'a link to another address', 'an address that changes by itself', 'a new task', 'work an Epic starts', 'the phone', 'an alert', 'a reminder', 'a decision that waits', 'the workspace switcher'];

it.each(['card', 'web'])('asks about unsaved code under a %s before anything closes it', async cover => {
  const results = await runBrowserFixture<ScenarioResult[]>({ ...fixture, body: `const results = await window.webContents.executeJavaScript('UnsavedCard.runWays("${cover}")');` });
  expect(results).toEqual(WAYS.filter(name => cover === 'card' || name !== 'work an Epic starts').map(name => ({ name })));
}, deadline(90_000));

it('asks about unsaved code whatever else happens to its card', async () => {
  const results = await runBrowserFixture<ScenarioResult[]>({ ...fixture, body: `const results = await window.webContents.executeJavaScript('UnsavedCard.runCases()');` });
  expect(results).toEqual(['its own ways to close', 'a pull request and a review with an editor', 'two at once', 'what lies over it goes alone', 'its editor is in sight unless something lies over it', 'Forward', 'what was used last', 'a web page beside it',
    'a newer press', 'an alert that opens a card', 'a sheet open in the card over it', 'a web page that comes while it asks', 'a link in the web page over it', 'Back to a web page', 'words for a new task', 'a pull request over it that leads on',
    'a page stays ready'].map(name => ({ name })));
}, deadline(90_000));
