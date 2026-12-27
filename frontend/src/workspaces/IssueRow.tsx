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

import { Button, EpicIcon } from '@shifting/ui/slate';
import { CodeXml } from 'lucide-react';
import { repoShort } from '../reviews/model';
import type { IssueDevelopmentTaskDto, RepositoryIssueSnapshotDto } from '../types';
import WorkItemRow from '../workitems/WorkItemRow';
import { issueDevelopmentAction } from './issueDevelopment';
import { IssueMark, storedStatus } from './IssueStatus';

export type Issue = RepositoryIssueSnapshotDto['issues'][number];

/** An issue in the list of work items, with the way to start its task, or to the one it has. */
export function IssueRow({ issue, repository, mixed, labelColors, labelFilter, onFilterLabel, selected, onPick, onStart, onOpenTask }: {
  issue: Issue;
  repository: string;
  /** The list holds more than one repository, so the row names its own. */
  mixed: boolean;
  labelColors: Record<string, string>;
  labelFilter: string;
  onFilterLabel: (label: string) => void;
  selected: boolean;
  onPick: () => void;
  /** Left out where no agent can start one. */
  onStart?: () => void;
  onOpenTask: (link: IssueDevelopmentTaskDto) => void;
}) {
  const task = issue.developmentTask ?? null;
  const action = issueDevelopmentAction(issue);
  const act = action === 'view' && task !== null ? { name: 'Open task', run: () => onOpenTask(task) } : action === 'start' && onStart !== undefined ? { name: 'Start task', run: onStart } : null;
  return <WorkItemRow selected={selected} onPick={onPick} mark={issue.isEpic ? <EpicIcon size={16} /> : <IssueMark status={storedStatus(issue.status)} />} tone={issue.isEpic ? 'quiet' : undefined}
    title={issue.title} reference={`#${issue.number}`} facts={[mixed && <span title={repository}>{repoShort(repository)}</span>, issue.author]} updatedAt={issue.updatedAt} comments={issue.commentCount}
    labels={issue.labels.map(name => ({ name, color: labelColors[name], on: labelFilter === name, onPick: () => onFilterLabel(name) }))} assignees={issue.assignees} task={task !== null}
    actions={act === null ? undefined : <Button variant="ghost" size="icon-xs" type="button" title={act.name} aria-label={act.name} onClick={act.run}><CodeXml className="size-3.5" aria-hidden="true" /></Button>} />;
}
