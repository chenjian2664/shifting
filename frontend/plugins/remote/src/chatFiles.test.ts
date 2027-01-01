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
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatFileAddress, inShort, type ChatFile } from './chat';
import { ChatFiles, refusal } from './chatFiles';
import { Memo } from './memo';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
const id = (number: number) => `3f2504e0-4f89-41d3-9a0c-${String(number).padStart(12, '0')}`;
const bytesOf = (size: number, start: number[] = PNG) => {
  const bytes = Uint8Array.from({ length: size }, (_, at) => at % 251);
  bytes.set(start.slice(0, size));
  return bytes;
};
/** Whether they're the same, which toEqual takes seconds to say of this many. */
const alike = (one: Uint8Array | number[], other: Uint8Array | number[]) => Buffer.from(one).equals(Buffer.from(other));
const file = (number: number, size: number): ChatFile => ({ id: id(number), name: `file-${number}.png`, size });
const still = new AbortController().signal;

/** The server's part: it keeps what comes in its place, and answers each piece with how much is there. */
function server() {
  const held = new Map<string, { size: number; bytes: number[]; small?: number[] }>();
  const asked: string[] = [];
  let pass = 1;
  let most = Infinity;
  let cut = Infinity;
  let trouble: ((path: string, body: Uint8Array | undefined) => number | Error | Response | undefined) | null = null;
  const memo = new Memo();
  memo.take([Buffer.alloc(32, 7).toString('base64')], undefined);
  const files: ChatFiles = new ChatFiles({
    memo: each => memo.file(each),
    server: async () => ({ host: 'chat.example.com' }),
    askPass: async () => files.passed(`pass-${pass}`),
    fetch: async (_server, path, init) => {
      const body = init.body as Uint8Array | undefined;
      asked.push(`${init.method ?? 'GET'} ${path.slice(24)}${body === undefined ? '' : ` ${body.length}`}`);
      const failed = trouble?.(path, body);
      if (failed instanceof Error) throw failed;
      if (failed instanceof Response) return failed;
      if (failed !== undefined) return new Response(null, { status: failed });
      if ((init.headers as Record<string, string>).Authorization !== `Bearer pass-${pass}`) return new Response(null, { status: 401 });
      const [name, query] = path.split('?');
      const [each, small] = name.split('/');
      const params = new URLSearchParams(query);
      const at = Number(params.get('at'));
      const found = held.get(each);
      if (init.method !== 'PUT') {
        if (found === undefined) return new Response(null, { status: 404 });
        const all = Uint8Array.from(small === undefined ? found.bytes.slice(at, at + 512 * 1024) : found.small ?? []);
        return new Response(all.length <= cut ? all : (async function* () {
          if (cut > 0) yield all.subarray(0, cut);
          throw new Error('cut');
        })() as unknown as BodyInit);
      }
      if (body === undefined) throw new Error('Expected upload bytes');
      if (small !== undefined) {
        if (!found) throw new Error('Preview arrived before its file');
        found.small = [...body];
        return Response.json(found.bytes.length);
      }
      const size = Number(params.get('size'));
      if (!found && size > most) return new Response(null, { status: 413 });
      const bytes = found?.bytes ?? [];
      if (!found) held.set(each, { size, bytes });
      if (at === bytes.length) for (const one of body) bytes.push(one);
      return Response.json(bytes.length);
    },
  });
  return { files, memo, held, asked, setPass: (next: number) => { pass = next; }, setMost: (next: number) => { most = next; }, setCut: (next: number) => { cut = next; }, setTrouble: (next: typeof trouble) => { trouble = next; } };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
afterEach(() => { vi.useRealTimers(); });
/** Waits as long as `work` does, on a clock that doesn't. */
async function settled<T>(work: Promise<T>): Promise<T> {
  let done = false;
  const watched = work.finally(() => { done = true; });
  watched.catch(() => undefined);
  while (!done) await vi.advanceTimersByTimeAsync(1_000);
  return watched;
}

it('sends a file in pieces with its small picture last, and goes on from what an earlier try left', async () => {
  const { files, held, asked } = server();
  const sent = file(1, 600_000);
  const bytes = bytesOf(sent.size);
  files.give(sent.id, bytes, bytesOf(20));
  expect(files.has(sent)).toBe(true);
  expect(files.has({ ...sent, size: 1 })).toBe(false);
  const there: number[] = [];
  await files.send(sent, await files.start(sent, still), still, now => there.push(now));
  const uploaded = held.get(sent.id);
  if (!uploaded) throw new Error('The file was never uploaded');
  expect(alike(uploaded.bytes, bytes)).toBe(true);
  expect(uploaded.small).toHaveLength(20);
  expect(there).toEqual([0, 262_144, 524_288, 600_000]);
  expect(asked).toEqual(['PUT 000000000001?size=600000&at=0 0', 'PUT 000000000001?size=600000&at=0 262144', 'PUT 000000000001?size=600000&at=262144 262144', 'PUT 000000000001?size=600000&at=524288 75712',
    'PUT 000000000001/small 20']);
  uploaded.bytes.length = 300_000;
  expect(await files.start(sent, still)).toBe(300_000);
});

it('takes smaller pieces where a whole one doesn’t get across, and says why the server takes none', async () => {
  const { files, held, asked, setTrouble, setMost } = server();
  const sent = file(1, 200_000);
  files.give(sent.id, bytesOf(sent.size));
  // A slow line, then a proxy that lets only small requests through.
  setTrouble((_path, body) => body !== undefined && body.length > 70_000 ? new Error('timed out') : body !== undefined && body.length > 16_000 ? 413 : undefined);
  await settled(files.send(sent, 0, still, () => undefined));
  expect(held.get(sent.id)?.bytes).toHaveLength(200_000);
  expect(asked.slice(0, 4).map(each => each.split(' ').at(-1))).toEqual(['200000', '65536', '16384', '16000']);

  setTrouble(null);
  setMost(1000);
  const large = file(2, 2000);
  asked.length = 0;
  const failed = await files.start(large, still).catch((error: unknown) => error);
  expect(refusal(failed)).toBe('room');
  // Asking again changes nothing.
  expect(asked).toHaveLength(1);
  setTrouble(() => 507);
  expect(refusal(await files.start(large, still).catch((error: unknown) => error))).toBe('disk');
  setTrouble(() => 429);
  asked.length = 0;
  expect(refusal(await files.start(large, still).catch((error: unknown) => error))).toBe('day');
  expect(asked).toHaveLength(1);
  // One that's only busy with this person's other files takes it soon.
  setTrouble(() => new Response(null, { status: 429, headers: { 'Retry-After': '1' } }));
  expect(refusal(await settled(files.start(large, still)).catch((error: unknown) => error))).toBeUndefined();
  expect(asked).toHaveLength(7);
  setTrouble(() => new Error('no line'));
  expect(refusal(await settled(files.start(large, still)).catch((error: unknown) => error))).toBeUndefined();
});

it('asks for a new pass when the server wants one, and never shows one server another’s', async () => {
  const { files, held, asked, setPass } = server();
  held.set(id(1), { size: 12, bytes: PNG, small: PNG });
  await files.read(id(1), 12);
  setPass(2);
  await files.read(id(1), 12);
  expect(asked).toHaveLength(3);
  setPass(3);
  files.startOver();
  await files.read(id(1), 12);
  expect(asked).toHaveLength(4);
  expect(vi.getTimerCount()).toBe(0);
});

it('releases a waiting file request immediately when its account goes away', async () => {
  const askPass = vi.fn(async () => {});
  const fetch = vi.fn(async () => new Response(new Uint8Array(PNG)));
  const files = new ChatFiles({ server: async () => ({ host: 'chat.example.com' }), memo: () => null, askPass, fetch });
  const pending = files.read(id(1), 12);
  await vi.advanceTimersByTimeAsync(0);
  expect(askPass).toHaveBeenCalledOnce();
  files.forget();
  await expect(pending).rejects.toThrow();
  expect(vi.getTimerCount()).toBe(0);
  expect(fetch).not.toHaveBeenCalled();
});

it('resumes an interrupted file request with a new pass after reconnecting', async () => {
  const fetch = vi.fn(async (_server: unknown, _path: string, _init: RequestInit) => new Response(new Uint8Array(PNG)));
  const askPass = vi.fn(async () => {});
  const files = new ChatFiles({ server: async () => ({ host: 'chat.example.com' }), memo: () => null, askPass, fetch });
  const pending = files.read(id(1), 12);
  await vi.advanceTimersByTimeAsync(0);
  files.startOver();
  askPass.mockImplementation(async () => files.passed('fresh'));
  await vi.advanceTimersByTimeAsync(500);
  await expect(pending).resolves.toEqual(new Uint8Array(PNG));
  expect(askPass).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][2].headers).toEqual({ Authorization: 'Bearer fresh' });
});

it('rejects a malformed upload offset instead of reporting completion', async () => {
  const { files, setTrouble } = server();
  const sent = file(1, 100);
  files.give(sent.id, bytesOf(sent.size));
  for (const receipt of ['', 'invalid', '-1', '1.5', '101', '000000100']) {
    setTrouble(() => new Response(receipt));
    await expect(files.start(sent, still)).rejects.toThrow();
    const progress: number[] = [];
    await expect(files.send(sent, 0, still, at => progress.push(at))).rejects.toThrow();
    expect(progress).toEqual([0]);
  }
});

it('shares simultaneous thumbnail reads and never caches a rejected preview', async () => {
  const { files, held, asked } = server();
  const address = chatFileAddress('small', file(1, PNG.length));
  held.set(id(1), { size: PNG.length, bytes: PNG, small: [1, 2, 3] });
  expect((await files.answer(address)).status).toBe(415);
  held.set(id(1), { size: PNG.length, bytes: PNG, small: PNG });
  const answers = await Promise.all(Array.from({ length: 10 }, () => files.answer(address)));
  expect(answers.every(reply => reply.ok)).toBe(true);
  expect(asked).toHaveLength(2);
});

it('refuses malformed file addresses before making any authenticated request', async () => {
  const { files, asked } = server();
  for (const address of ['invalid', 'shifting-chat:small/unknown', `shifting-chat:small/${id(1)}/extra`, `shifting-chat:save/${id(1)}`,
    chatFileAddress('save', { ...file(1, 4), name: 'a/b' }), chatFileAddress('save', file(1, 0)), chatFileAddress('save', file(1, 50_000_000))]) {
    expect((await files.answer(address)).status).toBe(400);
  }
  expect(asked).toEqual([]);
});

it('stops downloads at sign-out, including a thumbnail that arrives after the next account signs in', async () => {
  const { files, setTrouble, asked } = server();
  const address = chatFileAddress('small', file(1, PNG.length));
  let finish: () => void = () => { throw new Error('No thumbnail request'); };
  setTrouble(() => new Response(new ReadableStream({
    start(controller) {
      finish = () => { controller.enqueue(Uint8Array.from(PNG)); controller.close(); };
    },
  })));
  const old = files.answer(address);
  await vi.advanceTimersByTimeAsync(0);
  files.forget();
  finish();
  expect((await old).ok).toBe(false);
  setTrouble(null);
  expect((await files.answer(address)).status).toBe(404);
  expect(asked).toHaveLength(2);
});

it('never saves more bytes than the file declared', async () => {
  const { files, held } = server();
  held.set(id(1), { bytes: PNG, size: PNG.length });
  const saved = await files.answer(chatFileAddress('save', file(1, 2)));
  await expect(saved.arrayBuffer()).rejects.toThrow('exceeds its stated size');
});

it('shows only what is a picture, and saves anything as a file of its name', async () => {
  const { files, held, asked } = server();
  const bytes = bytesOf(700_000);
  held.set(id(1), { size: bytes.length, bytes: [...bytes], small: PNG });
  held.set(id(2), { size: 30, bytes: [...Buffer.from('<svg onload="alert(1)"></svg> ')], small: [...Buffer.from('<svg></svg>')] });
  const picture = { id: id(1), name: 'mirror list.png', size: bytes.length };
  const small = await files.answer(chatFileAddress('small', picture));
  expect([small.status, small.headers.get('Content-Type'), (await small.arrayBuffer()).byteLength]).toEqual([200, 'image/png', 12]);
  await files.answer(chatFileAddress('small', picture));
  // It's here since.
  expect(asked).toHaveLength(1);
  expect(alike(new Uint8Array(await (await files.answer(chatFileAddress('save', picture))).arrayBuffer()), bytes)).toBe(true);
  const drawn = { id: id(2), name: 'it’s (1).svg', size: 30 };
  expect((await files.answer(chatFileAddress('small', drawn))).status).toBe(415);
  const saved = await files.answer(chatFileAddress('save', drawn));
  expect([saved.headers.get('Content-Type'), saved.headers.get('Content-Length'), saved.headers.get('Content-Disposition')])
    .toEqual(['application/octet-stream', '30', 'attachment; filename*=UTF-8\'\'it%E2%80%99s%20%281%29.svg']);
  expect((await files.answer(chatFileAddress('save', { ...picture, id: id(3) }))).status).toBe(404);
});

it('shows what it was given while it’s on its way, and its small picture after that, until chat is off', async () => {
  const { files, asked } = server();
  const sent = file(1, 100);
  files.give(sent.id, bytesOf(100), bytesOf(20));
  expect((await files.read(sent.id, 100)).length).toBe(100);
  files.release([sent.id]);
  expect((await (await files.answer(chatFileAddress('small', sent))).arrayBuffer()).byteLength).toBe(20);
  expect(asked).toEqual([]);
  files.give(id(2), bytesOf(5));
  files.releaseAllBut(new Set([id(3)]));
  expect(files.has(file(2, 5))).toBe(false);
  files.forget();
  expect((await files.answer(chatFileAddress('small', sent))).status).toBe(404);
});

it('says what files are in a few words, as the server does', () => {
  const picture: ChatFile = { ...file(1, 1), picture: { width: 1, height: 1 } };
  const log = { ...file(2, 1), name: 'ci-retry.log' };
  expect([[picture], [log], [picture, picture], [log, log], [picture, log], [picture, picture, log], [picture, picture, log, log]].map(inShort))
    .toEqual(['Picture', 'ci-retry.log', '2 pictures', '2 files', 'Picture and a file', '2 pictures and a file', '2 pictures and 2 files']);
});

it('stops an oversized body after one download piece, preview or receipt', async () => {
  const chunk = bytesOf(1024 * 1024);
  let sent = 0;
  const endless = () => new Response(new ReadableStream({ pull: to => { sent++; to.enqueue(chunk); } }));
  const { files, setTrouble } = server();
  setTrouble(() => endless());
  expect((await files.read(id(1), 1024)).length).toBeLessThanOrEqual(1024);
  expect(sent).toBeLessThanOrEqual(2);
  sent = 0;
  expect((await files.answer(chatFileAddress('small', file(1, 4)))).status).toBe(415);
  expect(sent).toBeLessThanOrEqual(2);
  sent = 0;
  await expect(files.start(file(1, 4), still)).rejects.toThrow();
  expect(sent).toBeLessThanOrEqual(2);
});

it('goes on from what came of a piece when a slow line took longer than one request may', async () => {
  const { files, held, asked, setCut } = server();
  held.set(id(1), { size: 900_000, bytes: [...bytesOf(900_000)] });
  setCut(200_000);
  expect(alike(await settled(files.read(id(1), 900_000)), bytesOf(900_000))).toBe(true);
  expect(asked).toEqual([0, 200_000, 400_000, 600_000, 800_000].map(at => `GET ${id(1).slice(24)}?at=${at}`));
  // Nothing at all came: it's asked for again, and given up in the end.
  setCut(0);
  await expect(settled(files.read(id(1), 900_000))).rejects.toThrow('cut');
});

it('gives the server a file of the memo only sealed, the same each time, and opens what comes back', async () => {
  const { files, memo, held, asked, setTrouble } = server();
  const [sent, bytes, small] = [{ ...file(1, 600_000), picture: { width: 40, height: 30 } }, bytesOf(600_000), bytesOf(20)];
  memo.add([sent]);
  files.give(sent.id, bytes, small);
  expect(files.has(sent)).toBe(true);
  const there: number[] = [];
  // The line drops for good after the first piece.
  setTrouble((path, body) => path.includes('at=262144') && body !== undefined ? new Error('no line') : undefined);
  await expect(settled(files.send(sent, await files.start(sent, still), still, now => there.push(now)))).rejects.toThrow('no line');
  const partial = held.get(sent.id);
  if (!partial) throw new Error('The first chunk was never uploaded');
  const first = [...partial.bytes];
  setTrouble(null);
  await files.send(sent, await files.start(sent, still), still, now => there.push(now));
  expect(Math.max(...there)).toBe(600_000);
  const kept = held.get(sent.id);
  if (!kept) throw new Error('The resumed upload is missing');
  expect([kept.size, kept.bytes.length, kept.small?.length]).toEqual([600_037, 600_037, 57]);
  expect(alike(kept.bytes.slice(0, first.length), first)).toBe(true);
  expect(Buffer.from(kept.bytes).includes(Buffer.from(bytes.subarray(0, 32)))).toBe(false);
  // As on another Mac, which has only the key and the note.
  files.forget();
  expect(alike(await files.read(sent.id, 600_000), bytes)).toBe(true);
  expect(await files.read(sent.id, 100)).toEqual(bytes.slice(0, 100));
  expect(new Uint8Array(await (await files.answer(chatFileAddress('small', sent))).arrayBuffer())).toEqual(small);
  asked.length = 0;
  await files.answer(chatFileAddress('small', sent));
  expect(asked).toEqual([]);
  const saved = await files.answer(chatFileAddress('save', sent));
  expect([saved.headers.get('Content-Length'), alike(new Uint8Array(await saved.arrayBuffer()), bytes)]).toEqual(['600000', true]);
  // One that isn't what was sealed is never shown as it is.
  kept.bytes[500_000] ^= 1;
  await expect(files.read(sent.id, 600_000)).rejects.toThrow('This file can’t be opened here.');
  expect((await files.answer(chatFileAddress('save', sent))).ok).toBe(false);
});
