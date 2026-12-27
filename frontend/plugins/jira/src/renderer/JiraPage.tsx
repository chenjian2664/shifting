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

import { AccountRow, AddAction, MoreMenu, SettingsCard } from '@shifting/ui/settings';
import { Button, Failure, Loading, SegmentedControl, Spinner, WaitButton } from '@shifting/ui/slate';
import CopyLinkButton from '@shifting/ui/CopyLinkButton';
import { ExternalLink, KeyRound, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { jiraAccountLabel, notifyJiraChanged, type JiraConnection, type JiraTokenRequest } from '../contracts';
import { useJiraHost } from './host';
import JiraIcon from './JiraIcon';
import { useJiraSignIn } from './useJiraSignIn';
import './jira-settings.css';

const message = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

const TOKENS = 'https://id.atlassian.com/manage-profile/security/api-tokens';
const SCOPES = ['read:jira-user', 'read:jira-work', 'write:jira-work', 'read:board-scope:jira-software', 'read:project:jira', 'read:sprint:jira-software', 'write:sprint:jira-software',
  'read:issue-details:jira', 'read:jql:jira'];
/** First letters of the first two names. */
const initials = (name: string) => name.trim().split(/\s+/).map(part => part[0]).filter(Boolean).slice(0, 2).join('');

export default function JiraPage() {
  const host = useJiraHost();
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [connections, setConnections] = useState<JiraConnection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Why the accounts, or the way to sign in, could not be read; it counts only until both are. */
  const [unread, setUnread] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The account another token is asked for, or a new one. */
  const [asking, setAsking] = useState<JiraConnection | 'new' | null>(null);
  const [removing, setRemoving] = useState<JiraConnection | null>(null);
  const live = useRef(true);
  const listRequest = useRef(0);
  const reloadConnections = useCallback(() => {
    const request = ++listRequest.current;
    return host.bridge.listJiraConnections().then(value => { if (live.current && request === listRequest.current) setConnections(value); }).catch(cause => { if (live.current && request === listRequest.current) setUnread(message(cause)); });
  }, [host.bridge]);
  const load = useCallback(() => Promise.all([
    host.bridge.getJiraConfig().then(value => { if (live.current) setConfigured(value.configured); }).catch(cause => { if (live.current) setUnread(message(cause)); }),
    reloadConnections(),
  ]), [reloadConnections, host.bridge]);
  useEffect(() => { live.current = true; void load(); return () => { live.current = false; }; }, [load]);
  const changed = useCallback((connection: JiraConnection, add = false) => {
    if (!live.current) return;
    setConnections(values => values?.some(value => value.id === connection.id) ? values.map(value => value.id === connection.id ? connection : value) : add ? [...(values ?? []), connection] : values);
    notifyJiraChanged();
    if (connection.state !== 'pending') void reloadConnections();
  }, [reloadConnections]);
  /** One change of the accounts at a time; it rejects when it was not made. */
  const step = async (change: () => Promise<void>) => {
    listRequest.current += 1; setBusy(true); setError(null);
    try { await change(); }
    finally { if (live.current) setBusy(false); }
  };
  const tell = (cause: unknown) => { if (live.current) setError(message(cause)); };
  /** Asks Atlassian for a sign-in, whose row then waits for the browser by itself; what asked for it may close. */
  const signIn = (id?: string) => step(async () => {
    const connection = id === undefined ? await host.bridge.connectJira() : await host.bridge.reconnectJira(id);
    if (!live.current) return;
    changed(connection, true);
    setAsking(null);
    if (connection.authorizationUrl) await host.openExternal(connection.authorizationUrl).catch(tell);
  });
  const saveToken = (request: JiraTokenRequest) => step(async () => {
    const connection = asking === 'new' || asking === null ? await host.bridge.connectJiraToken(request) : await host.bridge.replaceJiraToken(asking.id, request);
    if (live.current) { changed(connection, true); setAsking(null); }
  });
  const remove = (id: string) => step(async () => {
    await host.bridge.disconnectJira(id);
    if (!live.current) return;
    setRemoving(null);
    setConnections(values => values?.filter(value => value.id !== id) ?? []);
    void reloadConnections();
    notifyJiraChanged();
  });
  const ask = (connection: JiraConnection | 'new') => { setError(null); setAsking(connection); };
  return <div className="setw-page">
    <h1>Jira</h1>
    {error && <div className="setw-error" role="alert">{error}</div>}
    <div className="setw-section"><span className="setw-section-title">Accounts</span></div>
    {connections === null || configured === null ? <SettingsCard>{unread === null ? <Loading>Loading accounts…</Loading>
      : <Failure line title="Couldn’t load your Jira accounts" why={unread} onRetry={load} />}</SettingsCard>
      : <SettingsCard footer={connections.length === 0 ? undefined : <AddAction pictures label="Add an account" busy={busy} onClick={() => ask('new')} />}>
        {connections.length === 0 && <AccountRow picture={<span className="setw-tile"><JiraIcon size={16} /></span>} name="No Jira account yet" whose="Add one to see your sprint’s tickets and start work on them here.">
          <Button type="button" className="setw-btn-primary" onClick={() => ask('new')}>Add account</Button>
        </AccountRow>}
        {connections.map(connection => <JiraAccount key={connection.id} connection={connection} sites={connections.length > 1} busy={busy} onChanged={changed}
          onReconnect={() => connection.authType === 'api_token' ? ask(connection) : signIn(connection.id).catch(tell)} onRemove={() => setRemoving(connection)} />)}
      </SettingsCard>}
    {asking !== null && <AccountDialog key={asking === 'new' ? 'new' : asking.id} connection={asking === 'new' ? null : asking} busy={busy}
      onBrowser={configured && asking === 'new' ? () => signIn() : undefined} onSave={saveToken} onCancel={() => setAsking(null)} />}
    {removing !== null && <RemoveDialog name={removing.account?.displayName ?? 'this Jira account'} busy={busy} onRemove={() => remove(removing.id)} onCancel={() => setRemoving(null)} />}
    {connections !== null && <host.Sites sites={connections.flatMap(connection => connection.sites)} />}
    {connections !== null && connections.length > 0 && <p className="setw-footnote">Updates pause during your <a href={host.generalSettingsUrl}>quiet hours</a>.</p>}
  </div>;
}

/** Adds an account, on Atlassian’s own page or with an API token, or gives one that has a token another. */
function AccountDialog({ connection, busy, onBrowser, onSave, onCancel }: {
  connection: JiraConnection | null;
  busy: boolean;
  /** Absent where Shifting can’t sign in on Atlassian’s own page. */
  onBrowser?: () => Promise<void>;
  onSave: (request: JiraTokenRequest) => Promise<void>;
  onCancel: () => void;
}) {
  const host = useJiraHost();
  const id = useId();
  const [way, setWay] = useState<'browser' | 'token'>(onBrowser === undefined ? 'token' : 'browser');
  const [siteUrl, setSiteUrl] = useState(connection?.sites[0]?.url ?? '');
  const [email, setEmail] = useState(connection?.tokenEmail ?? '');
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const site = useRef<HTMLInputElement>(null), address = useRef<HTMLInputElement>(null);
  const browser = way === 'browser';
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const tell = (cause: unknown) => { if (mounted.current) setError(message(cause)); };
  const confirm = () => {
    if (!browser && ![site, address].every(field => field.current?.reportValidity() !== false)) return;
    setError(null);
    const request = { siteUrl: siteUrl.trim(), email: email.trim(), token: token.trim() };
    setToken('');
    void (browser ? onBrowser?.() : onSave(request))?.catch(tell);
  };
  return <host.Dialog title={connection ? 'Use another API token' : 'Add Jira account'} confirmLabel={browser ? 'Sign in with Jira' : connection ? 'Save' : 'Connect'} pending={busy} error={error}
    confirmDisabled={!browser && (!siteUrl.trim() || !email.trim() || !token.trim())} onConfirm={confirm} onCancel={onCancel}>
    {onBrowser !== undefined && <>
      <div className="setw-field-label">Sign in with</div>
      <SegmentedControl aria-label="Sign in with" value={way} onValueChange={setWay} options={[{ value: 'browser', label: 'Browser', disabled: busy }, { value: 'token', label: 'API token', disabled: busy }]} />
    </>}
    {browser ? <div className="setw-dialog-hint">Atlassian’s own page opens in your browser.</div> : <>
      <label className="setw-field-label" htmlFor={`${id}-site`}>Jira site</label>
      <input ref={site} id={`${id}-site`} type="url" placeholder="https://your-team.atlassian.net" pattern="https://[a-zA-Z0-9\-]+\.atlassian\.net/?" readOnly={connection !== null} disabled={busy} value={siteUrl}
        onChange={event => setSiteUrl(event.target.value)} />
      <label className="setw-field-label" htmlFor={`${id}-email`}>Email</label>
      <input ref={address} id={`${id}-email`} type="email" autoComplete="username" disabled={busy} value={email} onChange={event => setEmail(event.target.value)} />
      <label className="setw-field-label" htmlFor={`${id}-token`}>API token</label>
      <input id={`${id}-token`} className="setw-mono" type="password" autoComplete="new-password" spellCheck={false} disabled={busy} value={token} onChange={event => setToken(event.target.value)} />
      <div className="setw-dialog-hint is-text">Stored encrypted on this Mac. It does not renew itself.{' '}
        <button type="button" className="setw-link" onClick={() => { void host.openExternal(TOKENS).catch(tell); }}>Create one</button></div>
      <details className="jira-token-permissions setw-dialog-hint is-text"><summary>Permissions it needs</summary><ul>{SCOPES.map(scope => <li key={scope}><code>{scope}</code></li>)}</ul></details>
    </>}
  </host.Dialog>;
}

function RemoveDialog({ name, busy, onRemove, onCancel }: { name: string; busy: boolean; onRemove: () => Promise<void>; onCancel: () => void }) {
  const host = useJiraHost();
  const [error, setError] = useState<string | null>(null);
  return <host.Dialog title={`Remove ${name}?`} confirmLabel="Remove account" danger pending={busy} error={error} onCancel={onCancel}
    onConfirm={() => { setError(null); onRemove().catch((cause: unknown) => setError(message(cause))); }}>
    <p>Its tickets stop updating here. Tasks that began with one keep what they saved of it.</p>
  </host.Dialog>;
}

function JiraAccount({ connection, sites, busy, onChanged, onReconnect, onRemove }: {
  connection: JiraConnection;
  /** There are several accounts, so each says which sites are its own. */
  sites: boolean;
  busy: boolean;
  onChanged: (connection: JiraConnection) => void;
  onReconnect: () => unknown;
  onRemove: () => void;
}) {
  const host = useJiraHost();
  // A sign-in left open in the browser goes on being asked for as long as its row stands.
  const { error: unchecked, setError, paused, checking, check } = useJiraSignIn(connection, onChanged);
  const { account, authorizationUrl, pairingCode, tokenEmail } = connection, pending = connection.state === 'pending', token = connection.authType === 'api_token';
  const wrong = connection.error ?? unchecked ?? (connection.duplicateOf ? 'Already connected in another row' : !pending && connection.state !== 'connected' ? 'Needs a new sign-in' : null);
  const waiting = paused ? 'Finish signing in in your browser, then check here' : 'Waiting for the browser';
  return <>
    <AccountRow name={account?.displayName ?? (pending ? 'Signing in to Atlassian' : 'Jira account')} wrong={wrong?.replace(/\.$/, '')}
      picture={<span className="jira-account__avatar">{account && initials(account.displayName) || <JiraIcon size={16} />}</span>}
      whose={pending ? wrong === null ? <span className="setw-link-note">{!paused && <Spinner />}{waiting}</span> : waiting
        : [tokenEmail ?? account?.email, sites ? connection.sites.map(site => site.name).join(', ') : ''].filter(Boolean).join(' · ')}>
      {pending ? paused && <WaitButton variant="outline" className="setw-btn" busy={checking || busy} onClick={check}>Check</WaitButton>
        : connection.state !== 'connected' && <WaitButton variant="outline" className="setw-btn" busy={busy || checking} onClick={onReconnect}>{token ? 'New token…' : 'Sign in'}</WaitButton>}
      <MoreMenu label={`More for ${jiraAccountLabel(connection)}`} busy={busy || checking} items={[
        pending && authorizationUrl ? { label: 'Open the sign-in page', icon: <ExternalLink aria-hidden="true" />, run: () => { void host.openExternal(authorizationUrl).catch((cause: unknown) => setError(message(cause))); } }
          : { label: token ? 'Use another token…' : 'Sign in again', icon: token ? <KeyRound aria-hidden="true" /> : <RefreshCw aria-hidden="true" />, run: onReconnect },
        { label: 'Remove…', icon: <Trash2 aria-hidden="true" />, destructive: true, run: onRemove },
      ]} />
    </AccountRow>
    {pending && pairingCode && <div className="setw-row jira-account__pairing"><span>Enter this code on the sign-in page</span><strong>{pairingCode}</strong><CopyLinkButton value={pairingCode} label="pairing code" /></div>}
  </>;
}
