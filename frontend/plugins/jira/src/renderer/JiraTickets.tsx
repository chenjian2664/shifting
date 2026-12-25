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

import { Button, Failure, WaitButton } from '@shifting/ui/slate';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { relativeTime } from '@shifting/ui/relativeTime';
import CopyLinkButton from '@shifting/ui/CopyLinkButton';
import { anyJiraConnected, notifyJiraChanged, type JiraConnection, type JiraIssue } from '../contracts';
import { JiraActivity } from './JiraActivity';
import { JiraFields } from './JiraFields';
import { JiraStatusButton } from './JiraStatusButton';
import { useJiraHost } from './host';
import JiraIcon from './JiraIcon';
import { message } from './parts';
import { useJiraTicket } from './ticketStore';
import { useJiraSignIn } from './useJiraSignIn';
import type { JiraTickets } from './useJiraTickets';
import './jira.css';

/** Why the details of a ticket, or what changed on it since, could not be read. What is known of it stays. */
export function JiraUnread({ ticket: { detail, error, store, location }, className }: { ticket: ReturnType<typeof useJiraTicket>; className?: string }) {
  return error !== null && <Failure line className={className} title={detail === null ? 'Couldn’t load the ticket’s details' : 'Couldn’t refresh this ticket'} why={error} onRetry={() => store.read(location, 'again')} />;
}

/**
 * A ticket beside the list: what the list knows shows at once, and the rest joins it when Jira answers.
 *
 * @param action its next step and task, beside the status
 * @param answering changes each time the viewer asked to reply, which puts the caret in the comment box
 * @param children its pull requests
 */
export function JiraTicketPanel({ issue: listed, disabled = false, action, answering, children }: { issue: JiraIssue; disabled?: boolean; action: ReactNode; answering: number; children: ReactNode }) {
  const { Markdown } = useJiraHost();
  const { connectionId, cloudId, id: issueId } = listed;
  const at = useMemo(() => ({ connectionId, cloudId, issueId }), [connectionId, cloudId, issueId]);
  const ticket = useJiraTicket(at);
  const { detail, lookedAt, store } = ticket;
  const issue = store.issue(listed);
  const box = useRef<HTMLTextAreaElement>(null);
  const ready = detail !== null;
  useEffect(() => { void store.look(at); }, [at, store]);
  useEffect(() => { if (answering > 0) box.current?.focus(); }, [answering]);
  // What Jira tells later pushes the box down.
  useEffect(() => { if (document.activeElement === box.current) box.current?.scrollIntoView({ block: 'nearest' }); }, [answering, ready]);
  return <div className="jira-beside">
    <div className="jira-beside__bar"><JiraStatusButton boxed issue={issue} disabled={disabled} />{action}</div>
    {detail !== null && detail.error !== null && <p className="jira-beside__error" role="alert">{detail.error}</p>}
    <JiraUnread ticket={ticket} className="px-0" />
    {issue.body.trim() !== '' && <div className="jira-beside__body"><Markdown body={issue.body} /></div>}
    {children}
    <JiraFields at={at} issue={issue} lookedAt={lookedAt} disabled={disabled} />
    <JiraActivity at={at} disabled={disabled} lookedAt={lookedAt} inputRef={box} />
  </div>;
}

/** Jira before it can list anything: not connected, or waiting for the browser to finish the sign-in. Null once an account has tickets to show. */
export function JiraConnect({ connections, onHide }: { connections: JiraConnection[]; onHide: () => void }) {
  const host = useJiraHost();
  const [started, setStarted] = useState<JiraConnection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = connections.find(value => value.state === 'pending') ?? started;
  const changed = useCallback((value: JiraConnection) => { setStarted(value.state === 'pending' ? value : null); if (value.state !== 'pending') notifyJiraChanged(); }, []);
  const signIn = useJiraSignIn(pending, changed);
  const attempt = async (act: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await act(); }
    catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  };
  const connect = () => attempt(async () => {
    // Without a browser sign-in set up, Settings has the token form.
    if (!(await host.bridge.getJiraConfig()).configured) { window.location.hash = host.settingsUrl; return; }
    const value = await host.bridge.connectJira();
    setStarted(value);
    if (value.authorizationUrl !== null) await host.openExternal(value.authorizationUrl);
  });
  const said = error ?? signIn.error ?? pending?.error ?? null;
  return <div className="jira-start">
    <span className="jira-start__mark"><JiraIcon size={20} /></span>
    {pending === null ? <><h2>See your Jira tickets here</h2>
      <p>Tickets assigned to you join your pull requests in one list, and you can start a task from any of them. Nothing changes in Jira until you press a button.</p>
      <div><WaitButton onClick={connect}>Connect Jira</WaitButton>
        <Button variant="outline" type="button" disabled={busy} onClick={() => { window.location.hash = host.settingsUrl; }}>Use an API token</Button>
        <Button variant="ghost" type="button" disabled={busy} onClick={onHide}>Hide this tab</Button></div></>
      : <><h2>Finish signing in to Jira</h2>
        <p>{signIn.paused ? 'Finish in the browser, then check here.' : 'The sign-in page is open in the browser. Your tickets show here once it is done.'}</p>
        {pending.pairingCode !== null && <p className="jira-start__code">Code <strong>{pending.pairingCode}</strong><CopyLinkButton value={pending.pairingCode} label="pairing code" /></p>}
        <div>{signIn.paused && <WaitButton busy={busy} onClick={signIn.check}>Check now</WaitButton>}
          {pending.authorizationUrl !== null && <Button variant="outline" type="button" disabled={busy} onClick={() => { void host.openExternal(pending.authorizationUrl ?? ''); }}>Open the page again</Button>}
          <WaitButton variant="ghost" busy={signIn.checking} onClick={() => attempt(async () => { await host.bridge.disconnectJira(pending.id); setStarted(null); notifyJiraChanged(); })}>Cancel</WaitButton></div></>}
    {said !== null && <p className="jira-beside__error" role="alert">{said}</p>}
  </div>;
}

/** Jira stopped answering for this account: the last tickets stay, and nothing can be written until it is signed in again. */
export function JiraSignedOut({ tickets }: { tickets: JiraTickets }) {
  const host = useJiraHost();
  const [started, setStarted] = useState<JiraConnection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { connection, fetchedAt } = tickets;
  const pending = started ?? (connection?.state === 'pending' ? connection : null);
  const signIn = useJiraSignIn(pending, useCallback((value: JiraConnection) => { if (value.state !== 'pending') { setStarted(null); notifyJiraChanged(); } }, []));
  if (connection === null || connection.state === 'connected') return null;
  const again = async () => {
    setError(null);
    if (connection.authType === 'api_token') { window.location.hash = host.settingsUrl; return; }
    try {
      const value = pending ?? await host.bridge.reconnectJira(connection.id);
      setStarted(value);
      if (value.authorizationUrl !== null) await host.openExternal(value.authorizationUrl);
    }
    catch (cause) { setError(message(cause)); }
  };
  const from = fetchedAt === null ? '' : ` Tickets are from ${relativeTime(fetchedAt)}.`;
  return <div className="jira-out" role="status"><TriangleAlert size={16} aria-hidden="true" />
    <span>{error ?? signIn.error ?? `${pending === null ? connection.authType === 'api_token' ? 'Jira no longer takes this API token.' : 'Jira signed you out.' : 'Finish signing in to Jira in the browser.'}${from}`}</span>
    <WaitButton variant="outline" size="sm" onClick={again}>{pending !== null ? 'Open the page again' : connection.authType === 'api_token' ? 'Replace the token' : 'Sign in again'}</WaitButton></div>;
}

/** Whether an account has a site to list tickets from, signed in or not. */
export const jiraHasTickets = (connections: JiraConnection[]): boolean => anyJiraConnected(connections) || connections.some(value => value.state !== 'pending' && value.sites.length > 0);
