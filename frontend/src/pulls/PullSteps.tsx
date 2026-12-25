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
import { Failure, Loading } from '@shifting/ui/slate';
import { CircleCheck, ListChecks, Plus } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { zoomReference } from '../githubReference';
import { ChoiceMenu } from '../home/AttentionList';
import { HISTORY_CHANGED, pullWork } from '../home/timelineEvent';
import type { PullRequestDetailDto, PullRequestDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { usePolled } from '../usePolled';
import { DetailNone, DetailSection, DetailTool } from './DetailSection';
import { keepsWords, newStep, StepForm, stepPull, TicketRuleForm, type StepKind } from './PullStepForm';
import { hasTicketStep, setTicketRule, STEP_ICONS, StepLine, StepRow, ticketDone, TicketRow, useFocusBack, useOpenRows } from './StepRow';
import { sendChoices, type SendChoice } from './sendChoices';
import { ticketWords, type StepAction, type StepTicket } from './steps';

/** What the plus opened: a new step, or the rule of a ticket that has none. */
type Open = { step: StepAction } | { ticket: string };

/**
 * What happens when a pull request merges, and after the merge what became of it: the tickets it closes, the steps that the user or an agent
 * planned, and the tasks that wait for it. Only the user sees it.
 */
export default function PullSteps({ workspaceId, pr, detail }: { workspaceId: string; pr: PullRequestDto; detail: PullRequestDetailDto }) {
  const { number } = detail;
  const pull = stepPull(pr, detail);
  const merged = pull.stands === 'MERGED';
  const { value, error, reload, changed } = usePolled(`${workspaceId} ${number}`, () => window.bridge.getPullSteps(workspaceId, number), `${pull.stands}`);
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
  const plus = useRef<HTMLButtonElement>(null);
  useFocusBack(open !== null, () => plus.current);
  const rows = useOpenRows();
  const { busy: looking, run: look } = useAsyncAction();
  const title = merged ? 'After the merge' : 'When it merges';
  if (value === null) {
    // One that closed may have nothing to show here.
    return pull.stands === 'CLOSED' ? null : <DetailSection title={title} onlyYou>
      {error === null ? <Loading className="pull-details__none p-0">Loading the steps…</Loading> : <Failure line className="px-0" title="Couldn’t load the steps" why={error} onRetry={reload} />}
    </DetailSection>;
  }
  // What went out before the merge had nothing to do with it; the history and the messages have it.
  const steps = value.steps.filter(step => step.moment === 'MERGED' || step.state !== 'DONE' || (detail.mergedAt !== null && Date.parse(step.updatedAt) >= Date.parse(detail.mergedAt)));
  const { waiting } = value;
  const row = (id: string) => ({ ...rows.row(id), onChanged: changed });
  const tickets = value.tickets.filter(hasTicketStep);
  const count = tickets.length + steps.length + waiting.length;
  // Words that the user typed for a merge that never came can still go out.
  if (pull.stands === 'CLOSED' && count === 0 && open === null && !keepsWords(workspaceId, number)) return null;
  const ruled = open !== null && 'ticket' in open ? value.tickets.find(ticket => ticket.key === open.ticket && ticket.closing === null) : undefined;
  const real = steps.filter(step => step.state !== 'IDEA' && step.state !== 'LEFT_OUT');
  const all = tickets.length + real.length;
  const finished = tickets.filter(ticketDone).length + real.filter(step => step.state === 'DONE').length;
  return <DetailSection title={title} onlyYou count={merged && all > 0 ? `${finished}/${all}` : undefined}
    tools={<DetailTool ref={plus} label="Add a step" icon={Plus} pending={looking} aria-haspopup="menu" aria-expanded={menu !== null} onClick={({ currentTarget: tool }) => {
      if (menu !== null) setMenu(null);
      else void look(async () => { const choices = await choicesFor(value.tickets); if (tool.checkVisibility()) setMenu({ anchor: tool.getBoundingClientRect(), choices }); });
    }} />}>
    {tickets.map(ticket => <TicketRow key={ticket.key} {...row(ticket.key)} workspaceId={workspaceId} pull={pull} ticket={ticket} />)}
    {steps.map(step => <StepRow key={step.id} {...row(step.id)} pull={pull} tickets={value.tickets} step={step} />)}
    {waiting.map(task => <StepLine key={task.taskId} icon={<ListChecks aria-hidden="true" />} name={task.title} says="Goes on when it merges"
      onOpen={() => zoomReference({ kind: 'task', workspaceId: task.workspaceId, taskId: task.taskId })} />)}
    {count === 0 && open === null && <DetailNone />}
    {open !== null && 'step' in open && <StepForm key={open.step.kind} workspaceId={workspaceId} pull={pull} tickets={value.tickets} step={null} action={open.step} onClose={() => setOpen(null)}
      onSave={async (moment, action) => { await window.bridge.addPullStep(workspaceId, number, { moment, action }); await changed(); }} />}
    {ruled !== undefined && <TicketRuleForm key={ruled.key} ticket={ruled} onClose={() => setOpen(null)}
      onSave={async (rule, revision) => { try { await setTicketRule(workspaceId, number, ruled, rule, revision); } finally { await changed(); } }} />}
    {menu !== null && <ChoiceMenu anchor={menu.anchor} label="Add a step" options={menu.choices} onPick={({ opens }) => { setMenu(null); setOpen(opens); }} onClose={() => setMenu(null)} />}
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
      opens: { ticket: ticket.key } })),
    ...jira ? [step('NEW_TICKET', 'Create a ticket')] : [],
    ...write('EMAIL'),
    step('TASK', 'Start a task'),
  ];
}
