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
import { runBrowserFixture, type ScenarioResult } from './fixtures/browserFixture';

it('leaves softly, waits in its place and says what failed', async () => {
  const results = await runBrowserFixture<ScenarioResult[]>({ prefix: 'shifting-slate-parts-', entry: 'src/fixtures/slatePartsBrowser.tsx', global: 'SlateParts', styles: true, width: 900, height: 700 });
  expect(results).toEqual(['a menu leaves', 'turned round half way', 'a sheet leaves', 'a button waits', 'a failed read', 'opened with a key'].map(name => ({ name })));
}, 60_000);
