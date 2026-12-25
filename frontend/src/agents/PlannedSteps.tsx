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
import { Clock, GitMerge, GitPullRequestArrow } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import type { StepPull } from '../pulls/PullStepForm';
import { setTicketRule, StepRow, TicketRow, useOpenRows } from '../pulls/StepRow';
import type { PullStep, StepAction, StepTicket, TaskSteps } from '../pulls/steps';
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
  const used = new Set([...steps.map(step => SERVICES[step.action.kind]), ...tickets.map(({ kind }) => kind === 'JIRA' ? 'Jira' : undefined)]);
  const services = ['Slack', 'Jira', 'email'].filter(service => used.has(service));
  const last = services.pop();
  return plural(steps.length + tickets.length, 'step') + (last === undefined ? '' : ` · ${services.length === 0 ? '' : `${services.join(', ')} and `}${last} as you`);
}

type Turn = { steps: PullStep[]; tickets: StepTicket[] };

/** What a turn planned, under its answer: each step with all that it writes, which the user can still change, and later what became of it. */
export function PlannedSteps({ task, pull, planned, turnId, onChanged }: { task: AgentTaskDto; pull: PullRequestDto | null; planned: TaskSteps; turnId: string; onChanged: () => Promise<void> }) {
  const state = pull?.state?.toLowerCase();
  const stands = pull === null ? null : state === 'merged' ? 'MERGED' : state === 'closed' ? 'CLOSED' : pull.draft ? 'DRAFT' : 'OPEN';
  const about: StepPull = { title: pull?.title ?? task.title, address: pull?.htmlUrl ?? '', stands, number: pull?.number };
  const name = pull === null ? 'it' : `#${pull.number}`;
  const shared = { workspaceId: task.workspaceId ?? '', about, onChanged };
  const steps = planned.steps.filter(step => step.turnId === turnId);
  const tickets = planned.tickets.filter(each => each.turnId === turnId).map(each => each.ticket);
  // After the merge, now is when it merges.
  const merged = steps.filter(({ moment }) => moment === 'MERGED' || moment === 'NOW' && stands === 'MERGED');
  return <>
    <Planned {...shared} icon={<GitMerge size={16} aria-hidden="true" />} head={stands === 'MERGED' ? `After ${name} merged` : stands === 'CLOSED' ? `${name} closed without a merge` : `When ${name} merges`} steps={merged} tickets={tickets} />
    <Planned {...shared} icon={<GitPullRequestArrow size={16} aria-hidden="true" />} head="When the pull request opens" steps={steps.filter(({ moment }) => moment === 'OPENED')} tickets={NO_TICKETS} />
    <Planned {...shared} icon={<Clock size={16} aria-hidden="true" />} head="Now" steps={steps.filter(step => step.moment === 'NOW' && !merged.includes(step))} tickets={NO_TICKETS} />
  </>;
}

const NO_TICKETS: StepTicket[] = [];

function Planned({ workspaceId, about, icon, head, steps, tickets, onChanged }: Turn & { workspaceId: string; about: StepPull; icon: ReactNode; head: string; onChanged: () => Promise<void> }) {
  const rows = useOpenRows();
  const { busy, error, run } = useAsyncAction();
  const ids = [...tickets.map(({ key }) => key), ...steps.map(({ id }) => id)];
  if (ids.length === 0) return null;
  // What has gone out cannot be undone.
  const waits = about.stands !== 'MERGED' && about.stands !== 'CLOSED' && steps.every(step => step.state === 'PLANNED' || step.state === 'IDEA');
  const undo = () => run(async () => {
    try {
      for (const ticket of tickets) await setTicketRule(workspaceId, about.number, ticket, null, ticket.revision);
      for (const step of steps) await window.bridge.answerPullStep(step.workspaceId, step.id, step.revision, 'leave-out');
    }
    finally { await onChanged(); }
  });
  const row = (id: string) => ({ ...rows.row(id), onChanged, spelled: true });
  return <section className="planned-steps" aria-label={head}>
    <header>{icon}<span>{head}</span><small>{facts({ steps, tickets })}</small></header>
    {tickets.map(ticket => <TicketRow key={ticket.key} {...row(ticket.key)} workspaceId={workspaceId} pull={about} ticket={ticket} />)}
    {steps.map(step => <StepRow key={step.id} {...row(step.id)} pull={about} tickets={tickets} step={step} />)}
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
    {waits && !rows.any && <footer>
      <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={() => rows.row(ids[0]).onEdit(true)}>Change</Button>
      <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={() => { void undo(); }}>Undo</Button>
    </footer>}
  </section>;
}
