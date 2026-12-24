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
  contextBridge.exposeInMainWorld('pressKey', (...key) => ipcRenderer.invoke('test:key', ...key));
  contextBridge.exposeInMainWorld('reduceMotion', on => ipcRenderer.invoke('test:motion', on));
`;
const SETUP = `
  window.webContents.debugger.attach();
  ipcMain.handle('test:motion', (_event, on) => window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] }));
  ipcMain.handle('test:key', async (event, keyCode, modifiers = []) => {
    event.sender.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    if (keyCode === 'Enter' && modifiers.length === 0) event.sender.sendInputEvent({ type: 'char', keyCode: '\\r' });
    event.sender.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await event.sender.executeJavaScript('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))');
  });
`;

testBrowserScenarios([{
  name: 'opens, waits and leaves the same way in every dialog',
  expected: 12,
  timeout: 90_000,
  fixture: { prefix: 'shifting-dialogs-', entry: 'src/fixtures/dialogsBrowser.tsx', global: 'Dialogs', styles: true, width: 900, height: 700, preload: PRELOAD, setup: SETUP, timeoutMs: 60_000 },
}]);
