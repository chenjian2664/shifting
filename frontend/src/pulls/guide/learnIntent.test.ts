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
import { guideQuery, guideRequest } from './contracts';
import { learnIntent } from './learnIntent';
import { lessonPull } from './lessonPull';

describe('starting a lesson in a conversation', () => {
  it.each([
    'I don’t understand how this works. Teach me everything I need to review this PR.',
    'Before implementing this ticket, help me understand how the scheduler works.',
    'I want to learn this project from scratch so I can contribute.',
    'I want to start learning this module.',
    'Could you help me get up to speed before I make this decision?',
    'I’m new to this project, could you please walk me through this change?',
    'Can you give me a lesson on scheduling?',
    'Guide me through the optimizer.',
    'Explain the syntax step by step.',
    'I’d like to understand how to implement the follow-up.',
    '请教我这个功能是如何实现的', '我想学习这个项目',
  ])('keeps the learner’s full goal for %s', goal => expect(learnIntent(goal)).toBe(goal));

  it.each([
    'What is a collation?', 'Explain this line.', 'Review this PR', 'Write tests for /learn',
    'Do not teach me the basics', 'I learned this already', 'Don’t start a lesson.',
    'What does “teach me” do?', '> teach me this', '/learners', '/learn/foo', '/ask Teach me this',
    'Fix examples.teach me and the other labels.',
    'Create a lessonId', 'Fix the prompt.\n\nTeach me this example.', 'Show this example:\n> Walk me through it.',
  ])('leaves ordinary messages alone for %s', text => expect(learnIntent(text)).toBeNull());

  it('strips only a leading command and leaves a bare command ready to ask for a goal', () => {
    expect(learnIntent('  /learn  ')).toBe('');
    expect(learnIntent('/LEARN\n  why this works\nand when it breaks  ')).toBe('why this works\nand when it breaks');
  });

  it('sends opening context in the body only, without carrying it into later requests', () => {
    const open = { requestId: 'id', version: 0, action: 'open', question: 'A private goal', context: 'A conversation' } as const;
    expect(guideRequest({ ...open, ...{ notes: 'draft' } })).toEqual(open);
    expect(guideRequest({ ...open, action: 'teach', chapter: 'example' })).toEqual({ requestId: 'id', version: 0, action: 'teach', chapter: 'example' });
    expect(guideQuery({ ...open, workspaceId: 'work', topicId: 'topic' }).toString()).toBe('topicId=topic');
  });

  it('distinguishes references to a specific pull request from generic topics or issue numbers', () => {
    expect(lessonPull('Teach me PR #123')).toEqual({ number: 123 });
    expect(lessonPull('Learn about pull request 13')).toEqual({ number: 13 });
    expect(lessonPull('Understand owner/repo#23')).toEqual({ number: 23, repo: 'owner/repo' });
    const url = 'https://example.org/owner/repo/pull/7';
    expect(lessonPull('Teach me ' + url + '/files')).toEqual({ number: 7, url });
    expect(lessonPull('A change for issue #123')).toBeUndefined();
    expect(lessonPull('How do pull requests work?')).toBeUndefined();
  });
});
