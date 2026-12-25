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
import { testBrowserScenarios } from '../fixtures/browserScenarios';

const frame = (name: string, scenarios: string, expected: number) => ({ name, expected, timeout: 60_000, fixture: { prefix: 'shifting-pull-frame-', entry: 'src/pulls/fixtures/pullFrameBrowser.tsx', global: 'PullFrameTests', styles: true,
  width: 1300, height: 760, timeoutMs: 40_000, body: `
    window.webContents.debugger.attach('1.3');
    await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    const results = await window.webContents.executeJavaScript('PullFrameTests.${scenarios}()');
  ` } });

testBrowserScenarios([
  frame('opens a pull request without moving what the list knew of it, in Chromium', 'opening', 11),
  frame('says how a refresh went without moving the page, in Chromium', 'refreshing', 5),
  frame('merges a pull request from the click to its end, in Chromium', 'merging', 10),
  frame('holds the list still under a hand, in Chromium', 'listing', 7),
  frame('keeps what is read beside a pull request in its place, in Chromium', 'details', 6),
]);
