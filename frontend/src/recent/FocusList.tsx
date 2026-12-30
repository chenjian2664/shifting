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
import { useEffect, useRef, useState } from 'react';
import { Archive, CodeXml, Pin, Trash2, X } from 'lucide-react';
import type { RunningTask } from '../agents/runningTaskModel';
import { errorMessage } from '../errorMessage';
import { setPinned } from '../home/pinned';
import type { JiraConnection } from '../jira/contracts';
import { useMerges } from '../pulls/merges';
import type { RecentRowDto, WorkspaceDto } from '../types';
import { hostOf, linkItems, storedPullUrl, type RowMenuItem } from '../WorkRowMenu';
import { openFromWorkList } from '../workListOpening';
import { DAY, DEFAULT_FOCUS_DAYS, focusRows, onOpened, openedRows, taskIdOf, type FocusRow } from './focus';
import { isoDay } from './model';
import { recentItemTarget } from './routes';
import { removeFromList, useRemovedRows } from './removedRows';
import { useTaskFacts } from './taskFacts';

// ponytail: a light poll of local reads; a pushed "recent changed" event would replace it if one appears.
const REFRESH_MS = 60_000;

type Read = { workspaceId: string | null; rows: RecentRowDto[]; moved: Map<string, number>; postMergeReplies: Set<string>; days: number };

/**
 * The window's work, read day by day back to the window's start, with what others moved since you looked; null until it was read. `unread` says why
 * that failed, while there is nothing to show.
 */
export function useFocusRows(workspace: WorkspaceDto | null, allTasks: RunningTask[], hide: (row: RecentRowDto) => boolean) {
  const workspaceId = workspace?.id ?? null;
  const repository = workspace === null ? null : `${workspace.monitoredOwner}/${workspace.monitoredRepo}`.toLowerCase();
  const merges = useMerges();
  const tasks = allTasks.filter(task => workspaceId === null || task.workspaceId === workspaceId);
  // Rows remember whose they are, so another workspace's never show while its own are read.
  const [read, setRead] = useState<Read | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const again = useRef(async () => {});
  const [, setOpens] = useState(0);
  // An item others moved counts from when the list first saw it, so what you open after that still goes above it.
  const movedSeen = useRef(new Map<string, number>());
  useEffect(() => onOpened(() => setOpens(count => count + 1)), []);
  useEffect(() => {
    let live = true;
    setFailure(null);
    const load = async () => {
      const days = await window.bridge.getAppPreferences().then(preferences => preferences.focusWindowDays, () => DEFAULT_FOCUS_DAYS);
      const to = isoDay(new Date());
      // A PR that merged just before its Focus window closed still gets a full day from the merge.
      const from = isoDay(new Date(Date.now() - (days + 1) * DAY));
      const rows: RecentRowDto[] = [];
      let cursor: string | undefined;
      // One day per read, so the window's days bound the reads.
      for (let page = 0; page <= days + 1; page++) {
        const result = await window.bridge.fetchRecent({ from, to, workspace: workspaceId ?? undefined, cursor });
        rows.push(...result.day === from ? result.rows.filter(row => row.pullRequest?.mergedAt) : result.rows);
        if (result.endOfWindow || result.nextCursor === null) break;
        cursor = result.nextCursor;
      }
      const changes = await window.bridge.fetchRecentChanges().catch(() => []);
      if (!live) return;
      const moved = new Map<string, number>();
      const postMergeReplies = new Set<string>();
      for (const { itemKey, moved: changed, postMergeReply } of changes) {
        if (!changed) continue;
        if (!postMergeReply) {
          moved.set(itemKey, movedSeen.current.get(itemKey) ?? Date.now());
          continue;
        }
        const { row, at } = postMergeReply;
        if (row.repo === null || row.number === null) continue;
        if (workspaceId !== null && row.workspaceId !== workspaceId && (row.workspaceId !== null || row.repo.toLowerCase() !== repository)) continue;
        // A reply can reach back beyond the days we paged through. Keep the real time so removing it lasts until another reply.
        if (!rows.some(each => each.itemKey === row.itemKey)) rows.push(row);
        moved.set(itemKey, Date.parse(at));
        postMergeReplies.add(itemKey);
      }
      movedSeen.current = moved;
      setRead({ workspaceId, rows, days, moved, postMergeReplies });
    };
    const start = () => load().then(() => { if (live) setFailure(null); }, (reason: unknown) => { if (live) setFailure(errorMessage(reason)); });
    // Later refreshes wait while the window is hidden, and one that fails keeps the last rows and is silent.
    const refresh = () => { if (document.visibilityState === 'visible') void start(); };
    again.current = start;
    void start();
    const timer = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener('focus', refresh);
    window.addEventListener('hashchange', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('hashchange', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [workspaceId, repository, merges]);
  const now = Date.now();
  const current = read !== null && read.workspaceId === workspaceId ? read : null;
  const opens = current === null ? [] : openedRows().filter(open => workspaceId === null || open.row.workspaceId === workspaceId);
  // A task's reply counts as activity, so a task that opened a pull request in its last turn is read again.
  const replies = new Map(tasks.flatMap(task => task.endedAt === null ? [] : [[task.id, Date.parse(task.endedAt)] as const]));
  const facts = useTaskFacts([...current?.rows ?? [], ...opens.map(open => open.row)].flatMap(row => {
    const taskId = taskIdOf(row);
    return taskId === undefined || row.workspaceId === null ? []
      : [{ taskId, workspaceId: row.workspaceId, activeAt: Math.max(Date.parse(row.touchedAt), replies.get(taskId) ?? 0) }];
  }));
  const removed = useRemovedRows();
  return { rows: current === null ? null : focusRows({ rows: current.rows, opens, tasks, moved: current.moved, facts, removed, days: current.days, now, hide }),
    postMergeReplies: current?.postMergeReplies, unread: current === null ? failure : null, read: again.current };
}

/** Pins what a Focus row names, keyed as the rest of the app keys it, so pinning the same thing twice keeps one pin. */
async function pinRow(row: RecentRowDto): Promise<void> {
  const taskId = taskIdOf(row);
  if (taskId !== undefined) {
    if (row.workspaceId !== null) setPinned({ key: `task:${taskId}`, title: row.title, reference: 'Task', target: { kind: 'task', workspaceId: row.workspaceId, taskId } }, true);
    return;
  }
  const connections = row.type === 'JIRA' ? await window.bridge.listJiraConnections().catch((): JiraConnection[] => []) : [];
  const target = recentItemTarget(row, connections);
  if (target === null || typeof target === 'string') return;
  if (target.kind === 'jira') setPinned({ key: `jira:${target.cloudId}:${target.issueId}`, title: row.title, target }, true);
  else if (target.kind === 'pull' || target.kind === 'issue') setPinned({ key: `${target.repo}#${target.number}`, title: row.title, reference: `#${target.number}`, target }, true);
}

/**
 * A Focus row's menu: pin it, reach it on its host, or take it off the list until something new happens on it.
 * A task archives or deletes instead. Pinned rows show above, never here.
 */
export function focusMenu({ row, taskId: madeBy, linkedTasks }: FocusRow, onArchive: (taskId: string, workspaceId: string) => void,
  onDelete: (taskId: string, workspaceId: string) => void): RowMenuItem[] {
  const pin: RowMenuItem = { label: 'Pin', icon: <Pin aria-hidden="true" />, run: () => { void pinRow(row); } };
  const taskId = taskIdOf(row);
  const workspaceId = linkedTasks?.[0]?.workspaceId ?? row.workspaceId;
  if (taskId !== undefined) {
    return workspaceId === null ? [pin] : [pin, 'separator',
      { label: 'Archive', icon: <Archive aria-hidden="true" />, run: () => onArchive(taskId, workspaceId) },
      { label: 'Delete task…', icon: <Trash2 aria-hidden="true" />, destructive: true, run: () => onDelete(taskId, workspaceId) }];
  }
  const url = row.htmlUrl;
  // A pull request a task opened may have no address in Recent yet; its stored row has one.
  const links = url !== null ? linkItems(row.type === 'JIRA' ? 'Jira' : hostOf(url), () => Promise.resolve(url))
    : row.type === 'PULL_REQUEST' && row.repo !== null && row.number !== null ? linkItems('GitHub', storedPullUrl(row.repo, row.number, row.workspaceId ?? undefined)) : [];
  const remove: RowMenuItem = { label: 'Remove from list', icon: <X aria-hidden="true" />, run: () => removeFromList(row.itemKey) };
  const task: RowMenuItem[] = madeBy === undefined || workspaceId === null ? []
    : [{ label: 'Open its task', icon: <CodeXml aria-hidden="true" />, run: () => openFromWorkList({ kind: 'task', workspaceId, taskId: madeBy }) }];
  return [...row.type === 'COMMIT' ? [] : [pin], ...links, ...task, 'separator', remove];
}
