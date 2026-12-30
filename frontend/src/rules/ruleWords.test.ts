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
import { parseAgentRuleAsk } from '../agents/contracts';
import type { AgentRuleDto, AgentRuleRunDto, AgentRuleStep } from '../types';
import { BUILT_IN, foundIn, ruleNotice, ruleOf } from './fixtures/builtInRules';
import { lookFirst, ruleJob, ruleWords, runAnswer, sendsItself, stoppedWords } from './ruleWords';

const own = (event: Parameters<typeof ruleOf>[1], action: Parameters<typeof ruleOf>[2]) => ({ ...BUILT_IN.review, builtIn: false, rule: ruleOf('Mine', event, action, 'REVIEWED') });
const asked = (rule: AgentRuleDto, times: number, step?: AgentRuleStep) => {
  const { ruleAsk } = ruleNotice(rule, times, undefined, step);
  if (ruleAsk == null) throw new Error('The notice asks about a rule');
  return ruleWords(ruleAsk);
};

describe('What Shifting says about a rule', () => {
  it('asks about each of its own rules in that rule’s words, and about the user’s by its name', () => {
    for (const rule of Object.values(BUILT_IN)) expect(asked(rule, 5)?.question).toMatch(/ from now on\?$/);
    expect(asked(BUILT_IN.fix, 5)).toMatchObject({ question: 'Fix failing checks and conflicts for you from now on?', did: 'You fixed the last 5 yourself' });
    expect(asked(own('REVIEW_REQUESTED', 'REVIEW'), 10)).toMatchObject({ question: 'Do “Mine” for you from now on?', did: 'You reviewed the last 10 yourself',
      yes: 'From now on Shifting does “Mine” for you' });
    expect(asked(own('PULL_REQUEST_BEHIND', 'REBASE'), 5)).toBeNull();
  });

  it('asks about a place it found in what the user does', () => {
    expect(asked(foundIn(BUILT_IN.review, 'harbor/mirror'), 10)).toMatchObject({ question: 'Prepare your reviews in harbor/mirror from now on?', did: 'You reviewed the last 10 there yourself',
      yes: 'From now on an agent prepares your reviews in harbor/mirror' });
    expect(asked(foundIn(BUILT_IN.merge, 'harbor/mirror'), 5)?.yes).toBe('From now on Shifting merges yours in harbor/mirror once they are approved and checks pass');
    expect(asked(foundIn(BUILT_IN.review, 'harbor/mirror', { name: 'Prepare reviews from riley', authors: ['riley'] }), 10)).toMatchObject({
      question: 'Prepare reviews from riley in harbor/mirror from now on?', did: 'You reviewed the last 10 of these yourself', yes: 'From now on Shifting does “Prepare reviews from riley” in harbor/mirror' });
  });

  it('names both the reviewer and repository before allowing future review fixes', () => {
    const rule = foundIn(BUILT_IN.answer, 'harbor/mirror', { name: 'Approve Auto-Review fix for @riley',
      event: 'REVIEW_FIX_REQUESTED', action: 'ALLOW', agreement: 'ALLOWED', authors: ['riley'] });
    const ask = parseAgentRuleAsk(ruleNotice(rule, 5).ruleAsk);
    expect(ruleWords(ask)).toMatchObject({ question: 'Let Auto-Review fix handle @riley’s comments in harbor/mirror from now on?',
      did: 'You approved the last 5 requests', change: { then: 'Auto-Review fix can push fixes and reply to @riley’s comments in harbor/mirror without asking first.' } });
    expect(lookFirst(rule)).toBe(false);
    for (const fields of [{ authors: [] }, { repositories: ['harbor/mirror', 'acme/warehouse'] }, { action: 'ANSWER' as const }]) {
      const broader = { ...rule, rule: { ...rule.rule, ...fields } };
      expect(() => parseAgentRuleAsk(ruleNotice(broader, 5).ruleAsk)).toThrow(/scope/);
    }
  });

  it('asks to push the fixes too, wherever the rule is from, and then says that it pushes them', () => {
    for (const rule of [BUILT_IN.fix, own('CHORE_WAITING', 'FIX')]) {
      expect(asked({ ...rule, mode: 'SUGGEST' }, 10, 'PUSH')).toMatchObject({ question: 'Push these fixes without asking from now on?', did: 'You pushed its last 10 as they were' });
      expect([ruleJob({ ...rule, mode: 'SUGGEST' }).does, ruleJob({ ...rule, mode: 'AUTO' }).does])
        .toEqual(['An agent makes the fix on your Mac. You push it with one click.', 'An agent makes the fix on your Mac, tests it and pushes it.']);
    }
    expect(asked(foundIn(BUILT_IN.fix, 'harbor/mirror'), 10, 'PUSH')).toMatchObject({ question: 'Push these fixes in harbor/mirror without asking from now on?',
      yes: 'From now on Shifting pushes these fixes in harbor/mirror without asking' });
  });

  it('asks to send answers that leave nothing to read, and says what still waits for the user', () => {
    expect(asked({ ...BUILT_IN.answer, mode: 'SUGGEST' }, 5, 'PUSH')).toMatchObject({ question: 'Send answers that only say “done” without asking from now on?',
      did: 'You sent its last 5 answers as they were', yes: 'From now on Shifting sends these answers without asking', no: 'Nothing changed. You still send each answer yourself' });
    expect(ruleJob({ ...BUILT_IN.answer, mode: 'AUTO' }).does).toBe('An agent makes the changes, tests them, pushes them and replies “done”. A reply that says more waits for you.');
    // A merge acts by itself and sends nothing it prepared.
    expect([BUILT_IN.answer, BUILT_IN.fix, BUILT_IN.merge].map(rule => sendsItself({ ...rule, mode: 'AUTO' })?.brief)).toEqual(['Sends what only says “done”', 'Pushes the fixes', undefined]);
    expect(sendsItself({ ...BUILT_IN.answer, mode: 'SUGGEST' })).toBeUndefined();
    expect(asked(BUILT_IN.merge, 5, 'PUSH')).toBeNull();
  });

  it('asks whether one goes on that stopped, by what the user did not use, and says so where the rules are listed', () => {
    const on = (rule: AgentRuleDto): AgentRuleDto => ({ ...rule, mode: 'SUGGEST' });
    expect(asked(on(BUILT_IN.fix), 2, 'KEEP')).toMatchObject({ question: 'You didn’t push its last 2 fixes. Keep making them?', did: 'It stopped for now',
      yes: '“Fix failing checks and conflicts” goes on', answers: { keep: 'Keep making them', stop: 'No, I’ll fix them' } });
    expect(asked(on(BUILT_IN.fix), 2, 'KEEP')?.change).toBeUndefined();
    expect([BUILT_IN.answer, BUILT_IN.review, BUILT_IN.issues, own('CHORE_WAITING', 'FIX')].map(rule => asked(on(rule), 2, 'KEEP')?.question)).toEqual([
      'You didn’t send its last 2 answers. Keep preparing them?', 'You didn’t use its last 2 reviews. Keep preparing them?', 'You didn’t use its last 2 tasks. Keep starting them?',
      'You didn’t push its last 2 fixes. Keep making them?']);
    expect(asked(foundIn(BUILT_IN.fix, 'harbor/mirror'), 2, 'KEEP')?.yes).toBe('“Fix failing checks and conflicts in harbor/mirror” goes on');
    expect(stoppedWords(BUILT_IN.answer)).toEqual({ says: 'It stopped. You didn’t send its last answers.', keep: 'Keep preparing them' });
    // Those that act by themselves leave nothing to use or not.
    expect([BUILT_IN.merge, BUILT_IN.rerun, BUILT_IN.check].map(rule => asked(rule, 2, 'KEEP'))).toEqual([null, null, null]);
  });

  it('has the user look first at a rule of their own that acts by itself, never at one of Shifting’s', () => {
    expect(Object.values(BUILT_IN).some(lookFirst)).toBe(false);
    expect(lookFirst(foundIn(BUILT_IN.merge, 'harbor/mirror'))).toBe(false);
    expect(lookFirst(own('PULL_REQUEST_READY', 'MERGE'))).toBe(true);
    // A review that follows every push starts by itself, one of a request waits for the user.
    expect(lookFirst(own('PULL_REQUEST_UPDATED', 'REVIEW'))).toBe(true);
    expect(lookFirst(own('REVIEW_REQUESTED', 'REVIEW'))).toBe(false);
    expect(lookFirst(own('CHORE_WAITING', 'FIX'))).toBe(false);
  });

  it('tells doing a job by hand from using what a rule prepared', () => {
    const run: AgentRuleRunDto = { subject: 'owner/repo#1', title: 'Change 1', occurredAt: '2026-12-01T09:00:00Z', verdict: 'AGREED', suggestion: false, authorization: null, outcome: null, skipped: null };
    expect([runAnswer(run), runAnswer({ ...run, suggestion: true })]).toEqual(['You did it', 'You used it']);
  });
});
