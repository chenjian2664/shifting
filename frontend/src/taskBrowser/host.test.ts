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
import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { afterEach, expect, it, vi } from 'vitest';
import type { BrowserCommand, BrowserRequest, BrowserRequests, TaskBrowserState } from './contracts';
import { TaskBrowserHost } from './host';

const pages = vi.hoisted(() => ({
  run: vi.fn(async (_command: BrowserCommand, _active: () => boolean) => 'Snapshot'),
  navigate: vi.fn(async (_url: string) => {}),
  reload: vi.fn(),
  goBack: vi.fn(),
  goForward: vi.fn(),
  invalidate: vi.fn(),
  destroy: vi.fn(),
}));

vi.mock('./page', () => ({
  TaskPage: class {
    view = { setBounds: vi.fn(), setVisible: vi.fn(), getVisible: () => true, webContents: Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      navigationHistory: { canGoBack: () => true, canGoForward: () => false, goBack: pages.goBack, goForward: pages.goForward },
      reload: pages.reload,
    }) };
    run = pages.run;
    navigate = pages.navigate;
    invalidate = pages.invalidate;
    destroy = pages.destroy;
  },
}));

const origin = 'http://localhost:5190';
const bounds = { x: 400, y: 40, width: 480, height: 600 };
const open = { action: 'open', url: origin + '/settings' } as const;
const click = { action: 'click', target: 'old-2' } as const;
function ask(id: string, command: BrowserCommand = open, taskId = 'task', turnId = 'turn'): BrowserRequest {
  return { id, taskId, turnId, command, expiresAt: Date.now() + 20_000 };
}

function fixture(start = true) {
  vi.useFakeTimers();
  const children = new Set<unknown>();
  let tabs: TaskBrowserState[] = [];
  const window = {
    isVisible: () => true, isMinimized: () => false, isDestroyed: () => false,
    getContentBounds: () => ({ width: 1100, height: 760 }),
    webContents: {
      isDestroyed: () => false, getZoomFactor: () => 1,
      send: (_channel: string, states: TaskBrowserState[]) => { tabs = states; },
    },
    contentView: {
      get children() { return [...children]; },
      addChildView: (view: unknown) => children.add(view), removeChildView: (view: unknown) => children.delete(view),
    },
  };
  let next = Promise.withResolvers<BrowserRequests>();
  const answer = vi.fn(async (_id: string, _result: string) => {});
  const host = new TaskBrowserHost({
    window: () => window as unknown as BrowserWindow, backendPort: () => '9527', raiseNotices: () => {}, answer,
    requests: () => next.promise,
  });
  if (start) void host.start();
  let version = 0;
  const poll = async (...requests: BrowserRequest[]) => {
    next.resolve({ version: ++version, requests, pending: requests.map(item => item.id) });
    next = Promise.withResolvers<BrowserRequests>();
    await vi.advanceTimersByTimeAsync(0);
  };
  const allow = async (task = 'task', id = 'first') => {
    host.place(task, 'turn', bounds, id);
    host.control(task, 'allow', id);
    await vi.advanceTimersByTimeAsync(0);
  };
  return { host, poll, allow, answer, children, tabs: () => tabs };
}

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('binds Allow to the requested tab, the visible turn and just its origin', async () => {
  const { host, poll, allow, children, tabs, answer } = fixture();
  for (const url of ['http://localhost:9527', 'http://127.0.0.1:9527', 'http://localhost:80', 'https://localhost:4712',
    'http://localhost:8147@other.example/', 'http://localhost.example:8147', 'file:///tmp/page']) {
    await poll(ask(url, { action: 'open', url }));
    expect(tabs()).toEqual([]);
  }
  await poll(ask('old'));
  host.control('task', 'close', 'old');
  expect(answer).toHaveBeenCalledWith('old', expect.stringContaining('not granted'));
  await poll(ask('first'));
  expect(tabs()).toMatchObject([{ id: 'first', taskId: 'task', origin, mode: 'asking' }]);
  expect(() => host.control('task', 'allow', 'first')).toThrow(/Show the page/);
  host.place('task', 'another-turn', bounds, 'first');
  expect(() => host.control('task', 'allow', 'first')).toThrow(/turn/);
  host.control('task', 'allow', 'old');
  expect(children.size).toBe(0);
  expect(pages.run).not.toHaveBeenCalled();
  await allow();
  expect(children.size).toBe(1);
  expect(answer).toHaveBeenCalledWith('first', 'Snapshot');
  await poll(ask('second', { action: 'open', url: origin + '/profile' }));
  expect(children.size).toBe(1);
  await poll(ask('third', { action: 'open', url: 'http://localhost:5191' }));
  expect(answer).toHaveBeenCalledWith('third', expect.stringContaining('approved origin'));
  await poll(ask('fourth', click, 'other'));
  expect(answer).toHaveBeenCalledWith('fourth', expect.stringContaining('No test page'));
  expect(pages.run).toHaveBeenCalledTimes(2);
  host.dispose();
  expect(pages.destroy).toHaveBeenCalledOnce();
  expect(children.size).toBe(0);
});

it('lets the person navigate before an agent starts and discards the old session when they change servers', () => {
  const { host, children, tabs } = fixture(false);
  for (const url of ['localhost:9527/', '127.0.0.1:9527', 'https://localhost:5318', 'localhost:89', 'example.org', 'localhost:5173@other.example']) {
    expect(() => host.open('task', url)).toThrow(/local development/);
  }
  const page = host.open('task', ' localhost:5190/settings ');
  expect(page).toMatchObject({ taskId: 'task', origin, url: open.url, mode: 'manual' });
  expect(pages.navigate).toHaveBeenCalledWith(open.url);
  host.place('task', null, bounds, page.id);
  expect(children.size).toBe(1);
  expect(host.open('task', origin + '/next', page.id).id).toBe(page.id);
  host.control('task', 'back', page.id);
  host.control('task', 'forward', page.id);
  host.control('task', 'reload', page.id);
  expect(pages.goBack).toHaveBeenCalledOnce();
  expect(pages.goForward).not.toHaveBeenCalled();
  expect(pages.reload).toHaveBeenCalledOnce();
  const other = host.open('task', '127.0.0.1:5190', page.id);
  expect(other.id).not.toBe(page.id);
  expect(pages.destroy).toHaveBeenCalledOnce();
  expect(children.size).toBe(0);
  expect(() => host.open('task', open.url, page.id)).toThrow(/changed/);
  host.control('task', 'resume', page.id);
  expect(tabs()).toEqual([other]);
  expect(pages.run).not.toHaveBeenCalled();
  host.dispose();
});

it('requires the person to grant control over a manually opened page and blocks conflicting navigation', async () => {
  const { host, tabs, poll, answer } = fixture();
  const { id } = host.open('task', open.url);
  host.place('task', 'turn', bounds, id);
  await poll(ask('first', { action: 'snapshot' }));
  await poll(ask('again'));
  expect(pages.run).not.toHaveBeenCalled();
  expect(answer).toHaveBeenCalledWith('first', expect.stringContaining('person has control'));
  expect(tabs()[0].mode).toBe('manual');
  host.control('task', 'resume', id);
  await poll(ask('read', { action: 'snapshot' }));
  expect(answer).toHaveBeenCalledWith('read', 'Snapshot');
  expect(() => host.open('task', open.url, id)).toThrow(/Take over/);
  expect(() => host.control('task', 'reload', id)).toThrow(/Take over/);
  host.control('task', 'takeOver', id);
  host.open('task', origin + '/manual', id);
  expect(tabs()[0].mode).toBe('manual');
  expect(pages.run).toHaveBeenCalledOnce();
  host.dispose();
});

it('reports bounded document titles and ignores synthesized titles and updates from a replaced tab', () => {
  const { host, children, tabs } = fixture(false);
  const { id } = host.open('task', open.url);
  host.place('task', null, bounds, id);
  const { webContents } = [...children][0] as { webContents: EventEmitter };
  webContents.emit('page-title-updated', {}, '  ' + 'x'.repeat(500), true);
  expect(tabs()[0].title).toBe('x'.repeat(160));
  webContents.emit('page-title-updated', {}, open.url, false);
  expect(tabs()[0].title).toBeUndefined();
  host.open('task', 'localhost:5191', id);
  webContents.emit('page-title-updated', {}, 'Previous page', true);
  expect(tabs()[0].title).toBeUndefined();
  host.dispose();
});

it('revokes a slow click immediately on takeover and cannot replay it on resume', async () => {
  const { host, poll, allow, answer, tabs } = fixture();
  await poll(ask('first'));
  await allow();
  const slow = Promise.withResolvers<string>();
  pages.run.mockReturnValueOnce(slow.promise);
  const action = ask('action', click);
  await poll(action);
  const active = pages.run.mock.calls[1][1];
  expect(active()).toBe(true);
  host.control('task', 'takeOver', 'first');
  expect(active()).toBe(false);
  expect(tabs()[0].mode).toBe('manual');
  expect(pages.invalidate).toHaveBeenCalledOnce();
  await poll(action, ask('next', click));
  expect(answer).toHaveBeenCalledWith('next', expect.stringContaining('person has control'));
  host.control('task', 'resume', 'first');
  expect(active()).toBe(false);
  slow.resolve('Late result');
  await poll(action);
  expect(pages.run).toHaveBeenCalledTimes(2);
  expect(answer.mock.calls.filter(([id]) => id === 'action')).toEqual([['action', expect.stringContaining('person has control')]]);
  await poll(ask('look', { action: 'snapshot' }));
  expect(answer).toHaveBeenCalledWith('look', 'Snapshot');
  host.releaseWindow();
  expect(tabs()).toEqual([]);
});

it('withdraws cancelled and expired prompts and stops a turn without discarding the other task', async () => {
  const { host, poll, allow, tabs, children } = fixture();
  await poll(ask('abandoned'));
  await poll();
  expect(tabs()).toEqual([]);
  await poll(ask('expired'));
  await vi.advanceTimersByTimeAsync(20_001);
  expect(tabs()).toEqual([]);
  await poll(ask('first'), ask('second', open, 'other', 'other-turn'));
  await allow();
  host.pause('other-turn');
  expect(tabs()).toMatchObject([{ taskId: 'task', mode: 'agent' }]);
  host.place('task', null, bounds, 'first');
  expect(tabs()[0].mode).toBe('manual');
  host.control('task', 'resume', 'first');
  host.place('task', 'next-turn', bounds, 'first');
  expect(tabs()[0].mode).toBe('agent');
  host.place('task', null, null, 'first');
  expect(children.size).toBe(0);
  expect(tabs()[0].mode).toBe('manual');
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(tabs()).toEqual([]);
  expect(pages.destroy).toHaveBeenCalledOnce();
});
