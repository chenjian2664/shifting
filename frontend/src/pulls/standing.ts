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
import type { PullRequestDto } from '../types';

/** What stands out about an open pull request, in My work's words. */
export type Standing = { text: 'Changes requested' | 'Checks failing' | 'Merge conflicts' | 'Ready to merge' | 'Approved'; tone: 'red' | 'green' };

/** Approved, and nothing is left that keeps it from merging. */
export function readyToMerge(pr: PullRequestDto): boolean {
  return !pr.draft && pr.reviewDecision === 'APPROVED' && pr.mergeable === true && pr.mergeableState === 'clean' && pr.ciStatus !== 'FAILING' && pr.ciStatus !== 'PENDING';
}

/** The one thing about it that is not as usual: what stops it, else that it was approved; null while there is nothing to say. */
export function standing(pr: PullRequestDto): Standing | null {
  const state = pr.state?.toLowerCase();
  if (state === 'merged' || state === 'closed') return null;
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return { text: 'Changes requested', tone: 'red' };
  if (pr.ciStatus === 'FAILING') return { text: 'Checks failing', tone: 'red' };
  if (pr.mergeableState === 'dirty' || pr.mergeable === false) return { text: 'Merge conflicts', tone: 'red' };
  if (readyToMerge(pr)) return { text: 'Ready to merge', tone: 'green' };
  return pr.reviewDecision === 'APPROVED' ? { text: 'Approved', tone: 'green' } : null;
}
