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
import { CircleCheck, CircleDot, CodeXml, Eye, Plus, Square, X, type LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Button, WorkStatus, WORK_INPUT_ICONS, type WorkStatusValue } from '@shifting/ui/slate';
import { exactTime, plural } from '@shifting/ui/displayText';
import { relativeTime } from '@shifting/ui/relativeTime';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { taskInputs, ticketInput, type WorkInput } from '../agents/lineage';
import { LinkPrInput, RELATION_LINES, sameRelated, type useRelatedPullRequests } from '../agents/RelatedPullRequests';
import { errorMessage } from '../errorMessage';
import { openGitHubReference, parseGitHubReference } from '../githubReference';
import { pullRequestAttentionKey } from '../home/attention';
import { ChoiceMenu } from '../home/AttentionList';
import type { MoreChoice } from '../home/MoreMenu';
import { recordAttentionAction } from '../home/useAttentionVisit';
import type { AgentTaskDto, PullRequestDetailDto, PullRequestDto, PullTicketDto, RelatedPullRequestDto } from '../types';
import { usePolled } from '../usePolled';
import { summarize } from '../workitems/model';
import { DetailSection, DetailTool } from './DetailSection';
import { loadPreview } from './MarkdownBody';
import { PullChecks } from './MergeBox';
import { PullBackport } from './PullBackport';
import type { PullDetailUpdater } from './pullDetail';
import { openEpic, usePullRequestEpic } from './PullRequestEpic';
import { PullRequestStateIcon } from './PullRequestStateIcon';
import { usePullRequestBridge } from './PullRequestWorkspace';
import PullMessages from './PullMessages';
import PullSteps from './PullSteps';
import type { HeaderTab } from './PullRequestViews';
import { usePullPeople } from './PullMetadata';
import { useViewer } from './useViewer';
import '../css/pull-details.css';

/** A task on the pull request: one develops it, one reviews it. */
export type PullTask = {
  kind: 'development' | 'review';
  title: string;
  /** The agent a development task runs with. */
  agent?: string;
  status: WorkStatusValue | null;
  /** When it last did something, or what it found. */
  says: string | null;
  /** How it ended, on a line of its own under its name. */
  end?: ReactNode;
  /** Whether its conversation is open beside the page. */
  open: boolean;
  onOpen: () => void;
  /** Ends the CI repair or watch it has now. */
  stopCi?: { busy: boolean; error: string | null; run: () => void };
};

/** What the page knows about the work around a pull request. */
export type PullWork = {
  tasks: PullTask[];
  /** Tasks that can be started from here. */
  start: (MoreChoice & { title?: string })[];
  /** Why none can be started. */
  notes?: ReactNode;
  /** The task that made the pull request. */
  task: AgentTaskDto | null;
  related: ReturnType<typeof useRelatedPullRequests>;
  onPick: (item: RelatedPullRequestDto) => void;
  /** Opens an issue or a ticket in a tab beside the conversation; without it, each opens as it does elsewhere. */
  onOpenInput?: (input: WorkInput & Required<Pick<WorkInput, 'target'>>) => void;
};

/** At these widths the page keeps enough of it beside the details: 640px of cards, or 1000px of code. */
const ROOM = { reading: 960, code: 1320 };

/**
 * Whether the details show beside a view: on Overview always while they fit, on the other views only once asked for. Without room they lie
 * over the page. A choice lasts until `page` or `view` is another one.
 */
export function usePullDetails(view: HeaderTab | null, page: string) {
  const [columns, setColumns] = useState<HTMLElement | null>(null);
  /** The larger of those widths the page has, 0 for neither. */
  const [width, setWidth] = useState(0);
  const [choice, setChoice] = useState<{ key: string; shown: boolean } | null>(null);
  const key = `${page}\n${view ?? ''}`;
  useLayoutEffect(() => {
    if (columns === null) return;
    const measure = () => Math.max(...Object.values(ROOM).filter(room => columns.clientWidth >= room), 0);
    let has = measure();
    setWidth(has);
    // Before the page is drawn at its new width, or a frame would show them where they don't fit. That draws whatever else waits as well, so only then.
    const sized = new ResizeObserver(() => {
      const now = measure();
      if (now === has) return;
      has = now;
      flushSync(() => setWidth(now));
    });
    sized.observe(columns);
    return () => sized.disconnect();
  }, [columns]);
  const room = width >= (view === 'files' || view === 'changes' || view === 'code' ? ROOM.code : ROOM.reading);
  const shown = choice?.key === key ? choice.shown : room && (view === 'overview' || view === 'backport');
  return { columns: setColumns, shown, over: !room, onToggle: () => setChoice({ key, shown: !shown }), onClose: () => setChoice({ key, shown: false }) };
}

/** A pull request's page, with its details standing beside it or laid over it, where Escape or a press on the page puts them away. */
export function PullColumns({ details, aside, hidden = false, children }: { details: ReturnType<typeof usePullDetails>; aside: ReactNode; hidden?: boolean; children: ReactNode }) {
  const { columns, shown, over, onClose } = details;
  const dismiss = usePopoverDismiss(event => {
    if (event instanceof KeyboardEvent) return onClose();
    // Their own button puts them away with the click that follows. Everything else gets its click first: without them their counts join the
    // page's first line, which can move what was pressed.
    if (event.target instanceof Element && event.target.closest('.work-head__details')) return false;
    const press = new AbortController();
    for (const end of ['pointerup', 'pointercancel']) window.addEventListener(end, () => { press.abort(); window.setTimeout(onClose); }, { signal: press.signal });
    return false;
  });
  return <div className="pull-columns" ref={columns} hidden={hidden}>
    <div className="pull-columns__page">{children}</div>
    {shown && <div className={`pull-columns__aside${over ? ' is-over' : ''}`} ref={over ? dismiss : undefined} data-soft={over ? 'popover' : undefined}>{aside}</div>}
  </div>;
}

/** A pull request's details, beside its page: who reviews it, its checks, its tasks, and what it is linked to. */
export default function PullDetails({ pr, detail, work, contributorsWorkspaceId, workspaceId, onRefresh, onDetailUpdate, onOpenBackport }: {
  pr: PullRequestDto;
  detail: PullRequestDetailDto;
  work: PullWork;
  contributorsWorkspaceId?: string;
  /** The workspace watching the pull request's repository, whose work may name it. */
  workspaceId?: string;
  onRefresh: () => Promise<unknown>;
  onDetailUpdate: PullDetailUpdater;
  /** Shows on the page itself what a copied pull request breaks here. */
  onOpenBackport?: () => void;
}): React.JSX.Element {
  const people = usePullPeople({ detail, contributorsWorkspaceId, onDetailUpdate });
  const viewerLogin = useViewer(true)?.login;
  // Only the user's own pull requests come from their development tasks, so only those can deliver an Epic's work.
  const authored = pr.origin === 'AUTHORED' || (viewerLogin !== undefined && detail.author?.toLowerCase() === viewerLogin.toLowerCase());
  const epic = usePullRequestEpic(authored ? workspaceId : undefined, detail.repo, detail.number);
  const progress = epic === null ? null : summarize({ items: epic.work });
  const { value: tickets } = usePolled(`${workspaceId ?? ''}#${detail.number}`, async opens => workspaceId === undefined ? NO_TICKETS : window.bridge.getPullTicketNews(workspaceId, detail.number, !opens));
  return <aside className="pull-details" aria-label="Details">
    {people.reviewers}
    <PullChecks key={`${detail.repo}#${detail.number}`} pr={pr} detail={detail} onRefresh={onRefresh} />
    <Tasks work={work} page={detail.title} />
    {workspaceId !== undefined && <PullBackport key={`backport:${detail.repo}#${detail.number}`} detail={detail} workspaceId={workspaceId} onOpenList={onOpenBackport} />}
    {people.labels}
    {workspaceId !== undefined && <PullSteps key={`steps:${detail.repo}#${detail.number}`} workspaceId={workspaceId} pr={pr} detail={detail} />}
    <LinkedIssues key={`issues:${detail.repo}#${detail.number}`} detail={detail} url={detail.htmlUrl ?? pr.htmlUrl} task={work.task} tickets={tickets ?? NO_TICKETS} workspaceId={workspaceId} canEdit={detail.viewerCanWrite || authored}
      onOpenInput={work.onOpenInput} onDetailUpdate={onDetailUpdate} />
    {workspaceId !== undefined && <PullMessages key={`messages:${detail.repo}#${detail.number}`} workspaceId={workspaceId} pr={pr} detail={detail} />}
    <LinkedPulls detail={detail} work={work} />
    <DetailSection title="Properties">
      <dl className="pull-details__props">
        <dt>Assignees</dt><dd>{people.assignees}</dd>
        {detail.milestone !== null && <><dt>Milestone</dt><dd>{detail.milestone}</dd></>}
        {epic !== null && <><dt>Epic</dt><dd><button type="button" className="pull-details__value" title={`Open Epic: ${epic.label}`} onClick={() => openEpic(epic)}>
          <span className="pull-details__name">{epic.epic.title}</span>{progress !== null && progress.total > 0 && <small>{progress.finished}/{progress.total}</small>}</button></dd></>}
        {detail.updatedAt !== null && <><dt>Updated</dt><dd><time dateTime={detail.updatedAt} title={exactTime(detail.updatedAt)}>{relativeTime(detail.updatedAt)}</time></dd></>}
      </dl>
    </DetailSection>
    {people.error}
  </aside>;
}

const TASK_ICONS: Record<PullTask['kind'], LucideIcon> = { development: CodeXml, review: Eye };
const TASK_NAMES: Record<PullTask['kind'], string> = { development: 'development task', review: 'review' };

/** The two tasks in the pull request's header, whether or not its details show: each opens its task, or starts one where none works on it. */
export function TaskButtons({ tasks, start }: Pick<PullWork, 'tasks' | 'start'>) {
  return <span className="task-buttons" role="group" aria-label="Tasks">{(['development', 'review'] as const).map(kind => {
    const first = start.find(choice => choice.id === kind);
    // One that is over gives its button to the next; the details still list it.
    const task = tasks.find(candidate => candidate.kind === kind && (first === undefined || candidate.end === undefined));
    const Icon = TASK_ICONS[kind];
    if (task === undefined && first === undefined) return null;
    const label = task === undefined ? first?.label : `Open the ${TASK_NAMES[kind]}`;
    return <Button key={kind} variant="ghost" size="icon-sm" type="button" className="task-buttons__button" aria-label={label} title={first?.title ?? label} aria-pressed={task?.open}
      pending={task === undefined ? first?.pending ?? false : undefined} disabled={task === undefined && first?.disabled} onClick={() => { if (task === undefined) first?.run(); else task.onOpen(); }}>
      <Icon aria-hidden="true" />{task !== undefined && <i className={`task-buttons__mark is-${task.status ?? 'idle'}`} aria-hidden="true" />}
    </Button>;
  })}</span>;
}

/** A task's name on the page of what it works on. One that has the page's own title goes by its agent. */
export const taskName = ({ title, agent }: Pick<PullTask, 'title' | 'agent'>, page: string | null): string => title === page ? agent ?? title : title;

/** The work's tasks, each opening its conversation, or what can be started. `page` is the title of the page they are listed on. */
export function Tasks({ work, page }: { work: Pick<PullWork, 'tasks' | 'start' | 'notes'>; page: string | null }) {
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const { tasks, start, notes } = work;
  return <DetailSection title="Task" none={tasks.length === 0 && start.length === 0 && 'None'} tools={tasks.length > 0 && start.length > 0 && <DetailTool label="Start a task" icon={Plus} aria-haspopup="menu" aria-expanded={menu !== null}
    onClick={event => setMenu(menu === null ? event.currentTarget.getBoundingClientRect() : null)} />}>
    {tasks.map(task => {
      const Icon = TASK_ICONS[task.kind];
      return <div key={task.kind} className="pull-details__task">
        <button type="button" className={`pull-details__row${task.end === undefined ? '' : ' is-tall'}`} aria-current={task.open || undefined} title={task.title} onClick={task.onOpen}>
          {task.status === null ? <Icon className="pull-details__state" aria-hidden="true" /> : <WorkStatus status={task.status} />}
          <span className="pull-details__name">{taskName(task, page)}{task.end}</span>
          {task.end === undefined && task.says !== null && <small>{task.says}</small>}
        </button>
        {task.stopCi !== undefined && <DetailTool label="Stop CI Autofix" icon={Square} className="pull-details__stop" disabled={task.stopCi.busy} onClick={task.stopCi.run} />}
        {task.stopCi?.error != null && <div className="pull-details__error" role="alert">Could not stop CI Autofix. {task.stopCi.error}</div>}
      </div>;
    })}
    {tasks.length === 0 && start.map(choice => <button key={choice.id} type="button" className="pull-details__row" disabled={choice.disabled} aria-busy={choice.pending || undefined} title={choice.hint} onClick={() => choice.run()}>
      <span className="pull-details__state">{choice.icon}</span><span className="pull-details__name">{choice.label}</span></button>)}
    {notes}
    {menu !== null && <ChoiceMenu anchor={menu} label="Start a task" options={start} hint={option => option.hint}
      onPick={option => { setMenu(null); option.run(menu); }} onClose={() => setMenu(null)} />}
  </DetailSection>;
}

type LinkedIssue = WorkInput & { closed?: boolean; ticket?: PullTicketDto };

/** Fixes #12, Closes #3: the issues a description says it closes, as GitHub reads them. */
const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)\b/gi;

export const closedIssues = (body: string | null): number[] => [...new Set([...(body ?? '').matchAll(CLOSES)].map(match => Number(match[1])))];

const NO_TICKETS: PullTicketDto[] = [];

/** What the pull request is for: the issues its description says it closes, then what its task was started from and the other tickets behind it. */
function useLinkedIssues(detail: PullRequestDetailDto, url: string, task: AgentTaskDto | null, tickets: PullTicketDto[], workspaceId: string | undefined): LinkedIssue[] {
  const started = task === null ? [] : taskInputs(task);
  const numbers = closedIssues(detail.body).filter(number => !started.some(input => input.label === `#${number}`));
  const key = numbers.join(' ');
  const [read, setRead] = useState<Partial<Record<number, { title: string; state: string | null }>>>({});
  const href = (number: number) => url.replace(/\/pull\/\d+.*$/, `/issues/${number}`);
  useEffect(() => {
    let live = true;
    for (const number of key === '' ? [] : key.split(' ').map(Number)) {
      const reference = parseGitHubReference(url.replace(/\/pull\/\d+.*$/, `/issues/${number}`));
      // The description's own links to these share the same reads.
      if (reference !== null) void loadPreview(reference).then(preview => {
        if (live && preview?.kind === 'issue') setRead(current => ({ ...current, [number]: { title: preview.issue.title, state: preview.issue.state } }));
      });
    }
    return () => { live = false; };
  }, [key, url]);
  return [
    ...numbers.map(number => ({ kind: 'issue' as const, label: `#${number}`, title: read[number]?.title, closed: read[number]?.state?.toLowerCase() === 'closed',
      target: workspaceId === undefined || read[number] === undefined ? undefined : { kind: 'issue' as const, workspaceId, repo: detail.repo, number },
      onOpen: () => {
        const reference = parseGitHubReference(href(number));
        if (reference !== null) void openGitHubReference(reference);
      } })),
    // A ticket opens with the account that has it now. The one the task was started with may be gone.
    ...started.filter(input => !tickets.some(ticket => isTicket(input, ticket))),
    ...tickets.map(ticket => ({ ...ticketInput(ticket), ticket })),
  ];
}

const isTicket = ({ target }: WorkInput, ticket: PullTicketDto) => target?.kind === 'jira' && target.cloudId === ticket.cloudId && target.issueId === ticket.issueId;

/** Where a ticket stands and how much of it is new. */
function TicketLine({ ticket: { key, status, count } }: { ticket: PullTicketDto }) {
  return <small className="pull-details__ticket"><span>{key} · </span><span>{status}</span>{count > 0 && <span> · {plural(count, 'new comment')}</span>}</small>;
}

/** The issues the pull request closes, with a way to link another. `children` are links of another kind under the same `title`. */
export function LinkedIssues({ detail, url, task, tickets = NO_TICKETS, workspaceId, canEdit, onOpenInput, onDetailUpdate, title = 'Linked issues', children }: {
  workspaceId?: string;
  detail: PullRequestDetailDto;
  url: string;
  task: AgentTaskDto | null;
  /** The Jira tickets behind the pull request, each with how much of it is new. */
  tickets?: PullTicketDto[];
  canEdit: boolean;
  onOpenInput?: PullWork['onOpenInput'];
  onDetailUpdate: PullDetailUpdater;
  title?: string;
  children?: ReactNode;
}) {
  const issues = useLinkedIssues(detail, url, task, tickets, workspaceId);
  const [adding, setAdding] = useState(false);
  const repository = detail.repo.slice(detail.repo.lastIndexOf('/') + 1);
  return <DetailSection title={title} none={issues.length === 0 && !children && 'None'} tools={canEdit && <DetailTool label="Link an issue" icon={Plus} aria-expanded={adding} onClick={() => setAdding(value => !value)} />}>
    {issues.map(issue => {
      const Icon = issue.closed ? CircleCheck : WORK_INPUT_ICONS[issue.kind] ?? CircleDot;
      // Two Jira sites can have the same key.
      const id = issue.target?.kind === 'jira' ? `${issue.target.cloudId}/${issue.target.issueId}` : issue.label;
      return <button key={`${issue.kind}:${id}`} type="button" className="pull-details__row is-tall" title={issue.title ?? issue.label}
        onClick={() => { if (onOpenInput === undefined || issue.target === undefined) issue.onOpen?.(); else onOpenInput({ ...issue, target: issue.target }); }}>
        <Icon className={`pull-details__state is-${issue.kind}${issue.closed ? ' is-closed' : ''}`} aria-hidden="true" />
        <span className="pull-details__name">{issue.title ?? issue.label}{issue.ticket !== undefined ? <TicketLine ticket={issue.ticket} />
          : <small>{issue.kind === 'issue' ? `${repository} ${issue.label}` : issue.label}</small>}</span>
      </button>;
    })}
    {children}
    {adding && <LinkIssueInput detail={detail} onDetailUpdate={onDetailUpdate} onClose={() => setAdding(false)} />}
  </DetailSection>;
}

/** A description with one more line at its end, saying the pull request closes the issue, as GitHub reads it. */
export const closesLine = (body: string | null, issue: number): string => `${(body ?? '').trimEnd()}\n\nCloses #${issue}`.trimStart();

function LinkIssueInput({ detail, onDetailUpdate, onClose }: { detail: PullRequestDetailDto; onDetailUpdate: PullDetailUpdater; onClose: () => void }) {
  const bridge = usePullRequestBridge();
  return <NumberForm label="Issue number" placeholder="Issue number, such as 123" title="Adds “Closes #number” to the description" onClose={onClose} onLink={async number => {
    const body = closesLine(detail.body, number);
    await bridge.updatePrDescription(detail.repo, detail.number, body);
    recordAttentionAction(pullRequestAttentionKey(detail), 'update');
    onDetailUpdate(detail.repo, detail.number, current => ({ ...current, body }));
    onClose();
  }} />;
}

/** Asks for the number of what to link. */
export function NumberForm({ label, placeholder, title, onLink, onClose }: { label: string; placeholder: string; title: string; onLink: (number: number) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const number = Number(/^#?(\d+)$/.exec(text.trim())?.[1] ?? 0);
  const link = async () => {
    setBusy(true);
    setError(null);
    try { await onLink(number); }
    catch (failure) { setError(errorMessage(failure)); setBusy(false); }
  };
  return <form className="pull-details__form" onSubmit={event => { event.preventDefault(); if (number > 0 && !busy) void link(); }}>
    <input autoFocus aria-label={label} placeholder={placeholder} value={text} readOnly={busy} onChange={event => { setText(event.target.value); setError(null); }}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } }} />
    <Button variant="outline" size="sm" type="submit" pending={busy} disabled={number <= 0} title={title}>Link</Button>
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
  </form>;
}

function LinkedPulls({ detail, work }: { detail: PullRequestDetailDto; work: PullWork }) {
  const [adding, setAdding] = useState(false);
  const { items, link, unlink } = work.related;
  const pulls = items.filter(item => item.pullRequest !== null && !sameRelated(item, detail));
  return <DetailSection title="Linked pull requests" none={pulls.length === 0 && 'None'} tools={link !== undefined && <DetailTool label="Link a pull request" icon={Plus} aria-expanded={adding} onClick={() => setAdding(value => !value)} />}>
    {pulls.map(item => item.pullRequest !== null && <div key={`${item.relation}:${item.repo}#${item.pullRequest.number}`} className="pull-details__linked">
      <button type="button" className="pull-details__row is-tall" title={item.pullRequest.title ?? undefined} onClick={() => work.onPick(item)}>
        <PullRequestStateIcon pullRequest={{ state: item.pullRequest.state.toLowerCase(), draft: item.pullRequest.draft }} size={16} className="pull-details__state" />
        <span className="pull-details__name">{item.pullRequest.title}
          <small>{item.repo.slice(item.repo.lastIndexOf('/') + 1)} #{item.pullRequest.number} · {(RELATION_LINES[item.relation] || 'Same task').toLowerCase()}</small></span>
      </button>
      {item.relation === 'LINKED' && unlink !== undefined && <button type="button" className="pull-details__again" title="Unlink from this task (Shifting only)"
        aria-label={`Unlink #${item.pullRequest.number}`} onClick={() => unlink(item)}><X aria-hidden="true" /></button>}
    </div>)}
    {adding && link !== undefined && <LinkPrInput items={items} onLink={link} onClose={() => setAdding(false)} />}
  </DetailSection>;
}
