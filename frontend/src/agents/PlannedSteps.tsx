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
import { plural } from '@shifting/ui/displayText';
import { Button } from '@shifting/ui/slate';
import { GitMerge, GitPullRequestArrow } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { StepPull } from '../pulls/PullStepForm';
import { StepRow } from '../pulls/StepRow';
import type { PullStep, StepAction, StepMoment } from '../pulls/steps';
import type { AgentTaskDto, PullRequestDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { usePolled } from '../usePolled';

const NONE: PullStep[] = [];

/** The steps that a task planned for its pull request, read again as soon as a turn ends. */
export function usePlannedSteps(task: AgentTaskDto | null, running: boolean): { steps: PullStep[]; reload: () => Promise<void> } {
  const { value, reload } = usePolled(`${task?.workspaceId} ${task?.id}`, async () => task?.workspaceId == null ? NONE : window.bridge.getTaskSteps(task.workspaceId, task.id));
  useEffect(() => { if (!running) void reload(); }, [running, reload]);
  return { steps: value ?? NONE, reload };
}

const SERVICES: Partial<Record<StepAction['kind'], string>> = { SLACK: 'Slack', TICKET_COMMENT: 'Jira', NEW_TICKET: 'Jira', EMAIL: 'email' };

function facts(steps: PullStep[]): string {
  const services = [...new Set(steps.flatMap(step => SERVICES[step.action.kind] ?? []))];
  const last = services.pop();
  return plural(steps.length, 'step') + (last === undefined ? '' : ` · ${services.length === 0 ? '' : `${services.join(', ')} and `}${last} as you`);
}

/** What a turn planned, under its answer: each step in its exact words, which the user can still change, and later what became of it. */
export function PlannedSteps({ task, pull, steps, onChanged }: { task: AgentTaskDto; pull: PullRequestDto | null; steps: PullStep[]; onChanged: () => Promise<void> }) {
  const state = pull?.state?.toLowerCase();
  const about = { title: pull?.title ?? task.title, address: pull?.htmlUrl ?? '', ended: state === 'merged' || state === 'closed' };
  const name = pull === null ? 'it' : `#${pull.number}`;
  const shared = { workspaceId: task.workspaceId ?? '', about, onChanged };
  return <>
    <Planned {...shared} head={state === 'merged' ? `After ${name} merged` : `When ${name} merges`} steps={steps.filter(step => step.moment === 'MERGED')} moment="MERGED" />
    <Planned {...shared} head="When the pull request opens" steps={steps.filter(step => step.moment === 'OPENED')} moment="OPENED" />
  </>;
}

function Planned({ workspaceId, about, head, moment, steps, onChanged }: { workspaceId: string; about: StepPull; head: string; moment: StepMoment; steps: PullStep[]; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState<string | null>(null);
  const { busy, error, run } = useAsyncAction();
  if (steps.length === 0) return null;
  const Icon = moment === 'MERGED' ? GitMerge : GitPullRequestArrow;
  // What has gone out cannot be undone.
  const waits = steps.every(step => step.state === 'PLANNED' || step.state === 'IDEA');
  const undo = () => run(async () => {
    try { for (const step of steps) await window.bridge.answerPullStep(workspaceId, step.id, step.revision, 'leave-out'); }
    finally { await onChanged(); }
  });
  return <section className="planned-steps" aria-label={head}>
    <header><Icon size={16} aria-hidden="true" /><span>{head}</span><small>{facts(steps)}</small></header>
    {steps.map(step => <StepRow key={step.id} workspaceId={workspaceId} pull={about} tickets={[]} step={step} spelled editing={editing === step.id} onEdit={open => setEditing(open ? step.id : null)} onChanged={onChanged} />)}
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
    {waits && editing === null && <footer>
      <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={() => setEditing(steps[0].id)}>Change</Button>
      <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={() => { void undo(); }}>Undo</Button>
    </footer>}
  </section>;
}
