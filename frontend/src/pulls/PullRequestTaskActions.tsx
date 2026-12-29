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
import { useAgentAvailability } from '../agents/availability';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Failure, Spinner, useWaiting } from '@shifting/ui/slate';
import { CodeXml, Eye } from 'lucide-react';
import type { PageTarget } from '../workListOpening';
import { errorMessage } from '../errorMessage';
import { say } from '../said';
import { findConversationReview } from '../agents/agentConversations';
import type { PullRequestTaskLink } from '../types';
import type { WorkSource } from '../chat/sharedWork';
import type { AgentReviewDto } from './agent-review/contracts';
import type { MoreChoice } from '../home/MoreMenu';
import StartPullTaskDialog, { type PullTaskLaunch } from './StartPullTaskDialog';

/** Starting a task on a pull request: one that develops it and one that reviews it, each while it has none, or only one that is over, and each from its own dialog. A closed pull request starts none. */
export function usePullRequestTaskActions({ repo, number, title, pr, authored, open: accepting, workspaceId, loading, contextError, existingTask, review, onOpen, onRetryContext }: {
  repo: string | undefined;
  number: number | undefined;
  title: string | undefined;
  /** As a chat can have mentioned it. */
  pr?: ComponentProps<typeof StartPullTaskDialog>['pr'] | null;
  authored: boolean;
  open: boolean;
  workspaceId?: string;
  loading: boolean;
  contextError: string | null;
  existingTask: boolean;
  review: AgentReviewDto | null;
  onOpen: (target: PageTarget) => void;
  onRetryContext: () => unknown;
}): {
  choices: MoreChoice[];
  /** Why nothing can start here, for the details. */
  notes: ReactNode;
  /** What a start asks, and why one failed. The page draws it itself, as the header starts tasks with the details put away. */
  dialog: ReactNode;
} {
  // Until the workspace's own settings are read, the app's say which buttons stand there.
  const app = useAgentAvailability(), own = useAgentAvailability(workspaceId);
  const availability = own.loading ? app : own;
  const [busy, setBusy] = useState<'development' | 'review' | null>(null);
  const slow = useWaiting(busy !== null);
  const [starting, setStarting] = useState<'development' | 'review' | null>(null);
  const operation = useRef(false);
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    operation.current = false;
    setBusy(null);
    setStarting(null);
    return () => { generation.current = current + 1; };
  }, [authored, workspaceId, repo, number]);

  const reviewOf = (link: PullRequestTaskLink | null, workspace: string, at: { repo: string; number: number }) =>
    // A reviewer started before publication can be linked only to the development task.
    findConversationReview(window.bridge, workspace, link?.taskId, at).then(linked => linked ?? review);
  const reviewTarget = (found: AgentReviewDto): PageTarget => ({ kind: 'review', workspaceId: found.workspaceId, reviewId: found.id });
  const taskTarget = (found: PullRequestTaskLink): PageTarget => ({ kind: 'task', workspaceId: found.workspaceId, taskId: found.taskId });

  /** Opens the task that works on this pull request already, which another window may have started, or asks how to start it. */
  const open = async (kind: 'development' | 'review') => {
    if (workspaceId === undefined || repo === undefined || number === undefined || operation.current) return;
    operation.current = true;
    setBusy(kind);
    const current = generation.current;
    try {
      const link = await window.bridge.findPullRequestTask(workspaceId, repo, number);
      const found = kind === 'development' ? link === null || link.ended === true ? null : taskTarget(link) : await reviewOf(link, workspaceId, { repo, number }).then(value => value && reviewTarget(value));
      if (current !== generation.current) return;
      if (found !== null) onOpen(found);
      else if (kind === 'development' ? availability.development : availability.review) setStarting(kind);
    }
    catch (failure) {
      if (current === generation.current) say(errorMessage(failure));
    }
    finally {
      if (current === generation.current) {
        operation.current = false;
        setBusy(null);
      }
    }
  };
  const start = async (kind: 'development' | 'review', workspace: string, at: { repo: string; number: number }, { level, ...launch }: PullTaskLaunch): Promise<WorkSource> => {
    const current = generation.current;
    const shown = (target: PageTarget) => {
      // Leaving the PR suppresses navigation, not the task the click started.
      if (current !== generation.current) return;
      setStarting(null);
      onOpen(target);
    };
    if (kind === 'review') {
      const found = await window.bridge.startAgentReview(workspace, at.repo, at.number, undefined, { ...launch, serviceTier: null });
      shown(reviewTarget(found));
      return { kind, reviewId: found.id, workspaceId: found.workspaceId };
    }
    const { taskId, workspaceId: owner } = await window.bridge.assignPullRequestAgent(workspace, at.repo, at.number, !authored, { ...launch, level });
    shown({ kind: 'task', workspaceId: owner, taskId });
    return { kind: 'task', taskId, workspaceId: owner, lane: launch.laneId };
  };
  const blocked = loading || own.loading ? 'Loading workspace…' : contextError !== null ? `Workspace unavailable: ${contextError}`
    : workspaceId === undefined ? 'Add a workspace for this repository to use agent tasks' : null;
  const kinds = (['development', 'review'] as const).filter(kind => kind === 'development' ? availability.development && !existingTask : availability.review && review === null);
  const icon = (kind: 'development' | 'review') => busy === kind && slow
    ? <Spinner size={16} />
    : kind === 'development' ? <CodeXml aria-hidden="true" /> : <Eye aria-hidden="true" />;
  return {
    choices: !accepting ? [] : kinds.map(kind => ({ id: kind, label: kind === 'development' ? 'Start development' : 'Ask an agent to review', icon: icon(kind),
      hint: '', title: blocked ?? undefined, disabled: blocked !== null || busy !== null && busy !== kind, pending: busy === kind, run: () => { void open(kind); } })),
    notes: contextError !== null && <Failure line title="Couldn’t load its tasks" why={contextError} onRetry={onRetryContext} />,
    dialog: <>
      {starting !== null && workspaceId !== undefined && repo !== undefined && number !== undefined && <StartPullTaskDialog key={starting} kind={starting} workspaceId={workspaceId} repo={repo} title={title ?? ''} number={number} authored={authored} pr={pr ?? undefined}
        onStart={launch => start(starting, workspaceId, { repo, number }, launch)} onCancel={() => setStarting(null)} />}
    </>,
  };
}
