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
import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import Avatar from '../Avatar';
import { keptOn } from '../clientWindow';
import { providerName } from '../pulls/PullRequestWorkspace';
import { AddAction, Dialog, SaveButton, SelectPill, SettingsCard, SettingsRow } from '../settings/primitives';
import { useLoaded } from '../settings/saves';
import { Unread } from '../settings/Unread';
import { WorkspaceLine } from '../settings/WorkspacePages';
import type { HostingConnectionDto, HostingServerDto, WorkspaceDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { host } from '../webAddress';
import { isOnServer } from './GitLabAccounts';
import { GitLabDialog } from './GitLabDialog';

/** Settings → Workspace → Sign-in: whose account this repository is read and written with. */
export function WorkspaceHostingAccount({ workspace }: { workspace: WorkspaceDto }) {
  const server = workspace.hostingServer, name = providerName(server);
  /** Which of its server's accounts it uses; it may well have none. */
  const using = async (answer: Promise<{ accountId: number } | null>) => {
    const [chosen, all] = await Promise.all([answer, window.bridge.listHostingAccounts()]);
    return { id: chosen?.accountId, accounts: all.filter(({ instance }) => isOnServer(instance, server)) };
  };
  const { value, keep, error, read } = useLoaded(() => using(window.bridge.getWorkspaceHosting(workspace.id)));
  const [adding, setAdding] = useState(false);
  const choose = (id: number) => keep(async () => using(window.bridge.setWorkspaceHosting(workspace.id, id)));
  const connected = async (account: HostingConnectionDto) => { await choose(account.account.id); setAdding(false); };
  const chosen = value?.accounts.find(({ account }) => account.id === value.id), permissions = chosen?.permissions;
  const face = ({ account }: HostingConnectionDto) => <Avatar login={account.login} size={16} allowGitHubFallback={server.provider !== 'GITLAB'} />;
  return <div className="setw-page">
    <h1>Sign-in</h1>
    <WorkspaceLine workspace={workspace} />
    <SettingsCard footer={value === null ? undefined : <AddAction label={`Add a ${name} account`} onClick={() => setAdding(true)} />}>
      {value === null ? <Unread what="this workspace’s account" error={error} read={read} line /> : <SettingsRow title={`${name} account`} subtitle="Shifting reads and writes here as this person.">
        <SelectPill ariaLabel={`${name} account`} value={String(value.id ?? '')} label={chosen?.account.login ?? 'Choose an account'} icon={chosen && face(chosen)} disabled={value.accounts.length === 0}
          options={value.accounts.map(each => ({ value: String(each.account.id), label: each.account.login, icon: face(each), note: each.connected ? host(each.instance.webBaseUrl) : 'Signed out', disabled: !each.connected }))}
          onSelect={id => choose(Number(id))} />
      </SettingsRow>}
      {chosen !== undefined && permissions != null && permissions.status !== 'VERIFIED' && <SettingsRow icon={<TriangleAlert size={16} className="setw-warns" aria-hidden="true" />}
        title={permissions.status === 'MISSING' ? 'A permission is missing' : 'Its permissions could not be read'} subtitle={permissions.detail}>
        <SaveButton variant="outline" className="setw-btn" unsaved="Not checked." onClick={() => window.bridge.checkHostingPermissions(chosen.account.id).then(read)}>Check again</SaveButton>
      </SettingsRow>}
    </SettingsCard>
    {adding && (server.provider === 'GITLAB' ? <GitLabDialog server={server} onConnected={connected} onClose={() => setAdding(false)} />
      : <GitHubDialog server={server} onConnected={connected} onClose={() => setAdding(false)} />)}
  </div>;
}

/** GitHub accounts connect with a token on the repository's server; the app's main sign-in stays in Integrations → GitHub. */
function GitHubDialog({ server: { provider, webBaseUrl, apiBaseUrl }, onConnected, onClose }: { server: HostingServerDto; onConnected: (account: HostingConnectionDto) => Promise<void>; onClose: () => void }) {
  const [token, setToken] = useState('');
  const { busy, error, run } = useAsyncAction();
  return <Dialog title="Add GitHub account" confirmLabel="Connect" pending={busy} error={error} confirmDisabled={token.trim() === ''} onCancel={onClose}
    onConfirm={() => void run(async () => onConnected(await window.bridge.connectHostingAccount({ provider, webBaseUrl, apiBaseUrl, token: token.trim() })))}>
    <label className="setw-field-label" htmlFor="github-token">Personal access token</label>
    <input id="github-token" type="password" className="setw-mono" autoComplete="off" spellCheck={false} placeholder="github_pat_…" value={token} disabled={busy} onChange={event => setToken(event.target.value)} />
    <div className="setw-dialog-hint">Stored encrypted on {keptOn()}.</div>
  </Dialog>;
}
