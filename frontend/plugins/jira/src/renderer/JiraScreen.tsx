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

import { Failure, Loading, RefreshButton } from '@shifting/ui/slate';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Columns3, List, Search } from 'lucide-react';
import { ago, relativeTime } from '@shifting/ui/relativeTime';
import { Card, Clickable } from '@shifting/ui/cards';
import { jiraIssueLocation, notifyJiraChanged, type JiraIssue, type JiraIssueDetail, type JiraIssuePage } from '../contracts';
import JiraIcon from './JiraIcon';
import { useJiraHost } from './host';
import { GROUP_TONES, JiraAvatar, JiraParent, JiraPriority, JiraTypeIcon, JiraWorkspaceBadge, MenuItem, Popover, StatusPill, message } from './parts';
import { completedGroups, JIRA_WORKFLOW_GROUPS, jiraWorkflowGroup } from './presentation';
import './jira.css';

/** The tickets assigned to one Shifting workspace, whichever site, board or person they are on. */
export default function JiraScreen({ workspace }: { workspace: { id: string; name: string } }) {
  const host = useJiraHost();
  const workspaceId = workspace.id;
  const { IssueActions: JiraIssueActions, Launch: JiraLaunch } = host;
  const [layout, setLayout] = useState<'list' | 'board'>('board');
  const [view, setView] = useState<'current' | 'completed'>('current');
  const [query, setQuery] = useState('');
  // A workflow group, as the board's columns name them; empty shows every status.
  const [status, setStatus] = useState('');
  const [filtering, setFiltering] = useState(false);
  /** Null until they were read once. */
  const [page, setPage] = useState<JiraIssuePage | null>(null);
  /** Why they could not be read, or not again where the viewer asked for that. */
  const [unread, setUnread] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [launch, setLaunch] = useState<{ issue: JiraIssue; onChanged?: (detail: JiraIssueDetail) => void } | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const covered = host.useCovered();
  // A ticket opened over the list may have changed there; what is saved already says so.
  const wasCovered = useRef(covered);

  const generation = useRef(0);
  // A ticket's link opens it over this list.
  useEffect(() => {
    const open = () => { const ticket = host.location(window.location.hash); if (ticket !== null) host.openTicket(ticket); };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, [host]);
  /** Tickets are there, and a read that fails leaves them. */
  const shows = useRef(false);
  /** False when the tickets could not be read. Over those that are there, only a refresh the viewer asked for says so. */
  const reload = useCallback(async (refresh = true, asked = false): Promise<boolean> => {
    const request = ++generation.current;
    const show = (value: JiraIssuePage) => { shows.current = value.issues.length > 0; setPage(value); };
    const tell = (why: string | null) => { if (why === null || asked || !shows.current) setUnread(why); };
    setLoading(true);
    setError(null);
    if (refresh) {
      try {
        const cached = await host.bridge.listWorkspaceJiraIssues(workspaceId, false);
        if (request === generation.current) {
          // Why there was nothing to show says nothing of these.
          if (!shows.current && cached.issues.length > 0) setUnread(null);
          show(cached);
        }
      }
      catch { /* Keep any displayed snapshot if its cache read fails. */ }
    }
    if (request !== generation.current) return true;
    try {
      const value = await host.bridge.listWorkspaceJiraIssues(workspaceId, refresh);
      // A change to a ticket has the list read again meanwhile, in silence, so the refresh that was asked for still says how it went.
      if (request !== generation.current) { if (asked) tell(value.error); return value.error === null; }
      show(value); tell(value.error); notifyJiraChanged();
      return value.error === null;
    }
    catch (cause) { if (asked || request === generation.current) tell(message(cause)); return false; }
    finally { if (request === generation.current) setLoading(false); }
  }, [host.bridge, workspaceId]);
  const activeReload = useRef<typeof reload | null>(reload);
  useLayoutEffect(() => { activeReload.current = reload; return () => { activeReload.current = null; }; }, [reload]);
  useEffect(() => { shows.current = false; setPage(null); setUnread(null); void reload(false); return () => { generation.current += 1; }; }, [reload]);
  useEffect(() => {
    if (wasCovered.current && !covered) void reload(false);
    wasCovered.current = covered;
  }, [covered, reload]);
  useEffect(() => {
    if (covered || launch !== null) return;
    // Slash jumps to search unless someone is typing it.
    const focusSearch = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented || target?.isContentEditable || target?.closest('input, textarea, select')) return;
      event.preventDefault();
      search.current?.focus();
    };
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, [covered, launch]);
  const update = (detail: JiraIssueDetail, refresh = true) => {
    notifyJiraChanged();
    // A mutation can finish after navigation and still hold the previous scope's reload.
    if (activeReload.current !== reload) return;
    setPage(value => value && ({ ...value, issues: value.issues.map(issue => issue.id === detail.issue.id && issue.cloudId === detail.issue.cloudId ? detail.issue : issue) }));
    void reload(refresh);
  };
  const failed = (cause: unknown) => { if (activeReload.current === reload) setError(message(cause)); };
  const toggleEpic = async (issue: JiraIssue) => update(await host.bridge.setJiraEpic(jiraIssueLocation(issue), !issue.isEpic));
  const unlinkTask = async (issue: JiraIssue) => { if (issue.task !== null) update(await host.bridge.unlinkJiraTask(jiraIssueLocation(issue), issue.task.id), false); };
  const chooseView = (next: 'current' | 'completed') => { setView(next); setStatus(''); };
  const open = (issue: JiraIssue) => host.openTicket(jiraIssueLocation(issue));
  const openParent = (issue: JiraIssue) => host.openTicket({ ...jiraIssueLocation(issue), issueId: issue.parent?.id ?? '' });
  const scopedIssues = (page?.issues ?? []).filter(issue => issue.workspace?.id === workspaceId);
  const needle = query.trim().toLowerCase();
  const matching = scopedIssues.filter(issue => (view === 'completed') === (issue.status.category === 'done') && `${issue.key} ${issue.title} ${issue.labels.join(' ')}`.toLowerCase().includes(needle));
  const shown = matching.filter(issue => !status || jiraWorkflowGroup(issue) === status);
  const workflowGroups = [...JIRA_WORKFLOW_GROUPS, ...new Set(scopedIssues.map(jiraWorkflowGroup).filter(value => !JIRA_WORKFLOW_GROUPS.some(group => group === value)))];
  const columns = workflowGroups.map(group => ({ label: group, tone: GROUP_TONES[group] ?? 'other', issues: shown.filter(issue => jiraWorkflowGroup(issue) === group) }));
  const groups = view === 'completed' ? completedGroups(shown).map(group => ({ ...group, tone: 'done' })) : columns.filter(column => column.issues.length > 0);
  const fetchedAt = page?.fetchedAt ?? null;
  const empty = page === null || page.issues.length === 0;
  const tasks = host.useTasks(scopedIssues, fetchedAt);
  const count = `${shown.length} ticket${shown.length === 1 ? '' : 's'} assigned to ${workspace.name}`;
  const card = (issue: JiraIssue, group: string) => {
    const differs = issue.status.name.toLowerCase() !== group.toLowerCase();
    return <Card key={`${issue.cloudId}/${issue.id}`} compact className="jira-card" label={`${issue.key}: ${issue.title}`} onOpen={() => open(issue)}>
      <span className="jira-card__title">{issue.title}</span>
      {(differs || issue.parent !== null || issue.labels.length > 0 || issue.workspace !== null) && <span className="jira-card__chips">
        {differs && <StatusPill status={issue.status} />}
        {issue.parent && <JiraParent parent={issue.parent} onOpen={() => openParent(issue)} />}
        {issue.labels.map(label => <span className="jira-label" key={label}>{label}</span>)}
        <JiraWorkspaceBadge workspace={issue.workspace} />
      </span>}
      {issue.task !== null && <>{tasks[issue.task.id]}</>}
      <span className="jira-card__foot"><JiraTypeIcon type={issue.type} /><span className="card-key">{issue.key}</span><JiraPriority priority={issue.priority} /><span className="jira-spacer" />
        <JiraIssueActions issue={issue} onAssigned={detail => update(detail, false)} onEpic={() => toggleEpic(issue)} onStart={() => setLaunch({ issue })} onUnlink={() => unlinkTask(issue)} onFailed={failed} />
        <JiraAvatar key={issue.assignee?.accountId ?? 'unassigned'} person={issue.assignee} label={`Assignee: ${issue.assignee?.displayName ?? 'Unassigned'}`} /></span>
    </Card>;
  };
  const row = (issue: JiraIssue) => <Clickable key={`${issue.cloudId}/${issue.id}`} className="card-row jira-row" label={`${issue.key}: ${issue.title}`} onOpen={() => open(issue)}>
    <JiraTypeIcon type={issue.type} /><span className="card-key">{issue.key}</span><span className="jira-row__title">{issue.title}</span>
    <span className="jira-row__meta">
      {view === 'current' && <StatusPill status={issue.status} />}
      {issue.parent && <JiraParent parent={issue.parent} onOpen={() => openParent(issue)} />}
      {issue.labels.length > 0 && <span className="jira-label">{issue.labels[0]}</span>}
      {issue.labels.length > 1 && <span className="jira-row__more" title={issue.labels.slice(1).join(', ')}>+{issue.labels.length - 1}</span>}
      <span className="jira-row__when">{view === 'completed'
        ? issue.completedAt !== null && Number.isFinite(Date.parse(issue.completedAt))
          ? <time dateTime={issue.completedAt} title={`Completed ${new Date(issue.completedAt).toLocaleString()}`}>{new Date(issue.completedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time>
          : <span title="Completion date unavailable">—</span>
        : <time dateTime={issue.updatedAt} title={`Updated ${new Date(issue.updatedAt).toLocaleString()}`}>{ago(issue.updatedAt)}</time>}</span>
    </span>
    <JiraAvatar key={issue.assignee?.accountId ?? 'unassigned'} person={issue.assignee} label={`Assignee: ${issue.assignee?.displayName ?? 'Unassigned'}`} />
  </Clickable>;
  return <div className="jira-screen">
    <header className="jira-header">
      <h1><JiraIcon size={16} />Jira</h1>
      <nav data-tabs="page" aria-label="Jira views">
        <button type="button" aria-current={view === 'current' ? 'page' : undefined} onClick={() => chooseView('current')}>Open{view === 'current' && page !== null && <span className="jira-tabs__count">{scopedIssues.filter(issue => issue.status.category !== 'done').length}</span>}</button>
        <button type="button" aria-current={view === 'completed' ? 'page' : undefined} onClick={() => chooseView('completed')}>Completed</button>
      </nav>
      <span className="jira-spacer" />
      <span className="jira-muted jira-header__updated">{loading ? 'Updating…' : fetchedAt === null ? '' : `Updated ${relativeTime(fetchedAt)}`}</span>
      <RefreshButton className="sh-iconbtn" aria-label="Refresh tickets" title="Refresh tickets" onRefresh={() => reload(true, true)} />
    </header>
    <div className="jira-toolbar">
      <span className="jira-muted">Assigned to {workspace.name} · All boards and assignees</span>
      <div className="jira-anchor">
        <button type="button" className="jira-chip-button" aria-haspopup="dialog" aria-expanded={filtering} onClick={() => setFiltering(value => !value)}><span className="jira-chip-button__name">Status</span><span className="jira-chip-button__value">{status || 'All'}</span><ChevronDown size={14} aria-hidden="true" /></button>
        {filtering && <Popover label="Filter status" className="jira-status-filter" onClose={() => setFiltering(false)}>
          {['', ...workflowGroups].map(value => <MenuItem key={value} selected={status === value} onPick={() => { setFiltering(false); setStatus(value); }}>{value || 'All'}</MenuItem>)}
        </Popover>}
      </div>
      <div className="jira-search"><Search size={14} aria-hidden="true" /><input ref={search} type="search" aria-label="Search tickets" placeholder="Search tickets" value={query} onChange={event => setQuery(event.target.value)} /><kbd aria-hidden="true">/</kbd></div>
      <span className="jira-muted jira-count-label">{page !== null && count}</span>
      {view === 'current' && <div className="jira-layout" data-tabs="choice" role="group" aria-label="Ticket layout">
        <button type="button" aria-label="List view" title="List" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><List size={14} /></button>
        <button type="button" aria-label="Board view" title="Board" aria-pressed={layout === 'board'} onClick={() => setLayout('board')}><Columns3 size={14} /></button>
      </div>}
    </div>
    {error && <div className="ws-error jira-error" role="alert">{error}</div>}
    {!empty && unread !== null && <Failure line title="Couldn’t refresh the tickets" why={unread} onRetry={() => reload(true, true)} />}
    <div className="jira-content" aria-busy={loading}>
      {empty && unread !== null ? <Failure title="Couldn’t load the tickets" why={unread} onRetry={() => reload(true, true)} />
        : page === null ? <Loading className="px-5 py-10 text-center">Loading tickets…</Loading> : <>
          {view === 'current' && layout === 'board'
            ? <div className="jira-board">{columns.map(column => <section className="jira-column" key={column.label} aria-label={column.label}>
              <GroupHead label={column.label} tone={column.tone} count={column.issues.length} />
              {column.issues.map(issue => card(issue, column.label))}
              {column.issues.length === 0 && <p className="jira-column__empty">No tickets</p>}
            </section>)}</div>
            : groups.length > 0 && <div className="jira-list">{groups.map(group => <section className="jira-list__group" key={group.label} aria-label={group.label}>
              <GroupHead label={group.label} tone={group.tone} count={group.issues.length} />
              <div className="jira-list__rows">{group.issues.map(row)}</div>
            </section>)}</div>}
          {shown.length === 0 && <div className="jira-empty">No tickets match these filters.</div>}</>}
    </div>
    {launch && <JiraLaunch issue={launch.issue} onChanged={detail => { update(detail, false); launch.onChanged?.(detail); }} onClose={() => setLaunch(null)} />}
  </div>;
}

function GroupHead({ label, tone, count }: { label: string; tone: string; count: number }) {
  return <h2 className="jira-group-head"><span className={`jira-dot is-${tone}`} aria-hidden="true" /><span className="jira-group-head__name">{label}</span><span className="jira-group-head__count">{count}</span></h2>;
}
