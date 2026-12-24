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
import { useCallback, useEffect, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { filesKey, type ChatSharedFile } from '@shifting/remote/contracts';
import { Button, Failure, Loading, WaitButton } from '@shifting/ui/slate';
import { useModalDialog } from '../useModalDialog';
import { fileSize } from '../WebDownloads';
import { AskedDialog } from './AskedDialog';
import { useChat, useChatAct } from './chatStore';
import { FileIcon, FileName, SmallPicture } from './Files';
import { dayLabel } from './model';

/** Everything you sent that takes room on the server, the largest first; what you delete here goes for everyone. */
export default function SentFiles({ onClose }: { onClose: () => void }) {
  const dialog = useModalDialog();
  const room = useChat(state => state.people?.room);
  const list = useChat(state => state.files[filesKey({ which: 'mine' })]);
  const { act, error } = useChatAct();
  const [deleting, setDeleting] = useState<ChatSharedFile | null>(null);
  const memo = useChat(state => state.people?.memo?.conversation);
  const used = room?.used;
  const ask = useCallback((page: number) => act({ kind: 'listFiles', which: 'mine', page }), [act]);
  // Deleting one makes room, which the server says.
  useEffect(() => { void ask(0); }, [ask, used]);
  return <dialog ref={dialog} data-soft="dialog" className="sh-confirm-dialog chat-sent" aria-label="What you sent" onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }} onKeyDown={event => event.stopPropagation()}>
    <div className="chat-sent__head"><h2>What you sent</h2><Button type="button" variant="ghost" size="icon-sm" aria-label="Close" title="Close (Esc)" onClick={onClose}><X size={16} aria-hidden="true" /></Button></div>
    {room !== undefined && <div className="chat-sent__room"><progress value={room.used} max={room.most} aria-label="Room used" />
      <span className="chat-muted">{fileSize(room.used)} of {fileSize(room.most)}. Deleting a file here deletes it for everyone.</span></div>}
    {error !== null && list !== undefined && <p className="chat-error" role="alert">{error}</p>}
    <div className="chat-sent__files">
      {list === undefined && (error === null ? <Loading>Loading what you sent…</Loading> : <Failure title="Couldn’t load what you sent" why={error} onRetry={() => ask(0)} />)}
      {list?.count === 0 && <p className="chat-muted">You sent no pictures or files.</p>}
      {list?.files.map(each => <div key={each.file.id}>
        <span className="chat-file__icon">{each.file.picture === undefined ? <FileIcon name={each.file.name} /> : <SmallPicture file={each.file} />}</span>
        <span className="chat-two"><FileName name={each.file.name} /><span className="chat-muted chat-small chat-cut">{[...each.to === undefined ? [] : [each.to], dayLabel(each.sentAt, Date.now())].join(' · ')}</span></span>
        <span className="chat-muted">{fileSize(each.file.size)}</span>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Delete ${each.file.name}`} title="Delete" onClick={() => setDeleting(each)}><Trash2 size={16} aria-hidden="true" /></Button>
      </div>)}
      {list !== undefined && list.files.length < list.count && <WaitButton variant="ghost" size="sm" onClick={() => ask(list.page + 1)}>Show more</WaitButton>}
    </div>
    <AskedDialog asked={deleting && { title: `Delete ${deleting.file.name}?`, body: deleting.conversation === memo ? 'It goes from all your devices.' : 'It goes for everyone you sent it to.', confirm: 'Delete', action: { kind: 'dropFile', id: deleting.file.id } }} act={act} onClose={() => setDeleting(null)} />
  </dialog>;
}
