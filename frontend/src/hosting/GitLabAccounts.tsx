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
import { Button, Failure, Loading, WaitButton } from '@shifting/ui/slate';
import { useCallback, useEffect, useState } from 'react';
import ErrorDetails from '../ErrorDetails';
import { providerName } from '../pulls/PullRequestWorkspace';
import { errorMessage } from '../errorMessage';
import type { GitLabCliStatusDto, HostingConnectionDto, HostingPermissionsDto, HostingServerDto } from '../types';
import { SaveState, useSetting } from '../settings/primitives';
import { useAsyncAction } from '../useAsyncAction';
import '../css/settings-window.css';
import './hosting.css';

export function GitLabConnectionForm({ server, onConnecting, onConnected }: {
  server?: HostingServerDto;
  onConnecting?: (server: HostingServerDto) => void;
  onConnected: (account: HostingConnectionDto) => void;
}) {
  const [url, setUrl] = useState(server?.webBaseUrl ?? 'https://gitlab.com');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState<'install' | 'cli' | 'token' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cliStatus, setCliStatus] = useState<GitLabCliStatusDto | null>(null);
  const [unchecked, setUnchecked] = useState<string | null>(null);
  const checkCli = useCallback(async () => {
    try { setCliStatus(await window.bridge.getGitLabCliStatus()); setUnchecked(null); }
    catch (failure) { setCliStatus(null); setUnchecked(errorMessage(failure)); }
  }, []);
  useEffect(() => { void checkCli(); }, [checkCli]);
  const connect = async (cli: boolean) => {
    if (busy !== null) return;
    setBusy(cli ? 'cli' : 'token'); setError(null);
    const webBaseUrl = url.trim().replace(/\/+$/, '');
    const target: HostingServerDto = { provider: 'GITLAB', webBaseUrl, apiBaseUrl: server?.apiBaseUrl ?? `${webBaseUrl}/api/v4` };
    let installed: GitLabCliStatusDto | null = null;
    try {
      if (cli && !cliStatus?.ready) {
        setBusy('install');
        installed = await window.bridge.installGitLabCli();
        if (!installed.ready) throw new Error('GitLab CLI is not ready. Check again or use a personal access token.');
        setBusy('cli');
      }
      onConnecting?.(target);
      const account = await (cli ? window.bridge.connectHostingCliAccount(target) : window.bridge.connectHostingAccount({ ...target, token: token.trim() }));
      setToken(''); onConnected(account);
    } catch (failure) { setError(errorMessage(failure)); }
    // Told only now, so the pressed button keeps its words as long as it waits.
    finally { if (installed !== null) setCliStatus(installed); setBusy(null); }
  };
  // The server's release is unknown until it is connected; GitLab moved the page in 16.7 without a redirect.
  const openTokenPage = async (page: '/-/user_settings/personal_access_tokens' | '/-/profile/personal_access_tokens') => {
    setError(null);
    try {
      const target = new URL(url.trim());
      if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password || target.search || target.hash) {
        throw new Error('Enter a GitLab HTTP or HTTPS server URL without credentials, query parameters, or a fragment.');
      }
      target.pathname = `${target.pathname.replace(/\/+$/, '')}${page}`;
      target.search = new URLSearchParams({ name: 'Shifting', scopes: 'api' }).toString();
      await window.bridge.openInAppBrowser(target.href);
    } catch (failure) { setError(errorMessage(failure)); }
  };
  return <form className="hosting-form" onSubmit={event => {
    event.preventDefault();
    void connect(false);
  }}>
    <label>GitLab server<input aria-label="GitLab server" type="url" required value={url} disabled={busy !== null || server !== undefined}
      onChange={event => setUrl(event.target.value)} placeholder="https://gitlab.example.com" /></label>
    <section className="hosting-cli-setup" aria-label="GitLab sign-in setup">
      <h2>Browser sign-in</h2>
      {cliStatus === null && (unchecked === null ? <Loading className="p-0">Checking…</Loading>
        : <Failure line className="px-0" title="Couldn’t look for the GitLab CLI" why={unchecked} onRetry={checkCli} />)}
      {cliStatus !== null && (cliStatus.ready || cliStatus.homebrewAvailable) &&
        <Button type="button" className="setw-btn-primary" pending={busy === 'install' || busy === 'cli'} disabled={busy === 'token'} onClick={() => { void connect(true); }}>
          {cliStatus.ready ? 'Sign in with GitLab' : 'Install and sign in'}
        </Button>
      }
      {/* Either takes minutes, and the second one waits for the person. */}
      {(busy === 'install' || busy === 'cli') && <Loading className="p-0">{busy === 'install' ? 'Installing GitLab CLI…' : 'Waiting for GitLab…'}</Loading>}
      {cliStatus !== null && !cliStatus.ready && !cliStatus.homebrewAvailable && <>
        <p>Install Homebrew first, then check again. You can also connect with a personal access token below.</p>
        <Button variant="outline" type="button" className="setw-btn" disabled={busy !== null} onClick={() => {
          void window.bridge.openInAppBrowser('https://brew.sh').catch(failure => setError(errorMessage(failure)));
        }}>Open Homebrew setup</Button>
      </>}
      {cliStatus !== null && <WaitButton variant="link" className="h-auto p-1" busy={busy !== null} onClick={() => { setError(null); return checkCli(); }}>Check again</WaitButton>}
    </section>
    <label>Or use a personal access token<input aria-label="GitLab personal access token" type="password" required value={token} disabled={busy !== null}
      autoComplete="off" spellCheck={false} onChange={event => setToken(event.target.value)} /></label>
    <button type="button" className="setw-link" disabled={busy !== null} onClick={() => { void openTokenPage('/-/user_settings/personal_access_tokens'); }}>
      Create access token</button>
    {/* GitLab.com always runs the newest release, so only a company server can still have the old page. */}
    {url.trim().replace(/\/+$/, '').toLowerCase() !== 'https://gitlab.com' &&
      <button type="button" className="setw-link" disabled={busy !== null} onClick={() => { void openTokenPage('/-/profile/personal_access_tokens'); }}>
        Page not found? Open the older token page</button>}
    <p>The shortcut preselects the required <code>api</code> permission. If your server does not preselect it, select it before generating the token.
      The token is stored encrypted on this Mac.</p>
    {error !== null && <ErrorDetails message={error} className="setw-error" />}
    <Button variant="outline" type="submit" className="setw-btn" pending={busy === 'token'} disabled={busy !== 'token' && (busy !== null || token.trim() === '')}>Connect GitLab</Button>
  </form>;
}

/** GitHub accounts connect with a token on the workspace's server; the app's main sign-in stays in Integrations → GitHub. */
function GitHubConnectionForm({ server, onConnected }: { server: HostingServerDto; onConnected: (account: HostingConnectionDto) => void }) {
  const [token, setToken] = useState('');
  const { busy, error, run } = useAsyncAction();
  return <form className="hosting-form" onSubmit={event => {
    event.preventDefault();
    const { provider, webBaseUrl, apiBaseUrl } = server;
    void run(async () => {
      const account = await window.bridge.connectHostingAccount({ provider, webBaseUrl, apiBaseUrl, token: token.trim() });
      setToken('');
      onConnected(account);
    });
  }}>
    <label>GitHub personal access token<input aria-label="GitHub personal access token" type="password" required value={token} disabled={busy}
      autoComplete="off" spellCheck={false} onChange={event => setToken(event.target.value)} /></label>
    <p>The token is stored encrypted on this Mac.</p>
    {error !== null && <ErrorDetails message={error} className="setw-error" />}
    <Button variant="outline" type="submit" className="setw-btn" pending={busy} disabled={token.trim() === ''}>Connect GitHub</Button>
  </form>;
}

export function GitLabPermissions({ permissions }: { permissions: HostingPermissionsDto | null }) {
  if (permissions === null) return <p>Permissions have not been checked.</p>;
  const label = { VERIFIED: 'Permissions verified', MISSING: 'Missing permissions', UNAVAILABLE: 'Permissions unavailable' }[permissions.status];
  return <div className="hosting-permissions" role={permissions.status === 'MISSING' ? 'alert' : 'status'}>
    <strong>{label}</strong>
    {permissions.scopes.length > 0 && <p>Granted scopes: <code>{permissions.scopes.join(', ')}</code></p>}
    <p>{permissions.detail}</p>
  </div>;
}

export function clearGitLabPermissions(accounts: HostingConnectionDto[], server: HostingServerDto): HostingConnectionDto[] {
  return accounts.map(account => account.instance.provider === server.provider && account.instance.webBaseUrl === server.webBaseUrl
    && account.instance.apiBaseUrl === server.apiBaseUrl ? { ...account, permissions: null } : account);
}

function AccountSelect({ name, selected, choices, disabled, onSelect }: {
  name: string;
  selected?: number;
  choices: HostingConnectionDto[];
  disabled: boolean;
  onSelect: (account: HostingConnectionDto) => void | Promise<void>;
}) {
  const [shown, change] = useSetting(selected, id => {
    const account = choices.find(row => row.account.id === id);
    return account && onSelect(account);
  });
  return <select aria-label={`${name} account`} value={shown ?? ''} disabled={disabled} onChange={event => change(Number(event.target.value))}>
    <option value="" disabled>Choose an account</option>
    {choices.map(account => <option key={account.account.id} value={account.account.id} disabled={!account.connected}>
      {account.account.login} · {account.instance.webBaseUrl}{account.connected ? '' : ' · disconnected'}
    </option>)}
  </select>;
}

export default function GitLabAccounts({ selected, server, onSelect, autoSelectFirst = false, disabled = false }: {
  selected?: number;
  server?: HostingServerDto;
  autoSelectFirst?: boolean;
  disabled?: boolean;
  onSelect: (account: HostingConnectionDto) => void | Promise<void>;
}) {
  const [accounts, setAccounts] = useState<HostingConnectionDto[]>([]);
  const [adding, setAdding] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  // Without a server this is GitLab onboarding, which picks the server in its form.
  const provider = server?.provider ?? 'GITLAB';
  const name = providerName({ provider });
  const read = useCallback(() => window.bridge.listHostingAccounts().then(rows => { setAccounts(rows); setLoading(false); }, failure => setUnread(errorMessage(failure))), []);
  useEffect(() => { void read(); }, [read]);
  useEffect(() => {
    if (!autoSelectFirst || selected !== undefined) return;
    const first = accounts.find(account => account.connected && account.instance.provider === provider && (server === undefined
      || account.instance.webBaseUrl === server.webBaseUrl && account.instance.apiBaseUrl === server.apiBaseUrl));
    if (first) void Promise.resolve(onSelect(first)).catch(failure => setError(errorMessage(failure)));
  }, [accounts, autoSelectFirst, selected, server, provider, onSelect]);
  const choices = accounts.filter(account => account.instance.provider === provider && (server === undefined
    || account.instance.webBaseUrl === server.webBaseUrl && account.instance.apiBaseUrl === server.apiBaseUrl));
  const permissions = choices.find(account => account.account.id === selected)?.permissions ?? null;
  const choose = async (account: HostingConnectionDto) => {
    setError(null);
    try { await onSelect(account); }
    catch (failure) { setError(errorMessage(failure)); }
  };
  const connected = (account: HostingConnectionDto) => {
    setAccounts(rows => [...rows.filter(row => row.account.id !== account.account.id), account]); setAdding(false); void choose(account);
  };
  return <div className="hosting-accounts">
    {loading ? unread === null ? <Loading className="px-0">Loading {name} accounts…</Loading> : <Failure line className="px-0" title={`Couldn’t load ${name} accounts`} why={unread} onRetry={read} /> : <>
      {choices.length > 0 && <SaveState>{({ mark, failure }) => <>
        <label>{name} account<AccountSelect name={name} selected={selected} choices={choices} disabled={disabled} onSelect={onSelect} />{mark}</label>
        {failure}
      </>}</SaveState>}
      {permissions !== null && <GitLabPermissions permissions={permissions} />}
      {(adding || choices.length === 0) ? provider === 'GITHUB' && server !== undefined ? <GitHubConnectionForm server={server} onConnected={connected} />
        : <GitLabConnectionForm server={server} onConnecting={target => setAccounts(rows => clearGitLabPermissions(rows, target))} onConnected={connected} />
        : <button type="button" className="setw-link" disabled={disabled} onClick={() => setAdding(true)}>Add or reconnect a {name} account</button>}
    </>}
    {error !== null && <ErrorDetails message={error} className="setw-error" />}
  </div>;
}
