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

import { exactTime } from '@shifting/ui/displayText';
import { Button, EpicIcon, Failure, Loading, WaitButton } from '@shifting/ui/slate';
import { useUsedName } from '../lastUsed';
import { useAsyncAction } from '../useAsyncAction';
import { useAgentAvailability } from '../agents/availability';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ChevronRight, CircleCheck, CircleDot, CircleDotDashed, CircleSlash, CircleX, CodeXml, ExternalLink, Link2, LockKeyhole, Pencil, Play, Plus,
  RotateCcw, Upload, X } from 'lucide-react';
import { LocalBadge, Pill, SourceIcon } from '../cards/Card';
import type { WorkspaceDto } from '../types';
import { type CompletionRule, type WorkItemDto, type WorkItemKind, type WorkItemPriority, type GoalItemDto, type Publication, type UnifiedWorkItem } from './contracts';
import { GOAL_SOURCES, KIND_LABELS, WORK_STATES, isOpen, summarize, tasksOf, waitingOn } from './model';
import { GOALS_CHANGED } from './changes';
import { zoomReference } from '../githubReference';
import RepoCrumb from '../RepoCrumb';
import { repoShort } from '../reviews/model';
import StatusMenu, { type StatusChoice } from '../StatusMenu';
import { ChoiceFact, EpicFact, ParentFact } from '../WorkFacts';
import WorkHeader, { useHeading, type WorkChoice } from '../WorkHeader';
import MarkdownBody from '../pulls/MarkdownBody';
import { useProviderName } from '../pulls/PullRequestWorkspace';
import { useLoaded } from '../settings/saves';
import { relativeTime } from '@shifting/ui/relativeTime';
import { SavedSelect } from '@shifting/ui/settings';
import { epicWork, localEpicId, startEpicWork, useEpicGoals, useEpicLend } from '../workspaces/epics';
import { EpicTabs, workProgress } from '../workspaces/EpicTabs';
import { EpicWork } from '../workspaces/EpicView';
import { useUnmarkEpic } from '../workspaces/useUnmarkEpic';
import { StartItemDialog } from '../agents/StartItemDialog';
import { IssueStartDialog } from '../workspaces/WorkspaceIssuesScreen';
import WorkItemContextLinks from './WorkItemContextLinks';
import { CloseRuleCard, LinkedWork } from './LinkedWork';
import { openGoalItem } from './open';
import { errorMessage } from '../errorMessage';
import '../css/issues.css';
import '../css/epic-view.css';
import './workitems.css';

/** A work item kept on this Mac; one pushed as an issue or to Jira stays here, linked to its remote copy. */
type LocalItem = UnifiedWorkItem & { work: WorkItemDto };
/** An Epic as a work item names it: its key, and its key and title together. */
type EpicName = { id: string; label: string; title: string };

const RULE: Record<CompletionRule, string> = { MERGED_DELIVERY: 'merged', ACCEPTED_RESULT: 'accepted' };
const PRIORITY: Record<WorkItemPriority, string> = { HIGH: 'High', NORMAL: 'Normal', LOW: 'Low' };
const STATE_MARKS = { PLANNED: CircleDot, WORKING: CircleDotDashed, DONE: CircleCheck, DROPPED: CircleSlash };
const stateChoice = (state: WorkItemDto['state']): StatusChoice => {
  const Mark = STATE_MARKS[state];
  return { id: state, label: WORK_STATES[state], icon: <Mark size={16} aria-hidden="true" />, tone: state === 'DONE' ? 'merged' : 'draft' };
};
const OPEN_AGAIN: StatusChoice = { id: 'REOPEN', label: 'Open again', icon: <CircleDot size={16} aria-hidden="true" />, tone: 'draft' };
/** What the status button offers: open work is done or closed, and what is over opens again. */
const stateChoices = (state: WorkItemDto['state']): StatusChoice[] => [stateChoice(state),
  ...state === 'DONE' ? [OPEN_AGAIN] : state === 'DROPPED' ? [stateChoice('DONE'), OPEN_AGAIN] : [stateChoice('DONE'), stateChoice('DROPPED')]];
const LINK_KIND: Record<GoalItemDto['kind'], string> = { ISSUE: 'Issue', JIRA: 'Jira ticket', TASK: 'Agent task', PULL_REQUEST: 'Pull request' };
const ONLY_HERE = 'Only on this Mac. An agent can still deliver a pull request for it.';
const CLOSED_BY_USER = 'Closed by the user';
const FINISHED_BY_USER = 'Marked finished by user';
const REOPENED_BY_USER = 'Reopened by the user';
/** What each history action says and the icon it shows; any other action is named as recorded. */
const EVENTS: Record<string, [string, typeof Plus]> = {
  CREATED: ['Created this work item', Plus],
  EDIT: ['Edited title and context', Pencil],
  DROP: ['Closed this', CircleX],
  REOPEN: ['Opened this again', RotateCcw],
  BEGIN: ['Started work', Play],
  ACCEPT: ['Marked this done', CircleCheck],
  FINISH: ['Marked this done', CircleCheck],
  DELIVERED: ['Done on merge', CircleCheck],
  PUBLISHED: ['Pushed this to remote', Upload],
  LINKED: ['Linked', Link2],
  UNLINKED: ['Unlinked', Link2],
  CONTEXT_UPDATED: ['Updated context links', Link2],
};
/** Actions that keep the work's whole text as it was then: their line opens to it. */
const KEEPS_TEXT = ['CREATED', 'EDIT', 'ACCEPT'];
/** Actions whose detail is the reason someone gave, which says nothing without what was done. */
const GIVES_REASON = ['DROP', 'REOPEN'];
const remoteOf = (work: WorkItemDto) => work.links.find(link => link.kind === 'ISSUE' || link.kind === 'JIRA');
/** The attempt under way; another starts only once it ends. */
const taskOf = (work: WorkItemDto) => tasksOf(work).findLast(link => link.state !== 'ENDED');

/** One local work item's detail: its context, linked work, close rule, history and actions. */
export function LocalWorkItems({ workspace, zoomedItemId, headerAction }: { workspace: WorkspaceDto; zoomedItemId: string; headerAction?: ReactNode }) {
  const [read, setRead] = useState<UnifiedWorkItem[] | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const items = read ?? [];
  const [publishing, setPublishing] = useState(false);
  const lend = useEpicLend(workspace.id);
  const [issueTitles, setIssueTitles] = useState<ReadonlyMap<string, string>>(new Map());
  const reload = useCallback(async () => setRead(await window.bridge.listUnifiedWorkItems(workspace.id, true)), [workspace.id]);
  const load = useCallback(() => reload().catch((cause: unknown) => setUnread(errorMessage(cause))), [reload]);
  useEffect(() => {
    // An Epic's Work tab can change this work from a layer over the page.
    const changed = (event: Event) => { if ((event as CustomEvent<string>).detail === workspace.id) void load(); };
    void load();
    window.addEventListener(GOALS_CHANGED, changed);
    return () => window.removeEventListener(GOALS_CHANGED, changed);
  }, [workspace.id, load]);
  const local = items.filter((value): value is LocalItem => value.work !== null);
  const all = local.map(value => value.work);
  const epicName = (id: string): EpicName => {
    const source = items.find(value => value.id === (id.startsWith('LOCAL:') ? id.slice(6) : id));
    const label = source?.reference?.label;
    const title = source?.title || lend.epicTitles.get(id) || issueTitles.get(id);
    return { id, label: label ? `Epic ${label}` : 'Epic', title: [label, title].filter(Boolean).join(' ') || 'Epic' };
  };
  const item = local.find(value => value.id === zoomedItemId);
  // The issue cache may not hold an Epic's issue, which the catalog then names by number only; the provider names it for the open work item.
  const epicId = item?.work.epicId ?? null;
  const unnamedEpic = items.find(value => value.id === epicId && value.title === '' && value.reference?.kind === 'ISSUE')?.reference?.key ?? null;
  const epicNamed = epicId !== null && (lend.epicTitles.has(epicId) || issueTitles.has(epicId));
  useEffect(() => {
    if (epicId === null || unnamedEpic === null || epicNamed) return;
    let active = true;
    const [repository, number] = unnamedEpic.split('#');
    const [owner, repo] = repository.split('/');
    window.bridge.fetchGitHubIssuePreview(owner, repo, Number(number))
      .then(issue => { if (active) setIssueTitles(current => new Map(current).set(epicId, issue.title)); }, (): void => undefined);
    return () => { active = false; };
  }, [epicId, unnamedEpic, epicNamed]);
  const viewTask = (value: LocalItem) => { const task = taskOf(value.work); if (task) zoomReference({ kind: 'task', workspaceId: workspace.id, taskId: task.key }); };
  return <div className="pulls-page issues-page work-items">
    <section className="pull-detail issues-detail" aria-label="Work item details" style={{ width: '100%' }}>
      {item ? <WorkItemDetail key={item.id} workspace={workspace} item={item} all={all} catalog={items} epic={item.work.epicId ? epicName(item.work.epicId) : null}
        publishing={publishing} onPublishing={setPublishing} onViewTask={() => viewTask(item)}
        onOpenEpic={() => {
          const id = item.work.epicId;
          if (id?.startsWith('LOCAL:')) zoomReference({ kind: 'work', workspaceId: workspace.id, itemId: id.slice(6) });
          else openReference(workspace, items.find(value => value.id === id)?.reference ?? null);
        }} onChanged={reload} headerAction={headerAction} />
        : <>
          <DetailHeader label="Local work">{headerAction}</DetailHeader>
          <div className="pull-detail__body">{read !== null ? <div className="work-items__empty">Work item not found.</div>
            : unread === null ? <Loading>Loading work item…</Loading> : <Failure title="Couldn’t load this work item" why={unread} onRetry={load} />}</div>
        </>}
    </section>
  </div>;
}

/** Opens the issue or ticket where it lives; `start` opens it ready to start development. */
function openReference(workspace: WorkspaceDto, reference: UnifiedWorkItem['reference'], start = false) {
  if (reference?.kind === 'JIRA') {
    const [connectionId, cloudId, issueId] = reference.key.split(':');
    zoomReference({ kind: 'jira', connectionId, cloudId, issueId, ...(start ? { start: true } : {}) });
  }
  else if (reference?.kind === 'ISSUE') {
    const number = Number(reference.key.slice(reference.key.lastIndexOf('#') + 1));
    zoomReference({ kind: 'issue', repo: `${workspace.monitoredOwner}/${workspace.monitoredRepo}`, number, workspaceId: workspace.id });
  }
}

function DetailHeader({ label, tabs, children }: { label: string; tabs?: ReactNode; children?: ReactNode }) {
  return <header className="pull-detail__header pull-detail__header--tabs">
    <div className="pull-detail__toolbar">
      {tabs ?? <span className="work-items__label"><LocalBadge />{label}</span>}
      {children && <div className="pull-detail__header-actions">{children}</div>}
    </div>
  </header>;
}

function WorkItemForm({ workspaceId, item, epics = [], onClose, onSaved, headerAction }: {
  workspaceId: string; item?: WorkItemDto; epics?: EpicName[]; headerAction?: ReactNode; onClose: () => void; onSaved: (value: WorkItemDto) => Promise<void>;
}) {
  const goals = useEpicGoals(workspaceId);
  const [id] = useState(() => item?.id ?? crypto.randomUUID());
  const [title, setTitle] = useState(item?.title ?? '');
  const [body, setBody] = useState(item?.acceptanceCriteria ?? '');
  const [kind, setKind] = useState<WorkItemKind>('DEVELOP');
  const [epic, setEpic] = useState('');
  const { busy, error, run } = useAsyncAction();
  const save = () => run(async () => {
    const value = item ? await goals.decideWork(item, { operationId: crypto.randomUUID(), expectedRevision: item.revision, action: 'EDIT', title: title.trim(), acceptanceCriteria: body, detail: '' })
      : await goals.createWork({ id, title: title.trim(), kind, acceptanceCriteria: body, completionRule: kind === 'DEVELOP' ? 'MERGED_DELIVERY' : 'ACCEPTED_RESULT',
        ...(epic === '' ? {} : { epicId: epic }) });
    await onSaved(value);
  });
  return <>
    <DetailHeader label={item ? 'Editing work item' : 'New work item'}>{headerAction}</DetailHeader>
    <div className="pull-detail__body">
      <form className="pr-overview work-items__form" onSubmit={event => { event.preventDefault(); void save(); }}>
        <div>
          <h1>{item ? 'Edit local work' : 'New local work item'}</h1>
          <p className="work-items__note"><LockKeyhole size={14} aria-hidden="true" />{item ? 'Changes to this context are saved locally only.' : 'Stays local until you publish it.'}</p>
        </div>
        <div className="pr-overview__rule" />
        <label>Title<input autoFocus required maxLength={500} placeholder="What should change?" value={title} onChange={event => setTitle(event.target.value)} /></label>
        {/* Kind and Epic are chosen when the work is created; an Epic's Work tab moves work between Epics. */}
        {!item && <div className="work-items__fields">
          <label>Kind<select value={kind} onChange={event => setKind(event.target.value as WorkItemKind)}>
            {Object.entries(KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label className="is-wide">Epic<select value={epic} onChange={event => setEpic(event.target.value)}>
            <option value="">No epic</option>
            {epics.map(value => <option key={value.id} value={value.id}>{value.title}</option>)}
          </select></label>
        </div>}
        <label>Context and acceptance criteria<textarea rows={12} maxLength={65536} value={body} onChange={event => setBody(event.target.value)}
          placeholder="What needs to change, why, and how to know it is done. Include the context an agent will need." /></label>
        {error && <div className="issues-error" role="alert">{error}</div>}
        <div className="work-items__actions">
          <Button variant="outline" size="sm" type="button" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button size="sm" type="submit" pending={busy} disabled={title.trim() === ''}>Save locally</Button>
        </div>
      </form>
    </div>
  </>;
}

function WorkItemDetail({ workspace, item, all, catalog, epic, publishing, onPublishing, onViewTask, onOpenEpic, onChanged, headerAction }: {
  workspace: WorkspaceDto; item: LocalItem; all: WorkItemDto[]; catalog: UnifiedWorkItem[]; epic: EpicName | null; publishing: boolean; onPublishing: (value: boolean) => void;
  onViewTask: () => void; onOpenEpic: () => void; onChanged: () => Promise<void>; headerAction?: ReactNode;
}) {
  const goals = useEpicGoals(workspace.id);
  const [editing, setEditing] = useState(false);
  const { busy, error, run } = useAsyncAction();
  const availability = useAgentAvailability(item.work.workspaceId);
  const work = item.work;
  const repository = `${workspace.monitoredOwner}/${workspace.monitoredRepo}`;
  const provider = useProviderName();
  useUsedName(`work:${work.id}`, { type: 'TASK', title: item.title, repo: repository, reasonLabel: 'Work item' });
  const [workShown, setWorkShown] = useState(work.isEpic);
  const unmark = useUnmarkEpic();
  const open = isOpen(work);
  const remote = remoteOf(work);
  const task = taskOf(work);
  const development = work.links.filter(link => link.kind === 'TASK' || link.kind === 'PULL_REQUEST');
  const canStart = availability.any && open && !work.isEpic && !task;
  const [starting, setStarting] = useState(false);
  const onStart = () => {
    if (item.reference?.kind === 'JIRA') openReference(workspace, item.reference, true);
    else setStarting(true);
  };
  // One item may be pushed both as an issue and to Jira; its links keep both.
  const canPublish = work.state !== 'DROPPED' && !(work.links.some(link => link.kind === 'ISSUE') && work.links.some(link => link.kind === 'JIRA'));
  const blockers = waitingOn(work, all);
  const progress = epic === null ? null : summarize({ items: epicWork(all, epic.id) });
  const changeEpic = async () => {
    await window.bridge.setLocalWorkItemEpic(workspace.id, work.id, !work.isEpic);
    setWorkShown(!work.isEpic);
    await onChanged();
    window.dispatchEvent(new CustomEvent(GOALS_CHANGED, { detail: workspace.id }));
  };
  const decide = (command: { action: 'FINISH' | 'DROP' | 'REOPEN' | 'PRIORITIZE' | 'EDIT'; detail: string; priority?: WorkItemPriority; completionRule?: CompletionRule }) => run(async () => {
    await goals.decideWork(work, { operationId: crypto.randomUUID(), expectedRevision: work.revision, ...command }); await onChanged();
  });
  // Only a change of the status shows on its button; any other keeps it from opening until it is through.
  const [settling, setSettling] = useState(false);
  const settle = (state: string) => {
    setSettling(true);
    void decide(state === 'DONE' ? { action: 'FINISH', detail: FINISHED_BY_USER } : state === 'DROPPED' ? { action: 'DROP', detail: CLOSED_BY_USER } : { action: 'REOPEN', detail: REOPENED_BY_USER })
      .finally(() => setSettling(false));
  };
  const [heading, setHeading] = useHeading();
  const openLink = (link: GoalItemDto) => openGoalItem(link, workspace.id, taskId => zoomReference({ kind: 'task', workspaceId: workspace.id, taskId }));
  if (editing) return <WorkItemForm workspaceId={workspace.id} item={work} onClose={() => setEditing(false)} onSaved={async () => { await onChanged(); setEditing(false); }} headerAction={headerAction} />;
  const beside = headerAction === undefined;
  const showsWork = work.isEpic && workShown && !publishing;
  const own = (icon: ReactNode) => <span className="work-head__own" role="img" aria-label={ONLY_HERE} title={ONLY_HERE}>{icon}</span>;
  const lock = own(<LockKeyhole size={16} aria-hidden="true" />);
  // Beside its name an Epic has the sign it has in every list; the lock stays before the repository.
  const mark = work.isEpic ? own(<EpicIcon size={16} />) : lock;
  const menu: WorkChoice[] = [
    ...open ? [{ id: 'edit', label: 'Edit title and context', icon: <Pencil aria-hidden="true" />, hint: '', run: () => setEditing(true) }] : [],
    ...canPublish ? [{ id: 'push', label: `Push to ${provider} or Jira…`, icon: <Upload aria-hidden="true" />, hint: '', run: () => { setWorkShown(false); onPublishing(true); } }] : [],
    ...open || work.isEpic ? [{ id: 'epic', label: work.isEpic ? 'Unmark as Epic' : 'Mark as Epic', icon: <EpicIcon />, hint: !work.isEpic && work.epicId ? 'Take it out of its Epic first' : '', disabled: busy || !work.isEpic && !!work.epicId,
      run: () => { void run(() => work.isEpic ? unmark.request(workspace.id, localEpicId(work.id), changeEpic) : changeEpic()); } }] : [],
  ].map(choice => ({ ...choice, section: 'Work item' as const }));
  return <>
    {starting && (item.reference?.kind === 'ISSUE'
      ? <IssueStartDialog workspaceId={workspace.id} repository={repository} number={Number(item.reference.key.split('#').at(-1))} title={work.title} onCancel={() => setStarting(false)} />
      : <StartItemDialog itemRef={`work:${work.id}`} title={work.title} allowEdit onCancel={() => setStarting(false)} onStart={(launch, send) => {
        setStarting(false);
        startEpicWork({ workspaceId: workspace.id, itemId: work.id, launch, send,
          draft: `Develop this work item: ${work.title}\n\nDeliver only this work item.` });
      }} />)}
    <WorkHeader beside={beside} compact={showsWork} heading={showsWork ? null : heading} mark={mark} menu={menu} onRefresh={() => onChanged().then(() => null, errorMessage)} refreshing={false} actions={headerAction}
      title={<h1 className="work-head__title"><span title={item.title}>{item.title}</span></h1>}
      lead={beside ? <span className="work-head__lead">{lock}<RepoCrumb repo={repository} size={16} className="work-fact work-fact--repo" workspaceId={workspace.id} /></span> : <span className="work-head__where">
        {mark}<span className="work-head__at"><RepoCrumb repo={repository} label={repoShort(repository)} size={16} className="work-head__repo" workspaceId={workspace.id} /></span>
        <span className="work-head__here" title={item.title}>{item.title}</span>
      </span>}
      facts={<>
        <StatusMenu current={stateChoice(work.state)} choices={busy && !settling ? null : stateChoices(work.state)} busy={settling} onPick={choice => settle(choice.id)} />
        {work.isEpic && <EpicFact />}
        {epic !== null && <ParentFact title={epic.title} progress={progress === null || progress.total === 0 ? null : `${progress.finished}/${progress.total}`} onOpen={onOpenEpic} />}
        {work.kind !== 'DEVELOP' && <span className="work-fact">Kind <b>{KIND_LABELS[work.kind]}</b></span>}
        <ChoiceFact name="Priority"><SavedSelect aria-label="Priority" value={work.priority} disabled={busy} onSave={priority => decide({ action: 'PRIORITIZE', detail: '', priority: priority as WorkItemPriority })}>
          {Object.entries(PRIORITY).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</SavedSelect></ChoiceFact>
        <ChoiceFact name="Done when"><SavedSelect aria-label="Done when" value={work.completionRule} disabled={busy || !open} onSave={rule => decide({ action: 'EDIT', detail: '', completionRule: rule as CompletionRule })}>
          {Object.entries(RULE).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</SavedSelect></ChoiceFact>
        {remote && <button type="button" className="work-fact__link" title={`Open ${remote.label}`} onClick={() => openLink(remote)}><small>On {remote.kind === 'JIRA' ? 'Jira' : provider}</small>{remote.label}<ExternalLink size={12} className="work-fact__mark" aria-hidden="true" /></button>}
      </>}
      act={(canStart || task !== undefined) && <Button variant="outline" size="sm" type="button" onClick={canStart ? onStart : onViewTask}><CodeXml aria-hidden="true" />{canStart ? 'Start task' : 'Open task'}</Button>}
      views={work.isEpic && <div className="pull-detail__views"><EpicTabs source="Overview" progress={workProgress(all, localEpicId(work.id))} work={showsWork}
        onWork={shown => { setWorkShown(shown); if (shown) onPublishing(false); }} /></div>} />
    {error && <div className="pull-detail__error" role="alert">{error}</div>}
    {showsWork
      ? <div className="pull-detail__body">
        <EpicWork epic={work} workspaceId={workspace.id} repository={repository} work={{ value: all, error: null, read: onChanged }} onShowSource={() => setWorkShown(false)} />
      </div>
      : <div className="pull-detail__body">
      <div className="pr-overview work-items__overview">
        {!beside && <div className="work-heading" ref={setHeading} />}
        {publishing && canPublish && <PublishWorkItem workspace={workspace} item={work} onChanged={onChanged} onClose={() => onPublishing(false)} />}
        <div className="work-items__cards">
          <article className="pr-card pr-description">
            <header className="pr-card__header">
              <strong>Context</strong><span>· edited {relativeTime(work.updatedAt)}</span>
              {open && <div className="pr-card__menu"><Button variant="ghost" size="sm" type="button" className="work-items__quiet" title="Edit local context" onClick={() => setEditing(true)}>
                <Pencil size={14} aria-hidden="true" />Edit</Button></div>}
            </header>
            <MarkdownBody body={item.description || 'No description yet.'} repository={repository} />
            {item.source !== 'LOCAL' && work.acceptanceCriteria && work.acceptanceCriteria !== item.description && <>
              <h3 className="work-items__subhead">Local context and acceptance criteria</h3>
              <MarkdownBody body={work.acceptanceCriteria} repository={repository} />
            </>}
            <WorkItemContextLinks work={work} catalog={catalog} onChanged={onChanged} />
          </article>
          <LinkedWork work={work} onChanged={onChanged} />
          {remote && (remote.kind === 'ISSUE' || remote.kind === 'JIRA')
            && <CloseRuleCard work={work} source={{ kind: remote.kind, label: remote.label }} onChanged={onChanged} />}
          {/* Linked pull requests and tasks list themselves above; this card keeps the start, the source and what it waits on. */}
          {(development.length === 0 || remote || blockers.length > 0) && <article className="pr-card">
            <header className="pr-card__header">
              <strong>Development</strong>
              {development.length === 0 && <span>· not started</span>}
            </header>
            {development.length === 0 && <div className="work-items__dev-row is-empty">
              <span>No task yet. An agent reads this context and can deliver a pull request without creating an issue or ticket.</span>
              {canStart && <Button variant="outline" size="sm" type="button" onClick={onStart}><CodeXml aria-hidden="true" />Start task</Button>}
            </div>}
            {work.links.filter(link => link.kind === 'ISSUE' || link.kind === 'JIRA').map(link => <div className="work-items__dev-row" key={`${link.kind}:${link.key}`}>
              <SourceIcon source={GOAL_SOURCES[link.kind]} size={16} tinted ended={link.state === 'MERGED' ? 'merged' : null} />
              <span><button type="button" className="work-items__link" onClick={() => openLink(link)}>{link.title}</button><span className="card-key">{link.label}</span>
                <small>{link.kind === 'ISSUE' ? `${provider} issue` : LINK_KIND[link.kind]}</small></span>
              <Pill tone={link.state === 'MERGED' ? 'purple' : 'neutral'} className="is-square">{link.status}</Pill>
            </div>)}
            {blockers.length > 0 && <div className="work-items__dev-row">
              <Link2 size={16} aria-hidden="true" />
              <span><small>Waiting on</small>{blockers.join(', ')}</span>
            </div>}
          </article>}
          <details className="work-items__history">
            <summary><ChevronRight size={14} aria-hidden="true" />History<span>{work.history.length}</span></summary>
            {work.history.toReversed().map(event => <HistoryEvent key={event.operationId} event={event} repository={repository} />)}
          </details>
        </div>
      </div>
    </div>}
    {unmark.dialog}
  </>;
}

/** One line of the history. One that keeps the work's text as it was then opens to it. */
function HistoryEvent({ event, repository }: { event: WorkItemDto['history'][number]; repository: string }) {
  const [words, Icon] = EVENTS[event.action] ?? [`${event.action.charAt(0)}${event.action.slice(1).toLowerCase().replaceAll('_', ' ')}`, CircleDot];
  const detail = [CLOSED_BY_USER, FINISHED_BY_USER, REOPENED_BY_USER].includes(event.detail) ? ''
    // Creation wraps the original Markdown in labels; keep them outside its headings, lists and code fences.
    : event.action === 'CREATED' ? event.detail.replace(/^(Work item accepted: [\s\S]*?)\nSuccess: ([\s\S]*)\n(Completion: [^\n]+)$/, '$1\n\nSuccess:\n\n$2\n\n$3') : event.detail;
  const at = <time dateTime={event.at} title={exactTime(event.at)}> · {relativeTime(event.at, { suffix: false })}</time>;
  const icon = <Icon size={14} aria-hidden="true" />;
  if (detail !== '' && KEEPS_TEXT.includes(event.action)) {
    return <details className="work-items__event is-text"><summary>{icon}<span>{words}{at}</span><ChevronRight size={12} aria-hidden="true" /></summary><MarkdownBody body={detail} repository={repository} /></details>;
  }
  return <div className="work-items__event">{icon}<div>{(detail === '' || GIVES_REASON.includes(event.action)) && words}{detail !== '' && GIVES_REASON.includes(event.action) && ': '}
    {detail !== '' && <MarkdownBody className="work-items__event-detail" body={detail} repository={repository} />}{at}</div></div>;
}

function PublishWorkItem({ workspace, item, onChanged, onClose }: { workspace: WorkspaceDto; item: WorkItemDto; onChanged: () => Promise<void>; onClose: () => void }) {
  const [source, setSource] = useState<'ISSUE' | 'JIRA'>(() => item.links.some(link => link.kind === 'ISSUE') ? 'JIRA' : 'ISSUE');
  const provider = useProviderName();
  const jira = useLoaded(() => window.bridge.listJiraConnections());
  const [site, setSite] = useState('');
  const [project, setProject] = useState('');
  const [types, setTypes] = useState<{ id: string; name: string }[]>([]);
  const [type, setType] = useState('');
  const [key, setKey] = useState('');
  const { busy, error, setError, run } = useAsyncAction();
  const [connectionId, cloudId] = site.split('/');
  const pending = item.history.some(event => event.action === 'PUBLISH_STARTED' && !item.history.some(done => done.operationId === `${event.operationId}:settled`));
  const already = item.links.some(link => link.kind === source);
  const destination: Publication = { source, expectedRevision: item.revision, ...(source === 'JIRA' ? { connectionId, cloudId, project, issueTypeId: type } : {}) };
  const loadTypes = () => run(async () => {
    const values = await window.bridge.workItemJiraTypes(workspace.id, connectionId, cloudId, project); setTypes(values); setType(values[0]?.id ?? '');
  });
  const publish = (reconcile: boolean) => run(async () => {
    try {
      if (reconcile) await window.bridge.reconcileWorkItem(workspace.id, item.id, destination, key.trim());
      else await window.bridge.publishWorkItem(workspace.id, item.id, destination);
      await onChanged();
      window.dispatchEvent(new CustomEvent(GOALS_CHANGED, { detail: workspace.id }));
      onClose();
    }
    catch (cause) { setError(errorMessage(cause)); await onChanged().catch(() => {}); }
  });
  const destinations = [['ISSUE', `${provider} issue`, `${workspace.monitoredOwner}/${workspace.monitoredRepo}`, 'issue'], ['JIRA', 'Jira ticket', 'A connected Jira site', 'jira']] as const;
  return <article className="pr-card work-items__publish" aria-label={`Push to ${provider} or Jira`}>
    <header className="pr-card__header">
      <Upload size={16} aria-hidden="true" /><strong>Push to {provider} or Jira</strong>
      <div className="pr-card__menu"><Button variant="ghost" size="sm" type="button" className="work-items__quiet" title="Cancel" aria-label={`Close Push to ${provider} or Jira`} onClick={onClose}><X size={16} aria-hidden="true" /></Button></div>
    </header>
    <div className="work-items__publish-body">
      <p>Push this work item to {provider} as an issue or to Jira as a ticket. It stays in Local, linked to the remote copy; the title and context become visible to people with
        access to the destination. Task conversations and local history stay local.</p>
      <div className="work-items__dests">
        {destinations.map(([value, label, sub, icon]) => <button key={value} type="button" aria-pressed={source === value} disabled={busy} onClick={() => setSource(value)}>
          <span><SourceIcon source={icon} size={14} tinted />{label}</span><small>{sub}</small>
        </button>)}
      </div>
      {source === 'JIRA' && (jira.value === null ? jira.error === null ? <Loading className="p-0">Loading your Jira sites…</Loading>
        : <Failure line title="Couldn’t load your Jira sites" why={jira.error} onRetry={jira.read} /> : <div className="work-items__fields">
        <label className="is-wide">Site<select value={site} disabled={busy} onChange={event => { setSite(event.target.value); setTypes([]); setType(''); }}>
          <option value="">Choose a connected Jira site</option>
          {jira.value.filter(value => value.state === 'connected').flatMap(connection => connection.sites.map(value =>
            <option key={`${connection.id}/${value.id}`} value={`${connection.id}/${value.id}`}>{value.name} · {connection.account?.displayName}</option>))}
        </select></label>
        <label>Project key<input value={project} disabled={busy} placeholder="ENG" onChange={event => { setProject(event.target.value.toUpperCase()); setTypes([]); setType(''); }} /></label>
        {types.length > 0
          ? <label>Work type<select value={type} disabled={busy} onChange={event => setType(event.target.value)}>{types.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}</select></label>
          : <WaitButton variant="outline" busy={busy} disabled={!site || !project} onClick={loadTypes}>Load work types</WaitButton>}
      </div>)}
      <div className="work-items__preview">
        <small>Preview</small>
        <strong>{item.title}</strong>
        <MarkdownBody body={item.acceptanceCriteria || 'No description.'} repository={`${workspace.monitoredOwner}/${workspace.monitoredRepo}`} />
      </div>
      {already && <p>This item already has a {source === 'JIRA' ? 'Jira' : provider} source.</p>}
      {pending && <p role="alert">The previous publication may have succeeded. Find the existing issue or ticket and link it below; Shifting will not create another copy.</p>}
      {error && <div className="issues-error" role="alert">{error}</div>}
      <div className="work-items__actions work-items__publish-actions">
        <WaitButton size="sm" busy={busy} disabled={already || pending || source === 'JIRA' && !type} onClick={() => publish(false)}>
          {source === 'ISSUE' ? `Create ${provider} issue` : 'Create Jira ticket'}</WaitButton>
        <Button variant="outline" size="sm" type="button" disabled={busy} onClick={onClose}>Cancel</Button>
        <span>or link existing</span>
        <input aria-label={source === 'ISSUE' ? 'Issue number in this repository' : 'Ticket key on the selected site'} placeholder={source === 'ISSUE' ? 'Issue #' : 'ENG-123'}
          value={key} onChange={event => setKey(event.target.value)} />
        <WaitButton variant="outline" size="sm" busy={busy} disabled={already || !key.trim() || source === 'JIRA' && !site} onClick={() => publish(true)}><Link2 size={14} aria-hidden="true" />Link</WaitButton>
      </div>
    </div>
  </article>;
}
