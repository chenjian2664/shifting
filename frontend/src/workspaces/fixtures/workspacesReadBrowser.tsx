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
import { assert, button, element, press, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { WorkspaceDto } from '../../types';
import { RelatedWorkspaceView } from '../RelatedWorkspaceView';
import WorkspaceItemLayer from '../WorkspaceItemLayer';
import WorkspacesPage from '../WorkspacesPage';
import { slowAnswers } from './slowAnswers';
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
    ['Retry a clone and unwatch where they were asked for', async () => {
      const { asked, ask } = slowAnswers();
      const one = workspaceFixture({ id: 'one', name: 'repo', monitoredOwner: 'owner', monitoredRepo: 'repo', lastCodeSyncAt: null });
      let watched = true;
      Object.defineProperty(window, 'bridge', { configurable: true, value: {
        listWorkspaces: async () => watched ? [one] : [], listRetiredWorkspaces: async () => watched ? [] : [one], listCherryPickExecutions: async () => [], onPullRequestsSynced: () => () => {},
        fetchWorkspaceHostingAttention: async () => ({ pullRequests: [] }), gitLog: async () => ({ commits: [] }),
        syncWorkspace: async () => { await ask('sync'); return { ...one, lastCodeSyncAt: new Date().toISOString() }; }, removeWorkspace: async () => { await ask('unwatch'); watched = false; },
      } });
      const view = createFixtureRoot();
      const now = Date.now;
      try {
        flushSync(() => view.root.render(<WorkspacesPage onOpen={() => {}} />)); await settle(); await settle();
        assert([...document.querySelectorAll('button')].every(each => each.textContent !== 'Retry clone'), 'A clone that just began is let go on');
        Date.now = () => now() + 61_000;
        for (const tab of [1, 0]) { document.querySelectorAll<HTMLButtonElement>('.ws-tabs [aria-pressed]')[tab].click(); await settle(); }
        const retry = button('Retry clone');
        press(retry); await settle(); press(retry); await settle();
        assert(asked.length === 1 && retry.ariaBusy === 'true' && retry.textContent === 'Retry clone' && document.activeElement === retry, 'Retry waits in place, once');
        asked[0].answer.reject(new Error('No room on this Mac')); await settle();
        assert(element('.ws-card-foot__text').textContent === 'Sync failed just now: No room on this Mac' && retry.ariaBusy === null, `The card says why: ${element('.ws-card-foot__text').textContent}`);

        press(button('Unwatch owner/repo')); await settle();
        const dialog = element<HTMLDialogElement>('dialog');
        press(button('Unwatch', dialog)); await settle();
        assert(button('Unwatch', dialog).ariaBusy === 'true' && button('Cancel', dialog).disabled, 'The question waits');
        asked[1].answer.reject(new Error('A task still runs')); await settle();
        assert(element('.dialog-error', dialog).textContent === 'A task still runs' && document.querySelectorAll('[role="alert"]').length === 1, 'and says there alone why it could not be done');
        press(button('Unwatch', dialog)); await settle(); asked[2].answer.resolve(); await settle();
        assert(document.querySelector('dialog') === null && words().includes('Retired 1'), 'The next try moves it to Retired');
      }
      finally { Date.now = now; view.dispose(); }
    }],
    ['Read a related workspace and an item’s workspace again', async () => {
      let offline = true;
      const answer = async <T,>(value: T): Promise<T> => { if (offline) throw new Error('The helper stopped'); return value; };
      Object.defineProperty(window, 'bridge', { configurable: true, value: {
        getWorkspaceRelationships: () => answer({ links: [], line: [], related: [] }), listWorkspaces: () => answer([]),
        getWorkspace: () => answer(workspaceFixture({ id: 'one', name: 'repo' })), listUnifiedWorkItems: async () => [],
      } });
      const failure = () => document.querySelector('.slate-state')?.textContent;
      const view = createFixtureRoot();
      try {
        flushSync(() => view.root.render(<RelatedWorkspaceView workspaceId="one" relatedWorkspaceId="two" tab="context" />)); await settle();
        assert(failure() === 'Couldn’t load the related workspaceThe helper stoppedTry again', `What could not be read, and why: ${failure()}`);
        offline = false;
        button('Try again').click(); await settle();
        assert(element('[role="status"]').textContent === 'Related workspace unavailable', 'Once it was read, a link that is gone is gone');

        offline = true;
        flushSync(() => view.root.render(<WorkspaceItemLayer target={{ kind: 'work', workspaceId: 'one', itemId: 'gone' }} onClose={() => {}} />)); await settle();
        assert(failure() === 'Couldn’t load this work itemThe helper stoppedTry again', `The layer says so too: ${failure()}`);
        offline = false;
        button('Try again').click(); await until(() => document.querySelector('.work-items__empty') !== null, 'and goes on to the item once its workspace is known');
      }
      finally { view.dispose(); }
    }],
  ]);
}
