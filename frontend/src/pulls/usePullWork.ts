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
import { createElement } from 'react';
import { useTaskCard } from '../agents/attention';
import { ciRow } from '../agents/ciAutofix';
import { useAgentTask } from '../agents/lineage';
import { useRelatedPullRequests } from '../agents/RelatedPullRequests';
import { TaskEndLine } from '../agents/TaskEnd';
import { relativeTime } from '@shifting/ui/relativeTime';
import { zoomReference } from '../githubReference';
import { laneLabel } from '../settings/model';
import type { AgentTaskDto, PullRequestTaskLink } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import type { PageTarget } from '../workListOpening';
import type { AgentReviewDto } from './agent-review/contracts';
import type { PullTask, PullWork } from './PullDetails';
import { reviewerOf } from './reviewerOf';
import type { usePullRequestTaskActions } from './PullRequestTaskActions';

const STATUS = { 'Needs you': 'needs-you', Running: 'running', Failed: 'failed' } as const;

/** A development task as a page lists it: what it is called and what it is doing. */
export function useDevelopmentTask(link: PullRequestTaskLink | null): { task: AgentTaskDto | null; row: Pick<PullTask, 'kind' | 'title' | 'agent' | 'status' | 'says' | 'stopCi'> | null } {
  const card = useTaskCard(link?.workspaceId ?? null, link?.taskId ?? null);
  const { task } = useAgentTask(link?.taskId ?? null, link?.workspaceId ?? '');
  const stop = useAsyncAction();
  const label = card?.state.label;
  const own = label !== undefined && label in STATUS ? STATUS[label as keyof typeof STATUS] : null;
  // The user's turn stops a repair, so what the task itself does comes first.
  const ci = own === null ? ciRow(card?.ci) : null;
  const runId = card?.ci?.runId;
  return { task, row: link === null ? null : { kind: 'development', title: task?.title ?? 'Development task', agent: task === null ? undefined : laneLabel(task.laneId), status: own ?? ci?.status ?? null,
    says: own === 'running' ? 'Working' : own !== null ? label ?? null : ci !== null ? ci.says : task === null ? null : relativeTime(task.updatedAt),
    stopCi: ci?.stoppable && runId !== undefined ? { busy: stop.busy, error: stop.error, run: () => void stop.run(() => window.bridge.cancelCiAutofixRun(runId)) } : undefined } };
}

/** The work around a pull request, for a page that is not its development task's own. */
export function usePullWork({ developerTask, review, reviewOpen, onShowReview, actions, onOpen }: {
  developerTask: PullRequestTaskLink | null;
  review: AgentReviewDto | null;
  /** Whether the review's conversation is beside the page; undefined where it has none here. */
  reviewOpen?: boolean;
  onShowReview?: () => void;
  actions: ReturnType<typeof usePullRequestTaskActions>;
  onOpen: (target: PageTarget) => void;
}): PullWork {
  const { task, row } = useDevelopmentTask(developerTask);
  const related = useRelatedPullRequests(developerTask?.workspaceId, developerTask?.taskId);
  const reviewer = review === null ? null : reviewerOf(review);
  return {
    tasks: [
      ...developerTask === null || row === null ? [] : [{ ...row, open: false,
        // Without its pull request, whose own page this is.
        end: task?.terminalAt == null ? undefined : createElement(TaskEndLine, { task, pull: null }),
        onOpen: () => onOpen({ kind: 'task', workspaceId: developerTask.workspaceId, taskId: developerTask.taskId }) }],
      ...review === null || reviewer === null ? [] : [{ kind: 'review' as const, ...reviewer, status: reviewOpen === true ? null : reviewer.status, open: reviewOpen === true,
        onOpen: onShowReview ?? (() => onOpen({ kind: 'review', workspaceId: review.workspaceId, reviewId: review.id })) }],
    ],
    start: actions.choices, notes: actions.notes, task, related,
    onPick: item => {
      if (item.pullRequest !== null) zoomReference({ kind: 'pull', repo: item.repo, number: item.pullRequest.number });
      else if (item.task !== null) zoomReference({ kind: 'task', workspaceId: item.task.workspaceId, taskId: item.task.taskId });
    },
  };
}
