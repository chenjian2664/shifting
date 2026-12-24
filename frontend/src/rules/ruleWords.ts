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
import { CircleDot, Eye, GitBranch, GitCompareArrows, GitMerge, ListTodo, MessageSquareReply, RefreshCw, ShieldCheck, Wrench, type LucideIcon } from 'lucide-react';
import type { AgentRuleAction, AgentRuleDto, AgentRuleRunDto } from '../types';

type Job = {
  icon: LucideIcon;
  /** What it does once it is on, in a sentence or two. */
  does: string;
};
/** A job Shifting can take over, and so asks about. */
type Offer = Job & {
  /** Shifting's own rule asks this; a rule the user wrote is asked about by its name, since its scope can be narrower than these words. */
  question: string;
  /** What the user did by hand each time, where `last` says how often. */
  did: (last: string) => string;
  now: string;
  /** What a yes changes. */
  then: string;
  /** What is so after a yes. */
  yes: string;
};

const OFFERS: Record<Exclude<AgentRuleAction, 'REBASE' | 'BACKPORT'>, Offer> = {
  ANSWER: { icon: MessageSquareReply, does: 'An agent makes the changes and writes the replies. You send them with one click.',
    question: 'Prepare answers to your reviewers from now on?', did: last => `You answered the ${last} yourself`,
    now: 'You make each change and write each reply.', then: 'An agent makes the changes and writes the replies. You send them with one click.',
    yes: 'From now on an agent prepares answers to your reviewers' },
  FIX: { icon: Wrench, does: 'An agent makes the fix in the pull request’s task, which asks before it pushes.',
    question: 'Fix failing checks and conflicts for you from now on?', did: last => `You fixed the ${last} yourself`,
    now: 'You start each fix yourself.', then: 'An agent makes the fix in the pull request’s task, which asks before it pushes.',
    yes: 'From now on an agent fixes failing checks and conflicts for you' },
  RERUN: { icon: RefreshCw, does: 'It reads the log first. One rerun for each push.',
    question: 'Rerun checks that failed by chance from now on?', did: last => `You reran the ${last} yourself`,
    now: 'You start every rerun.', then: 'It reads the log first and reruns each push once. A failure your change caused still comes to you.',
    yes: 'From now on Shifting reruns checks that failed by chance' },
  MERGE: { icon: GitMerge, does: 'It merges yours once they are approved and checks pass.',
    question: 'Merge your approved pull requests for you from now on?', did: last => `You merged the ${last} yourself`,
    now: 'You merge each one yourself.', then: 'It merges yours once they are approved and checks pass. A merge can’t be undone.',
    yes: 'From now on Shifting merges yours once they are approved and checks pass' },
  REVIEW: { icon: Eye, does: 'An agent reads the change before you do. Its comments stay drafts.',
    question: 'Prepare your reviews from now on?', did: last => `You reviewed the ${last} yourself`,
    now: 'You open each request and start reading.', then: 'An agent reads the change first. What it finds waits for you as drafts that only you see.',
    yes: 'From now on an agent prepares your reviews' },
  CHECK: { icon: ListTodo, does: 'It returns finished work to its task, twice at most.',
    question: 'Send back work that breaks your rules from now on?', did: last => `You sent the ${last} back yourself`,
    now: 'You ask for every change yourself.', then: 'It checks finished work against your pull request rules and returns what breaks one, twice at most.',
    yes: 'From now on Shifting sends back work that breaks your rules' },
  TASK: { icon: CircleDot, does: 'An agent makes a first version on your Mac.',
    question: 'Start on issues assigned to you from now on?', did: last => `You started the ${last} yourself`,
    now: 'You start every task.', then: 'An agent makes a first version on your Mac. Nothing is pushed.',
    yes: 'From now on an agent starts on issues assigned to you' },
  ALLOW: { icon: ShieldCheck, does: 'It allows the matching requests without asking you.',
    question: 'Allow these requests for you from now on?', did: last => `You allowed the ${last} yourself`,
    now: 'You answer every request.', then: 'It allows the requests that match the rule, without asking you.',
    yes: 'From now on Shifting allows the requests that match the rule' },
};
/** What a rule does, by its job; Shifting only counts the last two so far. */
const JOBS: Record<AgentRuleAction, Job> = { ...OFFERS, REBASE: { icon: GitCompareArrows, does: 'Rebases the branch.' }, BACKPORT: { icon: GitBranch, does: 'Prepares the backport.' } };

export const ruleJob = ({ rule }: Pick<AgentRuleDto, 'rule'>): Job => JOBS[rule.action];
export const jobDoes = (action: AgentRuleAction): string => JOBS[action].does;

/** What the user did when a rule's event happened: its job by hand, or something with the work the rule prepared. */
export function runAnswer({ verdict, suggestion }: AgentRuleRunDto): string {
  switch (verdict) {
    case 'AGREED': return suggestion ? 'You used it' : 'You did it';
    case 'EDITED': return 'You changed it first';
    case 'DISAGREED': return suggestion ? 'You didn’t use it' : 'You didn’t, in time';
    case 'PENDING': return suggestion ? 'Waiting for you' : 'Not decided yet';
  }
}

/** A question about a rule in words: what Shifting asks, how it goes now and after a yes, and what it asks on. */
export type RuleWords = { question: string; now: string; then: string; did: string; yes: string };

/** The words of a question asked on `times` cases; null for a job Shifting cannot take over. */
export function ruleWords({ builtIn, rule: { name, action } }: AgentRuleDto, times: number): RuleWords | null {
  const offer = (OFFERS as Partial<Record<AgentRuleAction, Offer>>)[action];
  if (offer === undefined) return null;
  return { now: offer.now, then: offer.then, did: offer.did(`last ${times}`), ...builtIn ? { question: offer.question, yes: offer.yes }
    : { question: `Do “${name}” for you from now on?`, yes: `From now on Shifting does “${name}” for you` } };
}

/**
 * Whether the user looks at what a rule they wrote may do before it is turned on: one that acts by itself does so by its header alone, and
 * conditions in its notes hold nothing back.
 */
export const lookFirst = ({ builtIn, rule }: AgentRuleDto): boolean =>
  !builtIn && (['MERGE', 'ALLOW', 'FIX', 'CHECK', 'RERUN'].includes(rule.action) || rule.action === 'REVIEW' && rule.event === 'PULL_REQUEST_UPDATED');
