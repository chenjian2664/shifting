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
import { arrived, assert, button, changeInput, element, headerChoice, press, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import Said from '../../said';
import type { Bridge } from '../../types';
import type { UnifiedWorkItem, WorkItemDto } from '../../workitems/contracts';
import type { Issue } from '../IssueRow';
import WorkspaceIssuesScreen from '../WorkspaceIssuesScreen';
import { issueReads } from './issuesScreenBrowser';
import { slowAnswers } from './slowAnswers';
import '../../index.css';

const NOW = '2026-09-02T00:00:00Z';
const REFUSED = 'GitHub did not answer in time';
const issue: Issue = { id: 7007, epicId: 'ISSUE:github.com:7007', number: 7, title: 'Issue 7', body: 'Details', author: 'dana-park', authorAvatarUrl: '',
  htmlUrl: 'https://github.com/owner/repo/issues/7', labels: [], assignees: [], commentCount: 0, createdAt: NOW, updatedAt: NOW };
const work = (id: string, title: string, contextLinks: WorkItemDto['contextLinks'] = []): UnifiedWorkItem => ({ id, source: 'LOCAL', title, description: '', status: 'Planned', closed: false, updatedAt: NOW, reference: null,
  work: { id, workspaceId: 'one', isEpic: false, contextLinks, title, kind: 'DEVELOP', acceptanceCriteria: '', completionRule: 'MERGED_DELIVERY', state: 'PLANNED', revision: 0, links: [], history: [], createdAt: NOW, updatedAt: NOW,
    priority: 'NORMAL', blockedBy: [] } });
const failures = () => [...document.querySelectorAll('.slate-state')].map(each => each.textContent);
const part = (title: string) => element(`.pull-details__section[aria-label="${title}"]`);

/** An issue page over a bridge whose reads fail while `offline` names them. */
function page(offline: Set<string>, more: Partial<Bridge> = {}, workspaceId = 'one') {
  const reads = issueReads(() => [issue], { owner: 'owner', repo: 'repo' });
  const answer = async <T,>(what: string, value: () => T | Promise<T>): Promise<T> => { if (offline.has(what)) throw new Error(REFUSED); return value(); };
  window.bridge = { ...reads,
    fetchWorkspaceIssues: () => answer('page', reads.fetchWorkspaceIssues), fetchWorkspaceIssue: (workspace: string, number: number) => answer('page', () => reads.fetchWorkspaceIssue(workspace, number)),
    fetchWorkspaceIssuePreview: async () => { throw new Error(REFUSED); },
    fetchWorkspaceIssueDetail: (workspace: string, number: number) => answer('detail', () => reads.fetchWorkspaceIssueDetail(workspace, number)),
    refreshWorkspaceIssueDetail: (workspace: string, number: number) => answer('detail', () => reads.fetchWorkspaceIssueDetail(workspace, number)),
    listUnifiedWorkItems: () => answer('work', () => [work('note', 'Write the guide')]), fetchRepoUsers: () => answer('people', () => [{ login: 'ari-lane', avatarUrl: null, bot: false }]),
    ...more } as unknown as Bridge;
  const view = createFixtureRoot();
  flushSync(() => view.root.render(<><Said /><WorkspaceIssuesScreen workspaceId={workspaceId} repository="owner/repo" initialIssueNumber={7} /></>));
  return view;
}

/** An issue page that could not read something: it says what and why there, never that there is nothing, and reads it again when asked. */
export async function run() {
  return runScenarios([
    ['Open the issue again', async () => {
      const offline = new Set(['page']);
      const view = page(offline);
      try {
        await until(() => failures().length > 0, 'An issue that could not be read says so');
        assert(failures().join() === `Couldn’t load this issue${REFUSED}Try again`, `What and why: ${failures().join()}`);
        press(button('Try again')); await settle();
        assert(failures().length === 1, 'It stays while that fails again');
        offline.clear();
        press(button('Try again'));
        await until(() => document.querySelector('.issues-detail h1') !== null, 'and gives way to the issue');
        assert(failures().length === 0, `Nothing is left of it: ${failures().join()}`);
        changeInput(element<HTMLTextAreaElement>('[aria-label="Add a comment"]'), 'Half a thought'); await settle();
      }
      finally { view.dispose(); }
      const mirror = page(offline, {}, 'two');
      try {
        await until(() => document.querySelector('[aria-label="Add a comment"]') !== null, 'Another server has a repository of the same name, with an issue of the same number');
        assert(element<HTMLTextAreaElement>('[aria-label="Add a comment"]').value === '', `whose box has none of these words: ${element<HTMLTextAreaElement>('[aria-label="Add a comment"]').value}`);
      }
      finally { mirror.dispose(); }
      const later = page(offline);
      try {
        await until(() => document.querySelector('[aria-label="Add a comment"]') !== null, 'It is there once more');
        const box = element<HTMLTextAreaElement>('[aria-label="Add a comment"]');
        assert(box.value === 'Half a thought', `with the words that were not sent: ${box.value}`);
        changeInput(box, ''); await settle();
      }
      finally { later.dispose(); }
    }],
    ['Read its details again', async () => {
      const offline = new Set(['detail', 'work', 'people']), written: string[] = [];
      const view = page(offline, { fetchPullRequestDetailByRef: async () => ({ body: 'As it was stored days ago.' }), refreshAllPullRequestDetailByRef: async () => ({ body: 'As its author has it now.' }),
        updatePrDescription: async (_repo: string, number: number, body: string) => { written.push(`${number}: ${body}`); } } as unknown as Partial<Bridge>);
      try {
        await until(() => failures().length === 2, 'The details and the linked work each say that they could not be read');
        assert(failures().join() === `Couldn’t load the issue’s details${REFUSED}Try again,Couldn’t load linked work${REFUSED}Try again`, `What and why: ${failures().join()}`);
        assert(part('Linked pull requests').textContent?.includes('Not loaded yet') === true && part('Properties').textContent?.includes('MilestoneNot loaded yet') === true
          && element<HTMLSelectElement>('[aria-label="Issue type"]').selectedOptions[0].text === 'Not loaded yet', `Nothing that is not known is called None: ${element('.pull-details').textContent}`);

        press(button('Add assignees')); await settle();
        const picker = () => element('.pr-people-picker');
        assert(picker().textContent === `Couldn’t load the people${REFUSED}Try again`, `The choices say so too: ${picker().textContent}`);
        await arrived(picker());
        assert(picker().offsetWidth === element('.pull-details__picker:has(.pr-people-picker)').offsetWidth, `as wide as their column: ${picker().offsetWidth} px`);
        offline.delete('people');
        press(button('Try again', picker())); await until(() => document.querySelector('[role="option"][aria-label="ari-lane"]') !== null, 'and come once they are read');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await settle();

        offline.clear();
        press(button('Try again', element('.issues-detail > .slate-state')));
        await until(() => failures().length === 1, 'The details are read');
        assert(part('Linked pull requests').textContent?.includes('None') === true && part('Properties').textContent?.includes('MilestoneNone') === true, 'and now None means none');
        press(button('Try again')); await until(() => failures().length === 0, 'The linked work is read');
        assert(part('Linked work items').textContent?.includes('None') === true, 'and there is none');

        press(button('Link a pull request')); await settle();
        changeInput(element<HTMLInputElement>('[aria-label="Pull request number"]'), '12'); await settle();
        press(button('Link', part('Linked pull requests'))); await until(() => written.length === 1, 'A pull request is linked by a line in its description');
        assert(written[0] === '12: As its author has it now.\n\nCloses #7', `which keeps what is written there by now: ${written[0]}`);

        // What was read stays when a later read fails, and only a refresh that was asked for says so.
        offline.add('detail');
        (await headerChoice('Refresh')).click();
        await until(() => document.querySelector('.sh-toast:not([data-leaving]) .sh-toast__text')?.textContent === `Couldn’t refresh. ${REFUSED}`, 'Refresh says that it failed');
        assert(failures().length === 0 && part('Properties').textContent?.includes('MilestoneNone') === true, 'and leaves the page as it was');
      }
      finally { view.dispose(); }
    }],
    ['Read one picker while another is read, and change the type in its place', async () => {
      const { asked, ask } = slowAnswers();
      const reads = issueReads(() => [issue], { owner: 'owner', repo: 'repo' }), open = { name: 'Open', category: 'open' };
      const view = page(new Set(), { fetchRepoUsers: async () => { await ask('people'); return [{ login: 'ari-lane', avatarUrl: null, bot: false }]; }, fetchRepoLabels: async () => { await ask('labels'); return [{ id: 1, name: 'docs', color: '0055ff' }]; },
        updateWorkspaceIssueMetadata: async (_workspace, _number, assignees, labels) => { await ask('labels to keep'); return { assignees, labels }; },
        updateWorkspaceIssueType: async (_workspace, _number, type) => { await ask(`type ${type}`); return { current: type, available: ['Bug', 'Task'] }; },
        fetchWorkspaceIssueDetail: async (workspace: string, number: number) => { await ask('details'); return { ...await reads.fetchWorkspaceIssueDetail(workspace, number), availableTypes: ['Bug', 'Task'], standing: { status: open, choices: [open], milestone: null, parent: null, children: [], pullRequests: [] } }; } } as Partial<Bridge>);
      const picker = () => element('.pr-people-picker:not([data-leaving])').textContent, status = () => element('.status-menu__button').offsetWidth;
      try {
        await until(() => asked.length === 1 && document.querySelector('.status-menu__button') !== null, 'The issue is there before its details');
        const place = status();
        asked[0].answer.resolve(); await until(() => element<HTMLSelectElement>('[aria-label="Issue type"]').options.length === 3, 'Then they are');
        assert(status() === place, `and the status keeps its place: ${place} px, then ${status()} px`);

        press(button('Add assignees')); await settle(); press(button('Add labels')); await settle();
        assert(asked.length === 3 && picker() === 'Loading repository labels…', `Labels are asked for while people still are: ${asked.map(each => each.what).join()}`);
        asked[1].answer.resolve(); await settle();
        assert(picker() === 'Loading repository labels…', `and are not called missing once those came: ${picker()}`);
        asked[2].answer.resolve(); await until(() => picker() === 'docs', 'but come themselves');

        const label = () => element<HTMLButtonElement>('.pr-people-picker:not([data-leaving]) [role="option"]'), top = () => element('.issues-detail .pull-detail__body').getBoundingClientRect().top, before = top();
        press(label()); await until(() => asked.length === 4, 'A label is saved as it is picked');
        asked[3].answer.reject(new Error('You cannot label this.')); await settle();
        assert(picker() === 'docsYou cannot label this.' && top() === before, `One that was refused says why in the list, and the page stays where it was: ${picker()}, ${before} px, then ${top()} px`);
        assert(document.activeElement?.closest('.pr-people-picker') != null, 'with the keyboard in the list');
        press(label()); await until(() => asked.length === 5, 'It can be picked once more');
        asked[4].answer.resolve(); await until(() => document.querySelector('.pr-people-picker:not([data-leaving])') === null, 'and the list closes once it was kept');
        assert(document.activeElement === button('Add labels'), `with the keyboard back on its button, not ${document.activeElement?.tagName}`);

        const type = element<HTMLSelectElement>('[aria-label="Issue type"]'), chosen = () => type.selectedOptions[0].text;
        const choose = async (value: string) => { type.value = value; type.dispatchEvent(new Event('change', { bubbles: true })); await settle(); };
        type.focus(); await choose('Bug');
        assert(chosen() === 'Bug' && !type.disabled && type.ariaBusy === 'true' && document.activeElement === type, 'A type shows as it is picked, and its list keeps its strength and the keyboard');
        await choose('Task');
        assert(Number(asked.length) === 6 && chosen() === 'Bug', 'It takes no other until there is an answer');
        asked[5].answer.reject(new Error('No such type')); await until(() => chosen() === 'None', 'One that was refused gives way to what holds');
        assert(element('.pull-detail__error').textContent?.includes('No such type') === true && document.activeElement === type, 'and the page says why');
      }
      finally { view.dispose(); }
    }],
    ['Read its activity again without moving what is under it', async () => {
      const { asked, ask } = slowAnswers();
      const reads = issueReads(() => [issue], { owner: 'owner', repo: 'repo' });
      const view = page(new Set(), { refreshWorkspaceIssueDetail: async (workspace: string, number: number) => { await ask('details'); return reads.fetchWorkspaceIssueDetail(workspace, number); } } as Partial<Bridge>);
      const place = () => element('[aria-label="Add a comment"]').getBoundingClientRect().top;
      try {
        await until(() => document.querySelector('.pull-details')?.textContent?.includes('MilestoneNone') === true, 'It was read once');
        const before = place();
        (await headerChoice('Refresh')).click(); await until(() => asked.length === 1, 'It is read again');
        assert(place() === before, `The comment box stays where it was meanwhile: ${before} px, then ${place()} px`);
        asked[0].answer.resolve(); await settle();
      }
      finally { view.dispose(); }
    }],
    ['Unlink where it was asked for, and search for the issue a duplicate repeats', async () => {
      const { asked, ask } = slowAnswers();
      const offline = new Set<string>();
      const open = { name: 'Open', category: 'open' }, repeats = { name: 'Duplicate', category: 'duplicate' };
      const linked = work('note', 'Write the guide', [{ targetId: issue.epicId, title: issue.title }]);
      const reads = issueReads(() => [issue], { owner: 'owner', repo: 'repo' });
      const view = page(offline, { listUnifiedWorkItems: async () => [linked, work('other', 'Another note', [{ targetId: issue.epicId, title: issue.title }])], unlinkWorkItemContext: async () => { await ask('unlink'); return linked.work; },
        fetchWorkspaceIssueDetail: async (workspace: string, number: number) => ({ ...await reads.fetchWorkspaceIssueDetail(workspace, number), standing: { status: open, choices: [open, repeats], milestone: null, parent: null, children: [], pullRequests: [] } }) } as Partial<Bridge>);
      try {
        const unlink = (title: string) => element<HTMLButtonElement>(`[aria-label="Unlink ${title}"]`);
        await until(() => document.querySelector('[aria-label="Unlink Write the guide"]') !== null, 'The linked work is there');
        press(unlink('Write the guide')); await settle(); press(unlink('Write the guide')); await settle();
        assert(asked.length === 1 && unlink('Write the guide').ariaBusy === 'true' && unlink('Another note').disabled && document.activeElement === unlink('Write the guide'), 'Unlink waits in place, once');
        asked[0].answer.reject(new Error('The work changed')); await settle();
        assert(part('Linked work items').textContent?.includes('The work changed') === true && unlink('Write the guide').ariaBusy === null, 'and says why it was refused');

        offline.add('page');
        press(element('.status-menu__button')); await settle();
        [...document.querySelectorAll<HTMLButtonElement>('.status-menu__list [role="menuitemradio"]')].find(choice => choice.textContent === 'Duplicate')?.click();
        await until(() => failures().length === 1, 'A search that fails says so');
        assert(failures()[0] === `Couldn’t load the open issues${REFUSED}Try again`, `never that no issue matches: ${failures().join()}`);
        offline.clear();
        press(button('Try again')); await until(() => element('.pr-people-picker').textContent === 'No open issue matches. Type its number.', 'Once it was read, the issue itself is left out');
        changeInput(element<HTMLInputElement>('.pr-people-picker input'), '12'); await until(() => document.querySelector('[role="option"][aria-label="Issue #12"]') !== null, 'and any number can be named');
      }
      finally { view.dispose(); }
    }],
  ]);
}
