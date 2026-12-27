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
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { CompanionView } from '../companion/contracts';
import type { LidClosedStatus } from './lidClosedModel';
import { RemoteAccessContents } from './RemoteAccessPage';

const base: CompanionView = { enabled: false, availability: 'disabled', macName: null, invitation: null, pendingPhone: null,
  phones: [], localNetworkDenied: false, lastSyncedAt: null, contentBytes: null, message: null };
function render(value: Partial<CompanionView>, now = 100, lidClosed: LidClosedStatus | null = null, busy = false) {
  const done = async () => {};
  return renderToStaticMarkup(<RemoteAccessContents value={{ ...base, ...value }} busy={busy} name="Office Mac" now={now}
    allow={done} rename={done} renamePhone={done} check={done} invite={done} approve={done} revoke={done} openLocalNetwork={done} lidClosed={lidClosed} />);
}

it('points to the lid setting only while it keeps phones from reaching a closed Mac', () => {
  const lid: LidClosedStatus = { mode: 'SLEEP', permitted: false, holding: false, stoppedBy: 'NONE', batteryPercent: null, runningTasks: 0 };
  const row = 'This Mac sleeps when you close the lid, so iPhones can’t reach it then.';
  expect(render({ enabled: true }, 100, lid)).toContain(row);
  expect(render({ enabled: true }, 100, lid)).toContain('Change…');
  expect(render({ enabled: true }, 100, { ...lid, mode: 'STAY_AWAKE', permitted: true })).not.toContain(row);
  expect(render({ enabled: false }, 100, lid)).not.toContain(row);
  expect(render({ enabled: true })).not.toContain(row);
});

it('keeps the Mac name editable with access on and off', () => {
  const field = (html: string) => /<input aria-label="Mac name"[^>]*>/.exec(html)?.[0] ?? '';
  for (const enabled of [true, false]) {
    const input = field(render({ enabled, macName: 'Office Mac' }));
    expect(input).toContain('value="Office Mac"');
    expect(input).not.toContain('disabled');
  }
});

it('keeps unavailable and unpaired builds honest', () => {
  const html = render({ availability: 'unavailable' });
  expect(html).toContain('This build cannot connect to iCloud');
  // Off and without a phone there is nothing to list yet.
  expect(html).not.toContain('>iPhones<');
  expect(html).not.toContain('Create code');
  expect(html).not.toContain('Approve');
});

it('requires separate explicit approval and hides expired invitations and claims', () => {
  const value: Partial<CompanionView> = { enabled: true, invitation: { invitationID: 'invite', issuedAt: 1, expiresAt: 101, code: '123456' },
    pendingPhone: { invitationID: 'invite', claimID: 'claim', name: 'My iPhone', fingerprint: '1234 abcd', expiresAt: 101 } };
  expect(render(value)).toContain('My iPhone wants to pair');
  // The phone that waits comes before the ones that are paired and the code.
  expect(render(value).indexOf('>Approve<')).toBeLessThan(render(value).indexOf('Enter this code in the iPhone app'));
  expect(render(value)).toContain('<details><summary>Connection details</summary>Phone key: 1234 abcd</details>');
  expect(render(value)).toContain('123456');
  if (!value.invitation || !value.pendingPhone) throw new Error('Missing fixture');
  const html = render({ ...value, invitation: { ...value.invitation, expiresAt: 99 }, pendingPhone: { ...value.pendingPhone, expiresAt: 99 } });
  expect(html).not.toContain('123456');
  expect(html).not.toContain('Approve');
});

it('shows each phone on the Wi-Fi link, on the server or when it last reached this Mac, and the Mac\'s Local Network', () => {
  const now = Date.UTC(2026, 10, 25, 12);
  const phones: CompanionView['phones'] = [
    { grantID: 'a', phoneID: 'a', name: 'Work iPhone', pairedAt: Date.UTC(2026, 10, 2, 12), reachedAt: now, linked: true, onServer: true },
    { grantID: 'b', phoneID: 'b', name: 'Personal iPhone 16 Pro Max (kept in the car)', pairedAt: null, reachedAt: now - 3 * 60_000, linked: false, onServer: false },
    { grantID: 'c', phoneID: 'c', name: 'Spare iPhone', pairedAt: null, reachedAt: null, linked: false, onServer: false },
    { grantID: 'd', phoneID: 'd', name: 'Travel iPhone', pairedAt: null, reachedAt: now, linked: false, onServer: true },
  ];
  const html = render({ enabled: true, phones }, now);
  expect(html).toContain('Connected over Wi-Fi · paired Nov 2');
  expect(html.match(/Connected over the internet/g)).toHaveLength(1);
  expect(html).toContain('Seen 3m ago');
  expect(html).toContain('Not seen yet');
  // The Wi-Fi link says something only while it doesn't work.
  expect(html).not.toMatch(/Wi-Fi link|Open Privacy Settings/);
  const denied = render({ enabled: true, phones, localNetworkDenied: true }, now);
  expect(denied).toContain('Local Network is off for Shifting, so iPhones come only through iCloud');
  expect(denied).toContain('Open Privacy Settings…');
});

it('says what iPhone access shares and the iCloud connection, the synced storage only once it is too much, and removes a phone with a quiet word', () => {
  const now = Date.UTC(2026, 10, 25, 12);
  const html = render({ enabled: true, lastSyncedAt: now, contentBytes: 38_200_000,
    phones: [{ grantID: 'a', phoneID: 'a', name: 'Work iPhone', pairedAt: null, reachedAt: null, linked: false, onServer: false }] }, now);
  expect(html).toContain('Paired iPhones see and answer this Mac’s work.');
  expect(html).toContain('Last sync ');
  expect(html).not.toContain('MB in iCloud');
  expect(render({ enabled: true, contentBytes: 138_200_000 })).toContain('138 MB in iCloud');
  // Red is only the last button of the question that follows.
  expect(html).not.toContain('is-danger');
  expect(html).toContain('<input aria-label="iPhone name" maxLength="120" class="setw-phone-name" value="Work iPhone"/>');
  expect(html.indexOf('value="Work iPhone"')).toBeLessThan(html.indexOf('>iCloud connection<'));
  expect(render({ enabled: true })).toContain('No successful sync yet');
});

it('shows the iCloud sync that turning access on waits for', () => {
  const turningOn = render({ enabled: true, availability: 'connecting' }, 100, null, true);
  expect(turningOn).toContain('Connecting to iCloud. The first sync can take a while.');
  expect(turningOn).toContain('slate-spinner');
  expect(turningOn).toContain('You can create a code once iCloud connects.');
  expect(turningOn).not.toContain('No successful sync yet');
  expect(render({ enabled: true, availability: 'connecting', lastSyncedAt: 1 }, 100, null, true)).toContain('Connecting to iCloud…');
  const ready = render({ enabled: true, availability: 'ready', lastSyncedAt: 1 });
  expect(ready).not.toContain('slate-spinner');
  expect(ready).toContain('With a code you enter in the iPhone app');
});
