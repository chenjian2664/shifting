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
import { Button, WaitButton } from '@shifting/ui/slate';
import { pressedAway } from '@shifting/ui/usePopoverDismiss';
import { Clock, GitMerge, GitPullRequestArrow } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useTold } from '../pulls/PullStepForm';
import { changing, once, setTicketRule, StepRow, TicketRow, useOpenRows } from '../pulls/StepRow';
import type { PullStep, RuledTicket, StepAction, StepPull, StepTicket, TaskSteps } from '../pulls/steps';
import type { AgentTaskDto } from '../types';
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

function facts({ steps, ruled }: Turn): string {
  const used = new Set([...steps.map(step => SERVICES[step.action.kind]), ...ruled.map(({ ticket }) => ticket.kind === 'JIRA' ? 'Jira' : undefined)]);
  const services = ['Slack', 'Jira', 'email'].filter(service => used.has(service));
  const last = services.pop();
  return plural(steps.length + ruled.length, 'step') + (last === undefined ? '' : ` · ${services.length === 0 ? '' : `${services.join(', ')} and `}${last} as you`);
}

type Turn = { steps: PullStep[]; ruled: RuledTicket[] };

/** When a pull request merges, or what became of it. */
function mergeOf({ stands, number }: StepPull): string {
  const name = number === undefined ? 'it' : `#${number}`;
  return stands === 'MERGED' ? `After ${name} merged` : stands === 'CLOSED' ? `${name} closed without a merge` : `When ${name} merges`;
}

/** What a turn planned, under its answer: each step with all that it writes, which the user can still change, and later what became of it. */
export function PlannedSteps({ task, planned, turnId, onChanged }: { task: AgentTaskDto; planned: TaskSteps; turnId: string; onChanged: () => Promise<void> }) {
  const steps = planned.steps.filter(step => step.turnId === turnId);
  const ruled = planned.tickets.filter(each => each.turnId === turnId);
  const of = (pull: StepPull | null | undefined): StepPull => pull ?? { title: task.title, address: '', stands: null };
  // The task may go on with another pull request by now, and what it planned keeps its own.
  const about = of([...steps, ...ruled].find(({ pull }) => pull !== null)?.pull);
  // Only a ticket goes on to the next one when that closes without a merge.
  const later = about.stands === 'CLOSED' ? ruled.filter(({ pull }) => pull?.number !== about.number) : [];
  const next = of(later[0]?.pull);
  const shared = { workspaceId: task.workspaceId ?? '', about, onChanged };
  // After the merge, now is when it merges.
  const merged = steps.filter(({ moment }) => moment === 'MERGED' || moment === 'NOW' && about.stands === 'MERGED');
  return <>
    <Planned {...shared} icon={<GitMerge size={16} aria-hidden="true" />} head={mergeOf(about)} steps={merged} ruled={ruled.filter(each => !later.includes(each))} />
    <Planned {...shared} about={next} icon={<GitMerge size={16} aria-hidden="true" />} head={mergeOf(next)} steps={[]} ruled={later} />
    <Planned {...shared} icon={<GitPullRequestArrow size={16} aria-hidden="true" />} head="When the pull request opens" steps={steps.filter(({ moment }) => moment === 'OPENED')} ruled={[]} />
    <Planned {...shared} icon={<Clock size={16} aria-hidden="true" />} head="Now" steps={steps.filter(step => step.moment === 'NOW' && !merged.includes(step))} ruled={[]} />
  </>;
}

function Planned({ workspaceId, about, icon, head, steps, ruled, onChanged }: Turn & { workspaceId: string; about: StepPull; icon: ReactNode; head: string; onChanged: () => Promise<void> }) {
  const rows = useOpenRows();
  const { busy, error, run } = useAsyncAction();
  const part = useRef<HTMLElement>(null), told = useTold(part);
  const tickets: StepTicket[] = ruled.map(({ ticket }) => ticket);
  const ids = [...tickets.map(({ key }) => key), ...steps.map(({ id }) => id)];
  if (ids.length === 0) return null;
  // What has gone out cannot be undone, and what the user had chosen for a ticket before would not come back.
  const waits = about.stands !== 'MERGED' && about.stands !== 'CLOSED' && steps.every(step => step.state === 'PLANNED' || step.state === 'IDEA');
  const undo = () => run(() => changing(async () => {
    for (const ticket of tickets) await setTicketRule(workspaceId, about.number, ticket, null, ticket.revision);
    for (const step of steps) await window.bridge.answerPullStep(step.workspaceId, step.id, step.revision, 'leave-out');
  }, onChanged).catch(told('Couldn’t undo all of it.')));
  const row = (id: string) => ({ ...rows.row(id), onChanged, spelled: true, off: busy });
  return <section ref={part} className="planned-steps" aria-label={head}>
    <header>{icon}<span>{head}</span><small>{facts({ steps, ruled })}</small></header>
    {tickets.map(ticket => <TicketRow key={ticket.key} {...row(ticket.key)} workspaceId={workspaceId} pull={about} ticket={ticket} />)}
    {steps.map(step => <StepRow key={step.id} {...row(step.id)} pull={about} tickets={tickets} step={step} />)}
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
    {waits && !rows.any && <footer>
      <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={() => { pressedAway(); rows.row(ids[0]).onEdit(true); }}>Change</Button>
      {ruled.every(({ first }) => first) && <WaitButton variant="ghost" size="sm" busy={busy} onClickCapture={once} onClick={undo}>Undo</WaitButton>}
    </footer>}
  </section>;
}
