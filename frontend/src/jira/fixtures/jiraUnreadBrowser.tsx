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

import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createPreviewBridge } from '../../agents/fixtures/previewBridge';
import { assert, button, changeInput, element, press, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { Bridge, ItemStartOptions, WorkspaceDto } from '../../types';
import { slowAnswers } from '../../workspaces/fixtures/slowAnswers';
import type { JiraIssue } from '../contracts';
import { JiraIntegration, JiraWorkspaceDialog } from '../JiraHost';
import { JiraTicketLayer } from '../JiraScreen';
import { jiraDetail, jiraIssue } from './jira';
import '../../index.css';

const REFUSED = 'Jira could not be reached.';
const assigned: JiraIssue = { ...jiraIssue, workspace: { id: 'workspace', name: 'Repository' } };
const refused = async () => { throw new Error(REFUSED); };

/** Shows a part of Jira over a bridge that answers at once, but for `more`. */
function show(view: ReactNode, more: Partial<Bridge>) {
  localStorage.clear();
  window.bridge = {
    ...createPreviewBridge('workspace'), listWorkItems: async () => [], markJiraSeen: async () => [], recordJiraRecentTouch: async () => {},
    listJiraLinkTypes: async () => [{ id: '1', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }],
    ...more,
  } as Partial<Bridge> as Bridge;
  const fixture = createFixtureRoot();
  fixture.host.style.height = '100vh';
  flushSync(() => fixture.root.render(view));
  return fixture;
}
const ticket = <JiraTicketLayer location={{ connectionId: 'connection', cloudId: 'site', issueId: jiraIssue.id }} onClose={() => {}} />;

const words = (selector: string) => element(selector).textContent ?? '';
const said = (what: string, why = REFUSED) => `${what}${why}Try again`;
/** What is said to have failed, in the order of the page. */
const failures = (root: ParentNode = document) => [...root.querySelectorAll('.slate-state')].map(each => each.textContent);
const says = (what: string, message: string, root?: () => ParentNode) => until(() => failures(root?.()).join() === what, message).catch(() => { throw new Error(`${message}: ${failures(root?.()).join() || 'nothing'}`); });
const escape = (target: Element) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
const waits = (label: string, root?: ParentNode) => { const waiting = button(label, root); return waiting.ariaBusy === 'true' && document.activeElement === waiting; };

/** Changes to a ticket while Jira thinks: each waits in its own button, once, and one that is refused says why there and keeps the words. */
export async function run() {
  return runScenarios([
    ['Wait where a ticket is changed', async () => {
      const { asked, ask } = slowAnswers();
      const own = { ...jiraDetail(assigned), comments: [{ ...jiraDetail().comments[0], mine: true, editableText: 'Mind the nulls' }] };
      const slow = async (what: string) => { await ask(what); return own; };
      const view = show(ticket, { getJiraIssue: async () => own, createLocalJiraChild: async () => { await ask('child'); throw new Error('unused'); },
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
      const view = show(<JiraIntegration><JiraWorkspaceDialog issue={jiraIssue} onClose={() => { given = 'closed'; }} onAssigned={value => { given = value.issue.key; }} /></JiraIntegration>, {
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
  ]);
}
