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
import { Eye, GitMerge, RotateCw, Wrench, type LucideIcon } from 'lucide-react';
import { mergePull } from '../assistant/pullActions';
import type { PullRequestRoute, WaitingDto } from '../types';
import type { HeldRun, HoldWords } from './hold';

/** A step the user's own pull request waits on, as Decide's card and My work offer it: `begin` is the click, and gives what runs once its hold ends. */
export type OwnStep = { label: string; icon: LucideIcon; title: string; words: HoldWords; begin: () => HeldRun };

const routeOf = (entry: WaitingDto) => entry.item.target.accountId != null ? { accountId: entry.item.target.accountId } : entry.item.target.workspaceId ?? undefined;

/**
 * The click on Merge. It is for the commit `shown` gives right then, so commits pushed while it waits are refused rather than merged unseen.
 * Where that could not be read, it is once the wait is over, and with each new try.
 */
export function beginMerge(repo: string, number: number, shown: () => Promise<string | null>, route?: PullRequestRoute): HeldRun {
  const clicked = shown().catch((): undefined => undefined);
  return async () => {
    const head = await clicked;
    return mergePull(repo, number, head === undefined ? await shown() : head, route);
  };
}

/** Merge, or mark a draft ready: the step the pull request is prepared for, if any. */
export function preparedStep(entry: WaitingDto, key: string, reload: () => void): OwnStep | null {
  const { repo, number } = entry.item.target;
  if (repo === null || number === null) return null;
  const route = routeOf(entry);
  if (entry.item.action === 'merge') {
    // An accepted request may still be queued. The pull request's status confirms the merge.
    return { label: 'Merge', icon: GitMerge, title: `Merge ${key}`, words: { pending: 'Merging', done: 'Merge requested', icon: GitMerge, tone: 'link' },
      begin: () => {
        const merge = beginMerge(repo, number, async () => (await window.bridge.fetchPullRequestDetailByRef(repo, number, route)).headSha, route);
        return async () => {
          const did = await merge();
          reload();
          return did;
        };
      } };
  }
  if (entry.item.action === 'mark_ready') {
    return { label: 'Mark ready', icon: Eye, title: `Mark ${key} ready for review`, words: { pending: 'Marking ready', done: 'Marked ready', icon: Eye, tone: 'link' },
      begin: () => async () => {
        await window.bridge.markPrReadyForReview(repo, number, route);
        reload();
      } };
  }
  return null;
}

/**
 * Has the pull request's task make the fix the changes asked for, the failing checks and a conflict need, then push; `extra` is the user's
 * own words for the task, after what it is asked to fix, and `answer` answers the question it had open.
 */
export function fixStep(entry: WaitingDto, reload: () => void, extra?: string, answer?: string): OwnStep {
  return { label: 'Fix it', icon: Wrench, title: 'Have the pull request’s task make the fix, then push', words: { pending: 'Starting the fix', done: 'Fix started', icon: Wrench, tone: 'link' },
    begin: () => async () => {
      await window.bridge.fixAgendaItem(entry.item.ref, ...answer !== undefined ? [extra, answer] as const : extra !== undefined ? [extra] as const : []);
      reload();
    } };
}

/** The step My work offers for one of the user's pull requests: what it is prepared for, its fix, a rerun that can help, or nothing to run. */
export function nextStep(entry: WaitingDto, key: string, reload: () => void): OwnStep | null {
  const prepared = preparedStep(entry, key, reload);
  if (prepared !== null) return prepared;
  if (entry.fixable && (entry.item.action !== 'rerun' || entry.failsAgain)) return fixStep(entry, reload);
  const { repo, number } = entry.item.target;
  if (entry.item.action !== 'rerun' || entry.failsAgain || repo === null || number === null) return null;
  return { label: 'Rerun checks', icon: RotateCw, title: `Rerun the failed checks of ${key}`, words: { pending: 'Rerunning checks', done: 'Checks rerun', icon: RotateCw, tone: 'link' },
    begin: () => async () => {
      await window.bridge.rerunFailedPrChecks(repo, number, routeOf(entry));
      reload();
    } };
}
