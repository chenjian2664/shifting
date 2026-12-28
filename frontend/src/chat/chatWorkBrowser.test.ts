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
import { deadline, runBrowserFixture } from '../fixtures/browserFixture';

it('shows how far someone’s work is, from the start in a chat to the merge, and who sees it', async () => {
  const result = await runBrowserFixture<string[]>({
    prefix: 'shifting-chat-work-', entry: 'src/chat/fixtures/chatWorkBrowser.tsx', global: 'ChatWork', styles: true, width: 1440, height: 900,
    body: `const { writeFileSync } = require('fs');
      const step = name => window.webContents.executeJavaScript('ChatWork.' + name + '()');
      const capture = async name => { if (!process.env.SHIFTING_CHAT_CAPTURE) return; await new Promise(done => setTimeout(done, 300)); writeFileSync(process.env.SHIFTING_CHAT_CAPTURE + name + '.png', (await window.webContents.capturePage()).toPNG()); };
      const results = [];
      for (const [name, picture, width = 1440] of [['start'], ['group', 'group'], ['fix', 'fix'], ['fixed'], ['waits', 'waits'], ['stops'], ['live', 'live'], ['narrow', 'narrow', 620], ['done', 'done'], ['ask', 'ask'], ['asked'], ['resolves', 'resolve-failed'], ['resolvedIt', 'resolved'], ['unresolves'], ['slim', 'resolve-slim', 420], ['reviewed', 'reviewed'], ['cases', 'cases'], ['dark', 'dark'], ['both'], ['last', 'resolve-step'], ['lastDone', 'resolve-next'], ['story', 'story'], ['page', 'page'], ['paged']]) {
        if (window.getSize()[0] !== width) window.setSize(width, 900);
        await step(name).catch(failure => { results.push(name + ': ' + failure.message); });
        if (picture !== undefined) await capture(picture);
      }`,
  });
  expect(result).toEqual([]);
}, deadline(90_000));
