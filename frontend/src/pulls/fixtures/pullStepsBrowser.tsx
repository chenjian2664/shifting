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
import { TWICE_MS } from '@shifting/ui/usePopoverDismiss';
import { flushSync } from 'react-dom';
import { Activity, useState } from 'react';
import { PlannedSteps, usePlannedSteps } from '../../agents/PlannedSteps';
import { assert, button, changeInput, controlTimers, element, press, putIn, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { ZOOM_REFERENCE } from '../../githubReference';
import { HISTORY_CHANGED } from '../../home/timelineEvent';
import { settingsRoute } from '../../settings/routes';
import type { AgentTaskDto, Bridge, PullRequestDetailDto } from '../../types';
import { GOALS_CHANGED } from '../../workitems/changes';
import type { CloseRule } from '../../workitems/contracts';
import { LayerCovered } from '../../Zoom';
import type { PullMessage } from '../messages';
import PullDetails, { PullColumns } from '../PullDetails';
import { STEPS_CHANGED, type PullStep, type PullSteps, type StepAction, type StepMoment, type StepPull, type StepTicket } from '../steps';
import { pr, prDetail } from './pullRequest';
import '../../index.css';

const ADDRESS = 'https://github.com/owner/repo/pull/40';
type Of<K extends StepAction['kind']> = Extract<StepAction, { kind: K }>;
export const SLACK: Of<'SLACK'> = { kind: 'SLACK', team: 'T1', channel: 'C1', thread: '1766600000.000100', to: 'ana in #uploads', text: 'An upload over the limit says why now: {pull request}' };
export const MAIL: Of<'EMAIL'> = { kind: 'EMAIL', from: 'dan@demo.example', to: ['cleo@demo.example'], cc: [], subject: 'Upload limits', body: 'The demo works with 20 MB now.' };
export const NEXT: Of<'TASK'> = { kind: 'TASK', title: 'Limit by plan', text: 'Read the limit from the plan.', agent: 'codex', model: 'gpt-5.5', effort: 'high', draft: null };
export const TICKET: Of<'NEW_TICKET'> = { kind: 'NEW_TICKET', connectionId: 'jira', cloudId: 'cloud', project: 'DEMO', type: '10001', title: 'Name the limit in the API docs', body: '', relates: 'DEMO-7' };

let ids = 0;
export const step = (action: StepAction, extra: Partial<PullStep> = {}): PullStep => ({
  id: `step-${++ids}`, workspaceId: 'workspace', turnId: null, moment: 'MERGED', action, state: 'PLANNED', detail: null, result: null, revision: 0, updatedAt: new Date(Date.now() - 86_400_000).toISOString(),
  waitsFor: null, since: null, agent: null, pull: null, asked: false, ...extra,
});
/** Three days before now. */
const DAYS_AGO = new Date(Date.now() - 3 * 86_400_000).toISOString();
export const rule = (extra: Partial<CloseRule> = {}): Required<CloseRule> => ({ mode: 'AUTO', status: null, comment: true, includeUnmerged: false, ...extra });
export const ticket = (extra: Partial<StepTicket> = {}): StepTicket => ({
  kind: 'JIRA', key: 'jira:cloud:10042', label: 'DEMO-7', title: 'Uploads fail over 10 MB', url: 'https://demo.example/browse/DEMO-7', status: 'In Progress', workItemId: 'work-1', revision: 3, says: 'The work is done: owner/repo#40 merged: https://github.com/owner/repo/pull/40',
  ruleSays: 'The work is done: owner/repo#40 merged: https://github.com/owner/repo/pull/40',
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
    getTaskSteps: async () => structuredClone({ steps: current.steps, tickets: current.tickets.map(each => ({ turnId: 'turn-1', ticket: each, first: true, pull: null })) }),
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
      replaced(id, changed.revision, each => [{ ...each, state: 'PLANNED', detail: null, moment: changed.moment, action: changed.action }]);
      return current.steps.find(each => each.id === id) as PullStep;
    },
    answerPullStep: async (_workspace: string, id: string, revision: number, said: string) => {
      calls.push([said]);
      replaced(id, revision, each => said === 'leave-out' ? [] : [{ ...each, state: said === 'found' ? 'DONE' : 'PLANNED', detail: null }]);
    },
    setPullTicketRule: async (_workspace: string, _number: number, { key }: { key: string }, set: CloseRule | null) => {
      calls.push(['rule', key, set]);
      current = { ...current, tickets: current.tickets.map(each => each.key === key
        ? { ...each, comment: set?.comment === true ? each.comment : null, closing: set === null ? null : { rule: rule(set), source: each.label, stage: 'WAITING', detail: 'Waiting on #40.', dismissed: false } } : each) };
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

/** The panel beside a pull request, or `over` a narrow page until the user puts it away. */
export function showSteps(kept: PullSteps, detail: Partial<PullRequestDetailDto> = {}, stubs: Partial<Bridge> = {}, over = false) {
  const { calls, put, restore } = fakeSteps(kept, stubs);
  const fixture = createFixtureRoot();
  fixture.host.style.width = over ? '640px' : '320px';
  if (over) fixture.host.style.cssText += 'display: flex; height: 600px';
  const value = prDetail({ repo: 'owner/repo', number: 40, title: 'Read the upload limit from the settings', htmlUrl: ADDRESS, ...detail });
  const row = pr({ repo: 'owner/repo', number: 40, title: value.title ?? undefined, htmlUrl: ADDRESS, state: value.state });
  /**
   * Draws it again, as a newer read of the pull request does, or as it is put away and back: a floating one with its button, the other with its page.
   * It can also be `under` a card, which makes it inert, or beside the Assistant's bar, which does not.
   */
  const draw = (newer: Partial<PullRequestDetailDto> = {}, shown = true, under: 'card' | 'bar' | null = null) => flushSync(() => {
    const panel = <LayerCovered.Provider value={under !== null}><div className="contents" inert={under === 'card'}><PullDetails pr={{ ...row, state: newer.state ?? row.state }} detail={{ ...value, ...newer }}
      workspaceId="workspace" work={{ tasks: [], start: [], task: null, related: { items: [] }, onPick: () => {} }} onRefresh={async () => {}} onDetailUpdate={() => {}} /></div></LayerCovered.Provider>;
    fixture.root.render(!over ? <Activity mode={shown ? 'visible' : 'hidden'}>{panel}</Activity> : <PullColumns details={{ columns: () => {}, shown, over, onToggle: () => {}, onClose: () => draw(newer, false) }} aside={panel}><p className="beside">The page</p></PullColumns>);
  });
  draw();
  const section = () => fixture.host.querySelector<HTMLElement>('section:is([aria-label="When it merges"], [aria-label="After the merge"])');
  /** The steps were read, so one can be added. */
  const isRead = () => section()?.querySelector('[aria-label="Add a step"]') != null;
  return { calls, put, draw, section, isRead, host: fixture.host, rows: () => rowsOf(section()), dispose: () => { fixture.dispose(); restore(); } };
}

function Turn() {
  const [task] = useState(() => ({ id: 'task-1', workspaceId: 'workspace', title: 'Read the upload limit' }) as AgentTaskDto);
  const { planned, changed } = usePlannedSteps(task, false);
  return <PlannedSteps task={task} planned={planned} turnId="turn-1" onChanged={changed} />;
}

/** The pull request that a turn's steps are for. */
export const pull = (stands: StepPull['stands']): StepPull => ({ number: 40, title: 'Read the upload limit from the settings', address: ADDRESS, stands });

/** What a turn of a task shows under its answer. */
export function showTurn(kept: PullStep[], tickets: StepTicket[] = [], stubs: Partial<Bridge> = {}) {
  const inTurn = (steps: PullStep[]): PullSteps => ({ tickets, steps: steps.map(each => ({ ...each, turnId: 'turn-1' })), waiting: [] });
  const { calls, put, restore } = fakeSteps(inTurn(kept), stubs);
  const fixture = createFixtureRoot();
  fixture.host.style.width = '760px';
  const draw = (shown = true, under: 'card' | 'bar' | null = null) => flushSync(() => fixture.root.render(<Activity mode={shown ? 'visible' : 'hidden'}><LayerCovered.Provider value={under !== null}><div inert={under === 'card'}><Turn /></div></LayerCovered.Provider></Activity>));
  draw();
  return { calls, draw, put: (steps: PullStep[]) => put(inTurn(steps)), host: fixture.host, rows: () => rowsOf(fixture.host), dispose: () => { fixture.dispose(); restore(); } };
}

const none: PullSteps = { tickets: [], steps: [], waiting: [] };
const ago = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString();
export const MESSAGES: PullMessage[] = [
  { key: 'asked', conversation: 'SLACK:slack:C1:1766600000.000100', kind: 'slack', title: 'Uploads over 10 MB fail for a customer', who: 'ana in #uploads', how: 'ASKED', at: ago(50), address: 'https://demo.slack.com/archives/C1/p1766600000000100',
    place: { team: 'T1', channel: 'C1', thread: '1766600000.000100', to: 'ana in #uploads' }, answers: [ago(3)] },
  { key: 'read', conversation: 'SLACK:slack:C2:1766500000.000100', kind: 'slack', title: 'What does the proxy allow?', who: 'ben in #platform', how: 'READ', at: ago(49), address: 'https://demo.slack.com/archives/C2/p1766500000000100',
    place: { team: 'T1', channel: 'C2', thread: '1766500000.000100', to: 'ben in #platform' }, answers: [] },
  { key: 'talk', conversation: 'talk-1', kind: 'talk', title: 'Uploads fail', who: 'you and the Assistant', how: 'ASKED', at: ago(31), address: '#/assistant/talk-1', place: null, answers: [] },
  { key: 'mail', conversation: 'MAIL:p1:t1', kind: 'mail', title: 'Upload limits for the demo', who: 'cleo', how: 'ASKED', at: ago(30), address: 'https://mail.google.com/mail/?authuser=dan%40demo.example#all/t1', place: null, answers: [] },
];
/** Who gets an email, and what it says, in its form. */
const TO = '.pull-step__people', MESSAGE = 'textarea:not(.pull-step__people)';
/** The open menu, not one on its way out. */
const menu = (): HTMLElement | null => document.querySelector<HTMLElement>('.atn-menu:not([data-leaving])');
const inMenu = (label: string): HTMLButtonElement => {
  const items = [...menu()?.querySelectorAll<HTMLButtonElement>('.slate-menu__item') ?? []];
  const found = items.find(item => item.textContent?.trim() === label);
  assert(found !== undefined, `The menu has ${label}: ${items.map(item => item.textContent).join(', ')}`);
  return found;
};

async function choose(shown: ReturnType<typeof showSteps>, label: string): Promise<HTMLFormElement> {
  button('Add a step', shown.section() ?? shown.host).click();
  await until(() => menu() !== null, 'The menu opens');
  inMenu(label).click();
  await until(() => shown.host.querySelector('.pull-step__form') !== null, 'The form opens');
  return element<HTMLFormElement>('.pull-step__form', shown.host);
}

async function each(kept: PullSteps, test: (shown: ReturnType<typeof showSteps>) => Promise<void>, detail: Partial<PullRequestDetailDto> = {}, stubs: Partial<Bridge> = {}) {
  const shown = showSteps(kept, detail, stubs);
  try {
    await until(shown.isRead, 'The part shows');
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
        `Tell ana in #uploads | “An upload over the limit says why now: ${ADDRESS}”`, 'Email cleo and ben@other.example | “The demo works with 20 MB now.”', 'Start “Limit by plan” | Codex · goes on from here',
        'Tell ana in #uploads | Waits for Shifting’s window', 'Create a ticket in DEMO? | from Codex', 'Limit by plan | Goes on when it merges']), `The rows: ${rows().join('\n')}`);
      assert(section()?.querySelector('[title="Only you see this. Nothing of it is on GitHub."]') !== null, 'A lock says who sees it');
      assert(section()?.querySelector('.work-count') === null, 'Nothing is counted before the merge');
    })],
    ['after the merge the same rows say what became of each, and open it', async () => {
      const zoomed: unknown[] = [];
      const onZoom = (event: Event) => { zoomed.push((event as CustomEvent).detail); };
      window.addEventListener(ZOOM_REFERENCE, onZoom);
      try {
        await each({
          tickets: [ticket({ closing: { rule: rule(), source: 'DEMO-7', stage: 'CLOSED', detail: 'Set DEMO-7 to Done', dismissed: false }, closedAt: new Date(Date.now() - 86_400_000).toISOString() })],
          steps: [step(SLACK, { state: 'DONE', result: 'https://demo.slack.com/archives/C1/p1766600000000200' }), step(MAIL, { state: 'FAILED', detail: 'Google sign-in ended' }),
            step(NEXT, { state: 'DONE', result: 'task:task-3' }), step(SLACK, { state: 'UNSURE', detail: 'No answer from Slack' }), step(SLACK, { state: 'ASKS', since: DAYS_AGO }),
            step(MAIL, { state: 'LEFT_OUT', since: new Date(Date.now() - 86_400_000).toISOString() }), step(TICKET, { state: 'DONE', result: 'https://demo.example/browse/DEMO-12' })],
          waiting: [],
        }, async ({ rows, section, calls, host }) => {
          assert(JSON.stringify(rows()) === JSON.stringify(['Set DEMO-7 to Done | yesterday', 'Told ana in #uploads | yesterday', 'Not sent to cleo | Google sign-in ended',
            'Started “Limit by plan” | yesterday', 'Maybe sent to ana in #uploads | No answer from Slack', 'Tell ana in #uploads? | Merged 3d ago', 'Left out: Email cleo | Closed yesterday',
            'Created DEMO-12 | yesterday']), `The rows: ${rows().join('\n')}`);
          assert(section()?.querySelector('.work-count')?.textContent === '4/7', `Four of seven are done: ${section()?.querySelector('.work-count')?.textContent}`);
          const open = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('.pull-step .pull-details__row')].find(row => row.textContent?.startsWith(name))?.click();
          open('Told ana');
          open('Started');
          await until(() => calls.length === 1 && zoomed.length === 1, 'Both open');
          assert(JSON.stringify([calls, zoomed]) === JSON.stringify([[['slack', 'T1', 'C1', '1766600000.000100']], [{ kind: 'task', workspaceId: 'workspace', taskId: 'task-3' }]]),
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
    ['what is pasted for the next task stands in quotation marks, which its name does not show, and people get a paste as it is', () => each(none, async shown => {
      const theirs = 'Please push it to the release branch.';
      const pasteInto = async (label: string) => {
        const form = await choose(shown, label), box = element<HTMLTextAreaElement>('textarea', form);
        box.select();
        await putIn(box, theirs);
        return { form, box };
      };
      const { form } = await pasteInto('Start a task');
      button('Add', form).click();
      await until(() => shown.rows().length === 1, 'The task is planned');
      const [, , task] = shown.calls[0] as [string, string, { title: string; text: string }];
      assert(task.text === `“${theirs}”` && task.title === theirs, `What its agent gets, and its name: ${JSON.stringify(task)}`);
      const { box } = await pasteInto('Tell someone in Slack');
      assert(box.value === theirs, `What people get: ${box.value}`);
      button('Cancel', element('.pull-step__form', shown.host)).click();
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
    ['what the user wants to see first says so, and an idea says whose it is', () => each({ ...none, steps: [step(MAIL, { state: 'IDEA', agent: 'codex', asked: true }), step(MAIL, { state: 'IDEA', agent: 'codex' }),
      step(MAIL, { state: 'IDEA', moment: 'OPENED', asked: true })] }, async ({ rows }) => {
      assert(JSON.stringify(rows()) === JSON.stringify(['Email cleo? | Asks you first', 'Email cleo? | from Codex', 'Email cleo? | When it opens · Asks you first']), `The rows: ${rows().join('\n')}`);
    }, { draft: true })],
    ['a mail names everybody who gets it, and an idea shows all that it writes', () => {
      const mail: StepAction = { ...MAIL, cc: ['eve@other.example'], subject: 'Limits and the key', body: `${'The limit is in the settings now. '.repeat(8)}\n\nOur key is abc123.` };
      return each({ ...none, steps: [step(mail), step({ ...mail, cc: ['dan@demo.example', 'eve@other.example'] }, { state: 'IDEA' })] }, async ({ host }) => {
        const names = [...host.querySelectorAll<HTMLElement>('.pull-step .pull-details__name')];
        assert(names.map(name => name.firstChild?.textContent).join('\n') === 'Email cleo (copy to eve@other.example)\nEmail cleo (copy to dan and eve@other.example)?', `Who gets it: ${names.map(name => name.textContent).join('\n')}`);
        assert(names.every(name => name.scrollWidth <= name.clientWidth), 'No name is cut off');
        const words = element<HTMLElement>('.pull-step .pull-step__words', host);
        assert(words.textContent?.includes('Limits and the key\n\nThe limit') === true && words.textContent.includes('Our key is abc123.'), `What the yes is for: ${words.textContent}`);
      });
    }],
    ['a row shows all that it writes wherever a click sends it, or it is there to be looked at before it goes', () => {
      const words = `${'The limit is in the settings now. '.repeat(8)}\n\nOur key is abc123.`, mail: StepAction = { ...MAIL, subject: 'Limits and the key', body: words };
      const goes = ticket({ closing: { rule: rule({ mode: 'ASK' }), source: 'DEMO-7', stage: 'READY', detail: 'All linked work is done.', dismissed: false } });
      const lost = ticket({ key: 'jira:cloud:2', label: 'DEMO-9', says: 'It merged, and our key is abc123.', closing: null, comment: { taskId: 'task-1', state: 'FAILED', detail: 'The sign-in to this Jira site ended.' } });
      // The start of a task chose another comment than the rule has.
      const both = ticket({ key: 'jira:cloud:3', label: 'DEMO-10', says: 'Pull request merged, and our key is abc123.', ruleSays: 'The work is done, and our key is abc123.', closing: goes.closing,
        comment: { taskId: 'task-2', state: 'FAILED', detail: 'The sign-in to this Jira site ended.' } });
      const cases = [step(mail, { state: 'ASKS', since: DAYS_AGO }), step(mail, { state: 'FAILED', detail: 'Google sign-in ended' }), step(mail, { state: 'UNSURE', detail: 'No answer from Google' }),
        step(mail, { waitsFor: 'Goes in a few minutes, so that you can look at it first' })];
      return each({ ...none, tickets: [goes, lost, both], steps: [...cases, step(mail)] }, async ({ host }) => {
        const all = [...host.querySelectorAll<HTMLElement>('.pull-step__words .slate-tl-quote-text')].map(each => each.textContent);
        const mails = `“Limits and the key\n\n${words}”`, wanted = [`“${goes.says}”`, `“${lost.says}”`, `“${both.ruleSays}”`, `“${both.says}”`, mails, mails, mails, mails];
        assert(JSON.stringify(all) === JSON.stringify(wanted), `What the rows show: ${all.join('\n---\n')}`);
      }, { state: 'merged' });
    }],
    ['nobody at a public mail service is named like a colleague', () => each({ ...none, steps: [step({ ...MAIL, from: 'demo-dan@gmail.com', to: ['demo-cleo@gmail.com', 'ben@demo.example'] })] }, async ({ rows }) => {
      assert(rows()[0].startsWith('Email demo-cleo@gmail.com and ben@demo.example | '), `Who gets it: ${rows()[0]}`);
    })],
    ['everybody who gets an email is in sight in its form, however many they are', () => each({ ...none, steps: [step({ ...MAIL, to: Array.from({ length: 7 }, (_, at) => `somebody.with.a.name.${at}@customer.example`), cc: ['eve@other.example', 'a.rather.long.name.of.somebody@a-rather-long-company-name.example'] })] }, async ({ host }) => {
      element<HTMLButtonElement>('.pull-step .pull-details__row', host).click();
      await until(() => host.querySelectorAll(TO).length === 2, 'Its form opens');
      await settle();
      for (const field of host.querySelectorAll<HTMLTextAreaElement>(TO)) assert(field.scrollHeight <= field.clientHeight && field.clientHeight > 40, `${field.value} takes ${field.scrollHeight} of ${field.clientHeight}`);
      const [to] = host.querySelectorAll<HTMLTextAreaElement>(TO), enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      to.dispatchEvent(enter);
      assert(enter.defaultPrevented, 'Enter begins no line among them');
      changeInput(to, 'cleo@demo.example');
      await settle();
      assert(to.offsetHeight === element('.pull-step__field > input', host).offsetHeight, `One is as high as any other field: ${to.offsetHeight}`);
      button('Cancel', host).click();
    })],
    ['an agent’s idea waits for Add or Leave out', () => each({ ...none, steps: [step(TICKET, { state: 'IDEA', agent: 'codex' }), step(MAIL, { state: 'IDEA' })] }, async ({ host, calls, rows }) => {
      button('Add', host).click();
      await until(() => rows().includes('Create a ticket in DEMO | “Name the limit in the API docs”'), 'The first is planned');
      button('Leave out', host).click();
      await until(() => rows().length === 1, 'The second is gone');
      assert(JSON.stringify(calls) === JSON.stringify([['send'], ['leave-out']]), `What was said: ${JSON.stringify(calls)}`);
    })],
    ['a step that nobody knows of goes again only from its form', () => each({ ...none, steps: [step(SLACK, { state: 'UNSURE', detail: 'No answer from Slack' })] }, async ({ host, calls }) => {
      assert([...host.querySelectorAll('.pull-step button')].every(each => each.textContent !== 'Try again'), 'The row offers a look, not a second message');
      element<HTMLButtonElement>('.pull-step .pull-details__row', host).click();
      await settle();
      button('Try again', host).click();
      await until(() => calls.length === 1, 'It goes again');
      assert(calls[0][0] === 'change', `What was said: ${JSON.stringify(calls)}`);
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
      assert(JSON.stringify(shown.calls) === JSON.stringify([['rule', 'jira:cloud:10042', rule({ mode: 'ASK', status: 'Released', comment: false })]]),
        `What was saved: ${JSON.stringify(shown.calls)}`);
      element<HTMLButtonElement>('[aria-label^="Leave out"]', shown.host).click();
      await until(() => shown.rows().length === 0, 'The rule is gone');
      assert(JSON.stringify(shown.calls[1]) === JSON.stringify(['rule', 'jira:cloud:10042', null]), 'No rule is left');
    })],
    ['typed words outlive a new state, an answer elsewhere and a folded form, but not Cancel', () => each({ ...none, steps: [step(MAIL, { state: 'IDEA' })] }, async shown => {
      const { host, calls } = shown;
      const words = 'The limit is read from the settings.';
      const text = () => element<HTMLTextAreaElement>('.pull-step__form textarea', host);
      changeInput(element('textarea', await choose(shown, 'Tell someone in Slack')), words);
      await settle();
      button('Leave out', host).click();
      await until(() => calls.length === 1 && !host.querySelector('.pull-step__answers'), 'The idea is gone');
      assert(text().value === words, 'An answer on another row leaves the form alone');
      shown.draw({ state: 'merged' });
      await until(() => shown.section()?.getAttribute('aria-label') === 'After the merge', 'The merge shows');
      assert(text().value === words, 'So does the merge');
      assert(host.querySelector('.pull-step__form footer button')?.textContent === 'Send', 'The button says that it goes out at once');
      text().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await until(() => host.querySelector('.pull-step__form') === null, 'Escape folds the form');
      assert(element<HTMLTextAreaElement>('textarea', await choose(shown, 'Tell someone in Slack')).value === words, 'The words are still there');
      button('Cancel', element('.pull-step__form', host)).click();
      await until(() => host.querySelector('.pull-step__form') === null, 'Cancel closes it');
      assert(element<HTMLTextAreaElement>('textarea', await choose(shown, 'Tell someone in Slack')).value === `Merged: Read the upload limit from the settings ${ADDRESS}`, 'Cancel drops the words');
      button('Cancel', element('.pull-step__form', host)).click();
    })],
    ['only the button sends or moves a ticket, and what an idea does at once stands on it', () => each({ ...none, tickets: [ticket({ closing: null })], steps: [step(SLACK, { state: 'IDEA', agent: 'codex' })] }, async shown => {
      assert([...shown.host.querySelectorAll('.pull-step__act')].map(each => each.textContent).join() === 'Send', 'An idea after the merge goes out with its yes, so the button says so');
      assert(shown.host.querySelector('.pull-step__words')?.textContent === `“An upload over the limit says why now: ${ADDRESS}”`, 'All that it says can be read');
      const form = await choose(shown, 'Send an email');
      const to = element<HTMLTextAreaElement>(TO, form);
      changeInput(to, 'cleo@demo.example');
      await settle();
      assert(!button('Send', form).disabled, 'It could go out');
      const entered = (field: Element) => {
        const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
        field.dispatchEvent(enter);
        assert(enter.defaultPrevented && shown.calls.length === 0, 'Enter in a field or a list sends nothing');
      };
      entered(to);
      button('Cancel', form).click();
      await until(() => shown.host.querySelector('.pull-step__form') === null, 'The form closes');
      const slack = await choose(shown, 'Tell someone in Slack');
      entered(element('select', slack));
      button('Cancel', slack).click();
      await until(() => shown.host.querySelector('.pull-step__form') === null, 'It closes, too');
      const rule = await choose(shown, 'Set DEMO-7 to Done');
      rule.querySelectorAll('input').forEach(entered);
      button('Cancel', rule).click();
    }, { state: 'merged' })],
    ['a pull request that closed is never called merged', () => each({ ...none, steps: [step(SLACK, { state: 'LEFT_OUT', since: DAYS_AGO })] }, async shown => {
      const words = element<HTMLTextAreaElement>('textarea', await choose(shown, 'Tell someone in Slack')).value;
      assert(words === `Read the upload limit from the settings ${ADDRESS}`, `The first words: ${words}`);
      button('Cancel', element('.pull-step__form', shown.host)).click();
    }, { state: 'closed' })],
    ['each workspace lists its own channels, or says why not', () => each(none, async shown => {
      const form = await choose(shown, 'Tell someone in Slack');
      await until(() => form.querySelectorAll('optgroup').length === 3, 'The groups are there');
      const groups = [...form.querySelectorAll('optgroup')].map(group => `${group.label}: ${[...group.children].map(option => option.textContent).join(', ')}`);
      assert(JSON.stringify(groups) === JSON.stringify(['About this pull request: ana in #uploads where it was asked, ben in #platform · What does the proxy allow?', 'Demo: #general in Demo', 'Acme: Slack gave no answer']),
        `The places: ${groups.join('\n')}`);
      assert(element<HTMLSelectElement>('select', form).value === 'T1 C1 1766600000.000100', 'It answers where it was asked');
      button('Cancel', form).click();
    }, {}, {
      getPullMessages: async () => MESSAGES,
      getSlackGroupSettings: async () => [{ team: 'T1', name: 'Demo', live: false }, { team: 'T2', name: 'Acme', live: true }] as never,
      listSlackGroupChannels: async (team: string) => { if (team === 'T2') throw new Error('Slack gave no answer'); return [{ id: 'C5', name: 'general', private: false }]; },
    })],
    ['a form saves over what the user saw, and only then over what is there now', () => each({ ...none, steps: [step(NEXT, { id: 'next' })] }, async ({ host, calls, put, rows }) => {
      element<HTMLButtonElement>('.pull-step .pull-details__row', host).click();
      await settle();
      changeInput(element<HTMLTextAreaElement>('textarea', host), 'Let each plan have its own limit, and say so.');
      await settle();
      put({ ...none, steps: [step(NEXT, { id: 'next', revision: 1, turnId: 'elsewhere' })] });
      button('Save', host).click();
      await until(() => host.querySelector('[role="alert"]')?.textContent === 'This step changed meanwhile. Look at it again.', 'The change elsewhere is told');
      button('Save', host).click();
      await until(() => calls.length === 2 && host.querySelector('.pull-step__form') === null, 'Then it is saved');
      const [, , action] = calls[1] as [string, string, { title: string; text: string }];
      assert(action.title === 'Limit by plan' && action.text === 'Let each plan have its own limit, and say so.', `A name stays: ${JSON.stringify(action)}`);
      assert(rows().length === 1, 'One step');
    })],
    ['each change that comes meanwhile is told once more before a form writes over it', async () => {
      const told = async (host: HTMLElement, put: (revision: number) => void, saved: () => boolean) => {
        const save = async () => { button('Save', host).click(); await settle(); await until(() => host.querySelector('.pull-step__form') === null || host.querySelector('[role="alert"]')?.textContent?.endsWith('changed meanwhile. Look at it again.') === true, 'It says how it went'); };
        for (const revision of [1, 2]) {
          put(revision);
          window.dispatchEvent(new Event(STEPS_CHANGED));
          await settle();
          await save();
          assert(!saved(), `The change to ${revision} is one that the user has not heard of`);
        }
        await save();
        assert(saved(), 'What they were told of is theirs to change');
      };
      await each({ ...none, steps: [step(NEXT, { id: 'next' })] }, async ({ host, put, rows }) => {
        element<HTMLButtonElement>('.pull-step .pull-details__row', host).click();
        await settle();
        changeInput(element<HTMLTextAreaElement>('textarea', host), 'Let each plan have its own limit.');
        await settle();
        await told(host, revision => put({ ...none, steps: [step(NEXT, { id: 'next', revision })] }), () => rows().length === 1);
      });
      let current = ticket();
      await each(none, async ({ host, rows }) => {
        element<HTMLButtonElement>('.pull-step .pull-details__row', host).click();
        await settle();
        changeInput(element<HTMLInputElement>('.pull-step__form input:not([type="checkbox"])', host), 'Released');
        await settle();
        await told(host, revision => { current = ticket({ revision: 3 + revision }); }, () => rows().length === 1);
      }, {}, {
        getPullSteps: async () => structuredClone({ ...none, tickets: [current] }),
        setPullTicketRule: async (_workspace: string, _number: number, { revision }: { revision: number }) => { if (revision !== current.revision) throw new Error('DEMO-7 changed meanwhile. Look at it again.'); },
      });
    }],
    ['what changed meanwhile is told and shown again', () => each({ ...none, steps: [step(SLACK, { id: 'late', state: 'ASKS', since: DAYS_AGO })] }, async ({ host, put, rows }) => {
      put({ ...none, steps: [step(SLACK, { id: 'late', state: 'DONE', revision: 2 })] });
      button('Send', host).click();
      await until(() => rows()[0]?.startsWith('Told ana'), 'How it stands now shows');
      await until(() => host.querySelector('[role="alert"]')?.textContent === 'This step changed meanwhile. Look at it again.', 'Why nothing was sent shows');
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
    ['a reply to a message from here is read together with its thread, and only opening the page asks for a newer copy at once', async () => {
      const asked: boolean[] = [];
      // What was read in another scenario is read in this one, too.
      const question: PullMessage = { ...MESSAGES[0], conversation: 'SLACK:slack:C7:1766600000.000100' };
      const answer: PullMessage = { ...question, key: 'step-1', title: 'It works now', who: 'you in #uploads', how: 'SENT', at: ago(5) };
      const shown = showSteps(none, {}, { getPullMessages: async (_workspace, _number, automatic) => { asked.push(automatic); return [answer, question]; } });
      const rows = () => rowsOf(shown.host.querySelector('section[aria-label="Messages"]'));
      try {
        await until(() => rows().length === 2 && rows().every(row => row.endsWith('1 new reply')), 'Both rows tell of the reply');
        shown.host.querySelectorAll<HTMLButtonElement>('section[aria-label="Messages"] .pull-details__row')[0].click();
        await until(() => rows().every(row => !row.includes('new reply')), 'Opening one reads both');
        window.dispatchEvent(new Event(STEPS_CHANGED));
        await until(() => asked.length === 2, 'It is read again');
        assert(JSON.stringify(asked) === JSON.stringify([false, true]), `How it was asked: ${asked.join()}`);
      }
      finally { shown.dispose(); }
    }],
    ['a message in the channel itself opens with its answers', async () => {
      const posted: PullMessage = { ...MESSAGES[0], key: 'step-2', conversation: 'SLACK:slack:C1:1766310000.000200', address: 'https://demo.slack.com/archives/C1/p1766310000000200', how: 'SENT', who: 'you in #uploads',
        place: { team: 'T1', channel: 'C1', thread: null, to: '#uploads' } };
      const shown = showSteps(none, {}, { getPullMessages: async () => [posted] });
      const row = () => shown.host.querySelector<HTMLButtonElement>('section[aria-label="Messages"] .pull-details__row');
      try {
        await until(() => row() !== null, 'It shows');
        row()?.click();
        await until(() => shown.calls.length === 1, 'It opens');
        assert(JSON.stringify(shown.calls) === JSON.stringify([['slack', 'T1', 'C1', '1766310000.000200']]), `Its thread: ${JSON.stringify(shown.calls)}`);
      }
      finally { shown.dispose(); }
    }],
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
        await until(() => menu() !== null, 'The menu opens');
        inMenu('Tell someone in Slack').click();
        await until(() => (shown.host.querySelector<HTMLSelectElement>('.pull-step__form select')?.options.length ?? 0) === 4, 'The threads and the channels are there');
        const form = element<HTMLFormElement>('.pull-step__form', shown.host);
        assert(element<HTMLSelectElement>('select', form).selectedOptions[0].textContent === 'ana in #uploads where it was asked', 'The answer goes where it was asked');
        button('Send', form).click();
        await until(() => shown.calls.length === 3, 'It goes out');
        assert(JSON.stringify(shown.calls[2]) === JSON.stringify(['add', 'NOW', { kind: 'SLACK', team: 'T1', channel: 'C1', thread: '1766600000.000100', to: 'ana in #uploads',
          text: `Read the upload limit from the settings ${ADDRESS}` }]), `What goes out: ${JSON.stringify(shown.calls[2])}`);
      }
      finally { shown.dispose(); }
    }],
    ['a turn shows what it planned, to change or undo it, also before there is a pull request', async () => {
      const turn = showTurn([step(SLACK), step(NEXT), step(MAIL, { moment: 'OPENED' })], [ticket()]);
      try {
        await until(() => turn.rows().length === 4, 'The steps show');
        const words = () => [...turn.host.querySelectorAll('.pull-step__words .slate-tl-quote-text')].map(each => each.textContent);
        const heads = () => [...turn.host.querySelectorAll('.planned-steps > header')].map(head => [...head.children].map(part => part.textContent).filter(Boolean).join(' | '));
        assert(JSON.stringify(heads()) === JSON.stringify(['When it merges | 3 steps · Slack and Jira as you', 'When the pull request opens | 1 step · email as you']), `The heads: ${heads().join('\n')}`);
        assert(JSON.stringify(turn.rows()) === JSON.stringify(['Set DEMO-7 to Done, with a comment', 'Tell ana in #uploads', 'Start “Limit by plan”', 'Email cleo']), `The rows: ${turn.rows().join('\n')}`);
        // The address is not there yet.
        assert(JSON.stringify(words()) === JSON.stringify(['“The work is done: owner/repo#40 merged: https://github.com/owner/repo/pull/40”', `“${SLACK.text}”`, '“Read the limit from the plan.” · Codex',
          '“Upload limits\n\nThe demo works with 20 MB now.”']), `All that they write: ${words().join('\n')}`);
        button('Change', turn.host).click();
        await until(() => turn.host.querySelector('.pull-step__form') !== null, 'The first opens');
        button('Cancel', turn.host).click();
        await settle();
        [...turn.host.querySelectorAll<HTMLButtonElement>('.pull-details__row')][1].click();
        await until(() => turn.host.querySelector('textarea') !== null, 'Any other opens with a click');
        changeInput(element<HTMLTextAreaElement>('textarea', turn.host), 'The limit is read from the settings.');
        await settle();
        button('Save', turn.host).click();
        await until(() => words()[1] === '“The limit is read from the settings.”', 'The new words show');
        button('Undo', turn.host).click();
        await until(() => turn.rows().length === 1, 'What the merge would do is gone');
        assert(JSON.stringify(turn.calls.map(([what]) => what)) === JSON.stringify(['change', 'work-rule', 'leave-out', 'leave-out']), `What was said: ${JSON.stringify(turn.calls)}`);
      }
      finally { turn.dispose(); }
      const lines = Array.from({ length: 30 }, (_, line) => `Line ${line}`).join('\n');
      const planned = (stands: StepPull['stands']) => [step(SLACK, { state: 'DONE' }), step(NEXT, { state: 'FAILED', detail: 'The agent is not signed in' }),
        step({ ...SLACK, text: lines }, { state: 'IDEA', moment: 'NOW' }), step(MAIL, { state: 'IDEA' })].map(each => ({ ...each, pull: pull(stands) }));
      const after = showTurn(planned('OPEN'));
      try {
        await until(() => after.host.querySelector('header')?.textContent?.startsWith('When #40 merges') === true, 'It waits for the merge');
        after.put(planned('MERGED').slice(0, 3));
        window.dispatchEvent(new Event(STEPS_CHANGED));
        await until(() => after.host.querySelectorAll('.planned-steps').length === 1, 'The merge shows by itself');
        await until(() => after.rows().length === 3, 'What became of them shows, with an idea of after the merge');
        assert(after.host.querySelectorAll('.planned-steps').length === 1 && after.host.querySelector('header')?.textContent?.startsWith('After #40 merged') === true, 'It tells of the merge');
        assert([...after.host.querySelectorAll('footer')].length === 0, 'What went out cannot be undone');
        const more = element<HTMLButtonElement>('[title="Show all that it writes"]', after.host);
        assert(/^\d+ more lines$/.test(more.textContent ?? ''), `Long words fold: ${more.textContent}`);
        more.click();
        await until(() => [...after.host.querySelectorAll('button')].some(each => each.textContent === 'Show less'), 'All of them show');
      }
      finally { after.dispose(); }
    }],
    ['under an answer, Undo takes back only what the turn chose first, and each turn keeps its own pull request', async () => {
      const chosen = { turnId: 'turn-1', ticket: ticket(), pull: null };
      const again = showTurn([], [], { getTaskSteps: async () => ({ steps: [], tickets: [{ ...chosen, first: false }] }) });
      try {
        await until(() => again.rows().length === 1, 'The ticket shows');
        assert([...again.host.querySelectorAll('.planned-steps > footer button')].map(each => each.textContent).join() === 'Change', 'What the user chose before would not come back');
      }
      finally { again.dispose(); }
      // Somebody closed the ticket by hand while the pull request is open.
      const done = ticket({ closing: { rule: rule(), source: 'DEMO-7', stage: 'CLOSED', detail: 'DEMO-7 is already done', dismissed: false } });
      const open = showTurn([], [], { getTaskSteps: async () => ({ steps: [], tickets: [{ turnId: 'turn-1', ticket: done, first: true, pull: pull('OPEN') }] }) });
      try {
        await until(() => open.rows().length === 1, 'The ticket shows');
        assert(open.host.querySelector('header')?.textContent?.startsWith('When #40 merges') === true, `Nothing merged yet: ${open.host.querySelector('header')?.textContent}`);
      }
      finally { open.dispose(); }
      // The message was for #40, which closed. The ticket waits for the next one of the task.
      const told = step(SLACK, { state: 'LEFT_OUT', since: DAYS_AGO, turnId: 'turn-1', pull: pull('CLOSED') });
      for (const [next, head] of [[null, 'When it merges'], [{ ...pull('OPEN'), number: 41 }, 'When #41 merges'], [{ ...pull('MERGED'), number: 41 }, 'After #41 merged']] as const) {
        const moved = showTurn([], [], { getTaskSteps: async () => ({ steps: [told], tickets: [{ ...chosen, first: true, pull: next }] }) });
        try {
          await until(() => moved.rows().length === 2, 'Both show');
          const parts = [...moved.host.querySelectorAll('.planned-steps')].map(part => [part.querySelector('header span')?.textContent, part.querySelector('footer') !== null]);
          assert(JSON.stringify(parts) === JSON.stringify([['#40 closed without a merge', false], [head, next?.stands !== 'MERGED']]), `Each under its own: ${JSON.stringify(parts)}`);
        }
        finally { moved.dispose(); }
      }
    }],
    ['the second click of a double click answers nothing', () => each({ ...none, steps: [step(SLACK, { state: 'IDEA' }), step(MAIL, { state: 'IDEA' })] }, async ({ host, calls }) => {
      const click = (label: string, detail: number) => button(label, host).dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
      click('Send', 1);
      await until(() => calls.length === 1 && host.querySelectorAll('.pull-step__answers').length === 1, 'The first goes out');
      click('Send', 2);
      click('Leave out', 2);
      element('[aria-label^="Leave out: Tell"]', host).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
      await settle();
      assert(JSON.stringify(calls) === JSON.stringify([['send']]), `What was said: ${JSON.stringify(calls)}`);
    }, { state: 'merged' })],
    ['where Slack cannot be opened, the user signs in where Shifting reads it, and can still say what they found', async () => {
      const waits = 'Waits for a Slack page that is signed in to Demo';
      await each({ ...none, steps: [step(SLACK, { waitsFor: waits })] }, async ({ host, calls, section }) => {
        assert(section()?.querySelector('.pull-step.is-told small')?.textContent === waits, 'Why it waits is read to its end');
        button('Open Slack', host).click();
        await until(() => calls.length === 1, 'It opens');
        assert(JSON.stringify(calls) === JSON.stringify([['slack', 'T1', 'C1', '1766600000.000100']]), `The page in its group: ${JSON.stringify(calls)}`);
      });
      const noPage = { openSlackInGroup: async () => { throw new Error('Add a Slack page to a group first.'); } };
      await each({ ...none, steps: [step(SLACK, { waitsFor: waits }), step(SLACK, { state: 'UNSURE', detail: 'No answer from Slack' })] }, async ({ host }) => {
        button('Look', host).click();
        await until(() => [...host.querySelectorAll('button')].some(each => each.textContent === 'It is there'), 'The user may have looked on their phone');
        assert(host.querySelector('[role="alert"]')?.textContent === 'Add a Slack page to a group first.', 'Why nothing opened shows');
        button('Open Slack', host).click();
        await until(() => window.location.hash === settingsRoute('slack'), 'Without a page it leads to where one is added');
      }, {}, noPage);
    }],
    ['a comment that did not go out is said beside the rule, which promises none any more', () => each({ ...none, tickets: [
      ticket({ closing: { rule: rule({ mode: 'ASK', comment: false }), source: 'DEMO-7', stage: 'READY', detail: 'All linked work is done.', dismissed: false },
        comment: { taskId: 'task-1', state: 'FAILED', detail: 'The sign-in to this Jira site ended.' } })] }, async ({ rows, host, calls, section }) => {
      assert(JSON.stringify(rows()) === JSON.stringify(['Set DEMO-7 to Done? | All linked work is done.', 'No comment on DEMO-7 | The sign-in to this Jira site ended.']), `The rows: ${rows().join('\n')}`);
      assert(section()?.querySelector('.work-count')?.textContent === '0/1', 'It is not done');
      let told = 0;
      const heard = () => { told += 1; };
      window.addEventListener(GOALS_CHANGED, heard);
      try {
        button('Try again', host).click();
        await until(() => calls.length === 1, 'The comment goes again');
        button('Set', host).click();
        await until(() => calls.length === 2 && told === 1, 'Home hears of the ticket');
      }
      finally { window.removeEventListener(GOALS_CHANGED, heard); }
      assert(JSON.stringify(calls) === JSON.stringify([['comment', 'task-1', 'again'], ['close', 'workspace', 'work-1']]), `What was said: ${JSON.stringify(calls)}`);
    }, { state: 'merged' })],
    ['words for a merge that never came can still go out, and nothing calls it merged', () => each(none, async shown => {
      const { host, calls } = shown;
      const form = await choose(shown, 'Tell someone in Slack');
      await until(() => form.querySelectorAll('option').length === 3, 'The channels are read');
      const to = element<HTMLSelectElement>('select', form);
      to.value = 'T1 C2';
      to.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
      shown.draw({ state: 'closed' });
      await until(() => host.querySelector('.pull-step__form footer button')?.textContent === 'Send', 'It would go out at once');
      const text = () => element<HTMLTextAreaElement>('.pull-step__form textarea', host);
      assert(text().value === `Read the upload limit from the settings ${ADDRESS}`, `The words nobody touched: ${text().value}`);
      changeInput(text(), 'We leave the limit as it is.');
      await settle();
      text().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await until(() => host.querySelector('.pull-step__form') === null, 'The form folds');
      assert(shown.section() !== null, 'The words can be reached');
      await choose(shown, 'Tell someone in Slack');
      assert(text().value === 'We leave the limit as it is.', 'They are still there');
      button('Send', host).click();
      await until(() => calls.length === 1, 'They go out');
      assert(JSON.stringify(calls[0]) === JSON.stringify(['add', 'NOW', { kind: 'SLACK', team: 'T1', channel: 'C2', thread: null, to: '#platform', text: 'We leave the limit as it is.' }]), `What: ${JSON.stringify(calls[0])}`);
    })],
    ['a form says why it cannot be saved, and gives the keyboard back to the plus', () => each(none, async shown => {
      const { host } = shown;
      const typed = async (words: string) => {
        const mail = await choose(shown, 'Send an email');
        const to = element<HTMLTextAreaElement>(TO, mail);
        changeInput(to, words);
        await settle();
        return { mail, to, add: button('Add', mail) };
      };
      for (const [words, people] of [['Cleo Smith <cleo@demo.example>, "Lee, Ben" <ben@demo.example>; dan@demo.example', 'cleo@demo.example ben@demo.example dan@demo.example'],
        ['cleo@demo.example Ben Smith <ben@demo.example>', 'cleo@demo.example ben@demo.example']]) {
        const before = shown.calls.length;
        (await typed(words)).add.click();
        await until(() => shown.calls.length === before + 1 && host.querySelector('.pull-step__form') === null, `It is saved: ${words}`);
        const [, , { to }] = shown.calls[before] as [string, string, { to: string[] }];
        assert(to.join(' ') === people, `Addresses are taken out of what a mail program copies: ${to.join(' ')}`);
      }
      const { mail, to, add } = await typed('Cleo Smith, ben@demo.example');
      assert(add.disabled && mail.querySelector('[role="alert"]') === null, 'Nothing is said while they type');
      // A window without the focus tells no field that it lost it.
      to.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      await until(() => mail.querySelector('[role="alert"]')?.textContent === 'No email address: Cleo, Smith', `What is none is named: ${mail.querySelector('[role="alert"]')?.textContent}`);
      button('Cancel', mail).click();
      await until(() => document.activeElement === button('Add a step', host), 'The keyboard goes on at the plus');
      const ticketForm = await choose(shown, 'Create a ticket');
      const [project, types] = [element<HTMLInputElement>('input', ticketForm), () => element<HTMLSelectElement>('.pull-step__pair select', ticketForm)];
      changeInput(project, 'OPS');
      await until(() => types().textContent === 'Reading…', 'They are read');
      await until(() => types().textContent === 'No types to choose from', `There are none: ${types().textContent}`);
      button('Cancel', ticketForm).click();
    }, {}, { workItemJiraTypes: async () => [] })],
    ['a step under way turns like every other wait', () => each({ ...none, steps: [step(NEXT, { state: 'STARTED' }), step(SLACK)] }, async ({ host, rows }) => {
      assert(rows()[0] === 'Start “Limit by plan” | Doing it now' && host.querySelectorAll('.pull-step .slate-spinner').length === 1, `It has the spinner, and no other: ${rows().join(', ')}`);
    }, { state: 'merged' })],
    ['a pressed button waits where it is with the others off, and a refusal gives all of them back', async () => {
      let end = (_refusal?: Error) => {};
      const slow = () => new Promise<never>((resolve, reject) => { end = refusal => refusal === undefined ? resolve(undefined as never) : reject(refusal); });
      const waits = async (host: ParentNode, name: string, others: string[]) => {
        const one = button(name, host), { width, height } = one.getBoundingClientRect();
        press(one);
        await until(() => one.querySelector('.slate-spinner') !== null, `${name} shows that it waits`);
        const now = one.getBoundingClientRect();
        assert(one.isConnected && one.getAttribute('aria-busy') === 'true' && !one.disabled && document.activeElement === one && now.width === width && now.height === height,
          `${name} keeps its size and the keyboard: ${width} x ${height}, then ${now.width} x ${now.height}`);
        assert(others.every(other => button(other, host).matches(':disabled')), `Its neighbours are off: ${others.filter(other => !button(other, host).matches(':disabled')).join()}`);
        end(new Error('It gave no answer'));
        await until(() => host.querySelector('[role="alert"]')?.textContent === 'It gave no answer', 'Why nothing happened shows');
        assert(one.isConnected && one.getAttribute('aria-busy') === null && document.activeElement === one && others.every(other => !button(other, host).matches(':disabled')), `${name} can be pressed again`);
      };
      await each({ ...none, steps: [step(MAIL, { state: 'IDEA' })] }, async ({ host }) => {
        await waits(host, 'Add', ['Leave out']);
        await waits(host, 'Leave out', ['Add']);
      }, {}, { answerPullStep: slow });
      await each({ ...none, steps: [step(SLACK, { state: 'FAILED', detail: 'Slack gave no answer' })] }, async ({ host }) => {
        await waits(host, 'Try again', ['Leave out: Not sent to ana in #uploads']);
        await waits(host, 'Leave out: Not sent to ana in #uploads', ['Try again']);
      }, { state: 'merged' }, { answerPullStep: slow });
      await each({ ...none, steps: [step(NEXT)] }, async shown => {
        const { host } = shown;
        element<HTMLButtonElement>('.pull-step .pull-details__row', host).click();
        await settle();
        const text = element<HTMLTextAreaElement>('textarea', host);
        changeInput(text, 'Go on with the limit of each plan.');
        await settle();
        const save = button('Save', host);
        press(save);
        await until(() => save.getAttribute('aria-busy') === 'true', 'It is being saved');
        save.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await settle();
        assert(save.isConnected, 'Nothing can take it back now, so it stays until it says how it went');
        end(new Error('It gave no answer'));
        await until(() => save.getAttribute('aria-busy') === null, 'It can be pressed again');
        await waits(element('.pull-step__form', host), 'Save', ['Cancel']);
        assert(text.value === 'Go on with the limit of each plan.' && !text.disabled, 'The words are still there');
        button('Cancel', host).click();
      }, {}, { changePullStep: slow });
      const turn = showTurn([step(SLACK), step(MAIL)], [], { answerPullStep: slow });
      try {
        await until(() => turn.rows().length === 2, 'The steps show');
        await waits(turn.host, 'Undo', ['Change', 'Leave out: Tell ana in #uploads', 'Leave out: Email cleo']);
      }
      finally { turn.dispose(); }
    }],
    ['the keyboard stays with a step once the button that had it did its work', () => each({ ...none, steps: [step(MAIL, { state: 'IDEA' })] }, async ({ host, rows }) => {
      press(button('Add', host), 'keys');
      await until(() => rows()[0]?.startsWith('Email cleo | '), 'It is planned');
      await until(() => document.activeElement === element('.pull-step .pull-details__row', host), 'The next key goes to its row');
    })],
    ['a key held on a form’s button, or the second click of a double click, does nothing to what is there next', async () => {
      // Nothing is left of the presses before.
      await new Promise(done => setTimeout(done, TWICE_MS));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
      const twice = controlTimers(TWICE_MS);
      const goesOn = (): boolean => {
        const next = document.activeElement ?? document.body;
        const heard = [new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }), new MouseEvent('click', { detail: 2, bubbles: true, cancelable: true })].filter(event => next.dispatchEvent(event));
        // The key is let go, and the time for a second click is over.
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
        twice.tick();
        return heard.length > 0;
      };
      try {
        for (const kept of [{ ...none, steps: [step(NEXT)] }, { ...none, tickets: [ticket()] }]) {
          await each(kept, async ({ host }) => {
            for (const name of ['Cancel', 'Save']) {
              press(element<HTMLButtonElement>('.pull-step .pull-details__row', host), 'keys');
              await until(() => host.querySelector('.pull-step__form') !== null, 'The form opens');
              assert(!goesOn(), 'What opened it writes nothing in it');
              press(button(name, element('.pull-step__form', host)), 'keys');
              await until(() => host.querySelector('.pull-step__form') === null, `${name} closes it`);
              assert(!goesOn(), `${name} opens nothing again`);
            }
          });
        }
        const turn = showTurn([step(MAIL, { state: 'IDEA' }), step(NEXT)]);
        try {
          await until(() => turn.rows().length === 2, 'What a turn planned shows');
          press(button('Change', turn.host), 'keys');
          await until(() => turn.host.querySelector('.pull-step__form') !== null, 'Change opens the first step');
          assert(!goesOn() && turn.calls.length === 0, 'And says nothing to it');
        }
        finally { turn.dispose(); }
      }
      finally { twice.restore(); }
    }],
    ['a late answer leaves the keyboard where the user went on meanwhile', async () => {
      let end = () => {};
      await each({ ...none, steps: [step(MAIL, { state: 'IDEA' })] }, async ({ host }) => {
        const add = button('Add', host);
        // The second press of a double click goes nowhere else.
        for (const [pressed, next] of [[add, element('.pull-step .pull-details__row', host)], [document.body, document.body]]) {
          press(add);
          await until(() => add.getAttribute('aria-busy') === 'true', 'It waits');
          pressed.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
          add.blur();
          end();
          await until(() => add.getAttribute('aria-busy') === null, 'The answer is there');
          await settle();
          assert(document.activeElement === next, `The next key is for ${document.activeElement?.className}`);
        }
      }, {}, { answerPullStep: () => new Promise<never>(resolve => { end = () => resolve(undefined as never); }) });
    }],
    ['the plus waits while it looks for what can be added, and puts its menu away again', async () => {
      let found = (_accounts: string[]) => {};
      const status = () => new Promise<never>(resolve => { found = accounts => resolve({ accounts: accounts.map(email => ({ email })) } as never); });
      await each(none, async shown => {
        const { host } = shown;
        for (const [name, choice] of [['Add a step', 'Send an email'], ['Send a message', 'Send an email']]) {
          const plus = button(name, host);
          press(plus);
          await until(() => plus.getAttribute('aria-busy') === 'true', `${name} waits`);
          plus.click();
          assert(menu() === null, 'There is nothing to choose from yet');
          found(['dan@demo.example']);
          await until(() => menu() !== null, 'The menu opens');
          inMenu(choice);
          plus.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
          plus.click();
          await settle();
          assert(menu() === null && plus.ariaExpanded === 'false', 'The same button closes it');
          press(plus);
          await until(() => plus.getAttribute('aria-busy') === 'true', `${name} waits again`);
          shown.draw({}, false);
          found(['dan@demo.example']);
          await settle();
          shown.draw();
          await until(() => plus.getAttribute('aria-busy') === null, 'The page is back');
          assert(menu() === null, 'A menu that found no button to hang from stays closed');
        }
      }, {}, { getGoogleStatus: status });
    }],
    ['Escape in a form over a narrow page folds the form and nothing else', async () => {
      const shown = showSteps({ ...none, tickets: [ticket({ closing: null }), ticket({ kind: 'ISSUE', key: 'owner/repo#31', label: '#31', closing: null })] }, {}, {}, true);
      const escape = (repeat = false) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, repeat }));
      try {
        await until(shown.isRead, 'The part shows');
        // An issue's form has no field to type in.
        for (const name of ['Set DEMO-7 to Done', 'Close #31', 'Tell someone in Slack']) {
          const form = await choose(shown, name);
          assert(form.contains(document.activeElement), 'The keyboard is in the form');
          // As a press between its fields leaves it.
          (document.activeElement as HTMLElement).blur();
          form.focus();
          escape();
          await until(() => !form.isConnected, 'It folds');
          // The key is still down.
          escape(true);
          await settle();
          assert(shown.host.querySelector('.pull-details') !== null, 'The panel stays');
        }
        escape();
        await until(() => shown.host.querySelector('.pull-details') === null, 'The next press puts the panel away');
      }
      finally { shown.dispose(); }
    }],
    ['a press beside a panel over a narrow page loses no words of a form, and only Cancel drops them', async () => {
      const shown = showSteps({ ...none, tickets: [ticket({ closing: null })] }, {}, {}, true);
      const { host } = shown;
      try {
        for (const [name, field, words] of [['Set DEMO-7 to Done', 'input:not([type="checkbox"])', 'Released'], ['Tell someone in Slack', 'textarea', 'The limit is read from the settings.']]) {
          const box = () => element<HTMLInputElement>(`.pull-step__form ${field}`, host);
          await until(shown.isRead, 'The part shows');
          await choose(shown, name);
          changeInput(box(), words);
          await settle();
          const beside = element('.beside', host);
          for (const type of ['pointerdown', 'pointerup']) beside.dispatchEvent(new PointerEvent(type, { bubbles: true }));
          await until(() => host.querySelector('.pull-details') === null, 'The panel is put away');
          shown.draw();
          await until(shown.isRead, 'Its button brings it back');
          await choose(shown, name);
          assert(box().value === words, `${name} still has its words: ${box().value}`);
          button('Cancel', element('.pull-step__form', host)).click();
          await until(() => host.querySelector('.pull-step__form') === null, 'The form closes');
          await choose(shown, name);
          assert(box().value !== words, 'They are gone');
          button('Cancel', element('.pull-step__form', host)).click();
          await until(() => host.querySelector('.pull-step__form') === null, 'It closes again');
        }
      }
      finally { shown.dispose(); }
    }],
    ['why a step was not saved or answered stands with it, and once the user went on elsewhere the window says it', async () => {
      const said: string[] = [], hear = (event: Event) => { said.push((event as CustomEvent<string>).detail); };
      window.addEventListener('shifting:said', hear);
      let refuse = () => {};
      const slow = () => new Promise<never>((_resolve, reject) => { refuse = () => reject(new Error('Jira did not answer')); });
      const shown = showSteps({ ...none, steps: [step(MAIL, { state: 'IDEA' })] }, {}, { addPullStep: slow, answerPullStep: slow }, true);
      try {
        for (const [open, words] of [[async () => element('.pull-step', shown.host), 'Couldn’t finish that step. Jira did not answer'], [() => choose(shown, 'Start a task'), 'Couldn’t save the step. Jira did not answer']] as const) {
          await until(shown.isRead, 'The part shows');
          const host = await open(), text = host.querySelector('textarea');
          if (text !== null) changeInput(text, 'Read the limit from the plan.');
          await settle();
          for (const away of [false, true]) {
            button('Add', host).click();
            await settle();
            if (away) shown.draw({}, false);
            refuse();
            await until(() => away ? said.length > 0 : shown.host.querySelector('[role="alert"]')?.textContent === 'Jira did not answer', `${away ? 'The window' : 'Its place'} says why`);
            assert(said.join() === (away ? words : ''), `Said ${away ? 'elsewhere' : 'here'}: ${said.join()}`);
          }
          said.length = 0;
          shown.draw();
        }
      }
      finally { window.removeEventListener('shifting:said', hear); shown.dispose(); }
    }],
    ['the window says why also for a ticket and for Undo, under a card, scrolled away, and once what was read again took the place for it away', async () => {
      const ways = ['stays', 'beside the bar', 'left', 'covered', 'scrolled', 'gone'] as const;
      type Way = (typeof ways)[number];
      const said: string[] = [], wrong: string[] = [], hear = (event: Event) => { said.push((event as CustomEvent<string>).detail); };
      window.addEventListener('shifting:said', hear);
      let refuse = () => {};
      const slow = () => new Promise<never>((_resolve, reject) => { refuse = () => reject(new Error('Jira did not answer')); });
      const stubs = { answerPullStep: slow, changePullStep: slow, setPullTicketRule: slow };
      /** Presses the button, goes on, and has it refused. In the first two ways its place stays in sight. */
      const refused = async (label: string, what: string, host: HTMLElement, way: Way, goOn: Partial<Record<Way, () => void>>) => {
        said.length = 0;
        button(label, host).click();
        await settle();
        if (way === 'scrolled') host.style.marginTop = '-2000px';
        else goOn[way]?.();
        refuse();
        const stands = () => host.querySelector('[role="alert"]')?.textContent === 'Jira did not answer', inSight = way === 'stays' || way === 'beside the bar';
        await until(() => inSight ? stands() : said.length > 0, what).catch(() => {});
        if (inSight ? !stands() || said.length > 0 : said.join() !== `${what} Jira did not answer`) wrong.push(`${what} ${way}: said “${said.join()}”`);
      };
      const open = ({ host }: ReturnType<typeof showSteps>) => element<HTMLButtonElement>('.pull-step .pull-details__row', host).click();
      const places: [string, string, Partial<PullSteps>, (shown: ReturnType<typeof showSteps>) => unknown][] = [
        ['Add', 'Couldn’t finish that step.', { steps: [step(MAIL, { state: 'IDEA' })] }, () => {}],
        ['Save', 'Couldn’t save the step.', { steps: [step(NEXT)] }, open],
        ['Save', 'Couldn’t save what happens to DEMO-7.', { tickets: [ticket()] }, open],
        ['Add', 'Couldn’t save what happens to DEMO-7.', { tickets: [ticket({ closing: null })] }, shown => choose(shown, 'Set DEMO-7 to Done')],
      ];
      try {
        for (const way of ways) {
          for (const [label, what, kept, toIt] of places) {
            await each({ ...none, ...kept }, async shown => {
              await toIt(shown);
              await refused(label, what, shown.host, way, { 'beside the bar': () => shown.draw({}, true, 'bar'), left: () => shown.draw({}, false), covered: () => shown.draw({}, true, 'card'), gone: () => shown.put(none) });
            }, {}, stubs);
          }
          const turn = showTurn([step(SLACK)], [], stubs);
          try {
            await until(() => turn.rows().length === 1, 'The step shows');
            await refused('Undo', 'Couldn’t undo all of it.', turn.host, way, { 'beside the bar': () => turn.draw(true, 'bar'), left: () => turn.draw(false), covered: () => turn.draw(true, 'card'), gone: () => turn.put([]) });
          }
          finally { turn.dispose(); }
        }
        // Under an answer a row shows all that it writes. The reason comes after that, and into view where the page ends.
        const long = showTurn([step({ ...SLACK, text: Array.from({ length: 12 }, (_, line) => `Line ${line + 1} of what goes out.`).join('\n') })], [], stubs);
        try {
          await until(() => long.rows().length === 1, 'The step shows');
          long.host.style.overflow = 'auto';
          long.host.style.height = `${element('.pull-step__words', long.host).getBoundingClientRect().bottom - long.host.getBoundingClientRect().top + 2}px`;
          await refused(`Leave out: ${element('.pull-details__name', long.host).firstChild?.textContent}`, 'Couldn’t finish that step.', long.host, 'stays', {});
          const reason = element('[role="alert"]', long.host);
          await until(() => reason.getBoundingClientRect().bottom <= long.host.getBoundingClientRect().bottom + 1, 'The reason comes into view');
        }
        finally { long.dispose(); }
        assert(wrong.length === 0, wrong.join('\n'));
        said.length = 0;
        await each({ ...none, steps: [step(MAIL, { state: 'IDEA' })] }, async shown => {
          shown.put(none);
          button('Leave out', shown.host).click();
          await until(() => said.length > 0 && shown.rows().length === 0, 'It is gone, and the window says that');
          assert(said.join() === 'Couldn’t finish that step. This step changed meanwhile.', `There is nothing to look at again: ${said.join()}`);
        });
      }
      finally { window.removeEventListener('shifting:said', hear); }
    }],
    ['a form is away while its step is under way, and back as it was left once that failed, with the keyboard where the user has it', () => each({ ...none, steps: [step(SLACK, { id: 'goes' })] }, async ({ host, put, calls }) => {
      const form = () => host.querySelector('.pull-step__form'), text = () => element<HTMLTextAreaElement>('.pull-step__form textarea', host), plus = button('Add a step', host);
      const becomes = async (extra: Partial<PullStep>, shows: string) => {
        put({ ...none, steps: [step(SLACK, { id: 'goes', ...extra })] });
        window.dispatchEvent(new Event(STEPS_CHANGED));
        await until(() => host.querySelector('.pull-step, .pull-step__form')?.textContent?.includes(shows) === true, shows);
        await settle();
      };
      element<HTMLButtonElement>('.pull-step .pull-details__row', host).click();
      await until(() => form() !== null, 'Its form opens');
      changeInput(text(), 'The limit is read from the settings.');
      for (const [state, detail, elsewhere] of [['PLANNED', 'Slack is signed out', plus], ['UNSURE', 'It may be there already', document.body], ['FAILED', 'Slack gave no answer', plus]] as const) {
        text().focus();
        await becomes({ state: 'STARTED', revision: 1 }, 'Doing it now');
        assert(form() === null && document.activeElement === document.body, `What is still typed goes nowhere: ${document.activeElement?.className}`);
        elsewhere.focus();
        await becomes({ state, revision: 2, detail }, detail);
        assert(form()?.querySelector('[role="alert"]')?.textContent === detail && text().value === 'The limit is read from the settings.', `Its words and why: ${form()?.textContent}, ${text().value}`);
        assert(document.activeElement === elsewhere, `The keyboard is where the user has it: ${document.activeElement?.className}`);
      }
      element('.pull-step__form', host).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await until(() => form() === null, 'It folds with what was typed');
      button('Try again', host).click();
      await until(() => form() !== null, 'Its row leads back to that');
      assert(calls.length === 0 && text().value === 'The limit is read from the settings.', `and sends no older words: ${JSON.stringify(calls)}, ${text().value}`);
      text().focus();
      await becomes({ state: 'DONE', revision: 3, result: 'https://demo.slack.com/archives/C1/p1766600000000200' }, 'Told ana');
      assert(document.activeElement === document.body, 'Nor does it open the message that went out');
    })],
    ['words typed about a step before there is a pull request are there once it opens', async () => {
      let about: StepPull | null = null;
      const early = step(MAIL, { turnId: 'turn-1' }), turn = showTurn([], [], { getTaskSteps: async () => ({ steps: [{ ...early, pull: about }], tickets: [] }) });
      const form = async () => {
        element<HTMLButtonElement>('.pull-step .pull-details__row', turn.host).click();
        await until(() => turn.host.querySelector('.pull-step__form') !== null, 'The form opens');
        return element<HTMLTextAreaElement>(`.pull-step__form ${MESSAGE}`, turn.host);
      };
      try {
        await until(() => turn.host.querySelector('.pull-step') !== null, 'What it planned shows');
        changeInput(await form(), 'What I wrote before it opened.');
        await settle();
        element(`.pull-step__form ${MESSAGE}`, turn.host).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        about = pull('OPEN');
        window.dispatchEvent(new Event(STEPS_CHANGED));
        await until(() => turn.host.textContent?.includes('When #40 merges') === true, 'It has a pull request');
        assert((await form()).value === 'What I wrote before it opened.', 'They are there');
        button('Cancel', turn.host).click();
      }
      finally { turn.dispose(); }
    }],
    ['what was typed about a ticket goes with its rule, left out here or elsewhere, or undone with all that a turn planned', async () => {
      const status = (host: HTMLElement) => element<HTMLInputElement>('.pull-step__form input:not([type="checkbox"])', host);
      const types = async (host: HTMLElement) => {
        element<HTMLButtonElement>('.pull-step .pull-details__row', host).click();
        await until(() => host.querySelector('.pull-step__form') !== null, 'Its form opens');
        changeInput(status(host), 'Released');
        await settle();
      };
      const folds = async (host: HTMLElement) => {
        status(host).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await until(() => host.querySelector('.pull-step__form') === null, 'It folds');
      };
      const beginsAnew = async (shown: ReturnType<typeof showSteps>) => {
        await choose(shown, 'Set DEMO-7 to Done');
        const { value } = status(shown.host);
        button('Cancel', element('.pull-step__form', shown.host)).click();
        assert(value === '', `Added again it begins anew: ${value}`);
      };
      await each({ ...none, tickets: [ticket()] }, async shown => {
        await types(shown.host); await folds(shown.host);
        element<HTMLButtonElement>('[aria-label^="Leave out"]', shown.host).click();
        await until(() => shown.host.querySelector('.pull-step') === null, 'The rule is gone');
        await beginsAnew(shown);
      });
      for (const open of [true, false]) {
        await each({ ...none, tickets: [ticket()] }, async shown => {
          await types(shown.host);
          if (!open) await folds(shown.host);
          shown.put({ ...none, tickets: [ticket({ closing: null })] });
          window.dispatchEvent(new Event(STEPS_CHANGED));
          await until(() => shown.host.querySelector('.pull-step, .pull-step__form') === null, 'Somebody else took the rule away');
          await beginsAnew(shown);
        });
      }
      const turn = showTurn([], [ticket()]);
      try {
        await until(() => turn.rows().length === 1, 'The ticket shows');
        await types(turn.host); await folds(turn.host);
        button('Undo', turn.host).click();
        await until(() => turn.rows().length === 0, 'The rule is gone, too');
      }
      finally { turn.dispose(); }
      await each({ ...none, tickets: [ticket({ closing: null })] }, beginsAnew);
    }],
    ['the × of a step stands beside who gets an email, and over none of them, also where two answers stand under them', () => each({ ...none, steps: [
      step({ ...MAIL, to: ['ben@demo.example', 'ann@demo.example', 'eve@other.example'] }),
      step({ ...MAIL, to: ['a.very.long.name.of.somebody@a-rather-long-company-name.example'] }, { state: 'FAILED', detail: 'Google sign-in ended' })] }, async ({ host }) => {
      for (const line of host.querySelectorAll('.pull-step')) {
        const name = element('.pull-details__name', line).firstChild ?? line, cross = element('[aria-label^="Leave out"]', line).getBoundingClientRect(), names = document.createRange();
        names.selectNodeContents(name);
        const right = Math.max(...[...names.getClientRects()].map(each => each.right));
        assert(right <= cross.left, `${name.textContent} ends at ${right}, the × begins at ${cross.left}`);
      }
    })],
    ['what is written in a form while older words of it are being saved is kept', async () => {
      let end = () => {};
      const slow = () => new Promise<never>(resolve => { end = () => resolve(undefined as never); });
      const shown = showSteps({ ...none, tickets: [ticket({ closing: null })] }, {}, { setPullTicketRule: slow, addPullStep: slow }, true);
      const { host } = shown;
      try {
        for (const [name, field, sent, next] of [['Set DEMO-7 to Done', 'input:not([type="checkbox"])', 'Released', 'Waits for the docs'], ['Start a task', 'textarea', 'Read the limit from the plan.', 'Do the same in the phone app.']]) {
          const box = () => element<HTMLInputElement>(`.pull-step__form ${field}`, host);
          const back = async () => {
            for (const type of ['pointerdown', 'pointerup']) element('.beside', host).dispatchEvent(new PointerEvent(type, { bubbles: true }));
            await until(() => host.querySelector('.pull-details') === null, 'The panel is put away');
            shown.draw();
            await until(shown.isRead, 'Its button brings it back');
            await choose(shown, name);
          };
          await until(shown.isRead, 'The part shows');
          await choose(shown, name);
          changeInput(box(), sent);
          await settle();
          button('Add', element('.pull-step__form', host)).click();
          await settle();
          await back();
          changeInput(box(), next);
          await settle();
          end();
          await settle();
          await back();
          assert(box().value === next, `${name} has the words that were not saved: ${box().value}`);
          button('Cancel', element('.pull-step__form', host)).click();
          await until(() => host.querySelector('.pull-step__form') === null, 'The form closes');
        }
      }
      finally { shown.dispose(); }
    }],
    ['a form that opens at the foot of the panel comes into view with its buttons, also as it grows by what it reads', () => each({ ...none, steps: [step(NEXT), step(SLACK), step(MAIL)] }, async ({ host }) => {
      const panel = element('.pull-details', host);
      panel.style.height = '420px';
      const goesOn: [string, (box: HTMLElement) => void][] = [
        ['wrote in it', box => changeInput(element<HTMLTextAreaElement>(MESSAGE, box), 'The demo works with 20 MB now.\n')],
        ['scrolled on', () => { panel.dispatchEvent(new WheelEvent('wheel', { bubbles: true })); }],
      ];
      for (const [what, goOn] of goesOn) {
        const row = [...host.querySelectorAll<HTMLButtonElement>('.pull-step .pull-details__row')].at(-1);
        row?.scrollIntoView({ block: 'end' });
        row?.click();
        await until(() => host.querySelectorAll('.pull-step__form option').length === 2, 'The accounts are read');
        await settle();
        const box = element('.pull-step__form', host), form = box.getBoundingClientRect(), view = panel.getBoundingClientRect();
        assert(form.top >= view.top - 1 && form.bottom <= view.bottom + 1 && host.contains(document.activeElement), `From ${form.top} to ${form.bottom} in a view from ${view.top} to ${view.bottom}`);
        goOn(box);
        panel.scrollTop = 0;
        box.style.minHeight = '600px';
        await settle();
        assert(panel.scrollTop === 0, `Once the user ${what}, the page stays where they have it`);
        button('Cancel', box).click();
        await settle();
      }
    }, {}, { getGoogleStatus: async () => ({ accounts: [{ email: 'dan@demo.example' }, { email: 'dan@other.example' }] }) as never })],
    ['a form that is open takes no keyboard when its page is back', () => each(none, async shown => {
      const form = await choose(shown, 'Tell someone in Slack');
      changeInput(element<HTMLTextAreaElement>('textarea', form), 'The limit is read from the settings.');
      (document.activeElement as HTMLElement).blur();
      shown.draw({}, false);
      await settle();
      shown.draw();
      await settle();
      assert(form.isConnected && element<HTMLTextAreaElement>('textarea', form).value === 'The limit is read from the settings.', 'It is still there, with its words');
      assert(!form.contains(document.activeElement), 'It was opened before, not now');
      button('Cancel', form).click();
    })],
    ['what could not be read says why, and is read again when asked', async () => {
      let failing = true;
      const read = async <T,>(value: T): Promise<T> => { if (failing) throw new Error('The backend is starting'); return value; };
      const shown = showSteps(none, {}, { getPullSteps: () => read({ ...none, steps: [step(MAIL)] }), getPullMessages: () => read(MESSAGES) });
      const parts = { 'When it merges': 'Couldn’t load the steps', Messages: 'Couldn’t load the messages' };
      try {
        for (const [name, title] of Object.entries(parts)) {
          const part = () => shown.host.querySelector<HTMLElement>(`section[aria-label="${name}"]`);
          failing = true;
          await until(() => part()?.querySelector('[role="alert"]') != null, `${name} says that it could not be read`);
          assert(part()?.textContent?.includes(`${title}The backend is starting`) === true && !part()?.textContent?.includes('None'), `What and why: ${part()?.textContent}`);
          failing = false;
          button('Try again', part() as HTMLElement).click();
          await until(() => part()?.querySelector('.pull-details__row') != null, 'Then it shows');
          failing = true;
          window.dispatchEvent(new Event(STEPS_CHANGED));
          await settle();
          await settle();
          assert(part()?.querySelector('[role="alert"]') === null, 'A later read that fails leaves what is there');
        }
      }
      finally { shown.dispose(); }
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
