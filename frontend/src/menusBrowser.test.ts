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

it('gives every menu the same keys, one lit row and an Escape of its own', async () => {
  const results = await runBrowserFixture<ScenarioResult[]>({
    prefix: 'shifting-menus-', entry: 'src/fixtures/menusBrowser.tsx', global: 'Menus', styles: true, width: 900, height: 700, timeoutMs: 40_000,
    preload: `const { contextBridge, ipcRenderer } = require('electron');
      contextBridge.exposeInMainWorld('input', event => ipcRenderer.invoke('test:input', event));
      contextBridge.exposeInMainWorld('compose', text => ipcRenderer.invoke('test:compose', text));`,
    setup: `ipcMain.handle('test:input', (_event, input) => window.webContents.sendInputEvent(input));
      ipcMain.handle('test:compose', (_event, text) => window.webContents.debugger.sendCommand('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }));`,
    // A hidden window has no focus of its own, which :focus-visible and the browser's Tab go by.
    body: `window.webContents.debugger.attach('1.3');
      await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      const results = await window.webContents.executeJavaScript('Menus.run()');`,
  });
  expect(results.filter(result => result.error !== undefined)).toEqual([]);
  expect(results).toHaveLength(28);
}, deadline(60_000));
