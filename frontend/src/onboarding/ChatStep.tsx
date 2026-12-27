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
import { RemoteHostProvider, RemoteServerContents, ServerUnread, useRemoteServer } from '@shifting/remote/renderer';
import { SERVICE_NAME } from '@shifting/remote/contracts';
import { MessagesSquare } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { chatHost, TurnOn } from '../chat/TurnOnChat';
import { CloudAdds, turnOnGuide, Waiting } from '../CloudCard';
import { SettingsCard, SettingsRow } from '../settings/primitives';

/** `offer` until its person starts to sign in; `moves` while it turns on by itself, which leaving the page would end. */
export type ChatPhase = 'offer' | 'signing-in' | 'moves' | 'on';

/** Chat, and the service it comes with. What the first start asks is asked here once more, quietly: everything else works without it. */
export default function ChatStep({ onPhase }: { onPhase: (phase: ChatPhase) => void }) {
  // Made once: the page reads the server again whenever its host changes.
  const [host] = useState(chatHost);
  return <RemoteHostProvider host={host}><Page onPhase={onPhase} /></RemoteHostProvider>;
}

function Page({ onPhase }: { onPhase: (phase: ChatPhase) => void }) {
  const server = useRemoteServer();
  const { status, now, name, busy, retrying, connecting, act, error, invite, usedInvite, signInServer } = server;
  const [started, setStarted] = useState(false);
  // Once it is on it stays so here, also while its connection is away for a moment.
  const login = useRef<string | null>(null);
  if (status?.state === 'connected' && status.chat === true && status.account?.connectsGitHub !== true) login.current = status.account?.github?.login ?? login.current ?? '';
  const on = login.current !== null;
  // In an account without chat, it asks who can message them.
  const asks = !on && !connecting && status?.state === 'connected';
  const phase = on ? 'on' : connecting ? 'moves' : asks || started ? 'signing-in' : 'offer';
  useEffect(() => { onPhase(phase); }, [phase, onPhase]);
  const heading = useRef<HTMLHeadingElement>(null);
  // The answer can come long after the press, so it takes the keyboard from nothing that has it by then.
  useEffect(() => { if (document.activeElement === document.body) heading.current?.focus(); }, [on, asks]);

  if (on) {
    return <>
      <header><h1 ref={heading} tabIndex={-1}>Chat is on</h1><p>Your chats are in the left column.</p></header>
      <div className="setup-body">
        <SettingsCard><SettingsRow icon={<MessagesSquare size={24} aria-hidden="true" />} title={login.current === '' ? 'People find you by your GitHub username' : `People find you as ${login.current}`}
          subtitle="Your Mac tells the server which public repositories you follow here, so people see what you share. It never names private ones." /></SettingsCard>
        <p className="setup-hint">Change who can message you in Settings › Chat.</p>
      </div>
    </>;
  }
  if (asks) return <TurnOn server={server} heading={heading} first />;
  const card = (next: ReactNode) => <section className="cloud-card setup-chat" aria-label={SERVICE_NAME}><CloudAdds>{next}</CloudAdds></section>;
  const guide = turnOnGuide(card, busy, () => setStarted(true), started ? 'default' : 'outline');
  return <>
    <header><h1 ref={heading} tabIndex={-1}>Chat with the people you work with</h1><p>It comes with {SERVICE_NAME}. Everything else in Shifting works without it.</p></header>
    {error !== null && <div className="setup-error" role="alert">{error}</div>}
    <div className="setup-body remote-page">{status === undefined ? <ServerUnread server={server} /> : connecting ? card(<Waiting text="Connecting…" />)
      : <RemoteServerContents status={status} now={now} macName={name} busy={busy} error={error} retrying={retrying} act={act} invite={invite} usedInvite={usedInvite} signInServer={signInServer}
        guide={{ ...guide, waiting: (again, cancel) => guide.waiting(again, () => { setStarted(false); cancel(); }) }} />}</div>
  </>;
}
