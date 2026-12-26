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
import { deadline, runBrowserFixture } from './fixtures/browserFixture';

it('leads to a task from each place the website shows, with what stands there', async () => {
  // With a folder, the dark 2x picture of each place is written there under its name.
  const pictures = process.env.SHIFTING_START_PLACES_PICTURES;
  const results = await runBrowserFixture<string[]>({
    prefix: 'shifting-start-places-',
    entry: 'src/fixtures/startPlacesBrowser.tsx',
    global: 'StartPlaces',
    styles: true,
    beforeReady: pictures === undefined ? undefined : "nativeTheme.themeSource = 'dark'; app.commandLine.appendSwitch('force-device-scale-factor', '2');",
    timeoutMs: 60_000,
    body: `
      const pictures = ${JSON.stringify(pictures ?? null)};
      const { mkdirSync, writeFileSync } = require('node:fs');
      const { join } = require('node:path');
      window.setContentSize(1040, 680);
      await untilWidth(1040);
      if (pictures) mkdirSync(pictures, { recursive: true });
      const results = [];
      for (;;) {
        const name = await window.webContents.executeJavaScript('StartPlaces.next()');
        if (name === null) break;
        if (pictures) {
          // Let what just opened finish its transitions.
          await new Promise(resolve => setTimeout(resolve, 500));
          writeFileSync(join(pictures, name + '.png'), (await window.webContents.capturePage()).toPNG());
        }
        results.push(name);
      }
    `,
  });
  expect(results).toEqual(['slack', 'ticket', 'issue', 'email', 'page', 'pull', 'words', 'task', 'result']);
}, deadline(80_000));
