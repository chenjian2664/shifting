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
import { afterEach, expect, it, vi } from 'vitest';
import { createHash, X509Certificate } from 'node:crypto';
import { rootCertificates } from 'node:tls';
import type { BrowserWindow } from 'electron';
import type { RepositorySearchResultDto, WorkspaceDto } from '../types';
import { fileRequests, publicRepositories, startChat } from './chatMain';

const NO_WORK = { kept: '/nowhere/chat-work.json', progress: async () => null, activity: async () => [] };
const { shown } = vi.hoisted(() => ({ shown: [] as { title: string; body: string }[] }));
const { notices } = vi.hoisted(() => ({ notices: [] as { click?: () => void; close: () => void }[] }));
const fromPartition = vi.hoisted(() => vi.fn((_id: string, _options: unknown) => ({
  fetch: vi.fn(async (_url: string, _options: RequestInit) => new Response()),
  setCertificateVerifyProc: vi.fn<(verify: NonNullable<Parameters<Electron.Session['setCertificateVerifyProc']>[0]>) => void>(),
})));
vi.mock('electron', () => ({ session: { fromPartition }, Notification: class {
  static isSupported = () => true;
  constructor(private readonly options: { title: string; body: string }) {}
  click?: () => void;
  on(event: string, listener: () => void) { if (event === 'click') this.click = listener; }
  close = vi.fn();
  show() { shown.push(this.options); notices.push(this); }
} }));
afterEach(() => { vi.useRealTimers(); });

it('isolates cached file connections when a server key changes or public trust replaces it', async () => {
  const data = rootCertificates[0];
  const key = createHash('sha256').update(new X509Certificate(data).publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
  const host = 'chat.example.com';
  const send = fileRequests();
  for (const pin of [key, key.toUpperCase(), 'a'.repeat(64), undefined]) await send({ host, key: pin }, 'one', {});
  const [first, second, normal] = fromPartition.mock.results.map(call => call.value as ReturnType<typeof fromPartition>);
  expect(fromPartition).toHaveBeenCalledTimes(3);
  expect(new Set(fromPartition.mock.calls.map(([partition]) => partition)).size).toBe(3);
  expect(first.fetch).toHaveBeenCalledTimes(2);
  expect(first.fetch).toHaveBeenCalledWith('https://chat.example.com/v1/files/one', { credentials: 'omit', redirect: 'error', cache: 'no-store' });
  expect(normal.setCertificateVerifyProc).not.toHaveBeenCalled();
  const decide = vi.fn();
  const check = (files: typeof first, hostname: string, pem: string) => {
    const [verify] = files.setCertificateVerifyProc.mock.calls[0];
    verify({ hostname, certificate: { data: pem } } as Electron.Request, decide);
  };
  check(first, host, data);
  check(second, host, data);
  check(first, 'different.example.com', data);
  check(first, host, 'invalid certificate');
  expect(decide.mock.calls.flat()).toEqual([0, -2, -2, -2]);
});

it('names only repositories anyone on GitHub can see, asking about each once an hour', async () => {
  vi.useFakeTimers();
  const follow = (monitoredRepositoryId: number, monitoredRepo: string, webBaseUrl = 'https://github.com') =>
    ({ monitoredRepositoryId, monitoredOwner: 'example', monitoredRepo, hostingServer: { provider: 'GITHUB', webBaseUrl } }) as WorkspaceDto;
  const found: Record<string, { id: number; visibility: string }[]> = { open: [{ id: 1, visibility: 'public' }], closed: [{ id: 2, visibility: 'private' }],
    company: [{ id: 3, visibility: 'internal' }], unknown: [{ id: 4, visibility: 'unknown' }], replaced: [{ id: 99, visibility: 'public' }], gone: [] };
  const find = vi.fn(async (name: string) => {
    const repository = name.replace('example/', '');
    if (!(repository in found)) throw new Error('GitHub can’t be reached');
    return found[repository] as RepositorySearchResultDto[];
  });
  const named = publicRepositories(find);
  const here = [follow(1, 'open'), follow(2, 'closed'), follow(3, 'company'), follow(4, 'unknown'), follow(5, 'replaced'), follow(6, 'gone'), follow(7, 'unread'), follow(8, 'open', 'https://git.example.com')];
  expect(await named(here)).toEqual(['example/open']);
  expect(find).toHaveBeenCalledTimes(7);
  // The next connection asks only about the one that couldn't be read. An hour later each is asked about, since a repository can turn
  // private; while GitHub can't say, it isn't named.
  find.mockClear();
  expect(await named(here)).toEqual(['example/open']);
  expect(find.mock.calls).toEqual([['example/unread']]);
  await vi.advanceTimersByTimeAsync(3_600_000);
  find.mockRejectedValueOnce(new Error('GitHub can’t be reached'));
  expect(await named(here)).toEqual([]);
  expect(await named(here)).toEqual(['example/open']);
  // Under another name it may be private by now.
  found.secret = [{ id: 1, visibility: 'private' }];
  expect(await named([follow(1, 'secret')])).toEqual([]);
  expect(await named(here)).toEqual(['example/open']);
  await vi.advanceTimersByTimeAsync(3_600_000);
  found.open[0].visibility = 'private';
  expect(await named(here)).toEqual([]);
});

it('opens what a link or notification names now, or once a page still loading listens', async () => {
  const page = { isDestroyed: () => false, isLoading: vi.fn(() => true), send: vi.fn() };
  const window = { isDestroyed: () => false, isFocused: () => true, webContents: page } as unknown as BrowserWindow;
  const { feed, open } = startChat({ helper: async () => ({}), workspaces: async () => [], find: async () => [], window: () => window, reveal: async () => undefined, unsent: '/nowhere/chat-unsent.json', work: NO_WORK });
  try {
    open('join/AbCdEfGhIjKlMnOpQrStUv');
    await Promise.resolve();
    expect(page.send).not.toHaveBeenCalled();
    feed.snapshot();
    feed.snapshot();
    expect(page.send.mock.calls).toEqual([['chat:open', 'join/AbCdEfGhIjKlMnOpQrStUv']]);
    page.isLoading.mockReturnValue(false);
    open('general');
    await vi.waitFor(() => expect(page.send).toHaveBeenLastCalledWith('chat:open', 'general'));
  }
  finally { feed.close(); }
});

it('keeps a link until the window that shows it listens, while the app still opens and in each new window', async () => {
  // Its page is there long before the app is, which has to wait for the backend first.
  const loaded = () => ({ isDestroyed: () => false, isLoading: () => false, send: vi.fn() });
  let page = loaded();
  const window = () => ({ isDestroyed: () => false, isFocused: () => true, webContents: page }) as unknown as BrowserWindow;
  const { feed, open } = startChat({ helper: async () => ({}), workspaces: async () => [], find: async () => [], window, reveal: async () => undefined, unsent: '/nowhere/chat-unsent.json', work: NO_WORK });
  try {
    for (const link of ['join/AbCdEfGhIjKlMnOpQrStUv', 'join/BbCdEfGhIjKlMnOpQrStUv']) {
      page = loaded();
      open(link);
      await new Promise(resolve => { setImmediate(resolve); });
      expect(page.send).not.toHaveBeenCalled();
      feed.snapshot();
      expect(page.send.mock.calls).toEqual([['chat:open', link]]);
      open('general');
      await vi.waitFor(() => expect(page.send).toHaveBeenLastCalledWith('chat:open', 'general'));
    }
  }
  finally { feed.close(); }
});

const jane = { id: 1002, login: 'jane-example' };
const status = { server: { host: 'chat.example.com', account: { github: jane, devices: [{ deviceID: 'local', thisDevice: true, joinedAt: 1 }] } } };

it('catches up on the chats even while the work they’re about can’t be read yet', async () => {
  const sent: string[] = [];
  const helper = async (operation: string, payload?: object) => {
    if (operation === 'chatSend') sent.push((JSON.parse((payload as { frame: string }).frame) as { frame: { kind: string } }).frame.kind);
    if (operation === 'serverStatus') return status;
    return operation === 'chatInbox' ? { chat: { state: 'connected', run: 'one' } } : {};
  };
  const { feed } = startChat({ helper, workspaces: () => { throw new Error('The backend has not reported its port yet.'); }, find: async () => [], window: () => null, reveal: async () => undefined, unsent: '/nowhere/chat-unsent.json', work: NO_WORK });
  try {
    await feed.hint();
    await vi.waitFor(() => expect(sent).toEqual(['catchUp']));
  }
  finally { feed.close(); }
});

it('says who came with your code even where notifications hide what messages say', async () => {
  const sam = { id: 1003, login: 'sam-example' };
  const TALK = '3f2504e0-4f89-41d3-9a0c-0305e82c3310';
  const message = (number: number, more: object) => ({ kind: 'messages', conversation: TALK, gap: false,
    messages: [{ id: `3f2504e0-4f89-41d3-9a0c-${String(number).padStart(12, '0')}`, number, change: number, from: sam, text: 'jane-example', reaches: [], sentAt: 1, deleted: false, reactions: [], ...more }] });
  const frames = [{ kind: 'state', privacy: { messages: 'shared', requests: 'anyone', findable: true, receipts: true }, notifications: { direct: true, mentions: true, groups: false, showText: false },
    friends: [], incoming: [], outgoing: [], blocked: [] }, { kind: 'caughtUp' },
  { kind: 'conversation', id: TALK, status: 'open', members: [{ github: jane, read: 0 }, { github: sam, read: 0 }], unread: 1, mentions: 0, muted: false, pinned: false }];
  let waiting: object[] = [];
  let state = 'connected';
  const reveal = vi.fn(async () => undefined);
  const helper = async (operation: string) => operation === 'serverStatus' ? status : operation !== 'chatInbox' ? {}
    : { chat: { state, run: 'one', frames: Buffer.from(waiting.splice(0).map(frame => `${JSON.stringify({ type: 'chat', frame })}\n`).join('')).toString('base64') } };
  const { feed } = startChat({ helper, workspaces: async () => [], find: async () => [], window: () => null, reveal, unsent: '/nowhere/chat-unsent.json', work: NO_WORK });
  try {
    await feed.hint();
    waiting = [...frames, message(1, { event: 'joined' })];
    await feed.hint();
    waiting = [message(2, { text: 'Hi' })];
    await feed.hint();
    expect(shown).toEqual([{ title: 'sam-example', body: 'Joined with your code' }, { title: 'sam-example', body: 'New message' }]);

    // What came of work is nobody's words, so it's told all the same.
    const work = { kind: 'fix', pull: 'owner/repo#41', comments: [1], whom: [jane.id], agent: true, again: false, steps: [{ what: 'start', at: 1 }] };
    waiting = [message(9, { text: '', work: { ...work, now: { what: 'read', since: 1 } } })];
    await feed.hint();
    waiting = [message(9, { text: '', change: 10, work: { ...work, steps: [...work.steps, { what: 'push', at: 2, count: 1, commit: '8be21f0' }], end: { how: 'done', at: 2 } } })];
    await feed.hint();
    expect(shown.splice(2)).toEqual([{ title: 'sam-example’s agent', body: 'Fixed your comment and pushed 1 commit to #41' }]);

    // One in a group says where, and lets go of no file the window is just handing over.
    const [GROUP, GENERAL] = ['3f2504e0-4f89-41d3-9a0c-0305e82c3320', '3f2504e0-4f89-41d3-9a0c-0305e82c3321'];
    feed.files.give(GROUP, new Uint8Array(3));
    waiting = [{ kind: 'group', id: GROUP, name: 'example/harbor', general: GENERAL, people: [{ github: jane, admin: true }, { github: sam, admin: false }], muted: false, pinned: false },
      { kind: 'conversation', id: GENERAL, status: 'open', members: [{ github: jane, read: 0 }], unread: 1, mentions: 1, muted: false, pinned: false, topic: { group: GROUP, name: 'General', last: 1 } },
      { ...message(3, { reaches: [jane.id] }), conversation: GENERAL }];
    await feed.hint();
    expect(shown.at(-1)).toEqual({ title: 'sam-example in example/harbor', body: 'New message' });
    expect(feed.files.has({ id: GROUP, name: 'notes.zip', size: 3 })).toBe(true);
    const [direct, group] = notices.slice(-2);
    waiting = [{ kind: 'gone', group: GROUP }];
    await feed.hint();
    expect(group.close).toHaveBeenCalledOnce();
    expect(direct.close).not.toHaveBeenCalled();
    group.click?.();
    state = 'off';
    await feed.hint();
    expect(direct.close).toHaveBeenCalledOnce();
    direct.click?.();
    expect(reveal).not.toHaveBeenCalled();
  }
  finally { feed.close(); }
});
