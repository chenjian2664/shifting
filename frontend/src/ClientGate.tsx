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
import { useState, type ReactNode } from 'react';
import { RemoteHostProvider, RemoteServerContents, ServerUnread, useRemoteServer, type RemoteHost } from '@shifting/remote/renderer';
import { pageName, type RemoteServerStatus } from '@shifting/remote/contracts';
import Avatar from './Avatar';
import { ClientHostContext } from './clientWindow';
import { knownCloud } from './cloudServer';
import SetupShell from './onboarding/SetupShell';
import Said, { copied } from './said';
import { Dialog } from './settings/primitives';
import { openChats } from './settings/RemoteServerPage';
import { RowMenu } from './WorkRowMenu';

const STEPS = ['Join your account', 'Approve this computer', 'Open your server'];

/** Where a client stands in joining, by its server's status: the step, and what the screen says about it. */
export function clientStep(status: RemoteServerStatus | null | undefined): { step: 0 | 1 | 2; heading: string; sub: string } {
  const join = { step: 0, heading: 'Use your own server from this computer',
    sub: 'Join it first. Its pull requests, tasks and settings open here; nothing runs on this computer.' } as const;
  if (status === undefined || status === null) return join;
  if (status.state === 'removed') return { ...join, sub: 'Someone removed this computer on one of your devices. Ask to join again, or use a new invite.' };
  const approve = { step: 1, heading: 'Approve it on one of your devices',
    sub: `On one of your Macs, open Settings › ${pageName(knownCloud())}, or open Shifting on your iPhone. The request shows there with the same six digits.` } as const;
  if (status.state === 'waiting') return approve;
  if (status.state === 'connecting' && status.joining !== null) return status.joining === 'ask' ? approve : join;
  if (status.state !== 'connected' && status.state !== 'connecting') return join;
  const waiting = { step: 2, heading: 'Waiting for your server' } as const;
  if (status.state === 'connecting') return { ...waiting, sub: 'It can’t be reached now. This window opens onto it once it can.' };
  const found = status.account?.devices.find(device => device.kind === 'host');
  return { ...waiting, sub: found === undefined
    ? 'Nothing there runs your tasks yet. Turn that on at your server, then approve it here. This window opens onto it by itself.'
    : `${found.name} is offline. This window opens onto it by itself once it’s back.` };
}

/** Until this computer is in your account and its Cloud host is on the server, the steps to get there; then the app, onto that host. */
function Gate({ children }: { children: ReactNode }) {
  const server = useRemoteServer();
  const { status, now, name, busy, retrying, act, error, invite, usedInvite } = server;
  const found = status?.state === 'connected' ? status.account?.devices.find(device => device.kind === 'host') : undefined;
  // Once open, it stays open while it's in the account, through the host's restarts and the server's: calls say the host is away.
  const [opened, setOpened] = useState<{ name: string; server: string } | null>(null);
  if (status !== undefined && status !== null && found?.online === true && (opened === null || opened.name !== found.name || opened.server !== status.host)) {
    setOpened({ name: found.name, server: status.host });
  }
  const inAccount = status === undefined || status?.state === 'connected' || status?.state === 'connecting' && status.joining === null;
  if (opened !== null && inAccount) {
    return <ClientHostContext.Provider value={{ ...opened, online: found?.online === true }}>{children}</ClientHostContext.Provider>;
  }
  const { step, heading, sub } = clientStep(status);
  return <SetupShell steps={STEPS} done={step} progress="Joining progress"
    low={<>This computer keeps only its keys, in its key store.<br />Your code and tasks stay on your server.</>}>
    <header><h1>{heading}</h1><p>{sub}</p></header>
    {error !== null && <div className="setup-error" role="alert">{error}</div>}
    <div className="setup-body">
      {status === undefined ? <ServerUnread server={server} />
        : <RemoteServerContents status={status} now={now} macName={name} busy={busy} error={error} retrying={retrying} act={act} invite={invite} usedInvite={usedInvite} />}
    </div>
    <Said />
  </SetupShell>;
}

/** A client of your account: it joins your server itself, then opens onto its Cloud host. */
export default function ClientGate({ children }: { children: ReactNode }) {
  // Made once: the page reads the server again whenever its host changes.
  const [host] = useState<RemoteHost>(() => ({
    bridge: window.bridge,
    service: knownCloud(),
    macName: () => window.bridge.computerName(),
    openExternal: url => window.bridge.openExternal(url),
    findGitHubUser: login => window.bridge.findGitHubUser(login),
    copied,
    openChats,
    Avatar,
    Dialog,
    RowMenu,
    client: true,
  }));
  return <RemoteHostProvider host={host}><Gate>{children}</Gate></RemoteHostProvider>;
}
