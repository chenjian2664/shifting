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
import type { RemoteServerStatus } from '@shifting/remote/contracts';
import { LostPhone, RemoteHostProvider, RemoveDevice, mayRemove } from '@shifting/remote/renderer';
import { Button, Spinner } from '@shifting/ui/slate';
import { Cloud, Server, Smartphone, TriangleAlert, Wifi } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CompanionView } from '../companion/contracts';
import { errorMessage } from '../errorMessage';
import { useAsyncAction } from '../useAsyncAction';
import { useLidClosed } from './LidClosedCard';
import { lidClosedStopsPhones, type LidClosedStatus } from './lidClosedModel';
import { Dialog, NameField, SaveState, SettingsCard, SettingsRow, Toggle } from './primitives';
import { remoteHost } from './RemoteServerPage';
import { settingsRoute } from './routes';
import { Unread } from './Unread';

/** "just now", "3 min ago", "2 h ago", or the day after a day. */
export function reachedAgo(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return `on ${new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

/** A paired phone's route: on the Wi-Fi link or this Mac's server now, or when it last reached this Mac through iCloud. */
function PhoneRoute({ phone, now }: { phone: CompanionView['phones'][number]; now: number }) {
  const direct = phone.linked || phone.onServer;
  return <div className="setw-route-line">
    <span className={`setw-route${direct ? ' is-link' : ''}`}>
      {phone.linked ? <Wifi size={12} aria-hidden /> : phone.onServer ? <Server size={12} aria-hidden /> : <Cloud size={12} aria-hidden />}
      {phone.linked ? 'Connected over Wi-Fi now' : phone.onServer ? 'Connected over the internet now'
        : phone.reachedAt === null ? 'iCloud' : `Last reached ${reachedAgo(phone.reachedAt, now)} · iCloud`}
    </span>
    {phone.pairedAt !== null && <span>Paired {new Date(phone.pairedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>}
  </div>;
}

type CompanionAction = 'check' | 'invite' | 'approve' | 'revoke';

/**
 * Asks before an iPhone goes. Where it's in its person's account it goes from there, and so from each of their Macs: a lost one would go on with the others,
 * and get all that they lock.
 */
function RemovePhone({ phone, revoke, close }: { phone: CompanionView['phones'][number]; revoke(): void; close(): void }) {
  const { busy, error, run } = useAsyncAction();
  const [server, setServer] = useState<RemoteServerStatus | null>();
  useEffect(() => { void window.bridge.getRemoteServer().then(setServer, () => setServer(null)); }, []);
  const account = server?.account, device = account?.devices.find(({ deviceID }) => deviceID.toLowerCase() === phone.phoneID);
  if (account !== undefined && device !== undefined && mayRemove(account)) return <RemoteHostProvider host={remoteHost()}>
    <RemoveDevice device={{ ...device, name: phone.name }} account={account} busy={busy} failure={error} onClose={close} act={{ decide: async (...asked) => {
      let done = false;
      await run(async () => { await window.bridge.decideRemoteDevice(...asked); done = true; });
      return done;
    } }} />
  </RemoteHostProvider>;
  return <Dialog title={`Remove ${phone.name}?`} confirmLabel="Remove iPhone" danger confirmDisabled={server === undefined} onCancel={close} onConfirm={() => { revoke(); close(); }}>
    <p className="remote-text">It stops seeing and answering this Mac’s work at once. To use it again, pair it with a new code.</p>
    {(device !== undefined || (server?.joining ?? null) === null && server?.state === 'connecting') && <p className="remote-text">Your other Macs keep it, as this one can’t tell them now. Remove it on them too.</p>}
    <LostPhone />
  </Dialog>;
}

export function RemoteAccessContents({ value, busy, name, copied, now, allow, rename, renamePhone, act, copy, openLocalNetwork, lidClosed = null }: {
  value: CompanionView; busy: boolean; name: string; copied: boolean; now: number;
  allow(enabled: boolean): Promise<unknown>; rename(name: string): void | Promise<unknown>; renamePhone(grantID: string, name: string): Promise<unknown>;
  act(action: CompanionAction, id?: string): void; copy(): void; openLocalNetwork(): void;
  /** The Lid closed setting, read with the page; its row shows only while it keeps phones from reaching this Mac. */
  lidClosed?: LidClosedStatus | null;
}) {
  // Remove takes effect on the iPhone at once and only a new code brings it back, so it asks first.
  const [removing, setRemoving] = useState<CompanionView['phones'][number] | null>(null);
  const invitation = value.invitation !== null && value.invitation.expiresAt > now ? value.invitation : null;
  const phone = value.pendingPhone !== null && value.pendingPhone.expiresAt > now ? value.pendingPhone : null;
  const unavailable = value.availability === 'unavailable';
  // Turning access on waits for a whole iCloud sync, which can run for minutes and keeps the buttons off until it ends.
  const connecting = value.availability === 'connecting';
  return <div className="setw-page">
    <h1>iPhone access</h1>
    {value.message !== null && <div className={value.availability === 'error' ? 'setw-error' : 'setw-row-empty'} role={value.availability === 'error' ? 'alert' : 'status'}>{value.message}</div>}
    <SettingsCard footer={unavailable ? <div className="setw-foot-row"><span>This build cannot connect to iCloud. Use a signed Shifting companion build.</span></div> : undefined}>
      <SettingsRow title="Allow iPhone access" subtitle="Paired iPhones can see and answer this Mac’s work. The work still runs on this Mac. Off also stops the Wi-Fi link.">
        <Toggle label="Allow iPhone access" on={value.enabled} disabled={!value.enabled && unavailable} onChange={allow} />
      </SettingsRow>
      <SettingsRow title="Mac name"><NameField aria-label="Mac name" name={name} maxLength={120} onSave={rename} /></SettingsRow>
      <SettingsRow title="iCloud connection" subtitle={connecting ? <span className="setw-link-note">
        <Spinner />
        {value.lastSyncedAt === null ? 'Connecting to iCloud. The first sync can take a while.' : 'Connecting to iCloud…'}
      </span> : value.lastSyncedAt === null ? 'No successful sync yet.'
        : <span className="setw-link-note"><span className="setw-dot is-ok" />Connected · last sync {new Date(value.lastSyncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>}>
        <Button variant="outline" type="button" className="setw-btn" disabled={busy || unavailable} onClick={() => act('check')}>Check connection</Button>
      </SettingsRow>
      {value.contentBytes !== null && <SettingsRow title="Synced storage" subtitle={value.contentBytes > 100_000_000
        ? 'More than 100 MB was found, which points to a problem. Shifting removed copies it can rebuild.' : undefined}>
        <span className="setw-row-value">{Math.round(value.contentBytes / 1_000_000)} MB in iCloud</span>
      </SettingsRow>}
      {value.enabled && <SettingsRow title="Wi-Fi link" subtitle={value.localNetworkDenied
        ? <span className="setw-link-note is-warn"><TriangleAlert size={14} aria-hidden />Local Network is off for Shifting, so iPhones reach this Mac only through iCloud</span>
        : 'iPhones on the same Wi-Fi connect directly; elsewhere they use iCloud'}>
        {value.localNetworkDenied && <Button variant="outline" type="button" className="setw-btn" onClick={openLocalNetwork}>Open Privacy Settings…</Button>}
      </SettingsRow>}
      {value.enabled && lidClosed !== null && lidClosedStopsPhones(lidClosed) && <SettingsRow title="Lid closed"
        subtitle="This Mac sleeps when you close the lid, so iPhones can’t reach it then.">
        <Button variant="outline" type="button" className="setw-btn" onClick={() => { window.location.hash = settingsRoute('general'); }}>Change…</Button>
      </SettingsRow>}
    </SettingsCard>
    {value.enabled && <>
      <div className="setw-section"><span className="setw-section-title">Pair an iPhone</span></div>
      <SettingsCard footer={<div className="setw-foot-row"><span>Enter the pairing code in the iPhone app, then approve that phone here. Codes expire after five minutes.</span></div>}>
        <SettingsRow title={invitation === null ? 'New pairing code' : 'Pairing code ready'} subtitle={invitation === null ? busy && connecting ? 'You can create a code once iCloud connects.' : 'A code can pair one phone.' : `Expires ${new Date(invitation.expiresAt).toLocaleTimeString()}`}>
          <Button variant="outline" type="button" className="setw-btn" disabled={busy || unavailable} onClick={() => act('invite')}>{invitation === null ? 'Create code' : 'Replace code'}</Button>
        </SettingsRow>
        {invitation !== null && <SettingsRow title="Enter this code on your iPhone">
          <output aria-label="Six-digit pairing code" className="setw-pair-code">{invitation.code}</output>
          <Button variant="outline" type="button" className="setw-btn" onClick={copy}>{copied ? 'Copied' : 'Copy code'}</Button>
        </SettingsRow>}
        {phone !== null && <SettingsRow title={`Approve ${phone.name}?`} subtitle={<>
          Approve the iPhone you are pairing to connect it to this Mac.
          <details><summary>Connection details</summary>Phone key: {phone.fingerprint}</details>
        </>}>
          <Button type="button" className="setw-btn-primary" disabled={busy} onClick={() => act('approve')}>Approve iPhone</Button>
        </SettingsRow>}
      </SettingsCard>
    </>}
    <div className="setw-section"><span className="setw-section-title">Paired iPhones</span></div>
    <SettingsCard>
      {value.phones.length === 0 ? <div className="setw-row-empty">No iPhones paired.</div> : value.phones.map(phone => <SaveState key={phone.grantID}>
        {({ mark, failure }) => <div className="setw-row setw-phone">
          <span className="setw-phone-tile"><Smartphone size={16} aria-hidden /></span>
          <div className="setw-row-main">
            <div className="setw-row-title"><NameField aria-label="iPhone name" className="setw-phone-name" name={phone.name} maxLength={120} onSave={name => renamePhone(phone.grantID, name)} /></div>
            <div className="setw-row-sub"><PhoneRoute phone={phone} now={now} /></div>
            {failure}
          </div>
          <div className="setw-row-controls">{mark}
            <Button variant="destructive" type="button" className="setw-btn is-danger" disabled={busy} onClick={() => setRemoving(phone)}>Remove</Button>
          </div>
        </div>}
      </SaveState>)}
    </SettingsCard>
    {removing !== null && <RemovePhone phone={removing} revoke={() => act('revoke', removing.grantID)} close={() => setRemoving(null)} />}
  </div>;
}

export default function RemoteAccessPage() {
  const [value, setValue] = useState<CompanionView | null>(null);
  // A name given to this Mac while access is off waits here for the switch.
  const [given, setGiven] = useState<string | null>(null);
  const [busy, setBusy] = useState<CompanionAction | 'enable' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What a row says about its own change isn't said again above it.
  const [unsaved, setUnsaved] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [lidClosed] = useLidClosed();
  const waiting = useRef(new Set<(view: CompanionView) => void>());
  const receive = useCallback((next: CompanionView) => {
    setValue(next);
    if (next.enabled) setGiven(null);
    waiting.current.forEach(hear => hear(next));
  }, []);
  const read = useCallback(() => window.bridge.readCompanion().then(receive).then(() => setError(null), failure => setError(errorMessage(failure))), [receive]);
  useEffect(() => {
    const unsubscribe = window.bridge.onCompanionChanged(receive);
    void read();
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => { unsubscribe(); clearInterval(timer); };
  }, [receive, read]);
  if (value === null) return <div className="setw-page"><h1>iPhone access</h1><Unread what="iPhone access" error={error} read={read} /></div>;
  const name = value.enabled ? value.macName ?? '' : given ?? value.macName ?? 'My Mac';
  /** A change is kept once the view has it: its answer also waits for a whole iCloud sync, and brings what went wrong as a view too. */
  const keep = async (answer: Promise<CompanionView>, has: (view: CompanionView) => boolean) => {
    const { promise: kept, resolve } = Promise.withResolvers<null>();
    const hear = (view: CompanionView) => { if (has(view)) resolve(null); };
    waiting.current.add(hear);
    try {
      const refused = await Promise.race([kept, answer.then(view => { receive(view); return has(view) ? null : view; })]);
      setUnsaved(refused?.message ?? null);
      if (refused !== null) throw new Error(refused.message ?? 'iPhone access changed meanwhile.');
    }
    finally { waiting.current.delete(hear); }
  };
  const allow = (enabled: boolean) => {
    if (!enabled) return keep(window.bridge.disableCompanion(), view => !view.enabled);
    setBusy('enable');
    return keep(window.bridge.enableCompanion(name).finally(() => setBusy(null)), view => view.enabled);
  };
  // What turns access on has the name from before with it, so a name given meanwhile follows it.
  const rename = (next: string) => value.enabled || busy === 'enable' ? keep(window.bridge.renameCompanion(next), view => view.macName === next) : setGiven(next);
  const act = (action: CompanionAction, id?: string) => {
    const pending = value.pendingPhone;
    if (busy !== null || action === 'approve' && pending === null || action === 'revoke' && id === undefined) return;
    setBusy(action); setError(null); setCopied(false);
    const request = action === 'check' ? window.bridge.checkCompanion()
      : action === 'invite' ? window.bridge.createCompanionInvitation()
        : action === 'approve' && pending !== null ? window.bridge.approveCompanion(pending.invitationID, pending.claimID)
          : id !== undefined ? window.bridge.revokeCompanion(id) : Promise.resolve(value);
    void request.then(receive).catch(failure => setError(errorMessage(failure))).finally(() => setBusy(now => now === action ? null : now));
  };
  return <>{error !== null && <div className="setw-error" role="alert">{error}</div>}
    <RemoteAccessContents value={value.message === unsaved ? { ...value, message: null } : value} busy={busy !== null} name={name} allow={allow} rename={rename}
      renamePhone={(grantID, next) => keep(window.bridge.renameCompanionPhone(grantID, next), view => view.phones.some(phone => phone.grantID === grantID && phone.name === next))}
      copied={copied} now={now} act={act} lidClosed={lidClosed} openLocalNetwork={() => void window.bridge.openLocalNetworkPrivacy().catch(failure => setError(errorMessage(failure)))} copy={() => {
        if (value.invitation !== null) void navigator.clipboard.writeText(value.invitation.code).then(() => setCopied(true)).catch(failure => setError(errorMessage(failure)));
      }} />
  </>;
}
