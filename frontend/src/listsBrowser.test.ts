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

it('holds the rows of a list still under a hand and slides them to new places', async () => {
  const results = await runBrowserFixture<ScenarioResult[]>({ prefix: 'shifting-lists-', entry: 'src/fixtures/listsBrowser.tsx', global: 'Lists', styles: true, width: 900, height: 700,
    body: `
      const lists = await window.webContents.executeJavaScript('Lists.run()');
      window.webContents.debugger.attach('1.3');
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const results = [...lists, ...await window.webContents.executeJavaScript('Lists.runReduced()')];
    ` });
  expect(results).toEqual(['rows slide to their places', 'one comes and one goes', 'turned round half way', 'in groups', 'another view', 'the box around closes up', 'drawn again with the same rows', 'a scrolled list',
    'rows hold still under the pointer', 'with the keyboard, and what the user changes', 'a list that comes back', 'with Reduce Motion'].map(name => ({ name })));
}, deadline(60_000));
