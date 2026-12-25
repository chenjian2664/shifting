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
import { useState } from 'react';
import { PlannedSteps, usePlannedSteps } from '../../agents/PlannedSteps';
import { assert, button, changeInput, element, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { ZOOM_REFERENCE } from '../../githubReference';
import { HISTORY_CHANGED } from '../../home/timelineEvent';
import type { AgentTaskDto, Bridge, PullRequestDetailDto, PullRequestDto } from '../../types';
import type { CloseRule } from '../../workitems/contracts';
import type { PullMessage } from '../messages';
import PullDetails from '../PullDetails';
import { STEPS_CHANGED } from '../stepContracts';
import type { PullStep, PullSteps, StepAction, StepMoment, StepTicket } from '../steps';
import { pr, prDetail } from './pullRequest';
import '../../index.css';

const ADDRESS = 'https://github.com/owner/repo/pull/40';
type Of<K extends StepAction['kind']> = Extract<StepAction, { kind: K }>;
export const SLACK: Of<'SLACK'> = { kind: 'SLACK', team: 'T1', channel: 'C1', thread: '1766600000.000100', to: 'ana in #uploads', text: 'An upload over the limit says why now: {pull request}' };
export const MAIL: Of<'EMAIL'> = { kind: 'EMAIL', from: 'dan@demo.example', to: ['cleo@demo.example'], cc: [], subject: 'Upload limits', body: 'The demo works with 20 MB now.' };
export const NEXT: Of<'TASK'> = { kind: 'TASK', title: 'Limit by plan', text: 'Read the limit from the plan.', agent: 'codex', model: 'gpt-5.5', effort: 'high' };
export const TICKET: Of<'NEW_TICKET'> = { kind: 'NEW_TICKET', connectionId: 'jira', cloudId: 'cloud', project: 'DEMO', type: '10001', title: 'Name the limit in the API docs', body: '', relates: 'DEMO-7' };

let ids = 0;
export const step = (action: StepAction, extra: Partial<PullStep> = {}): PullStep => ({
  id: `step-${++ids}`, turnId: null, moment: 'MERGED', action, state: 'PLANNED', detail: null, result: null, revision: 0, updatedAt: new Date(Date.now() - 86_400_000).toISOString(),
  waitsFor: null, since: null, agent: null, ...extra,
});
/** Three days before now. */
const DAYS_AGO = new Date(Date.now() - 3 * 86_400_000).toISOString();
export const rule = (extra: Partial<CloseRule> = {}): Required<CloseRule> => ({ mode: 'AUTO', status: null, comment: true, includeUnmerged: false, ...extra });
export const ticket = (extra: Partial<StepTicket> = {}): StepTicket => ({
  kind: 'JIRA', key: 'jira:cloud:10042', label: 'DEMO-7', title: 'Uploads fail over 10 MB', url: 'https://demo.example/browse/DEMO-7', status: 'In Progress', workItemId: 'work-1', revision: 3,
  closing: { rule: rule(), source: 'DEMO-7', stage: 'WAITING', detail: 'Waiting on #40.', dismissed: false }, waitsFor: [], closedAt: null, comment: null, ...extra,
});

/** A backend that keeps the steps in memory; every write is told in `calls`. */
function fakeSteps(kept: PullSteps, stubs: Partial<Bridge>) {
  let current = kept;
  const calls: unknown[][] = [];
  const replaced = (id: string, revision: number, change: (step: PullStep) => PullStep[]) => {
    const found = current.steps.find(each => each.id === id);
    if (found?.revision !== revision) throw new Error('This step changed meanwhile. Look at it again.');
    current = { ...current, steps: current.steps.flatMap(each => each === found ? change({ ...each, revision: revision + 1 }) : [each]) };
  };
  const original = window.bridge;
  window.bridge = {
    ...original,
    getUserProfile: async () => { throw new Error('No viewer in this fixture'); },
    listUnifiedWorkItems: async () => [],
    getSlackGroupSettings: async () => [{ team: 'T1', name: 'Demo', live: true }] as never,
    listSlackGroupChannels: async () => [{ id: 'C1', name: 'uploads', private: false }, { id: 'C2', name: 'platform', private: false }],
    listJiraConnections: async () => [{ id: 'jira', state: 'connected', sites: [{ id: 'cloud', name: 'Demo', url: 'https://demo.example' }] }] as never,
    workItemJiraTypes: async () => [{ id: '10001', name: 'Task' }, { id: '10004', name: 'Bug' }],
    getGoogleStatus: async () => ({ accounts: [{ email: 'dan@demo.example' }] }) as never,
    getModelSettings: async () => ({ providers: [], agents: [] }) as never,
    openInAppBrowser: async (href: string) => { calls.push(['open', href]); return undefined as never; },
    openSlackInGroup: async (...place: unknown[]) => { calls.push(['slack', ...place]); return 'tab'; },
    getPullSteps: async () => structuredClone(current),
    getPullMessages: async () => [],
    getTaskSteps: async () => structuredClone({ steps: current.steps, tickets: current.tickets.map(each => ({ turnId: 'turn-1', ticket: each })) }),
    setWorkItemCloseRule: async (...told: unknown[]) => {
      calls.push(['work-rule', ...told]);
      current = { ...current, tickets: [] };
      return undefined as never;
    },
    addPullStep: async (_workspace: string, _number: number, added: { moment: StepMoment; action: StepAction }) => {
      calls.push(['add', added.moment, added.action]);
      const made = step(added.action, { moment: added.moment });
      current = { ...current, steps: [...current.steps, made] };
      return made;
    },
    changePullStep: async (_workspace: string, id: string, changed: { revision: number; moment: StepMoment; action: StepAction }) => {
      calls.push(['change', changed.moment, changed.action]);
      replaced(id, changed.revision, each => [{ ...each, moment: changed.moment, action: changed.action }]);
      return current.steps.find(each => each.id === id) as PullStep;
    },
    answerPullStep: async (_workspace: string, id: string, revision: number, said: string) => {
      calls.push([said]);
      replaced(id, revision, each => said === 'leave-out' ? [] : [{ ...each, state: said === 'found' ? 'DONE' : 'PLANNED', detail: null }]);
    },
    setPullTicketRule: async (_workspace: string, _number: number, { key }: { key: string }, set: CloseRule | null) => {
      calls.push(['rule', key, set]);
      current = { ...current, tickets: current.tickets.map(each => each.key === key
        ? { ...each, closing: set === null ? null : { rule: rule(set), source: each.label, stage: 'WAITING', detail: 'Waiting on #40.', dismissed: false } } : each) };
    },
    answerPullComment: async (_workspace: string, _number: number, _item: string, taskId: string, said: string) => {
      calls.push(['comment', taskId, said]);
      current = { ...current, tickets: current.tickets.map(each => ({ ...each, comment: said === 'drop' ? null : each.comment })) };
    },
    closeWorkItemSource: async (...work: unknown[]) => { calls.push(['close', ...work]); return undefined as never; },
    ...stubs,
  } as Bridge;
  return {
    calls,
    /** What someone else changed meanwhile. */
    put: (steps: PullSteps) => { current = steps; },
    restore: () => { window.bridge = original; },
  };
}

/** Each row's words, as "name | says". */
const rowsOf = (host: ParentNode | null): string[] =>
  [...host?.querySelectorAll('.pull-details__name') ?? []].map(name => [name.firstChild?.textContent, name.querySelector('small')?.textContent].filter(Boolean).join(' | '));

/** The panel beside a pull request. */
export function showSteps(kept: PullSteps, detail: Partial<PullRequestDetailDto> = {}, stubs: Partial<Bridge> = {}) {
  const { calls, put, restore } = fakeSteps(kept, stubs);
  const fixture = createFixtureRoot();
  fixture.host.style.width = '320px';
  const value = prDetail({ repo: 'owner/repo', number: 40, title: 'Read the upload limit from the settings', htmlUrl: ADDRESS, ...detail });
  const row = pr({ repo: 'owner/repo', number: 40, title: value.title ?? undefined, htmlUrl: ADDRESS, state: value.state });
  flushSync(() => fixture.root.render(<PullDetails pr={row} detail={value} over={false} workspaceId="workspace" work={{ tasks: [], start: [], task: null, related: { items: [] }, onPick: () => {} }}
    onRefresh={async () => {}} onDetailUpdate={() => {}} />));
  const section = () => fixture.host.querySelector<HTMLElement>('section:is([aria-label="When it merges"], [aria-label="After the merge"])');
  return { calls, put, section, host: fixture.host, rows: () => rowsOf(section()), dispose: () => { fixture.dispose(); restore(); } };
}

function Turn({ pull }: { pull: PullRequestDto | null }) {
  const [task] = useState(() => ({ id: 'task-1', workspaceId: 'workspace', title: 'Read the upload limit' }) as AgentTaskDto);
  const { planned, changed } = usePlannedSteps(task, false);
  return <PlannedSteps task={task} pull={pull} planned={planned} turnId="turn-1" onChanged={changed} />;
}

/** What a turn of a task shows under its answer. */
export function showTurn(kept: PullStep[], pull: PullRequestDto | null, tickets: StepTicket[] = []) {
  const { calls, restore } = fakeSteps({ tickets, steps: kept.map(each => ({ ...each, turnId: 'turn-1' })), waiting: [] }, {});
  const fixture = createFixtureRoot();
  fixture.host.style.width = '760px';
  flushSync(() => fixture.root.render(<Turn pull={pull} />));
  return { calls, host: fixture.host, rows: () => rowsOf(fixture.host), dispose: () => { fixture.dispose(); restore(); } };
}

const none: PullSteps = { tickets: [], steps: [], waiting: [] };
const ago = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString();
export const MESSAGES: PullMessage[] = [
  { key: 'asked', kind: 'slack', title: 'Uploads over 10 MB fail for a customer', who: 'ana in #uploads', how: 'ASKED', at: ago(50), address: 'https://demo.slack.com/archives/C1/p1766600000000100',
    place: { team: 'T1', channel: 'C1', thread: '1766600000.000100', to: 'ana in #uploads' }, answers: [ago(3)] },
  { key: 'read', kind: 'slack', title: 'What does the proxy allow?', who: 'ben in #platform', how: 'READ', at: ago(49), address: 'https://demo.slack.com/archives/C2/p1766500000000100',
    place: { team: 'T1', channel: 'C2', thread: '1766500000.000100', to: 'ben in #platform' }, answers: [] },
  { key: 'talk', kind: 'talk', title: 'Uploads fail', who: 'you and the Assistant', how: 'ASKED', at: ago(31), address: '#/assistant/talk-1', place: null, answers: [] },
  { key: 'mail', kind: 'mail', title: 'Upload limits for the demo', who: 'cleo', how: 'ASKED', at: ago(30), address: 'https://mail.google.com/mail/?authuser=dan%40demo.example#all/t1', place: null, answers: [] },
];
const inMenu = (label: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>('.atn-menu__item')].find(item => item.textContent?.trim() === label);
  assert(found !== undefined, `The menu has ${label}: ${[...document.querySelectorAll('.atn-menu__item')].map(item => item.textContent).join(', ')}`);
  return found;
};

async function choose(shown: ReturnType<typeof showSteps>, label: string): Promise<HTMLFormElement> {
  button('Add a step', shown.section() ?? shown.host).click();
  await until(() => document.querySelector('.atn-menu') !== null, 'The menu opens');
  inMenu(label).click();
  await until(() => shown.host.querySelector('.pull-step__form') !== null, 'The form opens');
  return element<HTMLFormElement>('.pull-step__form', shown.host);
}

async function each(kept: PullSteps, test: (shown: ReturnType<typeof showSteps>) => Promise<void>, detail: Partial<PullRequestDetailDto> = {}, stubs: Partial<Bridge> = {}) {
  const shown = showSteps(kept, detail, stubs);
  try {
    await until(() => shown.section() !== null, 'The part shows');
    await test(shown);
  }
  finally { shown.dispose(); }
}

export async function run(): Promise<{ name: string; error?: string }[]> {
  return runScenarios([
    ['every row says what will happen, with its exact words', () => each({
      tickets: [ticket(), ticket({ kind: 'ISSUE', key: 'owner/repo#31', label: '#31', closing: { rule: rule({ mode: 'ASK', comment: false }), source: '#31', stage: 'WAITING', detail: '', dismissed: false } }),
        ticket({ key: 'jira:cloud:2', label: 'DEMO-9', waitsFor: ['#41', 'owner/docs#5'] }), ticket({ key: 'jira:cloud:3', label: 'DEMO-3', closing: null })],
      steps: [step(SLACK), step({ ...MAIL, to: ['cleo@demo.example', 'ben@other.example'] }), step(NEXT), step(SLACK, { waitsFor: 'Waits for Shifting’s window' }), step(TICKET, { state: 'IDEA', agent: 'codex' })],
      waiting: [{ workspaceId: 'workspace', taskId: 'task-2', title: 'Limit by plan' }],
    }, async ({ rows, section }) => {
      assert(JSON.stringify(rows()) === JSON.stringify([
        'Set DEMO-7 to Done, with a comment | In progress now', 'Close #31 | Asks you first', 'Set DEMO-9 to Done, with a comment | Waits for #41, owner/docs#5 too',
        `Tell ana in #uploads | “An upload over the limit says why now: ${ADDRESS}”`, 'Email cleo and 1 more | “The demo works with 20 MB now.”', 'Start “Limit by plan” | Codex · goes on from here',
        'Tell ana in #uploads | Waits for Shifting’s window', 'Create a ticket? | “Name the limit in the API docs” · from Codex', 'Limit by plan | Goes on when it merges']), `The rows: ${rows().join('\n')}`);
      assert(section()?.querySelector('[title="Only you see this. Nothing of it is on GitHub."]') !== null, 'A lock says who sees it');
      assert(section()?.querySelector('.work-count') === null, 'Nothing is counted before the merge');
    })],
    ['after the merge the same rows say what became of each, and open it', async () => {
      const zoomed: unknown[] = [];
      const onZoom = (event: Event) => { zoomed.push((event as CustomEvent).detail); };
      window.addEventListener(ZOOM_REFERENCE, onZoom);
      try {
        await each({
          tickets: [ticket({ closing: { rule: rule(), source: 'DEMO-7', stage: 'CLOSED', detail: 'Moved DEMO-7 to Done.', dismissed: false }, closedAt: new Date(Date.now() - 86_400_000).toISOString() })],
          steps: [step(SLACK, { state: 'DONE', result: 'https://demo.slack.com/archives/C1/p1766600000000200' }), step(MAIL, { state: 'FAILED', detail: 'Google sign-in ended' }),
            step(NEXT, { state: 'DONE', result: 'task:task-3' }), step(SLACK, { state: 'UNSURE', detail: 'No answer from Slack' }), step(SLACK, { state: 'ASKS', since: DAYS_AGO }),
            step(MAIL, { state: 'LEFT_OUT', since: new Date(Date.now() - 86_400_000).toISOString() }), step(TICKET, { state: 'DONE', result: 'https://demo.example/browse/DEMO-12' })],
          waiting: [],
        }, async ({ rows, section, calls, host }) => {
          assert(JSON.stringify(rows()) === JSON.stringify(['Set DEMO-7 to Done, with a comment | yesterday', 'Told ana in #uploads | yesterday', 'Not sent to cleo | Google sign-in ended',
            'Started “Limit by plan” | yesterday', 'Maybe sent to ana in #uploads | No answer from Slack', 'Tell ana in #uploads? | Merged 3 days ago', 'Left out: Email cleo | Closed yesterday',
            'Created DEMO-12 | yesterday']), `The rows: ${rows().join('\n')}`);
          assert(section()?.querySelector('.work-count')?.textContent === '4/7', `Four of seven are done: ${section()?.querySelector('.work-count')?.textContent}`);
          const open = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('.pull-step .pull-details__row')].find(row => row.textContent?.startsWith(name))?.click();
          open('Told ana');
          open('Started');
          await until(() => calls.length === 1 && zoomed.length === 1, 'Both open');
          assert(JSON.stringify([calls, zoomed]) === JSON.stringify([[['open', 'https://demo.slack.com/archives/C1/p1766600000000200']], [{ kind: 'task', workspaceId: 'workspace', taskId: 'task-3' }]]),
            `What opened: ${JSON.stringify([calls, zoomed])}`);
          await settle();
          button('Look', host).click();
          await until(() => calls.length === 2, 'Look opens the thread');
          await until(() => [...host.querySelectorAll('button')].some(each => each.textContent === 'It is there'), 'After a look the user can say what they found');
          button('It is there', host).click();
          await until(() => rows().filter(row => row.startsWith('Told ana')).length === 2, 'What was found is done');
          assert(calls.pop()?.[0] === 'found', 'The step is kept as found');
          assert(JSON.stringify(calls[1]) === JSON.stringify(['slack', 'T1', 'C1', '1766600000.000100']), `The thread: ${JSON.stringify(calls[1])}`);
          await settle();
          button('Send', host).click();
          await until(() => calls.length === 3, 'Send goes on');
          assert(calls[2][0] === 'send', 'The late message goes out on the click');
        }, { state: 'merged' });
      }
      finally { window.removeEventListener(ZOOM_REFERENCE, onZoom); }
    }],
    ['a message is planned with the words the user sees, for the merge or for now', () => each(none, async shown => {
      const form = await choose(shown, 'Tell someone in Slack');
      const text = element<HTMLTextAreaElement>('textarea', form);
      const words = (): string => text.value;
      assert(words() === `Merged: Read the upload limit from the settings ${ADDRESS}`, `The first words: ${words()}`);
      assert(button('Add', form).disabled, 'It needs a place');
      button('Now', form).click();
      await settle();
      assert(words() === `Read the upload limit from the settings ${ADDRESS}`, `Nothing says merged before it is: ${words()}`);
      await until(() => form.querySelectorAll('option').length === 3, 'The channels are read');
      const to = element<HTMLSelectElement>('select', form);
      to.value = 'T1 C2';
      to.dispatchEvent(new Event('change', { bubbles: true }));
      changeInput(text, 'The limit is read from the settings.');
      await settle();
      button('When it merges', form).click();
      await settle();
      assert(words() === 'The limit is read from the settings.', 'The user’s own words stay');
      button('Add', form).click();
      await until(() => shown.rows().length === 1, 'The step is there');
      assert(JSON.stringify(shown.calls) === JSON.stringify([['add', 'MERGED', { kind: 'SLACK', team: 'T1', channel: 'C2', thread: null, to: '#platform', text: 'The limit is read from the settings.' }]]),
        `What was saved: ${JSON.stringify(shown.calls)}`);
      assert(shown.host.querySelector('.pull-step__form') === null, 'The form closes');
    })],
    ['a step opens to change it, and words that were left alone stay their writer’s', () => each({ ...none, steps: [step(SLACK, { agent: 'codex' })] }, async ({ host, calls, rows }) => {
      element<HTMLButtonElement>('.pull-step .pull-details__row', host).click();
      await settle();
      const text = element<HTMLTextAreaElement>('textarea', host);
      assert(text.value === `An upload over the limit says why now: ${ADDRESS}`, 'The words show the address');
      button('Now', host).click();
      await settle();
      button('Send', host).click();
      await until(() => calls.length === 1 && host.querySelector('.pull-step__form') === null, 'It is saved');
      assert(JSON.stringify(calls[0]) === JSON.stringify(['change', 'NOW', SLACK]), `Only the moment changed: ${JSON.stringify(calls[0])}`);
      element<HTMLButtonElement>('.pull-step .pull-details__row', host).click();
      await settle();
      element('textarea', host).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await settle();
      assert(host.querySelector('.pull-step__form') === null && rows().length === 1, 'Escape closes the form alone');
    })],
    ['an agent’s idea waits for Add or Leave out', () => each({ ...none, steps: [step(TICKET, { state: 'IDEA', agent: 'codex' }), step(MAIL, { state: 'IDEA' })] }, async ({ host, calls, rows }) => {
      button('Add', host).click();
      await until(() => rows().includes('Create a ticket | “Name the limit in the API docs”'), 'The first is planned');
      button('Leave out', host).click();
      await until(() => rows().length === 1, 'The second is gone');
      assert(JSON.stringify(calls) === JSON.stringify([['accept'], ['leave-out']]), `What was said: ${JSON.stringify(calls)}`);
    })],
    ['a step that nobody knows of goes again only from its form', () => each({ ...none, steps: [step(SLACK, { state: 'UNSURE', detail: 'No answer from Slack' })] }, async ({ host, calls }) => {
      assert([...host.querySelectorAll('.pull-step button')].every(each => each.textContent !== 'Try again'), 'The row offers a look, not a second message');
      element<HTMLButtonElement>('.pull-step .pull-details__row', host).click();
      await settle();
      button('Try again', host).click();
      await until(() => calls.length === 2, 'It goes again');
      assert(JSON.stringify(calls.map(([what]) => what)) === JSON.stringify(['change', 'send']), `What was said: ${JSON.stringify(calls)}`);
    }, { state: 'merged' })],
    ['a ticket’s rule is made, changed and removed here, and no comment means none', () => each({ ...none, tickets: [ticket({ closing: null, comment: { taskId: 'task-1', state: 'PLANNED', detail: null } })] }, async shown => {
      assert(JSON.stringify(shown.rows()) === JSON.stringify(['Comment on DEMO-7 | What became of the pull request']), `The start’s comment: ${shown.rows().join('\n')}`);
      const form = await choose(shown, 'Set DEMO-7 to Done');
      element<HTMLInputElement>('input[type="checkbox"]', form).click();
      changeInput(element<HTMLInputElement>('input:not([type="checkbox"])', form), 'Released');
      await settle();
      button('Ask me first', form).click();
      await settle();
      button('Add', form).click();
      await until(() => shown.rows()[0]?.startsWith('Set DEMO-7 to Released'), 'The rule is there');
      assert(JSON.stringify(shown.calls) === JSON.stringify([['comment', 'task-1', 'drop'], ['rule', 'jira:cloud:10042', rule({ mode: 'ASK', status: 'Released', comment: false })]]),
        `What was saved: ${JSON.stringify(shown.calls)}`);
      element<HTMLButtonElement>('[aria-label^="Leave out"]', shown.host).click();
      await until(() => shown.rows().length === 0, 'The rule is gone');
      assert(JSON.stringify(shown.calls[2]) === JSON.stringify(['rule', 'jira:cloud:10042', null]), 'No rule is left');
    })],
    ['what changed meanwhile is told and shown again', () => each({ ...none, steps: [step(SLACK, { id: 'late', state: 'ASKS', since: DAYS_AGO })] }, async ({ host, put, rows }) => {
      put({ ...none, steps: [step(SLACK, { id: 'late', state: 'DONE', revision: 2 })] });
      button('Send', host).click();
      await until(() => rows()[0]?.startsWith('Told ana'), 'How it stands now shows');
      assert(host.querySelector('[role="alert"]')?.textContent === 'This step changed meanwhile. Look at it again.', 'Why nothing was sent shows');
    }, { state: 'merged' })],
    ['an answer given elsewhere shows here at once, and the history hears of what is done', () => each({ ...none, steps: [step(SLACK)] }, async ({ put, rows }) => {
      let told = 0;
      const heard = () => { told += 1; };
      window.addEventListener(HISTORY_CHANGED, heard);
      try {
        put({ ...none, steps: [step(SLACK, { state: 'DONE' })] });
        window.dispatchEvent(new Event(STEPS_CHANGED));
        await until(() => rows()[0]?.startsWith('Told ana'), 'How it stands now shows');
        await until(() => told === 1, `The history hears of it once: ${told}`);
      }
      finally { window.removeEventListener(HISTORY_CHANGED, heard); }
    }, { state: 'merged' })],
    ['the messages open where they are, and what is new in them is new once', async () => {
      window.localStorage.removeItem('shifting.messagesOpened');
      const shown = showSteps(none, {}, { getPullMessages: async () => MESSAGES });
      const section = () => shown.host.querySelector<HTMLElement>('section[aria-label="Messages"]');
      const rows = () => rowsOf(section());
      try {
        await until(() => rows().length === 4, 'The messages show');
        assert(JSON.stringify(rows()) === JSON.stringify(['Uploads over 10 MB fail for a customer | ana in #uploads · 1 new reply', 'What does the proxy allow? | ben in #platform · read on the way',
          'Uploads fail | you and the Assistant · yesterday',
          'Upload limits for the demo | cleo · yesterday']), `The rows: ${rows().join('\n')}`);
        section()?.querySelectorAll<HTMLButtonElement>('.pull-details__row')[0].click();
        await until(() => rows()[0].endsWith('2d ago') || rows()[0].endsWith('2 days ago'), `The reply is not new any more: ${rows()[0]}`);
        section()?.querySelectorAll<HTMLButtonElement>('.pull-details__row')[2].click();
        await until(() => window.location.hash === '#/assistant/talk-1', 'The talk opens');
        section()?.querySelectorAll<HTMLButtonElement>('.pull-details__row')[3].click();
        await until(() => shown.calls.length === 2, 'The mail opens');
        assert(JSON.stringify(shown.calls) === JSON.stringify([['slack', 'T1', 'C1', '1766600000.000100'], ['open', MESSAGES[3].address]]), `What opened: ${JSON.stringify(shown.calls)}`);
        button('Send a message', section() as HTMLElement).click();
        await until(() => document.querySelector('.atn-menu') !== null, 'The menu opens');
        inMenu('Tell someone in Slack').click();
        await until(() => (shown.host.querySelector<HTMLSelectElement>('.pull-step__form select')?.options.length ?? 0) === 4, 'The threads and the channels are there');
        const form = element<HTMLFormElement>('.pull-step__form', shown.host);
        assert(element<HTMLSelectElement>('select', form).selectedOptions[0].textContent === 'ana in #uploads', 'The answer goes where it was asked');
        button('Send', form).click();
        await until(() => shown.calls.length === 3, 'It goes out');
        assert(JSON.stringify(shown.calls[2]) === JSON.stringify(['add', 'NOW', { kind: 'SLACK', team: 'T1', channel: 'C1', thread: '1766600000.000100', to: 'ana in #uploads',
          text: `Read the upload limit from the settings ${ADDRESS}` }]), `What goes out: ${JSON.stringify(shown.calls[2])}`);
      }
      finally { shown.dispose(); }
    }],
    ['a turn shows what it planned, to change or undo it, also before there is a pull request', async () => {
      const turn = showTurn([step(SLACK), step(NEXT), step(MAIL, { moment: 'OPENED' })], null, [ticket()]);
      try {
        await until(() => turn.rows().length === 4, 'The steps show');
        const heads = () => [...turn.host.querySelectorAll('.planned-steps > header')].map(head => [...head.children].map(part => part.textContent).filter(Boolean).join(' | '));
        assert(JSON.stringify(heads()) === JSON.stringify(['When it merges | 3 steps · Slack and Jira as you', 'When the pull request opens | 1 step · email as you']), `The heads: ${heads().join('\n')}`);
        assert(turn.rows()[0].startsWith('Set DEMO-7 to Done, with a comment'), `The ticket’s rule: ${turn.rows()[0]}`);
        assert(turn.rows()[1].endsWith('says why now: {pull request}”'), `No address is there yet: ${turn.rows()[1]}`);
        assert(turn.rows()[2] === 'Start “Limit by plan” | “Read the limit from the plan.” · Codex', `The task’s words: ${turn.rows()[2]}`);
        button('Change', turn.host).click();
        await until(() => turn.host.querySelector('.pull-step__form') !== null, 'The first opens');
        button('Cancel', turn.host).click();
        await settle();
        [...turn.host.querySelectorAll<HTMLButtonElement>('.pull-details__row')][1].click();
        await until(() => turn.host.querySelector('textarea') !== null, 'Any other opens with a click');
        changeInput(element<HTMLTextAreaElement>('textarea', turn.host), 'The limit is read from the settings.');
        await settle();
        button('Save', turn.host).click();
        await until(() => turn.rows()[1] === 'Tell ana in #uploads | “The limit is read from the settings.”', 'The new words show');
        button('Undo', turn.host).click();
        await until(() => turn.rows().length === 1, 'What the merge would do is gone');
        assert(JSON.stringify(turn.calls.map(([what]) => what)) === JSON.stringify(['change', 'work-rule', 'leave-out', 'leave-out']), `What was said: ${JSON.stringify(turn.calls)}`);
      }
      finally { turn.dispose(); }
      const after = showTurn([step(SLACK, { state: 'DONE' }), step(NEXT, { state: 'FAILED', detail: 'The agent is not signed in' })], pr({ number: 40, state: 'merged', htmlUrl: ADDRESS }));
      try {
        await until(() => after.rows().length === 2, 'What became of them shows');
        assert(after.host.querySelector('header')?.textContent?.startsWith('After #40 merged') === true, 'It tells of the merge');
        assert([...after.host.querySelectorAll('footer')].length === 0, 'What went out cannot be undone');
      }
      finally { after.dispose(); }
    }],
    ['a closed pull request with nothing planned shows nothing, and long words never widen the panel', async () => {
      const shown = showSteps(none, { state: 'closed' });
      try {
        await settle();
        await settle();
        assert(shown.section() === null, 'Nothing shows');
      }
      finally { shown.dispose(); }
      const long = 'https://demo.example/'.padEnd(400, 'averylongaddress');
      await each({ tickets: [ticket({ closing: { rule: rule({ status: 'Waiting for the release of the next version' }), source: 'DEMO-7', stage: 'FAILED', detail: long, dismissed: false } })],
        steps: [step({ ...SLACK, to: `someone with a long name in #${'a-very-long-channel-name'.repeat(4)}`, text: long }), step(NEXT, { state: 'FAILED', detail: long }), step({ ...MAIL, subject: long, body: long }, { state: 'IDEA' })], waiting: [] },
      async ({ host, section }) => {
        const right = host.getBoundingClientRect().right;
        const wide = [...section()?.querySelectorAll('*') ?? []].filter(node => node.getBoundingClientRect().right > right + 0.5);
        assert(wide.length === 0, `Nothing leaves the panel at ${right}: ${wide.map(node => `${node.className} ${node.getBoundingClientRect().right} ${node.textContent?.slice(0, 30)}`).join(', ')}`);
        for (const act of host.querySelectorAll<HTMLElement>('.pull-step:not(.is-asking) > .pull-step__act')) {
          const words = act.parentElement?.querySelector('.pull-details__name')?.getBoundingClientRect();
          assert(words !== undefined && words.right <= act.getBoundingClientRect().left, 'A button stands beside the words, not over them');
        }
        element<HTMLButtonElement>('.pull-step .pull-details__row', host).click();
        await settle();
        const form = element('.pull-step__form', host).getBoundingClientRect();
        assert(form.right <= right && form.width > 200, 'The form fits');
      });
    }],
  ]);
}
