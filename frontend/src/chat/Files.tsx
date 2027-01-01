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
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Download, FileArchive, FileCode, FilePlay, FileText, Folder, ImageOff, X, type LucideIcon } from 'lucide-react';
import { chatFileAddress, filesKey, hiddenBy, pictureType, type ChatConversation, type ChatFile, type ChatFileList, type ChatMessage, type ChatPeople, type ChatSharedFile, type RemoteGitHubUser } from '@shifting/remote/contracts';
import { Button } from '@shifting/ui/slate';
import { MOST_PIXELS } from '../agents/ImageAttachment';
import { errorMessage } from '../errorMessage';
import { keptMap } from '../home/keptMap';
import { fileSize, useWebDownloads } from '../WebDownloads';
import { useChat } from './chatStore';
import { plain } from './fileNotes';
import { isLong, SMALL_PIXELS } from './waitingFiles';

const KINDS: [RegExp, LucideIcon][] = [
  [/\.(?:zip|gz|tgz|bz2|xz|zst|tar|7z|rar|jar|dmg|pkg|iso)$/i, FileArchive],
  [/\.(?:mov|mp4|m4v|webm|mkv|avi)$/i, FilePlay],
  [/\.(?:[cm]?[jt]sx?|java|kt|py|rb|go|rs|c|cc|cpp|h|hpp|mm?|swift|sh|sql|css|html?|svg|xml|json|ya?ml|toml|cpuprofile|patch|diff)$/i, FileCode],
];

export function FileIcon({ name, size = 16 }: { name: string; size?: number }) {
  const Icon = KINDS.find(([names]) => names.test(name))?.[1] ?? FileText;
  return <Icon size={size} aria-hidden="true" />;
}

/** So much of a long name's end always shows, since that says what the file is: "holiday.jpg.command" is no picture. */
const ENDING = 12;
export function FileName({ name }: { name: string }) {
  const letters = [...name];
  const start = letters.length > 2 * ENDING ? letters.length - ENDING : letters.length;
  return <span className="chat-file-name" title={name}><span className="chat-cut">{letters.slice(0, start).join('')}</span><span>{letters.slice(start).join('')}</span></span>;
}

/** A picture's small one. One that can't be had now is asked for again once this Mac is connected. */
export function SmallPicture({ file }: { file: ChatFile }) {
  const [state, setState] = useState<'coming' | 'shown' | 'failed'>('coming');
  const connected = useChat(chat => chat.link === 'connected');
  useEffect(() => { if (connected) setState(now => now === 'failed' ? 'coming' : now); }, [connected]);
  return state === 'failed' ? <span className="chat-nopic" title="This picture can’t be shown now"><ImageOff size={20} aria-label={file.name} /></span>
    // Chromium draws nothing of a hidden one, but says how large it is.
    : <img src={chatFileAddress('small', file)} alt={file.name} loading="lazy" draggable={false} style={state === 'shown' ? undefined : { visibility: 'hidden' }}
      onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => setState(naturalWidth * naturalHeight <= SMALL_PIXELS ? 'shown' : 'failed')} onError={() => setState('failed')} />;
}

/** The people whose pictures you asked to see, though they aren't your friends. */
const asked = keptMap('shifting.chat-pictures-shown', 500, (value): value is true => value === true);

function usePictureKey(id: number): string | undefined {
  return useChat(({ membership }) => membership === undefined ? undefined : `${membership} ${id}`);
}

/** Whether someone's pictures wait until you ask to see them: always for people who aren't your friends, unless you said otherwise in Settings. */
export function useCovered({ id }: RemoteGitHubUser): boolean {
  // 0 is you, before any chat says who you are.
  const waits = useChat(({ people, conversations }) => id !== 0 && people !== null && people.privacy.cover !== false && !people.friends.some(friend => friend.github.id === id)
    && Object.values(conversations)[0]?.members[0]?.github.id !== id);
  const key = usePictureKey(id);
  const shown = useSyncExternalStore(asked.subscribe, () => key !== undefined && asked.get(key) === true);
  return waits && !shown;
}

/** In the place of someone's pictures. */
export function Covered({ from, count = 1 }: { from: RemoteGitHubUser; count?: number }) {
  const key = usePictureKey(from.id);
  return <Cover onShow={() => { if (key !== undefined) asked.set(key, true); }}>{count === 1 ? 'A picture' : `${count} pictures`} from someone who isn’t your friend</Cover>;
}

export function Cover({ children, onShow }: { children: ReactNode; onShow: () => void }) {
  return <div className="chat-cover"><ImageOff size={20} aria-hidden="true" /><span>{children}</span><button type="button" className="slate-msg-link" onClick={onShow}>Show</button></div>;
}

/** How much of a file is through, around what stops it. */
function Ring({ done, label, onStop }: { done: number; label: string; onStop: () => void }) {
  return <button type="button" className="chat-ring" aria-label={label} title={label} onClick={onStop}>
    <svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16" opacity="0.25" /><circle cx="18" cy="18" r="16" strokeLinecap="round" strokeDasharray={`${done * 100.53} 100.53`} /></svg>
    <X size={16} aria-hidden="true" />
  </button>;
}

/** More pictures than this show as five, the last of them with how many more there are. */
const TILES = 6;

/** What goes with a message, under its words: a picture in its own shape, several as tiles, and a card for each other file. */
export function MessageFiles({ files, from, going, onOpen }: {
  files: ChatFile[];
  from: RemoteGitHubUser;
  /** While they're on their way: how much of each is there, and what stops one. */
  going?: { there: Record<string, number>; stop: (file: ChatFile) => void };
  /** Shows a picture large; one on its way isn't there yet. */
  onOpen?: (file: ChatFile) => void;
}) {
  const covered = useCovered(from);
  const pictures = files.filter(file => file.picture !== undefined);
  const shown = pictures.length > TILES ? pictures.slice(0, TILES - 1) : pictures;
  const wayOf = (file: ChatFile) => {
    const there = going?.there[file.id] ?? 0;
    return going === undefined || there === file.size ? undefined : { there, stop: () => going.stop(file) };
  };
  return <>
    {pictures.length > 0 && (covered ? <Covered from={from} count={pictures.length} />
      : <div className={`chat-pics${pictures.length === 1 ? ' is-one' : pictures.length === 2 || pictures.length === 4 ? ' is-pairs' : ''}`} style={pictures.length === 1 ? shapeOf(pictures[0]) : undefined}>
        {shown.map((file, index) => {
          const more = index === shown.length - 1 ? pictures.length - shown.length : 0;
          const way = wayOf(file);
          return <div key={file.id}>
            <button type="button" aria-label={more === 0 ? `Open ${file.name}` : `Open ${file.name} and ${more} more`} title={file.name} disabled={onOpen === undefined} onClick={() => onOpen?.(file)}><SmallPicture file={file} />
              {more > 0 && <span className="chat-pics__more">+{more}</span>}
              {pictures.length === 1 && file.picture !== undefined && isLong(file.picture) && <span className="chat-pics__long">Long picture</span>}</button>
            {way !== undefined && <Ring done={way.there / file.size} label={`Stop sending ${file.name}`} onStop={way.stop} />}
          </div>;
        })}
      </div>)}
    {files.filter(file => file.picture === undefined).map(file => <FileCard key={file.id} file={file} going={wayOf(file)} />)}
  </>;
}

/** Its place in the chat before it's there, so nothing moves as it comes; a tiny or thin one still has room for a click. */
function shapeOf({ picture = { width: 1, height: 1 } }: ChatFile) {
  if (isLong(picture)) return { width: 220, aspectRatio: '220 / 260' };
  const scale = Math.min(1, 400 / picture.width, 300 / picture.height);
  const [width, height] = [picture.width, picture.height].map(side => Math.max(48, Math.round(side * scale)));
  return { width, aspectRatio: `${width} / ${height}` };
}

/** "9.1 of 19 MB" */
function partOf(there: number, size: number): string {
  const whole = fileSize(size);
  const [part, unit] = fileSize(there).split(' ');
  return `${whole.endsWith(` ${unit}`) ? part : `${part} ${unit}`} of ${whole}`;
}

/** This many of a file's lines show until you ask for more, which are read up to here: a longer one is for an editor. */
const LINES = 5;
const MOST_READ = 1_000_000;

/** A file: its name, how far it is, and a button that saves it. One that's words shows how it starts. */
function FileCard({ file, going }: { file: ChatFile; going?: { there: number; stop: () => void } }) {
  const [all, setAll] = useState<string | null>(null);
  const { saved, save, trouble, setTrouble } = useSaving(file);
  const { name, size, words } = file;
  const saving = saved?.state === 'progressing' ? saved : null;
  const done = saved?.state === 'completed' ? saved : null;
  const toggle = () => all !== null ? setAll(null)
    : void window.bridge.readChatFile(file.id, Math.min(size, MOST_READ)).then(bytes => setAll(plain(new TextDecoder().decode(bytes))), failure => setTrouble(errorMessage(failure)));
  return <div className="chat-file">
    <div className="chat-file__head">
      <span className="chat-file__icon">{going !== undefined ? <Ring done={going.there / size} label={`Stop sending ${name}`} onStop={going.stop} />
        : saving !== null ? <Ring done={saving.received / size} label={`Stop saving ${name}`} onStop={() => void window.bridge.cancelWebDownload(saving.id)} /> : <FileIcon name={name} />}</span>
      <span className="chat-two"><FileName name={name} /><span className="chat-muted chat-small chat-cut">{going !== undefined ? partOf(going.there, size) : saving !== null ? partOf(saving.received, size)
        : done !== null ? `${fileSize(size)} · In ${done.path.split('/').at(-2)}` : trouble ?? (saved?.state === 'interrupted' ? 'Not saved. Try again.' : fileSize(size))}</span></span>
      {going === undefined && saving === null && (done !== null
        ? <Button type="button" variant="ghost" size="icon-sm" aria-label={`Show ${name} in Finder`} title="Show in Finder" onClick={() => void window.bridge.showWebDownload(done.id)}><Folder size={16} aria-hidden="true" /></Button>
        : <Button type="button" variant="ghost" size="icon-sm" aria-label={`Save ${name}`} title="Save to Downloads" onClick={save}><Download size={16} aria-hidden="true" /></Button>)}
    </div>
    {words !== undefined && <>
      <pre className={`chat-file__words${all === null ? '' : ' is-all'}`} tabIndex={all === null ? undefined : 0}>{all ?? words.start.split('\n').slice(0, LINES).join('\n')}</pre>
      {words.lines > LINES && <div className="chat-file__more"><button type="button" className="slate-msg-link" aria-expanded={all !== null} onClick={toggle}>{all !== null ? 'Show fewer lines' : size > MOST_READ ? 'Show more lines' : `Show all ${words.lines.toLocaleString('en-US')} lines`}</button>
        {all !== null && size > MOST_READ && <span className="chat-muted chat-small">Save it to read the rest.</span>}</div>}
    </>}
  </div>;
}

/** Saves a file of a chat, which the browser's downloads list too, and says how far that is. */
export function useSaving(file: ChatFile) {
  const [trouble, setTrouble] = useState<string | null>(null);
  const saved = useWebDownloads(downloads => downloads.find(download => download.url.startsWith(`shifting-chat:save/${file.id}?`)));
  const save = () => {
    setTrouble(null);
    void window.bridge.saveChatFile(file).catch((failure: unknown) => setTrouble(errorMessage(failure)));
  };
  return { saved, save, trouble, setTrouble };
}

/** All of a picture, unless it's too large to draw, which Chromium knows before it draws any of it. */
export async function wholePicture(id: string, size: number): Promise<Blob> {
  const bytes = await window.bridge.readChatFile(id, size);
  const picture = new Blob([bytes], { type: pictureType(bytes) ?? '' });
  const [image, url] = [new Image(), URL.createObjectURL(picture)];
  try {
    await new Promise((known, failed) => { image.onload = known; image.onerror = () => failed(new Error('This picture can’t be shown.')); image.src = url; });
    if (image.naturalWidth * image.naturalHeight > MOST_PIXELS) throw new Error('This picture is too large to show.');
    return picture;
  }
  finally { URL.revokeObjectURL(url); }
}

/** Puts the whole picture on the clipboard, as PNG, which every app takes. */
export function copyPicture(file: ChatFile): Promise<void> {
  const png = async () => {
    const picture = await wholePicture(file.id, file.size);
    if (picture.type === 'image/png') return picture;
    const drawn = await createImageBitmap(picture);
    const canvas = new OffscreenCanvas(drawn.width, drawn.height);
    canvas.getContext('2d')?.drawImage(drawn, 0, 0);
    return canvas.convertToBlob();
  };
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]);
}

/** A message's file, as a chat's lists have it. */
export const sharedFile = ({ id: conversation }: ChatConversation, { id: message, number, from, sentAt, thread }: ChatMessage, file: ChatFile, under?: number): ChatSharedFile =>
  ({ file, conversation, message, number, from, sentAt, ...(thread === undefined ? {} : { thread, under }) });

/** Where a chat's files are listed: a direct chat, or all of a group's topics. */
export const placeOfFiles = ({ id, topic }: Pick<ChatConversation, 'id' | 'topic'>): string => topic?.group ?? id;

/** The pictures or the other files of your memo, the newest first, from the notes here: the server that lists a chat's can't tell what's in it. */
function inMemo(memo: ChatConversation, which: 'pictures' | 'others'): ChatFileList {
  const files = memo.messages.flatMap(note => (note.sealed === undefined ? note.files ?? [] : []).filter(file => (file.picture !== undefined) === (which === 'pictures')).map(file => sharedFile(memo, note, file))).reverse();
  return { which, in: memo.id, page: 0, files, count: files.length };
}

/** The server leaves a blocked sender out of file lists even in a direct chat. */
export function fileHiddenBy(people: ChatPeople | null, conversation: ChatConversation | undefined, { message, from }: ChatSharedFile) {
  if (conversation?.topic === undefined && people?.blocked.some(each => each.github.id === from.id)) return 'blocked';
  return hiddenBy(people, conversation ?? { members: [] }, { id: message, from });
}

/** A saved list can predate a report or a block, including when it arrives after one. */
export function useFileList(conversation: ChatConversation | undefined, which: 'pictures' | 'others'): ChatFileList | undefined {
  const people = useChat(state => state.people);
  const list = useChat(state => conversation === undefined || conversation.memo ? undefined : state.files[filesKey({ which, in: placeOfFiles(conversation) })]);
  return useMemo(() => {
    if (conversation?.memo) return inMemo(conversation, which);
    if (list === undefined) return undefined;
    const files = list.files.filter(each => fileHiddenBy(people, conversation, each) === null);
    return files.length === list.files.length ? list : { ...list, files, count: files.length + Math.max(0, list.count - list.files.length) };
  }, [conversation, which, list, people]);
}

/** At most this often, however much comes and goes: each time costs everyone in the chat, and only one of them is behind it. */
const LISTED_MS = 10_000;

// A file list spans every topic and its open threads. Most updates leave all but one message array untouched.
const fileIDs = new WeakMap<ChatMessage[], string>();
function filesIn(messages: ChatMessage[]): string {
  const known = fileIDs.get(messages);
  if (known !== undefined) return known;
  const ids: string[] = [];
  for (const message of messages) if (message.files !== undefined) for (const file of message.files) ids.push(file.id);
  const key = ids.join();
  fileIDs.set(messages, key);
  return key;
}

/** The pictures and the other files of a chat, asked for as it opens and again as some come or go. */
export function useSharedFiles(conversation: ChatConversation): { pictures?: ChatFileList; others?: ChatFileList } {
  const place = placeOfFiles(conversation);
  const own = conversation.memo === true;
  const pictures = useFileList(conversation, 'pictures');
  const others = useFileList(conversation, 'others');
  const ready = useChat(state => state.people?.room !== undefined && state.link === 'connected' && !state.catching);
  // The files of the messages here; another reaction to one changes nothing in the lists.
  const conversations = useChat(state => state.conversations);
  const here = useMemo(() => {
    if (own || !ready) return '';
    const ids: string[] = [];
    for (const held of Object.values(conversations)) {
      if (placeOfFiles(held) !== place) continue;
      ids.push(filesIn(held.messages));
      if (held.fileRevision) ids.push(String(held.fileRevision));
      for (const thread of Object.values(held.threads)) ids.push(filesIn(thread.messages));
    }
    return ids.filter(Boolean).join();
  }, [ready, own, place, conversations]);
  const hidden = useChat(({ people }) => `${people?.blocked.map(each => each.github.id).join()}:${people?.reported?.map(each => each.message).join()}`);
  const asked = useRef({ place: '', hidden: '', at: 0 });
  useEffect(() => {
    if (!ready || own) return;
    const timer = setTimeout(() => {
      asked.current = { place, hidden, at: Date.now() };
      for (const which of ['pictures', 'others'] as const) void window.bridge.chat({ kind: 'listFiles', which, in: place, page: 0 }).catch(() => undefined);
    }, asked.current.place === place && asked.current.hidden === hidden ? Math.min(LISTED_MS, asked.current.at + LISTED_MS - Date.now()) : 0);
    return () => clearTimeout(timer);
  }, [ready, own, place, here, hidden]);
  return { pictures, others };
}
