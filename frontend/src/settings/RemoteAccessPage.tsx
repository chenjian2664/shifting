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
import type { RemoteAccount, RemoteServerStatus } from '@shifting/remote/contracts';
import { LostPhone, RemoteHostProvider, RemoveDevice, mayRemove } from '@shifting/remote/renderer';
import { Button, Spinner, WaitButton } from '@shifting/ui/slate';
import { clock, shortDate } from '@shifting/ui/displayText';
import { ago } from '@shifting/ui/relativeTime';
import { Plus, Smartphone, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CompanionView } from '../companion/contracts';
import { errorMessage } from '../errorMessage';
import { copied } from '../said';
import { useAsyncAction } from '../useAsyncAction';
import { useLidClosed } from './LidClosedCard';
import { lidClosedStopsPhones, type LidClosedStatus } from './lidClosedModel';
import { Dialog, NameField, SaveButton, SettingsCard, SettingsRow, Toggle } from './primitives';
import { remoteHost } from './RemoteServerPage';
import { settingsRoute } from './routes';
import { Unread } from './Unread';

/** When it was last reached, or the day once that is a day ago. */
const reachedAgo = (at: number, now: number): string => (now - at < 86_400_000 ? ago(at, now) : `on ${shortDate(at)}`);

/** What iPhones sync takes far less, so more says that something is wrong. */
const TOO_MUCH = 100_000_000;

/** What the server says of this Mac now: null without one, and when it can't be read. */
const readServer = () => window.bridge.getRemoteServer().catch(() => null);

/** The iPhone as a device of its person's account. */
const deviceOf = (account: RemoteAccount | undefined, { phoneID }: CompanionView['phones'][number]) => account?.devices.find(({ deviceID }) => deviceID.toLowerCase() === phoneID);

/** Its person's account, where this Mac can take the iPhone off it. */
const goesFrom = (account: RemoteAccount | undefined, phone: CompanionView['phones'][number]) => account !== undefined && deviceOf(account, phone) !== undefined && mayRemove(account) ? account : null;

/** How a paired phone reaches this Mac now, or when it last did, and since when it is paired. */
function PhoneRoute({ phone: { linked, onServer, reachedAt, pairedAt }, now }: { phone: CompanionView['phones'][number]; now: number }) {
  return <>{linked ? 'Connected over Wi-Fi' : onServer ? 'Connected over the internet' : reachedAt === null ? 'Not seen yet' : `Seen ${reachedAgo(reachedAt, now)}`}
    {pairedAt !== null && ` · paired ${shortDate(pairedAt)}`}</>;
}

export function RemoteAccessContents({ value, busy, name, now, allow, rename, renamePhone, check, invite, approve, revoke, openLocalNetwork, lidClosed = null }: {
  value: CompanionView;
  /** One of the page's actions still waits for its iCloud sync, which keeps the others off. */
  busy: boolean;
  name: string; now: number;
  /** Each settles once this Mac has the change, and rejects with why it hasn't. */
  allow(enabled: boolean): Promise<unknown>; rename(name: string): void | Promise<unknown>; renamePhone(grantID: string, name: string): Promise<unknown>;
  check(): Promise<unknown>; invite(): Promise<unknown>; approve(phone: NonNullable<CompanionView['pendingPhone']>): Promise<unknown>; revoke(grantID: string): Promise<unknown>;
  openLocalNetwork(): Promise<unknown>;
  /** The Lid closed setting, read with the page; its row shows only while it keeps phones from reaching this Mac. */
  lidClosed?: LidClosedStatus | null;
}) {
  // Remove takes effect on the iPhone at once and only a new code brings it back, so it asks first. What it asks depends on the server, and
  // while that is read no other question can come in its place.
  const [removing, setRemoving] = useState<{ phone: CompanionView['phones'][number]; server: RemoteServerStatus | null } | null>(null);
  const [reading, setReading] = useState(false);
  const remove = async (phone: CompanionView['phones'][number]) => {
    setReading(true);
    setRemoving({ phone, server: await readServer() });
    setReading(false);
  };
  const invitation = value.invitation !== null && value.invitation.expiresAt > now ? value.invitation : null;
  const phone = value.pendingPhone !== null && value.pendingPhone.expiresAt > now ? value.pendingPhone : null;
  const unavailable = value.availability === 'unavailable';
  // Turning access on waits for a whole iCloud sync, which can run for minutes and keeps the buttons off until it ends.
  const connecting = value.availability === 'connecting';
  return <div className="setw-page">
    <h1>iPhone access</h1>
    {value.message !== null && <div className={value.availability === 'error' ? 'setw-error' : 'setw-row-empty'} role={value.availability === 'error' ? 'alert' : 'status'}>{value.message}</div>}
    <SettingsCard>
      <SettingsRow title="Allow iPhone access" subtitle="Paired iPhones see and answer this Mac’s work.">
        <Toggle label="Allow iPhone access" on={value.enabled} disabled={!value.enabled && unavailable} onChange={allow} />
      </SettingsRow>
    </SettingsCard>
    {unavailable && <div className="setw-footnote">This build cannot connect to iCloud. Use a signed Shifting companion build.</div>}
    {(value.enabled || value.phones.length > 0) && <>
      <div className="setw-section"><span className="setw-section-title">iPhones</span></div>
      <SettingsCard>
        {phone !== null && <SettingsRow icon={<span className="setw-tile is-warning"><Smartphone size={16} aria-hidden="true" /></span>} title={`${phone.name} wants to pair`}
          subtitle={<details><summary>Connection details</summary>Phone key: {phone.fingerprint}</details>}>
          <SaveButton className="setw-btn-primary" unsaved="Not approved." busy={busy} onClick={() => approve(phone)}>Approve</SaveButton>
        </SettingsRow>}
        {value.phones.map(each => <SettingsRow key={each.grantID} icon={<span className="setw-tile"><Smartphone size={16} aria-hidden="true" /></span>}
          title={<NameField aria-label="iPhone name" className="setw-phone-name" name={each.name} maxLength={120} onSave={next => renamePhone(each.grantID, next)} />}
          subtitle={<PhoneRoute phone={each} now={now} />}>
          <WaitButton variant="ghost" className="setw-btn is-quiet" busy={busy || reading} onClick={() => remove(each)}>Remove</WaitButton>
        </SettingsRow>)}
        {value.enabled && <SettingsRow icon={<span className="setw-tile"><Plus size={16} aria-hidden="true" /></span>} title={invitation === null ? 'Pair an iPhone' : 'Enter this code in the iPhone app'}
          subtitle={invitation !== null ? `For one iPhone, until ${clock(invitation.expiresAt)}. Then approve it here.`
            : busy && connecting ? 'You can create a code once iCloud connects.' : 'With a code you enter in the iPhone app'}>
          {invitation !== null && <>
            <output aria-label="Six-digit pairing code" className="setw-pair-code">{invitation.code}</output>
            <Button variant="outline" type="button" className="setw-btn" onClick={() => void copied(invitation.code, 'Code copied')}>Copy</Button>
          </>}
          <SaveButton variant="outline" className="setw-btn" unsaved="Not created." busy={busy || unavailable} onClick={invite}>{invitation === null ? 'Create code' : 'New code'}</SaveButton>
        </SettingsRow>}
      </SettingsCard>
    </>}
    <div className="setw-section"><span className="setw-section-title">Connection</span></div>
    <SettingsCard>
      {value.enabled && value.localNetworkDenied && <SettingsRow title="Wi-Fi link"
        subtitle={<span className="setw-link-note is-warn"><TriangleAlert size={14} aria-hidden="true" />Local Network is off for Shifting, so iPhones come only through iCloud</span>}>
        <SaveButton variant="outline" className="setw-btn" unsaved="Not opened." onClick={openLocalNetwork}>Open Privacy Settings…</SaveButton>
      </SettingsRow>}
      {value.enabled && lidClosed !== null && lidClosedStopsPhones(lidClosed) && <SettingsRow title="Lid closed" subtitle="This Mac sleeps when you close the lid, so iPhones can’t reach it then.">
        <Button variant="outline" type="button" className="setw-btn" onClick={() => { window.location.hash = settingsRoute('general'); }}>Change…</Button>
      </SettingsRow>}
      <SettingsRow title="Mac name"><NameField aria-label="Mac name" name={name} maxLength={120} onSave={rename} /></SettingsRow>
      {value.enabled && <SettingsRow title="iCloud connection"
        subtitle={connecting ? <span className="setw-link-note"><Spinner />{value.lastSyncedAt === null ? 'Connecting to iCloud. The first sync can take a while.' : 'Connecting to iCloud…'}</span>
          : value.lastSyncedAt === null ? 'No successful sync yet' : `Last sync ${clock(value.lastSyncedAt)}`}>
        <SaveButton variant="outline" className="setw-btn" unsaved="Not checked." busy={busy || unavailable} onClick={check}>Check</SaveButton>
      </SettingsRow>}
      {value.enabled && value.contentBytes !== null && value.contentBytes > TOO_MUCH && <SettingsRow title="Synced storage" subtitle="More than 100 MB was found, which points to a problem. Shifting removed copies it can rebuild.">
        <span className="setw-row-value">{Math.round(value.contentBytes / 1_000_000)} MB in iCloud</span>
      </SettingsRow>}
    </SettingsCard>
    {removing !== null && <RemovePhone {...removing} now={now} onRemove={() => revoke(removing.phone.grantID)} onClose={() => setRemoving(null)} />}
  </div>;
}

/**
 * Asks before an iPhone goes. Where it's in its person's account it goes from there, and so from each of their Macs: a lost one would go on with the others,
 * and get all that they lock. It stays the question that was opened, as a press on its way must not answer another one that took its place.
 */
function RemovePhone({ phone, server, now, onRemove, onClose }: {
  phone: CompanionView['phones'][number]; server: RemoteServerStatus | null; now: number; onRemove: () => Promise<unknown>; onClose: () => void;
}) {
  const { busy, error, run } = useAsyncAction();
  const [account, setAccount] = useState(() => goesFrom(server?.account, phone));
  const newest = useRef(account);
  // Read each second, as a lost one may let in others meanwhile. While the connection is away, it stays as it was last known.
  useEffect(() => {
    void readServer().then(next => {
      newest.current = goesFrom(next?.account, phone);
      setAccount(was => was && (newest.current ?? was));
    });
  }, [now, phone]);
  const device = deviceOf(account ?? server?.account, phone);
  if (account !== null && device !== undefined) return <RemoteHostProvider host={remoteHost()}>
    <RemoveDevice device={{ ...device, name: phone.name }} account={account} busy={busy} failure={error} onClose={onClose} act={{ decide: async (...asked) => {
      let done = false;
      await run(async () => { await window.bridge.decideRemoteDevice(...asked); done = true; });
      return done;
    } }} />
  </RemoteHostProvider>;
  return <Dialog title={`Remove ${phone.name}?`} confirmLabel="Remove iPhone" danger pending={busy} error={error} onCancel={onClose}
    onConfirm={() => {
      // The connection is back by now, so it can go from every Mac after all, which is asked first.
      if (newest.current !== null) setAccount(newest.current);
      else void run(async () => { await onRemove(); onClose(); });
    }}>
    <p className="remote-text">It stops seeing and answering this Mac’s work at once. To use it again, pair it with a new code.</p>
    {(device !== undefined || (server?.joining ?? null) === null && server?.state === 'connecting') && <p className="remote-text">Your other Macs keep it, as this one can’t tell them now. Remove it on them too.</p>}
    <LostPhone />
  </Dialog>;
}

/** `alone` where the rest of Settings isn't there to go on to. */
export default function RemoteAccessPage({ alone = false }: { alone?: boolean }) {
  const [value, setValue] = useState<CompanionView | null>(null);
  // A name given to this Mac while access is off waits here for the switch.
  const [given, setGiven] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ enables: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What a row says about its own change isn't said again above it.
  const [unsaved, setUnsaved] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const { value: lidClosed } = useLidClosed();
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
  /**
   * A change is kept once the view has it: its answer also waits for a whole iCloud sync, and brings what went wrong as a view too. A check changes
   * nothing to look for, so its answer alone says how it went.
   */
  const keep = async (answer: Promise<CompanionView>, has?: (view: CompanionView) => boolean) => {
    const { promise: kept, resolve } = Promise.withResolvers<null>();
    const hear = (view: CompanionView) => { if (has?.(view) === true) resolve(null); };
    waiting.current.add(hear);
    try {
      const refused = await Promise.race([kept, answer.then(view => { receive(view); return (has === undefined ? view.availability !== 'error' : has(view)) ? null : view; })]);
      setUnsaved(refused?.message ?? null);
      if (refused !== null) throw new Error(refused.message ?? 'iPhone access changed meanwhile.');
    }
    finally { waiting.current.delete(hear); }
  };
  /** Keeps the page's other actions off until the whole answer is here. Access can still be turned off meanwhile and on again, which then counts instead. */
  const hold = (answer: Promise<CompanionView>, enables = false) => {
    const mine = { enables }, end = () => setBusy(now => now === mine ? null : now);
    setBusy(mine);
    answer.then(end, end);
    return answer;
  };
  const allow = (enabled: boolean) => enabled ? keep(hold(window.bridge.enableCompanion(name), true), view => view.enabled) : keep(window.bridge.disableCompanion(), view => !view.enabled);
  // What turns access on has the name from before with it, so a name given meanwhile follows it.
  const rename = (next: string) => value.enabled || busy?.enables === true ? keep(window.bridge.renameCompanion(next), view => view.macName === next) : setGiven(next);
  return <RemoteAccessContents value={value.message === unsaved ? { ...value, message: null } : value} busy={busy !== null} name={name} now={now} allow={allow} rename={rename}
    renamePhone={(grantID, next) => keep(window.bridge.renameCompanionPhone(grantID, next), view => view.phones.some(phone => phone.grantID === grantID && phone.name === next))}
    check={() => keep(hold(window.bridge.checkCompanion()))}
    invite={() => keep(hold(window.bridge.createCompanionInvitation()), view => view.invitation !== null && view.invitation.invitationID !== value.invitation?.invitationID)}
    approve={({ invitationID, claimID }) => keep(hold(window.bridge.approveCompanion(invitationID, claimID)), view => view.pendingPhone?.claimID !== claimID)}
    revoke={grantID => keep(hold(window.bridge.revokeCompanion(grantID)), view => !view.phones.some(phone => phone.grantID === grantID))}
    openLocalNetwork={() => window.bridge.openLocalNetworkPrivacy()} lidClosed={alone ? null : lidClosed} />;
}
