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

import { ChecksRing } from '@shifting/ui/slate';
import { CircleCheck, CircleX, FileDiff } from 'lucide-react';
import { TaskPill } from '../agents/TaskPill';
import { stateChip } from '../ReferenceCard';
import type { PullRequestDetailDto, PullRequestDto } from '../types';
import { checkTotals } from './MergeBox';
import { CheckCounts, type CheckTotals } from './PrChips';
import { LineDelta } from './PullRequestHeader';
import { PullRequestStateIcon } from './PullRequestStateIcon';

/** A task's pull request: its state, its number, and how its checks stand while it is open. */
export function PullRequestChip({ pullRequest, detail, pressed, onClick }: {
  pullRequest: Pick<PullRequestDto, 'repo' | 'number' | 'title' | 'state' | 'draft'>;
  /** What has been read of it since, which knows its checks and size. */
  detail: PullRequestDetailDto | null;
  /** Whether its page is open beside the conversation. */
  pressed?: boolean;
  onClick: () => void;
}) {
  const { repo, number } = pullRequest;
  const title = detail?.title ?? pullRequest.title;
  const draft = detail?.draft ?? pullRequest.draft;
  const state = detail === null ? pullRequest.state : detail.mergedAt !== null ? 'merged' : detail.state?.toLowerCase() ?? pullRequest.state;
  const checks = detail === null ? null : checkTotals(detail.checkRuns);
  return <TaskPill className="agt-pr-chip" pressed={pressed} title={detail === null ? `#${number} ${title}` : undefined} onClick={onClick}
    card={detail === null ? undefined : {
      item: { type: 'pr', repo, number, title, author: detail.author, authorAvatarUrl: detail.authorAvatarUrl, createdAt: detail.createdAt, updatedAt: detail.updatedAt, chip: stateChip(state, draft) },
      body: <span className="agt-pill__facts">
        <CheckCounts checks={checks} failedFirst />
        <span><FileDiff size={14} aria-hidden="true" />{detail.changedFiles} {detail.changedFiles === 1 ? 'file' : 'files'}</span>
        <LineDelta additions={detail.additions} deletions={detail.deletions} />
      </span>,
    }}>
    <PullRequestStateIcon pullRequest={{ state, draft }} size={14} />
    <span>#{number}</span>
    {checks !== null && state === 'open' && <CheckMark checks={checks} />}
  </TaskPill>;
}

/** The checks in one mark: how many failed, else how many were cancelled, else how far they are, else that they passed. */
function CheckMark({ checks: { passed, failed, cancelled = 0, pending } }: { checks: CheckTotals }) {
  const total = passed + failed + cancelled + pending;
  if (total === 0) return null;
  if (failed + cancelled > 0) return <span className="agt-pill__mark is-failed" role="img" aria-label={failed > 0 ? `${failed} failed` : `${cancelled} cancelled`}><CircleX className="size-3" aria-hidden="true" />{failed || cancelled}</span>;
  if (pending > 0) return <span className="agt-pill__mark" role="img" aria-label={`${passed} of ${total} checks passed`}><ChecksRing passed={passed} total={total} />{passed}/{total}</span>;
  return <span className="agt-pill__mark is-passed" role="img" aria-label="checks passed"><CircleCheck className="size-3" aria-hidden="true" /></span>;
}
