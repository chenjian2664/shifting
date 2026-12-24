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
import { useEffect, useState } from 'react';
import { Laptop, LockKeyhole, Smartphone } from 'lucide-react';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { nameOf } from '../cloudServer';
import { PinsPanel, SearchPanel } from './Beside';
import { useChat } from './chatStore';
import { BackToChats, BesideButtons, ChatPane } from './DirectChat';
import InThisChat from './InThisChat';
import { memoOf } from './model';
import { EmptyMemo, MemoTile } from './Notes';
import { useFindHere } from './search';
import { Talk } from './Talk';
import { useComing } from './useComing';

/** A long memo comes a page at a time, no faster than the server answers one person. */
const PAGE_MS = 300;

/** Your memo: what you keep for yourself, and nobody else can open. */
export default function MemoChat() {
  const memo = useChat(memoOf);
  const connected = useChat(state => state.link === 'connected' && !state.catching);
  const coming = useComing();
  const [side, setSide] = useState<'search' | 'pins' | null>(null);
  useFindHere(() => { if (memo !== undefined) setSide('search'); });
  // All of it comes here: the server can't look for a word in it, or tell a picture from a file.
  const id = memo?.id;
  const first = memo?.messages[0]?.number ?? 1;
  const older = connected && memo !== undefined && !memo.whole && !memo.loading && first > 1 ? first : null;
  useEffect(() => {
    if (id === undefined || older === null) return;
    const timer = setTimeout(() => void window.bridge.chat({ kind: 'older', conversation: id, before: older }).catch(() => undefined), PAGE_MS);
    return () => clearTimeout(timer);
  }, [id, older]);

  if (memo === undefined) return <ChatPane label="Memo">{coming === null ? <p className="chat-none">Your memo isn’t on this server.</p> : <>
    <header className="chat-head"><BackToChats /><MemoTile /><div className="chat-two"><h2>Memo</h2></div></header>
    <div className="chat-none">{coming}</div>
  </>}</ChatPane>;
  return <><ChatPane label="Memo">
    <header className="chat-head">
      <BackToChats />
      <MemoTile />
      <div className="chat-two"><h2>Memo</h2><WhoOpensIt /></div>
      <BesideButtons side={side} onSide={setSide} own />
    </header>
    <Talk name="your memo" conversation={memo} placeholder="Write a note, or drop anything here" empty={coming ?? (memo.loading ? null : <EmptyMemo />)} deleting="It goes from all your devices." />
  </ChatPane>
  {side === 'search' ? <SearchPanel within={memo.id} own={memo} onClose={() => setSide(null)} />
    : side === 'pins' ? <PinsPanel conversation={memo} onClose={() => setSide(null)} /> : <InThisChat conversation={memo} />}</>;
}

/** That only you can open it, and at a click how, and on which devices. */
function WhoOpensIt() {
  const [open, setOpen] = useState(false);
  return <span className="chat-memo__who"><button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}><LockKeyhole size={12} aria-hidden="true" />Only you can open it</button>
    {open && <Devices onClose={() => setOpen(false)} />}</span>;
}

function Devices({ onClose }: { onClose: () => void }) {
  const devices = useChat(state => state.memoDevices);
  const [server, setServer] = useState('Your server');
  const dismiss = usePopoverDismiss(onClose, true);
  useEffect(() => { void window.bridge.getRemoteServer().then(status => { if (status !== null) setServer(nameOf(status.host)); }, () => undefined); }, []);
  return <div ref={dismiss} className="chat-memo__devices slate-menu" data-soft="popover" role="dialog" aria-label="Who can open your memo">
    <h3>Locked on your devices</h3>
    <p>Every note, picture and file is locked before it leaves this Mac. {server} keeps it and can’t open it. It sees how big each one is, and when you added it.</p>
    <ul>{devices.map(({ name, kind, thisDevice, hasKeys }, index) => <li key={index}>{kind === 'phone' ? <Smartphone size={16} aria-hidden="true" /> : <Laptop size={16} aria-hidden="true" />}
      <span className="chat-cut">{name}</span><span className="chat-muted">{thisDevice ? 'This Mac' : hasKeys === undefined ? 'Can’t be checked from here' : hasKeys ? 'Has the key' : 'Gets the key once it’s online and up to date'}</span></li>)}</ul>
    <p className="chat-muted">Only these devices hold a key. If you lose all of them, nobody can open your memo again, not even you.</p>
  </div>;
}
