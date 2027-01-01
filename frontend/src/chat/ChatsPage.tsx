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
import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { pageName, type RemoteServerStatus } from '@shifting/remote/contracts';
import { Button, WaitButton } from '@shifting/ui/slate';
import { cloudServer, nameOf } from '../cloudServer';
import { PullRequestWorkspaceProvider } from '../pulls/PullRequestWorkspace';
import { usePoll } from '../resources/live';
import { settingsRoute } from '../settings/routes';
import { useHash } from '../useHash';
import AddFriend from './AddFriend';
import { JoinWithLink, NewGroup } from './ChatDialogs';
import ChatList from './ChatList';
import { chatSession, useChat } from './chatStore';
import DirectChat, { ChatPane } from './DirectChat';
import { FromChat } from './FromChat';
import { useReviewReceipts } from './githubReplies';
import GroupChat from './GroupChat';
import JoinGroup from './JoinGroup';
import MemoChat from './MemoChat';
import { CHAT_ROUTE, chatRoute, routeOf } from './model';
import { usePreviewViewer } from './previews';
import Reports from './Reports';
import Requests from './Requests';
import TurnOnChat from './TurnOnChat';
import '../css/chat.css';

/**
 * Your chats at `#/chats`: the list, and beside it the chat, your memo, the requests, the reports, a group a link leads to, or nothing picked yet.
 * `onSetUp` leads someone who has only their chats so far to the rest of Shifting.
 */
export default function ChatsPage({ onSetUp }: { onSetUp?: () => void }) {
  const session = useChat(chatSession);
  const link = useChat(state => state.link);
  const friends = useChat(state => state.people?.friends);
  const account = useNameless();
  const viewer = usePreviewViewer();
  const target = CHAT_ROUTE.exec(useHash())?.[1];
  const [asking, setAsking] = useState<'friend' | 'group' | 'link' | null>(null);
  const close = useCallback(() => setAsking(null), []);
  const wasOff = useRef(false);
  // Turned on while this page shows, it opens the chat with whoever gave this person their code: their one friend from the start.
  useEffect(() => {
    if (link === 'off') wasOff.current = true;
    else if (wasOff.current && friends !== undefined) {
      wasOff.current = false;
      if (friends.length === 1 && target === undefined) window.location.hash = chatRoute(friends[0].github);
    }
  }, [link, friends, target]);
  if (link === 'off') return <TurnOnChat />;
  if (link === 'unsupported') return <p className="chat-none">Your server is too old for chat. Its admin updates it to the latest version.</p>;
  if (link === 'suspended') return <Suspended />;
  if (account !== null) {
    if (account.connectsGitHub === true) return <TurnOnChat />;
    const page = pageName(cloudServer());
    return <div className="chat-none">
      <p>Chat needs your GitHub username. {account.admin ? `Add it beside your email in Settings → ${page}.` : `Ask an admin of ${nameOf(account.host)} to add it.`}</p>
      {account.admin && <Button type="button" onClick={() => { window.location.hash = settingsRoute('remote-server'); }}>Open {page}</Button>}
    </div>;
  }
  return <FromChat.Provider key={session} value><PullRequestWorkspaceProvider accountId={viewer?.accountId}><div className="chat-page">
    <ChatList target={target} onAdd={() => setAsking('friend')} onNewGroup={() => setAsking('group')} onJoin={() => setAsking('link')} onSetUp={onSetUp} />
    {target === undefined ? <ChatPane label="Chat">{friends !== undefined && <p className="chat-none"><MessageSquare size={20} aria-hidden="true" />Pick a chat</p>}</ChatPane>
      : target === 'memo' ? <MemoChat /> : target === 'requests' ? <Requests /> : target === 'reports' ? <Reports /> : target.startsWith('topic/') ? <GroupChat topicID={target.slice('topic/'.length)} />
        : target.startsWith('join/') ? <JoinGroup code={target.slice('join/'.length)} /> : <DirectChat key={target} githubID={Number(target)} />}
    {asking === 'friend' && <AddFriend onClose={close} />}
    {asking === 'group' && <NewGroup onClose={close} />}
    {asking === 'link' && <JoinWithLink onClose={close} />}
  </div></PullRequestWorkspaceProvider></FromChat.Provider>;
}

/** An admin keeps this account off the server: whom to write to, and another try once they let it back in. */
function Suspended() {
  const contact = useChat(state => state.people?.contact);
  return <div className="chat-none">
    <p>An admin suspended your account.{contact !== undefined && ` If that’s a mistake, write to ${contact}.`}</p>
    <WaitButton variant="outline" onClick={() => window.bridge.retryRemoteServer()}>Try again</WaitButton>
  </div>;
}

/** The account of someone connected whom the server doesn't know on GitHub, so nobody could find them; null for everyone else, and until that's known. */
function useNameless(): (NonNullable<RemoteServerStatus['account']> & { host: string }) | null {
  const quiet = useChat(state => state.link === 'connected' && state.people === null);
  const [status, setStatus] = useState<RemoteServerStatus | null>(null);
  usePoll(() => window.bridge.getRemoteServer(), quiet ? 5_000 : null, setStatus);
  return quiet && status?.account !== undefined && status.account.github === undefined ? { ...status.account, host: status.host } : null;
}

/** A clicked notification opens its chat, and a group's link, sent as `join/` and its code, that group's page, from wherever the window is. */
export function useOpenChat(openRoute: (hash: string) => void): void {
  useReviewReceipts();
  const conversations = useChat(state => state.conversations);
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => window.bridge.onOpenChat?.(setAsked), []);
  const found = asked === null ? undefined : conversations[asked];
  const route = asked?.startsWith('join/') ? `#/chats/${asked}` : found && routeOf(found);
  useEffect(() => {
    if (route === undefined) return;
    openRoute(route);
    setAsked(null);
  }, [openRoute, route]);
}
