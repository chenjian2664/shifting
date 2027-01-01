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
import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Download, Folder, MessageSquare } from 'lucide-react';
import { chatFileAddress, fileRemoved, type ChatSharedFile } from '@shifting/remote/contracts';
import { ImageViewer } from '../agents/ImageAttachment';
import { errorMessage } from '../errorMessage';
import { useChat } from './chatStore';
import { copyPicture, Covered, fileHiddenBy, placeOfFiles, useCovered, useFileList, useSaving, wholePicture } from './Files';
import { jumpTo } from './jump';
import { dayAndTime, routeOf } from './model';

const RESTS_MS = 150;

/** A picture of a chat, large; the arrows go through all of the chat's, the oldest first. */
export default function PictureViewer({ start, onClose }: { start: ChatSharedFile; onClose: () => void }) {
  const [current, setCurrent] = useState(start);
  const [said, setSaid] = useState<string | null>(null);
  const { file, conversation, from, sentAt } = current;
  const where = useChat(state => state.conversations[conversation]);
  const own = where?.memo === true;
  const place = where === undefined ? conversation : placeOfFiles(where);
  const list = useFileList(where, 'pictures');
  const hidden = useChat(state => fileHiddenBy(state.people, where, current));
  // A picture opened from a message after Show stays open only for that choice.
  const [shown] = useState(hidden);
  const hide = where === undefined || fileRemoved(where, current) || hidden !== null && (current !== start || hidden !== shown);
  useEffect(() => { if (hide) onClose(); }, [hide, onClose]);
  const covered = useCovered(from);
  const { saved, save, trouble } = useSaving(file);
  const showing = useRef(file.id);
  showing.current = hide ? '' : file.id;
  const load = useCallback(async () => {
    // Those passed on the way to another aren't asked for whole.
    await new Promise(rests => setTimeout(rests, RESTS_MS));
    if (showing.current !== file.id) throw new Error('Passed');
    return wholePicture(file.id, file.size);
  }, [file.id, file.size]);

  // Asked for page by page, until the picture that's open is on one with the ones around it.
  const at = list?.files.findIndex(each => each.file.id === file.id) ?? -1;
  const more = hidden === null && list !== undefined && list.files.length < list.count && at + 2 > (at < 0 ? 0 : list.files.length) ? list.page + 1 : null;
  useEffect(() => { if (!own) void window.bridge.chat({ kind: 'listFiles', which: 'pictures', in: place, page: 0 }).catch(() => undefined); }, [own, place]);
  useEffect(() => { if (more !== null) void window.bridge.chat({ kind: 'listFiles', which: 'pictures', in: place, page: more }).catch(() => undefined); }, [place, more]);

  if (hide) return null;
  const beside = (step: number) => {
    const to = at < 0 ? undefined : list?.files[at - step];
    return to && (() => { setSaid(null); setCurrent(to); });
  };
  const show = () => {
    const { message: id, number, thread, under } = current;
    onClose();
    if (where !== undefined) window.location.hash = routeOf(where);
    jumpTo({ conversation, id, number, ...(thread === undefined || under === undefined ? {} : { thread: { id: thread, number: under } }) });
  };
  const copy = () => void copyPicture(file).then(() => setSaid('Copied'), (failure: unknown) => setSaid(errorMessage(failure)));
  const words = trouble ?? (saved?.state === 'interrupted' ? 'Not saved. Try again.' : said);
  const button = (label: string, icon: React.ReactNode, run: () => void, disabled = covered) => <button type="button" aria-label={label} title={label} disabled={disabled} onClick={run}>{icon}</button>;
  return <ImageViewer name={file.name} url={chatFileAddress('small', file)} original={file.picture} loadOriginal={covered ? undefined : load} onClose={onClose}
    who={<div className="agt-image-viewer__who"><span className="chat-cut">{own ? 'Memo' : from.login}</span><time className="chat-muted chat-small" dateTime={new Date(sentAt).toISOString()}>{dayAndTime(sentAt, Date.now())}</time></div>}
    tools={<div className="agt-image-viewer__tools">
      {words !== null && <span role="status">{words}</span>}
      {button(own ? 'Show its note' : 'Show in chat', <MessageSquare aria-hidden="true" />, show, false)}
      {button('Copy picture', <Copy aria-hidden="true" />, copy)}
      {saved?.state === 'completed' ? button('Show in Finder', <Folder aria-hidden="true" />, () => void window.bridge.showWebDownload(saved.id)) : button('Save to Downloads', <Download aria-hidden="true" />, save, covered || saved?.state === 'progressing')}
    </div>}
    around={{ before: beside(-1), next: beside(1), at: at < 0 || list === undefined ? '' : `${list.count - at} of ${list.count}` }}
    cover={covered ? <Covered from={from} /> : undefined} />;
}
