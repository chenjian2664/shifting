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

it('keeps notes, pictures and files for one person, takes what’s dropped on it, and looks through it without the server', async () => {
  const result = await runBrowserFixture<{ passed: boolean }>({
    prefix: 'shifting-chat-memo-', entry: 'src/chat/fixtures/chatMemoBrowser.tsx', global: 'ChatMemo', styles: true, width: 1440, height: 900,
    setup: `window.webContents.session.protocol.handle('shifting-chat', request => new Response('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 50" preserveAspectRatio="none" width="800" height="500"><rect width="80" height="50" fill="hsl('
      + Number(request.url.slice(-3)) * 47 % 360 + ' 40% 72%)"/></svg>', { headers: { 'content-type': 'image/svg+xml' } }));`,
    body: `const step = name => window.webContents.executeJavaScript('ChatMemo.' + name + '()');
      const capture = async name => { if (!process.env.SHIFTING_CHAT_CAPTURE) return; await new Promise(shown => setTimeout(shown, 300)); require('fs').writeFileSync(process.env.SHIFTING_CHAT_CAPTURE + name + '.png', (await window.webContents.capturePage()).toPNG()); };
      const results = await step('run');
      await step('point');
      await capture('memo');
      await step('rest');
      await step('lock');
      await capture('memo-lock');
      await step('write');
      await step('find');
      await capture('memo-find');
      await step('kept');
      await step('named');
      await step('over');
      await capture('memo-drop');
      await step('drop');
      await step('first');
      await capture('memo-first');
      await step('locked');
      await capture('memo-wait');
      await step('back');`,
  });
  expect(result).toEqual({ passed: true });
}, deadline(60_000));
