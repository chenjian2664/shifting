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

it('says how a wait and a refresh are going', async () => {
  const results = await runBrowserFixture<ScenarioResult[]>({ prefix: 'shifting-slate-marks-', entry: 'src/fixtures/slateMarksBrowser.tsx', global: 'SlateMarks', styles: true, width: 900, height: 700,
    body: `
      const marks = await window.webContents.executeJavaScript('SlateMarks.run()');
      window.webContents.debugger.attach('1.3');
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const results = [...marks, ...await window.webContents.executeJavaScript('SlateMarks.runReduced()')];
    ` });
  expect(results).toEqual(['a wait and what became of it', 'the seconds left', 'a refresh button', 'a mark in place of another icon', 'a first read', 'with Reduce Motion'].map(name => ({ name })));
}, deadline(60_000));
