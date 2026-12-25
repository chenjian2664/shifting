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
import { beforeEach, expect, it, vi } from 'vitest';
import type { MergeResultDto } from '../types';
import { sendMerge, withMerge } from './merges';

const answer = (merged: boolean): MergeResultDto => ({ merged, sha: null, queued: !merged, autoMergeEnabled: false, localQueued: false, message: '' });
const open = (id: number, number: number) => ({ id, number, state: 'open', updatedAt: '2026-12-01T00:00:00Z' });

beforeEach(() => { vi.stubGlobal('window', { bridge: {} }); });

it('says of the pull request that merged that it did, and of no other that has its row’s id by now', async () => {
  await sendMerge(open(1, 7), async () => answer(true));
  expect(withMerge(open(1, 7)).state).toBe('merged');
  // Its repository is no longer watched, and the first row of the next one takes the id that is free again.
  expect(withMerge(open(1, 41)).state).toBe('open');
});
