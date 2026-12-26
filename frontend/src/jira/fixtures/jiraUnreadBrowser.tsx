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
import { JiraList, JiraListBar, JiraListTools, JiraTicketPanel, useJiraTickets } from '@shifting/jira/renderer';
import { createPreviewBridge } from '../../agents/fixtures/previewBridge';
import { arrived, assert, button, changeInput, closeMenu, controlTimers, element, headerChoice, press, runScenarios, settle, showPage, until } from '../../fixtures/harness';
import { controlClock, createFixtureRoot } from '../../fixtures/reactFixture';
import type { Bridge, ItemStartOptions, WorkspaceDto } from '../../types';
import { KeptPage } from '../../Zoom';
import { slowAnswers } from '../../workspaces/fixtures/slowAnswers';
import type { JiraIssue, JiraIssueDetail } from '../contracts';
import { JiraIntegration, JiraWorkspaceDialog, TicketNotes } from '../JiraHost';
import JiraScreen, { JiraTicketLayer } from '../JiraScreen';
import { jiraConnection, jiraDetail, jiraIssue, jiraPage } from './jira';
import '../../index.css';

const REFUSED = 'Jira could not be reached.';
const SPRINT = { id: 11, name: 'Sprint 31', state: 'active', startDate: null, endDate: null, boardId: 5 };
const assigned: JiraIssue = { ...jiraIssue, workspace: { id: 'workspace', name: 'Repository' } };
/** What a list knows of a ticket nobody opened yet. */
const listed: JiraIssueDetail = { ...jiraDetail(assigned), comments: [], transitions: [], editableFields: [], assignees: [], fields: [], fieldValues: [], attachments: [], fetchedAt: null };
const refused = async () => { throw new Error(REFUSED); };

/** Shows a part of Jira over a bridge whose reads fail while `offline` names them. */
function show(view: ReactNode, offline = new Set<string>(), more: Partial<Bridge> = {}) {
  localStorage.clear();
  const answer = async <T,>(what: string, value: () => T): Promise<T> => offline.has(what) ? refused() : value();
  window.bridge = {
    ...createPreviewBridge('workspace'), listWorkItems: async () => [], markJiraSeen: async () => [], recordJiraRecentTouch: async () => {},
    getJiraIssue: (_at, refresh) => answer(refresh ? 'ticket' : 'saved', () => jiraDetail(assigned)),
    findJiraPeople: () => answer('people', () => [{ accountId: 'sam', displayName: 'Sam Rivera', avatarUrl: null }]), listJiraSprints: () => answer('sprints', () => [SPRINT]),
    findJiraBoards: () => answer('boards', () => [{ id: 5, name: 'Connectors', type: 'scrum' }]), listJiraLinkTypes: () => answer('links', () => [{ id: '1', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }]),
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
const field = (id: string) => element<HTMLButtonElement>(`.jira-field-row[data-field="${id}"] .jira-value`);
const escape = (target: Element) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
const waits = (label: string, root?: ParentNode) => { const waiting = button(label, root); return waiting.ariaBusy === 'true' && document.activeElement === waiting; };

/** Jira that can't be reached: every part says what it could not read and why, and calls nothing empty. What was asked for waits in its own button. */
export async function run() {
  return runScenarios([
    ['Open a ticket again', async () => {
      const offline = new Set(['ticket', 'saved']);
      const view = show(ticket, offline);
      try {
        await says(said('Couldn’t load this ticket'), 'A ticket nothing is known of says why it is not there');
        const answer = Promise.withResolvers<void>(), { getJiraIssue } = window.bridge;
        window.bridge.getJiraIssue = async (...asked) => { await answer.promise; return getJiraIssue(...asked); };
        press(button('Try again')); await settle();
        assert(waits('Try again') && failures().length === 1, 'Try again waits in place, and the page does not blink');
        offline.clear(); answer.resolve();
        await until(() => document.querySelector('.work-head__title') !== null && failures().length === 0, 'Then the ticket is there');
      }
      finally { view.dispose(); }
    }],
    ['Load what only Jira knows of a listed ticket', async () => {
      const offline = new Set(['ticket']);
      const visible = showPage(), clock = controlClock(undefined, 60_000);
      const view = show(ticket, offline, { getJiraIssue: async (_at, refresh) => !refresh ? listed : offline.has('ticket') ? refused() : jiraDetail(assigned) });
      try {
        await says(said('Couldn’t load the ticket’s details'), 'The page says that it is not whole');
        assert(document.querySelector('.work-head__title') !== null && !/None|No comments yet|No description/.test(words('.ticket-page')), `What is known stays, and nothing unread is called empty: ${words('.ticket-page')}`);
        press(element('.jira-status-button')); await settle();
        await says(said('Couldn’t load the moves'), 'Its moves could not be read either', pop);
        closeMenu(); await settle(); press(field('priority')); await settle();
        await says(said('Couldn’t load the choices'), 'Nor its choices, which are not called none', pop);
        await arrived(pop());
        const menu = pop().getBoundingClientRect(), reason = element('.slate-state__words', pop()).getBoundingClientRect(), again = button('Try again', pop()).getBoundingClientRect();
        assert(again.top >= reason.bottom && again.right <= menu.right && reason.height < 60, `In a menu this narrow the button is under the words: ${reason.height} px of them`);
        offline.clear();
        press(button('Try again', pop()));
        await until(() => pop().textContent?.includes('Medium') === true && failures().length === 0, 'Reading it once fills the menu and the page');
        assert(words('.jira-part[aria-label="Subtasks"]') === 'SubtasksNone', 'and now None means none');

        offline.add('ticket');
        clock.tick(60_000); await settle(); await settle();
        assert(failures().length === 0, `The check of each minute fails in silence: ${failures().join()}`);
      }
      finally { visible(); clock.restore(); view.dispose(); }
    }],
    ['Say on a saved ticket that it may be old', async () => {
      const offline = new Set(['ticket']);
      const view = show(ticket, offline);
      try {
        await says(said('Couldn’t refresh this ticket'), 'The saved ticket shows, and says that Jira was not asked');
        assert(words('.ticket-page').includes('Please preserve the existing null handling.'), 'with its comments');
        offline.clear();
        press(button('Try again')); await says('', 'until Jira answers');
      }
      finally { view.dispose(); }
    }],
    ['Answer on a ticket before its details are there', async () => {
      const { asked, ask } = slowAnswers();
      const view = show(<JiraIntegration><JiraTicketPanel issue={assigned} action={null} answering={1}>{null}</JiraTicketPanel></JiraIntegration>, undefined, {
        getJiraIssue: async (_at, refresh) => { if (!refresh) return listed; await ask('ticket'); return jiraDetail(assigned); }, commentJiraIssue: async () => { await ask('comment'); return jiraDetail(assigned); } });
      try {
        await until(() => asked.length === 1, 'Jira is asked');
        const box = element<HTMLTextAreaElement>('[aria-label="Add a comment"]');
        assert(document.activeElement === box, 'The caret is in the comment box at once');
        asked[0].answer.reject(new Error(REFUSED)); await says(said('Couldn’t load the ticket’s details'), 'The panel says what is missing');
        changeInput(box, 'It still happens'); await settle(); press(button('Comment')); await settle();
        assert(asked.length === 2 && words('.jira-said').includes('It still happens') && words('.jira-said__sending') === 'Sending' && box.value === '', 'What was written goes to Jira all the same');
        asked[1].answer.resolve(); await until(() => failures().length === 0 && document.querySelector('.jira-said__sending') === null, 'whose answer brings the details too');
      }
      finally { view.dispose(); }
    }],
    ['Show what is newest, whichever answer comes last', async () => {
      const { asked, ask } = slowAnswers();
      const view = show(<JiraIntegration><JiraTicketPanel issue={assigned} action={null} answering={0}>{null}</JiraTicketPanel></JiraIntegration>, undefined, {
        getJiraIssue: async (_at, refresh) => { if (!refresh) return listed; await ask('ticket'); return jiraDetail(assigned); },
        updateJiraIssue: async () => { await ask('change'); return jiraDetail({ ...assigned, priority: { id: '3', name: 'Medium' } }); } });
      const status = () => element('.jira-status-button');
      try {
        await until(() => asked.length === 1, 'The ticket is asked for');
        // The menu opened, closed and opened again before the first answer.
        for (let times = 0; times < 5; times++) { press(status()); await settle(); }
        assert(asked.length === 4, `and its moves three times: ${asked.length}`);
        asked[0].answer.reject(new Error(REFUSED)); asked[1].answer.reject(new Error(REFUSED)); await settle();
        assert(failures().length === 0 && document.querySelector('.jira-skeleton') !== null && pop().textContent?.includes('Jira offers no moves') === false, `What is still asked for is not missing: ${pop().textContent} ${failures().join()}`);
        asked[2].answer.resolve(); await until(() => pop().textContent?.includes('In progress') === true && field('priority').textContent?.includes('High') === true, 'The first answer shows, though another is on its way');
        closeMenu(); await settle(); asked[3].answer.resolve(); await settle();

        press(field('priority')); await settle(); press(button('Medium', pop())); await until(() => asked.length === 5, 'A change goes to Jira');
        press(status()); await until(() => asked.length === 6, 'and the ticket is read meanwhile');
        asked[4].answer.resolve(); await settle(); asked[5].answer.resolve(); await settle(); await settle();
        assert(field('priority').textContent?.includes('Medium') === true, `A read that began before the change does not take it back: ${field('priority').textContent}`);
      }
      finally { closeMenu(); view.dispose(); }
    }],
    ['Take a change back after its page was left', async () => {
      const page = <JiraIntegration><JiraTicketPanel issue={assigned} action={null} answering={0}>{null}</JiraTicketPanel></JiraIntegration>, sent: unknown[] = [];
      const clock = controlTimers(6000), view = show(<><TicketNotes />{page}</>, undefined, { updateJiraIssue: async (_at, fields) => {
        sent.push(fields.priority);
        return jiraDetail({ ...assigned, priority: fields.priority === '3' ? { id: '3', name: 'Medium' } : assigned.priority });
      } });
      const toast = () => document.querySelector('.sh-toast:not([data-leaving]) .sh-toast__text')?.textContent;
      const go = async (to: ReactNode) => { flushSync(() => view.root.render(<><TicketNotes />{to}</>)); await settle(); };
      try {
        await until(() => document.querySelector('.jira-field-row[data-field="customfield_10"]') !== null, 'The ticket is there');
        press(field('priority')); await settle(); press(button('Medium', pop())); await until(() => toast() === 'ENG-1007: priority is now Medium', 'It says what changed');
        await go(null);
        assert(toast() === 'ENG-1007: priority is now Medium', 'also once its page is left');
        press(button('Undo')); await until(() => sent.join() === '3,2' && toast() === 'ENG-1007: priority is now High', `and takes it back from there: ${sent.join()} ${toast()}`);
        clock.tick(); await settle(); await go(page);
        assert(toast() === undefined, `When its time is over it does not come back with the page: ${toast()}`);
      }
      finally { clock.restore(); view.dispose(); }
    }],
    ['Save one comment at a time', async () => {
      const { asked, ask } = slowAnswers();
      const own = { ...jiraDetail(assigned), comments: ['One', 'Two'].map(body => ({ ...jiraDetail().comments[0], id: body, body, mine: true, editableText: body })) };
      const view = show(ticket, undefined, { getJiraIssue: async () => own, editJiraComment: async () => { await ask('edit'); return own; } });
      const edits = () => [...document.querySelectorAll<HTMLButtonElement>('button[aria-label="Edit comment"]')];
      try {
        await until(() => edits().length === 2, 'The ticket is there');
        press(edits()[0]); await settle(); changeInput(element<HTMLTextAreaElement>('textarea[aria-label="Edit comment"]'), 'One, better'); await settle();
        press(button('Save')); await settle();
        assert(edits().length === 1 && edits()[0].disabled, 'While one comment is saved no other takes the place of its words');
        asked[0].answer.reject(new Error(REFUSED)); await until(() => !edits()[0].disabled, 'It was not saved');
        assert(element<HTMLTextAreaElement>('textarea[aria-label="Edit comment"]').value === 'One, better', 'and its words are there');

        // What was not sent waits with its ticket, and does not take the keyboard from a page that opens.
        press(element('button[aria-label^="Reply to"]')); await settle(); changeInput(element<HTMLTextAreaElement>('textarea[aria-label^="Reply to"]'), 'Half an answer');
        changeInput(element<HTMLTextAreaElement>('textarea[aria-label="Add a comment"]'), 'Half a thought'); await settle();
        const written = () => [...document.querySelectorAll('textarea')].map(box => box.value).sort().join();
        flushSync(() => view.root.render(null)); flushSync(() => view.root.render(ticket)); await until(() => document.querySelector('textarea') !== null, 'Its page is there again');
        await settle();
        assert(written() === 'Half a thought,Half an answer,One, better', `Nothing written is lost: ${written()}`);
        assert(!(document.activeElement instanceof HTMLTextAreaElement), `The keyboard stays where it was: ${document.activeElement?.ariaLabel}`);
        document.querySelectorAll<HTMLButtonElement>('.jira-said__edit button').forEach(each => { if (each.textContent === 'Cancel') each.click(); }); changeInput(element<HTMLTextAreaElement>('textarea[aria-label="Add a comment"]'), ''); await settle();
      }
      finally { view.dispose(); }
    }],
    ['Refresh from the header what was never read', async () => {
      const offline = new Set(['ticket']);
      const kept = (shown: boolean) => <KeptPage shown={shown}>{ticket}</KeptPage>;
      const view = show(kept(true), offline, { getJiraIssue: async (_at, refresh) => !refresh ? listed : offline.has('ticket') ? refused() : jiraDetail(assigned) });
      try {
        await says(said('Couldn’t load the ticket’s details'), 'The page says that it is not whole');
        (await headerChoice('Refresh')).click(); await until(() => document.querySelector('.sh-toast:not([data-leaving])') !== null, 'The header says that it could not be read again');
        assert(failures().join() === said('Couldn’t load the ticket’s details'), `and the page goes on saying what it lacks: ${failures().join()}`);
        offline.clear(); press(button('Try again', element('.ticket-page'))); await until(() => failures().length === 0, 'until it is read');
        offline.add('ticket'); (await headerChoice('Refresh')).click(); await until(() => document.querySelector('.sh-toast:not([data-leaving]) .sh-toast__text')?.textContent === `Couldn’t refresh. ${REFUSED}`, 'After that the header alone says');
        assert(failures().length === 0, `that a refresh failed: ${failures().join()}`);
        flushSync(() => view.root.render(kept(false))); await settle(); flushSync(() => view.root.render(kept(true)));
        await says(said('Couldn’t refresh this ticket'), 'Opened again, the page says itself that it may be old');
      }
      finally { view.dispose(); }
    }],
    ['Search again where a search failed', async () => {
      const offline = new Set(['people', 'sprints', 'links']);
      const view = show(ticket, offline);
      try {
        await until(() => document.querySelector('.jira-field-row[data-field="customfield_10"]') !== null, 'The ticket is there');
        press(field('assignee')); await settle();
        changeInput(element<HTMLInputElement>('.jira-field-menu input'), 'sam');
        await says(said('Couldn’t search'), 'A search that failed does not say that nothing matches', pop);
        offline.delete('people');
        press(button('Try again', pop())); await until(() => pop().textContent?.includes('Sam Rivera') === true && failures(pop()).length === 0, 'and finds them once it can');

        closeMenu(); await settle(); press(field('customfield_10')); await settle();
        await says(said('Couldn’t load the choices'), 'So do the sprints', pop);
        offline.delete('sprints');
        press(button('Try again', pop())); await until(() => pop().textContent?.includes('Sprint 31') === true, 'that can be moved to');

        press(button('Link a ticket')); await settle();
        const key = element<HTMLInputElement>('[aria-label="Ticket to link"]');
        changeInput(key, 'ENG-8');
        await says(said('Couldn’t load the ways to link'), 'And the ways to link a ticket');
        assert(element<HTMLSelectElement>('[aria-label="How it is linked"]').selectedOptions[0].text === 'Not loaded yet' && key.value === 'ENG-8', 'which leave the form as it is');
        offline.clear();
        press(button('Try again')); await until(() => failures().length === 0 && document.querySelectorAll('[aria-label="How it is linked"] option').length === 3, 'and join it later');
      }
      finally { view.dispose(); }
    }],
    ['Keep a ticket in its sprint while the sprints are read', async () => {
      const read = Promise.withResolvers<void>(), moved: unknown[] = [];
      const view = show(ticket, undefined, { listJiraSprints: async () => { await read.promise; return [SPRINT, { ...SPRINT, id: 12, name: 'Sprint 32' }]; }, moveJiraIssue: async (_at, sprint) => { moved.push(sprint); return jiraDetail(assigned); } });
      const enter = () => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      try {
        await until(() => document.querySelector('.jira-field-row[data-field="customfield_10"]') !== null, 'The ticket is there');
        press(field('customfield_10'), 'keys'); await until(() => document.querySelector('.jira-pop .slate-loading') !== null, 'A key opens its sprints, which are still read');
        enter(); await settle();
        assert(moved.length === 0 && pop().querySelector('.slate-menu__item') === null, `Return finds nothing to pick yet: ${pop().textContent}`);
        read.resolve(); await until(() => pop().querySelectorAll('.slate-menu__item').length === 3, 'They are there, and Backlog with them');
        assert(document.activeElement?.textContent === 'Sprint 31' && pop().querySelectorAll('[data-lit]').length === 1, `The one it is in is lit: ${document.activeElement?.textContent}`);
        enter(); await until(() => document.querySelector('.jira-pop:not([data-leaving])') === null, 'Return picks it');
        assert(moved.length === 0, `and the ticket stays where it is: ${JSON.stringify(moved)}`);
      }
      finally { view.dispose(); }
    }],
    ['Pick nothing for a ticket before anything is typed', async () => {
      const moved: unknown[] = [], sprints = Array.from({ length: 10 }, (_, index) => ({ ...SPRINT, id: 2 + index, name: `Sprint ${22 + index}` }));
      const view = show(ticket, undefined, { listJiraSprints: async () => sprints, moveJiraIssue: async (_at, sprint) => { moved.push(sprint); return jiraDetail(assigned); } });
      const enter = () => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      try {
        await until(() => document.querySelector('.jira-field-row[data-field="customfield_10"]') !== null, 'The ticket is there');
        press(field('customfield_10'), 'keys'); await until(() => document.querySelector('.jira-pop input') !== null, 'So many sprints come with a field to find one');
        enter(); await settle();
        assert(moved.length === 0 && pop().querySelectorAll('.slate-menu__item').length > 8, `Return in the empty field moves it nowhere: ${JSON.stringify(moved)}`);
        changeInput(element<HTMLInputElement>('input', pop()), '24'); await settle(); enter();
        await until(() => moved.length === 1, 'Return after a few letters picks what they find');
        assert(JSON.stringify(moved[0]).includes('4'), `which is that sprint: ${JSON.stringify(moved)}`);
      }
      finally { view.dispose(); }
    }],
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
    ['Leave what was asked for to its own answer', async () => {
      const { asked, ask } = slowAnswers();
      const visible = showPage(), clock = controlClock(undefined, 60_000);
      const older = { ...jiraIssue, id: '2', key: 'ENG-2', title: 'An older ticket' };
      let away = false;
      const view = show(list, undefined, { listJiraIssues: async (_place, query, refresh, next) => {
        if (!refresh) return jiraPage([], { fetchedAt: null });
        await ask(query.completed ? 'finished' : next ?? 'first');
        return jiraPage(next === undefined ? [jiraIssue] : [jiraIssue, older], { nextPageToken: next === undefined ? 'next' : null, sprints: [SPRINT], error: away ? REFUSED : null });
      } });
      const last = () => asked[asked.length - 1].answer.resolve();
      try {
        await until(() => asked.length === 1, 'The list is asked for'); last(); await until(() => document.querySelector('.jira-news__load') !== null, 'and is there');
        press(element('[aria-label="Done"] > button')); await settle(); press(element('[aria-label="Done"] > button')); await settle();
        assert(asked.length === 2 && !button('Load more tickets').disabled, 'Finished tickets that nobody waits for any more hold up nothing');

        away = true;
        press(button('Check Jira now')); await settle(); clock.tick(60_000); await settle();
        assert(Number(asked.length) === 3, `The check of each minute does not come over the one that was asked for: ${asked.map(each => each.what).join()}`);
        last(); await until(() => button('Check Jira now').title === REFUSED, 'which says why it failed');
        away = false;
        press(button('Load more tickets')); await settle(); clock.tick(60_000); await settle();
        assert(Number(asked.length) === 4 && asked[3].what === 'next' && waits('Load more tickets'), 'Nor over the next page, which its button waits for');
        last(); await until(() => document.querySelectorAll('.jira-news__row').length === 2, 'and which comes');
        clock.tick(60_000); await settle();
        assert(Number(asked.length) === 5, 'After that it goes on');
      }
      finally { visible(); clock.restore(); view.dispose(); }
    }],
    ['Find who the team is before a list of theirs', async () => {
      const { asked, ask } = slowAnswers();
      const sam = { accountId: 'sam', displayName: 'Sam Rivera', avatarUrl: null };
      const theirs = { ...jiraIssue, id: '3', key: 'ENG-3', assignee: sam };
      const view = show(list, undefined, { listJiraIssues: async (_place, query, refresh) => {
        if (!refresh) return jiraPage([], { fetchedAt: null });
        await ask(query.mine ? 'mine' : query.people.join('+') || `sprint ${query.sprintIds.join()}`);
        return jiraPage(query.mine ? [jiraIssue] : query.people.length > 0 ? [theirs] : [jiraIssue, theirs], { sprints: [SPRINT] });
      } });
      try {
        await until(() => asked.length === 1, 'The list is asked for'); asked[0].answer.resolve(); await until(() => document.querySelectorAll('.jira-news__row').length === 1, 'and is there');
        press(button('Which sprints: Active sprints')); await settle(); press(button('Backlog', pop())); await until(() => asked.length === 2, 'The backlog is asked for'); asked[1].answer.resolve(); await settle();
        button('My team').click(); await until(() => asked.length === 3, 'Its people come from the sprints of the viewer');
        assert(asked[2].what === 'sprint 11' && document.querySelector('.jira-skeleton') !== null && !document.body.textContent?.includes('You have no ticket'), `Until they are known nobody is called missing: ${asked[2].what}`);
        asked[2].answer.resolve(); await until(() => asked.length === 4, 'Then their list is asked for');
        assert(asked[3].what === 'me+sam' && document.querySelectorAll('.jira-news__row').length === 0, `by name, and the tickets of the sprint do not pass for it: ${asked[3].what}`);
        asked[3].answer.resolve(); await until(() => document.querySelector('[data-ticket="ENG-3"]') !== null, 'and is there');
      }
      finally { view.dispose(); }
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

        const { asked, ask } = slowAnswers();
        window.bridge.listWorkspaceJiraIssues = async (_id, refresh) => { if (refresh) await ask('refresh'); return jiraPage([assigned], { error: refresh ? REFUSED : null }); };
        press(button('Refresh tickets')); await until(() => asked.length === 1, 'A refresh is asked for');
        press(button('Mark ENG-1007 as Epic')); await until(() => asked.length === 2, 'and a change has the list read again before it is done');
        asked[0].answer.resolve(); await until(() => failures().join() === said('Couldn’t refresh the tickets'), 'It still says why it failed'); asked[1].answer.resolve();
      }
      finally { view.dispose(); }
    }],
  ]);
}
