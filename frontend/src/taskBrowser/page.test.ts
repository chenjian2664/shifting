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
import { allowedRequest } from './page';

it('admits only requests for the approved local page and its development socket', () => {
  const origin = 'http://localhost:3000';
  expect(allowedRequest(origin, origin + '/app?q=something')).toBe(true);
  expect(allowedRequest(origin, 'ws://localhost:3000/hmr', true)).toBe(true);
  expect(allowedRequest(origin, 'ws://localhost:3000/hmr')).toBe(false);
  expect(allowedRequest(origin, 'ws://localhost:3001/hmr', true)).toBe(false);
  for (const address of ['https://localhost:3000', 'http://localhost:3001', 'http://localhost.example.org:3000',
    'http://127.0.0.1:3000', 'http://localhost:3000@example.org', 'http://u:p@localhost:3000/', 'blob:' + origin + '/data',
    'file:///tmp/example', 'data:text/html,Hello', 'javascript:void(0)', 'about:blank', 'malformed']) {
    expect(allowedRequest(origin, address)).toBe(false);
  }
});
