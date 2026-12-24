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
import type { Bridge, InlineReviewCommentDto, PullRequestDetailDto, PullRequestRoute } from '../types';

/** Comments whose sending failed, by their key. GitHub may have some of them all the same. */
const unconfirmed = new Set<string>();

type LineCommentBridge = Pick<Bridge, 'postPrReviewComment' | 'getReviewDraft' | 'checkReviewDraftDelivery' | 'confirmReviewDraftCommentNotPosted'
  | 'refreshAllPullRequestDetailByRef' | 'editPrComment'>;

/**
 * Publishes a comment on lines at once. One that may have arrived the last time is looked for first. When the host surely does not have it, the
 * saved review lets it go out again; as long as nobody can tell, the review refuses that.
 */
export async function postLineComment(bridge: LineCommentBridge, route: [PullRequestRoute?], repo: string, number: number, comment: InlineReviewCommentDto, key: string): Promise<PullRequestDetailDto> {
  try {
    const detail = unconfirmed.has(key) && await arrived(bridge, route, repo, number, comment, key).catch(() => null) || await bridge.postPrReviewComment(repo, number, comment, key, ...route);
    unconfirmed.delete(key);
    return detail;
  }
  catch (failure) {
    unconfirmed.add(key);
    throw failure;
  }
}

/** The pull request with the comment on it, or null when it did not arrive or nobody can tell. */
async function arrived(bridge: LineCommentBridge, route: [PullRequestRoute?], repo: string, number: number, comment: InlineReviewCommentDto, key: string): Promise<PullRequestDetailDto | null> {
  const saved = await bridge.getReviewDraft(repo, number, ...route);
  if (saved.items.find(item => item.id === key)?.publication?.state !== 'UNCERTAIN') return null;
  const { draft, canRestore } = await bridge.checkReviewDraftDelivery(repo, number, saved.version, saved.id, false, undefined, ...route);
  const sent = draft.items.find(item => item.id === key);
  if (sent?.publication?.state === 'PUBLISHED') {
    // It arrived in the words it had then, and its writer may have changed them since.
    return sent.body.trim() === comment.body.trim() || sent.publication.remoteCommentId === null ? bridge.refreshAllPullRequestDetailByRef(repo, number, ...route)
      : bridge.editPrComment(repo, number, 'review_comment', sent.publication.remoteCommentId, comment.body, ...route);
  }
  if (canRestore) await bridge.confirmReviewDraftCommentNotPosted(repo, number, draft.version, key, ...route);
  return null;
}
