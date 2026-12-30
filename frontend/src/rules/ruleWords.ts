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
import type { AppNotice } from '../notices/contracts';
import type { AgentRuleAction, AgentRuleAskDto, AgentRuleDto, AgentRuleEvent, AgentRuleRunDto } from '../types';

/** Each event in the words a rule's row and its check show. */
export const RULE_EVENTS: Record<AgentRuleEvent, string> = {
  REVIEW_REQUESTED: 'A review is requested from you',
  PULL_REQUEST_UPDATED: 'A pull request gets new commits',
  ISSUE_ASSIGNED: 'An issue is assigned to you',
  PULL_REQUEST_BEHIND: 'Your pull request falls behind its base',
  PULL_REQUEST_MERGED: 'Your pull request is merged',
  PERMISSION_REQUESTED: 'A task requests permission',
  PULL_REQUEST_READY: 'Your pull request is approved and checks pass',
  CHORE_WAITING: 'Your pull request has failing checks or a conflict',
  CHECKS_FAILED: 'Checks fail on your pull request',
  TASK_READY: 'A task says its work is ready',
  REVIEWER_COMMENTED: 'A reviewer comments on your pull request',
  REVIEW_FIX_REQUESTED: 'A reviewer without push access leaves a comment on your code',
};
/** A sentence's words, to go on another one with. */
export const sentence = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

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
  /** The same for the newest of those times, before what it was done to. */
  just: string;
  now: string;
  /** What a yes changes. */
  then: string;
  /** What is so after a yes, in the place it is for. */
  yes: (at: string) => string;
  /** For a job that ends in something the user uses or not: they did not, where `last` says how often, and the two answers to whether it goes on. */
  unused?: { did: (last: string) => string; just: string; keep: string; stop: string };
  /** For one that ends in a click of the user's: how it goes once Shifting makes that click too, and what it asks before that. */
  sends?: Omit<Job, 'icon'> & {
    /** The same in a few words, beside what else a row says. */
    brief: string;
    question: (at: string) => string; did: (last: string) => string; just: string; now: string; then: string; yes: (at: string) => string; no: string;
  };
};

const OFFERS: Record<Exclude<AgentRuleAction, 'REBASE' | 'BACKPORT'>, Offer> = {
  ANSWER: { icon: MessageSquareReply, does: 'An agent makes the changes and writes the replies. You send them with one click.',
    question: 'Prepare answers to your reviewers from now on?', did: last => `You answered the ${last} yourself`, just: 'Answered the reviewers of',
    now: 'You make each change and write each reply.', then: 'An agent makes the changes and writes the replies. You send them with one click.',
    yes: at => `From now on an agent prepares answers to your reviewers${at}`,
    unused: { did: last => `You didn’t send its ${last} answers`, just: 'Didn’t send the answers for', keep: 'Keep preparing them', stop: 'No, I’ll write them' },
    sends: { does: 'An agent makes the changes, tests them, pushes them and replies “done”. A reply that says more waits for you.', brief: 'Sends what only says “done”',
      question: at => `Send answers that only say “done”${at} without asking from now on?`, did: last => `You sent its ${last} answers as they were`, just: 'Sent the answers for',
      now: 'You look at each answer and send it.',
      then: 'An agent makes the change, tests it, pushes it and replies “done”. It asks you when a reply says more, or a test doesn’t pass.',
      yes: at => `From now on Shifting sends these answers${at} without asking`, no: 'Nothing changed. You still send each answer yourself' } },
  FIX: { icon: Wrench, does: 'An agent makes the fix on your Mac. You push it with one click.',
    question: 'Fix failing checks and conflicts for you from now on?', did: last => `You fixed the ${last} yourself`, just: 'Fixed',
    now: 'You start each fix yourself.', then: 'An agent makes the fix on your Mac. You push it with one click.',
    yes: at => `From now on an agent prepares these fixes for you${at}`,
    unused: { did: last => `You didn’t push its ${last} fixes`, just: 'Didn’t push the fix of', keep: 'Keep making them', stop: 'No, I’ll fix them' },
    sends: { does: 'An agent makes the fix on your Mac, tests it and pushes it.', brief: 'Pushes the fixes',
      question: at => `Push these fixes${at} without asking from now on?`, did: last => `You pushed its ${last} as they were`, just: 'Pushed the fix of',
      now: 'You look at each fix and push it.', then: 'An agent makes the fix, tests it and pushes it. It asks you only when the tests don’t pass.',
      yes: at => `From now on Shifting pushes these fixes${at} without asking`, no: 'Nothing changed. You still push each fix yourself' } },
  RERUN: { icon: RefreshCw, does: 'It reads the log first. One rerun for each push.',
    question: 'Rerun checks that failed by chance from now on?', did: last => `You reran the ${last} yourself`, just: 'Reran the checks of',
    now: 'You start every rerun.', then: 'It reads the log first and reruns each push once. A failure your change caused still comes to you.',
    yes: at => `From now on Shifting reruns checks that failed by chance${at}` },
  MERGE: { icon: GitMerge, does: 'It merges yours once they are approved and checks pass.',
    question: 'Merge your approved pull requests for you from now on?', did: last => `You merged the ${last} yourself`, just: 'Merged',
    now: 'You merge each one yourself.', then: 'It merges yours once they are approved and checks pass. A merge can’t be undone.',
    yes: at => `From now on Shifting merges yours${at} once they are approved and checks pass` },
  REVIEW: { icon: Eye, does: 'An agent reads the change before you do. Its comments stay drafts.',
    question: 'Prepare your reviews from now on?', did: last => `You reviewed the ${last} yourself`, just: 'Reviewed',
    now: 'You open each request and start reading.', then: 'An agent reads the change first. What it finds waits for you as drafts that only you see.',
    yes: at => `From now on an agent prepares your reviews${at}`,
    unused: { did: last => `You didn’t use its ${last} reviews`, just: 'Didn’t use the review of', keep: 'Keep preparing them', stop: 'No, I’ll do them' } },
  CHECK: { icon: ListTodo, does: 'It returns finished work to its task, twice at most.',
    question: 'Send back work that breaks your rules from now on?', did: last => `You sent the ${last} back yourself`, just: 'Sent back',
    now: 'You ask for every change yourself.', then: 'It checks finished work against your pull request rules and returns what breaks one, twice at most.',
    yes: at => `From now on Shifting sends back work that breaks your rules${at}` },
  TASK: { icon: CircleDot, does: 'An agent makes a first version on your Mac.',
    question: 'Start on issues assigned to you from now on?', did: last => `You started the ${last} yourself`, just: 'Started on',
    now: 'You start every task.', then: 'An agent makes a first version on your Mac. Nothing is pushed.',
    yes: at => `From now on an agent starts on issues assigned to you${at}`,
    unused: { did: last => `You didn’t use its ${last} tasks`, just: 'Didn’t use the task for', keep: 'Keep starting them', stop: 'No, I’ll start them' } },
  ALLOW: { icon: ShieldCheck, does: 'It allows the matching requests without asking you.',
    question: 'Allow these requests for you from now on?', did: last => `You allowed the ${last} yourself`, just: 'Allowed',
    now: 'You answer every request.', then: 'It allows the requests that match the rule, without asking you.',
    yes: at => `From now on Shifting allows the requests that match the rule${at}` },
};
/** What a rule does, by its job; Shifting only counts the last two so far. */
const JOBS: Record<AgentRuleAction, Job> = { ...OFFERS, REBASE: { icon: GitCompareArrows, does: 'Rebases the branch.' }, BACKPORT: { icon: GitBranch, does: 'Prepares the backport.' } };

const offerOf = (action: AgentRuleAction): Offer | undefined => (OFFERS as Partial<Record<AgentRuleAction, Offer>>)[action];

/** How a rule goes that also sends what it prepares, without a click; undefined for every other one. */
export const sendsItself = ({ rule, mode }: Pick<AgentRuleDto, 'rule' | 'mode'>): Offer['sends'] => mode === 'AUTO' ? offerOf(rule.action)?.sends : undefined;

/** A rule's job, as far as it does it now. */
export const ruleJob = (asked: Pick<AgentRuleDto, 'rule' | 'mode'>): Job => {
  const { rule } = asked;
  if (rule.event === 'REVIEW_FIX_REQUESTED') {
    return { icon: ShieldCheck, does: `Auto-Review fix can push fixes and reply to @${rule.authors[0]}’s comments in ${rule.repositories[0]} without asking first.` };
  }
  return { ...JOBS[rule.action], does: sendsItself(asked)?.does ?? JOBS[rule.action].does };
};
export const jobDoes = (action: AgentRuleAction): string => JOBS[action].does;

/** The click that sends what a rule prepared, which is all its row needs to say beside a question that offers to prepare it. */
const CLICKS: Partial<Record<AgentRuleAction, string>> = { ANSWER: 'You send them with one click.', FIX: 'You push it with one click.' };
/** What the row of a rule to start with says on the card that offers several. */
export const starterSays = ({ rule }: AgentRuleDto): string => CLICKS[rule.action] ?? jobDoes(rule.action);
export const starterQuestion = (rules: readonly AgentRuleDto[]): string =>
  `${rules.every(({ rule }) => CLICKS[rule.action] !== undefined) ? 'Prepare' : 'Do'} these for you from now on?`;

const OUTCOMES: Record<string, string> = {
  STARTING: 'Starting the work', STARTED: 'Started the work', WAITING: 'Waits for its checks or an approval', QUEUED: 'In the merge queue', MERGED: 'Merged it',
  RESULT_READY: 'Finished; the result is ready', FAILED: 'Failed', CANCELLED: 'Stopped before it acted', UNKNOWN: 'May have acted before Shifting stopped; check the pull request',
};
/** What an automatic run's work came to, in words. */
export const runOutcome = (outcome: string): string => OUTCOMES[outcome] ?? outcome.toLowerCase();

/** What the user did when a rule's event happened: its job by hand, or something with the work the rule prepared. */
export function runAnswer({ verdict, suggestion }: AgentRuleRunDto): string {
  switch (verdict) {
    case 'AGREED': return suggestion ? 'You used it' : 'You did it';
    case 'EDITED': return 'You changed it first';
    case 'DISAGREED': return suggestion ? 'You didn’t use it' : 'You didn’t, in time';
    case 'PENDING': return suggestion ? 'Waiting for you' : 'Not decided yet';
  }
}

/** The one repository a rule that Shifting found is for. */
export const rulePlace = ({ found, rule }: AgentRuleDto): string | null => found ? rule.repositories[0] : null;

/** What a rule is called where nothing else says which place it is for. */
export function ruleLabel(rule: AgentRuleDto): string {
  const place = rulePlace(rule);
  return place === null ? rule.rule.name : `${rule.rule.name} in ${place}`;
}

/** The time a rule asks on that was about `key`, such as "owner/repo#34"; undefined for a notice that asks about no rule or on other ones. */
export const ruleCase = ({ ruleAsk }: Pick<AppNotice, 'ruleAsk'>, key: string | null): AgentRuleRunDto | undefined => ruleAsk?.cases.find(({ subject }) => subject.toLowerCase() === key);

/** Why a rule that is on stopped, and the click that has it go on. */
export function stoppedWords({ rule }: AgentRuleDto): { says: string; keep: string } | null {
  const unused = offerOf(rule.action)?.unused;
  return unused === undefined ? null : { says: `It stopped. ${unused.did('last')}.`, keep: unused.keep };
}

/** A question about a rule in words: what Shifting asks, how it goes now and after a yes, and what it asks on. */
export type RuleWords = {
  question: string; did: string; just: string; yes: string;
  /** What is so after a no, where the rule does no less than before. */
  no?: string;
  /** Left out where a yes changes nothing: the rule goes on as it was. */
  change?: { now: string; then: string };
  /** The two answers, where they are not Yes, from now on and Not now. */
  answers?: { keep: string; stop: string };
};

/** The words of a question about a rule; null for a job Shifting cannot take over. */
export function ruleWords({ rule: asked, step, cases: { length: times } }: Pick<AgentRuleAskDto, 'rule' | 'step' | 'cases'>): RuleWords | null {
  const { builtIn, rule: { name, action, authors, labels, paths } } = asked;
  if (asked.rule.event === 'REVIEW_FIX_REQUESTED') {
    const where = `@${authors[0]}’s comments in ${asked.rule.repositories[0]}`;
    return { question: `Let Auto-Review fix handle ${where} from now on?`, just: 'Approved fixes for', did: `You approved the last ${times} requests`,
      change: { now: 'You approve each request.', then: ruleJob(asked).does }, yes: `Auto-Review fix will handle ${where} without asking first` };
  }
  const offer = offerOf(action);
  if (offer === undefined) return null;
  const { now, then, just, unused } = offer;
  const change = { now, then };
  if (step === 'KEEP') {
    return unused === undefined ? null : { question: `${unused.did(`last ${times}`)}. ${unused.keep}?`, did: 'It stopped for now', just: unused.just,
      yes: `“${ruleLabel(asked)}” goes on`, answers: unused };
  }
  const place = rulePlace(asked);
  const at = place === null ? '' : ` in ${place}`;
  if (step === 'PUSH') {
    return offer.sends === undefined ? null : { question: offer.sends.question(at), change: { now: offer.sends.now, then: offer.sends.then }, did: offer.sends.did(`last ${times}`),
      just: offer.sends.just, yes: offer.sends.yes(at), no: offer.sends.no };
  }
  // A rule for less than a repository says in its own name for whom, which label or which folder.
  const closer = authors.length > 0 || labels.length > 0 || paths.length > 0;
  if (place !== null && closer) return { change, just, did: offer.did(`last ${times} of these`), question: `${name}${at} from now on?`, yes: `From now on Shifting does “${name}”${at}` };
  if (builtIn || place !== null) {
    return { change, just, did: offer.did(place === null ? `last ${times}` : `last ${times} there`), question: offer.question.replace(' from now on?', `${at} from now on?`), yes: offer.yes(at) };
  }
  return { change, just, did: offer.did(`last ${times}`), question: `Do “${name}” for you from now on?`, yes: `From now on Shifting does “${name}” for you` };
}

/**
 * Whether the user looks at what a rule they wrote may do before it is turned on: one that acts by itself does so by its header alone, and
 * conditions in its notes hold nothing back.
 */
export const lookFirst = ({ builtIn, found, rule }: AgentRuleDto): boolean =>
  !builtIn && !found && (['MERGE', 'ALLOW', 'CHECK', 'RERUN'].includes(rule.action) || rule.action === 'REVIEW' && rule.event === 'PULL_REQUEST_UPDATED');
