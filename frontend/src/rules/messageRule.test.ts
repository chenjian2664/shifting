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
import { clock, exactTime } from '@shifting/ui/displayText';
import { describe, expect, it } from 'vitest';
import type { AgentRuleRunDto, RuleSourceDto } from '../types';
import { factTime } from '../agents/instruction';
import { ruleFacts } from './messageRule';

const AT = '2026-12-28T08:45:20Z', SENT = '2026-12-28T08:50:35Z';
const RUN: AgentRuleRunDto = { subject: 'owner/repo#34', title: 'Change 34', occurredAt: AT, verdict: 'PENDING', suggestion: true, skipped: null, authorization: null, outcome: null, because: '7 comments by riley' };
const facts = (run: Partial<AgentRuleRunDto>, event: RuleSourceDto['event'] = 'REVIEWER_COMMENTED', sent = SENT) => ruleFacts({ id: 'rule-1', name: 'Answer your reviewers', event, run: { ...RUN, ...run } }, sent);
const result = (run: Partial<AgentRuleRunDto>, event?: RuleSourceDto['event']) => facts(run, event).find(([label]) => label === 'Result')?.[1];

describe('where a message by a rule comes from', () => {
  it('says what started the rule, what it asked for and when', () => {
    expect(facts({})).toEqual([
      ['Started by', `A reviewer comments on your pull request · ${factTime(exactTime(AT))}`],
      ['Asked to', `Make the change, and hold it until you send it · ${factTime(clock(SENT))}`],
      ['Result', 'Waiting for you'],
    ]);
    // Asked on another day, it says which.
    expect(facts({}, 'TASK_READY', '2026-12-30T08:50:35Z')[1]).toEqual(['Sent', factTime(exactTime('2026-12-30T08:50:35Z'))]);
  });

  it('says what came of it, once that is known', () => {
    const authorization = { ruleId: 'rule-1', ruleName: 'Answer your reviewers', ruleVersion: 2 };
    expect(result({ skipped: 'You pushed your own change' })).toBe('You pushed your own change. Nothing was sent.');
    expect(result({ skipped: 'Found nothing' }, 'REVIEW_REQUESTED')).toBe('Found nothing.');
    expect(result({ verdict: 'AGREED' })).toBe('You used it');
    expect(result({ authorization, outcome: 'STARTED' })).toBeUndefined();
    expect(result({ authorization, outcome: 'STARTED', verdict: 'AGREED' })).toBe('It was sent');
    expect(facts({ authorization })[1][1]).toBe(`Make the change, and send it where nothing is left for you to read · ${factTime(clock(SENT))}`);
  });
});
