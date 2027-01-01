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
import { ChevronRight, CircleAlert, X } from 'lucide-react';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { AttachButton } from '../../agents/AddWork';
import RoleModel from '../../agents/RoleModel';
import { dropFiles, useMessageFiles, type MessageFile } from '../../assistant/MessageFiles';
import Composer, { StopButton } from '../../Composer';
import { forgetCached, getCached, setCached } from '../../dataCache';
import type { GuideExchange } from './contracts';

const SUGGESTIONS = ['Why this approach?', 'Show a smaller example', 'Replay this step'];

export type Question = { text: string; draftKey: string; files: readonly MessageFile[] };

export type AskField = { focus: (question?: string) => void };

export default function GuideAsk({ ref, place, draftKey, workspaceId, asking, held, stoppable, answer, failure, onAsk, onStop, onShowAnswer, onClose, onFocus, anchored, interactive }: {
  ref: Ref<AskField>;
  place: string;
  draftKey: string;
  workspaceId: string;
  asking: string | null;
  held: boolean;
  stoppable: boolean;
  answer?: GuideExchange;
  failure: string | null;
  onAsk: (question: Question) => void;
  onStop: () => void;
  onShowAnswer: () => void;
  onClose: () => void;
  onFocus: () => void;
  anchored: boolean;
  interactive: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(() => getCached<string>(draftKey) ?? '');
  const [files, setFiles] = useState<readonly MessageFile[]>([]);
  const added = useMessageFiles({ files, change: setFiles, inputRef: input });
  const unsent = useRef(files);
  useEffect(() => { unsent.current = files; });
  useEffect(() => () => dropFiles(unsent.current), []);
  const change = (next: string) => {
    setDraft(next);
    if (next) setCached(draftKey, next);
    else forgetCached(draftKey);
  };
  useImperativeHandle(ref, () => ({
    focus(question) {
      if (question) change([draft, question].filter(Boolean).join('\n'));
      input.current?.focus({ preventScroll: true });
    },
  }));
  const busy = asking !== null;
  const notice = added.error ?? (draft.length > 3000 ? 'Shorten your question to 3,000 characters.' : held && draft && !busy ? 'You can send after the current step finishes.' : null);
  const ready = !busy && !held && draft.trim() !== '' && draft.length <= 3000;
  return <section className="pg-ask" aria-label="Ask the guide" onKeyDown={event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.stopPropagation();
    input.current?.blur();
    onClose();
  }}>
    <div className="pg-between pg-about"><span className="pg-quiet pg-clip" title={place}>{answer ? 'Follow up' : 'Ask about'} {place}</span>
      {(anchored || answer) ? <button type="button" className="pg-icon" aria-label="Clear question context" title="Clear question context (Esc)" onClick={onClose}><X /></button>
        : <span className="pg-quiet pg-note">?</span>}
    </div>
    {busy ? <div className="pg-answer"><p className="pg-asked">{asking}</p><p role="status"><span className="slate-shimmer">Working through your question</span></p></div>
      : answer && !failure && <div className="pg-answer" role="status"><p className="pg-asked">{answer.question}</p>
        {answer.material && <p className="pg-quiet">Updated example · {answer.material.title}</p>}
        <p className="pg-words">{answer.answer}</p>
        <button type="button" className="pg-link" onClick={onShowAnswer}>Saved in Questions<ChevronRight /></button></div>}
    {failure !== null && !busy && <div className="pg-alert" role="alert"><CircleAlert /><p>The guide couldn’t answer. <span className="pg-quiet">{failure}</span></p></div>}
    {!busy && !answer && draft === '' && <div className="pg-chips">{[interactive ? 'Compare two inputs side by side' : 'Make this interactive', ...SUGGESTIONS].map(text =>
      <button type="button" key={text} onClick={() => { change(text); input.current?.focus({ preventScroll: true }); }}>{text}</button>)}</div>}
    <Composer variant="thin" inputRef={input} aria-label="Question" placeholder={busy ? 'Waiting for an answer…' : answer ? 'Ask a follow-up…' : interactive ? 'Ask a question or change the example…' : 'What would you like me to explain?'}
      value={busy ? '' : draft} readOnly={busy} maxLength={3000} onFocus={onFocus} onChange={event => change(event.target.value)}
      add={<AttachButton title="Add files or photos (⌘U)" enabled={!busy} onAttach={added.attach} />} header={!busy && added.chips} onPaste={added.paste}
      notice={notice && <p className="pg-quiet pg-note" role="status">{notice}</p>}
      submitLabel="Send question" submitTitle="Send (Enter)" showSubmit={!busy} submitEnabled={ready} onSubmit={() => onAsk({ text: draft.trim(), draftKey, files })}
      trailingActions={busy && <StopButton variant="thin" label="Stop this answer" disabled={!stoppable} onStop={onStop} />}
      end={<RoleModel type="DEVELOPMENT" workspaceId={workspaceId} />} />
  </section>;
}
