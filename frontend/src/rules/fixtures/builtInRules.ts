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
import type { AppNotice } from '../../notices/contracts';
import type { AgentRuleAction, AgentRuleAgreement, AgentRuleDefinitionDto, AgentRuleDto, AgentRuleEvent, AgentRuleStep } from '../../types';

/** What a rule's text says, where nothing but its job matters. */
export const ruleOf = (name: string, event: AgentRuleEvent, action: AgentRuleAction, agreement: AgentRuleAgreement, fields: Partial<AgentRuleDefinitionDto> = {}): AgentRuleDefinitionDto => ({
  name, event, repositories: [], paths: [], labels: [], authors: [], hosts: [], operations: [], ownedLines: false, action, agreement, withinDays: 3, body: 'Do it well.', ...fields,
});

/** A rule Shifting ships as the backend lists it: it only watches, and nothing was counted yet. */
const shipped = (id: string, rule: AgentRuleDefinitionDto): AgentRuleDto => ({
  id, version: 1, text: `---\nname: ${rule.name}\n---\n${rule.body}`, mode: 'OBSERVE', removed: false, saidNo: false, recordSince: '2026-11-03T08:00:00Z', since: '2026-11-03T08:00:00Z', rule,
  builtIn: true, starter: ['ANSWER', 'FIX', 'RERUN'].includes(rule.action), found: false, able: true, stopped: false, inRow: 0, needed: rule.action === 'REVIEW' ? 10 : 5, lately: 0,
});

/** The rules Shifting ships, by their job. */
export const BUILT_IN = {
  answer: shipped('builtin-answer-reviewers', ruleOf('Answer your reviewers', 'REVIEWER_COMMENTED', 'ANSWER', 'SENT_ANSWERS')),
  fix: shipped('builtin-hand-off-chores', ruleOf('Fix failing checks and conflicts', 'CHORE_WAITING', 'FIX', 'UPDATED_BRANCH')),
  rerun: shipped('builtin-rerun-checks', ruleOf('Rerun checks that failed by chance', 'CHECKS_FAILED', 'RERUN', 'RERAN_CHECKS')),
  merge: shipped('builtin-merge-when-ready', ruleOf('Merge approved pull requests', 'PULL_REQUEST_READY', 'MERGE', 'MERGED')),
  review: shipped('builtin-prepare-reviews', ruleOf('Prepare reviews', 'REVIEW_REQUESTED', 'REVIEW', 'REVIEWED')),
  check: shipped('builtin-check-tasks', ruleOf('Send back work that breaks your rules', 'TASK_READY', 'CHECK', 'ASKED_FOR_CHANGES')),
  issues: shipped('builtin-assigned-issues', ruleOf('Start on issues assigned to you', 'ISSUE_ASSIGNED', 'TASK', 'STARTED_TASK', { withinDays: 7 })),
};

/** One of them kept to a repository, as Shifting finds it, or to less of it when `fields` says whose, which label or which folder. */
export const foundIn = (rule: AgentRuleDto, repository: string, fields: Partial<AgentRuleDefinitionDto> = {}): AgentRuleDto => ({ ...rule, id: `found-${rule.rule.action}-${repository}`,
  builtIn: false, starter: false, found: true, rule: { ...rule.rule, repositories: [repository], ...fields } });

const aboutRules = (about: string, title: string, message: string): AppNotice => ({ delivery: 'PASSIVE', deliveryReason: 'You can answer this at any time.', report: null,
  id: `rule:${about}:1793001600000`, kind: 'QUESTION', taskId: `rule:${about}`, workspaceId: 'rules', turnId: null, reviewId: null, title, pullRequest: null, pullRequestTitle: null, changes: null,
  message, repository: 'Rules', laneId: 'rules', occurredAt: '2026-11-04T09:00:00Z' });

/** The one card that offers several rules to start with. */
export const startNotice = (starters: AgentRuleDto[] = [BUILT_IN.answer, BUILT_IN.fix]): AppNotice => ({
  ...aboutRules('start', 'What Shifting can do for you', `${starters.map(({ rule }) => rule.name).join(', ')}. Do this for you from now on?`), starters });

const ASKS: Record<AgentRuleStep, (times: number) => string> = {
  TURN_ON: times => times === 0 ? 'Do this for you from now on?' : `You did this yourself ${times} times in a row. Do it for you from now on?`,
  PUSH: times => `You pushed its last ${times} fixes as they were. Push them without asking from now on?`,
  KEEP: times => `You did not use the last ${times} things it prepared, so it stopped. Go on with it?`,
};

/** What Shifting asks once the user did a rule's job by hand, pushed its fixes as they were, or did not use what it prepared, `times` in a row, the newest of them on `newest`, on Nov 4. */
export const ruleNotice = (rule: AgentRuleDto, times: number, newest = { subject: 'acme/warehouse#4530', title: `Change ${times}` }, step: AgentRuleStep = 'TURN_ON'): AppNotice => ({
  ...aboutRules(rule.id, rule.found ? `${rule.rule.name} in ${rule.rule.repositories[0]}` : rule.rule.name, ASKS[step](times)),
  ruleAsk: { rule: { ...rule, ...step === 'KEEP' ? { stopped: true } : { inRow: times } }, step, cases: Array.from({ length: times }, (_, at) => ({ ...at === 0 ? newest : { subject: `acme/warehouse#${4530 - at}`, title: `Change ${times - at}` },
    occurredAt: new Date(Date.parse('2026-11-04T09:00:00Z') - at * 3_600_000).toISOString(), verdict: step === 'KEEP' ? 'DISAGREED' : 'AGREED', suggestion: step !== 'TURN_ON', authorization: null, outcome: null, skipped: null })) } });
