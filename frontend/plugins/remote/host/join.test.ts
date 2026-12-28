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
import { expect, it, vi } from 'vitest';
import { confirmDigits, joinLine } from './join';

it('shows the digits in the private confirmation reply only, never in the host log', async () => {
  const server = { host: 'chat.example.com', email: 'jane@example.com' };
  const comparison = { name: 'Studio Mac', digits: '725183', confirmed: false };
  const status = { state: 'waiting', comparisons: [comparison] };
  const request = vi.fn(async () => ({ id: 'reply', status: 'ok' as const, server: status }));
  expect(joinLine({ state: 'waiting' }, server)).not.toContain(server.email);
  expect(joinLine(status, server)).toBe('Your device shows six digits. Run docker compose exec host shifting-host confirm and enter them when prompted.');
  const result = await confirmDigits({ request }, '725 183');
  expect(request).toHaveBeenLastCalledWith('serverConfirm', { digits: comparison.digits });
  expect(result).toEqual({ ok: true, line: 'The digits match. Now type 725 183 on Studio Mac.' });
  comparison.confirmed = true;
  expect(joinLine(status, server)).toBe('Approve this host on your device with the digits from shifting-host confirm.');
});
