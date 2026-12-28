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
import { useState } from 'react';
import { clock, exactTime } from '@shifting/ui/displayText';
import { factTime, type InstructionFact } from '../agents/instruction';
import type { AgentRuleVerdict, RuleSourceDto } from '../types';
import { RULE_EVENTS, runAnswer } from './ruleWords';

/** What came of work that the rule may also send, once that is known. */
const SENT: Record<AgentRuleVerdict, string | null> = { AGREED: 'It was sent', EDITED: 'It was sent after you changed it', DISAGREED: 'You didn’t send it', PENDING: null };

/** Where a message by a rule comes from: what the rule saw and when, what it asked for, and what came of it. */
export function ruleFacts({ event, run }: RuleSourceDto, sentAt: string): InstructionFact[] {
  // The agent holds what it makes for these until the user, or the rule, sends it.
  const held = event === 'REVIEWER_COMMENTED' || event === 'CHORE_WAITING', alone = run.authorization !== null;
  const at = new Date(sentAt).toDateString() === new Date(run.occurredAt).toDateString() ? factTime(clock(sentAt)) : factTime(exactTime(sentAt));
  const result = run.skipped !== null ? `${run.skipped}.${held ? ' Nothing was sent.' : ''}` : alone ? SENT[run.verdict] : runAnswer(run);
  return [
    ['Started by', `${RULE_EVENTS[event]} · ${factTime(exactTime(run.occurredAt))}`],
    held ? ['Asked to', `Make the change, and ${alone ? 'send it where nothing is left for you to read' : 'hold it until you send it'} · ${at}`] : ['Sent', at],
    ...result === null ? [] : [['Result', result] as InstructionFact],
  ];
}

/** The rule behind a turn's message, and a way to read it again: what came of its work is often known only long after the turn was read. */
export function useRuleSource(turnId: string | undefined, saved: RuleSourceDto | null | undefined): [RuleSourceDto | null, () => void] {
  const [fresh, setFresh] = useState<RuleSourceDto | null>(null);
  const refresh = () => {
    if (turnId !== undefined) void window.bridge.getAgentTurn(turnId).then(turn => setFresh(turn.rule ?? null)).catch(() => {});
  };
  return [saved == null ? null : fresh ?? saved, refresh];
}
