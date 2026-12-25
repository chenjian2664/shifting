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

import { Button, Failure } from '@shifting/ui/slate';
import { Plus, X } from 'lucide-react';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import { taskArchived } from './taskStatus';
import { TaskWindows, type TaskRepository } from './TaskCard';
import type { AgentBridgePort } from './model';
import type { AgentTaskDto, ModelProviderDto } from '../types';
import { errorMessage } from '../errorMessage';
import { useAsyncAction } from '../useAsyncAction';

interface TaskOverviewProps {
  /** Null reads every workspace's tasks, running ones first, each window naming its repository. */
  workspaceId: string | null;
  bridge?: AgentBridgePort;
  /** The task open behind the overlay, ringed so the user knows where they came from. */
  activeTaskId: string | null;
  onOpenTask: (taskId: string, workspaceId: string) => void;
  onNewTask: () => void;
  onDismiss: () => void;
}

const NO_TASKS: AgentTaskDto[] = [];

const running = (task: AgentTaskDto): boolean => task.mutationClaim?.kind === 'TURN';

/** Reads the tasks itself: the overlay is transient, and nothing else on screen owns this list. */
export default function TaskOverview({
  workspaceId, bridge: explicitBridge, activeTaskId, onOpenTask, onNewTask, onDismiss,
}: TaskOverviewProps): React.JSX.Element {
  const live = useCallback((): AgentBridgePort => explicitBridge ?? window.bridge, [explicitBridge]);
  const [tasks, setTasks] = useState<AgentTaskDto[] | null>(null);
  const [repositories, setRepositories] = useState<ReadonlyMap<string, TaskRepository>>();
  const [providers, setProviders] = useState<ModelProviderDto[]>([]);
  const [unread, setUnread] = useState<string | null>(null);
  const requestRef = useRef(0);
  const refresh = useCallback(() => {
    const request = ++requestRef.current;
    const read = workspaceId !== null
      ? live().listAgentTasks(workspaceId).then((found) => ({ found, workspaces: null }))
      : live().listWorkspaces().then(async (workspaces) => ({
        found: (await Promise.all(workspaces.map((workspace) => live().listAgentTasks(workspace.id)))).flat(), workspaces }));
    return read
      .then(({ found, workspaces }) => {
        if (request !== requestRef.current) return;
        const open = found.filter((task) => task.state === 'OPEN' && !taskArchived(task));
        setTasks(workspaces === null ? open
          : open.sort((a, b) => Number(running(b)) - Number(running(a)) || b.updatedAt.localeCompare(a.updatedAt)));
        setRepositories(workspaces === null ? undefined : new Map(workspaces.map((workspace) => [workspace.id,
          { owner: workspace.monitoredOwner, repo: workspace.monitoredRepo, github: workspace.hostingServer.provider !== 'GITLAB' }])));
        setUnread(null);
      })
      .catch((failure: unknown) => {
        if (request === requestRef.current) setUnread(errorMessage(failure));
      });
  }, [live, workspaceId]);
  useEffect(() => {
    const requests = requestRef;
    void refresh();
    return () => { requests.current++; };
  }, [refresh]);
  useEffect(() => {
    let active = true;
    // Across workspaces the global catalog names the models; a repository-only account falls back to its lane's name.
    void live().getModelSettings(workspaceId ?? undefined)
      .then((catalog) => { if (active) setProviders(catalog.providers); })
      .catch(() => {});
    return () => { active = false; };
  }, [live, workspaceId]);
  const [closing, setClosing] = useState<AgentTaskDto | null>(null);
  const { busy, error, setError, run } = useAsyncAction();
  const close = (task: AgentTaskDto) => run(async () => {
    await live().completeAgentTask(task.id, task.workspaceId);
    setClosing(null);
    void refresh();
  });
  return (
    <>
      <TaskOverviewView
        tasks={tasks}
        repositories={repositories}
        providers={providers}
        bridge={live}
        unread={unread}
        onReadAgain={refresh}
        activeTaskId={activeTaskId}
        onOpenTask={onOpenTask}
        onCloseTask={task => { setError(null); setClosing(task); }}
        onNewTask={onNewTask}
        onDismiss={onDismiss}
      />
      {closing !== null && (
        <ConfirmDialog title={`Close “${closing.title}”?`} confirmLabel="Close task" pending={busy} error={error} onConfirm={() => { void close(closing); }} onCancel={() => setClosing(null)}>
          {/* The card's ✕ is Complete: it closes the task and keeps its result branch, never a discard. */}
          <p>Its clean checkout is removed and the result branch is kept.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

export function TaskOverviewView({ tasks: read, repositories, providers, bridge, unread, onReadAgain, activeTaskId, onOpenTask, onCloseTask, onNewTask, onDismiss }: {
  /** Null until they were read. */
  tasks: AgentTaskDto[] | null;
  repositories?: ReadonlyMap<string, TaskRepository>;
  providers: ModelProviderDto[];
  bridge: () => AgentBridgePort;
  /** Why the tasks could not be read. */
  unread: string | null;
  onReadAgain: () => Promise<void>;
  activeTaskId: string | null;
  onOpenTask: (taskId: string, workspaceId: string) => void;
  onCloseTask: (task: AgentTaskDto) => void;
  onNewTask: () => void;
  onDismiss: () => void;
}): React.JSX.Element {
  const tasks = read ?? NO_TASKS;
  const root = useRef<HTMLDivElement>(null);
  const focusedTask = useRef(false);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    const previous = document.activeElement;
    return () => {
      if (restoreFocus.current && previous instanceof HTMLElement && previous.isConnected && !previous.closest('[inert]') && previous.getClientRects().length > 0) previous.focus();
    };
  }, []);
  useLayoutEffect(() => {
    const host = root.current;
    if (!host || focusedTask.current || host.closest('[inert]') || document.querySelector('dialog[open]')) return;
    // A page or a card is a dialog too, and lies under it.
    const focusedDialog = document.activeElement?.closest('[role="dialog"]:not([data-navigation-layer])');
    if (focusedDialog && focusedDialog !== host) return;
    // The first render can precede the task list; move from New task to the active task once it arrives.
    const active = host.querySelector<HTMLButtonElement>('.agt-card.is-active .agt-card__open') ?? host.querySelector<HTMLButtonElement>('.agt-card__open');
    (active ?? host.querySelector<HTMLButtonElement>('.agt-overview__new'))?.focus();
    focusedTask.current = active !== null;
  }, [tasks]);
  const dismiss = () => { restoreFocus.current = true; onDismiss(); };
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const host = root.current;
    if (!host || event.defaultPrevented || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey
      || host.closest('[inert]') || document.querySelector('dialog[open]')) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.closest('[role="dialog"]') !== host) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); dismiss();
      return;
    }
    if (target?.closest('input, textarea, select, [contenteditable]')) return;
    if (event.key === 'Tab') {
      const controls = [...host.querySelectorAll<HTMLButtonElement>('.agt-overview__head button, .slate-state button, .agt-card__open, .agt-card__close:not(:disabled)')];
      const index = controls.indexOf(document.activeElement as HTMLButtonElement);
      if (event.shiftKey && index <= 0) { event.preventDefault(); controls.at(-1)?.focus(); }
      else if (!event.shiftKey && index === controls.length - 1) { event.preventDefault(); controls[0]?.focus(); }
      return;
    }
    if (event.shiftKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const cards = [...host.querySelectorAll<HTMLButtonElement>('.agt-card__open, .agt-overview__new')];
    const current = target?.closest('.agt-card')?.querySelector<HTMLButtonElement>('.agt-card__open') ?? target;
    const index = cards.indexOf(current as HTMLButtonElement);
    const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    const next = index < 0 ? 0 : (index + step + cards.length) % cards.length;
    event.preventDefault(); event.stopPropagation(); cards[next]?.focus();
  };
  const runningCount = tasks.filter(running).length;
  // A click past the windows leaves the overlay, the same as Escape.
  const dismissOnEmpty = (event: React.MouseEvent): void => { if (event.target === event.currentTarget) dismiss(); };
  return (
    <div ref={root} className="agt-overview" role="dialog" aria-label="All tasks" onClick={dismissOnEmpty} onKeyDown={onKeyDown}>
      <div className="agt-overview__head">
        <h1>Tasks</h1>
        <span className="agt-muted agt-overview__summary">
          {read !== null && <>{tasks.length} open{runningCount === 0 ? '' : ` · ${runningCount} running`}</>}
        </span>
        <span className="agt-spacer" />
        <Button variant="outline" size="sm" type="button" className="agt-overview__new" aria-label="New task" title="New task (⇧⌘N)" onClick={onNewTask}>
          <Plus aria-hidden="true" />New task
        </Button>
        <Button variant="ghost" size="icon-sm" type="button" className="agt-headbtn" aria-label="Close task switcher" title="Close task switcher (Escape)" onClick={dismiss}>
          <X aria-hidden="true" />
        </Button>
      </div>
      {unread !== null && <Failure line={read !== null} title="Couldn’t load your tasks" why={unread} onRetry={onReadAgain} />}
      <div className="agt-overview__grid" onClick={dismissOnEmpty}>
        <TaskWindows tasks={tasks} repositories={repositories} providers={providers} width={294} bridge={bridge} activeTaskId={activeTaskId} onOpen={onOpenTask} onClose={onCloseTask} />
      </div>
      <div className="agt-overview__foot">
        <span><kbd className="agt-kbd">{'⌘\\'}</kbd> toggle overview</span>
        <span><kbd className="agt-kbd">esc</kbd> or a click outside · back to the current task</span>
        <span><kbd className="agt-kbd">← ↑ ↓ →</kbd> select · <kbd className="agt-kbd">Enter</kbd> open · <X size={12} aria-label="The close button" /> closes the task</span>
      </div>
    </div>
  );
}
