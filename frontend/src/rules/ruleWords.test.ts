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
import type { AgentRuleRunDto } from '../types';
import { BUILT_IN, foundIn, ruleOf } from './fixtures/builtInRules';
import { lookFirst, ruleWords, runAnswer } from './ruleWords';

const own = (event: Parameters<typeof ruleOf>[1], action: Parameters<typeof ruleOf>[2]) => ({ ...BUILT_IN.review, builtIn: false, rule: ruleOf('Mine', event, action, 'REVIEWED') });

describe('What Shifting says about a rule', () => {
  it('asks about each of its own rules in that rule’s words, and about the user’s by its name', () => {
    for (const rule of Object.values(BUILT_IN)) expect(ruleWords(rule, 5)?.question).toMatch(/ from now on\?$/);
    expect(ruleWords(BUILT_IN.fix, 5)).toMatchObject({ question: 'Fix failing checks and conflicts for you from now on?', did: 'You fixed the last 5 yourself' });
    expect(ruleWords(own('REVIEW_REQUESTED', 'REVIEW'), 10)).toMatchObject({ question: 'Do “Mine” for you from now on?', did: 'You reviewed the last 10 yourself',
      yes: 'From now on Shifting does “Mine” for you' });
    expect(ruleWords(own('PULL_REQUEST_BEHIND', 'REBASE'), 5)).toBeNull();
  });

  it('asks about a place it found in what the user does', () => {
    expect(ruleWords(foundIn(BUILT_IN.review, 'harbor/mirror'), 10)).toMatchObject({ question: 'Prepare your reviews in harbor/mirror from now on?', did: 'You reviewed the last 10 there yourself',
      yes: 'From now on an agent prepares your reviews in harbor/mirror' });
    expect(ruleWords(foundIn(BUILT_IN.merge, 'harbor/mirror'), 5)?.yes).toBe('From now on Shifting merges yours in harbor/mirror once they are approved and checks pass');
    expect(ruleWords(foundIn(BUILT_IN.review, 'harbor/mirror', { name: 'Prepare reviews from riley', authors: ['riley'] }), 10)).toMatchObject({
      question: 'Prepare reviews from riley in harbor/mirror from now on?', did: 'You reviewed the last 10 of these yourself', yes: 'From now on Shifting does “Prepare reviews from riley” in harbor/mirror' });
  });

  it('has the user look first at a rule of their own that acts by itself, never at one of Shifting’s', () => {
    expect(Object.values(BUILT_IN).some(lookFirst)).toBe(false);
    expect(lookFirst(foundIn(BUILT_IN.merge, 'harbor/mirror'))).toBe(false);
    expect(lookFirst(own('PULL_REQUEST_READY', 'MERGE'))).toBe(true);
    // A review that follows every push starts by itself, one of a request waits for the user.
    expect(lookFirst(own('PULL_REQUEST_UPDATED', 'REVIEW'))).toBe(true);
    expect(lookFirst(own('REVIEW_REQUESTED', 'REVIEW'))).toBe(false);
  });

  it('tells doing a job by hand from using what a rule prepared', () => {
    const run: AgentRuleRunDto = { subject: 'owner/repo#1', title: 'Change 1', occurredAt: '2026-12-01T09:00:00Z', verdict: 'AGREED', suggestion: false, authorization: null, outcome: null, skipped: null };
    expect([runAnswer(run), runAnswer({ ...run, suggestion: true })]).toEqual(['You did it', 'You used it']);
  });
});
