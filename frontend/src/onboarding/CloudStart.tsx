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
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Cloud, Laptop } from 'lucide-react';
import { RemoteHostProvider, RemoteServerContents, ServerUnread, signedOut, useRemoteServer, waitsForBrowser, type RemoteHost } from '@shifting/remote/renderer';
import { SERVICE_NAME } from '@shifting/remote/contracts';
import { WaitButton } from '@shifting/ui/slate';
import { chatTold, useChat } from '../chat/chatStore';
import { keepFirstChat } from '../chat/firstChat';
import { chatRoute } from '../chat/model';
import { TurnOn } from '../chat/TurnOnChat';
import { CloudAdds, turnOnGuide, Waiting } from '../CloudCard';
import { fromCloud } from '../cloudServer';
import { errorMessage } from '../errorMessage';
import GettingReady, { EngineBar, engineStatus, useEngine } from '../GettingReady';
import { remoteHost } from '../settings/RemoteServerPage';
import SetupShell, { QUIET } from './SetupShell';

type Answers = {
  /** Without the service, for now; its button waits for what this gives. */
  onWithout: () => unknown;
  /** It's on: where its person's chats open. */
  onChats: (route: string) => void;
};

/** Shifting's first start asks one thing: whether to turn the service on. Work runs on this Mac either way, which gets what it runs on meanwhile. */
export default function FirstStart() {
  const [next, setNext] = useState<'chats' | 'alone' | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const goOn = (to: 'chats' | 'alone') => window.bridge.chooseWork('mac').then(() => setNext(to), failure => setTrouble(errorMessage(failure)));
  if (next !== null) return next === 'chats' ? <AlmostThere /> : <GettingReady />;
  return <CloudStart trouble={trouble} onWithout={() => goOn('alone')} onChats={route => { keepFirstChat(route); void goOn('chats'); }} />;
}

/**
 * Until Shifting is set up, a link from the service's own pages asks it too, in front of what the window shows. `onChats` hears where to go
 * once it's on; without it, Shifting starts again there by itself.
 */
export function CloudGate({ onChats, children }: { onChats?: Answers['onChats']; children: ReactNode }) {
  const [shows, setShows] = useState<'question' | 'almost' | null>(null);
  useEffect(() => {
    // A window whose bridge knows of no links (a test's, say) has none. One a page behind this one waits for is its own.
    const look = () => void Promise.resolve().then(() => window.bridge.remoteInviteWaiting()).then(link => { if (fromCloud(link) && !waitsForBrowser()) setShows('question'); }).catch(() => undefined);
    look();
    return window.bridge.onRemoteInvite?.(look);
  }, []);
  if (shows === 'almost') return <AlmostThere />;
  if (shows === null) return children;
  return <CloudStart onWithout={() => setShows(null)} onChats={route => {
    setShows(onChats === undefined ? 'almost' : null);
    if (onChats === undefined) keepFirstChat(route);
    else onChats(route);
  }} />;
}

/** Only the service's links are for this page: one to a server of someone's own waits for its settings page. */
function cloudHost(): RemoteHost {
  const host = remoteHost();
  const { bridge } = host;
  return { ...host, bridge: { ...bridge, takeRemoteInvite: async () => {
    if (!fromCloud(await bridge.remoteInviteWaiting())) return null;
    // Another may have come in between, and is looked at as its own.
    const link = await bridge.takeRemoteInvite();
    return fromCloud(link) ? link : null;
  } } };
}

function CloudStart({ trouble = null, ...answers }: { trouble?: string | null } & Answers) {
  // Made once: the page reads the server again whenever its host changes.
  const [host] = useState(cloudHost);
  return <RemoteHostProvider host={host}><Question trouble={trouble} {...answers} /></RemoteHostProvider>;
}

function Question({ trouble, onWithout, onChats }: { trouble: string | null } & Answers) {
  const server = useRemoteServer();
  const { status, now, name, busy, retrying, act, error, invite, usedInvite, signInServer } = server;
  const engine = useEngine();
  const link = useChat(state => state.link);
  const friends = useChat(state => state.people?.friends);
  const heading = useRef<HTMLHeadingElement>(null);
  const joined = status?.state === 'connected';
  // Chat needs a name from GitHub, which its own page asks for: it opens that one, and any other that says why it can't start.
  const on = joined && status.chat === true && status.account?.connectsGitHub !== true;
  const open = on && (friends !== undefined || link === 'unsupported' || link === 'suspended' || link === 'connected' && status.account?.github === undefined);
  // Whoever gave this person their code is their one friend from the start.
  useEffect(() => { if (open) void chatTold().then(() => onChats(friends?.length === 1 ? chatRoute(friends[0].github) : '#/chats')); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- once it's on
  const connecting = on || server.connecting;
  const chats = joined && !connecting;
  const asks = connecting || status === null || status !== undefined && signedOut(status, signInServer) !== null;
  useEffect(() => { heading.current?.focus(); }, [chats, asks]);
  // This Mac may have signed in by then.
  const without = () => { if (status) void act.leave(); return onWithout(); };
  const cards = (next: ReactNode) => <div className="cloud-start">
    <section className="cloud-card" aria-label={`With ${SERVICE_NAME}`}><span className="setw-tile is-good"><Cloud size={16} strokeWidth={1.7} aria-hidden="true" /></span>
      <h2>With {SERVICE_NAME}</h2><CloudAdds>{next}</CloudAdds></section>
    <section className="cloud-card" aria-label="Only this Mac"><span className="setw-tile"><Laptop size={16} strokeWidth={1.7} aria-hidden="true" /></span>
      <h2>Only this Mac</h2><p>Your iPhone reaches it on the same Wi-Fi, and elsewhere through your iCloud in a few seconds.</p><p className="cloud-card__small">No account, and no Chats.</p>
      <div className="cloud-card__act"><WaitButton variant="outline" onClick={without}>Continue without it</WaitButton></div></section>
  </div>;
  const getting = engine.progress !== null && engine.progress.state !== 'ready';
  return <SetupShell low={getting ? <><span>Getting Shifting ready</span><EngineBar engine={engine} status={engineStatus(engine.progress, null, 0)} /></>
    : <><span>You can change this any time in Settings › {SERVICE_NAME}.</span>{engine.missing && <span>Either way Shifting gets its engine next, about 140 MB.</span>}</>}
    footer={chats ? <WaitButton variant="link" className={QUIET} onClick={onWithout}>Not now</WaitButton> : undefined}>
    {chats ? <TurnOn server={server} heading={heading} first /> : <>
      <header><h1 ref={heading} tabIndex={-1}>{asks || status === undefined ? `Turn on ${SERVICE_NAME}?` : `Turning on ${SERVICE_NAME}`}</h1>
        <p>Shifting runs on this Mac either way, with your code and your agents here.</p></header>
      {(trouble ?? error) !== null && <div className="setup-error" role="alert">{trouble ?? error}</div>}
      <div className="setup-body remote-page">{status === undefined ? <ServerUnread server={server}><WaitButton variant="ghost" size="sm" onClick={without}>Continue without it</WaitButton></ServerUnread>
        : connecting ? cards(<Waiting text="Connecting…" />)
        : <RemoteServerContents status={status} now={now} macName={name} busy={busy} error={error} retrying={retrying} act={act} invite={invite} usedInvite={usedInvite} signInServer={signInServer}
          guide={turnOnGuide(cards, busy, () => { window.bridge.parts.fetch('engine').catch(() => { /* its progress says why */ }); })} />}</div>
    </>}
  </SetupShell>;
}

/** The service is on before Shifting has what it runs on: it starts again by itself then, on the chat. */
function AlmostThere() {
  const engine = useEngine();
  return <SetupShell>
    <header><h1>Almost there</h1><p>Shifting gets what it runs on, once. Then your chat opens by itself.</p></header>
    <div className="setup-body almost-there"><EngineBar engine={engine} status={engine.status} /></div>
  </SetupShell>;
}
