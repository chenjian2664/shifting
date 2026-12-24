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
import type { WorkspaceDto } from './types';
import { host } from './webAddress';

/** Where a web page goes: the task on screen, or a new one. */
export type AttachTarget = { workspaceId: string; taskId: string | null; name: string };

const UNKNOWN = 'Shifting could not check which repositories may use this page';

/** The watched repositories that may use every one of these pages. */
async function openTo(addresses: string[]): Promise<{ spaces: WorkspaceDto[]; open: WorkspaceDto[] }> {
  const [spaces, ...closed] = await Promise.all([window.bridge.listWorkspaces(), ...[...new Set(addresses)].map(address => window.bridge.getClosedRepositories(address))]);
  const shut = new Set(closed.flat());
  return { spaces, open: spaces.filter(space => !shut.has(space.id)) };
}

/** The repository you used last, or else the first, that may use these pages; or why there is none. */
export async function repositoryForPages(addresses: string[], last: string | null): Promise<WorkspaceDto | string> {
  try {
    const { spaces, open } = await openTo(addresses);
    return open.find(space => space.id === last) ?? open[0]
      ?? (spaces.length === 0 ? 'Add a workspace first' : `No repository may use pages from ${[...new Set(addresses.map(address => host(address, true)))].join(' and ')}`);
  }
  catch { return UNKNOWN; }
}

/** Where the page in front would go, or why it goes nowhere. */
export async function pageTarget(address: string, task: { workspaceId: string; taskId: string } | null, last: string | null): Promise<AttachTarget | string> {
  const found = task === null ? null : await window.bridge.getAgentTask(task.taskId, task.workspaceId).catch((): null => null);
  // A task that has ended takes no more messages, so the page goes to a new one beside it.
  if (task === null || found !== null && found.state !== 'OPEN') {
    const space = await repositoryForPages([address], task?.workspaceId ?? last);
    return typeof space === 'string' ? space : { workspaceId: space.id, taskId: null, name: `a new task in ${space.monitoredOwner}/${space.monitoredRepo}` };
  }
  try {
    if ((await window.bridge.getClosedRepositories(address)).includes(task.workspaceId)) return `Not allowed in this repository: pages from ${host(address, true)}`;
  }
  catch { return UNKNOWN; }
  return { ...task, name: found?.title || 'this task' };
}
