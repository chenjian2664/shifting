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
import { createCipheriv, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { applyChat, NO_CHAT, readNote, receivedChat, SEAL_BYTES, type ChatMessage } from './chat';
import { Memo, seal, unseal } from './memo';

/** The key the iPhone's tests and the server's have too: bytes 0 to 31. */
const KEY = Buffer.from(Array.from({ length: 32 }, (_, at) => at));
const OTHER = Buffer.alloc(32, 7);
const NOTE = '3f2504e0-4f89-41d3-9a0c-0305e82c3370';
const MEMO = '3f2504e0-4f89-41d3-9a0c-0305e82c3330';
const LOG = { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3371', name: 'ci-retry.log', size: 18_432, words: { start: 'try 1  503\ntry 2  200', lines: 214 } };
const JANE = { id: 1002, login: 'jane-example' };
const example = (name: string) => (JSON.parse(readFileSync(path.resolve(__dirname, `../../../../remote/protocol/examples/memo/${name}.json`), 'utf8')) as { frame: Record<string, unknown> & { sealed: string } }).frame;
const messages = receivedChat(example('messages')) as Extract<ReturnType<typeof receivedChat>, { kind: 'messages' }>;
const state = { kind: 'state', memo: { conversation: MEMO, github: JANE } } as Extract<ReturnType<typeof receivedChat>, { kind: 'state' }>;
const memo = (...keys: Buffer[]) => {
  const made = new Memo();
  made.take(keys.map(key => key.toString('base64')), undefined);
  made.opened(state);
  return made;
};
const opened = (made: Memo, ...said: ChatMessage[]) => (made.opened({ ...messages, messages: said }) as typeof messages).messages;

it('opens what an iPhone sealed, and seals the same way', () => {
  const [{ sealed: _sealed, ...note }] = messages.messages;
  expect(opened(memo(OTHER, KEY), ...messages.messages)).toEqual([{ ...note, text: 'Rotate the staging token on Tuesday', files: [LOG] }]);
  for (const name of ['send', 'edit']) {
    const sealed = Buffer.from(example(name).sealed, 'base64');
    const plain = Buffer.from(unseal(sealed, 'message', NOTE, [KEY]) ?? []);
    // An iPhone writes IDs in capitals.
    expect(readNote(JSON.parse(plain.toString()))).toEqual({ text: name === 'send' ? 'Rotate the staging token on Monday 👍' : 'Rotate the staging token on Tuesday', files: [LOG] });
    // Byte for byte, with the nonce it had.
    const cipher = createCipheriv('aes-256-gcm', KEY, sealed.subarray(9, 21)).setAAD(Buffer.from(`Shifting.memo.message\n${NOTE}`));
    expect(Buffer.concat([Buffer.of(1), createHash('sha256').update(KEY).digest().subarray(0, 8), sealed.subarray(9, 21), cipher.update(plain), cipher.final(), cipher.getAuthTag()])).toEqual(sealed);
  }
});

it('opens only what it is, with a key it has', () => {
  const plain = new Uint8Array([1, 2, 3]);
  const sealed = seal(plain, 'file', NOTE, KEY);
  expect(sealed).toHaveLength(plain.length + SEAL_BYTES);
  expect(unseal(sealed, 'file', NOTE.toUpperCase(), [OTHER, KEY])).toEqual(plain);
  expect(seal(plain, 'file', NOTE, KEY)).not.toEqual(sealed);
  const changed = sealed.slice();
  changed[25] ^= 1;
  for (const [bytes, part, id, keys] of [[sealed, 'file', NOTE, [OTHER]], [sealed, 'small', NOTE, [KEY]], [sealed, 'file', MEMO, [KEY]], [changed, 'file', NOTE, [KEY]], [sealed.subarray(0, 36), 'file', NOTE, [KEY]]] as const) {
    expect(unseal(bytes, part, id, keys)).toBeNull();
  }
});

it('says nothing to the server of a note but how much it is', () => {
  const made = memo(KEY);
  const long = { ...LOG, words: { start: 'x'.repeat(1000), lines: 1 } };
  const files = Array.from({ length: 10 }, (_, at) => ({ ...long, id: `${LOG.id.slice(0, -1)}${at}` }));
  // The longest there is: every character takes three bytes, and escapes to more.
  const words = made.words({ id: NOTE, text: '"語'.repeat(4000), files });
  expect(words.text).toBe('');
  expect(words.sealed.length).toBeLessThan(64 * 1024);
  const [note] = opened(made, { ...messages.messages[0], sealed: words.sealed, files });
  expect(note.text).toBe('"語'.repeat(4000));
  // As in any chat, what files say goes with the first of them only.
  expect(note.files?.map(file => file.words !== undefined)).toEqual([true, true, true, true, ...Array<boolean>(6).fill(false)]);
});

it('keeps a note locked until its key comes, and takes none that was never sealed', () => {
  const made = memo(OTHER);
  const [note] = messages.messages;
  expect(opened(made, note, { ...note, id: MEMO, sealed: undefined, text: 'Your server says hello' })).toEqual([note]);
  // The page those came with was full, however many of them are left.
  expect(made.opened({ ...messages, messages: [{ ...note, sealed: undefined }] })).toMatchObject({ messages: [], skipped: 1 });
  const held = [state, { ...messages, messages: [note] }].reduce(applyChat, NO_CHAT).conversations[MEMO];
  expect(() => made.edited(NOTE, 'Hi')).toThrow('This note is still locked here.');
  expect(made.take([OTHER.toString('base64')], held)).toEqual([]);
  expect(made.take([OTHER, KEY].map(key => key.toString('base64')), held)).toEqual([expect.objectContaining({ kind: 'messages', conversation: MEMO, gap: false, messages: [expect.objectContaining({ text: 'Rotate the staging token on Tuesday' })] })]);
  // A file taken back alone is gone from its note, and a note with nothing left in it is too.
  const alone = { ...note, sealed: made.words({ id: NOTE, text: '', files: [LOG] }).sealed };
  expect(opened(made, { ...note, files: undefined }, { ...alone, files: undefined })).toEqual([expect.objectContaining({ files: undefined, deleted: false }), expect.objectContaining({ deleted: true })]);
  // Without a key of its own this Mac offers none.
  expect(memo().opened(state)).toEqual({ ...state, memo: undefined });
});

it('seals what’s for the memo whatever the server says of it later', () => {
  const made = memo(KEY);
  opened(made, ...messages.messages);
  // The server names another conversation, or none, and what was written for this one still waits here.
  made.opened({ ...state, memo: { conversation: NOTE, github: JANE } });
  made.take([], undefined);
  made.opened({ ...state, memo: undefined });
  expect([made.is(MEMO), made.is(NOTE), made.is(LOG.id), made.is(undefined), made.ready]).toEqual([true, true, false, false, false]);
  expect(() => made.edited(NOTE, 'New words')).toThrow();
  expect(made.edited(MEMO, 'Words for a friend')).toBeNull();
  made.take([KEY.toString('base64')], undefined);
  expect(made.edited(NOTE, 'New words')?.text).toBe('');
});
