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
import { afterEach, expect, it, vi } from 'vitest';

const input = vi.hoisted(() => vi.fn<(file: number) => string>());
vi.mock('node:fs', () => ({ readFileSync: input }));

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); input.mockReset(); });
const session = async () => (await import('./backendSession')).sessionToken();

it('takes the session of the app that started it from its input, and from there alone', async () => {
  vi.stubEnv('SHIFTING_SESSION_FROM_INPUT', '1');
  vi.stubEnv('SHIFTING_DESKTOP_SESSION_TOKEN', 'somebody-else');
  input.mockReturnValue('from-the-app\n');
  expect(await session()).toBe('from-the-app');
  expect(input.mock.calls[0][0]).toBe(0);
  // What it starts itself is told of neither.
  expect([process.env.SHIFTING_SESSION_FROM_INPUT, process.env.SHIFTING_DESKTOP_SESSION_TOKEN]).toEqual([undefined, undefined]);
});

it('reads no input unless it was started that way, and makes a session of its own', async () => {
  expect(await session()).toMatch(/^[0-9a-f]{64}$/);
  expect(input).not.toHaveBeenCalled();
});
