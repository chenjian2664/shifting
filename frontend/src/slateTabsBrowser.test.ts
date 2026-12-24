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
import { runBrowserFixture, type ScenarioResult } from './fixtures/browserFixture';

it('keeps one mark under the chosen tab and lets it slide only after a press', async () => {
  const results = await runBrowserFixture<ScenarioResult[]>({
    prefix: 'shifting-slate-tabs-', entry: 'src/fixtures/slateTabsBrowser.tsx', global: 'SlateTabs', styles: true, width: 900, height: 700,
    preload: "const { contextBridge, ipcRenderer } = require('electron'); contextBridge.exposeInMainWorld('devtools', { send: (command, params) => ipcRenderer.invoke('devtools', command, params) });",
    setup: "window.webContents.debugger.attach('1.3'); ipcMain.handle('devtools', async (_event, command, params) => { await window.webContents.debugger.sendCommand(command, params); });",
  });
  expect(results).toEqual(['a press lets the mark slide', 'turned round half way', 'the pointer leaves while it slides', 'a key takes it along at once', 'a narrower page takes it along', 'scrolled, and with other tabs', 'Reduce Motion',
    'a choice from the keyboard', 'a choice saved slowly, from the keyboard', 'a choice being saved', 'a tab with its own ×'].map(name => ({ name })));
}, 60_000);
