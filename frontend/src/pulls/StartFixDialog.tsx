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
import { useState } from 'react';
import { plural } from '@shifting/ui/displayText';
import type { TaskLaunch } from '../agents/AgentTasksView';
import { LaunchFields, launchReady, useLaunchChoice } from '../agents/StartDevelopmentDialog';
import type { FixableComment } from '../agents/taskFix';
import { chatLinks } from '../chat/links';
import { pullName } from '../chat/shares';
import { useShareStart } from '../chat/ShareProgress';
import { ConfirmDialog } from '../ConfirmDialog';
import { errorMessage } from '../errorMessage';
import type { PullRequestTaskLink } from '../types';
import '../css/start-item.css';

/**
 * Asks which agent takes a reviewer's comments, and whether a chat sees how far it is. `running` is the pull request's task where it has one already,
 * which gets them as it is. `onStart` answers with the task that has them, or null where something is still to be chosen.
 */
export default function StartFixDialog({ workspaceId, comments, branch, running, here, onStart, onCancel }: {
  workspaceId: string;
  comments: readonly FixableComment[];
  /** The pull request's branch, where it's known. */
  branch?: string | null;
  running?: { laneId: string };
  /** The chat it's asked in. */
  here?: string;
  onStart: (launch: TaskLaunch) => Promise<PullRequestTaskLink | null>;
  onCancel: () => void;
}) {
  const choice = useLaunchChoice(workspaceId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const links = comments.flatMap(({ url }) => chatLinks(url).slice(0, 1));
  const about = links.find(link => link.kind !== 'page')?.reference;
  const { control, share } = useShareStart({ kind: 'fix', pull: about === undefined ? null : pullName(about), comments: links.flatMap(link => link.kind === 'comment' ? link.comment : []), whom: comments.map(({ author }) => author) }, { here });
  const start = async () => {
    const since = Date.now();
    setPending(true);
    setError(null);
    try {
      const task = await onStart(choice.launch);
      if (task !== null) await share({ kind: 'task', taskId: task.taskId, workspaceId: task.workspaceId, lane: running?.laneId ?? choice.laneId }, since);
    }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setPending(false); }
  };
  const one = comments.length === 1;
  const these = `${comments[0].author}’s ${one ? 'comment' : plural(comments.length, 'comment')}`;
  return <ConfirmDialog title={`${running === undefined ? 'Start a task to fix' : 'Have the agent fix'} ${one ? 'this comment' : `these ${plural(comments.length, 'comment')}`}?`} confirmLabel={running === undefined ? 'Start task' : 'Send to agent'}
    pending={pending} error={error} confirmDisabled={running === undefined && !launchReady(choice.providers, choice.laneId, choice.model)} onConfirm={() => { void start(); }} onCancel={onCancel}>
    <div className="start-item">
      <p>{running === undefined ? <>It starts with {these} and works on {branch ? <><code>{branch}</code>, the</> : 'the'} branch of {about === undefined ? 'this pull request' : `#${about.number}`}.</>
        : `The agent that works on ${about === undefined ? 'this pull request' : `#${about.number}`} gets ${these}, after what it does now.`}</p>
      {running === undefined && <LaunchFields {...choice} fieldClassName="sh-confirm-dialog__choice" />}
    </div>
    {control}
  </ConfirmDialog>;
}
