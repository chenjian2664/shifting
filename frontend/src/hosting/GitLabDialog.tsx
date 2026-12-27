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
import { Failure, Loading, WaitButton } from '@shifting/ui/slate';
import { useRef, useState } from 'react';
import { keptOn } from '../clientWindow';
import { Dialog, Segmented } from '../settings/primitives';
import type { HostingConnectionDto, HostingServerDto } from '../types';
import { host } from '../webAddress';
import { useGitLabSignIn } from './GitLabAccounts';

/** Adds a GitLab account, or signs one in again on its server. A sign-in that waits for the browser goes on after it is closed. */
export function GitLabDialog({ server, onConnecting, onConnected, onClose }: {
  server?: HostingServerDto;
  onConnecting?: (server: HostingServerDto) => void;
  onConnected: (account: HostingConnectionDto) => unknown;
  onClose: () => void;
}) {
  const [way, setWay] = useState<'browser' | 'token'>('browser');
  const { url, setUrl, token, setToken, busy, error, cliStatus, unchecked, checkCli, connect, openTokenPage, openHomebrew, olderTokenPage } = useGitLabSignIn({ server, onConnecting, onConnected });
  const address = useRef<HTMLInputElement>(null);
  const browser = way === 'browser', waiting = busy === 'install' || busy === 'cli';
  const canOpen = cliStatus !== null && (cliStatus.ready || cliStatus.homebrewAvailable);
  return <Dialog title={server === undefined ? 'Add GitLab account' : `Sign in to ${host(server.webBaseUrl)} again`}
    confirmLabel={!browser ? 'Connect' : cliStatus?.ready === false ? 'Install and sign in' : 'Sign in with GitLab'}
    pending={busy === 'token'} error={error} confirmDisabled={waiting || (browser ? !canOpen : token.trim() === '')}
    onConfirm={() => { if (address.current?.reportValidity() !== false) void connect(browser); }} onCancel={onClose}>
    <label className="setw-field-label" htmlFor="gitlab-server">Server</label>
    <input ref={address} id="gitlab-server" type="url" required value={url} disabled={busy !== null || server !== undefined} placeholder="https://gitlab.example.com" onChange={event => setUrl(event.target.value)} />
    <div className="setw-field-label">Sign in with</div>
    <Segmented label="Sign in with" value={way} onChange={setWay}
      options={[{ value: 'browser', label: 'Browser', disabled: busy !== null }, { value: 'token', label: 'Access token', disabled: busy !== null }]} />
    {!browser ? <>
      <label className="setw-field-label" htmlFor="gitlab-token">Access token</label>
      <input id="gitlab-token" type="password" className="setw-mono" autoComplete="off" spellCheck={false} placeholder="glpat-…" value={token} disabled={busy !== null} onChange={event => setToken(event.target.value)} />
      <div className="setw-dialog-hint is-text">It needs the <code>api</code> permission, and is stored encrypted on {keptOn()}.{' '}
        <button type="button" className="setw-link" disabled={busy !== null} onClick={() => void openTokenPage('/-/user_settings/personal_access_tokens')}>Create one</button>
        {olderTokenPage && <>{' · '}<button type="button" className="setw-link" disabled={busy !== null} onClick={() => void openTokenPage('/-/profile/personal_access_tokens')}>On an older server</button></>}
      </div>
    </> : waiting ? <div className="setw-dialog-hint"><Loading className="inline p-0">{busy === 'install' ? 'Installing the GitLab CLI…' : 'Waiting for GitLab in your browser…'}</Loading></div>
      : unchecked !== null ? <Failure line className="px-0" title="Couldn’t look for the GitLab CLI" why={unchecked} onRetry={checkCli} />
        : cliStatus === null || canOpen ? <div className="setw-dialog-hint">{canOpen ? 'GitLab’s own page opens in your browser.' : 'Looking for the GitLab CLI…'}</div>
          : <div className="setw-dialog-hint is-text">This needs Homebrew, for the GitLab CLI. Or use an access token.{' '}
            <button type="button" className="setw-link" onClick={openHomebrew}>Get Homebrew</button>
            <WaitButton variant="link" size="xs" onClick={checkCli}>Check again</WaitButton></div>}
  </Dialog>;
}
