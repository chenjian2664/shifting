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
import { plural } from '@shifting/ui/displayText';
import { Failure, Loading } from '@shifting/ui/slate';
import { Mail, MessageSquare, Plug, Plus } from 'lucide-react';
import { useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import BotFace from '../BotFace';
import { useChat } from '../chat/chatStore';
import { itemKey, topicAbout } from '../chat/links';
import { calls, placeOf, routeOf } from '../chat/model';
import { openWebLink } from '../githubReference';
import { ChoiceMenu } from '../home/AttentionList';
import { eventTime } from '../home/HomeCard';
import { keptMap } from '../home/keptMap';
import { settingsRoute } from '../settings/routes';
import { openInSlack } from '../slack/showInSlack';
import { SlackMark } from '../slack/SlackMark';
import type { PullRequestDetailDto, PullRequestDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { usePolled } from '../usePolled';
import { openRoute } from '../workListOpening';
import { DetailNone, DetailSection, DetailTool } from './DetailSection';
import type { PullMessage } from './messages';
import { newStep, StepForm, stepPull } from './PullStepForm';
import { StepLine, useFocusBack } from './StepRow';
import { sendChoices, type SendChoice } from './sendChoices';

/** When the user last opened each conversation from here. */
const looked = keptMap<string>('shifting.messagesOpened', 500, value => typeof value === 'string');

/** What the plus offers while there is nothing to send with. */
const CONNECT = { id: 'CONNECT', kind: null, label: 'Connect Slack or Google', icon: <Plug aria-hidden="true" /> };

const ICONS: Record<PullMessage['kind'], ReactNode> = { slack: <SlackMark aria-hidden="true" />, mail: <Mail aria-hidden="true" />, talk: <BotFace who="assistant" size={16} /> };

/** What is new in it for the user, else when it was. */
function says({ who, at, how, answers }: PullMessage, since: string | undefined): string {
  const news = answers.filter(answer => since === undefined || Date.parse(answer) > Date.parse(since)).length;
  return `${who} · ${news > 0 ? plural(news, 'new reply', 'new replies') : how === 'READ' ? 'read on the way' : eventTime(at)}`;
}

async function open({ conversation, address, place }: PullMessage): Promise<void> {
  looked.set(conversation, new Date().toISOString());
  if (place !== null) await openInSlack(place, address);
  else if (address?.startsWith('#') === true) openRoute(address);
  else if (address !== null) await openWebLink(address);
}

/** Every conversation about the pull request's work, each opening where it is: Slack threads, emails and chats. Only the user sees them. */
export default function PullMessages({ workspaceId, pr, detail }: { workspaceId: string; pr: PullRequestDto; detail: PullRequestDetailDto }) {
  const { repo, number } = detail;
  const { value, error: unread, reload, changed } = usePolled(`${workspaceId} ${number}`, opens => window.bridge.getPullMessages(workspaceId, number, !opens));
  const chat = useChat(state => state);
  const topics = useMemo(() => {
    const about = `${repo}#${number}`.toLowerCase();
    return Object.values(chat.conversations).filter(({ topic }) => {
      const reference = topic === undefined ? undefined : topicAbout(topic.name)?.reference;
      return reference !== undefined && itemKey(reference) === about;
    });
  }, [chat.conversations, repo, number]);
  // The marks change only with a click here, so the version is enough to draw again.
  useSyncExternalStore(looked.subscribe, () => value?.map(({ conversation }) => looked.get(conversation)).join() ?? '');
  const [menu, setMenu] = useState<{ anchor: DOMRect; choices: (SendChoice | typeof CONNECT)[] } | null>(null);
  const [writing, setWriting] = useState<SendChoice['kind'] | null>(null);
  const plus = useRef<HTMLButtonElement>(null);
  useFocusBack(writing !== null, () => plus.current);
  const { error, run } = useAsyncAction();
  const { busy: looking, run: look } = useAsyncAction();
  if (value === null) {
    return <DetailSection title="Messages" onlyYou>
      {unread === null ? <Loading className="pull-details__none p-0">Loading the messages…</Loading> : <Failure line className="px-0" title="Couldn’t load the messages" why={unread} onRetry={reload} />}
    </DetailSection>;
  }
  const count = value.length + topics.length;
  return <DetailSection title="Messages" onlyYou tools={<DetailTool ref={plus} label="Send a message" icon={Plus} pending={looking} aria-haspopup="menu" aria-expanded={menu !== null} onClick={({ currentTarget: tool }) => {
    if (menu !== null) setMenu(null);
    else void look(async () => { const choices = await sendChoices(); if (tool.checkVisibility()) setMenu({ anchor: tool.getBoundingClientRect(), choices: choices.length > 0 ? choices : [CONNECT] }); });
  }} />}>
    {value.map(message => <StepLine key={message.key} icon={ICONS[message.kind]} name={message.title} title={message.title} says={says(message, looked.get(message.conversation))} wraps={message.kind === 'mail' && message.how === 'SENT'} onOpen={() => { void run(() => open(message)); }} />)}
    {topics.map(topic => <StepLine key={topic.id} icon={<MessageSquare aria-hidden="true" />} name={placeOf(chat, topic)}
      says={calls(topic) > 0 ? plural(calls(topic), 'new message') : 'Chats'} onOpen={() => openRoute(routeOf(topic))} />)}
    {count === 0 && writing === null && <DetailNone />}
    {writing !== null && <StepForm key={writing} workspaceId={workspaceId} pull={stepPull(pr, detail)} tickets={[]} step={null} first="NOW" action={newStep(writing, [])} onClose={() => setWriting(null)}
      onSave={async (moment, action) => { await window.bridge.addPullStep(workspaceId, number, { moment, action }); await changed(); }} />}
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
    {menu !== null && <ChoiceMenu anchor={menu.anchor} label="Send a message" options={menu.choices} onPick={({ kind }) => { setMenu(null); if (kind === null) window.location.hash = settingsRoute('slack'); else setWriting(kind); }} onClose={() => setMenu(null)} />}
  </DetailSection>;
}
