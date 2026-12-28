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

import { useId, useRef, useState, type RefObject } from 'react';
import { Failure, Spinner } from '@shifting/ui/slate';
import { ChevronLeft, MessageSquare, Sparkle, SquarePen } from 'lucide-react';
import { AttachButton } from '../agents/AddWork';
import RoleModel from '../agents/RoleModel';
import Composer from '../Composer';
import { AboutChip, type About } from '../ContextChip';
import { conversationWhen, takesSuggestion } from '../assistant/model';
import { openReceipt } from '../assistant/openReceipt';
import type { useMessageFiles } from '../assistant/MessageFiles';
import { Opening } from '../assistant/Replying';
import Transcript from '../assistant/Transcript';
import { useReading } from '../assistant/useReading';
import { openTarget } from '../home/TodayList';
import { settingsRoute } from '../settings/routes';
import { useLoaded } from '../settings/saves';
import { moveTab } from '../tabNavigation';
import type { AssistantViewDto } from '../types';
import '../css/calendar.css';

const REACH = 'Calendar, Gmail, your work';

/**
 * The Assistant in the Calendar's right column: the conversation begun here, drawn as everywhere else with its cards and receipts, or
 * the history of the conversations begun here this last week.
 */
export function AssistantColumn({ conversation, chat, unread, history, onHistory, onOpen, onBack, onRetry, onRefresh }: {
  /** The conversation shown, until one is begun or picked. */
  conversation: string | null;
  chat: AssistantViewDto | null;
  /** Why that conversation could not be read. */
  unread: string | null;
  history: boolean;
  onHistory: (open: boolean) => void;
  /** Shows a conversation from the history, or a new one for null. */
  onOpen: (conversation: string | null) => void;
  onBack: () => void;
  onRetry: () => void;
  onRefresh: () => unknown;
}) {
  const { value: conversations, error: unlisted, read } = useLoaded(() => window.bridge.listCalendarConversations(), history);
  const panelId = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const items = chat?.items ?? [];
  const news = useReading(scroller, conversation ?? '', chat);
  const open = (id: string | null) => {
    onOpen(id);
    onHistory(false);
  };
  const act = (action: Promise<void>, message: string) => {
    setFailure(null);
    void action.catch(() => setFailure(message));
  };
  return (
    <section className="cal-sum cal-talk" aria-label="Assistant">
      <div className="cal-sum__head">
        <button type="button" className="cal-step" title="Back" aria-label="Back" onClick={onBack}><ChevronLeft size={16} aria-hidden="true" /></button>
        <Sparkle size={16} className="cal-ai" aria-hidden="true" />
        <h2 className="cal-talk__title">Assistant</h2>
        <span className="cal-sum__grow" />
        <div data-tabs="page" data-size="sm" role="tablist" aria-label="Assistant view" onKeyDown={moveTab}>
          <button type="button" role="tab" id={`${panelId}-chat`} aria-controls={panelId} aria-selected={!history}
            tabIndex={history ? -1 : 0} onClick={() => onHistory(false)}>Chat</button>
          <button type="button" role="tab" id={`${panelId}-history`} aria-controls={panelId} aria-selected={history}
            tabIndex={history ? 0 : -1} onClick={() => onHistory(true)}>History</button>
        </div>
        <button type="button" className="cal-step" title="New conversation" aria-label="New conversation" onClick={() => open(null)}>
          <SquarePen size={16} aria-hidden="true" />
        </button>
      </div>
      {/* Kept while the history shows, so the conversation keeps its place. */}
      <div className="cal-talk__place" role="tabpanel" id={history ? undefined : panelId} aria-labelledby={`${panelId}-chat`} style={history ? { display: 'none' } : undefined}>
        <div ref={scroller} className="home-chat" role="log" aria-label="Conversation" tabIndex={0}>
          {conversation !== null && items.length > 0 && (
            <Transcript conversation={conversation} chat={chat} notices={[]} chatEnabled turns onShow={openTarget} onOpenReceipt={openReceipt}
              onSettings={section => { window.location.hash = settingsRoute(section); }} onRetry={onRetry} onRefresh={onRefresh} onAnswered={onRefresh}
              onOpenNotice={id => act(window.bridge.openAppNotice(id), 'Unable to open this task.')}
              onClearNotice={id => act(window.bridge.removeAppNotice(id), 'Unable to clear this notice.')} onFailure={setFailure} />
          )}
          {conversation !== null && chat === null && <Opening unread={unread} line onRetry={onRefresh} />}
          {failure !== null && <p className="assistant-error" role="alert">{failure}</p>}
          {news}
        </div>
      </div>
      {history && (
        <div className="cal-history" role="tabpanel" id={panelId} aria-labelledby={`${panelId}-history`}>
          {conversations === null ? unlisted !== null && <Failure line title="Couldn’t load the history" why={unlisted} onRetry={read} />
            : conversations.length === 0 ? <p className="cal-side__empty">No conversations from the Calendar this last week.</p>
            : conversations.map(each => (
              <button key={each.id} type="button" className="cal-history__row" aria-current={each.id === conversation ? 'true' : undefined}
                onClick={() => open(each.id)}>
                {each.running ? <Spinner label="Working" /> : <MessageSquare size={14} aria-hidden="true" />}
                <span className="cal-cut">{each.title}</span>
                <span className="cal-small cal-muted">{conversationWhen(each.updatedAt)}</span>
              </button>
            ))}
          <p className="cal-history__note">Conversations from the Calendar are kept for 7 days.</p>
        </div>
      )}
    </section>
  );
}

/** The composer pinned under the Calendar's right column: a new conversation from the day or a summary, or the next words in the one shown. */
export function CalendarComposer({ draft, files, about, onLeaveOut, rest, placeholder, suggestion, reach, busy, error, inputRef, onDraft, onSend }: {
  draft: string;
  files: ReturnType<typeof useMessageFiles>;
  /** What the message is about, such as an event's Ask about this, as a chip above the words. */
  about: About | null;
  onLeaveOut: () => void;
  /** The placeholder while the box is one line, as it is until it is used. */
  rest: string;
  placeholder: string;
  /** The words in the placeholder that Tab or → types into an empty composer. */
  suggestion: string | null;
  /** Whether to name what the Assistant reaches from here, as the day's column does. */
  reach: boolean;
  busy: boolean;
  error: string | null;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onDraft: (text: string) => void;
  onSend: (text: string) => void;
}) {
  const text = draft.trim();
  const [used, setUsed] = useState(false);
  return (
    <div className="cal-ask" data-main-composer="" onFocus={() => setUsed(true)} onBlur={() => setUsed(false)}>
      <Composer variant="fat" inputRef={inputRef} aria-label="Ask the Assistant" placeholder={used ? placeholder : rest} value={draft} maxLength={16 * 1024} busy={busy}
        onChange={event => onDraft(event.target.value)} onPaste={files.paste} onKeyDown={event => {
          if (suggestion === null || event.defaultPrevented || !takesSuggestion(event, draft)) return;
          event.preventDefault();
          onDraft(suggestion);
        }} onSubmit={() => { if (text !== '') onSend(text); }} submitEnabled={text !== '' && !busy}
        submitLabel="Send to the Assistant" submitTitle="Send (Enter)"
        header={<><AboutChip about={about} onRemove={onLeaveOut} />{files.chips}</>}
        notice={(files.error ?? error) !== null && <p className="assistant-error" role="alert">{files.error ?? error}</p>}
        under={reach && <span className="cal-small cal-muted cal-ask__reach"><Sparkle size={12} className="cal-ai" aria-hidden="true" />Assistant · {REACH}</span>}
        end={<RoleModel type="DEVELOPMENT" />}>
        <AttachButton title="Add files or photos (⌘U)" enabled={!busy} onAttach={files.attach} />
      </Composer>
    </div>
  );
}
