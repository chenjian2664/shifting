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

import { Button, Failure, Loading, Spinner } from '@shifting/ui/slate';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { LockKeyhole, Search, X } from 'lucide-react';
import Composer from '../Composer';
import { AttachButton } from '../agents/AddWork';
import { AgentSetupNotice, useAgentAvailability } from '../agents/availability';
import { dropFiles, FileChips, type MessageFile } from '../assistant/MessageFiles';
import { useQuestionFiles } from '../assistant/questionFiles';
import type { EpicDraftDto, EpicDraftMessage, UnifiedWorkItem } from '../workitems/contracts';
import { notifyJiraChanged } from '../jira/contracts';
import MarkdownBody from '../pulls/MarkdownBody';
import { useProviderName } from '../pulls/PullRequestWorkspace';
import { unsentWords, useReviewDraft } from '../pulls/ReviewDrafts';
import { useLoaded } from '../settings/saves';
import { useAsyncAction } from '../useAsyncAction';
import { useConfirm, useModalDialog } from '../useModalDialog';
import { createLocalEpic, ticketEpicId } from './epics';
import { notifyIssueDevelopmentChanged } from './issueDevelopment';
import { errorMessage } from '../errorMessage';
import '../css/confirm-dialog.css';
import '../css/create-epic.css';

/** A message of the conversation, with what the user added to theirs. */
type Said = EpicDraftMessage & { files?: readonly MessageFile[] };
type Mode = 'talk' | 'manual';
type Source = 'LOCAL' | 'ISSUE' | 'JIRA';
/** A Local item opens by its id; a marked issue or ticket by its Epic identity, when the catalog named it by one. */
export type CreatedEpic = { kind: 'local'; itemId: string } | { kind: 'remote'; epicId: string | null };

const EMPTY: EpicDraftDto = { title: '', description: '', context: '' };
const MAX_LISTED = 50;
const MAX_MESSAGE = 8_000;
// Closing the dialog by accident keeps what was said, until the app quits; creating the Epic or Start over ends it.
const conversations = new Map<string, Said[]>();


/**
 * Creates an Epic from Home: talked through with the Development model, which asks until it can draft one and then asks to create it,
 * or made directly as Local work or from one of the workspace's issues or Jira tickets. Nothing here writes to the remote provider.
 */
export default function CreateEpicDialog({ workspaceId, marked, jiraConnected, onClose, onCreated }: {
  workspaceId: string;
  /** The workspace's Epics by identity, which the pickers leave out. */
  marked: ReadonlySet<string>;
  jiraConnected: boolean;
  onClose: () => void;
  /** Closes the dialog, which waits for it. */
  onCreated: (created: CreatedEpic) => void | Promise<void>;
}) {
  const issueProvider = useProviderName();
  const dialog = useModalDialog();
  const titleId = useId();
  const [mode, setMode] = useState<Mode>('talk');
  const [source, setSource] = useState<Source>('LOCAL');
  const [fields, setFields] = useReviewDraft<EpicDraftDto>('fields', EMPTY, unsentWords(workspaceId, 'epic'));
  // One id for every attempt: creating is idempotent for the same request, so a retry never makes a second item.
  const [itemId] = useState(() => crypto.randomUUID());
  const { busy, error, setError, run } = useAsyncAction();
  /** The issue or ticket whose own button was pressed. */
  const [marking, setMarking] = useState<string | null>(null);

  const createLocal = (value: EpicDraftDto): Promise<void> => run(async () => {
    await createLocalEpic(workspaceId, { id: itemId, title: value.title.trim(), description: value.description, context: value.context });
    dropFiles((conversations.get(workspaceId) ?? []).flatMap(message => message.files ?? []));
    conversations.delete(workspaceId);
    setFields(EMPTY);
    await onCreated({ kind: 'local', itemId });
  });

  const markRemote = (item: UnifiedWorkItem): Promise<void> => {
    setMarking(item.id);
    return run(async () => {
      const key = item.reference?.key;
      if (key === undefined) return;
      if (item.source === 'ISSUE') {
        const number = Number(key.slice(key.lastIndexOf('#') + 1));
        await window.bridge.setWorkspaceIssueEpic(workspaceId, number, true);
        notifyIssueDevelopmentChanged();
        await onCreated({ kind: 'remote', epicId: item.id.startsWith('ISSUE:') ? item.id : null });
      }
      else {
        // A ticket's key is connection:cloud:issue.
        const [connectionId, ...rest] = key.split(':');
        const issueId = rest.pop() ?? '';
        const cloudId = rest.join(':');
        await window.bridge.setJiraEpic({ connectionId, cloudId, issueId }, true);
        notifyJiraChanged();
        await onCreated({ kind: 'remote', epicId: ticketEpicId({ cloudId, id: issueId }) });
      }
    });
  };
  const confirm = useConfirm({ pending: busy, disabled: mode !== 'manual' || source !== 'LOCAL' || fields.title.trim() === '', error, onConfirm: () => { void createLocal(fields); } });
  const why = error !== null && <p className="dialog-error" role="alert">{error}</p>;

  const sources: [Source, string][] = [['LOCAL', 'Local'], ['ISSUE', `${issueProvider} issue`], ...(jiraConnected ? [['JIRA', 'Jira ticket'] as [Source, string]] : [])];
  return (
    <dialog ref={dialog} data-soft="dialog" className="sh-confirm-dialog create-epic" aria-labelledby={titleId} aria-modal="true" aria-busy={busy}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) onClose();
      }}
      onKeyDown={(event) => { event.stopPropagation(); confirm.onKeyDown(event); }}>
      <header className="create-epic__head">
        <h2 id={titleId} className="sh-confirm-dialog__title">Create Epic</h2>
        <button type="button" className="create-epic__close" aria-label="Close Create Epic" title="Close (Esc)" disabled={busy} onClick={onClose}><X size={16} aria-hidden="true" /></button>
      </header>
      <div className="create-epic__tabs" data-tabs="choice" role="group" aria-label="How to create the Epic">
        <button type="button" aria-pressed={mode === 'talk'} onClick={() => { setMode('talk'); setError(null); }}>Talk it through</button>
        <button type="button" aria-pressed={mode === 'manual'} onClick={() => { setMode('manual'); setError(null); }}>Create yourself</button>
      </div>
      {mode === 'talk'
        ? <Talk workspaceId={workspaceId} creating={busy} why={why} onCreate={createLocal} onEdit={(draft) => {
          setFields(draft);
          setSource('LOCAL');
          setMode('manual');
          setError(null);
        }} />
        : <>
          <div className="create-epic__sources" data-tabs="page" data-size="sm" role="group" aria-label="Create the Epic from">
            {sources.map(([value, label]) => (
              <button type="button" key={value} aria-pressed={source === value} onClick={() => { setSource(value); setError(null); }}>{label}</button>
            ))}
          </div>
          {source === 'LOCAL'
            ? <LocalForm fields={fields} creating={busy} why={why} button={confirm.button} onChange={setFields} onCreate={() => { void createLocal(fields); }} />
            : <Picker workspaceId={workspaceId} issueProvider={issueProvider} source={source} marked={marked} marking={busy ? marking : null} why={why} onPick={(item) => { void markRemote(item); }} />}
        </>}
    </dialog>
  );
}

function Talk({ workspaceId, creating, why, onCreate, onEdit }: {
  workspaceId: string;
  creating: boolean;
  /** Why it could not be created. */
  why: ReactNode;
  onCreate: (draft: EpicDraftDto) => Promise<void>;
  onEdit: (draft: EpicDraftDto) => void;
}) {
  const availability = useAgentAvailability(workspaceId);
  const [messages, setMessages] = useState<Said[]>(() => conversations.get(workspaceId) ?? []);
  // Saved as it changes, never from an effect: creating the Epic clears the conversation, and a later save must not bring it back.
  const update = (next: Said[]): void => {
    conversations.set(workspaceId, next);
    setMessages(next);
  };
  const [text, setText] = useReviewDraft('words', '', unsentWords(workspaceId, 'epic'));
  const [waiting, setWaiting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const alive = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const files = useQuestionFiles(`epic:${workspaceId}`, box, messages.reduce((sum, message) => sum + (message.files?.length ?? 0), 0));
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages]);

  const ask = async (conversation: Said[]): Promise<void> => {
    setWaiting(true);
    setFailure(null);
    try {
      const kept = conversation.flatMap((message, index) => (message.files ?? []).map(({ id, title }) => ({ message: index, id, title })));
      const reply = await window.bridge.draftEpic(workspaceId, conversation.map(({ role, text: said, draft }) => ({ role, text: said, ...draft && { draft } })), ...kept.length === 0 ? [] : [kept]);
      if (!alive.current) return;
      // A yes in words approves the draft the user saw, never one this reply changed.
      const shown = conversation.findLast((message) => message.draft !== undefined)?.draft;
      update([...conversation, { role: 'AGENT', text: reply.message, ...(reply.draft === null ? {} : { draft: reply.draft }) }]);
      setWaiting(false);
      if (reply.create && shown !== undefined) await onCreate(shown);
    }
    catch (cause) {
      if (!alive.current) return;
      setFailure(errorMessage(cause));
      setWaiting(false);
    }
  };
  const send = (): void => {
    const words = text.trim();
    if (words === '' || waiting || creating) return;
    const going = files.take();
    const next: Said[] = [...messages, { role: 'USER', text: words, ...going.length > 0 && { files: going } }];
    update(next);
    setText('');
    void ask(next);
  };

  if (!availability.loading && !availability.development) {
    return <div className="create-epic__talk is-unavailable"><AgentSetupNotice workspaceId={workspaceId} /><p className="create-epic__hint">Or choose Create yourself.</p></div>;
  }
  const latest = messages.findLastIndex((message) => message.draft !== undefined);
  // The reply never came: it failed, or the dialog closed while the agent was answering.
  const unanswered = !waiting && messages.at(-1)?.role === 'USER';
  const attach = <AttachButton title="Add files or photos (⌘U)" enabled={!waiting && !creating} onAttach={files.attach} />;
  return (
    <div className="create-epic__talk">
      <div className="create-epic__log" role="log" aria-label="Conversation about the Epic">
        {messages.length === 0 && <h3 className="create-epic__ask">What should this Epic achieve?</h3>}
        {messages.map((message, index) => {
          const draft = index === latest ? message.draft : undefined;
          return (
            <div key={index} className={`create-epic__message is-${message.role === 'USER' ? 'user' : 'agent'}`}>
              <FileChips files={message.files ?? []} />
              {message.role === 'USER' ? <p>{message.text}</p> : <MarkdownBody body={message.text} />}
              {draft !== undefined && <DraftCard draft={draft} creating={creating} disabled={waiting} onCreate={() => { void onCreate(draft); }} onEdit={() => onEdit(draft)} />}
            </div>
          );
        })}
        {waiting && <div className="create-epic__message is-agent is-waiting" role="status"><Spinner />Thinking…</div>}
        {unanswered && (
          <div className="create-epic__retry" role={failure === null ? undefined : 'alert'}>
            <span>{failure ?? 'No reply yet.'}</span>
            <Button variant="outline" size="sm" type="button" className="sh-button" disabled={creating} onClick={() => { void ask(messages); }}>Ask again</Button>
          </div>
        )}
        <div ref={end} />
      </div>
      {why}
      <Composer variant={messages.length === 0 ? 'fat' : 'thin'} aria-label="Message the agent about the Epic" placeholder={messages.length === 0 ? 'The agent asks what it needs, then drafts it for you to approve' : 'Reply to the agent'}
        inputRef={box} onPaste={files.paste} header={files.chips} add={messages.length > 0 && attach}
        notice={files.error !== null && <p className="dialog-error" role="alert">{files.error}</p>}
        autoFocus value={text} maxLength={MAX_MESSAGE} onChange={(event) => setText(event.target.value)} busy={waiting} onSubmit={send}
        submitEnabled={text.trim() !== '' && !waiting && !creating} submitLabel="Send to the agent" submitTitle="Send (Enter)">
        {messages.length === 0 ? attach : (
          <button type="button" className="agt-compose__chip" disabled={waiting || creating} onClick={() => { dropFiles(messages.flatMap(message => message.files ?? [])); update([]); setFailure(null); }}>Start over</button>
        )}
      </Composer>
    </div>
  );
}

function DraftCard({ draft, creating, disabled, onCreate, onEdit }: { draft: EpicDraftDto; creating: boolean; disabled: boolean; onCreate: () => void; onEdit: () => void }) {
  return (
    <section className="create-epic__draft" aria-label={`Draft Epic: ${draft.title}`}>
      <span className="create-epic__label">Draft Epic</span>
      <h3 className="create-epic__draft-title">{draft.title}</h3>
      {draft.description !== '' && <MarkdownBody body={draft.description} />}
      {draft.context !== '' && <>
        <span className="create-epic__label">Context</span>
        <MarkdownBody body={draft.context} />
      </>}
      <div className="create-epic__actions">
        <Button variant="outline" size="sm" type="button" className="sh-button" disabled={creating || disabled} onClick={onEdit}>Edit</Button>
        <Button size="sm" type="button" className="sh-button sh-button--primary" pending={creating} disabled={disabled} onClick={onCreate}>Create Epic</Button>
      </div>
    </section>
  );
}

function LocalForm({ fields, creating, why, button, onChange, onCreate }: {
  fields: EpicDraftDto;
  creating: boolean;
  why: ReactNode;
  button: RefObject<HTMLButtonElement | null>;
  onChange: (fields: EpicDraftDto) => void;
  onCreate: () => void;
}) {
  return (
    <div className="create-epic__form">
      <label>Title<input className="sh-input" autoFocus required maxLength={500} placeholder="What should this Epic deliver?" value={fields.title}
        onChange={(event) => onChange({ ...fields, title: event.target.value })} /></label>
      <label>Description<textarea className="sh-input" rows={6} maxLength={32_000} value={fields.description} onChange={(event) => onChange({ ...fields, description: event.target.value })}
        placeholder="What it delivers and why, what is in and out of scope, and how to know it is done." /></label>
      <label>Context<textarea className="sh-input" rows={4} maxLength={32_000} value={fields.context} onChange={(event) => onChange({ ...fields, context: event.target.value })}
        placeholder="Background, constraints, links and decisions that planning its work will need." /></label>
      <p className="create-epic__note"><LockKeyhole size={14} aria-hidden="true" />Stays local until you publish it.</p>
      {why}
      <div className="create-epic__actions">
        <Button ref={button} size="sm" type="button" className="sh-button sh-button--primary" pending={creating} disabled={!creating && fields.title.trim() === ''} onClick={onCreate}>Create Epic</Button>
      </div>
    </div>
  );
}

/** The workspace's open issues or tickets that can become an Epic: not one already, and not work in another Epic. */
function Picker({ workspaceId, issueProvider, source, marked, marking, why, onPick }: {
  workspaceId: string;
  issueProvider: string;
  source: 'ISSUE' | 'JIRA';
  marked: ReadonlySet<string>;
  /** The one that is being marked. */
  marking: string | null;
  why: ReactNode;
  onPick: (item: UnifiedWorkItem) => void;
}) {
  const { value: items, error, read } = useLoaded(() => window.bridge.listUnifiedWorkItems(workspaceId));
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase();
  const found = (items ?? []).filter((item) => item.source === source && !item.closed && item.reference !== null && !marked.has(item.id)
    && item.work?.isEpic !== true && !item.work?.epicId && (words === '' || `${item.reference.label} ${item.title}`.toLowerCase().includes(words)));
  const issue = source === 'ISSUE';
  return (
    <div className="create-epic__picker">
      <label className="create-epic__search">
        <Search size={14} aria-hidden="true" />
        <input className="sh-input" autoFocus aria-label={issue ? 'Find an open issue' : 'Find a Jira ticket'} placeholder={issue ? 'Find an issue by number or title' : 'Find a ticket by key or title'}
          value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <div className="create-epic__results" role="list" aria-label={issue ? 'Open issues' : 'Jira tickets'}>
        {error !== null ? <Failure title={issue ? 'Couldn’t load the open issues' : 'Couldn’t load the Jira tickets'} why={error} onRetry={read} />
          : items === null && <Loading className="p-0 text-xs">Loading…</Loading>}
        {found.slice(0, MAX_LISTED).map((item) => (
          <div role="listitem" className="create-epic__result" key={item.id}>
            <span className="create-epic__ref">{item.reference?.label}</span>
            <span className="create-epic__result-title" title={item.title}>{item.title}</span>
            <Button variant="outline" size="sm" type="button" className="sh-button" pending={marking === item.id} disabled={marking !== null && marking !== item.id} onClick={() => onPick(item)}>Mark as Epic</Button>
          </div>
        ))}
        {items !== null && found.length === 0 && (
          <p className="create-epic__hint">{words !== '' ? 'Nothing matches.' : issue ? 'No open issue in this workspace can become an Epic.'
            : 'No Jira ticket in this workspace can become an Epic. Assign a ticket to this workspace in Jira first.'}</p>
        )}
      </div>
      {why}
      <p className="create-epic__note"><LockKeyhole size={14} aria-hidden="true" />The Epic is local to Shifting; the {issue ? `issue on ${issueProvider}` : 'ticket in Jira'} stays unchanged.</p>
    </div>
  );
}
