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

import React from 'react';
import { Archive, ArchiveRestore, Check, Cherry, CircleX, CodeXml, Eye, LayoutGrid, ListTodo, PanelLeft, Trash2, Wrench } from 'lucide-react';
import { Spinner } from '@shifting/ui/slate';
import { Card, CardActions, CardAge, Clickable, IconButton, SourceIcon, pullEnd } from '../cards/Card';
import { zoomReference } from '../githubReference';
import { ProviderIcon } from './ProviderIcon';
import { taskArchived, taskBusy } from './taskStatus';
import { NO_CHANGES, TASK_TYPES, type TaskListItem, type TaskListMessage, type TaskListSource, type TaskType } from './taskList';

const TYPE_ICONS = { dev: CodeXml, review: Eye, cherry: Cherry, ci: Wrench };

/** A task type's icon; "all" is the grid the All tab shows. */
export function TaskTypeIcon({ type, size = 14 }: { type: TaskType | 'all'; size?: number }): React.JSX.Element {
  const Icon = type === 'all' ? LayoutGrid : TYPE_ICONS[type];
  return <Icon size={size} aria-hidden="true" />;
}

/** Whether a task says something now: it waits for the user, runs or failed. Anything else rests. */
export const lives = ({ state }: TaskListItem): boolean => ['Needs you', 'Running', 'Failed'].includes(state.label);

/** The title without the number its pull request's key says beside it. */
export const nameOf = ({ title, links }: TaskListItem): string => links.reduce((name, { key }) => name.startsWith(`${key} `) ? name.slice(key.length + 1) : name, title);

const sourceName = ({ label, title, target }: TaskListSource): string => `${target.kind === 'issue' ? `${target.repo} #${target.number}` : label} · ${title}`;

function SourceMark({ source: { target }, size }: { source: TaskListSource; size: number }): React.JSX.Element {
  return target.kind === 'work' ? <ListTodo size={size} aria-hidden="true" /> : <SourceIcon source={target.kind} size={size} tinted />;
}

export function TaskSourceLink({ source }: { source: TaskListSource | null }) {
  if (source === null) return null;
  return (
    <button type="button" className="agt-item-source" title={sourceName(source)} aria-label={`Open ${sourceName(source)}`}
      onClick={event => { event.stopPropagation(); zoomReference(source.target); }}>
      <SourceMark source={source} size={13} />
      <strong>{source.label}</strong><span className="agt-item-source__title">{source.title}</span>
    </button>
  );
}

/** What it stands at, where that is news. What waits says what for. */
function State({ state: { label, reason } }: { state: TaskListItem['state'] }): React.JSX.Element | null {
  switch (label) {
    case 'Needs you': return <span className="agt-now is-you"><span>{reason === 'Approval needed to run a command' ? 'Approve a command' : reason ?? 'Waits for you'}</span></span>;
    case 'Running': return <span className="agt-now"><Spinner size={14} />Running</span>;
    case 'Failed': return <span className="agt-now is-failed"><CircleX aria-hidden="true" />Failed</span>;
    default: return null;
  }
}

/** What it is about and what it left behind, as far as there is something. */
function Facts({ item, selecting }: { item: TaskListItem; selecting: boolean }): React.JSX.Element {
  const { source, change } = item;
  const from = source !== null && <><SourceMark source={source} size={14} /><span>{source.target.kind === 'work' ? source.title : source.label.replace(/^Issue /, '')}</span></>;
  const named = new Set(nameOf(item).split(/[^#\w]+/));
  // The commits of a task at work are still being made.
  const making = item.type === 'dev' && (item.state.label === 'Running' || item.state.label === 'Needs you');
  return <>
    {source !== null && (selecting ? <span className="agt-fact" title={sourceName(source)}>{from}</span>
      : <button type="button" className="agt-fact" title={sourceName(source)} aria-label={`Open ${sourceName(source)}`} onClick={event => { event.stopPropagation(); zoomReference(source.target); }}>{from}</button>)}
    {item.links.filter(({ key }) => !named.has(key)).map(({ source: kind, key, title, status }) => <span className="agt-fact" key={`${kind}:${key}`} title={[status, title].filter(Boolean).join(' · ')}>
      <SourceIcon source={kind} size={14} tinted ended={pullEnd(status)} /><span>{key}</span></span>)}
    {change !== null && change !== NO_CHANGES && !making && <span className="agt-fact">{change}</span>}
  </>;
}

/** The last words, after the mark of the agent that said them. */
function Said({ message }: { message: TaskListMessage }): React.JSX.Element {
  return <>{message.laneId !== undefined ? <ProviderIcon id={message.laneId} size={12} /> : message.who === 'You' && 'You: '}{message.text}</>;
}

export type TaskItemHandlers = {
  now: number;
  /** While anything is selected, activating an agent task toggles it instead of opening it. */
  selecting: boolean;
  checked: boolean;
  onOpen: () => void;
  onToggle?: () => void;
  onArchive?: (archived: boolean) => void;
  onDelete?: () => void;
  /** A review's own conversation, beside its pull request. */
  onOpenWorkspace?: () => void;
};

/**
 * The task's type. For an agent task it is also the selection slot: its icon turns into a checkbox
 * on hover and while anything is selected.
 */
function TypeSlot({ item, checked, onToggle }: Pick<TaskItemHandlers, 'checked' | 'onToggle'> & { item: TaskListItem }): React.JSX.Element {
  const label = TASK_TYPES[item.type].label;
  const icon = <TaskTypeIcon type={item.type} size={16} />;
  if (onToggle === undefined) return <span className="agt-type-tile" title={label}>{icon}</span>;
  return (
    <button type="button" className="agt-type-tile" title={`${checked ? 'Deselect' : 'Select'} · ${label}`} aria-pressed={checked} aria-label={`${checked ? 'Deselect' : 'Select'} ${item.title}`}
      onClick={(event) => { event.stopPropagation(); onToggle(); }}>
      <span className="agt-type-glyph">{icon}</span>
      <span className="agt-type-check" aria-hidden="true"><Check size={12} /></span>
    </button>
  );
}

/** When it last moved, whose place its actions take while the pointer or focus is inside. */
function End({ item, now, selecting, onArchive, onDelete, onOpenWorkspace }: TaskItemHandlers & { item: TaskListItem }): React.JSX.Element {
  const archived = item.task !== null && taskArchived(item.task);
  const busy = item.task !== null && taskBusy(item.task);
  return (
    <span className="agt-task-end">
      {!selecting && (onArchive ?? onDelete ?? onOpenWorkspace) !== undefined && <CardActions>
        {onOpenWorkspace !== undefined && (
          <IconButton label={`View ${item.title} inside workspace`} title="View inside workspace" onClick={onOpenWorkspace}>
            <PanelLeft size={14} aria-hidden="true" />
          </IconButton>
        )}
        {onArchive !== undefined && (
          <IconButton label={`${archived ? 'Restore' : 'Archive'} task: ${item.title}`} title={archived ? 'Restore to Active' : 'Archive'} onClick={() => onArchive(!archived)}>
            {archived ? <ArchiveRestore size={14} aria-hidden="true" /> : <Archive size={14} aria-hidden="true" />}
          </IconButton>
        )}
        {onDelete !== undefined && (
          <IconButton label={`Delete task: ${item.title}`} title={busy ? 'Stop the task before deleting' : 'Delete permanently'} tone="danger" disabled={busy} onClick={onDelete}>
            <Trash2 size={14} aria-hidden="true" />
          </IconButton>
        )}
      </CardActions>}
      <CardAge at={item.at} now={now} />
    </span>
  );
}

/** A cherry-pick's way: its stages as bars, and the one it is at in words. */
function Stages({ stages }: { stages: NonNullable<TaskListItem['stages']> }): React.JSX.Element {
  const at = stages.findIndex(({ state }) => state !== 'done');
  return <div className="agt-live-card__stages">
    <div aria-hidden="true">{stages.map(each => <span key={each.stage} className={`is-${each.state}`} title={`${each.name}: ${each.detail}`} />)}</div>
    {at >= 0 && <span>{stages[at].name} · {at + 1} of {stages.length}</span>}
  </div>;
}

/** A task of today that says something now, as a card: its title, what it stands at, its last words, and how far a cherry-pick has come. */
export function LiveTaskCard({ item, ...handlers }: TaskItemHandlers & { item: TaskListItem }): React.JSX.Element {
  const { selecting, checked, onOpen, onToggle } = handlers;
  return <Card className="agt-live-card" selected={checked} label={`${TASK_TYPES[item.type].label}: ${item.title}`} onOpen={selecting && onToggle !== undefined ? onToggle : onOpen}>
    <TypeSlot item={item} checked={checked} onToggle={onToggle} />
    <div className="agt-live-card__title" title={item.title}>{nameOf(item)}</div>
    <End item={item} {...handlers} />
    <div className="agt-live-card__now"><State state={item.state} /><Facts item={item} selecting={selecting} /></div>
    {item.message !== null && <div className="agt-live-card__said"><Said message={item.message} /></div>}
    {item.stages !== null && <Stages stages={item.stages} />}
  </Card>;
}

/** A task that rests, or one of an older day, as one line. */
export function TaskRow({ item, ...handlers }: TaskItemHandlers & { item: TaskListItem }): React.JSX.Element {
  const { selecting, checked, onOpen, onToggle } = handlers;
  return <Clickable className={`agt-task-row card-row${checked ? ' is-selected' : ''}`} label={`${TASK_TYPES[item.type].label}: ${item.title}`} onOpen={selecting && onToggle !== undefined ? onToggle : onOpen}>
    <TypeSlot item={item} checked={checked} onToggle={onToggle} />
    <span className="agt-task-row__title" title={item.title}>{nameOf(item)}</span>
    <span className="agt-task-row__said">{item.message !== null && <Said message={item.message} />}</span>
    <span className="agt-task-row__facts"><Facts item={item} selecting={selecting} /><State state={item.state} /></span>
    <End item={item} {...handlers} />
  </Clickable>;
}
