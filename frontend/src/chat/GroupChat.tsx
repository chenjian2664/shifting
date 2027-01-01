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
import { useEffect, useMemo, useRef, useState } from 'react';
import { Ellipsis, EyeOff, Hash, LogOut, MessageSquare, PanelRight, Pencil, Plus, UsersRound, X } from 'lucide-react';
import { hiddenBy, type ChatConversation, type ChatGroup, type ChatMessage } from '@shifting/remote/contracts';
import { badgeCount, plural, refText } from '@shifting/ui/displayText';
import { Button, ChannelAvatar } from '@shifting/ui/slate';
import { openGitHubReference, type GitHubReference } from '../githubReference';
import { checkTotals } from '../pulls/MergeBox';
import { RenameField, RowMenu, type OpenRowMenu, type RowMenuItem } from '../WorkRowMenu';
import { AskedDialog, type Asked } from './AskedDialog';
import { PinsPanel, SearchPanel } from './Beside';
import { NewTopic } from './ChatDialogs';
import { useChat, useChatAct } from './chatStore';
import { BackToChats, BesideButtons, ChatPane, earlyChat, foldedItems, keepItems } from './DirectChat';
import { threadStart } from './githubReplies';
import GroupDetails from './GroupDetails';
import InThisChat from './InThisChat';
import { ItemIcon, linkedComment, stateWord } from './LinkCards';
import { linksOf, topicAbout } from './links';
import { calls, cleaned, nothingIn, routeOf, topicsOf } from './model';
import { usePreview, usePreviews, usePreviewViewer } from './previews';
import { useFindHere } from './search';
import { Talk } from './Talk';
import { useComing } from './useComing';
import { useWaitingFiles } from './waitingFiles';

/** One topic of a group, under the strip of all its topics; beside it a thread, or who is in the group. */
export default function GroupChat({ topicID }: { topicID: string }) {
  const state = useChat(all => all);
  const topic = state.conversations[topicID];
  const group = state.groups[topic?.topic?.group ?? ''];
  // A thread opened from what a search found goes back to it.
  const [side, setSide] = useState<'details' | 'search' | 'pins' | { topic: string; thread: ChatMessage; from: 'search' | null } | null>(null);
  const [menu, setMenu] = useState<OpenRowMenu | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [starting, setStarting] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string; label: string; anchor: HTMLElement } | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const { act, error } = useChatAct();
  const coming = useComing();
  useFindHere(() => setSide('search'));
  const people = useMemo(() => group?.people.map(each => each.github), [group?.people]);

  if (topic?.topic === undefined || group === undefined) {
    if (coming === null) return <ChatPane label="Group"><div className="chat-none"><p>You aren’t in this group, or you hid this topic.</p><a href="#/chats">All chats</a></div></ChatPane>;
    return earlyChat('Group', <Talk key={topicID} early name="this group" conversation={undefined} topicID={topicID} placeholder="Message" empty={coming} deleting="" />);
  }
  const you = topic.members[0].github.id;
  const admin = group.people.some(each => each.github.id === you && each.admin);
  const general = topic.id === group.general;
  const { name } = topic.topic;
  const about = topicAbout(name);
  const opened = side === null || typeof side === 'string' ? null : side;
  const find = (id: string) => topic.messages.find(message => message.id === id) ?? topic.past?.messages.find(message => message.id === id);
  // Another topic's stays out of this one; a message no longer held, after a long time away, stands as it was.
  const under = opened === null || opened.topic !== topic.id ? null : find(opened.thread.id) ?? opened.thread;

  const rename = (id: string, now: string, label: string) => { if (title.current !== null) setRenaming({ id, name: now, label, anchor: title.current }); };
  const items: RowMenuItem[] = [
    ...(general ? [] : [
      ...(admin ? [{ label: 'Rename topic', icon: <Pencil aria-hidden="true" />, run: () => rename(topic.id, name, 'Topic name') }] : []),
      { label: 'Hide topic until the next message', icon: <EyeOff aria-hidden="true" />, run: () => {
        void act({ kind: 'hide', conversation: topic.id }).then(went => { if (went) window.location.hash = `#/chats/topic/${group.general}`; });
      } }, 'separator'] satisfies RowMenuItem[]),
    ...keepItems(group, act, ' group'),
    ...(admin ? [{ label: 'Rename group', icon: <Pencil aria-hidden="true" />, run: () => rename(group.id, group.name, 'Group name') }] : []),
    { label: 'Leave group', icon: <LogOut aria-hidden="true" />, destructive: true, run: () => setAsked({ title: `Leave ${group.name}?`, confirm: 'Leave group', action: { kind: 'removePerson', group: group.id, githubID: you },
      body: group.people.length === 1 ? 'You’re the last one in it, so the group and its messages go too.' : 'Your messages stay. To come back you need a link, or an admin who adds you.' }) },
  ];

  return <><ChatPane label={group.name}>
    <header className="chat-head">
      <BackToChats />
      <ChannelAvatar className="chat-group-icon"><UsersRound aria-hidden="true" /></ChannelAvatar>
      <div className="chat-two"><h2 ref={title}>{group.name}</h2><span className="chat-muted chat-small chat-cut">{plural(group.people.length, 'person', 'people')}{group.muted && ' · Muted'}</span></div>
      <BesideButtons side={side} onSide={setSide} />
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Group details" title="Group details" aria-pressed={side === 'details'} onClick={() => setSide(side === 'details' ? null : 'details')}><PanelRight size={16} aria-hidden="true" /></Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="More" title="More" aria-haspopup="menu"
        onClick={event => setMenu(menu === null ? { label: 'Group', items: [...foldedItems(event.currentTarget, setSide), ...items], anchor: event.currentTarget } : null)}><Ellipsis size={16} aria-hidden="true" /></Button>
    </header>
    <nav className="chat-topics" aria-label="Topics">
      <div className="chat-topics__all" data-tabs="page" data-size="sm">{topicsOf(state, group).map(each => <TopicTab key={each.id} topic={each} active={each.id === topic.id} />)}</div>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="New topic" title="New topic: a pull request, an issue or a subject" onClick={() => setStarting(true)}><Plus size={16} aria-hidden="true" /></Button>
    </nav>
    {about !== null && <TopicAbout {...about} />}
    {error !== null && <p className="chat-error chat-head__error" role="alert">{error}</p>}
    <Talk key={topic.id} name={about?.short ?? name} conversation={topic} people={people} admin={admin} deleting="It goes for everyone in the group." openThread={under?.id}
      empty={coming ?? `${nothingIn(state.people, topic, general ? 'No messages yet' : 'No messages about this yet')}.`} placeholder={`Message ${general ? group.name : about?.short ?? name}`}
      onThread={id => { const thread = find(id); if (thread !== undefined) setSide({ topic: topic.id, thread, from: side === 'search' ? side : opened?.from ?? null }); }} />
    <RowMenu menu={menu} onClose={() => setMenu(null)} />
    <AskedDialog asked={asked} onClose={() => setAsked(null)} />
    {renaming !== null && <RenameField title={renaming.name} label={renaming.label} anchor={renaming.anchor} onClose={() => setRenaming(null)}
      onRename={next => { const words = cleaned(next); if (words !== '') void act({ kind: 'rename', id: renaming.id, name: words }); }} />}
    {starting && <NewTopic group={group} onClose={() => setStarting(false)} />}
  </ChatPane>
  {under !== null ? <Thread key={under.id} under={under} topic={topic} group={group} people={people} admin={admin} onClose={() => setSide(opened?.from ?? null)} />
    : side === 'search' ? <SearchPanel within={group.id} onClose={() => setSide(null)} />
      : side === 'pins' ? <PinsPanel key={topic.id} conversation={topic} onClose={() => setSide(null)} />
        : side === 'details' ? <GroupDetails group={group} you={you} admin={admin} onClose={() => setSide(null)} />
          : <InThisChat conversation={topic} />}</>;
}

function TopicTab({ topic, active }: { topic: ChatConversation; active: boolean }) {
  const tab = useRef<HTMLAnchorElement>(null);
  useEffect(() => { if (active) tab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active]);
  const name = topic.topic?.name ?? '';
  const about = topicAbout(name);
  const waits = calls(topic);
  return <a ref={tab} className="chat-topic" href={routeOf(topic)} aria-current={active ? 'page' : undefined} title={refText(name)}>
    {about === null ? <Hash size={14} aria-hidden="true" /> : <TopicIcon reference={about.reference} />}
    <span className="chat-cut">{about?.short ?? name}</span>
    {waits > 0 && <span className="slate-convo-unread" aria-label={`${waits} unread`}>{badgeCount(waits)}</span>}
  </a>;
}

/** What the topic is about, under the tabs: how it stands, its whole title, and the way to it. Until it is read, or where it can't be, the topic's own name says it. */
function TopicAbout({ reference, short }: { reference: GitHubReference; short: string }) {
  const place = useRef<HTMLButtonElement>(null);
  const preview = usePreview(reference, place);
  const read = preview == null ? null : preview.kind === 'pull' ? preview.detail : preview.issue;
  const title = read?.title ?? (short.replace(/^#\d+\s*/, '') || short);
  const checks = preview?.kind === 'pull' ? checkTotals(preview.detail.checkRuns) : null;
  return <button ref={place} type="button" className="chat-pin chat-about" title={`Open ${title}`} onClick={() => void openGitHubReference(reference, preview)}>
    <ItemIcon preview={preview} />
    <span className="chat-cut">{title}</span>
    <span className="chat-muted chat-small">{reference.repo} #{reference.number}</span>
    {preview != null && <span className="chat-about__facts chat-muted chat-small">{[read?.author, stateWord(preview)].filter(Boolean).join(' · ')}
      {checks !== null && checks.failed > 0 ? <span className="chat-error"> · {checks.failed} failing</span> : checks !== null && checks.pending > 0 && ` · ${checks.pending} running`}</span>}
  </button>;
}

/** The state of what a topic is about, read while its tab is in view. */
function TopicIcon({ reference }: { reference: GitHubReference }) {
  const place = useRef<HTMLSpanElement>(null);
  const preview = usePreview(reference, place);
  return <span ref={place} className="chat-topic__icon"><ItemIcon preview={preview} size={14} /></span>;
}

/** The replies under one message, which stay out of the topic. Under a review comment they can go to GitHub too. */
function Thread({ under, topic, group, people, admin, onClose }: { under: ChatMessage; topic: ChatConversation; group: ChatGroup; people: ChatMessage['from'][] | undefined; admin: boolean; onClose: () => void }) {
  const [also, setAlso] = useState<string | null>(null);
  const previewOf = usePreviews();
  const hidden = useChat(state => hiddenBy(state.people, topic, under));
  const comments = hidden === null ? linksOf(under).filter(link => link.kind === 'comment') : [];
  const link = comments.length === 1 ? comments[0] : undefined;
  const preview = link && previewOf(link.reference);
  const viewer = usePreviewViewer();
  // Only a comment you can read is one you can answer; its card in the thread reads it.
  const start = link !== undefined && preview?.kind === 'pull' ? threadStart(linkedComment(preview.detail, link.comment)?.payload) : null;
  const pull = link && `${link.reference.owner}/${link.reference.repo} #${link.reference.number}`;
  const target = `${viewer?.accountId} ${pull} ${start} ${link?.comment}`;
  // You ticked it for that one alone, and whoever wrote the message can still change what it links.
  if (also !== null && also !== target) setAlso(null);
  const name = topic.topic?.name ?? '';
  // GitHub lets no app add a file to a comment.
  const files = useWaitingFiles(under.id);
  const alone = files.length === 0 ? `on ${pull}` : `without the ${files.every(file => file.url !== undefined) ? 'picture' : 'file'}${files.length === 1 ? '' : 's'}`;
  return <aside className="chat-side chat-beside chat-thread" aria-label="Thread">
    <header className="chat-beside__head">
      <MessageSquare size={16} aria-hidden="true" />
      <div className="chat-two"><h2>Thread</h2><span className="chat-muted chat-small chat-cut">{group.name} · {topicAbout(name)?.short ?? name}</span></div>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Close thread" title="Close thread" onClick={onClose}><X size={16} aria-hidden="true" /></Button>
    </header>
    <Talk name={name} conversation={topic} under={under} people={people} admin={admin} deleting="It goes for everyone in the group." empty="No replies yet." placeholder="Reply in thread"
      end={link === undefined || start === null || viewer === undefined ? undefined : <label className="chat-also" title={`Posts the same words to this review thread on GitHub as ${viewer.login}`}>
        <input type="checkbox" checked={also !== null} onChange={event => setAlso(event.target.checked ? target : null)} />Also reply on GitHub as {viewer.login}, {alone}</label>}
      review={also === target && link !== undefined && start !== null && viewer !== undefined ? { ...viewer, reference: link.reference, comment: link.comment, start } : undefined} />
  </aside>;
}
