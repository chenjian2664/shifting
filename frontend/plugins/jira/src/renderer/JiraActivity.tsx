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

import { exactTime } from '@shifting/ui/displayText';
import { Button, SegmentedControl, Spinner, Timeline, TimelineItem, TimelineMore } from '@shifting/ui/slate';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { CalendarDays, CircleX, GitCommitHorizontal, Pencil, Plus, Reply, UserRound } from 'lucide-react';
import { ThinComposer } from '@shifting/ui/Composer';
import { ago } from '@shifting/ui/relativeTime';
import type { JiraComment, JiraLocation, JiraStatus } from '../contracts';
import { useJiraHost } from './host';
import { JiraMentionTextarea } from './mentions';
import { newsLines, type JiraChangeWords, type JiraNewsLine } from './news';
import { JiraAvatar, JiraPriorityMark, JiraStatusMark, message } from './parts';
import { jiraCommentThreads, jiraMentionPeople, jiraMentions } from './presentation';
import { useJiraTicketStates, type JiraSending } from './ticketStore';

const VIEWS = [{ value: 'all', label: 'All' }, { value: 'comments', label: 'Comments' }, { value: 'changes', label: 'Changes' }] as const;
type View = typeof VIEWS[number]['value'];
const FIRST_ENTRIES = 20;

/** The values of a change apart from its sentence, the old one quieter. */
export function ChangeParts({ parts }: { parts: JiraChangeWords[] }) {
  return parts.map((part, index) => <span key={index}>{index > 0 && (index === parts.length - 1 ? ' and ' : ', ')}{part.verb}{part.from !== null && <> {part.from} →</>}{part.to !== null && <> <b>{part.to}</b></>}</span>);
}

export function ChangeMark({ line }: { line: JiraNewsLine }) {
  const { kind, to } = line.change;
  if (kind === 'PRIORITY' && to !== null) return <JiraPriorityMark name={to} size={16} />;
  if (kind === 'STATUS') return <JiraStatusMark issue={{ status: guessed(to) }} />;
  const Icon = kind === 'ASSIGNEE' ? UserRound : kind === 'SPRINT' || kind === 'DUE' || kind === 'POINTS' ? CalendarDays : GitCommitHorizontal;
  return <Icon size={16} aria-hidden="true" />;
}

/** History names a status without its kind; the usual names say enough for a mark. */
function guessed(name: string | null): JiraStatus {
  const said = (name ?? '').toLowerCase();
  return { id: '', name: name ?? '', category: /^(done|closed|resolved|released|complete)/.test(said) ? 'done' : /^(to.?do|open|backlog|new|selected)/.test(said) ? 'new' : 'indeterminate' };
}

type Entry = { key: string; at: string; fresh: boolean; node: ReactNode };

/** A ticket's comments and changes on one line, the newest first, under the box that adds a comment. */
export function JiraActivity({ at, disabled = false, lookedAt = null, inputRef }: {
  at: JiraLocation;
  /** Nothing can be written, such as while Jira is signed out. */
  disabled?: boolean;
  /** Where the viewer stopped reading; what came later is above the line. */
  lookedAt?: string | null;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  const host = useJiraHost();
  const { Markdown, BetterWords, useUnsent } = host;
  const store = useJiraTicketStates();
  const { detail, loading, comments: sending } = store.state(at);
  const [view, setView] = useState<View>('all');
  const [whole, setWhole] = useState(false);
  const [draft, setDraft] = useUnsent(at, 'comment', '');
  const [revision, setRevision] = useState(0);
  const [reply, setReply] = useUnsent<{ threadId: string; parentId: string; to: string; body: string } | null>(at, 'reply', null);
  const [edit, setEdit] = useUnsent<{ id: string; body: string; updated: string; saving: boolean; error: string | null } | null>(at, 'edit', null);
  // Opened here, a box takes the keyboard. One that comes back with its words does not.
  const [opened, setOpened] = useState(false);
  const [wordsError, setWordsError] = useState<string | null>(null);
  const own = useRef<HTMLTextAreaElement>(null);
  const box = inputRef ?? own;
  const replyBox = useRef<HTMLTextAreaElement>(null);
  const editBox = useRef<HTMLTextAreaElement>(null);
  const people = detail === null ? [] : jiraMentionPeople(detail);
  const onWordsError = (failure: unknown | null) => setWordsError(failure === null ? null : message(failure));
  const looked = lookedAt === null ? Infinity : Date.parse(lookedAt);
  const fresh = (time: string) => Date.parse(time) > looked;
  const send = () => {
    const body = draft.trim();
    if (body === '') return;
    store.comment(at, body, null, jiraMentions(body, people));
    setDraft(''); setRevision(value => value + 1);
    // The next comment starts where this one was written, also after a press on the button, which is off by then.
    box.current?.focus({ preventScroll: true });
  };
  const answer = () => {
    const body = reply?.body.trim() ?? '';
    if (reply === null || body === '') return;
    store.comment(at, body, reply.parentId, jiraMentions(body, people));
    setReply(null);
  };
  const saveEdit = async () => {
    if (edit === null || edit.body.trim() === '') return;
    setEdit({ ...edit, saving: true, error: null });
    try { await store.act(at, () => host.bridge.editJiraComment(at, edit.id, edit.body.trim(), edit.updated, jiraMentions(edit.body, people))); setEdit(null); }
    catch (cause) { setEdit({ ...edit, saving: false, error: message(cause) }); }
  };
  const leave = (event: React.KeyboardEvent, close: () => void) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); close(); } };

  const waiting = (each: JiraSending) => <div className="jira-said__body" key={each.key}>
    <Markdown body={each.body} />
    {each.error !== null && <div className="jira-said__failed" role="alert"><CircleX size={14} aria-hidden="true" /><span>Not sent. {each.error}</span>
      <Button variant="outline" size="sm" type="button" onClick={() => store.comment(at, each.body, each.parentId, jiraMentions(each.body, people), each.key)}>Try again</Button>
      <Button variant="ghost" size="sm" type="button" onClick={() => { store.discard(at, each.key); setDraft(now => now.trim() === '' ? each.body : `${each.body}\n\n${now}`); box.current?.focus(); }}>Edit</Button>
      <Button variant="ghost" size="sm" type="button" onClick={() => store.discard(at, each.key)}>Discard</Button></div>}
  </div>;
  const state = (each: JiraSending) => each.error === null ? <span className="jira-said__sending"><Spinner size={12} />Sending</span> : 'not sent';
  const said = (value: JiraComment, threadId: string, parentId: string) => edit?.id === value.id
    ? <form className="jira-said__edit" onKeyDown={event => leave(event, () => { if (!edit.saving) setEdit(null); })} onSubmit={event => { event.preventDefault(); void saveEdit(); }}>
      <ThinComposer field={<JiraMentionTextarea people={people} textareaRef={editBox} disabled={edit.saving || disabled} aria-label="Edit comment" autoFocus={opened} value={edit.body} onValue={body => setEdit({ ...edit, body })} />}
        notice={edit.error !== null && <p className="jira-beside__error" role="alert">{edit.error}</p>}>
        <Button size="sm" type="submit" pending={edit.saving} disabled={disabled || edit.body.trim() === ''}>Save</Button>
        <Button variant="ghost" size="sm" type="button" disabled={edit.saving} onClick={() => setEdit(null)}>Cancel</Button>
        <BetterWords text={edit.body} textareaRef={editBox} workspaceId={detail?.issue.workspace?.id} disabled={edit.saving || disabled} onError={onWordsError} />
      </ThinComposer></form>
    : <div className="jira-said__body"><Markdown body={value.body} /><div className="jira-said__actions">
      <Button variant="ghost" size="xs" type="button" disabled={disabled} aria-label={`Reply to ${value.author.displayName}`} onClick={() => { setOpened(true); setReply(now => ({ threadId, parentId, to: value.author.displayName, body: now?.threadId === threadId ? now.body : '' })); }}><Reply aria-hidden="true" />Reply</Button>
      {value.mine && <Button variant="ghost" size="xs" type="button" disabled={disabled || edit?.saving === true} aria-label={value.editableText === null ? 'Edit comment in Jira' : 'Edit comment'} title={value.editableText === null ? 'Edit in Jira: this comment has formatting Shifting cannot edit' : undefined}
        onClick={() => { setOpened(true); if (value.editableText !== null) setEdit({ id: value.id, body: value.editableText, updated: value.updated, saving: false, error: null }); else if (detail !== null) void host.openInAppBrowser(`${detail.issue.url}?focusedCommentId=${encodeURIComponent(value.id)}`); }}><Pencil aria-hidden="true" />Edit</Button>}
    </div></div>;

  const entries: Entry[] = [];
  if (detail !== null && view !== 'changes') {
    for (const { comment: root, replies } of jiraCommentThreads(detail.comments)) {
      // A reply whose own parent is not loaded still answers that parent. Jira threads are one level deep.
      const parentId = root.parentId ?? root.id;
      const pending = sending.filter(each => each.parentId === parentId);
      entries.push({ key: root.id, at: root.created, fresh: fresh(root.created), node: <TimelineItem key={root.id} className="jira-said" aria-label={`Comment by ${root.author.displayName}`} icon={<JiraAvatar person={root.author} />} actor={root.author.displayName}
        action={root.parentId === null ? 'commented' : 'replied to a comment that is not loaded'} time={ago(root.created)} dateTime={root.created}>
        {said(root, root.id, parentId)}
        {(replies.length > 0 || pending.length > 0 || reply?.threadId === root.id) && <div className="jira-said__replies">
          {replies.map(value => <article key={value.id} className="jira-said__reply" aria-label={`Reply by ${value.author.displayName}`}><JiraAvatar person={value.author} />
            <div><p className="slate-tl-text"><span className="slate-tl-actor">{value.author.displayName}</span> <time className="slate-tl-time" dateTime={value.created} title={exactTime(value.created)}>{ago(value.created)}</time>
              {fresh(value.created) && !fresh(root.created) && <span className="jira-news__dot is-on" role="img" aria-label="New" title="New since you last looked" />}</p>{said(value, root.id, parentId)}</div></article>)}
          {pending.map(each => <article key={each.key} className="jira-said__reply" aria-label="Your reply"><JiraAvatar person={null} label="You" /><div><p className="slate-tl-text"><span className="slate-tl-actor">You</span> {state(each)}</p>{waiting(each)}</div></article>)}
          {reply?.threadId === root.id && <form className="jira-said__edit" onKeyDown={event => leave(event, () => setReply(null))} onSubmit={event => { event.preventDefault(); answer(); }}>
            <ThinComposer field={<JiraMentionTextarea people={people} textareaRef={replyBox} disabled={disabled} aria-label={`Reply to ${reply.to}`} autoFocus={opened} placeholder={`Reply to ${reply.to}`} value={reply.body} onValue={body => setReply({ ...reply, body })} />}>
              <Button size="sm" type="submit" title="Reply (⌘Enter)" disabled={disabled || reply.body.trim() === ''}>Reply</Button>
              <Button variant="ghost" size="sm" type="button" onClick={() => setReply(null)}>Cancel</Button>
              <BetterWords text={reply.body} textareaRef={replyBox} workspaceId={detail.issue.workspace?.id} disabled={disabled} onError={onWordsError} />
            </ThinComposer></form>}
        </div>}
      </TimelineItem> });
    }
  }
  if (detail !== null && view !== 'comments') {
    for (const line of newsLines(detail.changes)) {
      entries.push({ key: line.key, at: line.at, fresh: fresh(line.at), node: <TimelineItem key={line.key} icon={<ChangeMark line={line} />} actor={line.by?.displayName ?? 'Jira'} action={<ChangeParts parts={line.parts} />} time={ago(line.at)} dateTime={line.at} /> });
    }
    const created = detail.fieldValues.find(each => each.id === 'created')?.value;
    if (created !== undefined && Number.isFinite(Date.parse(created))) {
      entries.push({ key: 'created', at: created, fresh: false, node: <TimelineItem key="created" icon={<Plus aria-hidden="true" />} actor={detail.reporter?.displayName ?? 'Someone'} action="created the ticket" time={ago(created)} dateTime={created} /> });
    }
  }
  entries.sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
  const cut = entries.length > FIRST_ENTRIES + 2 ? FIRST_ENTRIES : entries.length;
  const shown = whole ? entries : entries.slice(0, cut);
  // The line stands where the viewer stopped reading, once there is something on both sides of it.
  const line = shown.findIndex(entry => !entry.fresh);
  return <section className="jira-activity" aria-label="Activity">
    <header><h3>Activity</h3><SegmentedControl size="sm" aria-label="Activity" options={VIEWS} value={view} onValueChange={value => { setView(value); setWhole(false); }} /></header>
    <form className="jira-composer" data-main-composer="" onSubmit={event => { event.preventDefault(); send(); }}>
      <ThinComposer field={<JiraMentionTextarea people={people} textareaRef={box} disabled={disabled} aria-label="Add a comment" placeholder="Comment, or @ someone" value={draft} onValue={setDraft} />}
        notice={wordsError !== null && <p className="jira-beside__error" role="alert">{wordsError}</p>} end={<span className="jira-muted">Posts on Jira as you</span>}>
        <Button size="sm" type="submit" title="Comment (⌘Enter)" disabled={disabled || draft.trim() === ''}>Comment</Button>
        <BetterWords key={revision} text={draft} textareaRef={box} workspaceId={detail?.issue.workspace?.id} disabled={disabled} onError={onWordsError} />
      </ThinComposer>
    </form>
    {(detail !== null || sending.length > 0) && <Timeline aria-label="Newest first">
      {view !== 'changes' && sending.filter(each => each.parentId === null).toReversed().map(each => <TimelineItem key={each.key} className="jira-said" aria-label="Your comment" icon={<JiraAvatar person={null} label="You" />} actor="You" action={state(each)}>{waiting(each)}</TimelineItem>)}
      {shown.map((entry, index) => [index === line && index > 0 ? <li key="looked" className="jira-looked"><span>You last looked here</span></li> : null, entry.node])}
      {cut < entries.length && <TimelineMore count={entries.length - cut} open={whole} onClick={() => setWhole(!whole)} />}
    </Timeline>}
    {detail === null && loading && <div className="jira-skeleton" role="status" aria-label="Loading the activity"><i /><i /><i /></div>}
    {detail !== null && entries.length === 0 && sending.length === 0 && <p className="jira-muted">{view === 'changes' ? 'Nothing changed yet.' : 'No comments yet.'}</p>}
    {detail?.commentsTruncated === true && view !== 'changes' && <p className="jira-notice">Some comments are not loaded. Open Jira to read the full discussion.</p>}
  </section>;
}
