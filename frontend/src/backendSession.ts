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
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

/**
 * Shared secret for the backend's agent, CI Autofix, and cherry-pick endpoints.
 * dev.sh exports it before starting both processes; a packaged app is the only
 * launcher of its own backend, so it mints one per launch, and hands it to a
 * window it opens onto a Cloud host on that window's input. Main-process only —
 * the renderer never receives it, which is what keeps a page in the embedded
 * GitHub view from reaching those endpoints. Needs nothing from Electron, so
 * the backend's clients load without it.
 */
const token = (process.env.SHIFTING_SESSION_FROM_INPUT === '1' ? readFileSync(0, 'utf8').trim() : process.env.SHIFTING_DESKTOP_SESSION_TOKEN)
  || randomBytes(32).toString('hex');
// Login shells, tools and other children of main must not inherit the launcher's session.
delete process.env.SHIFTING_SESSION_FROM_INPUT;
delete process.env.SHIFTING_DESKTOP_SESSION_TOKEN;

/** Value for the backend's `X-Shifting-Session` header. */
export function sessionToken(): string {
  return token;
}

// Both launchers bind the session to their current backend. No address is trusted while the desktop sidecar is stopped.
export let backendUrl: string | null = null;

export function setBackendUrl(url: string | null): void {
  backendUrl = url;
}

export function portUrl(value: string): string {
  const port = Number(value);
  if (!/^\d{1,5}$/.test(value) || port < 1 || port > 65535) {
    throw new Error(`Invalid Shifting backend port: ${value}`);
  }
  return `http://127.0.0.1:${port}`;
}
