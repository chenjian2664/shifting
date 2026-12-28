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
import { PassThrough } from 'node:stream';
import type { spawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { hostWindow } from '@shifting/remote/main';
import type { RemoteServerStatus } from '@shifting/remote/contracts';
import { CloudHostWindows } from './cloudHostWindow';

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/Users/me/shifting/frontend' } }));

const connected = { state: 'connected', host: 'shifting.example.com', name: 'Studio Mac', email: 'jane@example.com',
  account: { email: 'jane@example.com', admin: false, waiting: [], devices: [
    { deviceID: 'A3A3A3A3-0000-4000-8000-000000000001', kind: 'host', name: 'Cloud host', joinedAt: 1, thisDevice: false, online: true, counts: true },
    { deviceID: '33333333-3333-4333-8333-333333333333', kind: 'mac', name: 'Studio Mac', joinedAt: 2, thisDevice: true, online: true, counts: true },
  ] } } satisfies RemoteServerStatus;
function trustedHost(status: RemoteServerStatus) {
  const host = hostWindow(status);
  if (!host) throw new Error('Expected a trusted task host');
  return host;
}
const host = trustedHost(connected);

/** Each start of the app, with its own exit and kill, and the session it finds on its input. */
function launcher() {
  const started: Array<{ command: string; args: string[]; env: Record<string, string | undefined>; token: () => string; child: EventEmitter & { kill: ReturnType<typeof vi.fn> } }> = [];
  const launch = vi.fn((command: string, args: readonly string[], options: { env: Record<string, string | undefined> }) => {
    const stdin = new PassThrough();
    const child = Object.assign(new EventEmitter(), { kill: vi.fn(), stdin });
    const read: Buffer[] = [];
    stdin.on('data', (chunk: Buffer) => read.push(chunk));
    started.push({ command, args: [...args], env: options.env, token: () => Buffer.concat(read).toString(), child });
    return child;
  }) as unknown as typeof spawn;
  return { launch, started };
}

describe('a task host’s own window', () => {
  const helper = vi.fn(async () => ({ answers: [], computersOnline: [host.deviceID] }));

  it('starts this app again in client mode, at its own forwarder, and once more only to bring it forward', async () => {
    const { launch, started } = launcher();
    const windows = new CloudHostWindows(helper, launch);
    await Promise.all([windows.show(host), windows.show(host)]);
    expect(started).toHaveLength(1);
    expect(started[0].command).toBe(process.execPath);
    expect(started[0].args).toEqual(['/Users/me/shifting/frontend']);
    const { SHIFTING_CLIENT_BACKEND: backend, SHIFTING_CLIENT_NAME: name, SHIFTING_CLIENT_SERVER: server } = started[0].env;
    expect(backend).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    await vi.waitFor(() => expect(started[0].token()).toMatch(/^[0-9a-f]{64}\n$/));
    // Any program that runs as the same person can read what a process was started with.
    expect(JSON.stringify([started[0].args, started[0].env])).not.toContain(started[0].token().trim());
    expect(started[0].env.SHIFTING_CLIENT_PROFILE).toBe(host.profile);
    expect([name, server]).toEqual(['Cloud host', 'shifting.example.com']);
    // The forwarder answers the window's main side, by the session it was handed.
    expect((await fetch(`${backend}/agent/tasks`)).status).toBe(403);

    await windows.show({ ...host, deviceID: host.deviceID.toLowerCase() });
    expect(started).toHaveLength(2);
    expect(started[1].env.SHIFTING_CLIENT_BACKEND).toBe(backend);
    windows.close();
    expect(started[0].child.kill).toHaveBeenCalledOnce();
    await expect(fetch(`${backend}/hello`)).rejects.toThrow();
  });

  it('keeps one forwarder per host, which this Mac\u2019s status shares, after the window\u2019s process ends', async () => {
    const { launch, started } = launcher();
    const windows = new CloudHostWindows(helper, launch);
    const status = await windows.backend(host);
    await windows.show(host);
    expect(started[0].env.SHIFTING_CLIENT_BACKEND).toBe(status.url);
    await vi.waitFor(() => expect(started[0].token()).toBe(`${status.token}\n`));
    started[0].child.emit('exit', 0);
    expect((await fetch(`${status.url}/agent/tasks`)).status).toBe(403);
    await windows.show(host);
    expect(started).toHaveLength(2);
    expect(started[1].env.SHIFTING_CLIENT_BACKEND).toBe(status.url);
    windows.close();
    await expect(fetch(`${status.url}/hello`)).rejects.toThrow();
  });

  it('keeps the same browser profile while reconnecting and retires the window when membership changes', async () => {
    const { launch, started } = launcher();
    const windows = new CloudHostWindows(helper, launch);
    await windows.show(host);
    windows.update({ ...connected, state: 'connecting', joining: null, account: undefined });
    windows.update(connected);
    expect(started[0].child.kill).not.toHaveBeenCalled();
    const rejoined = structuredClone(connected);
    rejoined.account.devices[1].joinedAt += 1;
    windows.update(rejoined);
    expect(started[0].child.kill).toHaveBeenCalledOnce();
    await windows.show(trustedHost(rejoined));
    expect(started[1].env.SHIFTING_CLIENT_PROFILE).not.toBe(started[0].env.SHIFTING_CLIENT_PROFILE);
    await vi.waitFor(() => expect(started[1].token()).toMatch(/^[0-9a-f]{64}\n$/));
    expect(started[1].token()).not.toBe(started[0].token());
    windows.update(null);
    expect(started[1].child.kill).toHaveBeenCalledOnce();
  });
});
