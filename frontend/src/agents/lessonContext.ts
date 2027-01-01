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
import { approvalQuestions } from './model';
import { splitPages, type PageBlock } from './pageBlocks';
import type { TranscriptTurn } from './transcript';
import type { TaskWorkItem } from './WorkItemPrompt';

/** Keep pasted text and links, without telling Learn to read files in a separate task's checkout. */
export function lessonPages(pages: PageBlock[]): string {
  return pages.map(page => page.kind === 'pull' || 'text' in page ? page.source : page.url).filter(Boolean).join('\n\n');
}

/** The same assignment is visible while composing the first message and once a task is running. */
type Ticket = { title: string; body: string } & ({ number: number } | { key: string });

export function lessonSource(ticket: Ticket | null | undefined, item: TaskWorkItem | null): string {
  if (ticket) return `${'key' in ticket ? ticket.key : '#' + ticket.number} ${ticket.title}\n${ticket.body}`;
  return item ? `${item.work.title}\n${item.work.acceptanceCriteria}` : '';
}

/** Recent visible exchanges help resolve “teach me how that works”. Exclude tool output and private reasoning. */
export function lessonContext(turns: readonly TranscriptTurn[]): string {
  return turns.slice(-3).reverse().map(turn => {
    const decisions = turn.blocks.flatMap(block => block.kind === 'approval' && block.outcome === null
      ? approvalQuestions(block).map(asked => [asked.question, ...asked.options.map(option => option.label)].join('\n')) : []);
    const question = turn.users.at(-1)?.text;
    const comment = turn.blocks.findLast(block => block.kind === 'text' && block.role === 'commentary');
    const answer = turn.answer?.text ?? (comment?.kind === 'text' ? comment.text : '');
    return [...decisions, question && `User: ${splitPages(question).words.slice(0, 600)}`, answer && `Agent: ${answer.slice(0, 1400)}`].filter(Boolean).join('\n');
  }).filter(Boolean).join('\n\n');
}
