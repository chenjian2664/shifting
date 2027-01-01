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
import { Share2, UsersRound } from 'lucide-react';
import type { ChatConversation, ChatWork } from '@shifting/remote/contracts';
import { plural } from '@shifting/ui/displayText';
import { Button } from '@shifting/ui/slate';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import Avatar from '../Avatar';
import { errorMessage } from '../errorMessage';
import { say } from '../said';
import { SaveState, Toggle } from '../settings/primitives';
import { currentChat, useChat } from './chatStore';
import { chatName, keepSharing, peopleIn, sameWork, shareWork, sharesWith, useChatsAbout, useShares } from './shares';
import type { WorkSource } from './sharedWork';

/** What some work is to the people of a chat: on which pull request, on which of its comments, and for whom, by their names on GitHub. */
type About = Pick<ChatWork, 'kind'> & { /** As owner/repo#12; null where nobody could have mentioned it. */ pull: string | null; whom?: readonly (string | null | undefined)[]; comments?: number[]; again?: boolean };

/** Only what's on github.com can be mentioned in a chat. */
export const pullOn = (pr: { repo: string; number: number; htmlUrl: string | null } | null | undefined): string | null =>
  pr?.htmlUrl?.startsWith('https://github.com/') === true ? `${pr.repo}#${pr.number}` : null;

/**
 * Asked where work starts: whether the others see how far it is, in the chat it's asked in (`here`) or else in the one the pull request was last
 * mentioned in, and as it was last left there. `share` shows it once it has started.
 */
export function useShareStart({ kind, pull, whom = [], comments = [], again = false }: About, { here, alone = false }: { here?: string; /** No agent reads it first. */ alone?: boolean } = {}):
{ control: ReactNode; share: (source: WorkSource, since: number) => Promise<void> } {
  const state = useChat(all => all);
  const chats = useChatsAbout(pull);
  const { membership } = state;
  const [picked, setPicked] = useState<{ membership: string; conversation: string; on: boolean } | null>(null);
  // A newer mention can change the first suggestion while the dialog is open. Keep the choice with its intended audience.
  const choice = picked?.membership === membership ? picked : null;
  const destination = here ?? choice?.conversation;
  const chat = destination === undefined ? chats[0] : chats.find(({ id }) => id === destination);
  if (membership === undefined || chat === undefined || pull === null) return { control: null, share: async () => undefined };
  const { name, people } = chatName(state, chat);
  const on = choice?.conversation === chat.id ? choice.on : sharesWith(membership, chat.id);
  const label = kind === 'review' ? `Show ${name} how far the review is` : `Share progress with ${name}`;
  const where = people === undefined ? here === undefined ? 'In your chat' : 'In this chat' : `In ${here === undefined ? 'that' : 'this'} group of ${people}`;
  return {
    control: <div className="chat-show">
      <span className="chat-two"><span>{label}</span><span className="chat-muted chat-small">{where}: {kind !== 'review' ? 'when it starts, what it’s at, when it waits for you, and what it pushed. Never its words or yours, commands, or code that isn’t pushed.'
        : `when it starts, ${alone ? '' : 'when the agent is done, when you go through its points, '}and how it ends. Never what ${alone ? 'you write' : 'it found'}, until you post it.`}</span></span>
      <Toggle on={on} label={label} onChange={on => setPicked({ membership, conversation: chat.id, on })} />
    </div>,
    share: async (source, since) => {
      if (membership !== currentChat().membership) return;
      keepSharing(membership, chat.id, on);
      if (!on) return;
      try { await shareWork(chat.id, source, { kind, pull, comments, again, whom: peopleIn(state, chat, whom) }, since); }
      // It goes on all the same, and its own page can still show it.
      catch (failure) { say(`It started, but ${name} can’t see how far it is. ${errorMessage(failure)}`); }
    },
  };
}

/** Where this work is shown, on its own page: each chat its pull request was mentioned in, with a switch. Nothing where it was mentioned in none. */
export function ShareProgress({ source, ...about }: About & { source: WorkSource | null }) {
  const [open, setOpen] = useState(false);
  const { pull } = about;
  const chats = useChatsAbout(source === null ? null : pull);
  const shares = useShares();
  const state = useChat(all => all);
  const { membership } = state;
  if (membership === undefined || pull === null || source === null || chats.length === 0) return null;
  const live = shares.filter(share => !share.over && share.about.pull.toLowerCase() === pull.toLowerCase() && sameWork(share.source, source));
  const shared = live.length > 0;
  return <span className="chat-shared">
    <Button type="button" variant="ghost" size={shared ? 'sm' : 'icon-sm'} className={shared ? 'font-normal' : undefined} aria-expanded={open} aria-haspopup="dialog" aria-label={shared ? 'Shared' : 'Share progress'}
      title={shared ? 'Who sees how far it is' : 'Show others how far it is'} onClick={() => setOpen(!open)}><Share2 size={16} aria-hidden="true" />{shared && 'Shared'}</Button>
    {open && <Chats chats={chats} onClose={() => setOpen(false)} on={chat => live.find(share => share.conversation === chat.id)?.id} change={async (chat, id) => {
      if (membership !== currentChat().membership) return;
      if (id !== undefined) await window.bridge.stopSharingWork(id);
      else await shareWork(chat.id, live[0]?.source ?? source, live[0]?.about ?? { ...about, pull, whom: peopleIn(state, chat, about.whom ?? []) });
      keepSharing(membership, chat.id, id === undefined);
    }} />}
  </span>;
}

function Chats({ chats, on, change, onClose }: { chats: ChatConversation[]; on: (chat: ChatConversation) => string | undefined; change: (chat: ChatConversation, shared: string | undefined) => Promise<void>; onClose: () => void }) {
  const state = useChat(all => all);
  const place = usePopoverDismiss<HTMLDivElement>(onClose, true);
  return <div ref={place} className="slate-menu chat-shared__chats" data-soft="popover" role="dialog" aria-label="Share progress">
    <h3>Share progress</h3>
    <p className="chat-muted">They see the steps. Never what is on this page.</p>
    {chats.map(chat => {
      const { name, people } = chatName(state, chat);
      const shared = on(chat);
      return <SaveState key={chat.id}>{({ mark, failure }) => <div className="chat-shared__chat">
        {people === undefined ? <Avatar login={name} size={28} /> : <span className="chat-shared__group"><UsersRound size={16} aria-hidden="true" /></span>}
        <span className="chat-two"><span className="chat-cut" title={name}>{name}</span>{people !== undefined && <span className="chat-muted chat-small">{plural(people, 'person', 'people')}</span>}{failure}</span>
        {mark}<Toggle on={shared !== undefined} label={`Share progress with ${name}`} onChange={() => change(chat, shared)} />
      </div>}</SaveState>;
    })}
  </div>;
}
