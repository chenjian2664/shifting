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
import { expect, it, vi } from 'vitest';

// A host with no desktop runs these in plain Node: nothing they load may need Electron.
vi.mock('electron', () => {
  throw new Error('Electron was loaded');
});

it('loads the backend client and the companion host without Electron', async () => {
  await expect(import('../backendJson')).resolves.toHaveProperty('backendJson');
  await expect(import('./CompanionHost')).resolves.toHaveProperty('CompanionHost');
  await expect(import('../backendSession')).resolves.toHaveProperty('sessionToken');
  // The desktop's own backend launcher does need it, which shows the check works.
  await expect(import('../backendProcess')).rejects.toThrow();
});

it('sends a plain Node host session only to the port its launcher selected', async () => {
  const { backendJson } = await import('../backendJson');
  const { portUrl, sessionToken, setBackendUrl } = await import('../backendSession');
  const origin = portUrl('18976');
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);
  try {
    setBackendUrl(origin);
    await expect(backendJson(`${origin}/agent/companion`)).resolves.toEqual({ ok: true });
    const init = fetch.mock.calls[0][1];
    expect(new Headers(init.headers).get('X-Shifting-Session')).toBe(sessionToken());
    expect(init.redirect).toBe('error');
    await expect(backendJson(portUrl('9527'))).rejects.toThrow('Invalid backend address');
    setBackendUrl(null);
    await expect(backendJson(origin)).rejects.toThrow('Invalid backend address');
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    setBackendUrl(null);
    vi.unstubAllGlobals();
  }
});
