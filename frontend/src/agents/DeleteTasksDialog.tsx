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
import { plural } from '@shifting/ui/displayText';
import { Bot, CloudUpload, GitBranch, GitMerge, GitPullRequest, History, Image, MessagesSquare } from 'lucide-react';
import { keptOn } from '../clientWindow';
import { ConfirmDialog } from '../ConfirmDialog';
import { errorMessage } from '../errorMessage';
import { setPinned } from '../home/pinned';
import { isAntigravityLane, isClaudeLane } from '../settings/model';
import type { AgentTaskDto, WorkRefDto } from '../types';
import '../css/agents.css';

/** Asks before tasks are deleted: what goes for good, and what stays on the host and in the history of their pull requests. */
export function DeleteTasksDialog({ tasks, busy, onConfirm, onCancel }: {
  tasks: AgentTaskDto[];
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const pulls = useKeptIn(tasks);
  return (
    <ConfirmDialog
      title={tasks.length === 1 ? 'Delete this task?' : `Delete ${tasks.length} tasks?`}
      confirmLabel={busy ? 'Deleting…' : tasks.length === 1 ? 'Delete task' : `Delete ${tasks.length} tasks`}
      busy={busy}
      // Nobody agrees to what they were not told yet.
      confirmDisabled={pulls === null}
      destructive
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {/* What a link opens would lie under the question, so the question goes. */}
      <GoesAndStays tasks={tasks} pulls={pulls} onOpen={busy ? undefined : onCancel} />
    </ConfirmDialog>
  );
}

/** The pull requests in whose history something of these tasks stays: null until that is known, undefined when it could not be read. */
function useKeptIn(tasks: AgentTaskDto[]): WorkRefDto[] | null | undefined {
  const [pulls, setPulls] = useState<WorkRefDto[] | null | undefined>(null);
  const { workspaceId } = tasks[0];
  const ids = tasks.map(task => task.id).join(' ');
  useEffect(() => {
    let live = true;
    window.bridge.tasksKeptIn(workspaceId, ids.split(' ')).then(found => { if (live) setPulls(found); }, () => { if (live) setPulls(undefined); });
    return () => { live = false; };
  }, [workspaceId, ids]);
  return pulls;
}

export function GoesAndStays({ tasks, pulls, onOpen }: { tasks: AgentTaskDto[]; pulls: WorkRefDto[] | null | undefined; onOpen?: () => void }) {
  const one = tasks.length === 1;
  const names = tasks.map(task => task.title).join(', ');
  const branches = tasks.flatMap(task => task.generatedBranch === null ? [] : [task.generatedBranch]);
  const Pull = pulls?.every(pull => pull.state === 'merged') === true ? GitMerge : GitPullRequest;
  return (
    <div className="agt-del">
      <p className="agt-del__names" title={names}>{names}</p>
      <section>
        <h3>Goes for good</h3>
        <ul>
          <li><MessagesSquare size={16} aria-hidden="true" /><span>{one ? 'The conversation with its private talks, approvals, waiting messages and CI repairs' : 'The conversations with their private talks, approvals, waiting messages and CI repairs'}</span></li>
          <li><Image size={16} aria-hidden="true" /><span>Pictures and logs</span></li>
          {branches.length > 0 && <li><GitBranch size={16} aria-hidden="true" /><span>
            {branches.length === 1 ? <><code>{branches[0]}</code> and its folder on {keptOn()}</> : `${branches.length} branches and their folders on ${keptOn()}`}
          </span></li>}
        </ul>
      </section>
      {pulls !== null && <section>
        <h3>Stays</h3>
        <ul>
          {pulls === undefined || pulls.length === 0
            ? <li><CloudUpload size={16} aria-hidden="true" /><span>{one ? 'Anything it pushed' : 'Anything they pushed'}</span></li>
            : <li><Pull size={16} aria-hidden="true" />
              <span><PullNames pulls={pulls} onOpen={onOpen} /> and {pulls.length === 1 ? 'its branch' : 'their branches'} on {pulls[0].name.includes('!') ? 'GitLab' : 'GitHub'}</span></li>}
          {pulls === undefined && <li><History size={16} aria-hidden="true" />
            <span>If {one ? 'it' : 'one of them'} worked on a pull request: what you asked and the last answer, in that pull request’s history. You can’t remove them later.</span></li>}
          {pulls !== undefined && pulls.length > 0 && <li><History size={16} aria-hidden="true" />
            <span>What you asked and the last {one ? 'answer' : 'answers'}, in the history of <PullNames pulls={pulls} last=" and " onOpen={onOpen} />. You can’t remove them later.</span></li>}
          {tasks.some(task => !isClaudeLane(task.laneId) && !isAntigravityLane(task.laneId)) && <li><Bot size={16} aria-hidden="true" />
            <span>Codex’s own copy of the {one ? 'conversation' : 'conversations'}, for 30 days</span></li>}
          {tasks.some(task => isAntigravityLane(task.laneId)) && <li><Bot size={16} aria-hidden="true" />
            <span>Antigravity’s own copy of the {one ? 'conversation' : 'conversations'}</span></li>}
        </ul>
      </section>}
    </div>
  );
}

/** The pull requests by their numbers, or only how many there are when they would fill the line. */
function PullNames({ pulls, last = ', ', onOpen }: { pulls: WorkRefDto[]; last?: string; onOpen?: () => void }) {
  if (pulls.length > 3) return plural(pulls.length, 'pull request');
  return pulls.map((pull, index) => <span key={pull.name}>
    {index === 0 ? '' : index === pulls.length - 1 ? last : ', '}
    <a href={pull.address ?? undefined} onClick={pull.address === null ? undefined : onOpen} title={pull.title === '' ? pull.name : `${pull.name} ${pull.title}`}>{/[#!]\d+$/.exec(pull.name)?.[0] ?? pull.name}</a>
  </span>);
}

/**
 * The work list's Delete task…: reads the task for what the dialog names, deletes it once you confirm, and takes its pin
 * with it, since a pin to a deleted task would open nothing.
 */
export function useDeleteTask(onDeleted: (taskId: string) => void) {
  const [asking, setAsking] = useState<{ task: AgentTaskDto; workspaceId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = (taskId: string, workspaceId: string) => {
    setError(null);
    window.bridge.getAgentTask(taskId, workspaceId).then(task => setAsking({ task, workspaceId }), (failure: unknown) => setError(errorMessage(failure)));
  };
  const confirm = () => {
    if (asking === null || busy) return;
    const { task, workspaceId } = asking;
    setBusy(true);
    window.bridge.deleteAgentTask(task.id, workspaceId)
      .then(() => {
        setPinned({ key: `task:${task.id}`, title: task.title, target: { kind: 'task', workspaceId, taskId: task.id } }, false);
        setAsking(null);
        onDeleted(task.id);
      }, (failure: unknown) => { setAsking(null); setError(errorMessage(failure)); })
      .finally(() => setBusy(false));
  };
  const dialog = asking === null ? null
    : <DeleteTasksDialog tasks={[asking.task]} busy={busy} onConfirm={confirm} onCancel={() => setAsking(null)} />;
  return { request, dialog, error };
}
