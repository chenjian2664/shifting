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
import { Button } from '@shifting/ui/slate';
import { useEffect, useState } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import { say } from '../said';
import type { AppPreferencesDto, GitHubAccountDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import UserAvatar from '../UserAvatar';
import { SaveButton, SaveState, SelectPill, SettingsCard, SettingsRow, StatusDot } from './primitives';
import { settingsRoute } from './routes';
import type { Loaded } from './saves';
import { Unread } from './Unread';

export default function GitHubPage({ account: { value: account, keep, error, read }, preferences, onPreferences }: {
  account: Loaded<GitHubAccountDto>;
  preferences: AppPreferencesDto;
  onPreferences: (part: Partial<AppPreferencesDto>) => Promise<unknown>;
}) {
  const [login, setLogin] = useState<string | null>(null);
  /** null until the form for another token was opened. Closed again, the keyboard goes back to the button that opened it. */
  const [editing, setEditing] = useState<boolean | null>(null);
  const [asking, setAsking] = useState(false);
  const disconnect = useAsyncAction();
  const configured = account?.configured === true, token = account?.maskedToken;
  // Another token may be another person's.
  useEffect(() => {
    let current = true;
    setLogin(null);
    if (configured) void window.bridge.getUserProfile().then(profile => { if (current) setLogin(profile.login); }, () => {});
    return () => { current = false; };
  }, [configured, token]);
  /** Changes the token, and answers with the account it then is. */
  const change = (write: () => Promise<unknown>) => keep(async () => { await write(); return window.bridge.getGitHubAccount(); });

  return (
    <div className="setw-page">
      <h1>GitHub</h1>

      <div className="setw-section"><span className="setw-section-title">Account</span></div>
      {account === null ? <SettingsCard><Unread what="your GitHub account" error={error} read={read} line /></SettingsCard> : <SettingsCard>
        <SettingsRow
          title={
            <>
              {login === null ? null : <UserAvatar login={login} size={30} />}
              <span>{configured ? (login ?? 'Connected') : 'Not connected'}</span>
              <StatusDot tone={configured ? 'ok' : 'idle'} />
            </>
          }
          subtitle={configured
            ? (account.source === 'GITHUB_CLI' ? 'GitHub CLI login' : 'Personal access token')
            : 'Paste a personal access token to connect'}
        >
          {configured && !editing && (
            <>
              <Button variant="outline" type="button" className="setw-btn" autoFocus={editing === false} onClick={() => setEditing(true)}>Update…</Button>
              <Button variant="destructive" type="button" className="setw-btn is-danger" onClick={() => { disconnect.setError(null); setAsking(true); }}>Disconnect</Button>
            </>
          )}
        </SettingsRow>
        {configured && !editing && token && <SaveState>{({ failure }) => <div className="setw-row setw-token-row">
          <div className="setw-token setw-mono">{token}</div>
          <SaveButton variant="outline" className="setw-btn" unsaved="Not copied." onClick={() => window.bridge.copyGitHubToken().then(() => say('Token copied'))}>Copy</SaveButton>
          {failure}
        </div>}</SaveState>}
        {(!configured || editing) && <TokenForm onSave={next => change(() => window.bridge.savePat(next)).then(() => setEditing(false))} onCancel={configured ? () => setEditing(false) : undefined} />}
      </SettingsCard>}

      <div className="setw-section"><span className="setw-section-title">Refresh</span></div>
      <SettingsCard>
        <SettingsRow title="PR details kept ready" subtitle="Per repository; other PRs load when opened">
          <SelectPill quiet ariaLabel="PR details kept ready" value={String(preferences.prWarmCount)} label={`${preferences.prWarmCount} PRs`}
            options={[10, 30].map(count => ({ value: String(count), label: `${count} PRs` }))}
            onSelect={count => onPreferences({ prWarmCount: count === '10' ? 10 : 30 })} />
        </SettingsRow>
      </SettingsCard>
      <div className="setw-footnote">Discovers PR updates across your repositories and keeps details ready for the selected number of recent PRs per repository. Changed details refresh every 10 minutes; other PRs load when opened. Notifications are checked every minute; recent PR and issue updates every 2 minutes. <a href={settingsRoute('general')}>Manage quiet hours in General</a>.</div>

      {asking && <ConfirmDialog title="Disconnect GitHub?" confirmLabel="Disconnect" destructive pending={disconnect.busy} error={disconnect.error} onCancel={() => setAsking(false)}
        onConfirm={() => void disconnect.run(async () => { await change(() => window.bridge.deleteGitHubToken()); setAsking(false); })}>
        Pull requests stop updating until you connect again.
      </ConfirmDialog>}
    </div>
  );
}

/** GitHub shows a token only once, so it stays here until GitHub has taken it, and goes as soon as this form does. */
function TokenForm({ onSave, onCancel }: { onSave: (token: string) => Promise<unknown>; onCancel?: () => void }) {
  const [token, setToken] = useState('');
  return <SaveState>{({ failure }) => <form className="setw-row setw-token-row" onSubmit={event => event.preventDefault()}>
    <input type="password" value={token} aria-label="GitHub personal access token" placeholder="github_pat_…" className="setw-input setw-mono" autoFocus={onCancel !== undefined}
      onChange={event => setToken(event.target.value)} />
    <SaveButton type="submit" className="setw-btn-primary" disabled={token.trim() === ''} onClick={() => onSave(token.trim())}>Save</SaveButton>
    {onCancel && <SaveButton variant="outline" className="setw-btn" onClick={onCancel}>Cancel</SaveButton>}
    {failure}
  </form>}</SaveState>;
}
