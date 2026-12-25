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
import { afterEach, expect, it, vi } from 'vitest';
import { Stopped } from '../home/hold';
import { pr, prDetail, timelineActivity } from '../pulls/fixtures/pullRequest';
import type { PullRequestDetailDto } from '../types';
import { mergePull } from './pullActions';

afterEach(() => { vi.unstubAllGlobals(); });

/** Merges #42 as its card showed it, while GitHub says `now` of it: what came of it, and how often GitHub was asked to. */
async function merge(now: Partial<PullRequestDetailDto>): Promise<[string | Stopped, number]> {
  const mergePr = vi.fn(async () => ({ merged: true }));
  vi.stubGlobal('window', { bridge: { findStoredPullRequest: async () => pr({ number: 42 }), refreshPullRequestDetailByRef: async () => {}, fetchMergeMode: async () => ({ mergeQueue: false }), mergePr,
    fetchPullRequestDetailByRef: async () => prDetail({ number: 42, state: 'open', headSha: 'shown', viewerCanWrite: true, mergeableState: 'clean', ...now }) } });
  const did = await mergePull('owner/repo', 42, 'shown').catch((cause: Error) => cause);
  return [did instanceof Error && !(did instanceof Stopped) ? `failed: ${did.message}` : did, mergePr.mock.calls.length];
}

it('merges the commit its card showed, and has nothing left to do where that happened while the click waited', async () => {
  expect(await merge({})).toEqual(['Merged', 1]);
  expect(await merge({ state: 'merged', headSha: 'newer' })).toEqual(['Merged', 0]);
  expect(await merge({ recentActivity: [timelineActivity({ eventType: 'added_to_merge_queue' })] })).toEqual(['Merge requested', 0]);
});

it('stops itself where asking once more would be refused the same way', async () => {
  expect(await merge({ headSha: 'newer' })).toEqual([new Stopped('New commits arrived after this card was drawn. Open the pull request to check them.'), 0]);
  expect(await merge({ viewerCanWrite: false })).toEqual([new Stopped('You can\'t merge into owner/repo; ask a maintainer to merge it.'), 0]);
  expect(await merge({ draft: true })).toEqual([new Stopped('Not ready to merge. Open the pull request to see why.'), 0]);
});
