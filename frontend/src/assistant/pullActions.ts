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
import { Stopped } from '../home/hold';
import { routedPullRequestBridge } from '../pulls/PullRequestWorkspace';
import { mergeAction, mergeReady } from '../pulls/MergeBox';
import { sendMerge } from '../pulls/merges';
import type { PullRequestRoute } from '../types';

/** What a pull request's card in the Assistant panel can do; each is the user's own click, never the assistant's. */
export type PullAction = 'approve' | 'merge' | 'comment' | 'close';

/**
 * Approves as the review sheet does: through the review draft, so a reply lost on the way cannot approve twice, and bound to the head
 * commit the card showed. Resolves false, sending nothing, when the draft holds text or comments: those go out from the review itself.
 */
export async function approvePull(repo: string, number: number, head: string | null, workspaceId?: string): Promise<boolean> {
  const bridge = routedPullRequestBridge(window.bridge, workspaceId);
  const draft = await bridge.getReviewDraft(repo, number);
  if (draft.reviewPublication !== null) throw new Error('A review you sent has no answer yet. Open the pull request to settle it first.');
  if (draft.body.trim() !== '' || draft.items.length > 0) return false;
  if (!head) throw new Error('Refresh the pull request before approving it.');
  const saved = await bridge.saveReviewDraft(repo, number, draft.version, draft.body, 'APPROVE');
  await bridge.submitReviewDraft(repo, number, saved.version, saved.body.trim(), 'APPROVE', head);
  // The stored detail picks up the new review, as the sheet reads it after submitting.
  await bridge.fetchPullRequestDetailByRef(repo, number).then(() => {}, () => {});
  return true;
}

/**
 * Uses the merge sheet's guard after reading the provider again, bound to the head commit the card showed.
 * Queue branches schedule GitHub's merge when ready. Resolves with what came of it: merged, or only asked for.
 */
export async function mergePull(repo: string, number: number, head: string | null, route?: PullRequestRoute): Promise<string> {
  const bridge = route === undefined ? window.bridge : routedPullRequestBridge(window.bridge, route);
  const stored = await bridge.findStoredPullRequest(repo, number);
  if (stored === null) throw new Stopped('Shifting no longer holds this pull request.');
  await bridge.refreshPullRequestDetailByRef(repo, number);
  const detail = await bridge.fetchPullRequestDetailByRef(repo, number);
  // The click waited, and its own page or someone else can have done it meanwhile.
  const stands = mergeAction(detail, null)?.kind;
  if (stands === 'merged') return 'Merged';
  if (!head || detail.headSha !== head) throw new Stopped('New commits arrived after this card was drawn. Open the pull request to check them.');
  if (stands === 'queued' || stands === 'auto') return 'Merge requested';
  const mergeQueue = detail.baseRef ? (await bridge.fetchMergeMode(repo, detail.baseRef)).mergeQueue : null;
  if (!detail.viewerCanWrite) throw new Stopped(`You can't merge into ${repo}; ask a maintainer to merge it.`);
  if (!mergeReady(detail, mergeQueue)) throw new Stopped('Not ready to merge. Open the pull request to see why.');
  const { merged } = await sendMerge(stored, () => bridge.mergePr(stored.id, repo, number, mergeQueue ? 'when-ready' : 'default', head));
  // The stored timeline then holds the queue entry, so Decide's card for it leaves instead of asking to merge again. A refresh failure
  // must not turn an accepted merge into a retryable write.
  await bridge.refreshPullRequestDetailByRef(repo, number).catch(() => {});
  return merged ? 'Merged' : 'Merge requested';
}

/** Closes as the pull request page's Close pull request does. */
export async function closePull(repo: string, number: number, workspaceId?: string): Promise<void> {
  const bridge = workspaceId === undefined ? window.bridge : routedPullRequestBridge(window.bridge, workspaceId);
  await bridge.closePr(repo, number);
}
