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
import { MOST_TEXT, type ChatAction, type ChatOutgoing, type ChatRefusal } from '@shifting/remote/contracts';
import { Button } from '@shifting/ui/slate';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Composer from '../Composer';
import { ConfirmDialog } from '../ConfirmDialog';
import { createListeners } from '../listeners';
import { useAsyncAction } from '../useAsyncAction';
import { currentChat, useChat } from './chatStore';
import { cleaned } from './model';
import { addFiles, clearFiles, leaveOut, takeFiles, useWaitingFiles } from './waitingFiles';

/** After "Not sent.", why its files didn't go, where you can do something about it. */
const WHY: Record<ChatRefusal, string> = { room: 'You have no room left on this server.', disk: 'The server’s disk is nearly full.', day: 'That’s more than the server takes from you in a day.' };
/** How long a message you discarded can be taken back. */
const UNDO_MS = 5000;

// The messages discarded a moment ago. They go at their time wherever the window is by then.
const discarded = new Map<string, ReturnType<typeof setTimeout>>();
const { subscribe, notify } = createListeners();

function keep(id: string): void {
  clearTimeout(discarded.get(id));
  discarded.delete(id);
  notify();
}

function discard(id: string): void {
  discarded.set(id, setTimeout(() => void window.bridge.discardChatMessage(id).catch(() => undefined).then(() => keep(id)), UNDO_MS));
  notify();
}

export const isDiscarded = (id: string): boolean => discarded.has(id);
export const useDiscarded = (id: string): boolean => useSyncExternalStore(subscribe, () => isDiscarded(id), () => false);

/** Whether the button about to go has the keyboard, which then goes on from the one in its place. */
const pressed = (id: string): boolean => document.activeElement?.closest(`[id="${id}"] .slate-msg-status`) != null;

/** In the place of "Not sent." once it's discarded. */
export function Discarded({ id }: { id: string }) {
  return <div className="slate-msg-status" role="status">Discarded
    <button type="button" className="slate-msg-link" autoFocus={pressed(id)} onClick={() => keep(id)}>Undo</button>
  </div>;
}

/** What to do about a message that didn't go. */
export default function NotSent({ outgoing, act }: { outgoing: ChatOutgoing; act: (action: ChatAction) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false);
  const { unsent: _unsent, sentAt: _sentAt, there: _there, why, missingFiles, ...again } = outgoing;
  return <>{why !== undefined && ` ${WHY[why]}`}
    {missingFiles ? <button type="button" className="slate-msg-link" onClick={() => setEditing(true)}>Edit and resend</button>
      : <button type="button" className="slate-msg-link" onClick={() => void act({ kind: 'send', ...again })}>Try again</button>}
    <button type="button" className="slate-msg-link" autoFocus={pressed(outgoing.id)} onClick={() => discard(outgoing.id)}>Discard</button>
    {editing && createPortal(<RestoreMessage outgoing={outgoing} onClose={() => setEditing(false)} />, document.body)}
  </>;
}

/** The original draft might already have new words and files. Give this outbox item its own composer. */
function RestoreMessage({ outgoing, onClose }: { outgoing: ChatOutgoing; onClose: () => void }) {
  const { id, conversation, githubID, thread, replyTo } = outgoing;
  const { membership, people, conversations } = useChat(state => state);
  const room = people?.room;
  const key = useId();
  const files = useWaitingFiles(key);
  const [draft, setDraft] = useState(outgoing.text);
  const [missing, setMissing] = useState(outgoing.files ?? []);
  const { busy, error, run } = useAsyncAction();
  const picker = useRef<HTMLInputElement>(null);
  const replacing = useRef<string | null>(null);
  useEffect(() => () => clearFiles(key), [key]);
  const pick = (file: string | null) => { replacing.current = file; picker.current?.click(); };
  const remove = (file: string) => setMissing(held => held.filter(each => each.id !== file));
  const add = (file: File) => void run(async () => {
    if (!room) return;
    const [trouble] = await addFiles(key, [file], room, conversation !== undefined && conversations[conversation]?.memo);
    if (trouble) throw new Error(trouble.words);
    if (replacing.current !== null) remove(replacing.current);
  });
  const text = cleaned(draft);
  const ready = missing.length === 0 && (text !== '' || files.length > 0) && text.length <= MOST_TEXT && files.every(file => file.ready !== null);
  const submit = () => void run(async () => {
    const taken = takeFiles(key);
    try {
      await taken.given();
      if (membership === undefined || currentChat().membership !== membership || !currentChat().outbox.includes(outgoing)) throw new Error('This message is no longer waiting.');
      await window.bridge.chat({ kind: 'send', id, conversation, githubID, thread, replyTo, text, ...(taken.files.length === 0 ? {} : { files: taken.files }) }, { membership, retry: true });
      onClose();
    }
    catch (failure) {
      if (currentChat().outbox.includes(outgoing)) taken.back();
      throw failure;
    }
  });
  return <ConfirmDialog title="Edit and resend" confirmLabel="Send" confirmDisabled={!ready} pending={busy} error={error} onConfirm={submit} onCancel={onClose}>
    {missing.length > 0 && <p>Shifting no longer has these files. Attach each one again or leave it out.</p>}
    {missing.map(file => <p key={file.id}>{file.name}{' '}
      <Button variant="outline" size="sm" disabled={busy || !room} onClick={() => pick(file.id)}>Attach again</Button>{' '}
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => remove(file.id)}>Leave out</Button>
    </p>)}
    {files.map(file => <p key={file.id}>{file.name}{' '}
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => leaveOut(key, file.id)}>Leave out</Button>
    </p>)}
    {missing.length === 0 && room && <Button variant="outline" size="sm" disabled={busy} onClick={() => pick(null)}>Add file</Button>}
    <input ref={picker} type="file" hidden aria-label="Attach file" onChange={event => {
      const file = event.target.files?.[0];
      if (file) add(file);
      event.target.value = '';
    }} />
    <Composer variant="thin" toPeople aria-label="Unsent message" value={draft} maxLength={MOST_TEXT} onChange={event => setDraft(event.target.value)}
      disabled={busy} showSubmit={false} onSubmit={submit} submitEnabled={ready && !busy} />
  </ConfirmDialog>;
}
