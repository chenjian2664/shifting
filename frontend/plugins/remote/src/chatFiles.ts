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
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { checkedChatFile, MOST_SMALL, pictureType, SEAL_BYTES, UUID, type ChatFile, type ChatRefusal } from './chat';
import type { MemoFile } from './memo';

/** The server this Mac is on; a private one also with the key it must have, as the start of its hash in hex. */
export type ChatServer = { host: string; key?: string };
export type ChatFilesHost = {
  server: () => Promise<ChatServer | null>;
  /** One request to it about files, as what follows /v1/files/ in its address. */
  fetch: (server: ChatServer, path: string, init: RequestInit) => Promise<Response>;
  /** Asks the server for a pass, which comes back as a frame. */
  askPass: () => Promise<void>;
  /** How a file of the person's memo is sealed, since the server gets no other from it; null for one that isn't there. */
  memo: (id: string) => MemoFile | null;
};

type Bytes = Uint8Array<ArrayBuffer>;
/** `sealed` as it goes to the memo, once: a file that goes on from an earlier try has to be the same. */
type Given = { bytes: Bytes; small?: Bytes; sealed?: { bytes: Bytes; small?: Bytes } };

const PIECE = 256 * 1024;
/** The server serves at most this much per download request. */
const DOWNLOAD = 512 * 1024;
/** What a slow line still gets across in the time a server gives one request. */
const LEAST = 16_000;
const TRIES = 6;
const REQUEST_MS = 30_000;
const PASS_MS = 10_000;
/** Small pictures stay in memory up to this much, so a chat opened again shows them at once. */
const KEPT = 32 * 1024 * 1024;
/** The server does 12 things at once for a person, on all their devices together. */
const AT_ONCE = 6;
const NOTHING = new Uint8Array();

class Refused extends Error {
  /** `soon` when only too much is on its way for this person right now. */
  constructor(readonly status: number, readonly soon = false) { super(status === 404 ? 'This file isn’t on the server any more.' : 'The server can’t do this now.'); }
}

/** Why the server didn't take a file, where its person can do something about it. */
export const refusal = (error: unknown): ChatRefusal | undefined =>
  error instanceof Refused && !error.soon ? error.status === 413 ? 'room' : error.status === 507 ? 'disk' : error.status === 429 ? 'day' : undefined : undefined;

/** Anything but the server's clear no may go through next time. */
const mayPass = (error: unknown): boolean => !(error instanceof Refused) || error.soon || error.status >= 500 && error.status !== 507;

/**
 * Stop at the limit for this request. A partial download can resume at the next byte, but a thumbnail or an upload receipt must be complete.
 */
async function bytesIn(reply: Response, room: number, piece: boolean): Promise<Bytes> {
  const parts: Uint8Array[] = [];
  const reader = reply.body?.getReader();
  try {
    while (reader && room > 0) {
      const part = await reader.read();
      if (part.done) break;
      if (part.value.length > 0) {
        parts.push(part.value.subarray(0, room));
        room -= part.value.length;
      }
    }
  }
  catch (error) { if (!piece || parts.length === 0) throw error; }
  finally { void reader?.cancel().catch(() => undefined); }
  return Buffer.concat(parts);
}

/** Tries again after a wait that doubles, while `again` says it's worth it. */
async function tries<T>(work: () => Promise<T>, signal?: AbortSignal, again = mayPass): Promise<T> {
  for (let failed = 1; ; failed++) {
    signal?.throwIfAborted();
    try { return await work(); }
    catch (error) {
      if (signal?.aborted === true || failed === TRIES || !again(error)) throw error;
      await new Promise(done => setTimeout(done, 250 * 2 ** failed));
    }
  }
}

function opened(memo: MemoFile, sealed: Bytes, part: 'file' | 'small'): Bytes {
  const bytes = memo.open(sealed, part);
  if (bytes === null) throw new Error('This file can’t be opened here.');
  return bytes;
}

/** Files to and from the Remote server: over HTTPS, beside chat's connection, and in pieces, so messages go on meanwhile and a lost line costs one piece. */
export class ChatFiles {
  /** What the window gave to send, until the server has its message. */
  private readonly given = new Map<string, Given>();
  private readonly small = new Map<string, Bytes>();
  private readonly loading = new Map<string, Promise<Bytes>>();
  private smallBytes = 0;
  private account = new AbortController();
  private way: Promise<{ server: ChatServer; token: string }> | null = null;
  private pass: ((token: string | null) => void) | null = null;
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly host: ChatFilesHost) {}

  passed(token: string): void {
    this.pass?.(token);
  }

  /** A new connection may be to another server, which mustn't see this one's pass. */
  startOver(): void {
    this.pass?.(null);
    this.pass = null;
    this.way = null;
  }

  give(id: string, bytes: Bytes, small?: Bytes): void {
    this.given.set(id, { bytes, small });
  }

  has({ id, size }: ChatFile): boolean {
    return this.given.get(id)?.bytes.length === size;
  }

  /** The server has these now, or nobody wants them any more. */
  release(ids: Iterable<string>): void {
    for (const id of ids) {
      const small = this.given.get(id)?.small;
      if (small !== undefined) this.keep(id, small);
      this.given.delete(id);
    }
  }

  /** What was given for a message that never came, since its page went, goes too. */
  releaseAllBut(ids: ReadonlySet<string>): void {
    this.release([...this.given.keys()].filter(id => !ids.has(id)));
  }

  /** Someone else may turn chat on next. */
  forget(): void {
    this.startOver();
    this.account.abort();
    this.account = new AbortController();
    this.given.clear();
    this.small.clear();
    this.loading.clear();
    this.smallBytes = 0;
  }

  /** Makes room for a file on the server, and says how much of it is there from an earlier try. */
  start({ id, size }: ChatFile, signal: AbortSignal): Promise<number> {
    return tries(() => this.put(id, this.host.memo(id) === null ? size : size + SEAL_BYTES, 0, NOTHING, signal), signal);
  }

  /** Sends a file from where the server has it to, as `start` said, and its small picture; `there` hears how much has got there. */
  async send({ id, size: whole }: ChatFile, from: number, signal: AbortSignal, there: (bytes: number) => void): Promise<void> {
    const given = this.given.get(id);
    if (given === undefined) throw new Error('This file isn’t here any more.');
    const memo = this.host.memo(id);
    const held = memo === null ? given : given.sealed ??= { bytes: memo.seal(given.bytes, 'file'), small: given.small && memo.seal(given.small, 'small') };
    const size = held.bytes.length;
    let piece = PIECE;
    let furthest = from;
    let still = 0;
    for (let at = from; at < size;) {
      there(Math.min(at, whole));
      const next: number = await tries(() => this.put(id, size, at, held.bytes.subarray(at, at + piece), signal), signal, error => {
        // A slow line needs more time for a piece than it gets, and a proxy set up before files took smaller ones.
        const smaller = piece > LEAST;
        piece = Math.max(LEAST, piece / 4);
        return mayPass(error) || smaller && refusal(error) === 'room';
      });
      still = next > furthest ? 0 : still + 1;
      furthest = Math.max(furthest, next);
      if (still === TRIES) throw new Error('The server takes no more of this file.');
      at = next;
    }
    if (held.small !== undefined) await tries(() => this.request(`${id}/small`, { method: 'PUT', body: held.small, signal }), signal);
    there(whole);
  }

  /** All of a file, or as much of its start as asked for. */
  async read(id: string, size: number): Promise<Bytes> {
    const memo = this.given.has(id) ? null : this.host.memo(id);
    // One that's sealed opens only whole.
    return memo === null ? this.pieces(id, size) : opened(memo, await this.pieces(id, memo.size + SEAL_BYTES), 'file').slice(0, size);
  }

  private async pieces(id: string, size: number): Promise<Bytes> {
    const { signal } = this.account;
    const all = new Uint8Array(size);
    for (let at = 0; at < size;) {
      const piece = await this.piece(id, at, signal);
      all.set(piece.subarray(0, size - at), at);
      at += piece.length;
    }
    return all;
  }

  /** What the window's own addresses show, a picture's `small/` one, and what they `save/`, a file by its size and name. Only what starts as a picture is ever given as one. */
  async answer(address: string): Promise<Response> {
    // The protocol is reachable independently of chat:save, so validate before using any address with a bearer token.
    const url = URL.parse(address);
    if (url === null || url.protocol !== 'shifting-chat:' || url.host !== '' || url.hash !== '') return new Response(null, { status: 400 });
    const [how, id, extra] = url.pathname.split('/');
    if (extra !== undefined || !UUID.test(id)) return new Response(null, { status: 400 });
    try {
      if (how === 'small' && url.search === '') {
        const small = await this.smallOf(id);
        const type = small.length <= MOST_SMALL ? pictureType(small) : null;
        return type === null ? new Response(null, { status: 415 }) : new Response(small, { headers: { 'Content-Type': type } });
      }
      const file = checkedChatFile({ id, size: Number(url.searchParams.get('size')), name: url.searchParams.get('name') });
      if (how !== 'save' || file === null) return new Response(null, { status: 400 });
      const { name, size } = file;
      const { signal } = this.account;
      const body = this.host.memo(id) === null ? this.stream(id, size, await this.piece(id, 0, signal), signal) : await this.read(id, size);
      return new Response(body, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(size),
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, sign => `%${sign.charCodeAt(0).toString(16)}`)}` } });
    }
    catch (error) { return new Response(null, { status: error instanceof Refused ? error.status : 504 }); }
  }

  private stream(id: string, size: number, first: Bytes, account: AbortSignal): ReadableStream<Bytes> {
    const stop = new AbortController();
    const signal = AbortSignal.any([account, stop.signal]);
    let at = 0;
    return new ReadableStream({
      pull: async to => {
        signal.throwIfAborted();
        const piece = at === 0 ? first : await this.piece(id, at, signal);
        if (piece.length > size - at) throw new Error('The file exceeds its stated size.');
        at += piece.length;
        to.enqueue(piece);
        if (at >= size) to.close();
      },
      cancel: () => stop.abort(),
    });
  }

  private smallOf(id: string): Promise<Bytes> {
    const kept = this.given.get(id)?.small ?? this.small.get(id);
    if (kept !== undefined) {
      this.keep(id, kept);
      return Promise.resolve(kept);
    }
    const loading = this.loading.get(id);
    if (loading) return loading;
    const next = (async () => {
      const memo = this.host.memo(id);
      const { signal } = this.account;
      const bytes = await tries(() => this.request(`${id}/small`, { signal }), signal);
      signal.throwIfAborted();
      const picture = memo === null ? bytes : opened(memo, bytes, 'small');
      this.keep(id, picture);
      return picture;
    })().finally(() => { if (this.loading.get(id) === next) this.loading.delete(id); });
    this.loading.set(id, next);
    return next;
  }

  /** The ones shown last stay. */
  private keep(id: string, bytes: Bytes): void {
    if (bytes.length > MOST_SMALL || pictureType(bytes) === null) return;
    this.smallBytes += bytes.length - (this.small.get(id)?.length ?? 0);
    this.small.delete(id);
    this.small.set(id, bytes);
    for (const [each, { length }] of this.small) {
      if (this.smallBytes <= KEPT) break;
      this.small.delete(each);
      this.smallBytes -= length;
    }
  }

  private async piece(id: string, at: number, signal: AbortSignal): Promise<Bytes> {
    const bytes = this.given.get(id)?.bytes.subarray(at) ?? await tries(() => this.request(`${id}?at=${at}`, { signal }, true), signal);
    signal.throwIfAborted();
    if (bytes.length === 0) throw new Error('The file ends early.');
    return bytes;
  }

  /** How much of the file is there now. */
  private async put(id: string, size: number, at: number, body: Bytes, signal: AbortSignal): Promise<number> {
    const receipt = new TextDecoder().decode(await this.request(`${id}?size=${size}&at=${at}`, { method: 'PUT', body, signal }));
    if (!/^\d{1,8}$/.test(receipt) || Number(receipt) > size) throw new Refused(400);
    return Number(receipt);
  }

  private async request(path: string, init: RequestInit = {}, piece = false): Promise<Bytes> {
    if (this.running === AT_ONCE) await new Promise<void>(next => this.waiting.push(next));
    else this.running++;
    try {
      for (let again = false; ; again = true) {
        init.signal?.throwIfAborted();
        const way = this.way ??= this.open();
        const { server, token } = await way;
        if (this.way !== way) throw new Error('The server connection changed.');
        const signal = AbortSignal.any([AbortSignal.timeout(REQUEST_MS), ...init.signal == null ? [] : [init.signal]]);
        const reply = await this.host.fetch(server, path, { ...init, signal, headers: { Authorization: `Bearer ${token}` } });
        // One extra byte distinguishes oversized previews and receipts from valid ones.
        if (reply.ok) return await bytesIn(reply, piece ? DOWNLOAD : init.method === 'PUT' ? 9 : MOST_SMALL + 1, piece);
        void reply.body?.cancel().catch(() => undefined);
        if (reply.status !== 401 || again) throw new Refused(reply.status, reply.status === 429 && reply.headers.has('Retry-After'));
        // A pass lasts an hour, or until the server starts again.
        if (this.way === way) this.way = null;
      }
    }
    finally {
      const next = this.waiting.shift();
      if (next === undefined) this.running--;
      else next();
    }
  }

  private open(): NonNullable<ChatFiles['way']> {
    const way = this.host.server().then(async server => {
      if (this.way !== way) throw new Error('The server connection changed.');
      if (server === null) throw new Error('This Mac has no server.');
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const token = await new Promise<string>((resolve, reject) => {
          // Retry on reconnection. Signing out also aborts the transfer, which prevents a retry with another account.
          this.pass = value => value === null ? reject(new Error('The server connection changed.')) : resolve(value);
          timer = setTimeout(() => reject(new Error('The server gave no pass.')), PASS_MS);
          timer.unref?.();
          this.host.askPass().catch(reject);
        });
        return { server, token };
      }
      finally {
        clearTimeout(timer);
        if (this.way === way) this.pass = null;
      }
    });
    way.catch(() => { if (this.way === way) this.way = null; });
    return way;
  }
}

/** A photo as a JPEG, by macOS's own tool. */
export async function jpegOf(photo: Bytes): Promise<Bytes> {
  const folder = await mkdtemp(path.join(tmpdir(), 'shifting-photo-'));
  try {
    const [from, to] = [path.join(folder, 'photo'), path.join(folder, 'photo.jpg')];
    await writeFile(from, photo);
    await promisify(execFile)('/usr/bin/sips', ['--setProperty', 'format', 'jpeg', '--setProperty', 'formatOptions', '85', from, '--out', to], { timeout: REQUEST_MS });
    return new Uint8Array(await readFile(to));
  }
  finally { await rm(folder, { recursive: true, force: true }); }
}
