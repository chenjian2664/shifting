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
import { memo, useEffect, useState, type RefObject } from 'react';
import { Check, Copy, LockKeyhole, NotebookPen, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import type { ChatAction, ChatFile, ChatMessage } from '@shifting/remote/contracts';
import { clock, plural } from '@shifting/ui/displayText';
import { Message, MessageAction, MessageActions, MessageDivider } from '@shifting/ui/slate';
import MarkdownBody from '../pulls/MarkdownBody';
import { useChat } from './chatStore';
import { copyPicture, MessageFiles } from './Files';
import LinkCards from './LinkCards';
import type { LogRow } from './model';
import NotSent, { Discarded, useDiscarded } from './NotSent';

export function MemoTile({ large = false }: { large?: boolean }) {
  return <span className={`chat-memo-tile${large ? ' is-large' : ''}`}><NotebookPen size={large ? 26 : 16} aria-hidden="true" /></span>;
}

/** What can be done with a note, looked up at the click, as with a message. */
export type NoteActs = {
  act: (action: ChatAction) => Promise<boolean>;
  /** Shows one of its pictures large. */
  look: (note: ChatMessage, file: ChatFile) => void;
  edit: (note: ChatMessage) => void;
  /** Keeps it at the top, or no longer. */
  keepAtTop: (note: ChatMessage, on: boolean) => void;
  remove: (note: ChatMessage) => void;
  failed: (failure: unknown) => void;
};

/** One note of your memo beside the time you added it: nobody else writes here, so it goes without a face and a bubble. */
export const NoteRow = memo(function NoteRow({ row: { message, day, outgoing }, atTop, acts }: { row: LogRow; /** It's kept at the top. */ atTop: boolean; acts: RefObject<NoteActs> }) {
  const { text, files } = message;
  const note = outgoing === undefined ? message as ChatMessage : null;
  const picture = files?.length === 1 && files[0].picture !== undefined ? files[0] : null;
  const discarded = useDiscarded(message.id);
  return <>
    {day !== undefined && <MessageDivider>{day}</MessageDivider>}
    <Message id={message.id} continued author={null} time={clock(message.sentAt)} dateTime={new Date(message.sentAt).toISOString()} edited={message.editedAt !== undefined}
      status={outgoing === undefined || discarded ? undefined : outgoing.unsent ? 'failed' : 'sending'} failure={outgoing !== undefined && <NotSent outgoing={outgoing} act={acts.current.act} />}
      actions={note !== null && <MessageActions>
        <MessageAction icon={atTop ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />} label={atTop ? 'Don’t keep at the top' : 'Keep at the top'} onClick={() => acts.current.keepAtTop(note, !atTop)} />
        {(text !== '' || picture !== null) && <CopyAction copy={() => text !== '' || picture === null ? navigator.clipboard.writeText(text) : copyPicture(picture)} failed={failure => acts.current.failed(failure)} />}
        <MessageAction icon={<Pencil aria-hidden="true" />} label={text === '' ? 'Add words' : 'Edit'} onClick={() => acts.current.edit(note)} />
        <MessageAction icon={<Trash2 aria-hidden="true" />} label="Delete" onClick={() => acts.current.remove(note)} />
      </MessageActions>}>
      {text !== '' && <MarkdownBody typed body={text} />}
      {files !== undefined && <MessageFiles files={files} from={message.from} onOpen={note === null ? undefined : file => acts.current.look(note, file)}
        going={outgoing === undefined || outgoing.unsent ? undefined : { there: outgoing.there ?? {}, stop: file => void window.bridge.leaveOutChatFile(outgoing.id, file.id) }} />}
      <LinkCards text={text} />
      {discarded && <Discarded id={message.id} />}
    </Message>
  </>;
}, (one, next) => one.row.message === next.row.message && one.row.day === next.row.day && one.row.outgoing === next.row.outgoing && one.atTop === next.atTop);

function CopyAction({ copy, failed }: { copy: () => Promise<void>; failed: (failure: unknown) => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return <MessageAction icon={copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} label={copied ? 'Copied' : 'Copy'} onClick={() => void copy().then(() => setCopied(true), failed)} />;
}

/** Over the notes, while this Mac has no key for some of them: which devices bring it. */
export function LockedNotes({ count }: { count: number }) {
  // One that this Mac doesn't talk to can't hand it a key.
  const others = useChat(state => state.memoDevices).filter(device => !device.thisDevice && device.hasKeys !== undefined).map(device => device.name);
  return <div className="chat-memo__locked" role="status"><LockKeyhole size={16} aria-hidden="true" />
    <span className="chat-two"><span>{plural(count, 'note')} from your other devices {count === 1 ? 'is' : 'are'} still locked here</span>
      <span className="chat-muted chat-small">{others.length === 0 ? 'Only a device that added them can open them here, and none of yours is on this server now.'
        : `Open Shifting on ${new Intl.ListFormat('en-US', { type: 'disjunction' }).format(others)}. ${count === 1 ? 'It opens here by itself' : 'They open here by themselves'}.`}</span></span>
  </div>;
}

export function EmptyMemo() {
  return <div className="chat-memo__empty"><MemoTile large /><h2>Your memo</h2>
    <p>Notes, pictures and files, for you alone. They’re locked on your devices before they leave, so nobody else can open them.</p>
    <p className="chat-muted">You can also drop files on Memo in the list, from any chat.</p>
  </div>;
}
