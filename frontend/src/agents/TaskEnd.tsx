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
import { useEffect, useState } from 'react';
import { exactTime, shortDate } from '@shifting/ui/displayText';
import { eventTime } from '../home/HomeCard';
import { PullRequestStateIcon } from '../pulls/PullRequestStateIcon';
import { laneLabel } from '../settings/model';
import type { AgentTaskDto, PullRequestDto } from '../types';
import '../css/pull-details.css';

const WEEK_MS = 7 * 86_400_000;
const endOf = (pull: PullRequestDto): string => pull.mergedAt ?? pull.closedAt ?? pull.updatedAt;

/** The pull request a task ended with: the last to merge or close, or none while one of them is open. */
export function endedWith(pulls: PullRequestDto[]): PullRequestDto | null {
  if (pulls.some(pull => pull.state !== 'merged' && pull.state !== 'closed')) return null;
  return pulls.reduce<PullRequestDto | null>((last, pull) => last === null || Date.parse(endOf(pull)) > Date.parse(endOf(last)) ? pull : last, null);
}

/** When something ended, as a row says it: "yesterday" or "3d ago", and from a week on its day, "Dec 3". */
const endedWhen = (at: string): string => Date.now() - Date.parse(at) < WEEK_MS ? eventTime(at) : shortDate(at);

/** How an ended task ended, for the line under its name: "#40 merged yesterday" beside its icon, or "Codex · ended Dec 3" without a pull request. */
export function TaskEndLine({ task, pull }: { task: AgentTaskDto; pull: PullRequestDto | null }) {
  const at = pull === null ? task.terminalAt ?? task.updatedAt : endOf(pull);
  return <small className="task-end">
    {pull === null ? `${laneLabel(task.laneId)} · ended ` : <><PullRequestStateIcon pullRequest={pull} size={12} />{`#${pull.number} ${pull.state} `}</>}
    <time dateTime={at} title={exactTime(at)}>{endedWhen(at)}</time>
  </small>;
}

/** {@link TaskEndLine} once the task's stored pull requests are read; empty until then, so it never says one thing and then another. */
export default function TaskEnd({ task }: { task: AgentTaskDto }) {
  const [pull, setPull] = useState<PullRequestDto | null | undefined>();
  useEffect(() => {
    let live = true;
    setPull(undefined);
    void window.bridge.listAgentTaskPullRequests(task.id, task.workspaceId).then(endedWith).catch((): null => null).then(found => { if (live) setPull(found); });
    return () => { live = false; };
  }, [task.id, task.workspaceId]);
  return pull === undefined ? <small className="task-end">&nbsp;</small> : <TaskEndLine task={task} pull={pull} />;
}
