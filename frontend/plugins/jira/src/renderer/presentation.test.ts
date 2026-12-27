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
import { jiraCommentThreads, jiraMentionMatches, jiraMentionQuery, jiraMentions, jiraPriorityLevel, jiraWorkflowGroup } from './presentation';
import { jiraIssue } from './fixtures/jira';
import type { JiraComment } from '../contracts';

describe('Jira tickets as they show', () => {
  it('keeps actual workflow statuses while grouping review only for display', () => {
    const issue = { ...jiraIssue, status: { id: 'custom', name: 'Awaiting review', category: 'indeterminate' } };
    expect(jiraWorkflowGroup(issue)).toBe('In review');
    expect(issue.status.name).toBe('Awaiting review');
    expect(jiraWorkflowGroup({ ...issue, status: { ...issue.status, name: 'Quality gate' } })).toBe('In progress');
    expect(jiraWorkflowGroup({ ...issue, status: { ...issue.status, category: 'unrecognized', name: 'Custom status' } })).toBe('Custom status');
  });
});

describe('Jira priorities', () => {
  it('ranks P-numbers and Jira defaults, never a tenant-specific name', () => {
    expect(['P1', 'Highest', 'p2', 'High', 'P3', 'Medium', 'P4', 'Low', 'P5', 'Lowest', 'Expedite', 'P10']
      .map(jiraPriorityLevel)).toEqual(['urgent', 'urgent', 'high', 'high', 'medium', 'medium', 'low', 'low', 'lowest', 'lowest', 'neutral', 'neutral']);
  });
});

describe('Jira comment threads', () => {
  it('shows the newest thread first with replies in order under their root', () => {
    const comment = (id: string, parentId: string | null = null): JiraComment => ({ id, parentId, author: { accountId: 'a', displayName: 'A', avatarUrl: null }, body: id, created: '', updated: '', mine: false, editableText: null });
    const ids = jiraCommentThreads([comment('root'), comment('other'), comment('reply', 'root'), comment('reply-to-reply', 'reply'), comment('orphan', 'missing')])
      .map(thread => [thread.comment.id, ...thread.replies.map(reply => reply.id)]);
    expect(ids).toEqual([['orphan'], ['other'], ['root', 'reply', 'reply-to-reply']]);
  });
});

describe('comment mentions', () => {
  const person = (accountId: string, displayName: string) => ({ accountId, displayName, avatarUrl: null });
  const people = [person('ann', 'Ann Lee'), person('sam', 'Sam Annan'), person('bo', 'Bo Chen')];

  it('reads the query after an @ that starts a word, spaces included', () => {
    expect(jiraMentionQuery('thanks @an', 10)).toEqual({ start: 7, query: 'an' });
    expect(jiraMentionQuery('@Ann L', 6)).toEqual({ start: 0, query: 'Ann L' });
    expect(jiraMentionQuery('mail me@example', 15)).toBeNull();
  });

  it('matches a name or any word of it by prefix', () => {
    expect(jiraMentionMatches(people, 'an').map(value => value.accountId)).toEqual(['ann', 'sam']);
    expect(jiraMentionMatches(people, 'ann l').map(value => value.accountId)).toEqual(['ann']);
    expect(jiraMentionMatches(people, 'chen').map(value => value.accountId)).toEqual(['bo']);
    expect(jiraMentionMatches(people, 'nan')).toEqual([]);
  });

  it('links only names in the text that one person holds', () => {
    expect(jiraMentions('@Ann Lee and @Bo Chen, not Sam', [...people, person('other-bo', 'Bo Chen')])).toEqual({ '@Ann Lee': 'ann' });
  });
});
