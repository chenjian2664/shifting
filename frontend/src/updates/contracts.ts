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
export type AppUpdateState = { status: 'idle' } | {
  status: 'available' | 'confirming' | 'downloading' | 'downloaded' | 'restarting' | 'error';
  version: string;
  message?: string;
  /** While downloading: the share received, 0 to 1. At 1, Squirrel is checking the app's signature. */
  progress?: number;
  /** The release's size in bytes and, while downloading, how many have arrived. */
  total?: number;
  received?: number;
  /** No bytes have arrived for a while, though the download is still open. */
  stalled?: boolean;
};

export const RELEASES_URL = 'https://github.com/shifting-labs/shifting/releases';
/** The newest of them, test versions too. */
export const RELEASES_LIST = 'https://api.github.com/repos/shifting-labs/shifting/releases?per_page=20';

/** A version's numbers. A test version such as 0.7.0-rc.4 has a fourth, and its release comes after all of them. */
export function versionNumbers(value: unknown): number[] | null {
  const parts = typeof value === 'string' ? /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-rc\.(0|[1-9]\d*))?$/.exec(value)?.slice(1) : undefined;
  if (!parts?.every(part => part === undefined || Number.isSafeInteger(Number(part)))) return null;
  return parts.map(part => part === undefined ? Infinity : Number(part));
}

export function isLater(version: unknown, than: unknown): boolean {
  const next = versionNumbers(version);
  const current = versionNumbers(than);
  const difference = next?.findIndex((part, index) => part !== current?.[index]) ?? -1;
  return next !== null && current !== null && difference >= 0 && next[difference] > current[difference];
}

export const isTestVersion = (version: string): boolean => version.includes('-');

/** Test versions only for an app that is one; neither old installers nor another architecture can become an update. */
export function newerRelease(value: unknown, current: string, arch: string): string | null {
  if (!value || typeof value !== 'object') throw new Error('Invalid update manifest');
  const entry = value as Record<string, unknown>;
  if (!versionNumbers(entry.version) || !versionNumbers(current) || isTestVersion(entry.version as string) && !isTestVersion(current) || entry.name !== entry.version
    || entry.url !== `${RELEASES_URL}/download/v${entry.version}/Shifting-darwin-${arch}-${entry.version}.zip`
    || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)
    || !Number.isSafeInteger(entry.size) || Number(entry.size) <= 0) throw new Error('Invalid update manifest');
  return isLater(entry.version, current) ? entry.version as string : null;
}
