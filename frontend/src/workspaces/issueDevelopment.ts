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

import { setCached } from '../dataCache';
import type { RepositoryIssueSnapshotDto } from '../types';

export type DevelopmentIssue = RepositoryIssueSnapshotDto['issues'][number];
export const ISSUE_DEVELOPMENT_CHANGED = 'shifting:issue-development-changed';

export function notifyIssueDevelopmentChanged(issueId?: number): void {
  // Forgotten before navigation, so Home cannot seed an already-started suggestion. An empty list would say that nothing is there.
  setCached('home:issues', undefined);
  window.dispatchEvent(new CustomEvent(ISSUE_DEVELOPMENT_CHANGED, { detail: { issueId } }));
}

/** What a start names so that it makes the next task: the last one, whose work is over. Without it the current task opens. */
export const startAfter = (taskId: string | undefined): { replaces?: string } => taskId === undefined ? {} : { replaces: taskId };

/** An Epic starts nothing, so its old task stays the one thing to open. */
export function issueDevelopmentAction(issue: DevelopmentIssue): 'view' | 'start' | null {
  if (issue.developmentTask != null && (issue.isEpic || issue.developmentTask.ended !== true)) return 'view';
  return issue.isEpic ? null : 'start';
}
