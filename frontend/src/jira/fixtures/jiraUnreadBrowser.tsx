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

import { useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { JiraList, JiraListBar, JiraListTools, useJiraTickets } from '@shifting/jira/renderer';
import { createPreviewBridge } from '../../agents/fixtures/previewBridge';
import { assert, button, changeInput, element, press, runScenarios, settle, showPage, until } from '../../fixtures/harness';
import { controlClock, createFixtureRoot } from '../../fixtures/reactFixture';
import type { Bridge, ItemStartOptions, WorkspaceDto } from '../../types';
import { slowAnswers } from '../../workspaces/fixtures/slowAnswers';
import type { JiraIssue } from '../contracts';
import { JiraIntegration, JiraWorkspaceDialog } from '../JiraHost';
import JiraScreen, { JiraTicketLayer } from '../JiraScreen';
import { jiraConnection, jiraDetail, jiraIssue, jiraPage } from './jira';
import '../../index.css';

const REFUSED = 'Jira could not be reached.';
const SPRINT = { id: 11, name: 'Sprint 31', state: 'active', startDate: null, endDate: null, boardId: 5 };
const assigned: JiraIssue = { ...jiraIssue, workspace: { id: 'workspace', name: 'Repository' } };
const refused = async () => { throw new Error(REFUSED); };

/** Shows a part of Jira over a bridge whose reads fail while `offline` names them. */
function show(view: ReactNode, offline = new Set<string>(), more: Partial<Bridge> = {}) {
  localStorage.clear();
  const answer = async <T,>(what: string, value: () => T): Promise<T> => offline.has(what) ? refused() : value();
  window.bridge = {
    ...createPreviewBridge('workspace'), listWorkItems: async () => [], markJiraSeen: async () => [], recordJiraRecentTouch: async () => {},
    listJiraSprints: () => answer('sprints', () => [SPRINT]), findJiraBoards: () => answer('boards', () => [{ id: 5, name: 'Connectors', type: 'scrum' }]),
    listJiraLinkTypes: async () => [{ id: '1', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }],
    listJiraConnections: () => answer('accounts', () => [jiraConnection]), readJiraNews: () => answer('news', () => []),
    listJiraIssues: async (_place, query, refresh, next) => !refresh ? jiraPage([], { fetchedAt: null })
      : answer(next !== undefined ? 'more' : query.completed ? 'finished' : 'tickets', () => query.completed ? jiraPage([{ ...jiraIssue, id: '2', key: 'ENG-2', title: 'An older fix', status: { id: 'done', name: 'Done', category: 'done' } }])
        : jiraPage([jiraIssue], { nextPageToken: next === undefined ? 'next' : null, sprints: [SPRINT] })),
    ...more,
  } as Partial<Bridge> as Bridge;
  const fixture = createFixtureRoot();
  fixture.host.style.height = '100vh';
  flushSync(() => fixture.root.render(view));
  return fixture;
}
const ticket = <JiraTicketLayer location={{ connectionId: 'connection', cloudId: 'site', issueId: jiraIssue.id }} onClose={() => {}} />;
const board = <JiraScreen workspace={{ id: 'workspace', name: 'Repository' }} />;

/** The Jira list with its controls, as My work puts them together. */
function Tickets() {
  const [doneOpen, setDoneOpen] = useState(false);
  const tickets = useJiraTickets(true, doneOpen);
  return <><JiraListBar tickets={tickets} /><JiraListTools tickets={tickets} />
    <JiraList tickets={tickets} rows={tickets.issues.map(issue => ({ key: issue.id, issue, ask: null, note: null, step: null, quiet: false, error: null }))} selected={null} onSelect={() => {}}
      finding={false} doneOpen={doneOpen} onDone={setDoneOpen} onNote={() => {}} disabled={false} /></>;
}
const list = <JiraIntegration><Tickets /></JiraIntegration>;

const words = (selector: string) => element(selector).textContent ?? '';
const said = (what: string, why = REFUSED) => `${what}${why}Try again`;
/** What is said to have failed, in the order of the page. */
const failures = (root: ParentNode = document) => [...root.querySelectorAll('.slate-state')].map(each => each.textContent);
const says = (what: string, message: string, root?: () => ParentNode) => until(() => failures(root?.()).join() === what, message).catch(() => { throw new Error(`${message}: ${failures(root?.()).join() || 'nothing'}`); });
const pop = () => element('.jira-pop:not([data-leaving])');
const escape = (target: Element) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
const waits = (label: string, root?: ParentNode) => { const waiting = button(label, root); return waiting.ariaBusy === 'true' && document.activeElement === waiting; };

/** Jira that can't be reached: a list says what it could not read and why, and calls nothing empty. What was asked for waits in its own button. */
export async function run() {
  return runScenarios([
    ['Wait where a ticket is changed', async () => {
      const { asked, ask } = slowAnswers();
      const own = { ...jiraDetail(assigned), comments: [{ ...jiraDetail().comments[0], mine: true, editableText: 'Mind the nulls' }] };
      const slow = async (what: string) => { await ask(what); return own; };
      const view = show(ticket, undefined, { getJiraIssue: async () => own, createLocalJiraChild: async () => { await ask('child'); throw new Error('unused'); },
        linkJiraIssue: () => slow('link'), editJiraComment: () => slow('edit') });
      /** Presses a button twice while the backend thinks, tries to leave with Escape, and has it refused. */
      const refuse = async (label: string, form: () => HTMLElement) => {
        const before = asked.length;
        press(button(label, form())); await settle(); press(button(label, form())); await settle();
        assert(asked.length === before + 1 && waits(label, form()) && button('Cancel', form()).disabled, `${label} waits in place, once, and Cancel is off`);
        escape(button(label, form())); await settle();
        asked[before].answer.reject(new Error('The ticket changed')); await settle(); await settle();
        assert(form().textContent?.includes('The ticket changed') === true && button(label, form()).ariaBusy === null, `${label} says why it was refused: ${form().textContent}`);
      };
      const form = () => element('.jira-part__form'), comment = () => element('.jira-said__edit');
      try {
        await until(() => document.querySelector('.jira-said') !== null, 'The ticket is there');
        press(button('Add a subtask')); await settle(); changeInput(element<HTMLInputElement>('[aria-label="New subtask"]'), 'Cover empty files'); await settle();
        await refuse('Create', form);
        assert(element<HTMLInputElement>('[aria-label="New subtask"]').value === 'Cover empty files', 'and keeps the words');
        press(button('Cancel', form())); await settle();

        press(button('Link a ticket')); await until(() => document.querySelectorAll('[aria-label="How it is linked"] option').length === 3, 'The ways to link are there');
        const relation = element<HTMLSelectElement>('[aria-label="How it is linked"]');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(relation, '1:outward'); relation.dispatchEvent(new Event('change', { bubbles: true }));
        changeInput(element<HTMLInputElement>('[aria-label="Ticket to link"]'), 'ENG-8'); await settle();
        await refuse('Link', form);
        press(button('Link', form())); await settle(); asked[asked.length - 1].answer.resolve();
        await until(() => document.querySelector('.jira-part__form') === null, 'The next try links it and closes the form');

        press(button('Edit comment')); await settle(); changeInput(element<HTMLTextAreaElement>('[aria-label="Edit comment"]'), 'Mind the empty files'); await settle();
        await refuse('Save', comment);
        press(button('Save', comment())); await settle(); asked[asked.length - 1].answer.resolve();
        await until(() => document.querySelector('.jira-said__edit') === null, 'The next try saves the comment');
      }
      finally { view.dispose(); }
    }],
    ['Choose a ticket’s workspace', async () => {
      const { asked, ask } = slowAnswers();
      const offline = new Set(['workspaces']);
      let given = '';
      const view = show(<JiraIntegration><JiraWorkspaceDialog issue={jiraIssue} onClose={() => { given = 'closed'; }} onAssigned={value => { given = value.issue.key; }} /></JiraIntegration>, offline, {
        listWorkspaces: async () => offline.size > 0 ? refused() : [{ id: 'workspace', name: 'Repository', monitoredOwner: 'owner', monitoredRepo: 'repo' } as WorkspaceDto],
        itemStartOptions: async () => ({ closedWorkspaceIds: [] as string[] }) as ItemStartOptions, assignJiraWorkspace: async () => { await ask('assign'); return jiraDetail(assigned); } });
      const dialog = () => element<HTMLDialogElement>('dialog');
      try {
        await says(said('Couldn’t load your workspaces'), 'Workspaces that could not be read say so');
        assert(!words('dialog').includes('Watch a repository') && button('Assign workspace').disabled, `and not that there are none: ${words('dialog')}`);
        offline.clear();
        press(button('Try again')); await until(() => dialog().querySelector('select')?.options.length === 2, 'and can be read again');
        const choice = element<HTMLSelectElement>('select', dialog());
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(choice, 'workspace'); choice.dispatchEvent(new Event('change', { bubbles: true })); await settle();
        press(button('Assign workspace')); await settle(); press(button('Assign workspace')); await settle();
        assert(asked.length === 1 && waits('Assign workspace') && button('Cancel').disabled, 'Assign waits in place, once');
        dialog().dispatchEvent(new Event('cancel', { cancelable: true })); await settle();
        asked[0].answer.reject(new Error('The ticket is closed')); await settle();
        assert(words('.dialog-error') === 'The ticket is closed' && given === '', 'and the dialog stays, with the reason');
        press(button('Assign workspace')); await settle();
        assert(document.querySelector('.dialog-error') === null, 'which goes with the next try');
        asked[1].answer.resolve(); await until(() => given === jiraIssue.key, 'that assigns it');
      }
      finally { view.dispose(); }
    }],
    ['Read the list and what belongs to it', async () => {
      const offline = new Set(['accounts']);
      const visible = showPage(), clock = controlClock(undefined, 60_000);
      const view = show(list, offline);
      try {
        await says(said('Couldn’t load your tickets'), 'Without its accounts the list says that it could not be read');
        offline.clear(); offline.add('tickets');
        press(button('Try again')); await until(() => document.querySelector('.jira-list-bar') !== null && failures().length === 1, 'Now it knows the accounts, but not their tickets');
        button('My team').click(); await settle(); await settle(); await settle();
        assert(failures().join() === said('Couldn’t load your tickets') && !document.body.textContent?.includes('You have no ticket'), `Who the team is was not read, which is not the same as no one: ${document.body.textContent}`);
        button('Mine').click(); await settle();

        offline.clear(); offline.add('news');
        press(button('Try again')); await says(said('Couldn’t load what changed'), 'The tickets are there, without what changed on them');
        assert(!document.body.textContent?.includes('Nothing changed') && document.querySelectorAll('.jira-news__row').length === 1, 'which is not called nothing');
        offline.clear();
        press(button('Try again')); await until(() => document.body.textContent?.includes('Nothing changed') === true && failures().length === 0, 'until it is known');

        offline.add('more');
        press(button('Load more tickets')); await says(said('Couldn’t load more tickets'), 'A page that fails says so where it was asked for');
        assert(![...document.querySelectorAll('button')].some(each => each.textContent === 'Load more tickets'), 'in the place of its button');
        offline.clear(); offline.add('finished');
        press(button('Try again')); await says('', 'and comes when asked again');

        press(element('[aria-label="Done"] > button')); await says(said('Couldn’t load finished tickets'), 'So do the finished ones');
        assert(!document.body.textContent?.includes('Nothing finished here'), 'which are not called none');
        offline.clear();
        press(button('Try again')); await until(() => document.querySelector('[data-ticket="ENG-2"]') !== null && failures().length === 0, 'and show then');

        offline.add('tickets');
        clock.tick(60_000); await settle(); await settle();
        assert(failures().length === 0, `The check of each minute fails in silence: ${failures().join()}`);
        press(button('Check Jira now')); await until(() => button('Check Jira now').title === REFUSED, 'One that was asked for says why on its button');
        assert(failures().length === 0 && document.querySelectorAll('.jira-news__row').length === 2, 'and leaves the list as it is');
        button('Everyone').click(); await says(said('Couldn’t load your tickets'), 'A list that was never read has nothing to show');
        button('Mine').click(); await says(said('Couldn’t refresh your tickets'), 'and one opened again says under its tickets that they may be old');
        offline.clear();
        press(button('Try again')); await says('', 'until Jira answers');

        offline.add('boards'); offline.add('sprints');
        press(button('Which sprints: Active sprints')); await settle(); changeInput(element<HTMLInputElement>('.jira-list-menu input'), 'conn');
        await says(said('Couldn’t search'), 'A sprint or board that was looked for in vain is not said to be missing', pop);
        offline.clear();
        press(button('Try again', pop())); await until(() => pop().textContent?.includes('Connectors') === true && failures(pop()).length === 0, 'and is found');
      }
      finally { visible(); clock.restore(); view.dispose(); }
    }],
    ['Read a workspace’s tickets', async () => {
      const first = Promise.withResolvers<void>();
      const offline = new Set(['board']);
      const view = show(board, offline, { listWorkspaceJiraIssues: async () => { await first.promise; return offline.has('board') ? refused() : jiraPage([assigned]); }, setJiraEpic: async () => jiraDetail({ ...assigned, isEpic: true }) });
      try {
        await settle();
        assert(words('.jira-content') === 'Loading tickets…' && words('.jira-count-label') === '', `No column is called empty before it was read: ${words('.jira-screen')}`);
        first.resolve();
        await says(said('Couldn’t load the tickets'), 'Tickets that could not be read say why');
        offline.clear();
        press(button('Try again')); await until(() => document.querySelectorAll('.jira-card').length === 1 && failures().length === 0, 'and come when asked again');
        offline.add('board');
        press(button('Mark ENG-1007 as Epic')); await until(() => document.querySelector('[aria-label="Unmark ENG-1007 as Epic"]') !== null, 'What was changed shows'); await settle(); await settle();
        assert(failures().length === 0, `though reading the list again after it failed: ${failures().join()}`);
      }
      finally { view.dispose(); }
    }],
  ]);
}
