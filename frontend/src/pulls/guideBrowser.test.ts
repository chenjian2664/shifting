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
  name: 'reads the Summary guide as an interactive lesson, asks about a figure or source and recalls a frame in Chromium',
  expected: 33, timeout: 45_000,
  fixture: {
    prefix: 'shifting-guide-', entry: 'src/pulls/fixtures/guideBrowser.tsx', global: 'GuideTests',
    styles: true, blockNetwork: true, width: 1100, height: 740, timeoutMs: 40_000,
  },
}]);
