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

it('shows pictures and files in a chat, adds and sends them, covers a stranger’s, and says what takes your room', async () => {
  const result = await runBrowserFixture<{ passed: boolean }>({
    prefix: 'shifting-chat-files-', entry: 'src/chat/fixtures/chatFilesBrowser.tsx', global: 'ChatFiles', styles: true, width: 1440, height: 1290,
    // Main answers for the pictures in the app; here each is a color of its own, and one claims to be gigantic.
    setup: `window.webContents.session.protocol.handle('shifting-chat', request => new Response('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 50" preserveAspectRatio="none" width="' + (request.url.endsWith('999') ? 30000 : 800) + '" height="500"><rect width="80" height="50" fill="hsl('
      + Number(request.url.slice(-3)) * 47 % 360 + ' 40% 72%)"/><rect x="10" y="10" width="40" height="6" fill="#fff"/></svg>', { headers: { 'content-type': 'image/svg+xml' } }));`,
    body: `const step = name => window.webContents.executeJavaScript('ChatFiles.' + name + '()');
      const capture = async name => { if (!process.env.SHIFTING_CHAT_CAPTURE) return; await new Promise(shown => setTimeout(shown, 300)); require('fs').writeFileSync(process.env.SHIFTING_CHAT_CAPTURE + name + '.png', (await window.webContents.capturePage()).toPNG()); };
      const results = await step('run');
      await capture('files');
      await step('lines');
      await step('save');
      window.setSize(1440, 900);
      await step('view');
      await capture('files-viewer');
      await step('around');
      await step('huge');
      await step('removedReply');
      await step('add');
      await capture('files-add');
      await step('send');
      await capture('files-sending');
      await step('stop');
      await step('restore');
      await step('refuse');
      await capture('files-refused');
      await step('full');
      await step('drag');
      await capture('files-drop');
      await step('drop');
      await step('hiddenFiles');
      await step('others');
      await capture('files-covered');
      await step('uncover');
      await capture('files-shown');
      await step('reports');
      await capture('files-report');
      await step('space');
      await capture('files-space');
      await step('free');
      await step('first');`,
  });
  expect(result).toEqual({ passed: true });
}, deadline(60_000));
