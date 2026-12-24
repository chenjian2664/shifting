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
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { expect, it } from 'vitest';
import { runBrowserFixture, deadline } from '../fixtures/browserFixture';

it('renders Mermaid in collapsed Markdown, follows the theme, recovers from invalid source, is held up and tracked by no diagram, and reuses unchanged parses in Chromium', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shifting-diagrams-'));
  try {
    const bundle = { bundle: true, target: 'esnext', logLevel: 'silent' } as const;
    await Promise.all([
      build({ ...bundle, entryPoints: [resolve('src/diagrams.ts')], outfile: join(directory, 'diagrams.cjs'), platform: 'node', format: 'cjs', external: ['electron'] }),
      build({ ...bundle, entryPoints: [resolve('src/diagramPage.ts')], outfile: join(directory, 'page.js'), format: 'iife' }),
      writeFile(join(directory, 'diagram.html'), '<!doctype html><meta charset="UTF-8"><body><script src="page.js"></script>'),
    ]);
    const result = await runBrowserFixture<{ passed: boolean; asked: string[] }>({
      prefix: 'shifting-mermaid-', entry: 'src/pulls/fixtures/mermaidBrowser.tsx', global: 'MermaidTests',
      styles: true, charset: true, width: 1440, height: 1000, timeoutMs: 40_000,
      preload: `const { contextBridge, ipcRenderer } = require('electron');
        contextBridge.exposeInMainWorld('bridge', { drawDiagram: (source, dark) => ipcRenderer.invoke('diagrams:draw', source, dark) });`,
      setup: `const { Diagrams } = require(${JSON.stringify(join(directory, 'diagrams.cjs'))});
        const asked = [];
        // Whatever reaches a session's own checks was asked for; a sealed page's are its own files.
        const watch = session => {
          const onBeforeRequest = session.webRequest.onBeforeRequest.bind(session.webRequest);
          const heard = listener => (details, callback) => listener(details, answer => { if (!answer.cancel && /^https?:/.test(details.url)) asked.push(details.url); callback(answer); });
          session.webRequest.onBeforeRequest = (...args) => onBeforeRequest(...args.slice(0, -1), heard(args.at(-1)));
          onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, ({ url }, callback) => { asked.push(url); callback({ cancel: true }); });
        };
        watch(window.webContents.session);
        watch(require('electron').session.fromPartition('shifting-diagrams'));
        new Diagrams(() => ${JSON.stringify(pathToFileURL(join(directory, 'diagram.html')).href)}, 3000).register();`,
      body: `const results = { ...await window.webContents.executeJavaScript('MermaidTests.run()'), asked };
        if (process.env.SHIFTING_MERMAID_CAPTURE) require('fs').writeFileSync(process.env.SHIFTING_MERMAID_CAPTURE, (await window.webContents.capturePage()).toPNG());`,
    });
    expect(result).toEqual({ passed: true, asked: [] });
  }
  finally { await rm(directory, { recursive: true, force: true }); }
}, deadline(60_000));
