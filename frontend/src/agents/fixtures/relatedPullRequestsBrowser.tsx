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
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { parsePullRequestRef, RelatedPrList, useRelatedPullRequests } from '../RelatedPullRequests';
import type { RelatedPullRequestDto } from '../../types';
import { assert, changeInput, settle } from '../../fixtures/harness';
import { pr as storedPr } from '../../pulls/fixtures/pullRequest';
import '../../css/base.css';

const pr = (number: number, title: string, state = 'open', draft = false): RelatedPullRequestDto['pullRequest'] =>
  ({ number, title, state, draft, checks: { passed: 39, failed: 0, pending: 2, skipped: 3 }, body: null });
const items: RelatedPullRequestDto[] = [
  { relation: 'THIS', direction: null, repo: 'acme/query-engine-internal', pullRequest: pr(912, 'Backport: Fix dynamic filter pruning when the probe side is empty'), task: null },
  { relation: 'STARTED_FROM_HERE', direction: 'UPSTREAM', repo: 'query-engine/query-engine',
    pullRequest: pr(48210, 'Cover dynamic filter pruning when the probe side is empty in connector tests', 'open', true), task: null },
  { relation: 'STARTED_FROM_HERE', direction: 'DOWNSTREAM', repo: 'acme/query-engine-analytics', pullRequest: null,
    task: { workspaceId: 'analytics', taskId: 'running-task', title: 'Check dynamic filter pruning in the analytics fork after the backport', state: 'RUNNING' } },
  { relation: 'MENTIONED', direction: null, repo: 'query-engine/query-engine', pullRequest: pr(47755, 'Fix dynamic filter pruning when the probe side is empty', 'merged'), task: null },
  { relation: 'MENTIONED', direction: null, repo: 'query-engine/query-engine', pullRequest: pr(47612, 'Add dynamic filter metrics to EXPLAIN ANALYZE output', 'merged'), task: null },
  { relation: 'MENTIONED', direction: null, repo: 'query-engine/query-engine', pullRequest: pr(47801, 'Remove deprecated dynamic filter session properties'), task: null },
  { relation: 'MENTIONED', direction: null, repo: 'acme/query-engine-internal', pullRequest: pr(897, 'Backport: Skip dynamic filter collection for broadcast joins', 'closed'), task: null },
  { relation: 'LINKED', direction: null, repo: 'acme/query-engine-internal', pullRequest: { number: 905, title: 'acme/query-engine-internal#905', state: 'unknown', draft: false, checks: null, body: null }, task: null },
];

function LinkedToTask() {
  const related = useRelatedPullRequests('workspace', 'task');
  return <RelatedPrList items={related.items} current={null} ownRepo="acme/query-engine-internal" onPick={() => {}} onUnlink={related.unlink} />;
}

export async function run() {
  const host = document.createElement('main');
  host.style.cssText = 'width:360px;margin:20px';
  document.body.append(host);
  const root = createRoot(host);
  const originalBridge = window.bridge;
  // The pull request list's stored rows: one new match, and one that is already related and must stay out of the results.
  const stored = [storedPr({ id: 1, repo: 'query-engine/query-engine', number: 48900, title: 'Push dynamic filter pruning into the table scan' }),
    storedPr({ id: 2, repo: 'query-engine/query-engine', number: 48210, title: 'Cover dynamic filter pruning when the probe side is empty in connector tests' })];
  Object.assign(window, { bridge: { ...originalBridge, fetchPrs: async () => ({ pullRequests: stored, page: 0, pageSize: 100, totalPullRequests: stored.length }) } });
  const picked: RelatedPullRequestDto[] = [];
  const linked: string[] = [];
  const refusal = Promise.withResolvers<void>();
  let asked = 0;
  const unlinked: number[] = [];
  try {
    flushSync(() => root.render(<RelatedPrList items={items} current={{ repo: 'acme/query-engine-internal', number: 912 }}
      ownRepo="acme/query-engine-internal" onPick={item => picked.push(item)}
      onLink={async (repo, number) => { if (number === 7) { asked++; await refusal.promise; } linked.push(`${repo}#${number}`); }} onUnlink={item => unlinked.push(item.pullRequest?.number ?? 0)} />));
    await settle();
    const heads = [...host.querySelectorAll('.rel-group__head')].map(head => head.textContent);
    assert(heads.join(',') === 'Pull requests,Started from here,Mentioned,Linked by you', `Grouped by how each relates, empty groups hidden (${heads.join(',')})`);
    assert(host.querySelectorAll('[aria-label="Mentioned"] [role="option"]').length === 2 && host.textContent?.includes('Show 2 more') === true, 'Long Mentioned folds to two rows');
    const linkedRow = [...host.querySelectorAll('.rel-row')].find(row => row.textContent?.includes('#905'));
    assert(linkedRow !== undefined, 'A linked PR not read yet is listed');
    linkedRow.querySelector<HTMLButtonElement>('.rel-unlink')?.click(); await settle();
    assert(unlinked.join() === '905' && picked.length === 0, 'Unlink removes the link without opening the PR');
    [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Link pull request')?.click(); await settle();
    const input = host.querySelector<HTMLInputElement>('[aria-label="Pull request to link"]');
    assert(input !== null && document.activeElement === input, 'Link pull request opens a focused input');
    assert(host.querySelector('.rel-link-form .pulls-search input[type="search"]') === input && !host.textContent?.includes('Nothing is written to GitHub'),
      'Link reuses the pull request search box, with no note under it');
    changeInput(input, 'not a pull request'); await settle();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await settle();
    assert(host.textContent?.includes('No pull request matches. Paste a URL or owner/repo#123.') === true && linked.length === 0, 'Anything else is refused before it is sent');
    // Words search the pull request list's stored rows, leaving out the ones already related.
    changeInput(input, 'dynamic filter'); await settle();
    const found = [...host.querySelectorAll<HTMLButtonElement>('.rel-link-results [role="option"]')];
    assert(found.length === 1 && found[0].textContent?.includes('#48900') === true, `Search lists matching pull requests that are not related yet (${found.length})`);
    found[0].click(); await settle();
    assert(linked.join() === 'query-engine/query-engine#48900', 'Picking a match links it');
    [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Link pull request')?.click(); await settle();
    const again = host.querySelector<HTMLInputElement>('[aria-label="Pull request to link"]');
    assert(again !== null, 'Link pull request opens the search box again');
    changeInput(again, 'owner/repo#7'); await settle();
    again.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await settle();
    for (const key of ['Enter', 'Escape']) { again.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); await settle(); }
    refusal.reject(new Error('GitHub did not answer')); await settle();
    assert(asked === 1 && host.querySelector('[role="alert"]')?.textContent === 'GitHub did not answer' && again.value === 'owner/repo#7' && document.activeElement === again,
      'A link that failed says why, and leaves the words and the keyboard where they were');
    changeInput(again, 'https://github.com/query-engine/query-engine/pull/47801/files'); await settle();
    again.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await settle();
    assert(linked.at(-1) === 'query-engine/query-engine#47801' && host.querySelector('[aria-label="Pull request to link"]') === null, 'A URL links the pull request');
    assert(JSON.stringify(parsePullRequestRef(' owner/repo#12 ')) === JSON.stringify({ repo: 'owner/repo', number: 12 }) && parsePullRequestRef('owner/repo#0') === null
      && parsePullRequestRef('https://github.com/owner/repo/issues/3') === null, 'Only pull request references parse');
    assert(host.querySelector('.rel-row.is-current')?.textContent?.includes('#912') === true, 'The PR on screen is marked');
    const running = [...host.querySelectorAll('.rel-row')].find(row => row.textContent?.includes('analytics'));
    assert(running?.textContent?.includes('Running') === true && running.querySelector('.rel-row__title.is-task') !== null, 'A linked task without a PR shows as running');
    const rows = [...host.querySelectorAll<HTMLElement>('.rel-row[role="option"]')];
    const wide = rows.filter(row => row.scrollWidth > row.clientWidth + 1);
    assert(wide.length === 0, `Rows never scroll sideways in the list (${wide.length})`);
    rows[0].focus();
    rows[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    assert(document.activeElement === rows[1], 'Arrow keys move between rows');
    rows[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await settle();
    assert(picked.at(-1)?.pullRequest?.number === 48210, 'Enter picks the row');

    // A link that could not be taken away stays, so the page has to say that it was asked for.
    Object.assign(window, { bridge: { ...originalBridge, getRelatedPullRequests: async () => items, unlinkTaskPullRequest: async () => { throw new Error('The task has gone'); } } });
    const said: string[] = [];
    window.addEventListener('shifting:said', event => { said.push((event as CustomEvent<string>).detail); }, { once: true });
    flushSync(() => root.render(<LinkedToTask />)); await settle();
    host.querySelector<HTMLButtonElement>('.rel-unlink')?.click(); await settle();
    assert(said.join() === 'Couldn’t unlink #905. The task has gone', `It says why it is still linked: ${said.join()}`);
    return [{ name: 'related pull requests list' }];
  }
  finally { flushSync(() => root.unmount()); host.remove(); Object.assign(window, { bridge: originalBridge }); }
}
