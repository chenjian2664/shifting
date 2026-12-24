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

it('opens a page over another as a card or in its place, as Settings says, and fills the app from anywhere else', async () => {
  const results = await runBrowserFixture<{ name: string }[]>({
    prefix: 'shifting-page-opening-', entry: 'src/fixtures/pageOpeningBrowser.tsx', global: 'PageOpeningTests', styles: true, width: 1460, height: 800,
  });
  expect(results.map(result => result.name)).toEqual(['zoom', 'the Assistant bar', 'full screen']);
}, deadline(30_000));
