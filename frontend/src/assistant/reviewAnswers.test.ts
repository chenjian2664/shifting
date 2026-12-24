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
import type { ReviewAnswerDto, ReviewAnswersDto } from '../types';
import { answersAsk, sentText } from './ReviewAnswers';

const answer = (author: string, fields: Partial<ReviewAnswerDto> = {}): ReviewAnswerDto => ({ commentId: 1, threadId: 1, author, comment: 'Why?', at: null, url: null, path: null, line: null, code: null,
  ready: true, reply: 'done', changed: false, test: null, change: null, decision: null, ...fields });
const ask = (fields: Partial<ReviewAnswersDto> = {}) => answersAsk({ taskId: 'task-1', workspaceId: 'ws1', repo: 'owner/repo', number: 9, url: 'https://github.com/owner/repo/pull/9', state: 'READY',
  since: '2026-12-24T08:00:00Z', head: 'abc1234', commits: 1, additions: 1, deletions: 0, tests: null, problem: null, moved: null, answers: [answer('riley')], otherFiles: [], ...fields }).text;

describe('The question on the card of answers to reviewers', () => {
  it('names what a click sends and to whom, only of the answers that are ready', () => {
    expect(ask()).toBe('Push 1 commit and reply to riley?');
    expect(ask({ commits: 2, answers: [answer('riley'), answer('riley'), answer('sam')] })).toBe('Push 2 commits and reply to riley and sam?');
    expect(ask({ commits: 0, answers: [answer('riley'), answer('sam'), answer('alex')] })).toBe('Reply to riley and 2 others?');
    expect(ask({ answers: [answer('riley'), answer('sam', { ready: false })] })).toBe('Push 1 commit and reply to riley?');
  });

  it('asks what only the user can answer first', () => {
    const choice = { label: 'No', reason: 'It is gone.', reply: 'no', change: false };
    expect(ask({ answers: [answer('riley'), answer('sam', { decision: { question: 'should we retry a 404 too?', choices: [choice, choice] } })] })).toBe('sam asks: should we retry a 404 too?');
  });

  it('offers another try, never a push, once a test fails, the agent ends without answers, or the branch moves', () => {
    expect(ask({ state: 'FAILED', tests: { result: 'FAILED', failing: 'TestBackoff.stops' } })).toBe('A test fails after the change. Try again?');
    expect(ask({ state: 'FAILED', problem: 'The agent exited' })).toBe('The agent did not finish the answers. Try again?');
    expect(ask({ state: 'MOVED', moved: { by: 'sam', commits: 2 } })).toBe('sam pushed to this branch. Prepare the answers again?');
    expect(ask({ state: 'MOVED', moved: { by: null, commits: 2 } })).toBe('This branch has new commits. Prepare the answers again?');
    expect(ask({ state: 'MOVED', moved: { by: null, commits: 0 } })).toBe('The commits of the task changed. Prepare the answers again?');
  });
});

it('says what a click really sent, and which replies may be missing', () => {
  expect(sentText({ commits: 1, replies: 3, failed: 0, changing: false })).toBe('1 commit pushed and 3 replies posted');
  expect(sentText({ commits: 0, replies: 1, failed: 0, changing: false })).toBe('1 reply posted');
  expect(sentText({ commits: 2, replies: 1, failed: 2, changing: false })).toBe('2 commits pushed and 1 reply posted. 2 replies may be missing, so look at the pull request');
  expect(sentText({ commits: 0, replies: 0, failed: 1, changing: false })).toBe('1 reply may be missing, so look at the pull request');
});
