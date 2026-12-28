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

import { BookOpenCheck, Cherry, CircleCheck, FlaskConical, GitCompareArrows } from 'lucide-react';
import type { AgentTurnDto } from '../types';
import { sentence } from '../rules/ruleWords';
import { quotedTitle, type Instruction } from './instruction';

/**
 * The answer the Assistant sent for the user to a question a turn ended with, and why; only a turn saved as the Assistant's own
 * continuation reads as one, so a typed lookalike stays the user's message.
 */
export function assistantAnswer(turn: AgentTurnDto | undefined, prompt: string): Instruction | null {
  if (turn?.workflowRequest !== 'ASSISTANT_CONTINUATION') return null;
  const answer = /^Shifting · Decided for the user: (.+)$/m.exec(prompt)?.[1];
  const because = /^The user handed this decision to Shifting's Assistant, which answered it from the user's own requests in this task: (.+)$/m.exec(prompt)?.[1];
  if (answer === undefined || because === undefined) return null;
  const question = /^Your question: (.+)$/m.exec(prompt)?.[1];
  return { icon: CircleCheck, title: `Chose “${answer}” for you`, from: 'assistant', about: sentence(because).replace(/\.$/, ''), facts: [...question === undefined ? [] : [['Question', question] as [string, string]], ['Why', because]] };
}

/** Prompt text selects a preview only after saved workflow metadata identifies the turn. */
export function workflowRequest(turn: AgentTurnDto | undefined, prompt: string): Instruction | null {
  const field = (name: string) => new RegExp(`^${name}: (.+)$`, 'm').exec(prompt)?.[1];
  const branch = field('Work branch');
  const rebase: Instruction = { icon: GitCompareArrows, title: 'Solve the rebase conflict', from: 'shifting', about: branch, because: 'The rebase stopped at a conflict' };
  switch (turn?.workflowRequest) {
    case 'CHERRY_PICK': {
      if (prompt.startsWith('Build and test this cherry-picked range')) return { icon: FlaskConical, title: 'Build and test the backport', from: 'shifting', about: field('Target branch'), because: 'The backport is on its branch' };
      // The rebase onto a moved target runs on the cherry-pick's own task.
      if (branch !== undefined) return rebase;
      const subject = field('Subject');
      return { icon: Cherry, title: 'Solve the cherry-pick conflict', from: 'shifting', about: subject === undefined ? undefined : quotedTitle(subject), because: 'The cherry-pick stopped at a conflict' };
    }
    case 'REBASE':
      return rebase;
    case 'CONTEXT_BUILD':
      if (prompt.startsWith('Check the code')) return { icon: BookOpenCheck, title: 'Check the code against the specs', from: 'shifting' };
      if (prompt.startsWith('Reproduce one spec check candidate')) return { icon: FlaskConical, title: 'Prove a gap in the specs with a test', from: 'shifting' };
      if (prompt.startsWith('Learn repository memory')) return { icon: BookOpenCheck, title: 'Learn from what maintainers said', from: 'shifting' };
      return null;
    default:
      return null;
  }
}
