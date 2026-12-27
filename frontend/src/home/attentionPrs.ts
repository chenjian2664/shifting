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
import { sameJson } from '../dataCache';
import type { PullRequestDto } from '../types';

/** The attention list this page last read or was sent. Every page shares the one array, so an unchanged list is never sent or compared again. */
let held: { etag: string | null; prs: PullRequestDto[]; order: number } | null = null;
let order = 0;

export function holdAttentionPrs(prs: PullRequestDto[], etag: string | null): void {
  held = { etag, prs, order: ++order };
}

/** The list this page has now, without a read; null before its first one. */
export function heldAttentionPrs(): PullRequestDto[] | null {
  return held?.prs ?? null;
}

/** The list as stored now: the array read before while nothing in it changed. */
export async function readAttentionPrs(): Promise<PullRequestDto[]> {
  const request = ++order;
  const known = held;
  const read = await window.bridge.fetchAttentionPrs(known?.etag ?? null);
  // Main leaves the rows out only when they are the ones `known` holds.
  const prs = read.prs === null || (known !== null && sameJson(known.prs, read.prs)) ? known?.prs ?? [] : read.prs;
  // An older response belongs to its caller, but cannot replace a newer push or completed read.
  if (held === null || request > held.order) held = { etag: read.etag, prs, order: request };
  return prs;
}

/** Both Homes reread after a sync or monitor change. Only global Home can display pushed rows directly. */
export function watchAttentionPrs(reload: () => void, updated: (event: Event) => void): () => void {
  const stopSync = window.bridge.onPullRequestsSynced(reload);
  window.addEventListener('shifting:pr-attention-updated', updated);
  window.addEventListener('shifting:pr-monitor-changed', reload);
  reload();
  return () => {
    stopSync();
    window.removeEventListener('shifting:pr-attention-updated', updated);
    window.removeEventListener('shifting:pr-monitor-changed', reload);
  };
}
