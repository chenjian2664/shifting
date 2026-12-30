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

// Slate's work navigation: work items with their status and repo marks, the nav that groups them, and where work comes from.
// Ported from the design system's bundle with the same class names and markup.
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEventHandler, type MouseEvent, type ReactNode } from 'react';
import { cn } from 'cn';
import { ArrowRight, ArrowUpRight, Check, Cherry, ChevronDown, CircleCheck, CircleDot, CodeXml, Ellipsis, Eye, FileText, GitCommitHorizontal, GitMerge, GitPullRequest,
  GitPullRequestClosed, GitPullRequestDraft, Hash, Link as LinkIcon, ListFilter, Mail, Reply, Search, SlidersHorizontal, Sparkle, SquareKanban, Ticket, TriangleAlert, User,
  Wrench, X, type LucideIcon } from 'lucide-react';
import { EpicIcon } from './epic-icon';
import { useListMotion, useStillRows } from '../lists';
import { useMenu } from '../useMenu';
import { Button } from './button';
import { useHoverCard } from './hover-card';
import { Spinner } from './spinner';
import './activity.css';
import './work.css';

/**
 * Amber = needs your decision, blue = done and not looked at yet, red = failed and not looked at yet, spinner = an agent at work, ring = only waiting for
 * CI. Work in progress moves and nothing else does, so the ring holds still and fills as checks pass.
 */
export type WorkStatusValue = 'needs-you' | 'unseen' | 'failed' | 'running' | 'waiting';
/** How many checks passed, out of how many: none out of none until one reports. */
export interface WorkChecks { passed: number; total: number }
type PullState = 'open' | 'draft' | 'queued' | 'merged' | 'closed';
type Repo = string | { name: string; avatar?: string };

export interface WorkInput { kind: 'issue' | 'jira' | 'slack' | 'assistant' | 'workitem' | 'pr'; label: string; title?: string; href?: string }

/** One of a pull request's own tasks, drawn as a chip on its meta row: its kind's icon and its status. `title` names it in the chip's tooltip. */
export interface WorkTask { id?: string; kind: 'code' | 'review' | 'fix' | 'reply' | 'investigate' | 'cherry' | 'task'; title: string; status?: WorkStatusValue | null; /** What a waiting task's ring shows. */ checks?: WorkChecks; selected?: boolean; href?: string }

/**
 * A pull request, or a task with no pull request yet, with its own tasks as chips and the work it started indented under it, drawn the same way: a
 * sub-task shows as its pull request once it opens one. An issue, a Jira issue or a commit can stand in a list too, as an item with nothing under it.
 */
export interface WorkItemData {
  id: string; kind: 'pr' | 'task' | 'issue' | 'jira' | 'commit'; state?: PullState; title: string; repo?: Repo; number?: number; author?: string; input?: WorkInput;
  /** A task item's kind, for its icon. */ taskKind?: WorkTask['kind'];
  /** The meta row's last word: where a sub-task came from, or that the work has no pull request yet. */ note?: string;
  status?: WorkStatusValue | null; checks?: WorkChecks; selected?: boolean; href?: string; section?: string; tasks?: WorkTask[]; children?: WorkItemData[];
}

export interface WorkLineageNode {
  kind: 'issue' | 'jira' | 'slack' | 'assistant' | 'workitem' | 'epic' | 'pr' | 'task' | 'person' | 'page' | 'mail' | /** Anything else. */ 'link'; label?: string; title?: string; href?: string;
  /** Opens it inside the app, in place of following `href`. */ onOpen?: () => void;
  /** Of a pull request or an issue; its icon stays neutral until it is known. */ state?: PullState; current?: boolean; initials?: string; preview?: { status?: string; title?: string; body?: string; meta?: string; opens?: string };
}

const RANK: Record<WorkStatusValue, number> = { 'needs-you': 5, failed: 4, unseen: 3, running: 2, waiting: 1 };
const STATUS_LABEL: Record<WorkStatusValue, string> = { 'needs-you': 'Needs your decision', failed: 'Failed, not looked at yet', unseen: 'Done, not looked at yet', running: 'Running', waiting: 'Waiting for CI' };
const labelOf = (status: WorkStatusValue, checks?: WorkChecks) => status === 'waiting' && checks !== undefined && checks.total > 0
  ? `${STATUS_LABEL.waiting}, ${checks.passed} of ${checks.total} passed` : STATUS_LABEL[status];
type Status = WorkStatusValue | null | undefined;
const rankOf = (status: Status) => status ? RANK[status] : 0;
function topStatus(list: Status[]) {
  let best: WorkStatusValue | null = null;
  for (const status of list) if (status && rankOf(status) > rankOf(best)) best = status;
  return best;
}
type Urgent = { status: WorkStatusValue; item: WorkItemData; task?: WorkTask };
/** The most urgent status on an item, and whose it is: the item's own, one of its tasks', or one from the work under it. */
function mostUrgent(item: WorkItemData): Urgent | null {
  let best: Urgent | null = item.status ? { status: item.status, item } : null;
  const under = [...(item.tasks ?? []).map((task): Urgent | null => task.status ? { status: task.status, item, task } : null), ...(item.children ?? []).map(mostUrgent)];
  for (const next of under) if (next !== null && rankOf(next.status) > rankOf(best?.status)) best = next;
  return best;
}
const attentionOf = (item: WorkItemData): WorkStatusValue | null => mostUrgent(item)?.status ?? null;

/** A still ring, filled by the share of checks that passed. */
export function ChecksRing({ passed, total }: WorkChecks) {
  return <svg className="slate-ring" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="6" />
    {passed > 0 && <circle className="slate-ring-passed" cx="8" cy="8" r="6" pathLength="100" strokeDasharray={`${Math.round(100 * passed / total)} 100`} transform="rotate(-90 8 8)" />}
  </svg>;
}

export function WorkStatus({ status, checks, label, className }: { status?: WorkStatusValue | null; checks?: WorkChecks; label?: string; className?: string }) {
  if (!status) return <span className={cn('slate-wstatus', className)} aria-hidden="true" />;
  const text = label ?? labelOf(status, checks);
  return <span className={cn('slate-wstatus', className)} data-status={status} role="img" aria-label={text} title={text}>
    {status === 'running' ? <Spinner /> : status === 'waiting' ? <ChecksRing {...checks ?? { passed: 0, total: 0 }} /> : <i />}
  </span>;
}

const TINTS = ['teal', 'green', 'purple', 'pink', 'gray'];
function hash(text: string) {
  let value = 0;
  for (let index = 0; index < text.length; index++) value = (value * 31 + text.charCodeAt(index)) | 0;
  return Math.abs(value);
}
const repoName = (repo: Repo | undefined) => repo === undefined ? '' : typeof repo === 'string' ? repo : repo.name;
const shortName = (name: string) => name.split('/').pop() ?? '';

/** A repository: a square of its avatar, or of its own letter and tint while there is none that can be drawn. */
export function RepoMark({ repo, name, src, size = 14, decorative = false, className }:
  { repo?: Repo; name?: string; src?: string; size?: number; decorative?: boolean; className?: string }) {
  const [broken, setBroken] = useState<string>();
  const full = repoName(repo) || name || '';
  const image = src ?? (typeof repo === 'object' ? repo.avatar : undefined);
  const shared = { className: cn('slate-repomark', className), 'data-large': size >= 20 || undefined, title: full };
  if (image && image !== broken) return <img {...shared} src={image} alt={decorative ? '' : full} width={size} height={size} style={{ width: size, height: size }}
    aria-hidden={decorative || undefined} onError={() => setBroken(image)} />;
  const a11y = decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': full };
  return <span {...shared} data-tint={TINTS[hash(full) % TINTS.length]} style={{ width: size, height: size, fontSize: Math.round(size * 0.62) }} {...a11y}>
    {shortName(full).charAt(0).toUpperCase()}</span>;
}

const PR: Record<PullState, [LucideIcon, string]> = {
  open: [GitPullRequest, 'success'], draft: [GitPullRequestDraft, 'muted'], queued: [GitPullRequest, 'warning'],
  merged: [GitMerge, 'merged'], closed: [GitPullRequestClosed, 'destructive'],
};
const TASK: Record<WorkTask['kind'], LucideIcon> = { code: CodeXml, review: Eye, fix: Wrench, reply: Reply, investigate: Search, cherry: Cherry, task: CodeXml };
const OTHER: Record<Exclude<WorkItemData['kind'], 'pr'>, [LucideIcon, string]> = {
  task: [CodeXml, 'Task'], issue: [CircleDot, 'Issue'], jira: [Ticket, 'Jira issue'], commit: [GitCommitHorizontal, 'Commit'],
};
/** The icon of each kind of thing that starts work. */
export const WORK_INPUT_ICONS: Partial<Record<WorkLineageNode['kind'], LucideIcon>> = {
  issue: CircleDot, jira: Ticket, slack: Hash, assistant: Sparkle, workitem: SquareKanban, epic: EpicIcon, pr: GitPullRequest, person: User, page: FileText, mail: Mail,
};

type RowLinkProps = { href?: string; onSelect?: () => void; className: string; title?: string; current?: boolean; children: ReactNode; 'aria-describedby'?: string; 'aria-label'?: string;
  'data-id'?: string; 'data-count'?: string;
  'data-current'?: string; onKeyDown?: KeyboardEventHandler<HTMLElement> };

/**
 * A row follows `href` when it has one; otherwise it is a button for `onSelect`, so the app can navigate without anchors. One with neither opens
 * nothing and is only its words.
 */
export function RowLink({ href, onSelect, current = false, ...props }: RowLinkProps) {
  const shared = { ...props, 'aria-current': current ? 'page' as const : undefined };
  if (href === undefined) return onSelect === undefined ? <span {...shared} /> : <button type="button" {...shared} onClick={onSelect} />;
  return <a href={href} {...shared} onClick={onSelect === undefined ? undefined : event => {
    // A page that already took the click, as a task does for its own pull request, keeps it.
    if (event.defaultPrevented) return;
    event.preventDefault();
    onSelect();
  }} />;
}

/** A task of the item's own: hover names it, a click opens it. `count` is how many checks passed, beside the ring where the row has room. */
function TaskChip({ task, count, onSelect }: { task: WorkTask; count?: string; onSelect?: (task: WorkTask) => void }) {
  const Icon = TASK[task.kind];
  const label = [task.title, task.status ? labelOf(task.status, task.checks) : undefined].filter(part => part).join(' · ');
  return <RowLink data-id={task.id} href={task.href} onSelect={onSelect && (() => onSelect(task))} className="slate-wchip" current={task.selected} title={label}
    aria-label={label} data-count={count}><Icon aria-hidden="true" />{task.status && <WorkStatus status={task.status} checks={task.checks} label={label} />}
    {count !== undefined && <span className="slate-wchip-count">{count}</span>}</RowLink>;
}

/** A compact row's status when it is a task's or a sub-task's: a click opens that one, where the row opens the item. */
function UrgentDot({ urgent: { status, item, task }, onSelect, onSelectTask }: { urgent: Urgent; onSelect?: (item: WorkItemData) => void; onSelectTask?: (task: WorkTask) => void }) {
  const { id, title, href, checks } = task ?? item;
  const open = task === undefined ? onSelect && (() => onSelect(item)) : onSelectTask && (() => onSelectTask(task));
  const label = `${title} · ${labelOf(status, checks)}`;
  return <RowLink data-id={id} href={href} onSelect={open} className="slate-wchip slate-witem-dot" title={label} aria-label={label}><WorkStatus status={status} checks={checks}
    label={label} /></RowLink>;
}

/** One pull request or task in the work nav: its own tasks as chips on the meta row, and the work it started indented under it. */
export function WorkItem({ item, density = 'detailed', showRepo = true, nested = false, menuOf, onSelect, onSelectTask, onMore }: {
  item: WorkItemData; density?: 'detailed' | 'compact'; showRepo?: boolean; /** Under another item, where a task with no pull request shows as its branch. */ nested?: boolean;
  onSelect?: (item: WorkItemData) => void; onSelectTask?: (task: WorkTask) => void;
  /** Shows the … button; the app opens its own menu. */ onMore?: (item: WorkItemData, event: MouseEvent<HTMLButtonElement>) => void;
  /** The item whose menu is open, by id. */ menuOf?: string }) {
  const compact = density === 'compact';
  const [Icon, tone]: [LucideIcon, string] = item.kind === 'pr' ? PR[item.state ?? 'open']
    : item.kind === 'task' ? [TASK[item.taskKind ?? 'task'], 'muted'] : [OTHER[item.kind][0], 'muted'];
  const meta: ReactNode[] = [];
  // One part, in which the repository's name gives way to the number.
  if (showRepo && item.repo || item.number !== undefined) {
    meta.push(<span key="r" className="slate-witem-ref">
      {showRepo && item.repo && <span className="slate-witem-repo"><RepoMark repo={item.repo} decorative /><span>{shortName(repoName(item.repo))}</span></span>}
      {item.number !== undefined && <span>#{item.number}</span>}
    </span>);
  }
  if (item.author) meta.push(<span key="a">{item.author}</span>);
  if (item.input) {
    const InputIcon = WORK_INPUT_ICONS[item.input.kind] ?? LinkIcon;
    meta.push(<span key="i" className="slate-witem-input" title={`Started from ${item.input.title || item.input.label}`}><InputIcon /><span>{item.input.label}</span></span>);
  }
  if (item.note) meta.push(<span key="o">{item.note}</span>);
  const chips = compact ? [] : item.tasks ?? [];
  // Two chips leave the row no room for a count.
  const checks = chips.length === 1 && chips[0].status === 'waiting' ? chips[0].checks : undefined;
  const count = checks !== undefined && checks.total > 0 ? `${checks.passed}/${checks.total}` : undefined;
  const children = compact ? [] : item.children ?? [];
  const urgent = compact ? mostUrgent(item) : null;
  const dot = urgent !== null && (urgent.task !== undefined || urgent.item !== item) ? urgent : null;
  // An open task marks its whole row, and its chip says which task it is.
  const marked = item.selected || item.tasks?.some(task => task.selected);
  const running = item.status === 'running' || item.tasks?.some(task => task.status === 'running');
  const menuOpen = menuOf === item.id;
  return <li className="slate-witem" data-id={item.id} data-row={nested ? undefined : item.id} data-density={compact ? 'compact' : 'detailed'} data-selected={marked ? '' : undefined}>
    <div className="slate-witem-row" data-chips={chips.length > 0 ? '' : undefined} data-open={menuOpen ? '' : undefined} style={chips.length > 0 ? { '--chips': chips.length, '--count': count?.length } as CSSProperties : undefined}>
      <RowLink href={item.href} onSelect={onSelect && (() => onSelect(item))} className="slate-witem-main" current={item.selected}>
        <span className="slate-witem-icon" data-tone={tone} role="img" aria-label={item.kind === 'pr' ? `${item.state ?? 'open'} pull request` : OTHER[item.kind][1]}><Icon /></span>
        <span className="slate-witem-body">
          <span className="slate-witem-title">{compact && showRepo && item.repo && <RepoMark repo={item.repo} decorative className="slate-witem-inline-repo" />}
            <span className={cn('slate-witem-text', running && 'slate-shimmer')}>{item.title}</span></span>
          {!compact && <span className="slate-witem-meta">{meta}</span>}
        </span>
        <WorkStatus status={dot === null ? item.status : null} checks={item.checks} />
      </RowLink>
      {dot !== null && <UrgentDot urgent={dot} onSelect={onSelect} onSelectTask={onSelectTask} />}
      {onMore && <button type="button" className="slate-witem-more" aria-label={`More actions for ${item.title}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={event => onMore(item, event)}><Ellipsis /></button>}
      {chips.length > 0 && <span className="slate-wchips">{chips.map((task, index) => <TaskChip key={task.id ?? index} task={task} count={count} onSelect={onSelectTask} />)}</span>}
    </div>
    {children.length > 0 && <ul className="slate-witem-kids" aria-label="Sub-tasks">{children.map(child => <WorkItem key={child.id} item={child} density={density} nested
      menuOf={menuOf} onSelect={onSelect} onSelectTask={onSelectTask} onMore={onMore} />)}</ul>}
  </li>;
}

type Mode = 'sections' | 'repo' | 'attention';
type Density = 'detailed' | 'compact';
const MODES: [Mode, string][] = [['sections', 'Sections'], ['repo', 'Repository'], ['attention', 'Attention']];
const ATTENTION = [['needs-you', 'Needs you'], ['look', 'To look at'], ['running', 'Running'], ['waiting', 'Waiting for CI'], ['rest', 'Everything else']];
const bucket = (status: Status) => status === 'needs-you' ? 'needs-you' : status === 'unseen' || status === 'failed' ? 'look' : status === 'running' || status === 'waiting' ? status : 'rest';
function matches(item: WorkItemData, query: string) {
  if (!query) return true;
  const hay = [item.title, item.number !== undefined ? `#${item.number}` : '', repoName(item.repo), item.author, item.input?.label,
    ...(item.tasks ?? []).map(task => task.title)].join(' ').toLowerCase();
  return hay.includes(query.toLowerCase());
}
type Group = { id: string; title: string; repo?: Repo; items: WorkItemData[] };

/** The left nav's work: a quiet header with filter and view tucked into icons, then groups by the chosen mode. `/` opens the filter. */
export function WorkNav({ items, sections = [], mode: chosenMode, defaultMode = 'sections', onModeChange, density: chosenDensity, defaultDensity = 'detailed', onDensityChange,
  filter, onFilterChange, folded: chosenFolds, onFold, hold, menuOf, onSelect, onSelectTask, onMore, title, ready = true, globalShortcut = true, 'aria-label': label, className, style }: {
    items: WorkItemData[]; sections?: { id: string; title: string }[]; mode?: Mode; defaultMode?: Mode; onModeChange?: (mode: Mode) => void;
    density?: Density; defaultDensity?: Density; onDensityChange?: (density: Density) => void;
    /** Controls the filter's text; the nav then shows `items` as given, so the app filters them its own way. */ filter?: string; onFilterChange?: (filter: string) => void;
    /** The folded groups, by id. */ folded?: readonly string[]; onFold?: (group: string) => void;
    /** True keeps every row in its place, as while a row's menu is open; false lets what the user changed there move them at once. */ hold?: boolean;
    onSelect?: (item: WorkItemData) => void; onSelectTask?: (task: WorkTask) => void;
    /** Shows each item's … button; the app opens its own menu. */ onMore?: (item: WorkItemData, event: MouseEvent<HTMLButtonElement>) => void;
    /** The item whose menu is open, by id. */ menuOf?: string;
    title?: ReactNode; /** False until the items were read: an empty list then says nothing. */ ready?: boolean; /** False keeps `/` to when focus is inside the nav. */ globalShortcut?: boolean; 'aria-label'?: string; className?: string; style?: CSSProperties }) {
  const [ownMode, setOwnMode] = useState(defaultMode);
  const mode = chosenMode ?? ownMode;
  const setMode = (next: Mode) => { setOwnMode(next); onModeChange?.(next); };
  const [ownDensity, setOwnDensity] = useState(defaultDensity);
  const density = chosenDensity ?? ownDensity;
  const setDensity = (next: Density) => { setOwnDensity(next); onDensityChange?.(next); };
  const [viewing, setViewing] = useState(false);
  const viewMenu = useMenu(() => setViewing(false), true);
  const [filtering, setFiltering] = useState(false);
  const [ownQuery, setOwnQuery] = useState('');
  const query = filter ?? ownQuery;
  const setQuery = (next: string) => { setOwnQuery(next); onFilterChange?.(next); };
  const [ownFolds, setOwnFolds] = useState<readonly string[]>([]);
  const folded = chosenFolds ?? ownFolds;
  const fold = (group: string) => { setOwnFolds(folded.includes(group) ? folded.filter(each => each !== group) : [...folded, group]); onFold?.(group); };
  const root = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (!globalShortcut && root.current !== null && !root.current.contains(document.activeElement)) return;
      event.preventDefault();
      setFiltering(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [globalShortcut]);

  const shown = filter === undefined ? items.filter(item => matches(item, query)) : items;
  let groups: Group[];
  if (mode === 'repo') {
    const byRepo = new Map<string, Group>();
    for (const item of shown) {
      const name = repoName(item.repo) || 'No repository';
      const group = byRepo.get(name) ?? { id: `repo:${name}`, title: name, repo: item.repo, items: [] };
      byRepo.set(name, group);
      group.items.push(item);
    }
    groups = [...byRepo.values()];
    for (const group of groups) group.items.sort((a, b) => rankOf(attentionOf(b)) - rankOf(attentionOf(a)));
    groups.sort((a, b) => rankOf(topStatus(b.items.map(attentionOf))) - rankOf(topStatus(a.items.map(attentionOf))) || a.title.localeCompare(b.title));
  } else if (mode === 'attention') {
    groups = ATTENTION.map(([key, name]) => ({ id: `att:${key}`, title: name, items: shown.filter(item => bucket(attentionOf(item)) === key) }));
  } else {
    groups = sections.map(section => ({ id: `sec:${section.id}`, title: section.title, items: shown.filter(item => item.section === section.id) }));
  }
  // Words typed, another way to group and another density are another list, which stands at once.
  const view = [mode, density, query].join('\n');
  const drawn = useStillRows(body, groups.filter(group => group.items.length > 0), { keyOf: item => item.id, view, hold });
  useListMotion(body, view, JSON.stringify(drawn.map(group => [group.id, ...folded.includes(group.id) ? [] : group.items.map(item => item.id)])));

  const close = () => { setQuery(''); setFiltering(false); };
  const choice = (name: string, chosen: boolean, pick: () => void) => <button key={name} type="button" role="menuitemradio" aria-checked={chosen} className="slate-menu__item"
    onClick={() => { setViewing(false); pick(); }}><span className="slate-menu__check">{chosen && <Check aria-hidden="true" />}</span>{name}</button>;
  const viewButton = <>
    <Button variant="ghost" size="icon-sm" aria-label="View options" aria-haspopup="menu" aria-expanded={viewing} onClick={() => setViewing(!viewing)}><SlidersHorizontal /></Button>
    {viewing && <div ref={viewMenu} className="slate-wnav-view slate-menu" data-soft="menu" role="menu" aria-label="View options">
      <div className="slate-menu__heading">Group by</div>
      {MODES.map(([key, name]) => choice(name, mode === key, () => setMode(key)))}
      <hr className="slate-menu__line" />
      <div className="slate-menu__heading">Density</div>
      {choice('Detailed', density === 'detailed', () => setDensity('detailed'))}{choice('Compact', density === 'compact', () => setDensity('compact'))}
    </div>}
  </>;
  const head = filtering
    ? <div className="slate-wnav-head" data-filtering="">
      <label className="slate-wnav-filter"><ListFilter />
        <input autoFocus value={query} placeholder="Filter work" aria-label="Filter work" onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close(); } }} /></label>
      <Button variant="ghost" size="icon-sm" aria-label="Close filter" onClick={close}><X /></Button>
    </div>
    : <div className="slate-wnav-head">
      <span className="slate-wnav-title">{title ?? 'Work'}</span>
      {query !== '' && <span className="slate-wnav-q">“{query}”</span>}
      <span className="slate-wnav-tools">
        <Button variant="ghost" size="icon-sm" aria-label="Filter work (/)" title="Filter (/)" onClick={() => setFiltering(true)}><ListFilter /></Button>
        {viewButton}
      </span>
    </div>;
  return <nav ref={root} aria-label={label ?? 'Work'} data-slot="work-nav" data-mode={mode} data-density={density} className={cn('slate-wnav', className)} style={style}>
    {head}
    <div className="slate-wnav-body" ref={body}>
      {drawn.length > 0 ? drawn.map(group => {
        const isFolded = folded.includes(group.id);
        return <section key={group.id} className="slate-wnav-group" aria-label={group.title}>
          <button type="button" className="slate-wnav-ghead" data-row={group.id} aria-expanded={!isFolded} onClick={() => fold(group.id)}>
            {mode === 'repo' && <RepoMark repo={group.repo} size={16} decorative />}<span className="slate-wnav-gtitle">{group.title}</span>
            <span className="slate-wnav-gcount">{group.items.length}</span><ChevronDown className="slate-wnav-gchev" />
          </button>
          {!isFolded && <ul className="slate-wnav-list">{group.items.map(item => <WorkItem key={item.id} item={item} density={density} showRepo={mode !== 'repo'}
            menuOf={menuOf} onSelect={onSelect} onSelectTask={onSelectTask} onMore={onMore} />)}</ul>}
        </section>;
      }) : ready && <p className="slate-wnav-empty">{query !== '' ? `Nothing matches “${query}”.` : 'No work yet.'}</p>}
    </div>
  </nav>;
}

const KIND_NAME: Record<WorkLineageNode['kind'], string> = {
  issue: 'Issue', jira: 'Jira', slack: 'Slack', assistant: 'Home', workitem: 'Work item', epic: 'Epic', pr: 'Pull request', task: 'Task', person: 'Person', page: 'Page', mail: 'Email', link: 'Link',
};

function iconOf({ kind, state }: Pick<WorkLineageNode, 'kind' | 'state'>): [LucideIcon, string?] {
  if (kind === 'pr' && state !== undefined) return PR[state];
  if (kind === 'issue' && state !== undefined) return state === 'closed' ? [CircleCheck, 'merged'] : [CircleDot, 'success'];
  return [kind === 'task' ? CodeXml : WORK_INPUT_ICONS[kind] ?? LinkIcon];
}

/** The icon of what a chip names, for a line that names it without the chip. */
export function LineageIcon({ node }: { node: Pick<WorkLineageNode, 'kind' | 'state'> }) {
  const [Icon, tone] = iconOf(node);
  return <span className="slate-lin-icon" data-tone={tone}><Icon aria-hidden="true" /></span>;
}

/** A name that is cut keeps the number it ends in. */
function LineageName({ label }: { label: string }) {
  const number = /[#!]\d+$/.exec(label)?.[0] ?? '';
  return <span className="slate-lin-name"><span>{label.slice(0, label.length - number.length)}</span>{number}</span>;
}

/** One thing work came from or led to: a click opens it, and hovering or focusing it shows a preview first. */
export function LineageChip({ node, hereLabel }: { node: WorkLineageNode; hereLabel?: string }) {
  const current = node.current === true;
  const { anchor, show, hide, close } = useHoverCard(250);
  // It opens toward the left when its 300px would run past the window's right edge.
  const open = anchor !== null, side = open && anchor.left + 300 > window.innerWidth - 8 ? 'end' : 'start';
  const id = useId();
  const lead = node.kind === 'person' ? <span className="slate-lin-avatar">{node.initials || (node.label || '?').slice(0, 2)}</span> : <LineageIcon node={node} />;
  const preview = node.preview;
  const opens = node.href !== undefined || node.onOpen !== undefined;
  const chip = <RowLink href={node.href} onSelect={node.onOpen} className="slate-lin-chip" current={current} data-current={current ? '' : undefined}
    aria-describedby={open ? id : undefined} onKeyDown={event => { if (event.key === 'Escape') close(); }}>
    {lead}
    {node.label && (node.title ? <span className="slate-lin-key">{node.label}</span> : <LineageName label={node.label} />)}
    {node.title && <span className="slate-lin-title">{node.title}</span>}
    {current && <span className="slate-lin-here">{hereLabel ?? 'this page'}</span>}
  </RowLink>;
  if (preview === undefined) return chip;
  return <span className="slate-lin-wrap" onMouseEnter={event => show(event.currentTarget)} onMouseLeave={() => hide(120)} onFocus={event => show(event.currentTarget)} onBlur={() => hide(120)}>{chip}
    {open && <div id={id} role="tooltip" className="slate-lin-card" data-soft="popover" data-from={side === 'end' ? 'top right' : 'top left'} data-side={side}>
      <div className="slate-lin-card-head">{lead}<span>{node.title ? node.label : KIND_NAME[node.kind]}</span>
        {preview.status && <span className="slate-lin-card-status">{preview.status}</span>}</div>
      <p className="slate-lin-card-title">{preview.title || node.title || node.label}</p>
      {preview.body && <p className="slate-lin-card-body">{preview.body}</p>}
      {preview.meta && <p className="slate-lin-card-meta">{preview.meta}</p>}
      {(current || opens) && <p className="slate-lin-card-foot">{current ? 'You’re on this page' : preview.opens || 'Click to open'}{!current && <ArrowUpRight />}</p>}
    </div>}
  </span>;
}

/** Where work came from and what it produced: input → work → output, or one line of chips when `variant` is inline. */
export function WorkLineage({ inputs = [], work, outputs = [], variant = 'full', hereLabel, inputLabel, workLabel, outputLabel, 'aria-label': label, className, style }: {
  inputs?: WorkLineageNode[]; work?: WorkLineageNode; outputs?: WorkLineageNode[]; variant?: 'full' | 'inline'; hereLabel?: string; inputLabel?: string; workLabel?: string;
  outputLabel?: string; 'aria-label'?: string; className?: string; style?: CSSProperties }) {
  // A div, not the bundle's <p>: a chip's preview card holds paragraphs of its own.
  if (variant === 'inline') return <div data-slot="work-lineage" data-variant="inline" className={cn('slate-lineage-inline', className)} style={style}>
    {inputs.length > 0 && <span className="slate-lin-label">From</span>}
    {inputs.map((node, index) => <LineageChip key={`i${index}`} node={node} hereLabel={hereLabel} />)}
    {outputs.length > 0 && <span className="slate-lin-label">{inputs.length > 0 ? '· Output' : 'Output'}</span>}
    {outputs.map((node, index) => <LineageChip key={`o${index}`} node={node} hereLabel={hereLabel} />)}
  </div>;
  const cell = (name: string, nodes: WorkLineageNode[], empty: string) => <div className="slate-lin-cell"><span className="slate-lin-label">{name}</span>
    {nodes.length > 0 ? <div className="slate-lin-chips">{nodes.map((node, index) => <LineageChip key={index} node={node} hereLabel={hereLabel} />)}</div>
      : <span className="slate-lin-empty">{empty}</span>}</div>;
  return <div role="group" aria-label={label ?? 'Where this work came from and what it produced'} data-slot="work-lineage" className={cn('slate-lineage', className)} style={style}>
    <div className="slate-lin-grid">
      {cell(inputLabel ?? 'Input', inputs, 'Started here')}<ArrowRight className="slate-lin-arrow" />
      {cell(workLabel ?? 'Work', work === undefined ? [] : [work], '—')}<ArrowRight className="slate-lin-arrow" />
      {cell(outputLabel ?? 'Output', outputs, 'Nothing yet')}
    </div>
  </div>;
}

/**
 * Lineage as one quiet row that opens in place: what work came from as chips, what they led to after arrows, what needs a look, and a fold at its
 * end. Where the row wraps, the label stays with what follows it and each arrow with what stands before it, so none starts a line. `oneLine` never wraps: a chip that does not fit whole is out of
 * sight, and the body has it.
 */
export function LineageRow({ label, chips = [], more, steps = [], warning, fold, open, onOpenChange, oneLine = false, children, className, ...props }: {
  label?: string; chips?: WorkLineageNode[]; /** How many the chips leave out, which a press shows in the body. */ more?: { count: number; title: string };
  /** What they led to, in order. */ steps?: ReactNode[]; warning?: { text: string; title: string };
  /** Its words, or none for its arrow alone, which the title then names. */ fold: { label?: string; icon?: ReactNode; title: string };
  open: boolean; onOpenChange: (open: boolean) => void; oneLine?: boolean; /** What it opens to. */ children: ReactNode; 'aria-label': string; className?: string }) {
  const body = useId();
  const toggle = () => onOpenChange(!open);
  const lead = label !== undefined && <span className="slate-lin-label">{label}</span>;
  const arrow = <ArrowRight className="slate-lin-row-arrow" aria-hidden="true" />;
  return <section data-slot="lineage-row" className={cn('slate-lin-row', className)} {...props}>
    <div className="slate-lin-row-line">
      {/* The keyboard brings a chip that is out of sight into it; once it moves on, the first ones are back. */}
      <div className="slate-lin-row-items" data-one-line={oneLine ? '' : undefined}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.scrollTop = 0; }}>
        {chips.length === 0 && lead}
        {chips.map((node, index) => <span key={index} className="slate-lin-row-item">{index === 0 && lead}<LineageChip node={node} />{index === chips.length - 1 && more === undefined && steps.length > 0 && arrow}</span>)}
        {more !== undefined && <span className="slate-lin-row-item">
          <button type="button" className="slate-lin-row-more" aria-expanded={open} aria-controls={open ? body : undefined} title={more.title} aria-label={more.title} onClick={toggle}>+{more.count}</button>
          {steps.length > 0 && arrow}</span>}
        {steps.map((step, index) => <span key={index} className="slate-lin-row-item"><span className="slate-lin-row-step">{step}</span>{index < steps.length - 1 && arrow}</span>)}
      </div>
      {warning !== undefined && <span className="slate-lin-row-warning" title={warning.title}><TriangleAlert aria-hidden="true" /><span>{warning.text}</span></span>}
      <button type="button" className="slate-lin-row-fold" title={fold.title} aria-label={fold.label === undefined ? fold.title : undefined} aria-expanded={open}
        aria-controls={open ? body : undefined} onClick={toggle}>{fold.icon}{fold.label !== undefined && <span>{fold.label}</span>}<ChevronDown size={14} aria-hidden="true" /></button>
    </div>
    {open && <div id={body} className="slate-lin-row-body">{children}</div>}
  </section>;
}
