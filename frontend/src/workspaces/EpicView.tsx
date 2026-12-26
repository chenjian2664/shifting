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

import { useAgentAvailability } from '../agents/availability';
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useListMotion } from '@shifting/ui/lists';
import { pressedAway, pressedOn } from '@shifting/ui/usePopoverDismiss';
import { Button, Failure, Loading, Spinner } from '@shifting/ui/slate';
import { SavedSelect } from '@shifting/ui/settings';
import { ArrowDown, ArrowUp, ArrowUpRight, Check, ChevronRight, Circle, CircleCheck, CircleDotDashed, CircleSlash, ListTree, LockKeyhole, Play, Plus,
  RotateCcw, Search, Sparkle, SquareTerminal, X } from 'lucide-react';
import { StoryButton } from '../artifacts/StoryButton';
import { ConfirmDialog } from '../ConfirmDialog';
import { CardActions, CardAge, IconButton, ItemRow, LinkKey, LocalBadge, Pill, SourceIcon } from '../cards/Card';
import type { EpicChildDto, EpicJoinDto, EpicProposalDto, EpicRecordDto, WorkItemDecision, WorkItemDto, GoalItemDto, GoalItemKind } from '../workitems/contracts';
import { openGoalItem, startTicket } from '../workitems/open';
import { Candidate } from '../workitems/Candidate';
import { addable, GOAL_SOURCES, goalRef, isOpen, itemNeedsYou, progressWidths, refKey, summarize, tasksOf, waitingOn } from '../workitems/model';
import MarkdownBody from '../pulls/MarkdownBody';
import { useProviderName } from '../pulls/PullRequestWorkspace';
import type { AttentionTone } from '../home/attention';
import { EpicGlyph } from './EpicDrawer';
import { assignWorkItemEpic, epicIdentity, epicWork, joinEpic, orderEpic, removeFromEpic, startEpicWork, useEpicGoals, useEpicLend, useEpicOrder, useEpicRecord,
  type EpicItem } from './epics';
import { notifyIssueDevelopmentChanged } from './issueDevelopment';
import { zoomReference } from '../githubReference';
import type { Known } from '../settings/saves';
import { useAsyncAction } from '../useAsyncAction';
import { useSearch } from '../useSearch';
import '../css/epic-view.css';

type Decision = Omit<WorkItemDecision, 'operationId' | 'expectedRevision'>;
/** How a button stands while one of them is at work: that one waits in its place, and the others are off. */
type Waits = (button: string) => { pending: boolean; disabled: boolean };
/** The Epic's child a row's work came from, as the source last reported it, or one the source no longer reports. */
type Upstream = { child: EpicChildDto; former: boolean };

const STATE_WORDS: Record<WorkItemDto['state'], string> = { PLANNED: 'Planned', WORKING: 'Working', DONE: 'Done', DROPPED: 'Dropped' };
type Shown = 'ALL' | Exclude<WorkItemDto['state'], 'DROPPED'>;
const SHOWN: Shown[] = ['ALL', 'PLANNED', 'WORKING', 'DONE'];
type Finding = 'ALL' | 'LOCAL' | GoalItemKind;
const FINDING: [Finding, string][] = [['ALL', 'All'], ['LOCAL', 'Local'], ['ISSUE', 'Issues'], ['JIRA', 'Jira'], ['PULL_REQUEST', 'Pull requests'], ['TASK', 'Tasks']];
/** How far a pointer that rests between two presses may still move. */
const REST_PX = 3;

/** The issue or ticket the work came from; work without one is Local. */
function sourceOfWork(item: WorkItemDto): GoalItemDto | undefined {
  return item.links.find((link) => link.kind === 'ISSUE' || link.kind === 'JIRA');
}

/** A row's buttons show only while the pointer or the keyboard is in it, so the row has the keyboard first. */
function focusInRow(button: HTMLElement): void {
  button.closest<HTMLElement>('.epic-row')?.focus({ preventScroll: true });
  button.focus({ preventScroll: true });
}

function upstreamOf(item: WorkItemDto, record: EpicRecordDto | null): Upstream | null {
  if (record === null) return null;
  const sources = new Set(item.links.map((link) => `${link.kind}:${link.key}`));
  const matches = (child: EpicChildDto): boolean => sources.has(`${child.kind}:${child.key}`);
  const child = record.children.find(matches);
  if (child !== undefined) return { child, former: false };
  const former = record.former.find(matches);
  return former === undefined ? null : { child: former, former: true };
}

/**
 * The Work tab wherever an Epic's issue or ticket opens. The workspace on screen lends what needs the user, its Epics' names and its
 * repository, and starts the work its rows run; elsewhere the tab still adds, orders and decides work.
 */
export function EpicWork({ epic, workspaceId, repository, work, onShowSource }: {
  epic: EpicItem;
  workspaceId: string;
  /** "owner/repo" the workspace's issue composer starts tasks in, when the host knows it. */
  repository: string | null;
  /** The workspace's work items. */
  work: Known<WorkItemDto[]>;
  onShowSource: () => void;
}): React.JSX.Element {
  const lend = useEpicLend(workspaceId);
  const goals = useEpicGoals(workspaceId);
  if (work.value === null) {
    return <section className="epic-view" aria-label={`Epic: ${epic.title}`}>{work.error === null ? <Loading className="p-0">Loading the Epic’s work…</Loading>
      : <Failure title="Couldn’t load the Epic’s work" why={work.error} onRetry={work.read} />}</section>;
  }
  return <EpicView epic={epic} workspaceId={workspaceId} repository={repository ?? lend.repository ?? ''} work={work.value} needsYou={lend.needsYou} goals={goals}
    epicTitle={(epicId) => lend.epicTitles.get(epicId) ?? null}
    onOpenTask={(taskId) => zoomReference({ kind: 'task', workspaceId, taskId })}
    onStartIssue={(issue, instruction, replaces) => startEpicWork({ workspaceId, issue, instruction, replaces, send: true })}
    onStartWork={(itemId, message) => startEpicWork({ workspaceId, itemId, draft: message, send: true })}
    onShowSource={onShowSource} />;
}

/**
 * One Epic's work, the only place it is added, ordered and decided; it is the Work tab beside the Epic's issue or ticket. Quick add takes a
 * title and makes Local work, Add existing finds an issue, ticket, pull request or task, and each row says where the work stands in one short
 * detail.
 */
export default function EpicView({ epic, workspaceId, repository, work, needsYou, goals, epicTitle, onOpenTask, onStartIssue, onStartWork, onShowSource }: {
  epic: EpicItem;
  workspaceId: string;
  /** "owner/repo" the workspace's issue composer starts tasks in. */
  repository: string;
  /** Every work item of the workspace; the view shows the Epic's. */
  work: WorkItemDto[];
  needsYou: ReadonlySet<string>;
  goals: ReturnType<typeof useEpicGoals>;
  /** Names another Epic, for the notice when work moves here from it. */
  epicTitle: (epicId: string) => string | null;
  onOpenTask: (taskId: string) => void;
  /** Starts the issue's task with the instruction as its first message; `replaces` names the ended attempt. */
  onStartIssue: (issue: number, instruction: string, replaces?: string) => void;
  /** Starts a task for work without an issue or ticket, with this first message; the task is the work's attempt. */
  onStartWork: (itemId: string, message: string) => void;
  /** Shows the Epic's issue or ticket, in the tab beside this one. */
  onShowSource: () => void;
}): React.JSX.Element {
  const availability = useAgentAvailability(workspaceId);
  const epicId = epicIdentity(epic);
  const local = 'acceptanceCriteria' in epic ? epic : null;
  const source = 'acceptanceCriteria' in epic ? null : epic;
  const { busy, error, setError, run } = useAsyncAction();
  const [pressed, setPressed] = useState('');
  const { items, give, saved } = useEpicOrder(epicWork(work, epicId), (ids) => orderEpic(workspaceId, epicId, ids), setError);
  const shown = items.filter((item) => item.state !== 'DROPPED');
  const dropped = items.filter((item) => item.state === 'DROPPED');
  const summary = summarize({ items });
  const widths = progressWidths(summary);
  const [notice, setNotice] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [adding, setAdding] = useState(false);
  const [finding, setFinding] = useState<Finding>('ALL');
  const provider = useProviderName();
  const [filter, setFilter] = useState<Shown>('ALL');
  const [picked, setPicked] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [dropping, setDropping] = useState<WorkItemDto | null>(null);
  const [reason, setReason] = useState('');
  const [concluding, setConcluding] = useState(false);
  const [outcome, setOutcome] = useState('');
  const own = source === null ? null : goalRef(source);
  const findStored = goals.search;
  // Narrowed before the results are cut to the few shown, so a kind with matches never comes back empty.
  const find = useCallback((query: string) => findStored(query).then((results) => results.filter((item) => finding === 'ALL' || item.kind === finding)), [finding, findStored]);
  const search = useSearch(find, adding);
  const found = addable(search.found ?? [], { items }).filter((item) => (own === null || refKey(item) !== refKey(own))
    && !local?.links.some(link => refKey(link) === refKey(item)));
  const localFound = finding !== 'ALL' && finding !== 'LOCAL' ? [] : work.filter(item => !item.isEpic && item.id !== local?.id && item.epicId !== epicId
    && sourceOfWork(item) === undefined && `${item.title} ${item.acceptanceCriteria}`.toLowerCase().includes(search.query.trim().toLowerCase())).slice(0, 20);
  /** The other Epic whose work the candidate already is; adding it moves it here. */
  const elsewhere = (candidate: GoalItemDto): string | null => work.find((item) => item.epicId != null && item.epicId !== epicId
    && item.links.some((link) => refKey(link) === refKey(candidate)))?.epicId ?? null;
  const children = useEpicRecord(workspaceId, epicId, source?.jira?.connectionId ?? null);
  const record = children.record;
  const unsynced = record === null ? [] : record.children.filter((child) => !record.synced.includes(child.identity));
  const concludedAt = record?.concludedAt ?? null;
  const ready = summary.total > 0 && summary.finished === summary.total;
  const sourceName = source === null ? 'Local work item' : source.jira ? source.jira.key : `#${source.number}`;
  const listed = shown.filter((item) => filter === 'ALL' || item.state === filter);
  const list = useRef<HTMLDivElement>(null);
  /** The arrow the pointer pressed last, and where in the list. Its row is gone from there, yet another press in the same spot still means that row. */
  const moved = useRef<{ item: WorkItemDto; offset: number; arrow: HTMLElement; x: number; y: number } | null>(null);
  /** The row a key just moved, which stays in view. */
  const follow = useRef<Element | null>(null);
  const keyboard = list.current?.ownerDocument.activeElement;
  // Before the rows slide, so that a row is measured where it ends.
  useLayoutEffect(() => {
    // React lifts a row out to put it elsewhere, which takes the keyboard from it.
    if (keyboard instanceof HTMLElement && keyboard !== document.activeElement && list.current?.contains(keyboard) === true) focusInRow(keyboard);
    follow.current?.scrollIntoView({ block: 'nearest' });
    follow.current = null;
  });
  useListMotion(list, filter);
  const from = (kind: GoalItemKind | null): number => shown.filter((item) => (sourceOfWork(item)?.kind ?? null) === kind).length;
  const mix = { local: from(null), issue: from('ISSUE'), jira: from('JIRA') };
  const proposals = record?.proposals ?? [];
  const chosen = picked.filter((id) => proposals.some((proposal) => proposal.id === id));

  const waits: Waits = (button) => ({ pending: busy && pressed === button, disabled: busy && pressed !== button });
  const act = (button: string, action: () => Promise<unknown>): Promise<void> => {
    setPressed(button);
    const held = document.activeElement;
    // What it is about may still be on its way to another place. Once it is done, something else is in the button's place, for whoever is still there.
    return run(async () => {
      await saved();
      await action();
      if (document.activeElement === held || document.activeElement === document.body) pressedAway();
    });
  };
  const decide = (item: WorkItemDto, decision: Decision): Promise<void> => act(`${decision.action} ${item.id}`,
    () => goals.decideWork(item, { operationId: crypto.randomUUID(), expectedRevision: item.revision, ...decision }));
  const move = (item: WorkItemDto, offset: number): void => {
    const neighbour = shown[shown.findIndex((value) => value.id === item.id) + offset];
    if (busy || neighbour === undefined) return;
    setError(null);
    give(items.map(({ id }) => (id === item.id ? neighbour.id : id === neighbour.id ? item.id : id)));
  };
  const spotOf = (event: React.MouseEvent): { x: number; y: number } => ({ x: event.clientX, y: event.clientY - (list.current?.getBoundingClientRect().top ?? 0) });
  const rests = (event: React.MouseEvent): boolean => {
    const last = moved.current;
    if (last === null) return false;
    const { x, y } = spotOf(event);
    return Math.hypot(x - last.x, y - last.y) <= REST_PX;
  };
  const pressMove = (item: WorkItemDto, offset: number, event: React.MouseEvent<HTMLElement>): void => {
    const arrow = event.currentTarget, byKey = event.detail === 0;
    moved.current = byKey ? null : { item, offset, arrow, ...spotOf(event) };
    if (byKey) follow.current = arrow.closest('[data-row]');
    else pressedOn();
    move(item, offset);
  };
  const add = (button: string, join: () => Promise<EpicJoinDto>): Promise<void> => act(button, async () => {
    const { movedFrom } = await join();
    setNotice(movedFrom === null ? null : `Moved here from ${epicTitle(movedFrom) ?? 'another Epic'}`);
  });
  const accept = (button: string, ids: string[]): Promise<void> => act(button, async () => {
    await children.acceptProposals(ids);
    setNotice(`Added ${ids.length} Local work item${ids.length === 1 ? '' : 's'} to this Epic.`);
  });
  const dismiss = (button: string, ids: string[]): Promise<void> => act(button, async () => { await children.dismissProposals(ids); setNotice(null); });
  /** How the work starts, at once and without a composer step: as its issue's or ticket's task, or a task named by its title; null when it cannot start here. */
  const starter = (item: WorkItemDto): (() => void) | null => {
    const last = tasksOf(item).at(-1);
    const replaces = last?.state === 'ENDED' ? last.key : undefined;
    const instruction = item.acceptanceCriteria.trim() === '' ? item.title : item.acceptanceCriteria;
    const issue = item.links.find((link) => link.kind === 'ISSUE');
    if (issue !== undefined) {
      const hash = issue.key.lastIndexOf('#');
      // The issue composer starts tasks in the workspace's repository; a sub-issue elsewhere opens where it lives.
      return issue.key.slice(0, hash) === repository.toLowerCase() ? () => onStartIssue(Number(issue.key.slice(hash + 1)), instruction, replaces) : null;
    }
    const ticket = item.links.find((link) => link.kind === 'JIRA');
    if (ticket !== undefined) return () => startTicket(ticket.key, instruction, replaces, true);
    return () => onStartWork(item.id, item.title);
  };

  return (
    <section className="epic-view" aria-label={`Epic: ${epic.title}`}>
      <header className="epic-view__head">
        <h1 className="epic-view__title">{epic.title}</h1>
        <div className="epic-view__meta">
          <Pill tone="purple"><EpicGlyph />Epic</Pill>
          <span>Parent of work from Local, {provider} and Jira</span>
          <span className="item-row__sep">·</span>
          <Button variant="ghost" size="xs" type="button" title={`Show ${sourceName}`} onClick={onShowSource}>
            {source === null ? <LocalBadge /> : source.jira ? source.jira.key : `${source.repo} #${source.number}`}<ArrowUpRight aria-hidden="true" />
          </Button>
        </div>
        {summary.total > 0 && (
          <div className="epic-progress" aria-hidden="true">
            <span className="is-done" style={{ width: widths.finished }} />
            <span className="is-working" style={{ width: widths.working }} />
          </div>
        )}
        <div className="epic-view__stats">
          <div className="epic-view__counts">
            {summary.total === 0 ? <span>No work yet</span>
              : summary.finished === summary.total ? <span className="is-ready">All {summary.total} done{concludedAt === null ? ' · ready to conclude' : ''}</span>
                : <>
                  <span className="is-strong">{summary.finished} of {summary.total} done</span>
                  {summary.working > 0 && <span className="is-working">{summary.working} working</span>}
                  {summary.idle > 0 && <span className="is-planned">{summary.idle} planned</span>}
                </>}
            {summary.dropped > 0 && <span className="is-muted">{summary.dropped} dropped</span>}
            {ready && concludedAt === null && record !== null && (
              <Button variant="outline" size="xs" type="button" className="epic-view__conclude" disabled={busy} onClick={() => {
                setOutcome(`All ${summary.total} work items done:\n${items.filter((item) => item.state === 'DONE').map((item) => `- ${item.title}`).join('\n')}`);
                setError(null);
                setConcluding(true);
              }}>Conclude Epic</Button>
            )}
          </div>
          <div className="epic-view__mix" aria-label="Where the work comes from">
            {mix.local > 0 && <span className="is-local"><LockKeyhole size={12} aria-hidden="true" />{mix.local} Local</span>}
            {mix.issue > 0 && <span className="card-src is-issue"><SourceIcon source="issue" size={12} />{mix.issue} {provider}</span>}
            {mix.jira > 0 && <span className="card-src is-jira"><SourceIcon source="jira" size={12} />{mix.jira} Jira</span>}
          </div>
        </div>
      </header>
      {record !== null && concludedAt !== null && (
        <section className="epic-view__concluded" aria-label="Concluded">
          <div className="epic-view__concluded-head">
            <CircleCheck size={14} aria-hidden="true" />
            <span>Concluded</span>
            <CardAge at={concludedAt} />
            {record.story !== null && <StoryButton story={record.story} className="epic-view__link" />}
            {source !== null && (source.jira
              ? <Button variant="ghost" size="xs" type="button" onClick={onShowSource}>Close {source.jira.key} from its ticket</Button>
              : <Button variant="ghost" size="xs" type="button" {...waits('close')} onClick={() => act('close', async () => {
                await window.bridge.closeWorkspaceIssue(workspaceId, source.number);
                notifyIssueDevelopmentChanged();
              })}>Close #{source.number} on {provider}</Button>)}
          </div>
          <p className="epic-view__outcome">{record.outcome}</p>
        </section>
      )}
      {source !== null && record?.offered === true && (
        <div className="epic-view__found">
          <ListTree size={14} aria-hidden="true" />
          <span className="epic-view__found-count" title={unsynced.map((child) => `${child.label} ${child.title}`).join('\n')}>
            Found in {source.jira ? 'Jira' : provider} · {unsynced.length} {source.jira ? 'child ticket' : 'child issue'}{unsynced.length === 1 ? '' : 's'} of {sourceName}
            {unsynced.length === 1 ? ' isn\'t' : ' aren\'t'} in this Epic's work yet
          </span>
          <Button variant="outline" size="xs" type="button" {...waits('sync')} onClick={() => act('sync', async () => {
            const count = unsynced.length;
            await children.sync();
            setNotice(`Synced ${count} ${source.jira ? 'child ticket' : 'child issue'}${count === 1 ? '' : 's'} from ${source.jira ? 'Jira' : provider}.`);
          })}>Sync</Button>
          <Button variant="ghost" size="xs" type="button" {...waits('not now')} onClick={() => act('not now', children.dismiss)}>Not now</Button>
        </div>
      )}
      <div className="epic-view__toolbar">
        <div className="epic-view__filters" data-tabs="page" data-size="sm" role="group" aria-label="Work to show">
          {SHOWN.map((value) => (
            <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {value === 'ALL' ? 'All' : STATE_WORDS[value]}<span>{value === 'ALL' ? shown.length : shown.filter((item) => item.state === value).length}</span>
            </button>
          ))}
        </div>
        <Button variant="outline" size="sm" type="button" aria-expanded={adding} onClick={() => setAdding((value) => !value)}>
          <Search aria-hidden="true" />Add existing
        </Button>
        {record !== null && availability.development && (
          <Button variant="outline" size="sm" type="button" className="border-merged/40 bg-(--merged-subtle) text-merged-text hover:text-merged-text dark:border-merged/40 dark:bg-(--merged-subtle)"
            pending={record.breakingDown || waits('suggest').pending} disabled={waits('suggest').disabled} onClick={() => { setPicked([]); act('suggest', children.propose); }}>
            <Sparkle aria-hidden="true" />Suggest work
          </Button>
        )}
      </div>
      {record === null && children.unread !== null && <Failure line title="Couldn’t load the rest of this Epic" why={children.unread} onRetry={children.read} />}
      {adding && (
        <div className="goal-search epic-view__search">
          <label className="goal-search__field">
            <Search size={14} aria-hidden="true" />
            <input autoFocus aria-label="Find local work, an issue, ticket, pull request or task" placeholder="Find local work, an issue, ticket, pull request or task"
              value={search.query} onChange={(event) => search.setQuery(event.target.value)} />
            <IconButton label="Close Add existing" title="Close" onClick={() => setAdding(false)}><X size={14} /></IconButton>
          </label>
          <div className="epic-view__kinds" data-tabs="page" data-size="sm" role="group" aria-label="Kind of work to find">
            {FINDING.map(([value, label]) => (
              <button type="button" key={value} aria-pressed={finding === value} onClick={() => setFinding(value)}>{value === 'ISSUE' ? `${provider} issues` : label}</button>
            ))}
          </div>
          <div className="epic-view__results">
            {localFound.map(item => <div className="goal-result" key={item.id}>
              <LocalBadge />
              <span className="goal-result__title">{item.title}</span>
              <span className="goal-result__sub">{item.epicId ? `In ${epicTitle(item.epicId) ?? 'another Epic'}` : STATE_WORDS[item.state]}</span>
              <Button variant="ghost" size="xs" type="button" {...waits(`add ${item.id}`)}
                onClick={() => add(`add ${item.id}`, () => assignWorkItemEpic(workspaceId, epicId, item.id))}>{item.epicId ? 'Move here' : 'Add'}</Button>
            </div>)}
            {found.map((item) => {
              const other = elsewhere(item);
              return <Candidate key={refKey(item)} item={item} sub={other === null ? item.status : `In ${epicTitle(other) ?? 'another Epic'}`} action={other === null ? 'Add' : 'Move here'}
                {...waits(`add ${refKey(item)}`)} onAdd={() => add(`add ${refKey(item)}`, () => joinEpic(workspaceId, epicId, item))} />;
            })}
            {search.error !== null ? <Failure line title="Couldn’t search" why={search.error} onRetry={search.again} />
              : found.length === 0 && localFound.length === 0 && (search.searching ? <Loading className="text-xs">Searching…</Loading>
                : (search.query.trim() !== '' || finding !== 'ALL') && <div className="epic-view__none">Nothing matches. New work you type below is created as Local.</div>)}
          </div>
        </div>
      )}
      {notice !== null && <div className="epic-view__notice" role="status">{notice}</div>}
      {error !== null && dropping === null && !concluding && <div className="epic-view__error" role="alert">{error}</div>}
      <div ref={list} className="item-list" role="list" aria-label="Work"
        onPointerMove={(event) => { if (!rests(event)) moved.current = null; }} onPointerLeave={() => { moved.current = null; }}
        onClickCapture={(event) => {
          const last = moved.current;
          if (last === null || event.detail === 0 || !rests(event)) return;
          event.stopPropagation();
          focusInRow(last.arrow);
          move(last.item, last.offset);
        }}>
        {listed.map((item) => (
          <div role="listitem" key={item.id} data-row={item.id}>
            <WorkRow item={item} items={items} upstream={upstreamOf(item, record)} needsYou={needsYou} workspaceId={workspaceId} busy={busy} waits={waits}
              onRun={availability.development ? starter(item) : null} first={item === shown[0]} last={item === shown[shown.length - 1]} filtered={filter !== 'ALL'} onOpenTask={onOpenTask}
              onDecide={(decision) => decide(item, decision)} onMove={(offset, event) => pressMove(item, offset, event)} onDrop={() => { setReason(''); setError(null); setDropping(item); }}
              onRemove={() => act(`REMOVE ${item.id}`, async () => { await removeFromEpic(workspaceId, item.id); setNotice('Removed from this Epic. It stays in its own list.'); })} />
          </div>
        ))}
        {listed.length === 0 && <div className="epic-view__none">No {filter === 'ALL' ? '' : `${STATE_WORDS[filter].toLowerCase()} `}work in this Epic.</div>}
      </div>
      <div className="epic-view__composer">
        <form className="epic-view__new" onSubmit={(event) => {
          event.preventDefault();
          const name = title.trim();
          if (name === '' || busy) return;
          act('new', async () => {
            await goals.createWork({ id: crypto.randomUUID(), epicId, title: name, kind: 'DEVELOP', acceptanceCriteria: '', completionRule: 'MERGED_DELIVERY' });
            // The next one may be half written by now.
            setTitle((now) => (now.trim() === name ? '' : now));
            setNotice('Added a Local work item to this Epic.');
          });
        }}>
          <Plus size={14} aria-hidden="true" />
          <LocalBadge />
          <input aria-label="New local work item" placeholder="New local work item" value={title} maxLength={500} onChange={(event) => setTitle(event.target.value)} />
          {title.trim() !== '' && <>
            <span className="epic-view__enter">↵ to add</span>
            <Button size="sm" type="submit" {...waits('new')}>Add</Button>
          </>}
        </form>
        <span className="epic-view__hint">
          New work here is always Local. Push it to {provider} or Jira later, or use Add existing to bring in an issue, ticket, pull request or task.
        </span>
      </div>
      {record !== null && (record.breakingDown || proposals.length > 0) && (
        <section className="epic-view__proposals" aria-label="Suggested work">
          <div className="epic-view__proposals-head">
            <span className="epic-view__proposals-title">
              <Sparkle size={14} aria-hidden="true" />{record.breakingDown ? 'Suggesting work…' : `Suggested · ${proposals.length}`}
              {record.breakingDown && <Spinner />}
            </span>
            <span className="epic-view__proposals-sub">
              {record.breakingDown ? `Reading ${sourceName} and the work already here` : 'Nothing joins the Epic until you accept it. Accepted work is created as Local.'}
            </span>
            {!record.breakingDown && proposals.length > 0 && <>
              <Button variant="ghost" size="xs" type="button" onClick={() => setPicked(chosen.length === proposals.length ? [] : proposals.map((proposal) => proposal.id))}>
                {chosen.length === proposals.length ? 'Clear selection' : 'Select all'}
              </Button>
              {/* Once the picked ones are gone, what stands here is about all the others, so it is another button for the keyboard. */}
              <Button key={chosen.length > 0 ? 'dismiss' : 'dismiss all'} variant="ghost" size="xs" type="button" {...waits('dismiss')} onClick={() => dismiss('dismiss', chosen.length > 0 ? chosen : proposals.map((proposal) => proposal.id))}>
                {chosen.length > 0 ? `Dismiss ${chosen.length}` : 'Dismiss all'}
              </Button>
              <Button key={chosen.length > 0 ? 'accept' : 'accept all'} size="xs" type="button" {...waits('accept')} onClick={() => accept('accept', chosen.length > 0 ? chosen : proposals.map((proposal) => proposal.id))}>
                <Check aria-hidden="true" />{chosen.length > 0 ? `Accept ${chosen.length} as Local` : `Accept all ${proposals.length} as Local`}
              </Button>
            </>}
          </div>
          {record.breakingDown && [0, 1, 2].map((line) => <div key={line} className="epic-proposal__skeleton" aria-hidden="true"><span /><span /></div>)}
          {proposals.map((proposal) => (
            <Proposal key={proposal.id} proposal={proposal} repository={repository} waits={waits} picked={chosen.includes(proposal.id)} open={expanded === proposal.id}
              onPick={() => setPicked(chosen.includes(proposal.id) ? chosen.filter((id) => id !== proposal.id) : [...chosen, proposal.id])}
              onOpen={() => setExpanded(expanded === proposal.id ? null : proposal.id)}
              onAccept={() => accept(`accept ${proposal.id}`, [proposal.id])} onDismiss={() => dismiss(`dismiss ${proposal.id}`, [proposal.id])} />
          ))}
        </section>
      )}
      {record?.breakdownError != null && <div className="epic-view__error" role="alert">{record.breakdownError}</div>}
      {record?.breakdownNote != null && !record.breakingDown && (
        <div className="epic-view__nothing" role="status"><Sparkle size={14} aria-hidden="true" />{record.breakdownNote}</div>
      )}
      {dropped.length > 0 && (
        <details className="epic-view__dropped">
          <summary><ChevronRight size={12} aria-hidden="true" />{dropped.length} dropped</summary>
          <div className="item-list" role="list" aria-label="Dropped work">
            {dropped.map((item) => (
              <div role="listitem" key={item.id}>
                <div className="item-row epic-row is-dropped">
                  <span className="item-row__icon"><StateIcon item={item} running={false} /></span>
                  <div className="item-row__title">
                    <span title={item.title}>{item.title}</span>
                    <span className="epic-row__reason">· {item.history.filter((event) => event.action === 'DROP').at(-1)?.detail ?? 'Dropped'}</span>
                  </div>
                  <Button variant="outline" size="xs" type="button" aria-label={`Reopen ${item.title}`} {...waits(`REOPEN ${item.id}`)}
                    onClick={() => decide(item, { action: 'REOPEN', detail: 'Reopened in the Epic view' })}>Reopen</Button>
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
      {dropping !== null && (
        <ConfirmDialog title={`Drop "${dropping.title}"?`} confirmLabel="Drop" destructive pending={busy} error={error} onCancel={() => { setDropping(null); setError(null); }}
          onConfirm={() => act('drop', async () => {
            await goals.decideWork(dropping, { operationId: crypto.randomUUID(), expectedRevision: dropping.revision, action: 'DROP', detail: reason.trim() || 'Not needed', releaseDependents: true });
            setDropping(null);
          })}>
          <p>Dropped work stays in the Epic, counted apart from its progress. Work waiting on it stops waiting.</p>
          <label className="sh-confirm-dialog__choice">
            <span>Reason (optional)</span>
            <input value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
        </ConfirmDialog>
      )}
      {concluding && (
        <ConfirmDialog title={`Conclude "${epic.title}"?`} confirmLabel="Conclude" confirmDisabled={outcome.trim() === ''} pending={busy} error={error}
          onCancel={() => { setConcluding(false); setError(null); }} onConfirm={() => act('conclude', async () => { await children.conclude(outcome); setConcluding(false); })}>
          <p>All its work is done. Concluding records what the Epic delivered, and the Epic leaves the drawer.</p>
          <label className="sh-confirm-dialog__choice">
            <span>Outcome</span>
            <textarea rows={5} value={outcome} onChange={(event) => setOutcome(event.target.value)} />
          </label>
        </ConfirmDialog>
      )}
    </section>
  );
}

type Detail = { text: string; tone: AttentionTone; spinning?: boolean; accept?: boolean };

/** Where the work stands, in one short detail; its full meaning is in the row's tooltip. */
export function workDetail(item: WorkItemDto, items: WorkItemDto[], needsYou: ReadonlySet<string>): Detail | null {
  const merged = item.links.find((link) => link.kind === 'PULL_REQUEST' && link.state === 'MERGED');
  if (!isOpen(item)) return item.state === 'DONE' && merged !== undefined ? { text: `${merged.label} merged`, tone: 'purple' } : null;
  if (merged !== undefined) return { text: `${merged.label} merged`, tone: 'purple', accept: true };
  if (item.links.some((link) => link.kind === 'TASK' && link.status === 'Running')) return { text: 'running', tone: 'blue', spinning: true };
  if (itemNeedsYou(item, needsYou)) return { text: 'waiting on you', tone: 'amber' };
  const review = item.links.find((link) => link.kind === 'PULL_REQUEST' && link.state === 'WORKING');
  if (review !== undefined) return { text: `${review.label} in review`, tone: 'blue' };
  const waits = waitingOn(item, items);
  return waits.length === 0 ? null : { text: `after ${waits[0]}`, tone: 'neutral' };
}

function WorkRow({ item, items, upstream, needsYou, workspaceId, busy, waits, onRun, first, last, filtered, onOpenTask, onDecide, onMove, onDrop, onRemove }: {
  item: WorkItemDto;
  items: WorkItemDto[];
  upstream: Upstream | null;
  needsYou: ReadonlySet<string>;
  workspaceId: string;
  busy: boolean;
  waits: Waits;
  /** Starts the work's next attempt; null when it cannot start from here. */
  onRun: (() => void) | null;
  first: boolean;
  last: boolean;
  /** Only some of the Epic's work is listed. Work keeps its place in the whole, so it can't move then. */
  filtered: boolean;
  onOpenTask: (taskId: string) => void;
  onDecide: (decision: Decision) => Promise<void>;
  onMove: (offset: number, event: React.MouseEvent<HTMLButtonElement>) => void;
  onDrop: () => void;
  onRemove: () => void;
}): React.JSX.Element {
  const provider = useProviderName();
  const detail = workDetail(item, items, needsYou);
  const source = sourceOfWork(item);
  const mates = items.filter((other) => other.id !== item.id && other.state !== 'DROPPED' && !item.blockedBy.includes(other.id));
  const blockers = items.filter((other) => item.blockedBy.includes(other.id));
  // An attempt that has not ended is the work's task; another starts only once it ends.
  const task = tasksOf(item).at(-1);
  const current = task !== undefined && task.state !== 'ENDED' ? task : null;
  const side = upstream === null ? undefined : upstream.former ? 'no longer a child' : `${upstream.child.kind === 'JIRA' ? 'Jira' : provider}: ${upstream.child.status}`;
  // Closing upstream never makes work Done on its own; it offers the same one-click Accept a merged PR does.
  const closed = upstream !== null && !upstream.former && upstream.child.closed && isOpen(item) && detail?.accept !== true ? upstream.child : null;
  const words = [STATE_WORDS[item.state], detail?.text, side].filter((part) => part !== undefined).join(' · ');
  return (
    <ItemRow className={`epic-row is-${item.state.toLowerCase()}`} label={`${item.title}: ${words}`}
      onOpen={() => {
        if (source !== undefined) openGoalItem(source, workspaceId, onOpenTask);
        else zoomReference({ kind: 'work', workspaceId, itemId: item.id });
      }}
      icon={<StateIcon item={item} running={detail?.spinning === true} />}
      title={item.title}
      marks={source === undefined ? <LocalBadge /> : <LinkKey source={GOAL_SOURCES[source.kind]} name={source.label} size={12} />}
      meta={<>
        <span className="epic-row__state" title={words}>{STATE_WORDS[item.state]}</span>
        {tasksOf(item).map(link => <button key={link.key} type="button" className="epic-row__task"
          aria-label={`Open task ${link.title}`} onClick={event => { event.stopPropagation(); onOpenTask(link.key); }}>
          <SquareTerminal size={14} aria-hidden="true" /><span>{link.title}</span><span>{link.status}</span>
        </button>)}
        {detail !== null && <Pill tone={detail.tone} spinning={detail.spinning}>{detail.text}</Pill>}
        {side !== undefined && <span className={`epic-row__upstream${upstream?.former === true ? ' is-former' : ''}`}>{side}</span>}
        {closed !== null && (
          <Button variant="outline" size="xs" type="button" {...waits(`ACCEPT ${item.id}`)} onClick={(event) => {
            event.stopPropagation();
            onDecide({ action: 'ACCEPT', detail: closed.kind === 'JIRA' ? `Closed in Jira as ${closed.status}` : `Closed on ${provider}`, completionRule: 'ACCEPTED_RESULT',
              acceptanceCriteria: item.acceptanceCriteria.trim() === '' ? item.title : undefined });
          }}>Accept</Button>
        )}
        {detail?.accept === true && (
          <Button variant="outline" size="xs" type="button" {...waits(`ACCEPT ${item.id}`)} onClick={(event) => {
            event.stopPropagation();
            onDecide({ action: 'ACCEPT', detail: 'Accepted in the Epic view', acceptanceCriteria: item.acceptanceCriteria.trim() === '' ? item.title : undefined });
          }}>Accept</Button>
        )}
      </>}
      actions={(
        <CardActions label={`Change ${item.title}`}>
          {isOpen(item) && current !== null && (
            <IconButton label={`Open the task for ${item.title}`} title="Open task" onClick={() => onOpenTask(current.key)}><SquareTerminal size={14} /></IconButton>
          )}
          {isOpen(item) && current === null && onRun !== null && (
            <IconButton label={`Run ${item.title}`} title="Run" disabled={busy} onClick={onRun}><Play size={14} /></IconButton>
          )}
          {isOpen(item) && (mates.length > 0 || blockers.length > 0) && (
            <SavedSelect className="epic-row__wait" aria-label={`What ${item.title} waits on`} value="" disabled={busy} onClick={(event) => event.stopPropagation()}
              onSave={(picked) => {
                const [action, blocker] = picked.split(':');
                return onDecide({ action: action === 'unblock' ? 'UNBLOCK' : 'BLOCK', detail: '', blocker });
              }}>
              <option value="">Waits on…</option>
              {mates.map((other) => <option key={other.id} value={`block:${other.id}`}>Wait on {other.title}</option>)}
              {blockers.map((other) => <option key={other.id} value={`unblock:${other.id}`}>Stop waiting on {other.title}</option>)}
            </SavedSelect>
          )}
          {isOpen(item) && !(first && last) && <>
            <IconButton label={`Move ${item.title} up`} title={filtered ? 'Choose All to move work' : 'Move up'} off={filtered || first} disabled={busy} onClick={(event) => onMove(-1, event)}><ArrowUp size={14} /></IconButton>
            <IconButton label={`Move ${item.title} down`} title={filtered ? 'Choose All to move work' : 'Move down'} off={filtered || last} disabled={busy} onClick={(event) => onMove(1, event)}><ArrowDown size={14} /></IconButton>
          </>}
          {isOpen(item)
            ? <IconButton key="drop" label={`Drop ${item.title}`} title="Drop" disabled={busy} onClick={onDrop}><CircleSlash size={14} /></IconButton>
            : <IconButton key="reopen" label={`Reopen ${item.title}`} title="Reopen" {...waits(`REOPEN ${item.id}`)} onClick={() => onDecide({ action: 'REOPEN', detail: 'Reopened in the Epic view' })}>
              <RotateCcw size={14} />
            </IconButton>}
          <IconButton label={`Remove ${item.title} from the Epic`} title="Remove from the Epic" tone="danger" {...waits(`REMOVE ${item.id}`)} onClick={onRemove}><X size={14} /></IconButton>
        </CardActions>
      )}
      age={<CardAge at={item.updatedAt} />}
    />
  );
}

/**
 * Work the Development model suggests. Folded, it shows its title and what it is done when; open, every part that becomes the Local work
 * item's context once accepted, in the order the work item keeps them.
 */
function Proposal({ proposal, repository, waits, picked, open, onPick, onOpen, onAccept, onDismiss }: {
  proposal: EpicProposalDto;
  /** "owner/repo" the proposal's issue and pull-request numbers link to. */
  repository: string;
  waits: Waits;
  picked: boolean;
  open: boolean;
  onPick: () => void;
  onOpen: () => void;
  onAccept: () => void;
  onDismiss: () => void;
}): React.JSX.Element {
  const parts: [string, string | null][] = [['Background', proposal.background], ['Description', proposal.description], ['Done when', proposal.doneWhen],
    ['Evidence', proposal.evidence], ['Steps to reproduce', proposal.reproduceSteps]];
  return (
    <div className={`epic-proposal${picked ? ' is-picked' : ''}`}>
      <input type="checkbox" aria-label={`Select ${proposal.title}`} checked={picked} onChange={onPick} />
      <button type="button" className="epic-proposal__text" aria-expanded={open} onClick={onOpen}>
        <span className="epic-proposal__title"><ChevronRight size={14} aria-hidden="true" />{proposal.title}</span>
        {!open && <span className="epic-proposal__done">{proposal.doneWhen}</span>}
      </button>
      <span className="epic-proposal__actions">
        <Button variant="outline" size="xs" type="button" title="Add to this Epic as a Local work item" {...waits(`accept ${proposal.id}`)} onClick={onAccept}>
          Accept as <span className="epic-proposal__local"><LockKeyhole aria-hidden="true" />Local</span>
        </Button>
        <IconButton label={`Dismiss ${proposal.title}`} title="Dismiss" {...waits(`dismiss ${proposal.id}`)} onClick={onDismiss}><X size={14} /></IconButton>
      </span>
      {open && (
        <div className="epic-proposal__detail">
          <div className="epic-proposal__detail-head"><LocalBadge /><span>Becomes the work item's context, and what the agent reads before it starts.</span></div>
          <div className="epic-proposal__parts">
            {parts.map(([heading, body]) => body !== null && body.trim() !== '' && (
              <div className="epic-proposal__section" key={heading}>
                <h4>{heading}</h4>
                <MarkdownBody body={body} repository={repository === '' ? undefined : repository} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function StateIcon({ item, running }: { item: WorkItemDto; running: boolean }): React.JSX.Element {
  const props = { size: 15, strokeWidth: 1.9, 'aria-hidden': true } as const;
  if (item.state === 'DONE') return <CircleCheck className="epic-state is-done" {...props} />;
  if (item.state === 'DROPPED') return <CircleSlash className="epic-state is-dropped" {...props} />;
  if (item.state === 'WORKING') return running ? <Spinner className="epic-state is-working" size={16} /> : <CircleDotDashed className="epic-state is-working" {...props} />;
  return <Circle className="epic-state is-planned" {...props} />;
}
