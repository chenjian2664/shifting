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
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { ChatConversation, ChatHit, ChatMessage } from '@shifting/remote/contracts';
import { Button, Failure, Loading } from '@shifting/ui/slate';
import Avatar from '../Avatar';
import { useChat } from './chatStore';
import { jumpToHit, jumpToMessage } from './jump';
import { dayAndTime, keptWords, openPins, quoteOf, routeOf, topicShort } from './model';
import { readersOf } from './work';
import { excerpt, fileFound, FindField, findNotes, Marked, rowKeys, useSearch } from './search';
import { useNear } from './useNear';

/** With no room for both, the panel is over its chat, so it goes once a message is picked in it. */
const coversChat = (): boolean => document.querySelector('.chat-pane')?.checkVisibility() === false;

/** Finds a message in a chat, or in all of a group's topics, or a note in your memo, beside it. */
export function SearchPanel({ within, own, onClose }: { within: string; own?: ChatConversation; onClose: () => void }) {
  const state = useChat(all => all);
  // What was looked for here last is there again, to go on with or type over.
  const [typed, setTyped] = useState(() => state.searched.within?.in === within ? state.searched.within.query : '');
  const [picked, setPicked] = useState<string | null>(null);
  const asked = useSearch(own === undefined ? typed : '', within);
  const notes = useMemo(() => own && findNotes(own, typed), [own, typed]);
  const found = notes === undefined ? asked : { ...asked, query: typed.trim(), hits: notes, waiting: own?.whole === false };
  const label = own === undefined ? 'Search in this chat' : 'Search in your memo';
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useNear(end, list, found.more, found.next);
  useEffect(() => { input.current?.select(); }, []);
  const pick = (hit: ChatHit, where: ChatConversation) => {
    setPicked(hit.message.id);
    jumpToHit(hit, found.query);
    window.location.hash = routeOf(where);
    if (coversChat()) onClose();
  };
  return <aside className="chat-side chat-beside" aria-label={label} onKeyDown={event => rowKeys(event, '.chat-hit')}>
    <header className="chat-beside__head">
      <FindField input={input} label={label} placeholder={label} value={typed} onChange={setTyped} onEscape={onClose} />
      <CloseButton label="Close search" onClose={onClose} />
    </header>
    <div className="chat-hits" ref={list}>
      {found.trouble !== null && <p className="chat-hits__none" role="alert">{found.trouble}</p>}
      {found.failed !== null && <Failure title="Couldn’t search your messages" why={found.failed} onRetry={found.again} />}
      {found.hits.map(hit => {
        const where = state.conversations[hit.conversation];
        const name = own && fileFound(hit, found.query);
        return where !== undefined && <Hit key={hit.message.id} message={hit.message} own={own !== undefined} active={picked === hit.message.id} onClick={() => pick(hit, where)}
          under={name === undefined ? where.topic && `In ${topicShort(where.topic.name)}` : <Marked text={name} query={found.query} />}>{keptWords(state.people, where, hit.message) ?? <Marked text={excerpt(hit.message, found.query, 60)} query={found.query} />}</Hit>;
      })}
      {found.query !== '' && !found.waiting && found.trouble === null && found.failed === null && found.hits.length === 0 && <p className="chat-hits__none">{own === undefined ? 'No message has these words.' : 'No note or file has these words.'}</p>}
      {own !== undefined && found.query !== '' && found.waiting && state.link === 'connected' && <Loading className="chat-hits__none">Looking through older notes…</Loading>}
      <div ref={end} />
    </div>
  </aside>;
}

/** Everything pinned in a chat or a topic, or kept at the top of your memo, the last pinned first. */
export function PinsPanel({ conversation, onClose }: { conversation: ChatConversation | undefined; onClose: () => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const people = useChat(state => state.people);
  const pins = conversation === undefined ? [] : openPins(conversation);
  const you = conversation?.members[0]?.github.id;
  const own = conversation?.memo === true;
  const group = useChat(state => state.groups[conversation?.topic?.group ?? '']);
  const readers = readersOf({ members: conversation?.members ?? [] }, group);
  const title = own ? 'Kept at the top' : 'Pinned messages';
  return <aside className="chat-side chat-beside" aria-label={title}>
    <header className="chat-beside__head"><div className="chat-two"><h2>{title}</h2></div><CloseButton label={own ? 'Close' : 'Close pinned messages'} onClose={onClose} /></header>
    <div className="chat-hits">
      {pins.map(({ message, by }) => <Hit key={message.id} message={message} own={own} active={picked === message.id} under={own ? undefined : `Pinned by ${by.id === you ? 'you' : by.login}`} onClick={() => {
        setPicked(message.id);
        jumpToMessage(conversation?.id ?? '', message);
        if (coversChat()) onClose();
      }}>{(conversation && keptWords(people, conversation, message)) ?? quoteOf(message, readers)}</Hit>)}
      {pins.length === 0 && <p className="chat-hits__none">{own ? 'Nothing is kept here yet. To keep a note at the top of your memo, point at it and click its pin.' : 'Nothing is pinned here. To pin a message for everyone in this chat, point at it and open its menu.'}</p>}
    </div>
  </aside>;
}

function CloseButton({ label, onClose }: { label: string; onClose: () => void }) {
  return <Button type="button" variant="ghost" size="icon-sm" aria-label={label} title={label} onClick={onClose}><X size={16} aria-hidden="true" /></Button>;
}

/** A message out of its place: who said it when, but for your `own` notes, its first lines, and one more thing about it. */
function Hit({ message, own, active, under, onClick, children }: { message: ChatMessage; own: boolean; active: boolean; under?: ReactNode; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="chat-hit" aria-current={active || undefined} onClick={onClick}>
    {!own && <Avatar login={message.from.login} size={24} />}
    <span className="chat-two">
      <span className="chat-hit__head">{!own && <span className="chat-cut">{message.from.login}</span>}<time className="chat-muted chat-small" dateTime={new Date(message.sentAt).toISOString()}>{dayAndTime(message.sentAt, Date.now())}</time></span>
      <span className="chat-hit__words">{children}</span>
      {under !== undefined && <span className="chat-muted chat-small chat-cut">{under}</span>}
    </span>
  </button>;
}
