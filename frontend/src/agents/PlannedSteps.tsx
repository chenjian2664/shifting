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
import { StepRow, TicketRow } from '../pulls/StepRow';
import type { PullStep, StepAction, StepMoment, StepTicket, TaskSteps } from '../pulls/steps';
import type { AgentTaskDto, PullRequestDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { usePolled } from '../usePolled';

const NONE: TaskSteps = { steps: [], tickets: [] };

/** What a task planned for its pull request, read again as soon as a turn ends. */
export function usePlannedSteps(task: AgentTaskDto | null, running: boolean): { planned: TaskSteps; changed: () => Promise<void> } {
  const { value, reload, changed } = usePolled(`${task?.workspaceId} ${task?.id}`, async () => task?.workspaceId == null ? NONE : window.bridge.getTaskSteps(task.workspaceId, task.id));
  useEffect(() => { if (!running) void reload(); }, [running, reload]);
  return { planned: value ?? NONE, changed };
}

const SERVICES: Partial<Record<StepAction['kind'], string>> = { SLACK: 'Slack', TICKET_COMMENT: 'Jira', NEW_TICKET: 'Jira', EMAIL: 'email' };

function facts({ steps, tickets }: Turn): string {
  const services = [...new Set([...tickets.flatMap(({ kind }) => kind === 'JIRA' ? ['Jira'] : []), ...steps.flatMap(step => SERVICES[step.action.kind] ?? [])])].sort().reverse();
  const last = services.pop();
  return plural(steps.length + tickets.length, 'step') + (last === undefined ? '' : ` · ${services.length === 0 ? '' : `${services.join(', ')} and `}${last} as you`);
}

type Turn = { steps: PullStep[]; tickets: StepTicket[] };

/** What a turn planned, under its answer: each step in its exact words, which the user can still change, and later what became of it. */
export function PlannedSteps({ task, pull, planned, turnId, onChanged }: { task: AgentTaskDto; pull: PullRequestDto | null; planned: TaskSteps; turnId: string; onChanged: () => Promise<void> }) {
  const state = pull?.state?.toLowerCase();
  const about = { title: pull?.title ?? task.title, address: pull?.htmlUrl ?? '', ended: state === 'merged' || state === 'closed', number: pull?.number };
  const name = pull === null ? 'it' : `#${pull.number}`;
  const shared = { workspaceId: task.workspaceId ?? '', about, onChanged };
  const steps = planned.steps.filter(step => step.turnId === turnId);
  const tickets = planned.tickets.filter(each => each.turnId === turnId).map(each => each.ticket);
  return <>
    <Planned {...shared} head={state === 'merged' ? `After ${name} merged` : `When ${name} merges`} steps={steps.filter(step => step.moment === 'MERGED')} tickets={tickets} moment="MERGED" />
    <Planned {...shared} head="When the pull request opens" steps={steps.filter(step => step.moment === 'OPENED')} tickets={NO_TICKETS} moment="OPENED" />
  </>;
}

const NO_TICKETS: StepTicket[] = [];

function Planned({ workspaceId, about, head, moment, steps, tickets, onChanged }: Turn & { workspaceId: string; about: StepPull; head: string; moment: StepMoment; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState<string | null>(null);
  const { busy, error, run } = useAsyncAction();
  const ids = [...tickets.map(({ key }) => key), ...steps.map(({ id }) => id)];
  if (ids.length === 0) return null;
  const Icon = moment === 'MERGED' ? GitMerge : GitPullRequestArrow;
  // What has gone out cannot be undone.
  const waits = !about.ended && steps.every(step => step.state === 'PLANNED' || step.state === 'IDEA');
  const undo = () => run(async () => {
    try {
      for (const ticket of tickets) await window.bridge.setWorkItemCloseRule(workspaceId, ticket.workItemId ?? '', ticket.revision, null);
      for (const step of steps) await window.bridge.answerPullStep(workspaceId, step.id, step.revision, 'leave-out');
    }
    finally { await onChanged(); }
  });
  const row = (id: string) => ({ workspaceId, onChanged, editing: editing === id, onEdit: (open: boolean) => setEditing(open ? id : null) });
  return <section className="planned-steps" aria-label={head}>
    <header><Icon size={16} aria-hidden="true" /><span>{head}</span><small>{facts({ steps, tickets })}</small></header>
    {tickets.map(ticket => <TicketRow key={ticket.key} {...row(ticket.key)} number={about.number ?? null} ended={about.ended} ticket={ticket} />)}
    {steps.map(step => <StepRow key={step.id} {...row(step.id)} pull={about} tickets={tickets} step={step} spelled />)}
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
    {waits && editing === null && <footer>
      <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={() => setEditing(ids[0])}>Change</Button>
      <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={() => { void undo(); }}>Undo</Button>
    </footer>}
  </section>;
}
