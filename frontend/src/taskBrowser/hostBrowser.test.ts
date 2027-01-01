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
import { build } from 'esbuild';
import { expect, it } from 'vitest';
import { deadline, runBrowserFixture } from '../fixtures/browserFixture';

it('opens a manual task tab through IPC without an agent and follows its live navigation history', async () => {
  const bundle = await build({ entryPoints: ['src/taskBrowser/host.ts'], platform: 'node', format: 'iife', globalName: 'Task',
    bundle: true, write: false, external: ['electron'] });
  const results = await runBrowserFixture({
    prefix: 'shifting-task-nav-', entry: 'src/fixtures/harness.ts', global: 'Harness',
    preload: `
      const { contextBridge, ipcRenderer } = require('electron');
      contextBridge.exposeInMainWorld('browser', {
        open: url => ipcRenderer.invoke('task-browser:open', 'task', url),
        list: () => ipcRenderer.invoke('task-browser:list'),
        place: id => ipcRenderer.invoke('task-browser:place', 'task', null, { x: 0, y: 40, width: 480, height: 350 }, id),
        control: (action, id) => ipcRenderer.invoke('task-browser:control', 'task', action, id),
      });
    `,
    body: `
      ${bundle.outputFiles[0].text}
      const assert = require('node:assert/strict');
      const server = require('node:http').createServer((request, response) => {
        response.setHeader('Content-Type', 'text/html');
        if (request.url === '/first') response.write('<title>Notes</title>');
        response.end('<a href="/next">Next</a><script>sessionStorage.loads=Number(sessionStorage.loads || 0)+1;</script>');
      });
      await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
      const origin = 'http://127.0.0.1:' + server.address().port;
      const host = new Task.TaskBrowserHost({ window: () => window, backendPort: () => '', raiseNotices: () => {} });
      host.register();
      window.setOpacity(0); window.setIgnoreMouseEvents(true); window.showInactive();
      const call = (method, ...args) => window.webContents.executeJavaScript('browser.' + method + '(...' + JSON.stringify(args) + ')');
      const { id, mode } = await call('open', origin + '/first');
      assert.equal(mode, 'manual');
      await call('place', id);
      const page = window.contentView.children[0].webContents;
      const at = async (path, title) => {
        for (let i = 0; i < 160; i++) {
          const [state] = await call('list');
          if (!state.loading && state.url === origin + path && state.title === title) return state;
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        throw new Error('Page did not reach ' + path + ': ' + JSON.stringify(await call('list')));
      };
      await at('/first', 'Notes');
      await page.executeJavaScript("document.title='Editing'");
      await at('/first', 'Editing');
      await page.executeJavaScript("history.replaceState(null, '', '#draft')");
      await at('/first#draft', 'Editing');
      await page.executeJavaScript("document.title=''");
      await at('/first#draft');
      await page.executeJavaScript("history.replaceState(null, '', '/first'); document.title='Notes'");
      await at('/first', 'Notes');
      await page.executeJavaScript("document.querySelector('a').click()", true);
      assert.equal((await at('/next')).canGoBack, true);
      await call('control', 'back', id);
      assert.equal((await at('/first', 'Notes')).canGoForward, true);
      await call('control', 'forward', id);
      await at('/next');
      const before = await page.executeJavaScript('Number(sessionStorage.loads)');
      const finished = new Promise(resolve => page.once('did-finish-load', resolve));
      await call('control', 'reload', id);
      await finished;
      assert.equal(await page.executeJavaScript('Number(sessionStorage.loads)'), before + 1);
      await call('control', 'close', id);
      assert.equal(window.contentView.children.length, 0);
      host.dispose();
      server.close();
      const results = await call('list');
    `,
  });
  expect(results).toEqual([]);
}, deadline(30_000));
