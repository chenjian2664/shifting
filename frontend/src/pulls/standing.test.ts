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
import { describe, expect, it } from 'vitest';
import type { PullRequestDto } from '../types';
import { pr } from './fixtures/pullRequest';
import { standing } from './standing';

const ready: Partial<PullRequestDto> = { reviewDecision: 'APPROVED', mergeable: true, mergeableState: 'clean', ciStatus: 'PASSING' };
const says = (changes: Partial<PullRequestDto>) => standing(pr({ ciStatus: 'PASSING', mergeable: true, mergeableState: 'blocked', reviewDecision: null, ...changes }))?.text ?? null;

describe('where a pull request stands', () => {
  it('says what stops it, the first of what the author has to deal with', () => {
    expect(says({ reviewDecision: 'CHANGES_REQUESTED', ciStatus: 'FAILING', mergeableState: 'dirty' })).toBe('Changes requested');
    expect(says({ ciStatus: 'FAILING', mergeableState: 'dirty' })).toBe('Checks failing');
    expect(says({ mergeableState: 'dirty' })).toBe('Merge conflicts');
    expect(says({ mergeable: false, mergeableState: null })).toBe('Merge conflicts');
    // A draft can be stuck too.
    expect(says({ draft: true, ciStatus: 'FAILING' })).toBe('Checks failing');
  });

  it('is ready only when it was approved and nothing is left to wait for', () => {
    expect(says(ready)).toBe('Ready to merge');
    expect(says({ ...ready, ciStatus: null })).toBe('Ready to merge');
    for (const waits of [{ ciStatus: 'PENDING' }, { mergeableState: 'blocked' }, { mergeable: null }, { draft: true }] as const) expect(says({ ...ready, ...waits })).toBe('Approved');
  });

  it('says nothing while all is as usual, or once it is over', () => {
    expect(says({})).toBeNull();
    expect(says({ ciStatus: 'PENDING' })).toBeNull();
    for (const state of ['merged', 'closed', 'MERGED']) expect(says({ ...ready, state, ciStatus: 'FAILING' })).toBeNull();
  });
});
