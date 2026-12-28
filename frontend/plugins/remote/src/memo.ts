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
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { MOST_START, readNote, SEAL_BYTES, type ChatConversation, type ChatFile, type ChatFrame, type ChatMessage } from './chat';

type Bytes = Uint8Array<ArrayBuffer>;
/** A note's words, with what its files are; a file; or a picture's small one. */
type Part = 'message' | 'file' | 'small';
type Said = Exclude<ChatFrame, { kind: 'passed' }>;
/** How a file of the memo is sealed and opened, and how large it is when it's open. */
export type MemoFile = { size: number; seal: (plain: Bytes, part: 'file' | 'small') => Bytes; open: (sealed: Bytes, part: 'file' | 'small') => Bytes | null };

// The sealed bytes are a version, the first 8 bytes of the key's SHA-256, a 12-byte nonce, the AES-256-GCM ciphertext and its 16-byte tag,
// bound to what they are and to their ID, so the server can't pass one off as another. ShiftingSync's Memo does the same.
const VERSION = 1;
const NONCE_AT = 9;
const SEALED_AT = 21;
const TAG = 16;
/** Of what files say, in one note, as the server has it for any message; the rest go without theirs. */
const MOST_WORDS = 4 * MOST_START;

const keyID = (key: Buffer): Buffer => createHash('sha256').update(key).digest().subarray(0, 8);
const binding = (part: Part, id: string): Buffer => Buffer.from(`Shifting.memo.${part}\n${id.toLowerCase()}`);

export function seal(plain: Uint8Array, part: Part, id: string, key: Buffer): Bytes {
  const nonce = randomBytes(SEALED_AT - NONCE_AT);
  const cipher = createCipheriv('aes-256-gcm', key, nonce).setAAD(binding(part, id));
  return new Uint8Array(Buffer.concat([Buffer.of(VERSION), keyID(key), nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()]));
}

/** Null when none of these keys sealed it, as with one this Mac still waits for, or when it isn't what was sealed. */
export function unseal(sealed: Uint8Array, part: Part, id: string, keys: readonly Buffer[]): Bytes | null {
  const bytes = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.length);
  const key = bytes.length < SEAL_BYTES || bytes[0] !== VERSION ? undefined : keys.find(each => keyID(each).equals(bytes.subarray(1, NONCE_AT)));
  if (key === undefined) return null;
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(NONCE_AT, SEALED_AT), { authTagLength: TAG }).setAAD(binding(part, id)).setAuthTag(bytes.subarray(-TAG));
  try { return new Uint8Array(Buffer.concat([cipher.update(bytes.subarray(SEALED_AT, -TAG)), cipher.final()])); }
  catch { return null; }
}

function openNote(id: string, sealed: string, keys: readonly Buffer[]): ReturnType<typeof readNote> {
  const bytes = unseal(Buffer.from(sealed, 'base64'), 'message', id, keys);
  try { return bytes && readNote(JSON.parse(new TextDecoder().decode(bytes))); }
  catch { return null; }
}

/** A file of the memo as the server knows it. */
export const sealedFile = ({ id, size }: ChatFile): ChatFile => ({ id, name: 'sealed', size: size + SEAL_BYTES });

/** This person's memo on this Mac: what it's sealed with, and what its files are, which the server that keeps them doesn't know. */
export class Memo {
  /** The first one seals; any of them opens. */
  private keys: readonly Buffer[] = [];
  // What was once the memo's goes sealed or not at all, whatever the server says of it later.
  private readonly conversations = new Set<string>();
  /** The files of each note that came here, or null while it's locked. */
  private readonly notes = new Map<string, readonly ChatFile[] | null>();
  private readonly files = new Map<string, ChatFile>();

  /** The keys this Mac has now, as the helper hands them over. New ones may open notes held here that were locked, which come back as news. */
  take(given: unknown, memo: ChatConversation | undefined): Said[] {
    const known = this.keys;
    this.keys = (Array.isArray(given) ? given : []).flatMap(key => typeof key === 'string' ? [Buffer.from(key, 'base64')] : []).filter(key => key.length === 32);
    if (memo === undefined || this.keys.every(key => known.some(each => each.equals(key)))) return [];
    const messages = [...memo.messages, ...memo.past?.messages ?? [], ...memo.pins.map(pin => pin.message)].filter(note => note.sealed !== undefined);
    return messages.length === 0 ? [] : [this.opened({ kind: 'messages', conversation: memo.id, messages, gap: false })];
  }

  forget(): void {
    this.keys = [];
    this.conversations.clear();
    this.notes.clear();
    this.files.clear();
  }

  is(conversation: string | undefined): boolean {
    return conversation !== undefined && this.conversations.has(conversation);
  }

  remember(conversations: string[]): void {
    for (const id of conversations) this.conversations.add(id);
  }

  /** Without a key there's no memo here, and nothing can go in it. */
  get ready(): boolean {
    return this.keys.length > 0;
  }

  /** What the server says, with the memo's notes open. */
  opened(frame: Said): Said {
    switch (frame.kind) {
      case 'state':
        if (frame.memo !== undefined) this.conversations.add(frame.memo.conversation);
        return this.ready ? frame : { ...frame, memo: undefined };
      case 'messages': {
        if (!this.is(frame.conversation)) return frame;
        const messages = frame.messages.flatMap(message => this.open(message));
        return { ...frame, messages, skipped: (frame.skipped ?? 0) + frame.messages.length - messages.length };
      }
      case 'pins':
        return !this.is(frame.conversation) ? frame : { ...frame, pins: frame.pins.flatMap(pin => this.open(pin.message).filter(({ deleted }) => !deleted).map(message => ({ ...pin, message }))) };
      case 'listedFiles':
        return { ...frame, files: frame.files.map(each => !this.is(each.conversation) ? each : { ...each, file: this.files.get(each.file.id) ?? { ...each.file, name: 'A file in your memo' }, to: 'Memo' }) };
      default:
        return frame;
    }
  }

  /** One that no key here opens stays sealed. One that never was isn't their own: whoever runs the server could have put it there. */
  private open(message: ChatMessage): ChatMessage[] {
    const { sealed, ...rest } = message;
    if (message.deleted) return [rest];
    if (sealed === undefined) return [];
    const note = openNote(message.id, sealed, this.keys);
    // One can be taken back alone, which the server knows and the note doesn't.
    const files = note?.files?.filter(file => message.files?.some(each => each.id === file.id)) ?? [];
    this.notes.set(message.id, note && files);
    if (note === null) return [message];
    this.add(files);
    const { text } = note;
    return [{ ...rest, text, files: files.length === 0 ? undefined : files, deleted: text === '' && files.length === 0 }];
  }

  /** Files that are in the memo, or on their way there. */
  add(files: readonly ChatFile[]): void {
    for (const file of files) this.files.set(file.id, file);
  }

  /** What the server gets of a note's words and of what its files are: how much it is, and nothing it can read. */
  words({ id, text, files = [] }: Pick<ChatMessage, 'id' | 'text' | 'files'>): { text: ''; sealed: string } {
    let left = MOST_WORDS;
    const named = files.map(({ words, ...file }) => (left -= words?.start.length ?? 0) < 0 ? file : { ...file, words });
    return { text: '', sealed: Buffer.from(seal(Buffer.from(JSON.stringify({ text, files: named })), 'message', id, this.keys[0])).toString('base64') };
  }

  /** New words for a note, as the server gets them; null for a message of someone's chat. */
  edited(id: string, text: string): ReturnType<Memo['words']> | null {
    const files = this.notes.get(id);
    if (files === null) throw new Error('This note is still locked here.');
    return files === undefined ? null : this.words({ id, text, files: [...files] });
  }

  /** Null for a file that isn't in the memo. */
  file(id: string): MemoFile | null {
    const file = this.files.get(id);
    return file === undefined ? null : { size: file.size, seal: (plain, part) => seal(plain, part, id, this.keys[0]), open: (sealed, part) => unseal(sealed, part, id, this.keys) };
  }
}
