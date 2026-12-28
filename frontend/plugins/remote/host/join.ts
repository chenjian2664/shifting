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
import type { HelperClient } from '../../../src/companion/HelperClient';

export type JoinStatus = { state?: string; comparisons?: { name: string; digits: string; confirmed: boolean }[] };

/** 482913 as 482 913, as the owner's device asks for them. */
const spaced = (digits: string): string => `${digits.slice(0, 3)} ${digits.slice(3)}`;

/** The devices, any one of which can let this host in. */
const anyOf = (devices: { name: string }[]): string => devices.map(device => device.name).join(' or ');

/** What joining the server needs next, said once each time it changes. Pairing digits belong only in the private confirmation reply. */
export function joinLine(status: JoinStatus | undefined, server: { host: string }): string {
  if (status?.state === 'connected') return `Connected to ${server.host}.`;
  if (status?.state !== 'waiting') return `Joining ${server.host}: ${status?.state ?? 'not set'}.`;
  const { comparisons = [] } = status;
  if (comparisons.length === 0) return `Asked to join ${server.host}. Open Settings → Remote server on one of your devices.`;
  if (!comparisons.some(one => one.confirmed)) return 'Your device shows six digits. Run docker compose exec host shifting-host confirm and enter them when prompted.';
  return 'Approve this host on your device with the digits from shifting-host confirm.';
}

/** The answer `shifting-host confirm` prints for the digits its owner typed. */
export async function confirmDigits(helper: Pick<HelperClient, 'request'>, typed: unknown): Promise<{ line: string; ok: boolean }> {
  const digits = typeof typed === 'string' ? typed.replace(/\s/g, '') : '';
  if (!/^[0-9]{6}$/.test(digits)) return { line: 'Run shifting-host confirm and enter the six digits your device shows.', ok: false };
  const status = (await helper.request('serverStatus')).server as JoinStatus | undefined;
  if (status?.state !== 'waiting') return { line: 'This host isn’t asking to join now.', ok: false };
  const { comparisons = [] } = status;
  if (comparisons.length === 0) return { line: 'No device is comparing digits with this host yet. Open Settings → Remote server on one of your devices.', ok: false };
  try {
    await helper.request('serverConfirm', { digits });
  }
  catch {
    return { line: `Those aren’t this host’s digits. Check them on ${anyOf(comparisons)} and try again.`, ok: false };
  }
  return { line: `The digits match. Now type ${spaced(digits)} on ${anyOf(comparisons.filter(one => one.digits === digits))}.`, ok: true };
}
