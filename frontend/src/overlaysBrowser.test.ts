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
  contextBridge.exposeInMainWorld('movePointer', (x, y) => ipcRenderer.invoke('test:pointer', x, y));
  contextBridge.exposeInMainWorld('pressPointer', () => ipcRenderer.invoke('test:press', 1));
  contextBridge.exposeInMainWorld('pressTwice', () => ipcRenderer.invoke('test:press', 2));
  contextBridge.exposeInMainWorld('resizePage', width => ipcRenderer.invoke('test:size', width));
`;
const SETUP = `
  const drawn = () => window.webContents.executeJavaScript('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))');
  window.webContents.debugger.attach();
  // A hidden window has no focus of its own, and its page hears of none.
  window.webContents.once('dom-ready', () => window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }));
  let at = { x: 0, y: 0 };
  ipcMain.handle('test:pointer', async (event, x, y) => { at = { x: Math.round(x), y: Math.round(y) }; event.sender.sendInputEvent({ type: 'mouseMove', ...at }); await drawn(); });
  ipcMain.handle('test:press', async (event, presses) => {
    for (let clickCount = 1; clickCount <= presses; clickCount++) for (const type of ['mouseDown', 'mouseUp']) event.sender.sendInputEvent({ type, ...at, button: 'left', clickCount });
    await drawn();
  });
  ipcMain.handle('test:size', async (_event, width) => { window.setContentSize(width, 700); await untilWidth(width); });
  ipcMain.handle('test:motion', (_event, on) => window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] }));
  ipcMain.handle('test:key', async (event, keyCode, modifiers = []) => {
    event.sender.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    const char = { Enter: '\\r', Space: ' ' }[keyCode];
    if (char !== undefined && !modifiers.includes('meta')) event.sender.sendInputEvent({ type: 'char', keyCode: char, modifiers });
    event.sender.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await drawn();
  });
`;

testBrowserScenarios([{
  name: 'opens, waits and leaves the same way in every dialog',
  expected: 16,
  timeout: 90_000,
  fixture: { prefix: 'shifting-dialogs-', entry: 'src/fixtures/dialogsBrowser.tsx', global: 'Dialogs', styles: true, width: 900, height: 700, preload: PRELOAD, setup: SETUP, timeoutMs: 60_000 },
}, {
  name: 'stacks the toasts, holds them under the hand and keeps them in sight',
  expected: 9,
  timeout: 90_000,
  fixture: { prefix: 'shifting-toasts-', entry: 'src/fixtures/toastsBrowser.tsx', global: 'Toasts', styles: true, width: 1000, height: 700, preload: PRELOAD, setup: SETUP, timeoutMs: 60_000 },
}, {
  name: 'names what the pointer or the keyboard is on and leaves its title as it was',
  expected: 9,
  timeout: 90_000,
  fixture: { prefix: 'shifting-tips-', entry: 'src/fixtures/tipsBrowser.tsx', global: 'Tips', styles: true, width: 900, height: 700, preload: PRELOAD, setup: SETUP, timeoutMs: 60_000 },
}]);
