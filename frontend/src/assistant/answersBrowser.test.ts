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
    name: 'answers to reviewers wait on this Mac until the user sends them, on their card and on the pull request’s page in Chromium',
    expected: 10, timeout: 30_000,
    fixture: { prefix: 'shifting-answers-', entry: 'src/assistant/fixtures/answersBrowser.tsx', global: 'AnswersTests', styles: true, width: 860, height: 760,
      body: "const results = await window.webContents.executeJavaScript('AnswersTests.run()');" },
  },
]);
