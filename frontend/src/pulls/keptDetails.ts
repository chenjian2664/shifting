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
import type { Bridge, PullRequestDetailDto } from '../types';
import { withMerge } from './merges';

/** How many pull requests stay in memory once they are left, so going back to one shows it at once. */
const KEPT = 5;
/** `edits` counts the changes made here. */
type Kept = { detail: PullRequestDetailDto; edits: number };
/** Every page of a pull request reads and changes it here, so one that was covered or left for a while comes back with what the others know. */
const memory = new WeakMap<Bridge, Map<string, Kept>>();
const writable = new Map<string, boolean>();

/** Keeps a value as the newest of the last few, and lets the oldest go. */
export function keepLast<T>(kept: Map<string, T>, key: string, value: T, few = KEPT): void {
  kept.delete(key);
  kept.set(key, value);
  const [oldest] = kept.keys();
  if (kept.size > few) kept.delete(oldest);
}

export function keptDetail(key: string): Kept | null {
  const kept = memory.get(globalThis.window?.bridge)?.get(key) ?? null;
  // Another page, or another account's way to it, may have merged it.
  if (kept !== null) kept.detail = withMerge(kept.detail);
  return kept;
}

export function keepDetail(key: string, detail: PullRequestDetailDto, edited = false): void {
  const kept = memory.get(window.bridge) ?? new Map<string, Kept>();
  memory.set(window.bridge, kept);
  keepLast(kept, key, { detail, edits: (kept.get(key)?.edits ?? 0) + Number(edited) });
  writable.set(detail.repo.toLowerCase(), detail.viewerCanWrite);
}

/** Whether the viewer may change what is in a repository, as its last pull request said, for the buttons of one that is not read yet. */
export const likelyWritable = (repo: string): boolean => writable.get(repo.toLowerCase()) ?? true;
