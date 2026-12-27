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
import { AccountRow, AddAction, MoreMenu, SettingsCard, SettingsRow } from '@shifting/ui/settings';
import { Button, Failure, Loading, Spinner, WaitButton } from '@shifting/ui/slate';
import { Ban, ChevronRight, Plug, Plus, RefreshCw, Trash2, Wrench, X, XCircle } from 'lucide-react';
import { useState } from 'react';
import { CONNECTOR_STEPS, type GoogleAccount, type GoogleSignIn } from '../contracts';
import { useGoogleHost } from './host';
import PersonMark from './PersonMark';
import { useGoogle } from './useGoogle';

const FOLDED_LINES = 4;
const ADMIN = /admin_policy|administrator/i;

/** Settings → Integrations → Google Workspace: the connector and the accounts signed in through it. */
export default function GoogleSettings() {
  const { bridge, ConfirmDialog, mcpSettingsUrl } = useGoogleHost();
  const { status, error, setError, loadError, busy, act, reload } = useGoogle(bridge);
  const [removing, setRemoving] = useState<GoogleAccount | null>(null);
  const [allLines, setAllLines] = useState(false);
  if (status === null) {
    return <div className="setw-page">
      <h1>Google Workspace</h1>
      {loadError
        ? <Failure title="Couldn’t load your Google accounts" why={loadError} onRetry={reload} />
        : <Loading>Loading your Google accounts…</Loading>}
    </div>;
  }
  const { connector, accounts, signIn } = status;
  const ready = connector.state === 'READY';
  const signingIn = signIn !== null && (signIn.state === 'CHECKING' || signIn.state === 'WAITING');
  const failureLines = connector.failure?.split('\n') ?? [];
  const cancel = <WaitButton variant="outline" className="setw-btn" onClick={() => act(bridge.cancelGoogleSignIn)}>Cancel</WaitButton>;
  const waiting = <span className="setw-link-note"><Spinner />Waiting for Google in your browser</span>;
  const install = () => act(bridge.installGoogleConnector);
  return <div className="setw-page">
    <h1>Google Workspace</h1>
    {error && <div className="setw-error" role="alert">{error}</div>}

    <h2 className="setw-section">Connector</h2>
    <SettingsCard>
      <SettingsRow title="Google Workspace connector"
        icon={<span className={`setw-tile${connector.state === 'FAILED' ? ' is-bad' : ''}`}>
          {connector.state === 'INSTALLING' ? <Spinner size={16} /> : connector.state === 'FAILED' ? <XCircle size={16} aria-hidden="true" /> : <Plug size={16} aria-hidden="true" />}
        </span>}
        subtitle={connector.state === 'INSTALLING' ? <span className="gw-progress">
          <span className="gw-bar" role="progressbar" aria-label="Installing" aria-valuemin={0} aria-valuemax={CONNECTOR_STEPS.length} aria-valuenow={connector.step}>
            <span style={{ width: `${Math.round(connector.step / CONNECTOR_STEPS.length * 100)}%` }} />
          </span>
          {CONNECTOR_STEPS[connector.step - 1] ?? CONNECTOR_STEPS[0]} · {Math.max(connector.step, 1)} of {CONNECTOR_STEPS.length}
        </span> : ready ? 'Installed' : connector.state === 'MISSING' ? 'Needed for Gmail and Calendar here, and for agents' : 'Install failed'}>
        {ready && <MoreMenu label="More for the connector" busy={busy} items={[{ label: 'Repair', icon: <Wrench aria-hidden="true" />, run: install }]} />}
        {connector.state === 'MISSING' && <WaitButton busy={busy} onClick={install}>Install</WaitButton>}
        {connector.state === 'FAILED' && <WaitButton variant="outline" className="setw-btn" busy={busy} onClick={install}><RefreshCw aria-hidden="true" />Retry</WaitButton>}
      </SettingsRow>
      {connector.state === 'FAILED' && connector.failure && <div className="gw-failure">
        <pre className={allLines ? '' : 'is-folded'}>{connector.failure}</pre>
        {failureLines.length > FOLDED_LINES && <button type="button" className="gw-fold" aria-expanded={allLines} onClick={() => setAllLines(value => !value)}>
          <ChevronRight aria-hidden="true" /><span>{allLines ? 'Show less' : `Show all ${failureLines.length} lines`}</span>
        </button>}
      </div>}
    </SettingsCard>

    {(ready || accounts.length > 0) && <>
      <h2 className="setw-section">Accounts</h2>
      <SettingsCard footer={ready && (accounts.length > 0 || signIn !== null) ? <AddAction pictures label="Add an account" busy={busy} onClick={() => act(bridge.addGoogleAccount)} /> : undefined}>
        {accounts.length === 0 && signIn === null && <AccountRow picture={<PersonMark />} name="No Google account yet" whose="Add one to see its mail and calendar here.">
          <WaitButton busy={busy} onClick={() => act(bridge.addGoogleAccount)}><Plus aria-hidden="true" />Add account</WaitButton>
        </AccountRow>}
        {accounts.map(account => {
          const { profile, name, email, state, problem } = account, again = () => act(() => bridge.reconnectGoogleAccount(profile));
          if (signingIn && signIn?.profile === profile) return <AccountRow key={profile} picture={<PersonMark />} name={name || email} whose={waiting}>{cancel}</AccountRow>;
          return <AccountRow key={profile} picture={<PersonMark />} name={name || email} wrong={state === 'EXPIRED' ? 'Signed out' : state === 'BLOCKED' ? 'Blocked by Google' : null}
            whose={<>{email}{state === 'BLOCKED' && problem && <Refusal words={problem} />}</>}>
            {state === 'EXPIRED' && <WaitButton variant="outline" className="setw-btn" busy={busy} disabled={!ready} onClick={again}>Sign in</WaitButton>}
            <MoreMenu label={`More for ${email}`} busy={busy} items={[
              { label: 'Sign in again', icon: <RefreshCw aria-hidden="true" />, disabled: ready ? undefined : 'Install the connector first.', run: again },
              { label: 'Remove…', icon: <Trash2 aria-hidden="true" />, destructive: true, run: () => { setError(null); setRemoving(account); } },
            ]} />
          </AccountRow>;
        })}
        {signingIn && signIn?.profile === null && <SettingsRow icon={<span className="setw-tile"><Spinner size={16} /></span>}
          title={signIn.state === 'WAITING' ? 'Waiting for Google in your browser' : 'Opening Google sign-in'} subtitle="Pick the account there; this row turns into it.">{cancel}</SettingsRow>}
        {signIn && !signingIn && <SignInResult signIn={signIn} accounts={accounts} onDismiss={() => { void act(bridge.dismissGoogleSignIn); }} />}
      </SettingsCard>
    </>}

    {ready && accounts.length > 0 && <p className="setw-footnote">
      Agents can use Gmail, Calendar, Docs, Drive, Sheets, Slides and Chat through these accounts when you pick Google Workspace for a task.{' '}
      <a href={mcpSettingsUrl}>MCP servers</a>
    </p>}

    {removing && <ConfirmDialog title={`Remove ${removing.email}?`} confirmLabel="Yes, remove account" destructive pending={busy} error={error}
      onCancel={() => setRemoving(null)} onConfirm={() => { void act(() => bridge.removeGoogleAccount(removing.profile)).then(removed => { if (removed) setRemoving(null); }); }}>
      This clears its sign-in on this Mac. Its mail and calendars stay in Google.
    </ConfirmDialog>}
  </div>;
}

function Refusal({ words }: { words: string }) {
  return <>
    <blockquote className="gw-quote"><span className="gw-muted">Google:</span> {words}</blockquote>
    {ADMIN.test(words) && <div className="setw-row-sub">Only your Google Workspace admin can allow it.</div>}
  </>;
}

function SignInResult({ signIn, accounts, onDismiss }: { signIn: GoogleSignIn; accounts: GoogleAccount[]; onDismiss: () => void }) {
  const email = accounts.find(account => account.profile === signIn.profile)?.email;
  const refused = signIn.state === 'REFUSED';
  return <SettingsRow icon={<span className={`setw-tile ${refused ? 'is-warning' : 'is-bad'}`}>{refused ? <Ban size={16} aria-hidden="true" /> : <XCircle size={16} aria-hidden="true" />}</span>}
    title={<span role="status">{refused ? `Google refused the sign-in${email ? ` for ${email}` : ''}` : "The sign-in didn't finish"}</span>}
    subtitle={signIn.message && (refused ? <Refusal words={signIn.message} /> : signIn.message)}>
    <Button variant="ghost" size="icon-sm" type="button" className="gw-quiet" aria-label="Dismiss" title="Dismiss" onClick={onDismiss}><X aria-hidden="true" /></Button>
  </SettingsRow>;
}
