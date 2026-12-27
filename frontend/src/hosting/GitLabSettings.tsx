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
import { KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import Avatar from '../Avatar';
import { ConfirmDialog } from '../ConfirmDialog';
import { HostMark } from '../RepoAvatar';
import { AccountRow, AddAction, MoreMenu, SaveButton, SettingsCard } from '../settings/primitives';
import { useLoaded } from '../settings/saves';
import { Unread } from '../settings/Unread';
import type { HostingConnectionDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { host } from '../webAddress';
import { clearGitLabPermissions } from './GitLabAccounts';
import { GitLabDialog } from './GitLabDialog';

/** What is wrong with an account, or null. One whose permissions were never checked says nothing. */
function problem({ connected, permissions }: HostingConnectionDto): string | null {
  if (!connected) return 'Signed out';
  if (permissions === null || permissions.status === 'VERIFIED') return null;
  return permissions.detail || (permissions.status === 'MISSING' ? 'A permission is missing' : 'Its permissions could not be read');
}

export default function GitLabSettings() {
  const [accounts, setAccounts] = useState<HostingConnectionDto[]>([]);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [disconnecting, setDisconnecting] = useState<HostingConnectionDto | null>(null);
  const { value: loaded, error: unread, read } = useLoaded(async () => {
    setAccounts((await window.bridge.listHostingAccounts()).filter(row => row.instance.provider === 'GITLAB'));
    return true;
  });

  const connected = (account: HostingConnectionDto) => {
    setAccounts(rows => rows.some(row => row.account.id === account.account.id)
      ? rows.map(row => row.account.id === account.account.id ? account : row)
      : [...rows, account]);
    // A sign-in in the browser may finish after its dialog was closed, with another one open.
    setEditing(open => open === editing ? null : open);
  };
  const change = (id: number, part: Partial<HostingConnectionDto>) => setAccounts(rows => rows.map(row => row.account.id === id ? { ...row, ...part } : row));
  const checkPermissions = async (id: number) => {
    try { change(id, { permissions: await window.bridge.checkHostingPermissions(id) }); }
    // What an earlier check found says nothing about now.
    catch (failure) { change(id, { permissions: null }); throw failure; }
  };

  return <div className="setw-page"><h1>GitLab</h1>
    <div className="setw-section"><span className="setw-section-title">Accounts</span></div>
    {loaded === null ? <SettingsCard><Unread what="your GitLab accounts" error={unread} read={read} line /></SettingsCard>
      : <SettingsCard footer={accounts.length === 0 ? undefined : <AddAction pictures label="Add an account" onClick={() => setEditing('new')} />}>
        {accounts.length === 0 && <AccountRow picture={<span className="setw-tile"><HostMark gitlab size={16} /></span>} name="No GitLab account yet" whose="Connect one to see its merge requests beside your pull requests.">
          <Button type="button" className="setw-btn-primary" onClick={() => setEditing('new')}>Add account</Button>
        </AccountRow>}
        {accounts.map(account => {
          const { account: { id, login }, instance, connected: signedIn } = account, wrong = problem(account);
          return <AccountRow key={id} picture={<Avatar login={login} size={32} allowGitHubFallback={false} />} name={login} wrong={wrong} whose={host(instance.webBaseUrl)}>
            {!signedIn ? <Button variant="outline" type="button" className="setw-btn" onClick={() => setEditing(id)}>Sign in</Button> : <>
              {wrong !== null && <SaveButton variant="outline" className="setw-btn" unsaved="Not checked." onClick={() => checkPermissions(id)}>Check again</SaveButton>}
              <MoreMenu label={`More for ${login}`} items={[
                { label: 'Sign in again…', icon: <KeyRound aria-hidden="true" />, run: () => setEditing(id) },
                { label: 'Check permissions', icon: <ShieldCheck aria-hidden="true" />, unsaved: 'Not checked.', tells: 'Checked', run: () => checkPermissions(id) },
                { label: 'Disconnect…', icon: <LogOut aria-hidden="true" />, destructive: true, run: () => setDisconnecting(account) },
              ]} />
            </>}
          </AccountRow>;
        })}
      </SettingsCard>}
    {editing !== null && <GitLabDialog key={editing} server={accounts.find(each => each.account.id === editing)?.instance}
      onConnecting={target => setAccounts(rows => clearGitLabPermissions(rows, target))} onConnected={connected} onClose={() => setEditing(null)} />}
    {disconnecting !== null && <DisconnectDialog account={disconnecting} onClose={() => setDisconnecting(null)}
      onDisconnected={() => { change(disconnecting.account.id, { connected: false, permissions: null }); setDisconnecting(null); }} />}
  </div>;
}

function DisconnectDialog({ account, onDisconnected, onClose }: { account: HostingConnectionDto; onDisconnected: () => void; onClose: () => void }) {
  const { busy, error, run } = useAsyncAction();
  return <ConfirmDialog title={`Disconnect ${account.account.login}?`} confirmLabel="Disconnect" destructive pending={busy} error={error} onCancel={onClose}
    onConfirm={() => void run(async () => { await window.bridge.disconnectHostingAccount(account.account.id); onDisconnected(); })}>
    Its projects stop updating until you reconnect it.
  </ConfirmDialog>;
}
