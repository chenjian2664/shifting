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
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { pr } from '../fixtures/pullRequest';
import { draftStorage, ReviewDraftStorage } from '../ReviewDrafts';
import { useCodeComments, type CodeCommentsOptions, type CommentContext } from './useCodeComments';

const options: CodeCommentsOptions = { repo: 'owner/repo', number: 7, canReview: true, viewer: null, pending: [], onPendingChange: () => {}, onDetailChange: () => {},
  threads: { activities: [], pr: pr({ repo: 'owner/repo', number: 7 }), unavailable: false, onRefresh: async () => {}, onDetailUpdate: () => {} },
  localReview: { threads: [], onReply: async () => {}, onResolve: async () => {}, onRetry: async () => {} } };
const context: CommentContext = { path: 'src/One.ts', text: 'one\ntwo\nthree', prPatch: null, draft: false, uncommitted: false, sourceHead: 'head', observedHead: 'head', askBlocked: null };

function Card({ of }: { of: string }) {
  return <>{useCodeComments(options, context).renderCard?.(of)}</>;
}

it('draws the box for its own card alone, not for a comment that is no longer on its way', () => {
  const drafts = draftStorage();
  drafts.write('codeComment:path', 'src/One.ts');
  drafts.write('codeComment:range', { selection: { side: 'RIGHT', start: 2, end: 2 }, anchor: null });
  const drawn = (of: string) => renderToStaticMarkup(<ReviewDraftStorage value={drafts}><Card of={of} /></ReviewDraftStorage>);

  expect(drawn('composer:2-2')).toContain('Add a comment on line R2');
  expect(drawn('sent:1')).toBe('');
  expect(drawn('thread:50')).toBe('');
});
