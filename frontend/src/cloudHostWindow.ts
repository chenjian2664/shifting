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
import { app } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import { Forwarder, hostWindow, type ForwarderHelper, type RemoteHostWindow } from '@shifting/remote/main';
import type { RemoteServerStatus } from '@shifting/remote/contracts';

type Open = { child: ChildProcess; env: Record<string, string>; token: string };
type Calling = { forwarder: Forwarder; url: Promise<string> };

/**
 * A task host's own window on this Mac: this app again, in a process of its own with no backend, whose backend calls go to the
 * host through this Mac's helper and its Remote server. One window per host. Opening it again starts the app once more, which
 * hands over to the running window and brings it forward. Quitting the Mac app closes it, since its calls go through here.
 */
export class CloudHostWindows {
  private readonly open = new Map<string, Open>();
  /** One forwarder per host, which its window and this Mac's status share: the helper hands each answer to one of them only. */
  private readonly calling = new Map<string, Calling>();

  constructor(private readonly helper: ForwarderHelper, private readonly launch: typeof spawn = spawn) {}

  async show(host: RemoteHostWindow): Promise<void> {
    const id = host.profile;
    const running = this.open.get(id);
    if (running !== undefined) {
      this.start(running.env, running.token);
      return;
    }
    const { url, token } = await this.backend(host);
    // A second click can have waited on the same listener before either child was started.
    if (this.open.has(id)) return;
    const env = { SHIFTING_CLIENT_BACKEND: url, SHIFTING_CLIENT_NAME: host.name, SHIFTING_CLIENT_SERVER: host.server, SHIFTING_CLIENT_PROFILE: host.profile };
    const child = this.start(env, token);
    this.open.set(id, { child, env, token });
    child.once('exit', () => {
      if (this.open.get(id)?.child === child) this.open.delete(id);
    });
  }

  /** The host's backend as this Mac reaches it, an address on 127.0.0.1 with its session, kept while the app runs. */
  async backend(host: RemoteHostWindow): Promise<{ url: string; token: string }> {
    const id = host.profile;
    let calling = this.calling.get(id);
    if (calling === undefined) {
      const forwarder = new Forwarder(this.helper, host.deviceID);
      calling = { forwarder, url: forwarder.listen() };
      this.calling.set(id, calling);
      calling.url.catch(() => { if (this.calling.get(id) === calling) this.calling.delete(id); });
    }
    const url = await calling.url;
    if (this.calling.get(id) !== calling) {
      calling.forwarder.close();
      throw new Error('Your server changed.');
    }
    return { url, token: calling.forwarder.token };
  }

  /** Leaving the account or removing either device retires the session. A temporary reconnect keeps the window. */
  update(status: RemoteServerStatus | null): void {
    if (status?.state === 'connecting' && status.joining === null || status?.state === 'connected' && !status.account) return;
    for (const [id, { forwarder }] of this.calling) {
      if (hostWindow(status, forwarder.host)?.profile === id) continue;
      this.open.get(id)?.child.kill();
      this.open.delete(id);
      forwarder.close();
      this.calling.delete(id);
    }
  }

  /** Answers wait in this Mac's helper: each host's forwarder takes its own. */
  hint(): void {
    for (const { forwarder } of this.calling.values()) forwarder.hint();
  }

  close(): void {
    this.update(null);
  }

  /** The session goes to the window's input: every program that runs as the same person can read what a process was started with. */
  private start(env: Record<string, string>, token: string): ChildProcess {
    // The installed app starts itself; a development build starts Electron on this app's folder.
    const args = app.isPackaged ? [] : [app.getAppPath()];
    const child = this.launch(process.execPath, args, { env: { ...process.env, ...env, SHIFTING_SESSION_FROM_INPUT: '1' }, stdio: ['pipe', 'ignore', 'ignore'] });
    // One that ends at once takes nothing.
    child.stdin?.on('error', () => {});
    child.stdin?.end(`${token}\n`);
    return child;
  }
}
