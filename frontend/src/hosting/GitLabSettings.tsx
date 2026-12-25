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
import { useCallback, useEffect, useState } from 'react';
import Avatar from '../Avatar';
import { ConfirmDialog } from '../ConfirmDialog';
import { errorMessage } from '../errorMessage';
import { SaveButton, SettingsCard, SettingsRow, StatusDot } from '../settings/primitives';
import { Unread } from '../settings/Unread';
import type { HostingConnectionDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { clearGitLabPermissions, GitLabConnectionForm, GitLabPermissions } from './GitLabAccounts';

export default function GitLabSettings() {
  const [accounts, setAccounts] = useState<HostingConnectionDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [disconnecting, setDisconnecting] = useState<HostingConnectionDto | null>(null);
  const [unread, setUnread] = useState<string | null>(null);

  const read = useCallback(() => window.bridge.listHostingAccounts().then(rows => {
    setAccounts(rows.filter(row => row.instance.provider === 'GITLAB'));
    setLoading(false);
  }, failure => setUnread(errorMessage(failure))), []);
  useEffect(() => { void read(); }, [read]);

  const connected = (account: HostingConnectionDto) => {
    setAccounts(rows => rows.some(row => row.account.id === account.account.id)
      ? rows.map(row => row.account.id === account.account.id ? account : row)
      : [...rows, account]);
    // A sign-in in the browser may finish after its form was closed, with another one open.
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
    {loading ? <SettingsCard><Unread what="your GitLab accounts" error={unread} read={read} line /></SettingsCard> : <>
      {accounts.map(account => <SettingsCard key={account.account.id}>
        <SettingsRow title={<>
          <Avatar login={account.account.login} size={30} allowGitHubFallback={false} />
          <span>{account.account.login}</span><StatusDot tone={account.connected ? 'ok' : 'idle'} />
        </>} subtitle={`${account.instance.webBaseUrl} · ${account.connected ? 'Connected' : 'Disconnected'}`}>
          {editing !== account.account.id && <>
            <Button variant="outline" type="button" className="setw-btn" onClick={() => setEditing(account.account.id)}>{account.connected ? 'Update…' : 'Reconnect'}</Button>
            {account.connected && <Button variant="destructive" type="button" className="setw-btn is-danger" onClick={() => setDisconnecting(account)}>Disconnect</Button>}
          </>}
        </SettingsRow>
        {account.connected && <SettingsRow title="API permissions" subtitle={<GitLabPermissions permissions={account.permissions} />}>
          <SaveButton variant="outline" className="setw-btn" unsaved="Not checked." busy={editing !== null}
            onClick={() => checkPermissions(account.account.id)}>Check permissions</SaveButton>
        </SettingsRow>}
        {editing === account.account.id && <div className="setw-row hosting-account-form">
          <GitLabConnectionForm server={account.instance} onConnecting={target => setAccounts(rows => clearGitLabPermissions(rows, target))} onConnected={connected} />
          <Button variant="outline" type="button" className="setw-btn" onClick={() => setEditing(null)}>Cancel</Button>
        </div>}
      </SettingsCard>)}
      {editing === 'new' || accounts.length === 0 ? <SettingsCard>
        <div className="setw-row hosting-account-form">
          <GitLabConnectionForm onConnecting={target => setAccounts(rows => clearGitLabPermissions(rows, target))} onConnected={connected} />
          {accounts.length > 0 && <Button variant="outline" type="button" className="setw-btn" onClick={() => setEditing(null)}>Cancel</Button>}
        </div>
      </SettingsCard> : <Button variant="outline" type="button" className="setw-btn" onClick={() => setEditing('new')}>Add GitLab account</Button>}
    </>}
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
