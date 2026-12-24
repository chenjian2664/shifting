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
import { describe, expect, it, vi } from 'vitest';
import { reviewDraftFixture } from './agent-review/fixtures/review';
import type { ReviewDraftDto } from './agent-review/contracts';
import { prDetail } from './fixtures/pullRequest';
import { postLineComment } from './postLineComment';

let keys = 0;
const comment = { path: 'src/One.ts', side: 'RIGHT' as const, line: 3, startLine: null, startSide: null, commitId: 'head', body: 'Why three?' };
type Item = ReviewDraftDto['items'][number];

/** A host that did not answer the first time; what the review knows of the comment since is `state`, and after a check `checked`. */
async function unanswered({ checked, canRestore = false, body = comment.body, remoteCommentId = 77 }: { checked: 'UNCERTAIN' | 'PUBLISHED'; canRestore?: boolean; body?: string; remoteCommentId?: number | null }) {
  const key = `key-${++keys}`;
  const draft = (state: 'UNCERTAIN' | 'PUBLISHED') => reviewDraftFixture({ repo: 'owner/repo', number: 7, version: 4, items: [{ ...comment, body, id: key, source: 'MANUAL', findingId: null, findingRevision: null, included: true,
    published: state === 'PUBLISHED', publication: { state, remoteReviewId: null, remoteCommentId: state === 'PUBLISHED' ? remoteCommentId : null, url: null, at: '2026-10-01T00:00:00Z' } } as Item] });
  const detail = prDetail({}), again = prDetail({ title: 'Read again' }), edited = prDetail({ title: 'Edited' });
  const bridge = {
    postPrReviewComment: vi.fn().mockRejectedValueOnce(new Error('GitHub did not answer in time.')).mockResolvedValue(detail),
    getReviewDraft: vi.fn(async () => draft('UNCERTAIN')),
    checkReviewDraftDelivery: vi.fn(async () => ({ draft: draft(checked), canRestore })),
    confirmReviewDraftCommentNotPosted: vi.fn(async () => draft('UNCERTAIN')),
    refreshAllPullRequestDetailByRef: vi.fn(async () => again),
    editPrComment: vi.fn(async () => edited),
  };
  const post = (words = comment) => postLineComment(bridge, ['workspace-1'], 'owner/repo', 7, words, key);
  await expect(post()).rejects.toThrow('GitHub did not answer in time.');
  expect(bridge.getReviewDraft).not.toHaveBeenCalled();
  return { bridge, post, key, detail, again, edited };
}

describe('postLineComment', () => {
  it('does not send again what the host turns out to have', async () => {
    const { bridge, post, again } = await unanswered({ checked: 'PUBLISHED' });

    expect(await post()).toBe(again);
    expect(bridge.checkReviewDraftDelivery).toHaveBeenCalledWith('owner/repo', 7, 4, expect.any(String), false, undefined, 'workspace-1');
    expect(bridge.postPrReviewComment).toHaveBeenCalledTimes(1);
  });

  it('changes the comment that arrived when its writer has other words by now', async () => {
    const { bridge, post, edited } = await unanswered({ checked: 'PUBLISHED' });

    expect(await post({ ...comment, body: 'Why not four?' })).toBe(edited);
    expect(bridge.editPrComment).toHaveBeenCalledWith('owner/repo', 7, 'review_comment', 77, 'Why not four?', 'workspace-1');
    expect(bridge.postPrReviewComment).toHaveBeenCalledTimes(1);
  });

  it('sends again, under the same key, what surely did not arrive', async () => {
    const { bridge, post, key, detail } = await unanswered({ checked: 'UNCERTAIN', canRestore: true });

    expect(await post()).toBe(detail);
    expect(bridge.confirmReviewDraftCommentNotPosted).toHaveBeenCalledWith('owner/repo', 7, 4, key, 'workspace-1');
    expect(bridge.postPrReviewComment.mock.calls.map(call => call[3])).toEqual([key, key]);
  });

  it('leaves it to the review to refuse when nobody can tell', async () => {
    const { bridge, post } = await unanswered({ checked: 'UNCERTAIN' });
    bridge.postPrReviewComment.mockReset().mockRejectedValue(new Error('This comment may have been posted.'));

    await expect(post()).rejects.toThrow('This comment may have been posted.');
    expect(bridge.confirmReviewDraftCommentNotPosted).not.toHaveBeenCalled();
  });
});
