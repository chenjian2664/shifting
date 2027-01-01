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
import { useSyncExternalStore } from 'react';
import { MOST_FILE, MOST_FILES, MOST_SIDE, pictureType, SEAL_BYTES, type ChatFile, type ChatPeople } from '@shifting/remote/contracts';
import { createListeners } from '../listeners';
import { fileSize } from '../WebDownloads';
import { chatSession, onChatReset } from './chatStore';
import { isHeic, isVideo, maySayWhere, nameOf, videoWithoutPlace, withoutNotes, wordsOfFile, type Bytes } from './fileNotes';

/** What goes to the server: the file without the place a camera wrote in it, and a picture's small one. */
type Ready = { file: ChatFile; bytes: Blob; small?: Blob };
/** A file that waits over the words; it's `ready` once what goes is made. */
export type WaitingFile = { id: string; name: string; size: number; ready: Ready | null; /** Its small picture, to show here. */ url?: string };

/** Why a file can't go; one there's no `room` for can once you delete another. */
export type FileTrouble = { words: string; room?: boolean };

// By who or what they're for, as their words are kept, but only while the window is open.
const waiting = new Map<string, readonly WaitingFile[]>();
const { subscribe, notify } = createListeners();
const NONE: readonly WaitingFile[] = [];
const held = (key: string): readonly WaitingFile[] => waiting.get(key) ?? NONE;

onChatReset(() => {
  for (const files of waiting.values()) for (const { url } of files) if (url !== undefined) URL.revokeObjectURL(url);
  waiting.clear();
  adding = 0;
  notify();
});

function put(key: string, files: readonly WaitingFile[]): void {
  if (files.length === 0) waiting.delete(key);
  else waiting.set(key, files);
  notify();
}

export const useWaitingFiles = (key: string): readonly WaitingFile[] => useSyncExternalStore(subscribe, () => held(key), () => NONE);

export function clearFiles(key: string): void {
  for (const { url } of held(key)) if (url !== undefined) URL.revokeObjectURL(url);
  put(key, NONE);
}

export function leaveOut(key: string, id: string): void {
  for (const file of held(key)) if (file.id === id && file.url !== undefined) URL.revokeObjectURL(file.url);
  put(key, held(key).filter(file => file.id !== id));
}

/** Adds files to what waits there, and says which can't go and why. One for the memo takes a little more once it's sealed. */
export async function addFiles(key: string, given: readonly File[], { used, most }: NonNullable<ChatPeople['room']>, sealed = false): Promise<FileTrouble[]> {
  const troubles: FileTrouble[] = [];
  const added: { id: string; file: File }[] = [];
  let left = most - used - held(key).reduce((sum, file) => sum + file.size, 0);
  for (const file of given) {
    const name = nameOf(file.name);
    if (held(key).length + added.length === MOST_FILES) { troubles.push({ words: `A message can have up to ${MOST_FILES} files.` }); break; }
    if (file.size === 0) troubles.push({ words: `${name} is empty.` });
    else if (file.size > MOST_FILE - (sealed ? SEAL_BYTES : 0)) troubles.push({ words: tooLarge(name, file.size) });
    else if (file.size > left) {
      // Full, or too full for one more.
      troubles.push({ words: used > 0.98 * most ? `You’ve used your ${fileSize(most)} on this server.` : `That’s more than the ${fileSize(most - used)} you have left on this server.`, room: true });
      break;
    }
    else {
      left -= file.size;
      added.push({ id: crypto.randomUUID(), file });
    }
  }
  put(key, [...held(key), ...added.map(({ id, file }) => ({ id, name: nameOf(file.name), size: file.size, ready: null }))]);
  // One after another: a phone's photo takes a lot of memory while it's drawn.
  for (const { id, file } of added) {
    if (!held(key).some(each => each.id === id)) continue;
    try {
      const ready = await prepare(id, file);
      if (!held(key).some(each => each.id === id)) continue;
      const url = ready.small && URL.createObjectURL(ready.small);
      put(key, held(key).map(each => each.id === id ? { id, name: ready.file.name, size: ready.file.size, ready, url } : each));
    }
    catch (failure) {
      leaveOut(key, id);
      troubles.push({ words: failure instanceof CannotGo ? failure.message : `${nameOf(file.name)} can’t be read. To send a folder, compress it first.` });
    }
  }
  // Each said once, however many it's true of.
  return [...new Map(troubles.map(trouble => [trouble.words, trouble])).values()];
}

class CannotGo extends Error {}
const tooLarge = (name: string, size: number): string => `${name} is ${fileSize(size)}. A file can be up to 20 MB.`;

/** Takes what waits there, and hands main the bytes, which stay with it until the server has their message; `back` has them wait again. */
export function takeFiles(key: string): { files: ChatFile[]; given: () => Promise<void>; back: () => void } {
  const session = chatSession();
  const all = held(key);
  const taken = all.flatMap(file => file.ready ?? []);
  clearFiles(key);
  return { files: taken.map(each => each.file), given: async () => {
    for (const { file, bytes, small } of taken) {
      const contents = await bytesOf(bytes), preview = small && await bytesOf(small);
      if (session !== chatSession()) throw new Error('The chat account changed.');
      await window.bridge.giveChatFile(file.id, contents, preview);
    }
  }, back: () => {
    if (session === chatSession()) put(key, [...all.map(file => ({ ...file, url: file.ready?.small && URL.createObjectURL(file.ready.small) })), ...held(key)]);
  } };
}

/** How many files are on their way into the memo, and not in a note yet. */
let adding = 0;
export const useAdding = (): number => useSyncExternalStore(subscribe, () => adding, () => 0);

/** Puts what was dropped on the memo in it at once, as many files to a note as go in one, and says which can't go and why. */
export async function addToMemo(memo: string, given: readonly File[], room: NonNullable<ChatPeople['room']>): Promise<FileTrouble[]> {
  const session = chatSession();
  const count = (more: number) => { if (session === chatSession()) { adding += more; notify(); } };
  const troubles: FileTrouble[] = [];
  let { used } = room;
  count(given.length);
  let left = given.length;
  try {
    for (let from = 0; from < given.length; from += MOST_FILES) {
      if (session !== chatSession()) break;
      const some = given.slice(from, from + MOST_FILES);
      const id = crypto.randomUUID();
      troubles.push(...await addFiles(id, some, { ...room, used }, true));
      const { files, given: handOver } = takeFiles(id);
      if (files.length > 0) {
        await handOver();
        if (session !== chatSession()) break;
        await window.bridge.chat({ kind: 'send', id, conversation: memo, text: '', files });
      }
      used += files.reduce((sum, file) => sum + file.size, 0);
      count(-some.length);
      left -= some.length;
    }
  }
  finally { count(-left); }
  return troubles;
}

const bytesOf = async (blob: Blob): Promise<Bytes> => new Uint8Array(await blob.arrayBuffer());

async function prepare(id: string, given: File): Promise<Ready> {
  let name = nameOf(given.name);
  let bytes = await bytesOf(given);
  if (isHeic(bytes)) {
    bytes = await window.bridge.jpegOf(bytes);
    name = name.replace(/\.[^.]*$/, '') + '.jpg';
  }
  if (isVideo(bytes)) bytes = videoWithoutPlace(bytes);
  if (maySayWhere(bytes)) throw new CannotGo(`${name} may say where it was taken, which can’t be left out of a file like this. Compress it to send it as it is.`);
  const type = pictureType(bytes);
  if (type === null) {
    const words = wordsOfFile(bytes);
    return { file: { id, name, size: bytes.length, ...(words === null ? {} : { words }) }, bytes: new Blob([bytes]) };
  }
  const [clean, drawn] = await Promise.all([withoutNotes(bytes, type), createImageBitmap(new Blob([bytes], { type })).catch(() => null)]);
  if (drawn === null || Math.max(drawn.width, drawn.height) > MOST_SIDE) {
    if (clean === null) throw new CannotGo(`${name} is damaged, so where it was taken can’t be left out. Compress it to send it as it is.`);
    return { file: { id, name, size: clean.length }, bytes: new Blob([clean]) };
  }
  const { width, height } = drawn;
  const whole = clean === null ? await redrawn(drawn, width, height, width, type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.92) : new Blob([clean]);
  // A picture that moves does so in the chat too, where it's small enough as it is.
  const small = type === 'image/gif' && whole.size <= SMALL && width * height <= SMALL_PIXELS ? whole : await smallOf(drawn);
  drawn.close();
  if (whole.size > MOST_FILE) throw new CannotGo(tooLarge(name, whole.size));
  return { file: { id, name, size: whole.size, picture: { width, height } }, bytes: whole, small };
}

/** What a slow line still gets across in one go. */
const SMALL = 128 * 1024;
/** No small picture has more: a few bytes can claim to be one that takes gigabytes once it's drawn. */
export const SMALL_PIXELS = 500_000;
/** Taller than this many times its width, a picture shows its top alone in the chat, as wide as the others' tiles are high. */
export const isLong = ({ width, height }: NonNullable<ChatFile['picture']>): boolean => height > 2.5 * width;

/** What the chat shows of a picture, at twice its size there for a sharp screen. */
async function smallOf(drawn: ImageBitmap): Promise<Blob> {
  const { width } = drawn;
  const height = isLong(drawn) ? width * 260 / 220 : drawn.height;
  const across = Math.min(width, isLong(drawn) ? 440 : 800, 600 * width / height);
  for (const quality of [0.8, 0.6]) {
    const small = await redrawn(drawn, width, height, across, 'image/webp', quality);
    if (small.size <= SMALL) return small;
  }
  return redrawn(drawn, width, height, across, 'image/webp', 0.4);
}

/** The top left of a picture drawn anew, `across` pixels wide. */
function redrawn(drawn: ImageBitmap, width: number, height: number, across: number, type: string, quality: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(across)), Math.max(1, Math.round(across * height / width)));
  const to = canvas.getContext('2d');
  if (to === null) throw new Error('This picture can’t be drawn.');
  to.imageSmoothingQuality = 'high';
  to.drawImage(drawn, 0, 0, width, height, 0, 0, canvas.width, canvas.height);
  return canvas.convertToBlob({ type, quality });
}

/** The files of a paste, or none where it brings words of its own: a copied file brings its name as words, and copied cells a picture of themselves. */
export function pastedFiles(clipboard: DataTransfer): File[] {
  const files = [...clipboard.files];
  const names = new Set(files.map(file => file.name));
  return clipboard.getData('text/plain').split(/[\r\n]+/).every(line => line === '' || names.has(line)) ? files : [];
}
