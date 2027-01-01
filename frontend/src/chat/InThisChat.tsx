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
import { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Download, Folder, ImageOff, Link, MessageSquare } from 'lucide-react';
import { hiddenBy, type ChatConversation, type ChatFileList, type ChatSharedFile } from '@shifting/remote/contracts';
import { Button, WaitButton } from '@shifting/ui/slate';
import { openGitHubReference, openWebLink } from '../githubReference';
import { checkTotals } from '../pulls/MergeBox';
import { CheckCounts } from '../pulls/PrChips';
import { PullRequestStateIcon } from '../pulls/PullRequestStateIcon';
import { fileSize } from '../WebDownloads';
import { useChat, useChatAct } from './chatStore';
import { FileIcon, FileName, SmallPicture, useCovered, useSaving, useSharedFiles } from './Files';
import { IssueIcon, linkedComment, pullState, stateWord } from './LinkCards';
import { linksOf, type ChatLink } from './links';
import { dayLabel } from './model';
import PictureViewer from './PictureViewer';
import PullStory from './PullStory';
import { usePreview, usePreviews } from './previews';

/** A group longer than this folds; pictures stand three in a row. */
const SHOWN = 5;
const PICTURES = 6;

/** Everything the messages held here link, but the ones kept from you, the last mentioned first, and the chat's pictures and files; nothing when there are none. */
export default function InThisChat({ conversation }: { conversation: ChatConversation }) {
  const people = useChat(state => state.people);
  const visible = useMemo(() => conversation.messages.filter(message => hiddenBy(people, conversation, message) === null), [conversation, people]);
  const links = useMemo(() => {
    const newest = new Map<string, ChatLink>();
    for (let i = visible.length - 1; i >= 0; i--) {
      for (const link of linksOf(visible[i])) if (!newest.has(link.key)) newest.set(link.key, link);
    }
    return [...newest.values()];
  }, [visible]);
  // An address can say issue for a pull request, so an item moves to its own group once it's read.
  const previewOf = usePreviews();
  const { pictures, others } = useSharedFiles(conversation);
  if (links.length === 0 && (pictures?.count ?? 0) + (others?.count ?? 0) === 0) return null;
  const items = (kind: 'pull' | 'issue') => links.filter(link => link.kind === 'item' && (previewOf(link.reference)?.kind ?? link.reference.kind) === kind);
  return <aside className="chat-side chat-links" aria-label={conversation.memo ? 'In your memo' : 'In this chat'}>
    <Group title="Pull requests" links={items('pull')} messages={conversation.memo ? undefined : visible} />
    <Group title="Issues" links={items('issue')} />
    <Group title="Review comments" links={links.filter(link => link.kind === 'comment')} />
    <Group title="Links" links={links.filter(link => link.kind === 'page')} />
    {pictures !== undefined && pictures.count > 0 && <Pictures list={pictures} />}
    {others !== undefined && others.count > 0 && <OtherFiles list={others} who={conversation.memo ? null : conversation.members[0]?.github.id} />}
  </aside>;
}

function Pictures({ list }: { list: ChatFileList }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<ChatSharedFile | null>(null);
  return <section className="chat-links__group">
    <h2>Pictures</h2>
    <div className="chat-links__pictures">{(all ? list.files : list.files.slice(0, PICTURES)).map(each => <Tile key={each.file.id} shared={each} onOpen={() => setOpen(each)} />)}</div>
    <More list={list} shown={PICTURES} all={all} onAll={setAll} />
    {open !== null && <PictureViewer start={open} onClose={() => setOpen(null)} />}
  </section>;
}

function Tile({ shared: { file, from }, onOpen }: { shared: ChatSharedFile; onOpen: () => void }) {
  const covered = useCovered(from);
  return <button type="button" aria-label={`Open ${file.name}`} title={covered ? 'A picture from someone who isn’t your friend' : file.name} onClick={onOpen}>
    {covered ? <span className="chat-nopic"><ImageOff size={20} aria-hidden="true" /></span> : <SmallPicture file={file} />}</button>;
}

/** `who` is you, whose files say so; null in your memo, where they all are, so each says when it came. */
function OtherFiles({ list, who }: { list: ChatFileList; who: number | undefined | null }) {
  const [all, setAll] = useState(false);
  return <section className="chat-links__group">
    <h2>Files</h2>
    {(all ? list.files : list.files.slice(0, SHOWN)).map(each => <FileRow key={each.file.id} shared={each} who={who} />)}
    <More list={list} shown={SHOWN} all={all} onAll={setAll} />
  </section>;
}

function FileRow({ shared: { file, from, sentAt }, who }: { shared: ChatSharedFile; who: number | undefined | null }) {
  const { saved, save, trouble } = useSaving(file);
  const done = saved?.state === 'completed' ? saved : null;
  return <div className="chat-links__file"><FileIcon name={file.name} />
    <span className="chat-two"><FileName name={file.name} /><span className="chat-muted chat-small chat-cut">{trouble ?? `${who === null ? dayLabel(sentAt, Date.now()) : from.id === who ? 'You' : from.login} · ${fileSize(file.size)}`}</span></span>
    {done !== null ? <Button type="button" variant="ghost" size="icon-sm" aria-label={`Show ${file.name} in Finder`} title="Show in Finder" onClick={() => void window.bridge.showWebDownload(done.id)}><Folder size={16} aria-hidden="true" /></Button>
      : <Button type="button" variant="ghost" size="icon-sm" aria-label={`Save ${file.name}`} title="Save to Downloads" disabled={saved?.state === 'progressing'} onClick={save}><Download size={16} aria-hidden="true" /></Button>}
  </div>;
}

/** Unfolds a list, and once all of what's here shows, asks for the next page of it. */
function More({ list: { which, in: place, page, files, count }, shown, all, onAll }: { list: ChatFileList; shown: number; all: boolean; onAll: (all: boolean) => void }) {
  const { act } = useChatAct();
  return <>
    {all && files.length < count && <WaitButton variant="ghost" size="sm" onClick={() => act({ kind: 'listFiles', which, in: place, page: page + 1 })}>Show more</WaitButton>}
    {count > shown && <Button type="button" variant="ghost" size="sm" aria-expanded={all} onClick={() => onAll(!all)}>{all ? 'Show fewer' : `Show all ${count}`}</Button>}
  </>;
}

function Group({ title, links, messages }: { title: string; links: ChatLink[]; /** With them, each pull request unfolds what happened with it here. */ messages?: ChatConversation['messages'] }) {
  const [all, setAll] = useState(false);
  return links.length > 0 && <section className="chat-links__group">
    <h2>{title}</h2>
    {(all ? links : links.slice(0, SHOWN)).map(link => link.kind === 'page'
      ? <button key={link.key} type="button" className="chat-pick" title={link.href} onClick={() => void openWebLink(link.href)}>
        <Link size={16} aria-hidden="true" /><Words title={link.title} under={link.where} /></button>
      : <ItemRow key={link.key} link={link} messages={messages} />)}
    {links.length > SHOWN && <Button type="button" variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${links.length}`}</Button>}
  </section>;
}

function ItemRow({ link, messages }: { link: Exclude<ChatLink, { kind: 'page' }>; messages: ChatConversation['messages'] | undefined }) {
  const row = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { reference } = link;
  const preview = usePreview(reference, row, link.kind === 'comment');
  const name = `${reference.owner}/${reference.repo} #${reference.number}`;
  const detail = preview?.kind === 'pull' ? preview.detail : null;
  const found = link.kind === 'comment' && detail !== null ? linkedComment(detail, link.comment) : null;
  const line = found === null ? null : found.payload.line ?? found.payload.originalLine;
  const item = <button ref={row} type="button" className="chat-pick" onClick={() => void (preview == null ? openWebLink(link.href) : openGitHubReference(reference, preview))}>
    {link.kind === 'comment' ? <MessageSquare size={16} aria-hidden="true" />
      : (preview?.kind ?? reference.kind) === 'pull' ? <PullRequestStateIcon size={16} pullRequest={detail === null ? null : { state: detail.mergedAt !== null ? 'merged' : pullState(detail), draft: detail.draft }} />
        : <IssueIcon state={preview?.kind === 'issue' ? preview.issue.state : ''} />}
    {found !== null ? <Words title={`${found.payload.path?.split('/').at(-1) ?? 'File'}${line === null ? '' : `:${line}`}`}
      under={`${found.comment.actor ?? 'GitHub'} on #${reference.number} · ${found.payload.resolved ? 'Resolved' : 'Unresolved'}`} />
      : link.kind === 'comment' ? <Words title={`Comment on #${reference.number}`} under={`${reference.owner}/${reference.repo}`} />
        : preview == null ? <Words title={name} />
          : <Words title={(preview.kind === 'pull' ? preview.detail.title : preview.issue.title) ?? name} under={`${name} · ${stateWord(preview)}`} />}
    {link.kind === 'item' && detail !== null && <CheckCounts checks={checkTotals(detail.checkRuns)} failedFirst />}
  </button>;
  if (messages === undefined || detail === null) return item;
  const label = open ? 'Hide what happened' : 'Show what happened';
  return <><div className="chat-links__pull">{item}<Button type="button" variant="ghost" size="icon-sm" aria-expanded={open} aria-label={`${label} with #${reference.number}`} title={label} onClick={() => setOpen(!open)}>
    {open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}</Button></div>
    {open && <PullStory messages={messages} reference={reference} detail={detail} />}</>;
}

function Words({ title, under }: { title: string; under?: string }) {
  return <span className="chat-two"><span className="chat-cut" title={title}>{title}</span>{under !== undefined && <span className="chat-muted chat-small chat-cut">{under}</span>}</span>;
}
