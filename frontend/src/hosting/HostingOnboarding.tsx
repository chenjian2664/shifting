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
import { Button, WaitButton } from '@shifting/ui/slate';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isClientWindow, keptOn } from '../clientWindow';
import CommandToRun from '../onboarding/CommandToRun';
import { openWebPage } from '../openWebPage';
import { HostMark } from '../RepoAvatar';
import { SettingsCard, SettingsRow, StatusDot } from '../settings/primitives';
import type { HostingConnectionDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import GitLabAccounts from './GitLabAccounts';

/** Only fine-grained tokens carry a repo-selection ceiling. Classic ones are
 *  `ghp_` or, pre-2021, bare 40-hex; gh's is `gho_` — none of those warrant
 *  the warning, so this prefix is the whole test. */
const FINE_GRAINED_PREFIX = 'github_pat_';
const NEW_TOKEN = 'https://github.com/settings/tokens/new?description=Shifting&scopes=repo,read:user';

/** The accounts code comes from, each in its row. `onSaved` hears of every sign-in; its button waits for the answer too. */
export default function HostingOnboarding({ onSaved }: { onSaved: () => unknown }) {
  return <>
    <SettingsCard><GitHub onSaved={onSaved} /><GitLab onSaved={onSaved} /></SettingsCard>
    <p className="setup-hint">Logins and tokens are stored encrypted on {keptOn()}.</p>
  </>;
}

const SignedIn = ({ login }: { login?: string }) => <span className="setw-status"><StatusDot tone="ok" /><span>{login === undefined ? 'Connected' : `Signed in as ${login}`}</span></span>;

function GitHub({ onSaved }: { onSaved: () => unknown }) {
  // In a Cloud host's window the token goes to the host, which signs in to GitHub on the server.
  const client = isClientWindow();
  /** Who is signed in, by name once that is known. */
  const [account, setAccount] = useState<{ login?: string } | null>(null);
  const [changing, setChanging] = useState(false);
  const [withToken, setWithToken] = useState(false);
  // null until the probe answers: the advice for a Mac without gh would flash at everybody who has it.
  const [cli, setCli] = useState<boolean | null>(null);
  const { busy, error, setError, run } = useAsyncAction();
  const live = useRef(true);
  const look = useCallback(async () => {
    // A failed probe means "the sidecar hasn't answered yet", not "gh is missing", so it is asked again before anything is said about gh.
    for (let attempt = 0; attempt < 5 && live.current; attempt++) {
      try { const { available } = await window.bridge.getGitHubCliAvailable(); setCli(available); return; }
      catch { await new Promise(resolve => { setTimeout(resolve, 1_000); }); }
    }
    setCli(false);
  }, []);
  const name = useCallback(() => window.bridge.getUserProfile().then(({ login }) => setAccount(now => now && { login }), () => { /* it stays without a name */ }), []);
  useEffect(() => {
    live.current = true;
    void look();
    void window.bridge.hasPat().then(has => { if (has) { setAccount({}); void name(); } }).catch(() => { /* its row then asks for it */ });
    return () => { live.current = false; };
  }, [look, name]);
  const signedIn = (login?: string) => {
    setAccount({ login }); setChanging(false); setWithToken(false);
    if (login === undefined) void name();
    return onSaved();
  };
  const asks = account === null || changing;
  return <>
    <SettingsRow icon={<HostMark gitlab={false} size={24} />} title="GitHub" subtitle={!asks ? <SignedIn {...account} /> : cli === null ? 'Looking for the GitHub CLI…'
      : cli ? 'Uses the login your GitHub CLI has' : 'With a token, or a GitHub CLI login'}>
      {asks ? <>
        {changing && <Button type="button" variant="ghost" disabled={busy} onClick={() => { setChanging(false); setWithToken(false); setError(null); }}>Cancel</Button>}
        <Button type="button" variant={cli === false && !withToken ? 'default' : 'ghost'} aria-expanded={withToken} disabled={busy} onClick={() => setWithToken(open => !open)}>Use a token</Button>
        {cli === true && <Button type="button" variant={withToken ? 'outline' : 'default'} pending={busy}
          onClick={() => { void run(async () => { await signedIn((await window.bridge.importGitHubCliToken()).login); }); }}>Use GitHub CLI login</Button>}
      </> : <Button type="button" variant="ghost" onClick={() => setChanging(true)}>Use another account</Button>}
    </SettingsRow>
    {asks && error !== null && <div className="setup-fold">
      <p className="setup-wrong" role="alert">{error}</p>
      {/* gh's own message says to run this, but it can't be run for them: it is interactive and needs a terminal. */}
      <CommandToRun command="gh auth login" />
      <p className="setup-hint">Run it in a terminal, then press the button again.</p>
    </div>}
    {asks && !client && cli === false && !withToken && <div className="setup-fold">
      <p className="setup-hint">With the GitHub CLI you need no token. Install it, sign in, then check again.</p>
      <CommandToRun command="brew install gh && gh auth login" />
      <WaitButton variant="link" className="h-auto p-0 justify-self-start" onClick={look}>Check again</WaitButton>
    </div>}
    <GitHubToken open={asks && withToken} client={client} onSaved={() => signedIn()} />
  </>;
}

/** GitHub shows a token only once, so what was typed stays while its form is folded or another step shows, until GitHub has taken it. */
function GitHubToken({ open, client, onSaved }: { open: boolean; client: boolean; onSaved: () => unknown }) {
  const [token, setToken] = useState('');
  const { busy, error, setError, run } = useAsyncAction();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) field.current?.focus(); }, [open]);
  return <form className="setup-fold" hidden={!open} onSubmit={event => {
    event.preventDefault();
    void run(async () => {
      if (!await window.bridge.savePat(token.trim())) throw new Error('GitHub didn’t take this token. Check its permissions and try again.');
      setToken('');
      await onSaved();
    });
  }}>
    <label>GitHub personal access token<input ref={field} type="password" className="setw-input setw-mono" placeholder="ghp_…" value={token} autoComplete="off" spellCheck={false}
      onChange={event => { setToken(event.target.value); setError(null); }} /></label>
    <p className="setup-hint">A classic token with <code>repo</code> and <code>read:user</code>. <button type="button" className="setw-link"
      onClick={() => { void openWebPage(NEW_TOKEN).catch(failure => setError(String(failure))); }}>Create a token</button></p>
    {client && <p className="setup-hint">Or on your server: <code>docker compose exec host shifting-host sign-in github</code></p>}
    {token.trim().startsWith(FINE_GRAINED_PREFIX) && <p className="setup-warning">That’s a fine-grained token. It only reaches the repositories it was made for, so forking
      or opening issues on anyone else’s fails, even on public ones. A classic token, or a GitHub CLI login, can do both.</p>}
    {error !== null && <p className="setup-wrong" role="alert">{error}</p>}
    <Button type="submit" className="justify-self-start" pending={busy} disabled={token.trim() === ''}>Connect with token</Button>
  </form>;
}

function GitLab({ onSaved }: { onSaved: () => unknown }) {
  const [account, setAccount] = useState<HostingConnectionDto>();
  const [open, setOpen] = useState(false);
  const choose = useCallback((next: HostingConnectionDto) => {
    setAccount(next);
    setOpen(next.permissions?.status === 'MISSING');
    void onSaved();
  }, [onSaved]);
  return <>
    <SettingsRow icon={<HostMark gitlab size={24} />} title="GitLab" subtitle={account ? <SignedIn login={account.account.login} /> : 'GitLab.com or your company’s server'}>
      <Button type="button" variant={account ? 'ghost' : 'outline'} aria-expanded={open} onClick={() => setOpen(now => !now)}>{account ? 'Change' : 'Connect'}</Button>
    </SettingsRow>
    {/* Hidden, not unmounted: a sign-in still waiting for the browser lands in its account list. */}
    <div className="setup-fold" hidden={!open}><GitLabAccounts selected={account?.account.id} autoSelectFirst onSelect={choose} /></div>
  </>;
}
