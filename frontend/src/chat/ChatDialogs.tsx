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
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { MOST_NAME, MOST_PEOPLE, type ChatAction, type ChatGroup, type ChatState, type RemoteGitHubUser } from '@shifting/remote/contracts';
import { plural } from '@shifting/ui/displayText';
import { Button } from '@shifting/ui/slate';
import Avatar from '../Avatar';
import { useAsyncAction } from '../useAsyncAction';
import { useModalDialog } from '../useModalDialog';
import { useChat, useChatAct } from './chatStore';
import { chatLinks, itemKey, topicAbout } from './links';
import { cleaned, joinCode, joinRoute, routeOf, topicsOf } from './model';
import { findItems, itemIcon, type Item } from './useItemPicker';
import '../css/confirm-dialog.css';

/** A small dialog that starts in its field, or at its first choice, and does its one thing with Enter too. */
export function ChatDialog({ title, confirm, onConfirm, busy = false, error, onClose, children }: {
  title: string;
  confirm: string;
  /** Null until there's enough to do it; the dialog waits for the promise it gives. */
  onConfirm: (() => unknown) | null;
  /** It waits for more than that. */
  busy?: boolean;
  error: string | null;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useModalDialog();
  const { busy: going, run } = useAsyncAction();
  const waits = busy || going;
  const submit = (event: FormEvent) => { event.preventDefault(); if (!waits) void run(async () => { await onConfirm?.(); }); };
  return <dialog ref={dialog} data-soft="dialog" className="sh-confirm-dialog chat-share" aria-label={title} aria-busy={waits} onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!waits) onClose(); }} onKeyDown={event => event.stopPropagation()}>
    <form onSubmit={submit}>
      <h2 className="sh-confirm-dialog__title">{title}</h2>
      {children}
      {error !== null && <p className="dialog-error" role="alert">{error}</p>}
      <div className="sh-confirm-dialog__actions">
        <Button type="button" variant="outline" size="sm" disabled={waits} onClick={onClose}>Cancel</Button>
        <Button type="submit" size="sm" pending={waits} disabled={onConfirm === null && !waits}>{confirm}</Button>
      </div>
    </form>
  </dialog>;
}

/** The server gives no answer to what it won't make, so this long without the new one means no. */
const MAKING_MS = 8_000;

/** Asks for something new and opens it once the server has it; `find` is where it shows. */
function useMaking(find: (state: ChatState, id: string) => string | undefined, onClose: () => void) {
  const { act, error } = useChatAct();
  const [asked, setAsked] = useState<string | null>(null);
  const [late, setLate] = useState(false);
  const made = useChat(state => asked === null ? undefined : find(state, asked));
  useEffect(() => {
    if (made === undefined) return;
    onClose();
    window.location.hash = made;
  }, [made, onClose]);
  useEffect(() => {
    if (asked === null) return;
    const timer = window.setTimeout(() => { setAsked(null); setLate(true); }, MAKING_MS);
    return () => window.clearTimeout(timer);
  }, [asked]);
  return {
    busy: asked !== null,
    error: error ?? (late ? 'The server didn’t make it. You can start 30 chats, groups and topics a day.' : null),
    make: (action: Extract<ChatAction, { kind: 'newGroup' | 'newTopic' }>) => {
      setLate(false);
      return act(action).then(went => setAsked(went ? action.id : null));
    },
  };
}

/** Your friends, to pick any of; those in `without` are there already. */
function FriendPicker({ picked, most, onPick, without = [] }: { picked: number[]; most: number; onPick: (picked: number[]) => void; without?: RemoteGitHubUser[] }) {
  const friends = useChat(state => state.people?.friends) ?? [];
  const [typed, setTyped] = useState('');
  const left = friends.filter(friend => !without.some(each => each.id === friend.github.id));
  const shown = left.filter(friend => friend.github.login.toLowerCase().includes(typed.trim().toLowerCase()));
  return <>
    {left.length > 0 && <input className="sh-input" aria-label="Find a friend" placeholder="Find a friend" value={typed} onChange={event => setTyped(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />}
    <div className="chat-share__people">{shown.map(({ github }) => {
      const on = picked.includes(github.id);
      return <label key={github.id} className="chat-pick"><Avatar login={github.login} size={24} /><span className="chat-two"><span className="chat-cut">{github.login}</span></span>
        <input type="checkbox" checked={on} disabled={!on && picked.length >= most} onChange={() => onPick(on ? picked.filter(id => id !== github.id) : [...picked, github.id])} /></label>;
    })}
      {shown.length === 0 && <p className="chat-muted">{friends.length === 0 ? 'You have no friends here yet. You can also let people in with a link.' : left.length === 0 ? 'All your friends are in it.' : 'No friend has this name.'}</p>}</div>
  </>;
}

const groupAt = (state: ChatState, id: string): string | undefined => {
  const general = state.conversations[state.groups[id]?.general ?? ''];
  return general && routeOf(general);
};

/** A group of friends, whose first admin is whoever makes it. */
export function NewGroup({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const { make, busy, error } = useMaking(groupAt, onClose);
  const words = cleaned(name);
  return <ChatDialog title="New group" confirm="Make group" busy={busy} error={error} onClose={onClose}
    onConfirm={words === '' ? null : () => make({ kind: 'newGroup', id: crypto.randomUUID(), name: words, githubIDs: picked })}>
    <input type="text" className="sh-input" aria-label="Group name" placeholder="Group name" maxLength={MOST_NAME} value={name} onChange={event => setName(event.target.value)} />
    <FriendPicker picked={picked} most={MOST_PEOPLE - 1} onPick={setPicked} />
  </ChatDialog>;
}

export function AddPeople({ group, onClose }: { group: ChatGroup; onClose: () => void }) {
  const [picked, setPicked] = useState<number[]>([]);
  const { act, error } = useChatAct();
  return <ChatDialog title={`Add people to ${group.name}`} confirm={picked.length === 0 ? 'Add' : `Add ${plural(picked.length, 'person', 'people')}`} error={error} onClose={onClose}
    onConfirm={picked.length === 0 ? null : () => act({ kind: 'addPeople', group: group.id, githubIDs: picked }).then(went => { if (went) onClose(); })}>
    <FriendPicker picked={picked} most={MOST_PEOPLE - group.people.length} onPick={setPicked} without={group.people.map(each => each.github)} />
    <span className="chat-muted chat-small">You can add your friends. They can read what was written before.</span>
  </ChatDialog>;
}

/** A topic about a pull request or an issue, picked or pasted, or about any subject. */
export function NewTopic({ group, onClose }: { group: ChatGroup; onClose: () => void }) {
  const state = useChat(all => all);
  const [typed, setTyped] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  // What a pasted address names is looked for by its number.
  const [link] = chatLinks(typed);
  const pasted = link !== undefined && link.kind !== 'page' ? link.reference : undefined;
  const wanted = typed.trim().replace(/^#/, '');
  const query = pasted === undefined ? wanted : String(pasted.number);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => void findItems(query).catch((): Item[] => []).then(found => { if (current) setItems(found); }), query === '' ? 0 : 180);
    return () => { current = false; window.clearTimeout(timer); };
  }, [query]);
  const shown = pasted === undefined ? items : items.filter(item => `${item.where}${item.number}`.toLowerCase() === itemKey(pasted));

  const asked = useRef<string | null>(null);
  const named = (name: string) => topicsOf(state, group).find(topic => topic.topic?.name.toLowerCase() === name.toLowerCase());
  const { make, busy, error } = useMaking((all, id) => {
    // The server gives back one that has the name already.
    const made = all.conversations[id] ?? topicsOf(all, group).find(topic => topic.topic?.name.toLowerCase() === asked.current?.toLowerCase());
    return made && routeOf(made);
  }, onClose);
  const start = (name: string): Promise<void> | void => {
    const about = topicAbout(name);
    const known = named(name) ?? (about === null ? undefined : topicsOf(state, group).find(topic => {
      const other = topicAbout(topic.topic?.name ?? '');
      return other !== null && itemKey(other.reference) === itemKey(about.reference);
    }));
    if (known !== undefined) {
      onClose();
      window.location.hash = routeOf(known);
      return;
    }
    asked.current = name;
    return make({ kind: 'newTopic', id: crypto.randomUUID(), group: group.id, name });
  };
  const words = cleaned(pasted === undefined ? typed : `${pasted.owner}/${pasted.repo}#${pasted.number}`);
  return <ChatDialog title="New topic" confirm="Start topic" busy={busy} error={error} onClose={onClose} onConfirm={words === '' ? null : () => start(words)}>
    <input type="text" className="sh-input" aria-label="A pull request, an issue or a subject" placeholder="A pull request, an issue or a subject" maxLength={MOST_NAME} value={typed} onChange={event => setTyped(event.target.value)} />
    <div className="chat-share__people">{shown.map(item => <button key={item.ref} type="button" className="chat-pick" disabled={busy} onClick={() => void start(cleaned(`${item.where}${item.number} ${item.title}`.slice(0, MOST_NAME)))}>
      {itemIcon(item)}<span className="chat-two"><span className="chat-cut">{item.title}</span><span className="chat-muted chat-small chat-cut">{item.where}{item.number}</span></span></button>)}
      {shown.length === 0 && <p className="chat-muted">{typed.trim() === '' ? 'Pull requests and issues you can pick show here.' : 'Enter starts a topic with these words.'}</p>}</div>
  </ChatDialog>;
}

export function JoinWithLink({ onClose }: { onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const code = joinCode(typed);
  return <ChatDialog title="Join a group with a link" confirm="Look at the group" error={typed.trim() !== '' && code === null ? 'A group’s link starts with shifting://group/' : null} onClose={onClose}
    onConfirm={code === null ? null : () => { onClose(); window.location.hash = joinRoute(code); }}>
    <input type="text" className="sh-input" aria-label="Group link" placeholder="Paste the link you got" spellCheck={false} value={typed} onChange={event => setTyped(event.target.value)} />
  </ChatDialog>;
}
