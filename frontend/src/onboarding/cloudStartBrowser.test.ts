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
import { runBrowserFixture, deadline } from '../fixtures/browserFixture';

it('asks on a first start whether to turn the service on, and leads whoever does to their chat, and from there to the rest of Shifting', async () => {
  const result = await runBrowserFixture<{ passed: boolean }>({
    prefix: 'shifting-cloud-start-', entry: 'src/onboarding/fixtures/cloudStartBrowser.tsx', global: 'CloudStart', styles: true, width: 1200, height: 760,
    body: `const step = (name, value) => window.webContents.executeJavaScript('CloudStart.' + name + '(' + (value ?? '') + ')');
      const capture = async name => { if (!process.env.SHIFTING_CHAT_CAPTURE) return; await new Promise(shown => setTimeout(shown, 300)); require('fs').writeFileSync(process.env.SHIFTING_CHAT_CAPTURE + name + '.png', (await window.webContents.capturePage()).toPNG()); };
      const results = await step('run');
      await capture('asks');
      for (const name of ['stranger', 'browsing', 'back', 'through', 'stopped', 'again', 'without', 'google', 'later', 'unread', 'chats', 'rest', 'returns', 'step']) {
        await step(name);
        await capture(name);
        if (process.env.SHIFTING_CHAT_CAPTURE && (name === 'browsing' || name === 'chats')) { await step('dark', true); await capture(name + '-dark'); await step('dark', false); }
      }`,
  });
  expect(result).toEqual({ passed: true });
}, deadline(60_000));
