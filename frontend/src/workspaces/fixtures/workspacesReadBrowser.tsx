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
import { flushSync } from 'react-dom';
import { assert, button, element, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { WorkspaceDto } from '../../types';
import WorkspacesPage from '../WorkspacesPage';
import { workspaceFixture } from './workspace';
import '../../index.css';

const words = () => element('.ws-page').textContent ?? '';

/** The Workspaces page before its first read is back, when that fails, and once it could be read. */
export async function run() {
  return runScenarios([
    ['Call nothing empty before it was read, and read again when asked', async () => {
      let answer = Promise.withResolvers<WorkspaceDto[]>();
      const reads: string[] = [];
      Object.defineProperty(window, 'bridge', { configurable: true, value: {
        listWorkspaces: () => { reads.push('watched'); return answer.promise; }, listRetiredWorkspaces: () => { reads.push('retired'); return Promise.resolve([]); },
        listCherryPickExecutions: async () => [], fetchWorkspaceHostingAttention: async () => ({ pullRequests: [] }), onPullRequestsSynced: () => () => {},
      } });
      const view = createFixtureRoot();
      try {
        flushSync(() => view.root.render(<WorkspacesPage onOpen={() => {}} />)); await settle();
        const quiet = () => !words().includes('No watched repositories') && !words().includes('No retired workspaces') && !/\d/.test(element('.ws-tabs').textContent ?? '')
          && !words().includes('Watch a repository');
        assert(quiet() && words().includes('Loading workspaces…'), `Only that it is being read: ${words()}`);
        answer.reject(new Error('GitHub did not answer in time'));
        await until(() => document.querySelector('.slate-state') !== null, 'A failed read says so');
        assert(quiet() && words().includes('Couldn’t load your workspaces') && words().includes('GitHub did not answer in time') && !words().includes('Loading'), `with the reason: ${words()}`);
        button('Retired').click(); await settle();
        assert(quiet() && document.querySelector('.slate-state') !== null, 'and Retired is not called empty either');
        button('Watched').click(); await settle();

        answer = Promise.withResolvers();
        const again = button('Try again'); again.click(); await settle(); again.click(); await settle();
        assert(reads.join() === 'watched,retired,watched,retired' && again.ariaBusy === 'true', `Try again reads both lists once more, once: ${reads.join()}`);
        answer.reject(new Error('Still no answer'));
        await until(() => words().includes('Still no answer') && again.ariaBusy === null, 'What it says next is the latest reason');
        answer = Promise.withResolvers(); answer.resolve([workspaceFixture({ id: 'one', name: 'owner/repo', monitoredOwner: 'owner', monitoredRepo: 'repo' })]);
        button('Try again').click();
        await until(() => document.querySelector('[data-workspace-id="one"]') !== null, 'and then the workspaces are there');
        assert(document.querySelector('.slate-state') === null && words().includes('Watched 1') && words().includes('Retired 0'), `with their counts: ${words()}`);
      }
      finally { view.dispose(); }
    }],
  ]);
}
