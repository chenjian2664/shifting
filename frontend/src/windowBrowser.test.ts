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
import { testBrowserScenarios } from './fixtures/browserScenarios';

const PRELOAD = `
  const { contextBridge, ipcRenderer } = require('electron');
  contextBridge.exposeInMainWorld('reduceMotion', on => ipcRenderer.invoke('test:motion', on));
  contextBridge.exposeInMainWorld('movePointer', (x, y) => ipcRenderer.invoke('test:pointer', x, y));
  contextBridge.exposeInMainWorld('pressPointer', () => ipcRenderer.invoke('test:press'));
`;
const SETUP = `
  window.webContents.debugger.attach();
  // A hidden window has no focus of its own, and its page hears of none.
  window.webContents.once('dom-ready', () => window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }));
  ipcMain.handle('test:motion', (_event, on) => window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] }));
  const drawn = () => window.webContents.executeJavaScript('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))');
  let at = { x: 0, y: 0 };
  ipcMain.handle('test:pointer', async (event, x, y) => { at = { x: Math.round(x), y: Math.round(y) }; event.sender.sendInputEvent({ type: 'mouseMove', ...at }); await drawn(); });
  ipcMain.handle('test:press', async event => { for (const type of ['mouseDown', 'mouseUp']) event.sender.sendInputEvent({ type, ...at, button: 'left', clickCount: 1 }); await drawn(); });
`;

testBrowserScenarios([{
  name: 'slides the work list away and brings it back as it was',
  expected: 7,
  timeout: 90_000,
  fixture: { prefix: 'shifting-work-list-', entry: 'src/fixtures/workListSlideBrowser.tsx', global: 'WorkListSlide', styles: true, width: 1460, height: 800, preload: PRELOAD, setup: SETUP, timeoutMs: 60_000 },
}, {
  name: 'holds the work list still under a hand',
  expected: 3,
  timeout: 60_000,
  fixture: { prefix: 'shifting-work-rows-', entry: 'src/fixtures/workRowsBrowser.tsx', global: 'WorkRows', styles: true, width: 1460, height: 900, timeoutMs: 40_000 },
}, {
  name: 'brings cards over the page, on each other and back',
  expected: 7,
  timeout: 90_000,
  fixture: { prefix: 'shifting-cards-', entry: 'src/fixtures/cardsBrowser.tsx', global: 'Cards', styles: true, width: 1460, height: 900, preload: PRELOAD, setup: SETUP, timeoutMs: 60_000 },
}, {
  name: 'keeps Find in page and what it hangs over in reach',
  expected: 3,
  timeout: 60_000,
  fixture: { prefix: 'shifting-find-bar-', entry: 'src/fixtures/findBarBrowser.tsx', global: 'FindBarTests', styles: true, width: 1460, height: 900, setup: SETUP, timeoutMs: 40_000 },
}, {
  name: 'goes to the page’s main composer with one key',
  expected: 3,
  timeout: 60_000,
  fixture: { prefix: 'shifting-main-composer-', entry: 'src/fixtures/mainComposerBrowser.tsx', global: 'MainComposer', styles: true, width: 1460, height: 900, setup: SETUP, timeoutMs: 40_000 },
}, {
  name: 'shows one hover card at a time and closes it with a press elsewhere',
  expected: 7,
  timeout: 60_000,
  fixture: { prefix: 'shifting-hover-cards-', entry: 'src/fixtures/hoverCardsBrowser.tsx', global: 'HoverCards', styles: true, width: 1000, height: 900, preload: PRELOAD, setup: SETUP, timeoutMs: 40_000 },
}, {
  name: 'opens a workspace and a ticket with one change of the page',
  expected: 8,
  timeout: 60_000,
  fixture: { prefix: 'shifting-workspace-opening-', entry: 'src/fixtures/workspaceOpeningBrowser.tsx', global: 'WorkspaceOpening', styles: true, width: 1460, height: 900, timeoutMs: 40_000 },
}]);
