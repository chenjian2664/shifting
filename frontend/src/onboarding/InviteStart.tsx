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
import { RemoteHostProvider, RemoteServerContents, useRemoteServer, type RemoteHost, type SignInGuide } from '@shifting/remote/renderer';
import { parseSignIn, type RemoteInviteWaiting } from '@shifting/remote/contracts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { EngineBar, engineStatus, useEngine } from '../GettingReady';
import { chatTold } from '../chat/chatStore';
import { keepFirstChat } from '../chat/firstChat';
import { chatRoute } from '../chat/model';
import { TurnOn } from '../chat/TurnOnChat';
import { errorMessage } from '../errorMessage';
import { remoteHost } from '../settings/RemoteServerPage';
import SetupShell from './SetupShell';

const STEPS = ['Sign in', 'Turn on chat'];

type Invite = NonNullable<ReturnType<typeof parseSignIn>>;

/** Here only what the sign-in hands back is taken: the invite itself stays until it's answered. */
function inviteHost(): RemoteHost {
  const host = remoteHost();
  return { ...host, openChats: () => undefined, bridge: { ...host.bridge, takeRemoteInvite: () => window.bridge.takeRemoteInvite(true) } };
}

/**
 * What the window shows before Shifting is set up, unless someone's invite to chat leads it: then the invite, from the moment its link
 * comes until it's answered or put off. `onChats` hears where to go once chat is on. Without it, as on a first start, Shifting starts
 * again by itself once it has what it runs on, and opens there.
 */
export default function InviteGate({ onChats, children }: { onChats?: (route: string) => void; children: ReactNode }) {
  const [host] = useState(inviteHost);
  const [waiting, setWaiting] = useState<RemoteInviteWaiting | null | undefined>(undefined);
  const [through, setThrough] = useState(false);
  useEffect(() => {
    // A window whose bridge knows of no invites (a test's, say) has none.
    const read = () => void Promise.resolve().then(() => window.bridge.remoteInviteWaiting()).then(setWaiting, () => setWaiting(null));
    read();
    return window.bridge.onRemoteInvite?.(read);
  }, []);
  if (through) return <AlmostThere />;
  if (waiting === undefined) return null;
  const invite = waiting === null || waiting.later ? null : parseSignIn(waiting.link);
  if (waiting === null || invite === null) return children;
  const leave = (later: boolean) => window.bridge.leaveRemoteInvite(later).catch(failure => console.warn('Unable to answer the invite', failure));
  return <RemoteHostProvider host={host}><InviteStart key={invite.host} invite={invite} clicked={waiting}
    onLater={() => { setWaiting({ ...waiting, later: true }); void leave(true); }}
    onChat={inviter => {
      const route = inviter === undefined ? '#/chats' : chatRoute(inviter);
      if (onChats === undefined) {
        keepFirstChat(route);
        setThrough(true);
      }
      void leave(false).then(() => onChats?.(route));
    }} /></RemoteHostProvider>;
}

/** The two steps from an invite to a chat with whoever sent it: signing in to their server, then turning chat on. */
function InviteStart({ invite: { host, code }, clicked, onLater, onChat }: {
  invite: Invite; clicked: RemoteInviteWaiting; onLater: () => void; onChat: (inviter: { id: number; login: string } | undefined) => void;
}) {
  const server = useRemoteServer();
  const { status, now, name, busy, retrying, act, error, invite: answer, usedInvite } = server;
  const heading = useRef<HTMLHeadingElement>(null);
  const joined = status?.state === 'connected' && status.host === host;
  const on = joined && status.chat === true;
  // The server forgets whose invite it was once the two have met.
  const inviter = useRef<{ id: number; login: string } | undefined>(undefined);
  if (joined && status.account?.invitedBy !== undefined) inviter.current = status.account.invitedBy;
  // Its link clicked once more, with chat on already, leads straight on.
  useEffect(() => { if (on) void chatTold().then(() => onChat(inviter.current)); }, [on, clicked]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each click, not at each drawing
  useEffect(() => { heading.current?.focus(); }, [joined]);
  const guide: SignInGuide = {
    code,
    start: (signIn, happened) => <>{happened !== null && <p className="setup-hint" role="status">{happened}</p>}
      <Button type="button" disabled={busy} onClick={signIn}>{happened === null ? 'Sign in' : 'Sign in again'}</Button></>,
    waiting: (openAgain, cancel) => <Waiting text="Waiting for your browser…">
      <Button type="button" variant="outline" size="sm" onClick={openAgain}>Open again</Button><Button type="button" variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
    </Waiting>,
  };
  // A connection that takes a moment, as opposed to a server that can't be reached.
  const connecting = status?.state === 'connecting' && status.nextTryAt === undefined && !retrying;
  return <SetupShell steps={STEPS} done={joined ? 1 : 0} low={<EngineLow />}
    footer={<button type="button" className="setup-text-button" onClick={onLater}>Set up all of Shifting first</button>}>
    {joined ? <TurnOn server={server} heading={heading} first />
      : <><header><h1 ref={heading} tabIndex={-1}>You’re invited to {host}</h1>
        <p>Sign in with Google or GitHub. Your browser opens for that, and it has your invite.</p></header>
        {error !== null && <div className="setup-error" role="alert">{error}</div>}
        <div className="setup-body invite-start">
          {status === undefined ? null : connecting ? <Waiting text="Connecting…" />
            : <div className="remote-page"><RemoteServerContents status={status} now={now} macName={name} busy={busy} retrying={retrying} act={act} invite={answer} usedInvite={usedInvite}
              signInServer={host} guide={guide} /></div>}
        </div></>}
  </SetupShell>;
}

function Waiting({ text, children }: { text: string; children?: ReactNode }) {
  return <div className="invite-start__waiting"><span role="status">{text}</span>{children}</div>;
}

/** Under the steps, while Shifting gets what it runs on. */
function EngineLow() {
  const engine = useEngine();
  if (engine.progress === null || engine.progress.state === 'ready') return null;
  return <><span>Getting Shifting ready</span><EngineBar engine={engine} status={engineStatus(engine.progress, null, 0)} /></>;
}

/** Chat is on before Shifting has what it runs on: it starts again by itself then, on the chat. */
function AlmostThere() {
  const engine = useEngine();
  return <SetupShell steps={STEPS} done={STEPS.length}>
    <header><h1>Almost there</h1><p>Shifting gets what it runs on, once. Then your chat opens by itself.</p></header>
    <div className="setup-body invite-start"><EngineBar engine={engine} status={engine.status} /></div>
  </SetupShell>;
}

/** The way in for someone who opened Shifting without their invite: its page opens it here, and so does its address. */
export function OpenInvite({ onBack }: { onBack: () => void }) {
  const [typed, setTyped] = useState('');
  const [wrong, setWrong] = useState<string | null>(null);
  const [server, setServer] = useState('shifting.example.com');
  useEffect(() => { void window.bridge.remoteSignInServer().then(known => { if (known !== null) setServer(known); }, () => undefined); }, []);
  const open = () => void window.bridge.pasteRemoteInvite(typed)
    .then(taken => setWrong(taken ? null : `That isn’t an invite. One looks like https://${server}/invite/K7PM-…`), failure => setWrong(errorMessage(failure)));
  return <SetupShell steps={STEPS} low={<span>Nothing is downloaded yet.</span>} footer={<button type="button" className="setup-text-button" onClick={onBack}>Back</button>}>
    <header><h1>Open your invite</h1><p>On the page your friend’s link opened, click Open Shifting. Or paste the link here.</p></header>
    <div className="setup-body invite-start">
      <form className="invite-start__paste" noValidate onSubmit={event => { event.preventDefault(); open(); }}>
        <input autoFocus className="sh-input" aria-label="Invite link" aria-invalid={wrong !== null} placeholder={`https://${server}/invite/…`} spellCheck={false} autoCapitalize="off" autoCorrect="off"
          value={typed} onChange={event => { setTyped(event.target.value); setWrong(null); }} />
        <Button type="submit" variant="outline">Continue</Button>
      </form>
      {wrong !== null && <p className="setup-wrong" role="alert">{wrong}</p>}
    </div>
  </SetupShell>;
}
