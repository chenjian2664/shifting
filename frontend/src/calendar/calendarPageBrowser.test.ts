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

testBrowserScenarios([
  {
    name: 'opens Calendar on today, works on its picks, summarizes spans, asks the Assistant, tells its days as a timeline, and writes reminders',
    expected: 5, timeout: 30_000,
    fixture: { prefix: 'shifting-calendar-page-', entry: 'src/calendar/fixtures/calendarPageBrowser.tsx', global: 'CalendarPageTests', styles: true, width: 1280, height: 820 },
  },
  {
    name: 'keeps the days it has read and the hour looked at, and reads again without a word in Chromium',
    expected: 6, timeout: 30_000,
    fixture: { prefix: 'shifting-calendar-reads-', entry: 'src/calendar/fixtures/calendarReadsBrowser.tsx', global: 'CalendarReadsTests', styles: true, width: 1280, height: 820 },
  },
  {
    name: 'opens and closes its cards and forms under the user’s own hands in Chromium',
    expected: 11, timeout: 45_000,
    fixture: {
      prefix: 'shifting-calendar-cards-', entry: 'src/calendar/fixtures/calendarCardsBrowser.tsx', global: 'CalendarCardsTests', styles: true, width: 1280, height: 820,
      preload: `const { contextBridge, ipcRenderer } = require('electron');
        contextBridge.exposeInMainWorld('hands', { key: (...key) => ipcRenderer.invoke('test:key', ...key), press: (...at) => ipcRenderer.invoke('test:press', ...at) });`,
      setup: `ipcMain.handle('test:key', (event, keyCode, shift) => {
          const key = { keyCode, modifiers: shift ? ['shift'] : [] };
          event.sender.sendInputEvent({ type: 'keyDown', ...key });
          if (keyCode === 'Enter') event.sender.sendInputEvent({ type: 'char', keyCode: '\\r' });
          event.sender.sendInputEvent({ type: 'keyUp', ...key });
        });
        ipcMain.handle('test:press', (event, x, y, times = 1) => {
          for (let clickCount = 1; clickCount <= times; clickCount++) {
            const at = { x: Math.round(x), y: Math.round(y), button: 'left', clickCount };
            event.sender.sendInputEvent({ type: 'mouseDown', ...at });
            event.sender.sendInputEvent({ type: 'mouseUp', ...at });
          }
        });`,
      body: `window.webContents.debugger.attach('1.3');
        await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
        const results = await window.webContents.executeJavaScript('CalendarCardsTests.run()');`,
    },
  },
]);
