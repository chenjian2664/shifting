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
import { afterEach, expect, it, vi } from 'vitest';
import { pageTarget, repositoryForPages } from './pageTarget';
import { workspaceFixture } from './workspaces/fixtures/workspace';

const WIKI = 'https://www.wiki.demo.example/limits';
const spaces = ['one', 'two', 'three'].map(id => workspaceFixture({ id, monitoredOwner: 'owner', monitoredRepo: id }));
const bridge = (closed: Record<string, string[]>, watched = spaces, state = 'OPEN') => vi.stubGlobal('window', { bridge: {
  listWorkspaces: async () => watched,
  getClosedRepositories: async (address: string) => { if (address in closed) return closed[address]; throw new Error('Offline'); },
  getAgentTask: async () => ({ title: 'Fix the release script', state }),
} });

afterEach(() => { vi.unstubAllGlobals(); });

it('takes the last repository that may have every page, and says why when there is none', async () => {
  bridge({ [WIKI]: ['one'], 'https://docs.demo.example/': [] });
  expect(await repositoryForPages([WIKI], 'two')).toMatchObject({ id: 'two' });
  expect(await repositoryForPages([WIKI, 'https://docs.demo.example/'], 'one')).toMatchObject({ id: 'two' });
  expect(await repositoryForPages([], 'one')).toMatchObject({ id: 'one' });
  bridge({ [WIKI]: ['one', 'two', 'three'] });
  expect(await repositoryForPages([WIKI, WIKI], 'two')).toBe('No repository may use pages from wiki.demo.example');
  bridge({ [WIKI]: [] }, []);
  expect(await repositoryForPages([WIKI], 'two')).toBe('Add a workspace first');
  // Nobody could say whether it may go, so it does not.
  bridge({});
  expect(await repositoryForPages([WIKI], 'two')).toBe('Shifting could not check which repositories may use this page');
});

it('attaches a page to the task on screen, unless its repository may not have it', async () => {
  const task = { workspaceId: 'one', taskId: 'task' };
  bridge({ [WIKI]: [] });
  expect(await pageTarget(WIKI, task, 'two')).toEqual({ ...task, name: 'Fix the release script' });
  expect(await pageTarget(WIKI, null, 'two')).toEqual({ workspaceId: 'two', taskId: null, name: 'a new task in owner/two' });
  // One that has ended has no box for it.
  bridge({ [WIKI]: [] }, spaces, 'COMPLETED');
  expect(await pageTarget(WIKI, task, 'two')).toEqual({ workspaceId: 'one', taskId: null, name: 'a new task in owner/one' });
  bridge({ [WIKI]: ['one'] });
  expect(await pageTarget(WIKI, task, 'two')).toBe('Not allowed in this repository: pages from wiki.demo.example');
  bridge({});
  expect(await pageTarget(WIKI, task, 'two')).toBe('Shifting could not check which repositories may use this page');
});
