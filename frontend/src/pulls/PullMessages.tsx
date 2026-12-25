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
import { Mail, MessageSquare, Plus } from 'lucide-react';
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import BotFace from '../BotFace';
import { useChat } from '../chat/chatStore';
import { itemKey, topicAbout } from '../chat/links';
import { calls, placeOf, routeOf } from '../chat/model';
import { openWebLink } from '../githubReference';
import { ChoiceMenu } from '../home/AttentionList';
import { eventTime } from '../home/HomeCard';
import { keptMap } from '../home/keptMap';
import { showInSlack } from '../slack/showInSlack';
import { SlackMark } from '../slack/SlackMark';
import type { PullRequestDetailDto, PullRequestDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { usePolled } from '../usePolled';
import { DetailNone, DetailSection, DetailTool } from './DetailSection';
import type { PullMessage } from './messages';
import { displayState } from './PullRequestHeader';
import { newStep, StepForm } from './PullStepForm';
import { StepLine } from './StepRow';
import { sendChoices, type SendChoice } from './sendChoices';

/** When the user last opened each conversation from here. */
const looked = keptMap<string>('shifting.messagesOpened', 500, value => typeof value === 'string');

const ICONS: Record<PullMessage['kind'], ReactNode> = { slack: <SlackMark aria-hidden="true" />, mail: <Mail aria-hidden="true" />, talk: <BotFace who="assistant" size={16} /> };

/** What is new in it for the user, else when it was. */
function says({ who, at, how, answers }: PullMessage, since: string | undefined): string {
  const news = answers.filter(answer => since === undefined || Date.parse(answer) > Date.parse(since)).length;
  return `${who} · ${news > 0 ? plural(news, 'new reply', 'new replies') : how === 'READ' ? 'read on the way' : eventTime(at)}`;
}

async function open({ key, address, place }: PullMessage): Promise<void> {
  looked.set(key, new Date().toISOString());
  // Its own thread in the signed-in page; the address alone leads there only where Slack is signed in.
  if (place !== null && await showInSlack(place.team, place.channel, place.thread).then(() => true, () => false)) return;
  if (address?.startsWith('#') === true) window.location.hash = address;
  else if (address !== null) await openWebLink(address);
}

/** Every conversation about the pull request's work, each opening where it is: Slack threads, emails and chats. Only the user sees them. */
export default function PullMessages({ workspaceId, pr, detail }: { workspaceId: string; pr: PullRequestDto; detail: PullRequestDetailDto }) {
  const { repo, number } = detail;
  const state = displayState(pr, detail);
  const { value, reload, changed } = usePolled(`${workspaceId} ${number}`, () => window.bridge.getPullMessages(workspaceId, number));
  const chat = useChat(state => state);
  const topics = useMemo(() => {
    const about = `${repo}#${number}`.toLowerCase();
    return Object.values(chat.conversations).filter(({ topic }) => {
      const reference = topic === undefined ? undefined : topicAbout(topic.name)?.reference;
      return reference !== undefined && itemKey(reference) === about;
    });
  }, [chat.conversations, repo, number]);
  // The marks change only with a click here, so the version is enough to draw again.
  useSyncExternalStore(looked.subscribe, () => value?.map(({ key }) => looked.get(key)).join() ?? '');
  // The first answer is what was kept. What others wrote meanwhile is read behind it, which takes a moment.
  useEffect(() => {
    const timer = window.setTimeout(() => { void reload(); }, 5_000);
    return () => window.clearTimeout(timer);
  }, [reload]);
  const [menu, setMenu] = useState<{ anchor: DOMRect; choices: SendChoice[] } | null>(null);
  const [writing, setWriting] = useState<SendChoice['kind'] | null>(null);
  const { busy, error, setError, run } = useAsyncAction();
  if (value === null) return null;
  const count = value.length + topics.length;
  const close = () => { setError(null); setWriting(null); };
  return <DetailSection title="Messages" onlyYou tools={<DetailTool label="Send a message" icon={Plus} aria-haspopup="menu" aria-expanded={menu !== null} onClick={event => {
    const anchor = event.currentTarget.getBoundingClientRect();
    void sendChoices().then(choices => setMenu({ anchor, choices }));
  }} />}>
    {value.map(message => <StepLine key={message.key} icon={ICONS[message.kind]} name={message.title} title={message.title} says={says(message, looked.get(message.key))} onOpen={() => { void run(() => open(message)); }} />)}
    {topics.map(topic => <StepLine key={topic.id} icon={<MessageSquare aria-hidden="true" />} name={placeOf(chat, topic)}
      says={calls(topic) > 0 ? plural(calls(topic), 'new message') : 'Chats'} onOpen={() => { window.location.hash = routeOf(topic); }} />)}
    {count === 0 && writing === null && <DetailNone />}
    {writing !== null && <StepForm key={writing} workspaceId={workspaceId} pull={{ title: detail.title ?? pr.title ?? '', address: detail.htmlUrl ?? pr.htmlUrl ?? '', ended: state === 'Merged' || state === 'Closed', number }}
      tickets={[]} step={null} first="NOW" action={newStep(writing, [])} busy={busy} error={error} onCancel={close}
      onSave={(moment, action) => { void run(async () => { await window.bridge.addPullStep(workspaceId, number, { moment, action }); await changed(); close(); }); }} />}
    {error !== null && writing === null && <div className="pull-details__error" role="alert">{error}</div>}
    {menu !== null && <ChoiceMenu anchor={menu.anchor} label="Send a message" options={menu.choices} onPick={({ kind }) => { setMenu(null); setError(null); setWriting(kind); }} onClose={() => setMenu(null)} />}
  </DetailSection>;
}
