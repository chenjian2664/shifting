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
import { runBrowserFixture, deadline } from './fixtures/browserFixture';

it('draws every bot with its own face wherever one is named', async () => {
  const result = await runBrowserFixture<{ passed: boolean }>({
    prefix: 'shifting-bot-faces-', entry: 'src/fixtures/botFacesBrowser.tsx', global: 'BotFaces', styles: true, width: 1440, height: 900,
    body: `const results = await window.webContents.executeJavaScript('BotFaces.run()');
      const capture = async name => require('fs').writeFileSync(process.env.SHIFTING_THEME_CAPTURE + name + '.png', (await window.webContents.capturePage()).toPNG());
      if (process.env.SHIFTING_THEME_CAPTURE) {
        await capture('faces');
        nativeTheme.themeSource = 'dark';
        await new Promise(shown => setTimeout(shown, 300));
        await capture('faces-dark');
      }`,
  });
  expect(result).toEqual({ passed: true });
}, deadline(60_000));
