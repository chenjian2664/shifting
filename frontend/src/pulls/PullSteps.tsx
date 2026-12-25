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
import { CircleCheck, ListChecks, Plus } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { zoomReference } from '../githubReference';
import { ChoiceMenu } from '../home/AttentionList';
import { HISTORY_CHANGED, pullWork } from '../home/timelineEvent';
import type { PullRequestDetailDto, PullRequestDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { usePolled } from '../usePolled';
import { DetailNone, DetailSection, DetailTool } from './DetailSection';
import { displayState } from './PullRequestHeader';
import { newStep, StepForm, type StepKind } from './PullStepForm';
import { hasTicketStep, STEP_ICONS, StepLine, StepRow, ticketDone, TicketRow } from './StepRow';
import { sendChoices, type SendChoice } from './sendChoices';
import { ticketWords, type StepAction, type StepTicket } from './steps';

/** What is open to write in: a new step, or the step or ticket with this id. */
type Open = { step: StepAction } | { id: string };

/**
 * What happens when a pull request merges, and after the merge what became of it: the tickets it closes, the steps that the user or an agent
 * planned, and the tasks that wait for it. Only the user sees it.
 */
export default function PullSteps({ workspaceId, pr, detail }: { workspaceId: string; pr: PullRequestDto; detail: PullRequestDetailDto }) {
  const { number } = detail;
  const state = displayState(pr, detail);
  const pull = { title: detail.title ?? pr.title ?? '', address: detail.htmlUrl ?? pr.htmlUrl ?? '', ended: state === 'Merged' || state === 'Closed', number };
  const { value, changed } = usePolled(`${workspaceId} ${number} ${state}`, () => window.bridge.getPullSteps(workspaceId, number));
  // What ended by itself while the page is open stands in its history, too.
  const ended = value === null ? null : value.tickets.filter(ticketDone).length + value.steps.filter(step => step.state === 'DONE').length;
  const before = useRef(ended);
  useEffect(() => {
    if (before.current !== null && ended !== null && ended > before.current) {
      window.dispatchEvent(new CustomEvent(HISTORY_CHANGED, { detail: new Set([pullWork(workspaceId, detail.repo, number)]) }));
    }
    before.current = ended;
  }, [ended, workspaceId, detail.repo, number]);
  const [menu, setMenu] = useState<{ anchor: DOMRect; choices: Choice[] } | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const { busy, error, setError, run } = useAsyncAction();
  if (value === null) return null;
  // What went out before the merge had nothing to do with it; the history and the messages have it.
  const steps = value.steps.filter(step => step.moment !== 'NOW' || step.state !== 'DONE' || (detail.mergedAt !== null && Date.parse(step.updatedAt) >= Date.parse(detail.mergedAt)));
  const { waiting } = value;
  const change = (next: Open | null) => { setError(null); setOpen(next); };
  const row = (id: string) => ({ workspaceId, onChanged: changed, editing: open !== null && 'id' in open && open.id === id, onEdit: (editing: boolean) => change(editing ? { id } : null) });
  const tickets = value.tickets.filter(ticket => hasTicketStep(ticket) || row(ticket.key).editing);
  const count = tickets.length + steps.length + waiting.length;
  if (state === 'Closed' && count === 0) return null;
  const real = steps.filter(step => step.state !== 'IDEA' && step.state !== 'LEFT_OUT');
  const all = tickets.length + real.length;
  const finished = tickets.filter(ticketDone).length + real.filter(step => step.state === 'DONE').length;
  return <DetailSection title={state === 'Merged' ? 'After the merge' : 'When it merges'} onlyYou count={state === 'Merged' && all > 0 ? `${finished}/${all}` : undefined}
    tools={<DetailTool label="Add a step" icon={Plus} aria-haspopup="menu" aria-expanded={menu !== null} onClick={event => {
      const anchor = event.currentTarget.getBoundingClientRect();
      void choicesFor(value.tickets).then(choices => setMenu({ anchor, choices }));
    }} />}>
    {tickets.map(ticket => <TicketRow key={ticket.key} {...row(ticket.key)} number={number} ended={pull.ended} ticket={ticket} />)}
    {steps.map(step => <StepRow key={step.id} {...row(step.id)} pull={pull} tickets={value.tickets} step={step} />)}
    {waiting.map(task => <StepLine key={task.taskId} icon={<ListChecks aria-hidden="true" />} name={task.title} says="Goes on when it merges"
      onOpen={() => zoomReference({ kind: 'task', workspaceId: task.workspaceId, taskId: task.taskId })} />)}
    {count === 0 && open === null && <DetailNone />}
    {open !== null && 'step' in open && <StepForm key={open.step.kind} workspaceId={workspaceId} pull={pull} tickets={value.tickets} step={null} action={open.step} busy={busy} error={error} onCancel={() => change(null)}
      onSave={(moment, action) => { void run(async () => { await window.bridge.addPullStep(workspaceId, number, { moment, action }); await changed(); change(null); }); }} />}
    {menu !== null && <ChoiceMenu anchor={menu.anchor} label="Add a step" options={menu.choices} onPick={({ opens }) => { setMenu(null); change(opens); }} onClose={() => setMenu(null)} />}
  </DetailSection>;
}

type Choice = { id: string; label: string; icon: ReactNode; opens: Open };

/** What can be added here: only what the user is signed in to. */
async function choicesFor(tickets: StepTicket[]): Promise<Choice[]> {
  const [send, jira] = await Promise.all([
    sendChoices(), window.bridge.listJiraConnections().then(found => found.some(connection => connection.state === 'connected' && connection.sites.length > 0), () => false),
  ]);
  const inJira = jira ? tickets.filter(ticket => ticket.kind === 'JIRA') : [];
  const step = (kind: StepKind, label: string): Choice => ({ id: kind, label, icon: STEP_ICONS[kind], opens: { step: newStep(kind, tickets) } });
  const write = (kind: SendChoice['kind']) => send.filter(choice => choice.kind === kind).map(({ label }) => step(kind, label));
  return [
    ...write('SLACK'),
    ...inJira.length > 0 ? [step('TICKET_COMMENT', inJira.length === 1 ? `Comment on ${inJira[0].label}` : 'Comment on a ticket')] : [],
    ...tickets.filter(ticket => ticket.closing === null).map(ticket => ({ id: ticket.key, label: ticketWords(ticket, { status: null, comment: false }), icon: <CircleCheck aria-hidden="true" />,
      opens: { id: ticket.key } })),
    ...jira ? [step('NEW_TICKET', 'Create a ticket')] : [],
    ...write('EMAIL'),
    step('TASK', 'Start a task'),
  ];
}
