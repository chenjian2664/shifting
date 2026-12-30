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
import { expect, it } from 'vitest';
import { ruleOf } from './fixtures/builtInRules';
import { ruleParts, ruleSays } from './offeredRule';

it('tells a checked rule in one sentence, with the words the app has for rules', () => {
  expect(ruleSays(ruleOf('Mine', 'REVIEW_REQUESTED', 'REVIEW', 'REVIEWED', { withinDays: 3, repositories: ['acme/warehouse'], paths: ['core/storage/**', 'docs/**'] })))
    .toBe('When a review is requested from you in acme/warehouse and it touches core/storage or docs: an agent reads the change before you do. Its comments stay drafts.');
  expect(ruleSays(ruleOf('Mine', 'ISSUE_ASSIGNED', 'TASK', 'STARTED_TASK', { withinDays: 3, labels: ['bug', 'flaky', 'slow'], authors: ['riley'] })))
    .toBe('When an issue is assigned to you, labeled bug, flaky or slow, by riley: an agent makes a first version on your Mac.');
  expect(ruleSays(ruleOf('Mine', 'REVIEW_FIX_REQUESTED', 'ALLOW', 'ALLOWED', { repositories: ['acme/warehouse'], authors: ['riley'] })))
    .toBe('Auto-Review fix can push fixes and reply to @riley’s comments in acme/warehouse without asking first.');
});

it('leaves a rule that says more than that to its file', () => {
  const more = [{ hosts: ['example.com'] }, { operations: ['network-access'] }, { ownedLines: true }, { withinDays: 14 }];
  for (const part of more) expect(ruleSays(ruleOf('Mine', 'PULL_REQUEST_READY', 'MERGE', 'MERGED', { withinDays: 3, ...part }))).toBeNull();
});

it('changes what an agent is told without touching the header', () => {
  const header = '---\nname: Mine\nwhen: review-requested\n---\n';
  expect(ruleParts(`${header}Look for bugs.\n\n---\nThen tests. `)).toEqual({ header, told: 'Look for bugs.\n\n---\nThen tests. ' });
  expect(ruleParts('no rule')).toEqual({ header: '', told: 'no rule' });
});
