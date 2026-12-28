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

testBrowserScenarios([{ name: 'says after an approval how far CI is, merges once it passes, says what stops it, resolves the last comment, and says what was pushed since', expected: 12, timeout: 60_000,
  fixture: { prefix: 'shifting-chat-merge-', entry: 'src/chat/fixtures/chatMergeBrowser.tsx', global: 'ChatMerge', styles: true, width: 900, height: 700 } }]);
