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
import { deadline, runBrowserFixture, type ScenarioResult } from '../fixtures/browserFixture';

it('asks from the bar in front of the reader, and counts the tasks that wait beside it', async () => {
  const results = await runBrowserFixture<ScenarioResult[]>({ prefix: 'shifting-ask-dock-', entry: 'src/assistant/fixtures/askDockBrowser.tsx', global: 'AskDock',
    styles: true, width: 1100, height: 640,
    // A hidden window has no focus, and its page would not hear where the keyboard goes.
    body: `
      window.webContents.debugger.attach('1.3');
      await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      const results = await window.webContents.executeJavaScript('AskDock.run()');
    ` });
  expect(results.filter(result => result.error !== undefined)).toEqual([]);
  expect(results).toHaveLength(20);
}, deadline(40_000));
