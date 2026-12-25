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

it('shows what a task got and what a pull request came from, each in one line that opens in place', async () => {
  const results = await runBrowserFixture<ScenarioResult[]>({
    prefix: 'shifting-lineage-row-', entry: 'src/fixtures/lineageRowBrowser.tsx', global: 'LineageRows', styles: true, width: 960, height: 960, timeoutMs: 60_000,
    preload: `const { contextBridge, ipcRenderer } = require('electron');
      contextBridge.exposeInMainWorld('pressKey', (key, shift) => ipcRenderer.invoke('press-key', key, shift));`,
    setup: `ipcMain.handle('press-key', async (_event, keyCode, shift) => {
        const modifiers = shift ? ['shift'] : [];
        window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
        window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
        await new Promise(resolve => setTimeout(resolve, 30));
      });`,
    body: `window.webContents.debugger.attach('1.3');
      await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      const results = await window.webContents.executeJavaScript('LineageRows.run()');
      if (process.env.SHIFTING_THEME_CAPTURE) {
        for (const theme of ['dark', 'light']) for (const which of ['task', 'long', 'pull', 'steps']) for (const width of [396, 552, 848]) for (const how of ['closed', 'open', 'preview']) {
          nativeTheme.themeSource = theme;
          await window.webContents.executeJavaScript('LineageRows.draw("' + which + '", ' + width + ', "' + how + '")');
          await new Promise(shown => setTimeout(shown, 200));
          require('fs').writeFileSync(process.env.SHIFTING_THEME_CAPTURE + [which, width, how, theme].join('-') + '.png', (await window.webContents.capturePage()).toPNG());
        }
      }`,
  });
  expect(results.filter(result => result.error !== undefined)).toEqual([]);
  expect(results).toHaveLength(12);
}, deadline(90_000));
