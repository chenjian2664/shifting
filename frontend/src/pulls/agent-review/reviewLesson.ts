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
import type { PullRequestDetailDto } from '../../types';
import type { GuideSubject } from '../guide/contracts';
import type { LessonPull } from '../guide/lessonPull';
import type { AgentReviewDto, ReviewFindingDto } from './contracts';
import { latestRun, messagesFor, openFindings } from './model';

type Source = { subject: GuideSubject | null; pull?: LessonPull };

/** A partial view can know the PR before it has read the head. Learn resolves that number in this workspace. */
export function pullLesson(workspaceId: string | undefined, pull?: Pick<PullRequestDetailDto, 'repo' | 'number' | 'headSha'>): Source {
  if (!workspaceId || !pull) return { subject: null };
  const { repo, number, headSha } = pull;
  return headSha ? { subject: { workspaceId, repo, number, head: headSha } } : { subject: { workspaceId, topicId: '' }, pull: { repo, number } };
}

/** A review runs on its own task, but a lesson on local changes belongs to the developer's original task. */
export function reviewLesson(review: AgentReviewDto | null, detail?: Pick<PullRequestDetailDto, 'headSha' | 'title'> | null): Source & { title: string | null } {
  if (review === null) return { subject: null, title: null };
  const { workspaceId, repo, number, sourceTaskId } = review;
  const head = detail?.headSha ?? review.observedHeadSha ?? latestRun(review)?.headSha ?? review.worktreeSync?.headSha;
  const source = sourceTaskId ? { subject: { workspaceId, taskId: sourceTaskId } }
    : pullLesson(workspaceId, number === null ? undefined : { repo, number, headSha: head ?? null });
  return { ...source, title: detail?.title ?? review.pullRequest?.title ?? repo };
}

export function reviewLessonContext(review: AgentReviewDto, finding?: ReviewFindingDto): string {
  const messages = messagesFor(review, finding?.id ?? null).slice(-4);
  const focus = finding
    ? [finding.title, finding.path && `${finding.path}:${finding.startLine}–${finding.endLine}`, finding.body.slice(0, 1200),
      finding.excerpt.slice(0, 20).join('\n').slice(0, 1000)]
    : [latestRun(review)?.outcome?.slice(0, 1000), ...openFindings(review).slice(0, 8).map(item => `${item.label} ${item.title}`)];
  return [
    ...focus,
    ...messages.map(message => `${message.author}: ${message.body.slice(0, 700)}`),
  ].filter(Boolean).join('\n');
}
