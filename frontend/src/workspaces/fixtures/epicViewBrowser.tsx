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
import { createFixtureRoot } from '../../fixtures/reactFixture';
import EpicView, { EpicWork } from '../EpicView';
import { useUnmarkEpic } from '../useUnmarkEpic';
import { GOALS_CHANGED } from '../../workitems/changes';
import type { CreateWorkItem, EpicChildDto, EpicRecordDto, WorkItemDecision, WorkItemDto, GoalItemDto } from '../../workitems/contracts';
import { issueAttentionItem } from '../../home/attention';
import type { Bridge } from '../../types';
import { assert, changeInput, settle, until, element, press, button as findButton } from '../../fixtures/harness';
import { slowAnswers } from './slowAnswers';
import '../../css/base.css';

const NOW = '2026-10-01T08:00:00Z';
const EPIC_ID = 'ISSUE:github.com:24918';
const epic = issueAttentionItem({ id: 24918, epicId: EPIC_ID, number: 24918, title: 'Iceberg REST catalog: cache metadata', isEpic: true, developmentTask: null, body: '',
  author: 'wren-d', authorAvatarUrl: '', htmlUrl: '', labels: [], assignees: [], commentCount: 0, createdAt: NOW, updatedAt: NOW }, 'owner/repository', 'workspace');
const link = (kind: GoalItemDto['kind'], key: string, label: string, state: GoalItemDto['state'], status: string): GoalItemDto => ({
  kind, key, label, title: label, state, status, blocked: false, url: null, activity: null, addedAt: NOW });
const work = (id: string, title: string, state: WorkItemDto['state'], epicRank: number, extra: Partial<WorkItemDto> = {}): WorkItemDto => ({
  id, workspaceId: 'workspace', isEpic: false, contextLinks: [], title, kind: 'DEVELOP', acceptanceCriteria: '', completionRule: 'MERGED_DELIVERY', state, revision: 0, links: [],
  history: [], createdAt: NOW, updatedAt: NOW, priority: 'NORMAL', blockedBy: [], epicId: EPIC_ID, epicRank, ...extra });
const CANDIDATE = link('ISSUE', 'owner/repository#24977', '#24977', 'IDLE', 'Open');
const child = (number: number, title: string, status: string): EpicChildDto => ({
  identity: `ISSUE:github.com:${number}`, kind: 'ISSUE', key: `owner/repository#${number}`, label: `#${number}`, title, status, closed: status === 'Closed', url: null });


const button = (label: string) => findButton(label, document, `Missing button ${label}`);
function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.epic-view > .item-list > [data-row] > .epic-row')];
}
function row(title: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('.epic-row')].find(value => value.querySelector('.item-row__title')?.textContent?.startsWith(title));
  assert(found !== undefined, `Missing row ${title}`);
  return found;
}
const accept = (title: string): HTMLButtonElement | undefined => [...row(title).querySelectorAll('button')].find(value => value.textContent === 'Accept');
async function wait(milliseconds: number): Promise<void> {
  await new Promise(resolve => window.setTimeout(resolve, milliseconds));
  await settle();
}

function UnmarkProbe({ items, onUnmark }: { items: WorkItemDto[]; onUnmark: () => Promise<void> }) {
  const unmark = useUnmarkEpic(() => ({ listWorkItems: async () => items }));
  return <>
    <button type="button" onClick={() => unmark.request('workspace', EPIC_ID, onUnmark)}>Unmark the Epic</button>
    <button type="button" onClick={() => unmark.request('workspace', 'ISSUE:github.com:1', onUnmark)}>Unmark an empty Epic</button>
    {unmark.dialog}
  </>;
}

export async function run(): Promise<boolean> {
  const { root, dispose: disposeRoot } = createFixtureRoot();
  const calls: string[] = [];
  const details: string[] = [];
  let items = [
    work('a', 'Cache table metadata', 'DONE', 0, { links: [link('PULL_REQUEST', 'owner/repository#24950', '#24950', 'MERGED', 'Merged')] }),
    work('b', 'Invalidate on DDL', 'WORKING', 1, { links: [link('ISSUE', 'owner/repository#24931', '#24931', 'WORKING', 'Open'), link('TASK', 'task-1', 'Task', 'WORKING', 'Running')] }),
    work('c', 'Coordinator broadcast', 'WORKING', 2, { links: [link('PULL_REQUEST', 'owner/repository#24990', '#24990', 'MERGED', 'Merged')] }),
    work('d', 'Benchmark warm cache', 'PLANNED', 3, { blockedBy: ['b'] }),
    work('e', 'Old spike', 'DROPPED', 4),
    work('elsewhere', 'Another Epic', 'PLANNED', 0, { epicId: 'JIRA:4:site:10' }),
  ];
  const render = (): void => flushSync(() => root.render(<EpicView epic={epic} workspaceId="workspace" repository="owner/repository" work={items} needsYou={new Set()}
    goals={{
      createWork: async (request: CreateWorkItem) => {
        calls.push(`create ${request.title} ${request.epicId} ${request.kind} [${request.acceptanceCriteria}] ${request.completionRule}`);
        const created = work(request.id, request.title, 'PLANNED', 9);
        items = [...items, created];
        render();
        return created;
      },
      decideWork: async (target: WorkItemDto, command: WorkItemDecision) => {
        calls.push(['decide', target.id, command.action, command.acceptanceCriteria, command.completionRule, command.blocker, command.releaseDependents]
          .filter(part => part !== undefined).join(' '));
        details.push(command.detail);
        const state = command.action === 'ACCEPT' ? 'DONE' : command.action === 'DROP' ? 'DROPPED' : command.action === 'REOPEN' ? 'WORKING' : target.state;
        const blockedBy = command.action === 'UNBLOCK' ? target.blockedBy.filter(value => value !== command.blocker)
          : command.action === 'BLOCK' && command.blocker !== undefined ? [...target.blockedBy, command.blocker] : target.blockedBy;
        const updated = { ...target, state, blockedBy, revision: target.revision + 1 };
        items = items.map(value => (value.id === target.id ? updated : value));
        render();
        return updated;
      },
      search: async () => [CANDIDATE],
    }}
    epicTitle={id => (id === 'JIRA:4:site:10' ? 'Parquet lazy decode' : null)} onOpenTask={taskId => calls.push(`open task ${taskId}`)}
    onStartIssue={(number, instruction, replaces) => calls.push(`start issue ${number} [${instruction}] ${replaces}`)}
    onStartWork={(itemId, draft) => calls.push(`start work ${itemId} [${draft}]`)} onShowSource={() => calls.push('show source')} />));
  window.bridge = {
    joinEpic: async (_workspaceId: string, epicId: string, kind: string, key: string) => {
      calls.push(`join ${epicId} ${kind} ${key}`);
      const joined = work('f', 'Expose cache metrics', 'PLANNED', 6, { links: [CANDIDATE] });
      items = [...items, joined];
      render();
      return { item: joined, movedFrom: 'JIRA:4:site:10' };
    },
    orderEpicWork: async (_workspaceId: string, _epicId: string, ids: string[]): Promise<WorkItemDto[]> => {
      calls.push(`order ${ids.join(',')}`);
      items = items.map(value => (ids.includes(value.id) ? { ...value, epicRank: ids.indexOf(value.id) } : value));
      render();
      return [];
    },
    removeFromEpic: async (_workspaceId: string, id: string): Promise<WorkItemDto | null> => {
      calls.push(`remove ${id}`);
      items = items.filter(value => value.id !== id);
      render();
      return null;
    },
  } as unknown as Bridge;
  try {
    render(); await settle();
    const view = element('.epic-view');
    assert(view.ariaLabel === 'Epic: Iceberg REST catalog: cache metadata' && view.textContent?.includes('Iceberg REST catalog') === false, 'The Epic’s name is for screen readers, since the head over it shows it');
    assert(element('.epic-view__filters').textContent === 'All4Planned1In progress2Done1' && document.querySelector('.epic-view__ready') === null,
      `Only the filters count the work: ${element('.epic-view__filters').textContent}`);
    const bar = element('.epic-progress');
    const [done, working] = [...bar.children].map(child => (child as HTMLElement).getBoundingClientRect().width);
    assert(Math.abs(done - bar.getBoundingClientRect().width / 4) < 1 && Math.abs(working - bar.getBoundingClientRect().width / 2) < 1, 'The bar is done, then working, over planned');
    assert(JSON.stringify(rows().map(value => value.querySelector('.item-row__title > span')?.textContent)) ===
      JSON.stringify(['Cache table metadata', 'Invalidate on DDL', 'Coordinator broadcast', 'Benchmark warm cache']), 'Open and done work in the Epic\'s order; dropped and other Epics\' work apart');
    assert(element('.epic-view__dropped > summary').textContent === '1 dropped', 'Dropped work folds away');
    assert(document.querySelector('.epic-view__found') === null && document.querySelector('.epic-row__upstream') === null, 'Without children read there is no strip');
    assert(row('Invalidate on DDL').querySelector('.epic-state.slate-spinner') !== null && !/running|in progress/i.test(row('Invalidate on DDL').textContent ?? '')
      && row('Invalidate on DDL').ariaLabel?.includes('In progress · running') === true, 'A running task turns the icon, which says it once; the row’s name has the words');
    assert(row('Invalidate on DDL').querySelector('.card-key')?.textContent === '#24931', 'Work from an issue names it');
    assert(row('Benchmark warm cache').querySelector('.card-key') === null, 'Work without a source shows no reference');
    assert(row('Benchmark warm cache').querySelector('.card-local') !== null && row('Invalidate on DDL').querySelector('.card-local') === null,
      'Work without an issue or ticket is Local');
    assert(row('Benchmark warm cache').textContent?.includes('after Invalidate on DDL') === true, 'Blocked work says what it waits on');
    assert(accept('Cache table metadata') === undefined && row('Cache table metadata').textContent?.includes('#24950 merged') === true, 'Done work keeps its merge');

    const showing = (label: string): HTMLButtonElement => {
      const found = [...document.querySelectorAll<HTMLButtonElement>('.epic-view__filters > button')].find(value => value.textContent?.startsWith(label));
      assert(found !== undefined, `Missing filter ${label}`);
      return found;
    };
    assert(showing('Planned').textContent === 'Planned1' && showing('All').textContent === 'All4', 'Each filter counts its work, dropped work apart');
    showing('Planned').click(); await settle();
    assert(rows().length === 1 && rows()[0].textContent?.includes('Benchmark warm cache') === true, 'A filter lists one state');
    showing('Done').click(); await settle();
    showing('In progress').click(); await settle();
    assert(rows().length === 2, 'Work in progress lists alone');
    showing('All').click(); await settle();

    // Run starts work where it starts; an attempt under way opens instead, and concluded work does not run.
    assert(row('Invalidate on DDL').querySelector('[aria-label="Run Invalidate on DDL"]') === null, 'Work with a task under way offers no Run');
    button('Open the task for Invalidate on DDL').click(); await settle();
    assert(calls.at(-1) === 'open task task-1', `Open task opens the attempt under way: ${calls.at(-1)}`);
    button('Run Benchmark warm cache').click(); await settle();
    assert(calls.at(-1) === 'start work d [Benchmark warm cache]', `Work without a source starts a task with its title: ${calls.at(-1)}`);
    assert(row('Cache table metadata').querySelector('[aria-label^="Run "]') === null, 'Done work does not run');

    accept('Coordinator broadcast')?.click(); await settle();
    assert(calls.at(-1) === 'decide c ACCEPT Coordinator broadcast', `Accept settles quick-added work against its title: ${calls.at(-1)}`);
    assert(showing('Done').textContent === 'Done2', 'Accepted work counts as done');

    button('Move Benchmark warm cache up').click(); await settle();
    assert(calls.at(-1) === 'order a,b,d,c,e', `Moving swaps neighbours and keeps every item: ${calls.at(-1)}`);

    const waits = element<HTMLSelectElement>('.epic-row__wait', row('Benchmark warm cache'));
    waits.value = 'unblock:b';
    waits.dispatchEvent(new Event('change', { bubbles: true })); await settle();
    assert(calls.at(-1) === 'decide d UNBLOCK b', `Blockers are edited in the Epic view: ${calls.at(-1)}`);
    assert(row('Benchmark warm cache').textContent?.includes('after') === false, 'Unblocked work waits on nothing');

    button('Drop Benchmark warm cache').click(); await settle();
    const dialog = element<HTMLDialogElement>('dialog.sh-confirm-dialog');
    assert(dialog.open && dialog.textContent?.includes('Drop "Benchmark warm cache"?') === true, 'Dropping asks for a reason first');
    changeInput(element<HTMLInputElement>('input', dialog), 'Numbers came from the cache test');
    button('Drop').click(); await settle();
    assert(calls.at(-1) === 'decide d DROP true', `Dropping releases what waited on it: ${calls.at(-1)}`);
    assert(element('.epic-view__dropped > summary').textContent === '2 dropped', 'Dropped work joins the folded list');

    button('Remove Cache table metadata from the Epic').click(); await settle();
    assert(calls.at(-1) === 'remove a' && !rows().some(value => value.textContent?.includes('Cache table metadata')), 'Remove takes work out of the Epic');

    const input = element<HTMLInputElement>('.epic-view__new input');
    changeInput(input, '  Profile the reader  ');
    element<HTMLFormElement>('.epic-view__new').requestSubmit(); await wait(20);
    assert(calls.at(-1) === 'create Profile the reader ISSUE:github.com:24918 DEVELOP [] MERGED_DELIVERY', `Quick add takes a title: ${calls.at(-1)}`);
    assert(input.value === '' && rows().some(value => value.textContent?.includes('Profile the reader')), 'The new work joins the list and the field clears');

    button('Add existing').click(); await wait(250);
    button('GitHub issues').click(); await wait(250);
    const result = element('.goal-result');
    assert(result.textContent?.includes('#24977') === true, 'Add existing finds sources');
    element<HTMLButtonElement>('button', result).click(); await wait(20);
    assert(calls.at(-1) === 'join ISSUE:github.com:24918 ISSUE owner/repository#24977', `Add existing joins the Epic: ${calls.at(-1)}`);
    assert(element('.epic-view__notice').textContent === 'Moved here from Parquet lazy decode', 'Work taken from another Epic says so');


    // The source's children: read when the view opens, joined only on Sync, and labelled with where the source has them.
    let record: EpicRecordDto = {
      id: EPIC_ID, children: [child(24931, 'Invalidate on DDL', 'Open'), child(24960, 'Document the cache', 'Closed'), child(24961, 'Expose metrics', 'Open')],
      synced: ['ISSUE:github.com:24931', 'ISSUE:github.com:24970'], former: [child(24970, 'Old parent link', 'Open')], childrenReadAt: NOW, childrenTruncated: false,
      offered: true, concludedAt: null, outcome: '', proposals: [], breakingDown: false, breakdownError: null, story: null,
    };
    items = [
      work('p', 'Invalidate on DDL', 'WORKING', 0, { links: [link('ISSUE', 'owner/repository#24931', '#24931', 'WORKING', 'Open')] }),
      work('q', 'Old parent link', 'PLANNED', 1, { links: [link('ISSUE', 'owner/repository#24970', '#24970', 'IDLE', 'Open'), link('TASK', 'task-9', 'Task', 'ENDED', 'Ended'),
        link('TASK', 'task-10', 'Task', 'UNKNOWN', 'Unavailable')] }),
      work('o', 'Docs site update', 'PLANNED', 2, { links: [link('ISSUE', 'other/docs#3', 'other/docs#3', 'IDLE', 'Open')] }),
    ];
    window.bridge = {
      getEpic: async (): Promise<EpicRecordDto> => ({ ...record, children: [], former: [], offered: false }),
      refreshEpicChildren: async (_workspaceId: string, epicId: string, connectionId: string | null) => {
        calls.push(`children ${epicId} ${connectionId}`);
        return record;
      },
      syncEpicChildren: async () => {
        calls.push('sync');
        items = [...items, work('r', 'Document the cache', 'PLANNED', 2, { links: [link('ISSUE', 'owner/repository#24960', '#24960', 'IDLE', 'Closed')] }),
          work('s', 'Expose metrics', 'PLANNED', 3, { links: [link('ISSUE', 'owner/repository#24961', '#24961', 'IDLE', 'Open')] })];
        record = { ...record, synced: [...record.synced, 'ISSUE:github.com:24960', 'ISSUE:github.com:24961'], offered: false };
        render();
        return record;
      },
      dismissEpicChildren: async () => {
        calls.push('dismiss');
        record = { ...record, offered: false };
        return record;
      },
    } as unknown as Bridge;
    const reopen = async (): Promise<void> => {
      flushSync(() => root.render(<></>));
      render(); await wait(20);
    };
    await reopen();
    assert(calls.at(-1) === `children ${EPIC_ID} null`, `Opening the view reads the Epic's children: ${calls.at(-1)}`);
    assert(element('.epic-view__found').textContent?.includes('Found in GitHub · 2') === true, `The strip counts the children not synced: ${element('.epic-view__found').textContent}`);
    assert(row('Invalidate on DDL').querySelector('.epic-row__upstream')?.textContent === 'GitHub: Open', 'Synced work shows where the source has it');
    assert(row('Old parent link').querySelector('.epic-row__upstream')?.textContent === 'no longer a child', 'Work whose child the source dropped stays, marked');
    assert(rows().length === 3, 'Nothing joins on its own');
    button('Run Invalidate on DDL').click(); await settle();
    assert(calls.at(-1) === 'start issue 24931 [Invalidate on DDL] undefined', `Work from an issue starts as the issue's task: ${calls.at(-1)}`);
    assert(row('Old parent link').querySelectorAll('.epic-row__task').length === 1, 'Nothing offers to open a deleted task');
    button('Run Old parent link').click(); await settle();
    assert(calls.at(-1) === 'start issue 24970 [Old parent link] task-9', `Another attempt names the ended one: ${calls.at(-1)}`);
    assert(row('Docs site update').querySelector('[aria-label^="Run "]') === null, 'An issue of another repository does not run from here');
    button('Not now').click(); await settle();
    assert(calls.at(-1) === 'dismiss' && document.querySelector('.epic-view__found') === null, 'Not now hides the strip');

    record = { ...record, offered: true };
    await reopen();
    button('Sync').click(); await wait(20);
    assert(calls.at(-1) === 'sync' && document.querySelector('.epic-view__found') === null && rows().length === 5, 'Sync makes the children work and the strip goes');
    const closedChild = row('Document the cache');
    assert(closedChild.querySelector('.epic-row__upstream')?.textContent === 'GitHub: Closed', 'A child closed upstream says so');
    assert(accept('Expose metrics') === undefined, 'An open child offers no Accept');
    accept('Document the cache')?.click(); await settle();
    assert(calls.at(-1) === 'decide r ACCEPT Document the cache ACCEPTED_RESULT' && details.at(-1) === 'Closed on GitHub',
      `Accepting a closed child settles it as an accepted result: ${calls.at(-1)} / ${details.at(-1)}`);

    // Suggest asks the Development model; what it proposes waits until each proposal is accepted or dismissed.
    let polled = 0;
    window.bridge = {
      ...window.bridge,
      proposeEpicWork: async (_workspaceId: string, epicId: string, connectionId: string | null) => {
        calls.push(`propose ${epicId} ${connectionId}`);
        record = { ...record, breakingDown: true };
        return record;
      },
      getEpic: async (): Promise<EpicRecordDto> => {
        polled++;
        const proposal = (id: string, title: string, doneWhen: string, parts: Partial<EpicRecordDto['proposals'][number]> = {}): EpicRecordDto['proposals'][number] => ({
          id, title, doneWhen, description: `What ${title} changes.`, background: null, evidence: null, reproduceSteps: null, ...parts });
        record = { ...record, breakingDown: false, proposals: [
          proposal('proposal-1', 'Expose cache metrics', 'Hits and misses are reported', { description: 'Report cache hits and misses per catalog.\n\n- Count them in the cache',
            evidence: 'The Epic asks for cache visibility.' }),
          proposal('proposal-2', 'Tune the cache', 'Reads are faster'), proposal('proposal-3', 'Document the metrics', 'The guide lists them'),
          proposal('proposal-4', 'Alert on cold caches', 'A cold cache raises an alert')] };
        return record;
      },
      acceptEpicProposal: async (_workspaceId: string, _epicId: string, proposalId: string) => {
        calls.push(`accept proposal ${proposalId}`);
        record = { ...record, proposals: record.proposals.filter(proposal => proposal.id !== proposalId) };
        return record;
      },
      dismissEpicProposal: async (_workspaceId: string, _epicId: string, proposalId: string) => {
        calls.push(`dismiss proposal ${proposalId}`);
        record = { ...record, proposals: record.proposals.filter(proposal => proposal.id !== proposalId) };
        return record;
      },
    } as unknown as Bridge;
    button('Suggest').click(); await settle();
    assert(calls.at(-1) === `propose ${EPIC_ID} null` && element('.epic-view__proposals').textContent?.includes('Suggesting work…') === true
      && document.querySelectorAll('.epic-proposal__skeleton').length === 3, `Suggest starts the Epic's breakdown: ${calls.at(-1)}`);
    await wait(1_150);
    assert(polled > 0 && element('.epic-view__proposals-title').textContent === 'Suggested4', 'The proposals arrive while the view is open');
    assert(rows().length === 5, 'Nothing becomes work before it is accepted');
    // Several proposals are accepted at once, one after another, each as Local work.
    button('Accept all');
    element<HTMLInputElement>('[aria-label="Select Document the metrics"]').click(); await settle();
    element<HTMLInputElement>('[aria-label="Select Alert on cold caches"]').click(); await settle();
    press(button('Accept 2')); await wait(20);
    assert(document.activeElement !== button('Accept all'), 'The next Return does not take all the others too');
    assert(calls.slice(-2).join() === 'accept proposal proposal-3,accept proposal proposal-4', `Picked proposals are accepted in order: ${calls.slice(-2).join()}`);
    assert(element('.epic-view__notice').textContent === 'Added 2 Local work items to this Epic.' && element('.epic-view__proposals-title').textContent === 'Suggested2',
      'Accepting says what joined and leaves the rest suggested');
    const folded = element<HTMLButtonElement>('.epic-proposal__text');
    assert(document.querySelector('.epic-proposal__detail') === null && element('.epic-proposal__done').textContent === 'Hits and misses are reported',
      'A proposal starts folded to its title and what it is done when');
    folded.click(); await settle();
    const parts = [...document.querySelectorAll('.epic-proposal__section > h4')].map(value => value.textContent).join('|');
    assert(parts === 'Description|Done when|Evidence', `An open proposal shows each part it has, in the work item's order: ${parts}`);
    assert(element('.epic-proposal__detail').textContent?.includes('Report cache hits and misses per catalog.') === true
      && element('.epic-proposal__section li').textContent === 'Count them in the cache', 'The description is the context the agent reads, rendered as Markdown');
    const proposed = (title: string): HTMLElement => {
      const found = [...document.querySelectorAll<HTMLElement>('.epic-proposal')].find(value => value.textContent?.includes(title));
      assert(found !== undefined, `Missing proposal ${title}`);
      return found;
    };
    findButton('Accept as Local', proposed('Expose cache metrics')).click(); await settle();
    button('Dismiss Tune the cache').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })); await settle();
    assert(calls.at(-1) === 'accept proposal proposal-1', `Accept makes the proposal work, and the second press of a double click is not for the next one: ${calls.at(-1)}`);
    assert(element('.epic-view__proposals-head').querySelector('button') === null && document.querySelector('.epic-proposal > input') === null, 'With one left there is nothing to pick, and nothing to do to all of them');
    button('Dismiss Tune the cache').click(); await settle();
    assert(calls.at(-1) === 'dismiss proposal proposal-2' && document.querySelector('.epic-view__proposals') === null, 'Dismissing the last proposal folds the list away');
    // An ask that finds no more work worth suggesting says so instead of showing nothing.
    assert(document.querySelector('.epic-view__nothing') === null, 'Nothing is said before an ask comes back empty');
    window.bridge = {
      ...window.bridge,
      proposeEpicWork: async () => {
        record = { ...record, proposals: [], breakingDown: false, breakdownNote: 'No more valuable work to suggest. Every cache the Epic names already has work.' };
        return record;
      },
    } as unknown as Bridge;
    button('Suggest').click(); await settle();
    assert(element('.epic-view__nothing').textContent === 'No more valuable work to suggest. Every cache the Epic names already has work.'
      && document.querySelector('.epic-view__proposals') === null && rows().length === 5, 'An empty answer is reported, and adds no work');
    record = { ...record, breakdownNote: null };

    // With all its work done the Epic concludes, recording what it delivered, and offers closing its issue.
    assert(document.querySelector('.epic-view__ready') === null, 'Unfinished work offers no Conclude');
    items = [work('p', 'Invalidate on DDL', 'DONE', 0), work('s', 'Expose metrics', 'DONE', 1), work('x', 'Old spike', 'DROPPED', 2)];
    record = { ...record, offered: false };
    window.bridge = {
      ...window.bridge,
      getEpic: async (): Promise<EpicRecordDto> => record,
      concludeEpic: async (_workspaceId: string, epicId: string, outcome: string) => {
        calls.push(`conclude ${epicId}`);
        details.push(outcome);
        record = { ...record, concludedAt: NOW, outcome: outcome.trim() };
        return record;
      },
      closeWorkspaceIssue: async (_workspaceId: string, number: number) => { calls.push(`close ${number}`); },
    } as unknown as Bridge;
    await reopen();
    assert(element('.epic-view__ready > span').textContent === 'All 2 done · ready to conclude', 'Dropped work does not hold the Epic open');
    button('Conclude Epic').click(); await settle();
    const concluding = element<HTMLDialogElement>('dialog.sh-confirm-dialog');
    const outcome = element<HTMLTextAreaElement>('textarea', concluding);
    assert(outcome.value === 'All 2 work items done:\n- Invalidate on DDL\n- Expose metrics', `The outcome starts from the done work: ${outcome.value}`);
    button('Conclude').click(); await settle();
    assert(calls.at(-1) === `conclude ${EPIC_ID}` && details.at(-1) === outcome.value, `Concluding records the outcome: ${calls.at(-1)}`);
    const concluded = element('.epic-view__concluded');
    assert(concluded.textContent?.includes('Concluded') === true && element('.epic-view__outcome').textContent === outcome.value.trim()
      && document.querySelector('.epic-view__ready') === null,
      'The view shows the conclusion in place of Conclude');
    button('Close #24918 on GitHub').click(); await settle();
    assert(calls.at(-1) === 'close 24918', `Closing the issue is its own action: ${calls.at(-1)}`);
    assert(concluded.querySelector('.story-button') === null, 'No story shows before one is drafted');
    record = { ...record, story: { workspaceId: 'ws1', artifactId: 'story-1' } };
    await reopen();
    assert(element('.epic-view__concluded-head .story-button').textContent === 'Story', 'A drafted story opens from the concluded Epic');

    // Unmarking an Epic with work asks first, naming what leaves and what goes.
    let unmarks = 0;
    const unmarked = (): number => unmarks;
    flushSync(() => root.render(<UnmarkProbe items={[work('x', 'Started', 'WORKING', 0), work('y', 'Only here', 'PLANNED', 1)]}
      onUnmark={async () => { unmarks++; }} />));
    button('Unmark an empty Epic').click(); await wait(20);
    assert(unmarked() === 1 && document.querySelector('dialog.sh-confirm-dialog') === null, 'An Epic without work unmarks at once');
    button('Unmark the Epic').click(); await wait(20);
    const confirm = element<HTMLDialogElement>('dialog.sh-confirm-dialog');
    assert(confirm.textContent?.includes('2 work items leave the Epic. All work items, descriptions and task history stay') === true, `Confirm says what goes: ${confirm.textContent}`);
    assert(unmarked() === 1, 'Nothing is unmarked before the user confirms');
    button('Unmark').click(); await settle();
    assert(unmarked() === 2 && document.querySelector('dialog.sh-confirm-dialog') === null, 'Confirming unmarks it');
    return true;
  }
  finally { disposeRoot(); }
}

const RECORD: EpicRecordDto = { id: EPIC_ID, children: [], synced: [], former: [], childrenReadAt: NOW, childrenTruncated: false, offered: false, concludedAt: null, outcome: '', proposals: [],
  breakingDown: false, breakdownError: null, story: null };
const WORK = [work('a', 'Cache table metadata', 'DONE', 0), work('b', 'Invalidate on DDL', 'WORKING', 1),
  work('c', 'Coordinator broadcast', 'WORKING', 2, { links: [link('PULL_REQUEST', 'owner/repository#24990', '#24990', 'MERGED', 'Merged')] }),
  work('d', 'Benchmark warm cache', 'PLANNED', 3), work('e', 'Old spike', 'DROPPED', 4)];

/** An Epic whose every change waits for the test's own answer. */
function slowEpic() {
  const { root, dispose } = createFixtureRoot();
  const { asked, ask } = slowAnswers();
  let items = WORK;
  /** Set while the page does not read what changed. */
  let unread: WorkItemDto[] | null = null;
  const change = (next: WorkItemDto[]): void => { if (unread !== null) { unread = next; return; } items = next; render(); };
  const goals = {
    createWork: async ({ id, title }: CreateWorkItem) => { await ask(`create ${title}`); const made = work(id, title, 'PLANNED', 9); change([...items, made]); return made; }, search: async () => [],
    decideWork: async (target: WorkItemDto, command: WorkItemDecision) => {
      await ask(`${command.action} ${target.id}`);
      change(items.map(value => value.id === target.id ? { ...value, state: command.action === 'DROP' ? 'DROPPED' : command.action === 'REOPEN' ? 'WORKING' : 'DONE' } : value));
      return target;
    },
  };
  const render = (): void => flushSync(() => root.render(<EpicView epic={epic} workspaceId="workspace" repository="owner/repository" work={items} needsYou={new Set()} goals={goals}
    epicTitle={() => null} onOpenTask={() => {}} onStartIssue={() => {}} onStartWork={() => {}} onShowSource={() => {}} />));
  window.bridge = {
    getEpic: async () => RECORD, refreshEpicChildren: async () => RECORD,
    orderEpicWork: async (_workspaceId: string, _epicId: string, ids: string[]): Promise<WorkItemDto[]> => {
      await ask(ids.join(''));
      change(items.map(value => ({ ...value, epicRank: ids.indexOf(value.id) })));
      return [];
    },
    removeFromEpic: async (_workspaceId: string, id: string): Promise<WorkItemDto | null> => { await ask(`remove ${id}`); change(items.filter(value => value.id !== id)); return null; },
  } as unknown as Bridge;
  render();
  return { root, dispose, asked, reads: (on: boolean): void => { const next = unread; unread = on ? null : items; if (on && next !== null) change(next); } };
}

export async function moves(): Promise<boolean> {
  const { dispose, asked, reads } = slowEpic();
  const order = (): string => rows().map(value => value.closest<HTMLElement>('[data-row]')?.dataset.row).join('');
  const up = (): HTMLButtonElement => button('Move Benchmark warm cache up');
  const REFUSED = 'The helper does not answer';
  try {
    await settle();
    assert(up().ariaDisabled === null && button('Move Benchmark warm cache down').ariaDisabled === 'true' && button('Move Invalidate on DDL down').ariaDisabled === null,
      'Only an arrow that leads nowhere is off');

    // By key alone. A row's buttons show while the keyboard is in it.
    row('Benchmark warm cache').focus();
    press(up(), 'keys'); await settle();
    assert(order() === 'abdc' && asked.map(each => each.what).join() === 'abdce', `The row moves before its new place is saved: ${order()}`);
    assert(document.activeElement === up(), 'The arrow moves with its row and keeps the keyboard');
    press(up(), 'keys'); await settle();
    assert(order() === 'adbc' && document.activeElement === up() && asked.length === 1, 'A second press moves the same row on, and its save waits for the first');
    asked[0].answer.resolve();
    await until(() => asked.length === 2, 'The next order is saved after the one before');
    assert(asked[1].what === 'adbce' && order() === 'adbc', `Each save has the newest order, and an older answer moves nothing back: ${asked[1].what} ${order()}`);
    asked[1].answer.resolve(); await settle();
    assert(order() === 'adbc', 'What was saved stays');

    // By pointer. The next row's arrow comes to lie under it, yet a press there without a move still means the same row.
    row('Invalidate on DDL').focus();
    const arrow = button('Move Invalidate on DDL up').getBoundingClientRect();
    const spot = { clientX: arrow.x + arrow.width / 2, clientY: arrow.y + arrow.height / 2 };
    const pointer = (target: Element | null, detail = 1): void => { for (const type of ['mousedown', 'click']) target?.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail, ...spot })); };
    pointer(button('Move Invalidate on DDL up')); await settle();
    assert(order() === 'abdc', `A press moves the row: ${order()}`);
    pointer(document.elementFromPoint(spot.clientX, spot.clientY), 2); await settle();
    assert(order() === 'badc' && document.activeElement === button('Move Invalidate on DDL up'), `A second press in the same spot moves the same row on: ${order()}`);
    element('.epic-view > .item-list').dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: spot.clientX + 40, clientY: spot.clientY }));
    row('Benchmark warm cache').focus();
    pointer(up()); await settle();
    assert(order() === 'bdac', `Once the pointer has moved, a press is about the row under it: ${order()}`);
    asked[2].answer.resolve(); await until(() => asked.length === 4, 'The second is saved'); asked[3].answer.resolve(); await until(() => asked.length === 5, 'The third is saved');

    // A save that fails puts the work back and says why; the next press starts anew.
    asked[4].answer.reject(new Error(REFUSED)); await settle();
    assert(order() === 'badc' && element('.epic-view__error').textContent === REFUSED, `The work goes back to where it was: ${order()}`);
    press(up(), 'keys'); await settle();
    assert(order() === 'bdac' && document.querySelector('.epic-view__error') === null, 'The next press moves it again');
    asked[5].answer.resolve(); await settle();

    // The first of two orders is saved and the second is not, before the work was read again.
    let announced = 0;
    const announce = (): void => { announced++; };
    window.addEventListener(GOALS_CHANGED, announce);
    reads(false);
    press(up(), 'keys'); await settle(); press(button('Move Benchmark warm cache down'), 'keys'); await settle();
    asked[6].answer.resolve(); await until(() => asked.length === 8, 'The second is saved after the first');
    asked[7].answer.reject(new Error(REFUSED)); await settle();
    assert(order() === 'dbac', `The work goes back to the order that was saved, not to the one before: ${order()}`);
    assert(announced === 2, `and is read again after a refusal too, as it may have changed: ${announced}`);
    reads(true); await settle();
    assert(order() === 'dbac', 'where it stays');
    window.removeEventListener(GOALS_CHANGED, announce);

    // Work keeps its place in the whole Epic, so it can't move while some of it is hidden.
    [...document.querySelectorAll<HTMLButtonElement>('.epic-view__filters > button')].find(value => value.textContent?.startsWith('Planned'))?.click(); await settle();
    row('Benchmark warm cache').focus();
    assert(up().ariaDisabled === 'true' && up().title === 'Choose All to move work', 'The arrows say how to move the work');
    press(up(), 'keys'); await settle();
    assert(Number(asked.length) === 8, 'An arrow that is off moves nothing');
    return true;
  }
  finally { dispose(); }
}

export async function answers(): Promise<boolean> {
  const { root, dispose, asked } = slowEpic();
  const REFUSED = 'The helper does not answer';
  try {
    await settle();
    // The pressed button waits in place, and the rest of the work is off meanwhile.
    const accepting = accept('Coordinator broadcast');
    assert(accepting !== undefined, 'Merged work offers Accept');
    press(accepting); await settle(); press(accepting); await settle();
    assert(asked.length === 1 && accepting.ariaBusy === 'true' && accepting.textContent === 'Accept' && document.activeElement === accepting, 'Accept waits in place, keeps the keyboard and takes no second press');
    assert(button('Remove Benchmark warm cache from the Epic').disabled, 'Nothing else changes the Epic meanwhile');
    asked[0].answer.reject(new Error(REFUSED)); await settle();
    assert(accepting.ariaBusy === null && element('.epic-view__error').textContent === REFUSED, 'A refused change says why');

    // An icon waits too.
    const remove = button('Remove Invalidate on DDL from the Epic'), title = element<HTMLInputElement>('[aria-label="New local work item"]');
    row('Invalidate on DDL').focus(); press(remove); await settle(); press(remove); await settle();
    assert(Number(asked.length) === 2 && remove.ariaBusy === 'true' && document.activeElement === remove && document.querySelector('.epic-view__error') === null, 'Remove waits in place');
    title.focus();
    asked[1].answer.resolve(); await settle();
    assert(!rows().some(value => value.textContent?.includes('Invalidate on DDL')), 'It leaves once it is removed');
    assert(title.dispatchEvent(new MouseEvent('mousedown', { detail: 2, bubbles: true, cancelable: true })), 'Whoever went on to a field can still pick a word there with a double click');

    // A title typed while the one before is made stays.
    changeInput(title, 'Warm the cache at start'); await settle(); title.form?.requestSubmit(); await settle();
    changeInput(title, 'Name the ta'); await settle(); asked[2].answer.resolve(); await settle();
    assert(rows().some(value => value.textContent?.includes('Warm the cache at start')) && title.value === 'Name the ta', `What is being written is not taken for what was added: ${title.value}`);

    // A row's buttons are gone while the keyboard is in a dialog, and there again for it afterwards.
    row('Benchmark warm cache').focus(); press(button('Drop Benchmark warm cache')); await settle();
    press(button('Cancel')); await settle();
    assert(document.querySelector('dialog') === null && document.activeElement === button('Drop Benchmark warm cache'), 'The keyboard goes back to the button that asked');

    // A dialog stays until its answer, with what was typed and why it did not work.
    press(button('Drop Benchmark warm cache')); await settle();
    const dialog = element<HTMLDialogElement>('dialog.sh-confirm-dialog');
    changeInput(element<HTMLInputElement>('input', dialog), 'Measured elsewhere');
    press(button('Drop')); await settle();
    assert(dialog.isConnected && button('Drop').ariaBusy === 'true' && button('Cancel').disabled, 'The dialog waits for the answer');
    asked[3].answer.reject(new Error(REFUSED)); await settle();
    assert(dialog.isConnected && element('.dialog-error', dialog).textContent === REFUSED && element<HTMLInputElement>('input', dialog).value === 'Measured elsewhere'
      && document.querySelector('.epic-view__error') === null, 'It says why above its buttons and keeps the reason typed');
    press(button('Drop')); await settle();
    assert(document.querySelector('.dialog-error') === null, 'Another try starts without the old reason');
    asked[4].answer.resolve(); await settle();
    assert(!dialog.isConnected && element('.epic-view__dropped > summary').textContent === '2 dropped', 'It closes once the work is dropped');

    // What stands in the place of Reopen does something else.
    row('Cache table metadata').focus(); press(button('Reopen Cache table metadata')); await settle();
    asked[5].answer.resolve(); await settle();
    assert(document.activeElement !== button('Drop Cache table metadata'), 'Work that is open again is not one Return from being dropped');

    // Unmarking fails where it was asked.
    let refuse = true;
    flushSync(() => root.render(<UnmarkProbe items={[work('x', 'Started', 'WORKING', 0)]} onUnmark={async () => { if (refuse) throw new Error(REFUSED); }} />));
    button('Unmark the Epic').click(); await wait(20);
    button('Unmark').click(); await settle();
    assert(element('dialog .dialog-error').textContent === REFUSED, 'The question stays and says why it was not unmarked');
    refuse = false;
    button('Unmark').click(); await settle();
    assert(document.querySelector('dialog') === null, 'The next try unmarks it');
    return true;
  }
  finally { dispose(); }
}

export async function reads(): Promise<boolean> {
  const { root, dispose } = createFixtureRoot();
  const REFUSED = 'The helper does not answer';
  let offline = true;
  const answer = async <T,>(value: T): Promise<T> => { if (offline) throw new Error(REFUSED); return value; };
  window.bridge = { getEpic: () => answer(RECORD), refreshEpicChildren: () => answer(RECORD), searchGoalCandidates: () => answer([CANDIDATE]) } as unknown as Bridge;
  let tries = 0;
  const show = (value: WorkItemDto[] | null, error: string | null): void => flushSync(() => root.render(<EpicWork epic={epic} workspaceId="workspace" repository="owner/repository"
    work={{ value, error, read: async () => { tries++; } }} onShowSource={() => {}} />));
  const failure = (): string | null | undefined => document.querySelector('.slate-state')?.textContent;
  try {
    show(null, null);
    assert(element('.slate-loading').textContent === 'Loading the Epic’s work…' && document.querySelector('.item-list, .epic-view__none') === null, 'Work that was not read yet is not called missing');
    show(null, REFUSED); await settle();
    assert(failure() === `Couldn’t load the Epic’s work${REFUSED}Try again`, `Work that could not be read says why: ${failure()}`);
    button('Try again').click(); await settle();
    assert(tries === 1, 'Try again reads it again');

    // The work is there, but not what the Epic keeps beside it.
    show(WORK, null); await settle();
    assert(rows().length === 4 && failure() === `Couldn’t load the rest of this Epic${REFUSED}Try again`, `The work shows, with what is missing: ${failure()}`);
    offline = false;
    button('Try again').click(); await settle();
    assert(document.querySelector('.slate-state') === null, 'It goes once the rest is read');

    offline = true;
    button('Add existing').click();
    await until(() => failure() !== undefined, 'A search that fails says so');
    assert(failure() === `Couldn’t search${REFUSED}Try again` && document.querySelector('.epic-view__none') === null, `It never says that nothing matches: ${failure()}`);
    offline = false;
    button('Try again').click();
    await until(() => document.querySelector('.goal-result') !== null, 'Try again finds it');
    assert(document.querySelector('.slate-state') === null, 'The failure goes with it');
    return true;
  }
  finally { dispose(); }
}
