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
import type { RemoteServerStatus } from '@shifting/remote/contracts';
import { hostWindow, type RemoteHostWindow } from '@shifting/remote/main';

/** How often a Mac says its status again when nothing changed, since a task host keeps it in memory for a quarter of an hour. */
export const AGAIN_MS = 5 * 60_000;

/** What the sender uses: this Mac's own backend, its account's task host on the server if there is one, and that host's backend. */
export type HostStatusPorts = {
  backend: (path: string) => Promise<unknown>;
  serverStatus: () => Promise<RemoteServerStatus | null>;
  call: (host: RemoteHostWindow) => Promise<{ url: string; token: string }>;
  now?: () => number;
  send?: typeof fetch;
};

/**
 * While the account's phones use its Cloud host, this Mac tells the host which of its tasks opened which pull request, so the host
 * answers a pull request's page with its task. It says so when that changes, and every few minutes besides.
 */
export class HostStatus {
  private sent: { profile: string; status: string } | null = null;
  private sentAt = 0;

  constructor(private readonly ports: HostStatusPorts) {}

  async tick(): Promise<void> {
    const state = await this.ports.backend('/agent/companion/state') as { enabled?: unknown; flow?: { server?: unknown } | null };
    const server = state.enabled === true && state.flow?.server === true ? await this.ports.serverStatus() : null;
    const host = hostWindow(server);
    if (!host?.online) {
      this.sent = null;
      return;
    }
    const status = JSON.stringify(await this.ports.backend('/agent/companion/computer-status'));
    const now = (this.ports.now ?? Date.now)();
    if (host.profile === this.sent?.profile && status === this.sent.status && now - this.sentAt < AGAIN_MS) return;
    // Reading the Mac's tasks may have taken long enough to switch accounts.
    if (hostWindow(await this.ports.serverStatus())?.profile !== host.profile) return;
    const { url, token } = await this.ports.call(host);
    const response = await (this.ports.send ?? fetch)(`${url}/agent/companion/computers`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shifting-Session': token }, body: status, redirect: 'error',
    });
    if (!response.ok) return;
    this.sent = { profile: host.profile, status };
    this.sentAt = now;
  }
}
