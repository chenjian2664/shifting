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

testBrowserScenarios([{
  name: 'adds stored work to a message for a task, in Chromium',
  expected: 4,
  timeout: 40_000,
  fixture: { prefix: 'shifting-work-search-', entry: 'src/agents/fixtures/workSearchBrowser.tsx', global: 'WorkSearchTests', styles: true, timeoutMs: 30_000 },
}]);
