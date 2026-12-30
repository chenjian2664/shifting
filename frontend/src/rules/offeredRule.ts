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
import type { AgentRuleDefinitionDto } from '../types';
import { jobDoes, RULE_EVENTS, ruleJob } from './ruleWords';

const oneOf = (parts: string[]): string => parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}`;
const inside = (words: string): string => words.charAt(0).toLowerCase() + words.slice(1);

/** A checked rule in one sentence: when it acts, where, and what it does. Null for one that says more than that, whose file is shown then. */
export function ruleSays(rule: AgentRuleDefinitionDto): string | null {
  const { event, action, repositories, paths, labels, authors, hosts, operations, ownedLines, withinDays } = rule;
  // Twin of RuleText's days where a file names none.
  if (hosts.length > 0 || operations.length > 0 || ownedLines || withinDays !== (action === 'BACKPORT' ? 7 : 3)) return null;
  if (event === 'REVIEW_FIX_REQUESTED') return ruleJob({ rule, mode: 'OBSERVE' }).does;
  const where = [
    repositories.length > 0 ? ` in ${oneOf(repositories)}` : '',
    labels.length > 0 ? `, labeled ${oneOf(labels)}` : '',
    authors.length > 0 ? `, by ${oneOf(authors)}` : '',
    paths.length > 0 ? ` and it touches ${oneOf(paths.map(path => path.replace(/\/\*\*$/, '')))}` : '',
  ].join('');
  return `When ${inside(RULE_EVENTS[event])}${where}: ${inside(jobDoes(action))}`;
}

/** A rule's file in two: its header with the dashes around it, and under it what the rule's agent is told. */
export function ruleParts(text: string): { header: string; told: string } {
  const header = /^\s*---[ \t]*\n[^]*?\n[ \t]*---[ \t]*(?:\n|$)/.exec(text)?.[0] ?? '';
  return { header, told: text.slice(header.length) };
}
