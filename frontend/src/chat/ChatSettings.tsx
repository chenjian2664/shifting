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
import { useState } from 'react';
import { Cloud, Images, LogOut, Server, ShieldCheck } from 'lucide-react';
import { pageName, type ChatPrivacy, type RemoteServerStatus } from '@shifting/remote/contracts';
import { Button } from '@shifting/ui/slate';
import Avatar from '../Avatar';
import { cloudServer, nameOf } from '../cloudServer';
import { usePoll } from '../resources/live';
import { AccountRow, MoreMenu, SaveButton, SelectPill, SettingsCard, SettingsRow, Toggle } from '../settings/primitives';
import { settingsRoute } from '../settings/routes';
import { useInOrder } from '../settings/saves';
import { fileSize } from '../WebDownloads';
import { chatSession, discardChatSettings, pendingSettings, saveChatSettings, UnconfirmedSettings, useChat } from './chatStore';
import { inCommon, keptFor } from './model';
import SentFiles from './SentFiles';
import { hasNoChat } from './ServerRow';
import { useComing } from './useComing';
import '../css/chat.css';

const WHO = [{ value: 'friends', label: 'Friends only' }, { value: 'shared', label: 'Friends and shared repositories' }, { value: 'anyone', label: 'Anyone on this server' }] as const;
const ASKERS = [{ value: 'shared', label: 'People who share a repository' }, { value: 'anyone', label: 'Anyone on this server' }] as const;

function unresolved({ privacy, notifications }: NonNullable<ReturnType<typeof pendingSettings>>): string {
  const flag = (name: string, on?: boolean) => on === undefined ? null : `${name} ${on ? 'on' : 'off'}`;
  return [
    privacy.messages && `Messages from ${WHO.find(option => option.value === privacy.messages)?.label.toLowerCase()}`,
    privacy.requests && `Friend requests from ${ASKERS.find(option => option.value === privacy.requests)?.label.toLowerCase()}`,
    flag('Username lookup', privacy.findable), flag('Read receipts', privacy.receipts), flag('Message covers', privacy.cover),
    flag('Direct message alerts', notifications.direct), flag('Mention alerts', notifications.mentions), flag('Group alerts', notifications.groups), flag('Notification previews', notifications.showText),
  ].filter(Boolean).join(' · ');
}

/** Settings → Chat: your server, who can reach you there, and what notifies you. */
export default function ChatSettings() {
  const { link, people } = useChat(state => state);
  const coming = useComing();
  const [status, setStatus] = useState<RemoteServerStatus | null>(null);
  const [sentOpen, setSentOpen] = useState(false);
  usePoll(() => window.bridge.getRemoteServer(), 5_000, setStatus, link);
  const github = status?.account?.github;
  const contact = people?.contact;
  const days = people?.chatDays;
  const inOrder = useInOrder();
  const session = useChat(chatSession);
  const pending = useChat(pendingSettings);
  const change = (part: Parameters<typeof saveChatSettings>[0]) => inOrder(async () => {
    // A timed-out change gets one retry in the shared row until it is discarded or confirmed.
    try { await saveChatSettings(part, session); }
    catch (failure) {
      if (failure instanceof UnconfirmedSettings) return null;
      throw failure;
    }
  });
  const open = (route: string) => { window.location.hash = route; };
  const off = link !== 'connected';
  const cover = `Cover ${people?.room === undefined ? '' : 'pictures and '}offensive messages from people who aren’t friends`;
  return <div className="setw-page">
    <h1>Chat</h1>
    {link === 'off' && <SettingsCard><SettingsRow title="Chat is off" subtitle="Message the people you work with on GitHub.">
      <Button type="button" onClick={() => open('#/chats')}>Turn on chat</Button></SettingsRow></SettingsCard>}
    {link !== 'off' && link !== 'unknown' && <>
      <SettingsCard>
        {status !== null && <SettingsRow icon={<span className="setw-tile">{status.account?.mostDevices === undefined ? <Server size={16} aria-hidden="true" /> : <Cloud size={16} aria-hidden="true" />}</span>}
          title={nameOf(status.host)} subtitle={`${hasNoChat(status) ? 'Has no chat · ' : ''}${status.state === 'connected' ? 'Connected' : status.closeCode === 4423 ? 'Suspended' : 'Not connected'}`}>
          <Button type="button" variant="outline" className="setw-btn" onClick={() => open(settingsRoute('remote-server'))}>{status.admin === true ? 'Invites and people' : pageName(cloudServer())}</Button>
        </SettingsRow>}
        {github !== undefined && <AccountRow picture={<Avatar login={github.login} size={32} />} name={github.login} whose={status?.email}>
          <MoreMenu label="More for your chat" items={[{ label: 'Turn off chat', icon: <LogOut aria-hidden="true" />, destructive: true, unsaved: 'Not turned off.', run: () => window.bridge.turnChat(false) }]} />
        </AccountRow>}
        <SettingsRow icon={<span className="setw-tile"><ShieldCheck size={16} aria-hidden="true" /></span>} title="Rules" subtitle="No insults, threats, hate, sexual content or spam. Admins can suspend your account.">
          {contact !== undefined && <SaveButton variant="outline" className="setw-btn" unsaved="Not opened." onClick={() => window.bridge.openExternal(`mailto:${contact}`)}>Email the admins</SaveButton>}
        </SettingsRow>
        {people?.room !== undefined && <SettingsRow icon={<span className="setw-tile"><Images size={16} aria-hidden="true" /></span>} title="Pictures and files" subtitle={`You use ${fileSize(people.room.used)} of your ${fileSize(people.room.most)}`}>
          <Button type="button" variant="outline" className="setw-btn" disabled={off} onClick={() => setSentOpen(true)}>See what you sent</Button>
        </SettingsRow>}
      </SettingsCard>
      {sentOpen && <SentFiles onClose={() => setSentOpen(false)} />}
      <p className="setw-footnote">Only members of this server can reach you. It keeps your messages{days === undefined ? '' : ` for ${keptFor(days)}`}, so a new device shows them all, and whoever runs it can read them.
        {days !== undefined && ' What’s pinned stays, and so does your memo.'}</p>
    </>}
    {people === null && (link === 'unknown' || link === 'connecting' || link === 'connected') && coming}
    {people !== null && <>
      <h2 className="setw-section">Privacy</h2>
      {pending !== null && <SettingsCard>
        <SettingsRow title="The server hasn’t confirmed these changes" subtitle={unresolved(pending)}>
          <Button type="button" variant="ghost" size="sm" onClick={() => discardChatSettings(pending)}>Discard</Button>
          <SaveButton variant="outline" className="setw-btn" busy={off} unsaved="Not saved." onClick={() => change(pending)}>Try again</SaveButton>
        </SettingsRow>
      </SettingsCard>}
      <SettingsCard>
        <SettingsRow title="Who can message you"><SelectPill ariaLabel="Who can message you" value={people.privacy.messages} options={[...WHO]} disabled={off}
          label={WHO.find(option => option.value === people.privacy.messages)?.label ?? ''} onSelect={messages => change({ privacy: { messages: messages as ChatPrivacy['messages'] } })} /></SettingsRow>
        <SettingsRow title="Who can send you friend requests"><SelectPill ariaLabel="Who can send you friend requests" value={people.privacy.requests} options={[...ASKERS]} disabled={off}
          label={ASKERS.find(option => option.value === people.privacy.requests)?.label ?? ''} onSelect={requests => change({ privacy: { requests: requests as ChatPrivacy['requests'] } })} /></SettingsRow>
        <SettingsRow title="Let people find you by GitHub username"><Toggle label="Let people find you by GitHub username" on={people.privacy.findable} disabled={off} onChange={findable => change({ privacy: { findable } })} /></SettingsRow>
        <SettingsRow title="Show when you’ve read a message"><Toggle label="Show when you’ve read a message" on={people.privacy.receipts} disabled={off} onChange={receipts => change({ privacy: { receipts } })} /></SettingsRow>
        {people.privacy.cover !== undefined && <SettingsRow title={cover}><Toggle label={cover} on={people.privacy.cover} disabled={off} onChange={on => change({ privacy: { cover: on } })} /></SettingsRow>}
      </SettingsCard>
      {people.blocked.length > 0 && <>
        <h2 className="setw-section">Blocked</h2>
        <SettingsCard>{people.blocked.map(({ github: { id, login }, shared }) => <SettingsRow key={id} icon={<Avatar login={login} size={32} />} title={login} subtitle={inCommon(shared)}>
          <SaveButton variant="outline" className="setw-btn" busy={off} unsaved="Not unblocked." onClick={() => window.bridge.chat({ kind: 'unblock', githubID: id })}>Unblock</SaveButton>
        </SettingsRow>)}</SettingsCard>
      </>}
      <h2 className="setw-section">Notifications</h2>
      <SettingsCard>
        <SettingsRow title="Direct messages"><Toggle label="Direct messages" on={people.notifications.direct} disabled={off} onChange={direct => change({ notifications: { direct } })} /></SettingsRow>
        <SettingsRow title="Mentions and replies in groups" subtitle="They reach you in muted groups too."><Toggle label="Mentions and replies in groups" on={people.notifications.mentions} disabled={off} onChange={mentions => change({ notifications: { mentions } })} /></SettingsRow>
        <SettingsRow title="Every message in groups"><Toggle label="Every message in groups" on={people.notifications.groups} disabled={off} onChange={groups => change({ notifications: { groups } })} /></SettingsRow>
        <SettingsRow title="Show message text in notifications"><Toggle label="Show message text in notifications" on={people.notifications.showText} disabled={off} onChange={showText => change({ notifications: { showText } })} /></SettingsRow>
      </SettingsCard>
    </>}
  </div>;
}
