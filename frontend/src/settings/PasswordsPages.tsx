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
import { shortDate } from '@shifting/ui/displayText';
import { Button } from '@shifting/ui/slate';
import { ChevronRight, Copy, Eye, EyeOff, LockOpen, Pencil, Repeat, Search, ShieldAlert, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { PasswordCheckUp, SavedLogin } from '../types';
import { changePasswordAddress } from '../webAddress';
import { Dialog, MoreMenu, SaveButton, SaveState, SettingsCard, SettingsRow, Toggle } from './primitives';
import PasswordImport from './PasswordImport';
import { useLoaded } from './saves';
import { Unread } from './Unread';
import { say } from '../said';
import { useAsyncAction } from '../useAsyncAction';

export const PASSWORDS_ROUTE = '#/settings/app/browser/passwords';
type Saved = { logins: SavedLogin[]; never: string[]; trusted: string[]; offers: boolean };

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : 'Unable to update saved passwords.';
}

const useSaved = () => useLoaded<Saved>(() => window.bridge.listPasswords());

const useCheckUp = () => useLoaded(() => window.bridge.getPasswordCheckUp());

const site = (origin: string) => origin.replace(/^https?:\/\//, '');

type Mark = 'reused' | 'weak' | 'leaked';
type Marks = PasswordCheckUp['marks'][string];
const MARKS: { mark: Mark; label: string; icon: ReactNode }[] = [
  { mark: 'reused', label: 'Reused', icon: <Repeat size={14} aria-hidden="true" /> },
  { mark: 'weak', label: 'Weak', icon: <TriangleAlert size={14} aria-hidden="true" /> },
  { mark: 'leaked', label: 'Leaked', icon: <ShieldAlert size={14} aria-hidden="true" /> },
];
const has = (marks: Marks | undefined, mark: Mark) => marks !== undefined && (mark === 'reused' ? marks.reusedOn > 0 : marks[mark]);
const counts = (checkUp: PasswordCheckUp | null) => MARKS.map(entry => ({ ...entry, count: Object.values(checkUp?.marks ?? {}).filter(marks => has(marks, entry.mark)).length }))
  .filter(entry => entry.count > 0);

/** Settings → Browser → Passwords and passkeys. */
export function PasswordsCard() {
  const { value: saved, ...known } = useSaved();
  const { value: checkUp } = useCheckUp();
  const [importing, setImporting] = useState(false);
  const sites = new Set(saved?.logins.map(login => login.origin)).size;
  return <>
    <div className="setw-section"><span className="setw-section-title">Passwords and passkeys</span></div>
    {saved === null ? <SettingsCard><Unread {...known} what="your passwords" line /></SettingsCard> : <SettingsCard>
      <SettingsRow title="Saved passwords" subtitle={`${saved.logins.length === 1 ? '1 sign-in' : `${saved.logins.length} sign-ins`} on ${sites === 1 ? '1 site' : `${sites} sites`}, shared by every space. Filled after Touch ID or your Mac password.`}>
        {counts(checkUp).map(({ mark, label, icon, count }) => <span key={mark} className="password-count" title={`${count} ${label.toLowerCase()}`}
          aria-label={`${count} ${label.toLowerCase()}`}>{icon}{count}</span>)}
        <Button variant="outline" type="button" className="setw-btn" onClick={() => { window.location.hash = PASSWORDS_ROUTE; }}>Manage</Button>
      </SettingsRow>
      <SettingsRow title="Offer to save passwords">
        <Toggle on={saved.offers} label="Offer to save passwords" onChange={offers => window.bridge.setOfferPasswords(offers).then(known.read)} />
      </SettingsRow>
      <SettingsRow title="Import passwords" subtitle="From Chrome, Edge, Brave, Arc, Vivaldi or Safari, or a CSV file from another app.">
        <Button variant="outline" type="button" className="setw-btn" onClick={() => setImporting(true)}>Import from…</Button>
      </SettingsRow>
      <SettingsRow title="Passkeys" subtitle="Touch ID passkeys are kept in Shifting. Each works only in the space that made it." />
    </SettingsCard>}
    {importing && <PasswordImport onClose={() => setImporting(false)} onImported={known.read} />}
  </>;
}

function EditDialog({ login, onDone, onCancel }: { login: SavedLogin; onDone: () => void; onCancel: () => void }) {
  const [username, setUsername] = useState(login.username);
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAsyncAction(message);
  return <Dialog title={`Edit sign-in for ${site(login.origin)}`} confirmLabel="Save" pending={busy} error={error} onCancel={onCancel}
    onConfirm={() => void run(async () => { await window.bridge.editPassword(login.id, username, password); onDone(); })}>
    <label className="setw-field-label" htmlFor="password-name">Name</label>
    <input id="password-name" value={username} disabled={busy} onChange={event => setUsername(event.target.value)} />
    <label className="setw-field-label" htmlFor="password-value">New password</label>
    <input id="password-value" type="password" placeholder="Leave empty to keep it" value={password} disabled={busy} onChange={event => setPassword(event.target.value)} />
  </Dialog>;
}

function DeleteDialog({ login, onDone, onCancel }: { login: SavedLogin; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useAsyncAction(message);
  return <Dialog title={`Delete the sign-in for ${site(login.origin)}?`} confirmLabel="Delete" danger pending={busy} error={error} onCancel={onCancel}
    onConfirm={() => void run(async () => { await window.bridge.removePassword(login.id); onDone(); })}>
    <p>{login.username || 'This sign-in'} is deleted from Shifting. Your account on the site stays.</p>
  </Dialog>;
}

/** Settings → Browser → Passwords: every saved sign-in. Showing or copying a password asks for Touch ID. */
export function PasswordsPage() {
  const { value: saved, ...known } = useSaved();
  const { value: checkUp, ...marked } = useCheckUp();
  const [filter, setFilter] = useState<Mark | null>(null);
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState<Record<string, string>>({});
  // After the owner allows one, macOS doesn't ask again for a minute; the line says so until then.
  const [allowedUntil, setAllowedUntil] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => {
    const wait = allowedUntil - Date.now();
    if (wait <= 0) return;
    const timer = window.setTimeout(() => tick(count => count + 1), wait);
    return () => window.clearTimeout(timer);
  }, [allowedUntil]);
  const allowed = allowedUntil > Date.now();
  const [editing, setEditing] = useState<SavedLogin | null>(null);
  const [removing, setRemoving] = useState<SavedLogin | null>(null);
  const words = query.trim().toLowerCase();
  const shownCounts = counts(checkUp);
  const showing = filter !== null && shownCounts.some(entry => entry.mark === filter) ? filter : null;
  const logins = (saved?.logins ?? []).filter(login => (!words || `${login.origin} ${login.username}`.toLowerCase().includes(words))
    && (showing === null || has(checkUp?.marks[login.id], showing)));
  const reload = () => { void known.read(); void marked.read(); };
  return <div className="setw-page">
    <div className="setw-crumbs"><a href="#/settings/app/browser">Browser</a><ChevronRight size={12} aria-hidden="true" /><span>Passwords</span></div>
    <h1>Passwords</h1>
    <label className="setw-search-field"><Search size={14} aria-hidden="true" />
      <input type="search" placeholder="Search sites and usernames" aria-label="Search passwords" value={query} onChange={event => setQuery(event.target.value)} /></label>
    {allowed
      ? <SaveState>{({ failure }) => <div className="setw-footnote password-allowed"><LockOpen size={14} aria-hidden="true" /><span>Allowed: showing and copying won’t ask again for 1 minute.</span>
        <SaveButton variant="outline" className="setw-btn" unsaved="Not locked." onClick={() => window.bridge.lockPasswords().then(() => { setAllowedUntil(0); setShown({}); })}>Lock now</SaveButton>{failure}</div>}</SaveState>
      : <div className="setw-footnote">Showing, copying or filling a password asks for Touch ID or your Mac password.</div>}
    {(saved?.logins.length ?? 0) > 0 && <SettingsCard>
      {checkUp === null && marked.error !== null ? <Unread {...marked} what="the check-up" line /> : <SettingsRow title="Check-up" subtitle={checkUp?.leaksCheckedAt ? `Last checked for leaks ${shortDate(checkUp.leaksCheckedAt)}`
        : 'Checking for leaks sends the first 5 characters of each password\'s hash to Have I Been Pwned.'}>
        {shownCounts.length > 0 && <span className="setw-chips">{shownCounts.map(({ mark, label, icon, count }) =>
          <button key={mark} type="button" className={`setw-chip${showing === mark ? ' is-picked' : ''}`} aria-pressed={showing === mark}
            onClick={() => setFilter(showing === mark ? null : mark)}>{icon}{label} {count}</button>)}</span>}
        <SaveButton variant="outline" className="setw-btn" unsaved="Not checked." onClick={() => marked.keep(() => window.bridge.checkPasswordLeaks())}>Check for leaks</SaveButton>
      </SettingsRow>}
    </SettingsCard>}
    <SettingsCard>
      {saved === null && <Unread {...known} what="your passwords" line />}
      {saved !== null && logins.length === 0 && <SettingsRow title={saved.logins.length === 0 ? 'No saved passwords yet' : 'No sign-in matches'} />}
      {logins.map(login => {
        const marks = checkUp?.marks[login.id];
        const name = site(login.origin), password = shown[login.id];
        const toggle = () => password !== undefined
          ? setShown(({ [login.id]: _, ...rest }) => rest)
          // A cancel in macOS's box comes back as null: nothing to show and nothing to say.
          : window.bridge.revealPassword(login.id).then(result => {
            if (result === null) return;
            setShown(current => ({ ...current, [login.id]: result.password }));
            setAllowedUntil(result.allowedUntil);
          });
        return <SettingsRow key={login.id} title={name} subtitle={<>{login.username || 'No name'}
          {marks !== undefined && marks.reusedOn > 0 && <> · <span className="password-risk">Same password on {marks.reusedOn} sites</span></>}
          {marks?.weak && <> · <span className="password-risk">Weak</span></>}
          {marks?.leaked && <> · <span className="password-risk is-leaked"><ShieldAlert size={14} aria-hidden="true" />Leaked</span></>}</>}>
          {MARKS.some(({ mark }) => has(marks, mark)) && <SaveButton variant="outline" className="setw-btn" aria-label={`Change the password on ${name}`} unsaved="Not opened."
            onClick={() => window.bridge.openInAppBrowser(changePasswordAddress(login.origin))}>Change</SaveButton>}
          <SaveButton variant="ghost" size="sm" className="setw-mono password-show" title={password === undefined ? 'Show' : 'Hide'} unsaved="Not shown." onClick={toggle}
            aria-label={`${password === undefined ? 'Show' : 'Hide'} the password for ${name}`}>{password ?? '••••••••'}</SaveButton>
          <SaveButton variant="ghost" size="icon-sm" title="Copy" aria-label={`Copy the password for ${name}`} unsaved="Not copied." onClick={() => window.bridge.copyPassword(login.id).then(result => {
            if (result === null) return;
            setAllowedUntil(result.allowedUntil);
            say(`Password for ${name} copied; the clipboard forgets it in 1 minute`);
          })}><Copy size={16} /></SaveButton>
          <MoreMenu label={`More for ${name}`} items={[
            { label: password === undefined ? 'Show password' : 'Hide password', icon: password === undefined ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />, unsaved: 'Not shown.', run: toggle },
            { label: 'Edit…', icon: <Pencil aria-hidden="true" />, run: () => setEditing(login) },
            { label: 'Delete…', icon: <Trash2 aria-hidden="true" />, destructive: true, run: () => setRemoving(login) },
          ]} />
        </SettingsRow>;
      })}
    </SettingsCard>
    {(saved?.never.length ?? 0) > 0 && <>
      <div className="setw-section"><span className="setw-section-title">Never saved</span><span className="setw-section-note">Shifting won't offer to save passwords on these sites.</span></div>
      <SettingsCard>
        {saved?.never.map(origin => <SettingsRow key={origin} title={site(origin)}>
          <SaveButton variant="ghost" className="setw-btn is-quiet" unsaved="Not removed." onClick={() => window.bridge.removeNeverSite(origin).then(known.read)}>Remove</SaveButton>
        </SettingsRow>)}
      </SettingsCard>
    </>}
    {(saved?.trusted.length ?? 0) > 0 && <>
      <div className="setw-section"><span className="setw-section-title">Allowed a password from another site</span>
        <span className="setw-section-note">No warning when you send these sites one.</span></div>
      <SettingsCard>
        {saved?.trusted.map(origin => <SettingsRow key={origin} title={site(origin)}>
          <SaveButton variant="ghost" className="setw-btn is-quiet" unsaved="Not removed." onClick={() => window.bridge.removeTrustedSite(origin).then(known.read)}>Remove</SaveButton>
        </SettingsRow>)}
      </SettingsCard>
    </>}
    {editing && <EditDialog login={editing} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); reload(); }} />}
    {removing && <DeleteDialog login={removing} onCancel={() => setRemoving(null)} onDone={() => { setRemoving(null); reload(); }} />}
  </div>;
}
