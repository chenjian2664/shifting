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

import '../../css/tailwind.css';
import '../../css/tokens.css';
import '../../css/motion.css';
import { Activity, useState } from 'react';
import { TWICE_MS } from '@shifting/ui/usePopoverDismiss';
import { flushSync } from 'react-dom';
import { assert, button, changeInput, controlTimers, element, headerChoice, runScenarios, settle, showPage, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { TaskBrowserBridge, TaskBrowserState } from '../../taskBrowser/contracts';
import type { AgentPendingApprovalDto, AgentStreamMessage, AgentTurnDto, Bridge } from '../../types';
import AgentTaskScreen from '../AgentTaskScreen';
import AgentTasksView from '../AgentTasksView';
import { UNCONFIRMED_REQUEST } from '../contracts';
import type { AgentEventEnvelope } from '../events';
import type { AgentBridgePort } from '../model';
import { agentTurn, createPreviewBridge, previewTask } from './previewBridge';

declare global {
  interface Window {
    /** What only a real hand does, such as a press that moves the focus or a wheel that scrolls. */
    devtools: (method: string, params: object) => Promise<void>;
  }
}

const TASK = 'live-task', WORKSPACE = 'workspace-1', AT = '2026-09-06T16:03:00Z', ENDED = '2026-09-06T16:03:44Z';
const QUESTION: Partial<AgentPendingApprovalDto> = { title: 'Allow Claude AskUserQuestion', approvalKind: 'OTHER', scope: ['AskUserQuestion'],
  detail: JSON.stringify({ questions: [{ question: 'Which limit?', header: '', multiSelect: false, options: [{ label: 'The smaller one' }, { label: 'The larger one' }] }] }) };
const REQUEST = { title: 'Allow a command', detail: 'mvn test', approvalKind: 'COMMAND', scope: [] as string[], sandboxed: false, availableDecisions: ['ALLOW_ONCE', 'DENY'], actionable: true };
const outside: Pick<Bridge, 'getLinkedWorkspaceWork' | 'getRelatedWorkspaceRequest' | 'getBackportChains'> = {
  getLinkedWorkspaceWork: async () => [], getRelatedWorkspaceRequest: async () => null, getBackportChains: async () => [],
};

/** A call that waits until the scenario answers it. */
type Held = { calls: unknown[][]; answer: (value?: unknown) => Promise<void>; refuse: (why: string) => Promise<void> };

const running = (id = 'now'): AgentTurnDto => agentTurn('RUNNING', { id, taskId: TASK, startedAt: AT });
const finished = (id = 'before'): AgentTurnDto => agentTurn('COMPLETED', { id, taskId: TASK, startedAt: AT, endedAt: ENDED });

/** One task on its real screen. The scenarios write its log and its records, and answer its calls when they like. */
export async function liveTask(turns: AgentTurnDto[] = [running()]) {
  const bridge = createPreviewBridge(WORKSPACE);
  const events: AgentEventEnvelope[] = [], asked: AgentPendingApprovalDto[] = [];
  let version = 1;
  let hear = (_message: AgentStreamMessage): void => {};
  const current = (): AgentTurnDto => turns[turns.length - 1];
  const append = (type: AgentEventEnvelope['type'], payload: object, item?: string): void => {
    const sequence = events.length + 1;
    events.push({ schemaVersion: 2, eventId: `event-${sequence}`, sequence, taskId: TASK, turnId: current().id, occurredAt: AT, type, payload,
      source: { providerThreadId: 'root', providerTurnId: current().id, providerItemId: item ?? `item-${sequence}`, providerEventId: `done-${sequence}`, parentProviderThreadId: null, logicalAgentPath: '/' } } as AgentEventEnvelope);
  };
  const tell = async (): Promise<void> => {
    hear({ subscriptionId: 'live', taskId: TASK, kind: 'changed', sequence: events.length, turnId: current().id });
    await settle();
  };
  Object.assign(bridge, {
    getAgentTask: async () => ({ ...previewTask(WORKSPACE, TASK), interactive: true, version, developmentContinuationUnfinished: false,
      mutationClaim: current().endedAt === null ? { kind: 'TURN', ownerId: current().id, acquiredAt: AT } : null }),
    getAgentTurn: async id => { const turn = turns.find(each => each.id === id); assert(turn !== undefined, `No turn ${id}`); return turn; },
    readAgentPendingApprovals: async () => [...asked],
    readAgentHistory: async () => ({ events: [...events], firstSequence: events[0]?.sequence ?? null, lastSequence: events.at(-1)?.sequence ?? null,
      beforeCursor: null, afterCursor: null, latestSequence: events.length }),
    subscribeAgentTask: async (_taskId, _after, listener) => {
      hear = listener;
      listener({ subscriptionId: 'live', taskId: TASK, kind: 'state', state: 'open' });
      return () => {};
    },
  } satisfies Partial<AgentBridgePort>);
  window.bridge = { ...bridge, ...outside } as unknown as Bridge;
  const { host, root, dispose } = createFixtureRoot();
  host.style.cssText = 'height: 640px; width: 840px';
  return {
    host, bridge, append, tell,
    /** With nothing left in the box, which would wait for the task to open again. */
    dispose(): void {
      const box = host.querySelector<HTMLTextAreaElement>('[aria-label="Message the agent"]');
      if (box !== null) flushSync(() => changeInput(box, ''));
      dispose();
    },
    async connection(state: 'open' | 'reconnecting' | 'failed', detail?: string): Promise<void> {
      hear({ subscriptionId: 'live', taskId: TASK, kind: 'state', state, detail });
      await settle();
    },
    /** As the app draws a page it keeps: hidden while another is on screen. */
    render: (shown = true) => flushSync(() => root.render(<Activity mode={shown ? 'visible' : 'hidden'}><AgentTaskScreen workspaceId={WORKSPACE} taskId={TASK} bridge={bridge} /></Activity>)),
    /** The page is closed for good. */
    close: () => flushSync(() => root.render(null)),
    box: () => element<HTMLTextAreaElement>('[aria-label="Message the agent"]', host),
    /** A turn of the user's own words, with one line of the agent's. */
    begin(turn: AgentTurnDto, words: string): void {
      if (turns.length === 0 || current().id !== turn.id) turns.push(turn);
      append('user_message', { text: words, attachments: [], deliveryKind: 'TURN' });
      append('lifecycle', { phase: 'TURN_STARTED', message: 'Turn started' });
      append('assistant_message', { text: 'Reading the first plan.', messageKind: 'COMMENTARY', phase: 'FINAL' });
    },
    /** The agent waits for the user. What it returns writes the request's own line into the log. */
    ask(approvalId: string, what: Partial<AgentPendingApprovalDto> = {}): () => void {
      const request: AgentPendingApprovalDto = { approvalId, taskId: TASK, turnId: current().id, occurredAt: ENDED, expiresAt: '2027-09-06T16:03:00Z',
        source: { providerThreadId: 'root', providerTurnId: current().id, providerItemId: approvalId, providerEventId: null, parentProviderThreadId: null, logicalAgentPath: '/' },
        ...REQUEST, ...what };
      asked.push(request);
      const { source, title, detail, approvalKind, scope, sandboxed, availableDecisions, actionable } = request;
      return () => {
        append('approval_requested', { approvalId, title, detail, approvalKind, scope, sandboxed, availableDecisions, actionable });
        events[events.length - 1] = { ...events[events.length - 1], source, occurredAt: request.occurredAt };
      };
    },
    async open(): Promise<void> {
      this.render();
      await until(() => host.querySelector<HTMLTextAreaElement>('[aria-label="Message the agent"]')?.disabled === false
        && host.querySelectorAll('.agt-turn').length === turns.length, 'The task should open');
      await settle();
    },
    /** The last turn's own record moves on. */
    record(change: Partial<AgentTurnDto>): AgentTurnDto {
      version++;
      return turns[turns.length - 1] = { ...current(), version: current().version + 1, ...change };
    },
    hold(name: keyof AgentBridgePort): Held {
      const waiting: { resolve: (value: unknown) => void; reject: (failure: Error) => void }[] = [];
      const calls: unknown[][] = [];
      const next = () => { const call = waiting.shift(); assert(call !== undefined, `${name} was not called`); return call; };
      Object.assign(bridge, { [name]: (...args: unknown[]) => { calls.push(args); return new Promise((resolve, reject) => { waiting.push({ resolve, reject }); }); } });
      return { calls,
        answer: async value => { next().resolve(value); await settle(); },
        refuse: async why => { next().reject(new Error(why)); await settle(); } };
    },
  };
}

async function testBrowserBesideTask(): Promise<void> {
  const task = await liveTask();
  const restore = showPage();
  const page: TaskBrowserState = { id: 'page', taskId: TASK, origin: 'http://localhost:4200', url: 'http://localhost:4200/app',
    loading: false, canGoBack: false, canGoForward: false, mode: 'asking', message: '' };
  const initial = Promise.withResolvers<TaskBrowserState[]>();
  const places: Parameters<TaskBrowserBridge['placeTaskBrowser']>[] = [];
  const calls: Parameters<TaskBrowserBridge['controlTaskBrowser']>[] = [];
  const opened: Parameters<TaskBrowserBridge['openTaskBrowser']>[] = [];
  let show = (_pages: TaskBrowserState[]) => {};
  Object.assign(window.bridge, {
    readWorktreeChanges: async (_host, request) => ({ scope: request.scope, selectedCommit: null, sourceFingerprint: 'working-copy',
      baseSha: 'base', headSha: 'head', baseLabel: 'main', branch: 'feature', truncated: false,
      commits: [], staged: [], unstaged: [], untracked: [], files: [] }),
    taskBrowsers: () => initial.promise,
    onTaskBrowsers: listener => { show = listener; return () => { show = () => {}; }; },
    openTaskBrowser: async (...args) => {
      opened.push(args);
      const url = args[1].startsWith('http://') ? args[1] : `http://${args[1]}`;
      const manual: TaskBrowserState = { ...page, id: 'manual', mode: 'manual', canGoBack: true, url };
      show([manual]);
      return manual;
    },
    placeTaskBrowser: async (...args) => { places.push(args); },
    controlTaskBrowser: async (...args) => { calls.push(args); },
  } satisfies TaskBrowserBridge & Pick<Bridge, 'readWorktreeChanges'>);
  const dialog = document.createElement('dialog');
  try {
    task.begin(running(), 'Check that saving works');
    await task.open();
    show([{ ...page, taskId: 'other-task' }]);
    await settle();
    assert(!task.host.querySelector('.task-browser'), 'This task must never grant control of another task’s page');
    show([page]);
    initial.resolve([]);
    await until(() => places.length > 0, 'A new request should open beside the conversation');
    const panel = element('.task-browser', task.host);
    const tab = (name: string) => element<HTMLButtonElement>(`[role="tab"][aria-label="${name}"]`, task.host);
    const address = () => element<HTMLInputElement>('[aria-label="Local address"]', task.host);
    assert(tab('Browser').ariaSelected === 'true' && tab('Changes').ariaSelected === 'false', 'The first request selects a Browser tab next to Changes');
    const [owner, turn, bounds, id] = places[0];
    assert(owner === TASK && turn === 'now' && id === page.id && bounds && bounds.x >= task.box().getBoundingClientRect().right, 'Placement identifies this task, turn and page');
    assert(panel.textContent?.includes(page.origin) && !panel.querySelector('[data-native-view]') && !calls.length, 'The address is visible before any page is granted');
    await press(button('Allow', panel));
    task.host.style.width = '1180px';
    show([{ ...page, mode: 'agent' }]);
    await settle();
    assert(panel.textContent?.includes('Agent in control') && panel.querySelector('[data-native-view]') && address().value === page.url && address().readOnly, 'The page and its owner are shown');
    const strip = element('.agt-panel .page-tabs', task.host);
    const compactHeader = (width: number, label: 'Take over' | 'Give back') => {
      const bar = element('.task-browser__bar', panel), control = button(label, bar);
      const tabs = strip.getBoundingClientRect(), toolbar = bar.getBoundingClientRect(), box = places.at(-1)?.[2];
      const input = address().getBoundingClientRect(), action = control.getBoundingClientRect();
      assert(Math.abs(toolbar.width - width) <= 20 && tabs.height > 0 && toolbar.top === tabs.bottom && box && box.y - tabs.bottom <= 30,
        `A ${width}px panel keeps the toolbar within 30px below the native tab strip`);
      assert(bar.scrollWidth <= bar.clientWidth && address().checkVisibility() && input.width >= 160 && input.left >= box.x
        && control.checkVisibility() && action.width > 0 && input.right <= action.left && action.right <= box.x + box.width
        && Math.abs(input.top + input.height / 2 - action.top - action.height / 2) <= 1 && Math.max(input.bottom, action.bottom) <= box.y,
        `A ${width}px panel keeps a readable address and ${label} on one row above the page`);
    };
    const browserTab = tab('Browser');
    const placement = places.at(-1);
    const title = 'Settings';
    show([{ ...page, mode: 'agent', title, message: 'Pressing a key' }]);
    await settle();
    assert(tab('Browser') === browserTab && browserTab.ariaSelected === 'true' && browserTab.innerText.includes(title),
      'The loaded page title appears on the same accessible Browser tab');
    assert(placement === places.at(-1), 'Title and action changes must not move the native page');
    compactHeader(700, 'Take over');
    task.host.style.width = '440px';
    await settle();
    compactHeader(440, 'Take over');
    task.host.style.width = '840px';
    await settle();
    await press(button('Take over', panel));
    show([{ ...page, mode: 'manual' }]);
    await settle();
    await press(button('Give back', panel));
    assert(places.every(([, , box]) => box !== null), 'Taking control and giving it back keeps the page mounted');
    document.body.append(dialog);
    dialog.showModal();
    await settle();
    assert(places.at(-1)?.[2] === null, 'A native page must leave the way clear for a dialog');
    dialog.close();
    task.host.style.width = '440px';
    await settle();
    const narrow = places.at(-1);
    const longTitle = 'Account settings and notification preferences for this workspace';
    show([{ ...page, mode: 'manual', title: longTitle, message: 'Paused when hidden' }]);
    await settle();
    const browserWidth = element('.tb-extra.is-browser', strip).getBoundingClientRect().width;
    assert(browserWidth > 0 && browserWidth <= 156 && browserTab.title.includes(longTitle),
      'The browser tab caps long titles and offers the full title on hover');
    assert(narrow === places.at(-1) && strip.scrollWidth <= strip.clientWidth,
      'A long title and status fit the narrow header without shifting the page');
    compactHeader(440, 'Give back');
    await press(tab('Changes'));
    assert(places.at(-1)?.[2] === null && !panel.checkVisibility(), 'Switching to Changes should detach the native view');
    await press(tab('Browser'));
    assert(places.at(-1)?.[2], 'A hidden tab opens again');
    const stop = task.hold('cancelAgentTurn');
    button('Stop this turn', task.host).click();
    await settle();
    assert(places.at(-1)?.[1] === null && places.at(-1)?.[2], 'Stop revokes the turn before its reply and leaves the page in view');
    await stop.answer(task.record({ cancellationRequestedAt: ENDED }));
    await press(button('Close Browser', task.host));
    assert(calls.map(([, action]) => action).join() === 'allow,takeOver,resume,close' && calls.every(([taskId, , key]) => taskId === TASK && key === page.id),
      'Every decision targets the page that asked');
    show([]);
    await settle();
    assert(!task.host.querySelector('.task-browser') && places.at(-1)?.[2] === null, 'Closing removes the page from the task');
    task.host.style.width = '840px';
    await press(button('Open a page', task.host));
    await press(button('Browser', element('.page-add', task.host)));
    assert(address().value === '' && !address().readOnly && !opened.length, 'An empty tab waits for a local address');
    changeInput(address(), 'localhost:4200/app');
    await press(tab('Changes'));
    show([]);
    await settle();
    await press(tab('Browser'));
    assert(address().value === 'localhost:4200/app', 'Another task’s update does not remove a draft address');
    await press(button('Open', element('.task-browser', task.host)));
    assert(opened[0].join() === [TASK, 'localhost:4200/app', undefined].join() && address().value === page.url && !address().readOnly, 'Opening a local page starts in manual control');
    assert(!button('Give agent control', task.host).disabled && button('Forward', task.host).disabled && !task.host.querySelector('.task-browser__hint'),
      'The agent has no control and history is reflected');
    await press(button('Back', task.host));
    await press(button('Reload', task.host));
    assert(calls.slice(-2).map(([, action]) => action).join() === 'back,reload', 'Navigation controls target the current page');
    changeInput(address(), 'localhost:4200/next');
    await settle();
    assert(button('Give agent control', task.host).disabled, 'An unsent address cannot grant access to the previous page');
    address().form?.requestSubmit();
    await settle();
    assert(opened[1].join() === [TASK, 'localhost:4200/next', 'manual'].join() && !button('Give agent control', task.host).disabled,
      'An edited address navigates the existing tab and restores the control button');
    await press(button('Close Browser', task.host));
    show([]);
    await settle();
    await press(button('Open a page', task.host));
    const link = element<HTMLInputElement>('[aria-label="Link or number"]', task.host);
    changeInput(link, page.url);
    await settle();
    link.form?.requestSubmit();
    await settle();
    assert(opened[2].join() === [TASK, page.url, undefined].join() && tab('Browser').ariaSelected === 'true', 'Pasting a localhost link opens the isolated Browser tab');
    await press(button('Close Browser', task.host));
    show([]);
    await settle();
    show([{ ...page, id: 'replacement' }]);
    await settle();
    assert(button('Allow', task.host).disabled, 'A stopping turn cannot be granted the page');
    await press(button('Decline', task.host));
    assert(calls.at(-1)?.join() === [TASK, 'close', 'replacement'].join(), 'A refusal belongs to the new request');
    show([]);
    await settle();
    await press(button('Close Changes', task.host));
    assert(!task.host.querySelector('.agt-panel'), 'The conversation can stand alone');
    (await headerChoice('Open browser', task.host)).click();
    await until(() => task.host.querySelector('.task-browser') !== null, 'The menu should open a browser without an existing side panel');
    assert(tab('Browser').ariaSelected === 'true' && address().value === '', 'A task without a side panel can open its first browser from the menu');
    await press(button('Close Changes', task.host));
    assert(tab('Browser').ariaSelected === 'true', 'The browser remains when the last other tab is closed');
    await press(button('Close Browser', task.host));
    assert(!task.host.querySelector('.agt-panel'), 'Closing the last browser tab returns to the conversation');
  }
  finally { dialog.remove(); restore(); task.dispose(); }
}

async function stopShowsAtThePress(): Promise<void> {
  const task = await liveTask();
  try {
    task.begin(running(), 'Compare the two plans');
    await task.open();
    const stop = task.hold('cancelAgentTurn');
    const press = async () => { button('Stop this turn', task.host).click(); await settle(); };
    await press();
    const stopping = button('Stopping…', task.host);
    assert(stopping.disabled && task.host.querySelector('.agt-live')?.textContent === 'Stopping…', 'Stop should answer the press before the reply');
    stopping.click();
    assert(stop.calls.length === 1, 'A second press must not stop it twice');
    await stop.refuse('The task did not reply in time');
    assert(!button('Stop this turn', task.host).disabled && task.host.textContent?.includes('The task did not reply in time') === true, 'A stop that failed can be pressed again');
    const box = task.box(), enter = (at: Element, repeat = false) => at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }));
    changeInput(box, 'And the gui');
    button('Stop this turn', task.host).focus();
    enter(button('Stop this turn', task.host)); await press();
    assert(document.activeElement === box, 'The keyboard goes on in the box');
    await stop.answer(task.record({ cancellationRequestedAt: ENDED }));
    assert(button('Stopping…', task.host).disabled, 'The reply should change nothing on screen');
    task.record({ state: 'CANCELLED', endedAt: ENDED });
    task.append('lifecycle', { phase: 'TURN_COMPLETED', message: 'Turn cancelled: Cancelled by the user' });
    await task.tell();
    const line = () => task.host.querySelector<HTMLElement>('.agt-receipt');
    await until(() => line() !== null, 'The turn should end');
    enter(box, true); await settle();
    assert(box.value === 'And the gui', 'A key that is still held on Stop should not send what is half written there');
    assert(line()?.querySelector('button')?.getAttribute('aria-label')?.startsWith('Stopped at ') === true && task.host.textContent?.includes('Turn 1 · Stopped after 44s') === true && line()?.querySelector('.is-failed') === null, `A stop is no failure: ${line()?.textContent}`);
    assert(task.host.querySelector('.agt-error') === null, 'A stop needs no error line');
    // Its line arrives once, and is still from then on, also when the page is shown again.
    await until(() => line()?.getAnimations().length === 0 && line()?.classList.contains('is-new') === false, 'The line should come to rest');
  }
  finally { task.dispose(); }
}

const bubbles = (host: HTMLElement, words: string): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('.agt-user__bubble')].filter(each => each.textContent?.includes(words));
const middle = (target: Element): { x: number; y: number } => {
  const { left, top, width, height } = target.getBoundingClientRect();
  return { x: Math.round(left + width / 2), y: Math.round(top + height / 2) };
};
const press = async (target: Element, clickCount = 1): Promise<void> => {
  for (const type of ['mousePressed', 'mouseReleased']) await window.devtools('Input.dispatchMouseEvent', { type, button: 'left', clickCount, ...middle(target) });
  await settle();
};
const wheel = async (over: Element, deltaY: number): Promise<void> => {
  await window.devtools('Input.dispatchMouseEvent', { type: 'mouseWheel', deltaX: 0, deltaY, ...middle(over) });
  await settle();
};
const reduceMotion = (on: boolean): Promise<void> => window.devtools('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : '' }] });

async function sendKeepsTheKeyboard(): Promise<void> {
  const task = await liveTask([finished()]);
  try {
    task.append('user_message', { text: 'Compare the two plans', attachments: [], deliveryKind: 'TURN' });
    task.append('assistant_message', { text: 'They are the same.', messageKind: 'ANSWER', phase: 'FINAL' });
    await task.open();
    const start = task.hold('startAgentTurn'), box = task.box();
    await until(() => !box.disabled, 'The task should take a message');
    box.focus();
    changeInput(box, 'Then measure them');
    await until(() => !button('Send message', task.host).disabled, 'The message should be sendable');
    await press(button('Send message', task.host));
    assert(start.calls.length === 1 && document.activeElement === box && !box.disabled && box.value === '', 'The keyboard should stay in the empty box');
    changeInput(box, 'and write');
    await settle();
    // A button that waits lets the press through, so the caret stays in the words.
    await press(button('Send message', task.host));
    changeInput(box, 'and write it down');
    await settle();
    assert(start.calls.length === 1 && document.activeElement === box, 'Only the buttons wait while the message is on its way');
    await start.refuse('The task did not reply in time');
    assert(String(box.value) === 'Then measure them\n\nand write it down' && document.activeElement === box, `What was refused comes back above the next words: ${box.value}`);
    assert(task.host.textContent?.includes('The task did not reply in time') === true && task.host.querySelector('[data-history-anchor="pending-message"]') === null, 'The message should leave the log, with its reason');

    // Nobody can say what became of this one, so its words come back too, until the log shows it.
    await press(button('Send message', task.host));
    changeInput(box, 'Thanks');
    await settle();
    await start.refuse(UNCONFIRMED_REQUEST);
    assert(String(box.value) === 'Then measure them\n\nand write it down\n\nThanks', 'An uncertain message comes back too');
    task.begin(running(), 'Then measure them\n\nand write it down');
    await task.tell();
    await until(() => box.value === 'Thanks', `What the log shows after all should leave the box again: ${box.value}`);
    assert(bubbles(task.host, 'Then measure them').length === 1, 'The message is shown once');
  }
  finally { task.dispose(); }
}

async function startLeadsIntoTheBox(): Promise<void> {
  const task = await liveTask(), { host, root, dispose } = createFixtureRoot();
  host.style.cssText = 'height: 640px; width: 840px; display: flex';
  try {
    task.begin(running(), 'Compare the two plans');
    const create = task.bridge.createAgentTask;
    let created = (): void => {};
    task.bridge.listAgentTasks = async () => [];
    task.bridge.createAgentTask = async request => { await new Promise<void>(resolve => { created = resolve; }); return { ...await create(request), id: TASK }; };
    const App = () => {
      const [open, setOpen] = useState(false);
      return open ? <AgentTaskScreen workspaceId={WORKSPACE} taskId={TASK} bridge={task.bridge} />
        : <AgentTasksView workspaceId={WORKSPACE} bridge={task.bridge} onOpenTask={() => setOpen(true)} onOpenReview={() => {}} />;
    };
    const box = (label: string) => element<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`, host), send = () => button('Send — creates the task', host);
    for (const next of ['', 'Then meas']) {
      flushSync(() => root.render(<App key={next} />));
      await until(() => host.querySelector('textarea[aria-label="Describe a task"]') !== null, 'A task can be described');
      box('Describe a task').focus();
      changeInput(box('Describe a task'), 'Compare the two plans');
      await until(() => !send().disabled, 'It can be started');
      await press(send());
      await until(() => host.querySelector('.agt-starting') !== null, 'It should be starting');
      const lined = () => [...host.querySelectorAll('.agt-queue__row:not([data-leaving])')];
      for (const line of ['Then the tests', 'And the guide']) {
        changeInput(box('Message the agent'), line);
        await settle();
        await press(button('Run next', host));
      }
      const [, second] = lined();
      await press(button('Remove from queue', host));
      assert(host.querySelector('[data-leaving]')?.textContent?.includes('Then the tests') === true && lined().length === 1 && lined()[0] === second, 'Of two that are lined up, the one that is taken out should go');
      await press(button('Remove from queue', host));
      const offers = () => document.querySelectorAll('.sh-toast:not([data-leaving])').length;
      assert(offers() === 2 && document.activeElement === box('Message the agent'), `Each removal should be offered back, with the keyboard in the box: ${offers()}`);
      await press(button('Undo'));
      await press(button('Undo'));
      assert(offers() === 0 && box('Message the agent').value === 'And the guide\n\nThen the tests', `And the words of both be in the box again, not ${box('Message the agent').value}`);
      assert(document.activeElement === box('Message the agent') && box('Message the agent').selectionStart === box('Message the agent').value.length, 'With the keyboard after them');
      changeInput(box('Message the agent'), next);
      await settle();
      created();
      await until(() => host.querySelector('.agt-turn') !== null && document.activeElement === box('Message the agent'), `The keyboard should be in the box of the task that opens, not on ${document.activeElement?.tagName}`);
      assert(box('Message the agent').value === next && box('Message the agent').selectionStart === next.length, 'The next words should go on where they were');
      changeInput(box('Message the agent'), '');
      await settle();
    }
  }
  finally { dispose(); task.dispose(); }
}

async function steerGoesAtTheClick(): Promise<void> {
  const task = await liveTask();
  try {
    task.begin(running(), 'Compare the two plans');
    await task.open();
    const steer = task.hold('steerAgentTurn'), box = task.box(), words = 'Use the smaller limit';
    const delivery = (state: string, failure: string | null = null) => ({ id: 'd', taskId: TASK, turnId: 'now', state, failure, createdAt: AT, updatedAt: AT });
    const go = async () => {
      box.focus();
      changeInput(box, words);
      await until(() => !button('Steer', task.host).disabled, 'A running turn should take a steer');
      await press(button('Steer', task.host));
    };
    await go();
    const [sent] = bubbles(task.host, words);
    assert(sent?.textContent?.includes('Sending…') === true && box.value === '' && document.activeElement === box, 'The words should stand in the turn at the click');
    assert(sent.compareDocumentPosition(element('.agt-live', task.host)) === Node.DOCUMENT_POSITION_FOLLOWING, 'They stand after what the turn has done, above the line that lives');
    assert(!button('Stop this turn', task.host).disabled, 'The turn at work can still be stopped');
    await steer.refuse('The turn has ended');
    assert(bubbles(task.host, words).length === 0 && String(box.value) === words, 'A refused steer goes back to the box');
    await go();
    task.append('user_message', { text: words, attachments: [], deliveryKind: 'STEER' });
    await steer.answer(delivery('UNKNOWN', 'no answer'));
    assert(String(box.value) === words && task.host.textContent?.includes('may not have reached the agent') === true, 'An uncertain steer gives its words back as well');
    await task.tell();
    await until(() => bubbles(task.host, words).length === 1 && !task.host.textContent?.includes('Sending…'), 'The log keeps the one it has');
    await go();
    assert((steer.calls[1][0] as { idempotencyKey: string }).idempotencyKey !== (steer.calls[2][0] as { idempotencyKey: string }).idempotencyKey, 'After its last word the same words are a new message');
    await steer.answer(delivery('DELIVERED'));
    assert(bubbles(task.host, words).length === 2, 'It stays until the log has it');
    task.append('user_message', { text: words, attachments: [], deliveryKind: 'STEER' });
    await task.tell();
    await until(() => bubbles(task.host, 'Steered into the running turn').length === 2 && bubbles(task.host, words).length === 2 && box.value === '', 'Its own line should take its place');

    // Nobody can say what became of the last one, and its words were changed before the log showed it.
    await go();
    await steer.refuse(UNCONFIRMED_REQUEST);
    assert(bubbles(task.host, 'Checking acceptance…').length === 1 && String(box.value) === words && task.host.querySelector('.agt-notice') !== null, 'An uncertain steer should say so, and come back');
    changeInput(box, `${words} for both`);
    await settle();
    task.append('user_message', { text: words, attachments: [], deliveryKind: 'STEER' });
    await task.tell();
    await until(() => bubbles(task.host, 'Steered into the running turn').length === 3 && task.host.querySelector('.agt-notice') === null, 'The log should have it after all, and nothing is being checked any more');
    assert(String(box.value) === `${words} for both`, `Changed words are another message: ${box.value}`);
  }
  finally { task.dispose(); }
}

async function runNextGoesAtTheClick(): Promise<void> {
  const task = await liveTask();
  try {
    task.begin(running(), 'Compare the two plans');
    await task.open();
    const box = task.box(), rows = () => [...task.host.querySelectorAll<HTMLElement>('.agt-queue__row:not([data-leaving])')], words = 'Then write it down';
    const queued = await task.bridge.queueAgentInput({ taskId: TASK, workspaceId: WORKSPACE, expectedVersion: 0, message: words, typed: words, idempotencyKey: 'one' });
    let waits: typeof queued[] = [];
    task.bridge.listAgentQueue = async () => waits;
    const queue = task.hold('queueAgentInput');
    const go = async () => {
      box.focus();
      changeInput(box, words);
      await until(() => !button('Run next', task.host).disabled, 'A running turn should take a message to run next');
      await press(button('Run next', task.host));
    };
    await go();
    assert(rows().length === 1 && rows()[0].textContent?.includes(words) === true && rows()[0].textContent?.includes('Sending…') === true && rows()[0].querySelector('button') === null, 'The words should stand in the queue at the click');
    assert(box.value === '' && document.activeElement === box && !button('Stop this turn', task.host).disabled, 'The box is free, and the turn can still be stopped');
    await queue.refuse('The turn has ended');
    assert(rows().length === 0 && String(box.value) === words, 'A refused one goes back to the box');
    await go();
    // The row the server gives takes the place of the one on its way, also when the read after it fails.
    waits = [queued];
    task.bridge.getAgentTask = async () => { throw new Error('No answer'); };
    await queue.answer(queued);
    assert(rows().length === 1 && rows()[0].querySelector('[aria-label="Remove from queue"]') !== null && box.value === '', 'The queued message should take its place');
    assert(task.host.querySelector('[data-leaving]') === null && rows()[0].getAnimations().length === 0, 'In one step, as nothing about it is new');
    assert((queue.calls[0][0] as { idempotencyKey: string }).idempotencyKey === (queue.calls[1][0] as { idempotencyKey: string }).idempotencyKey, 'A retry of the same words is the same message');
  }
  finally { task.dispose(); }
}

async function removedMessageComesBack(): Promise<void> {
  const task = await liveTask();
  try {
    task.begin(running(), 'Compare the two plans');
    const words = 'Then write it down', sent = await task.bridge.queueAgentInput({ taskId: TASK, workspaceId: WORKSPACE, expectedVersion: 0, message: words, typed: words, idempotencyKey: 'one' });
    const settings = { ...sent.settings, model: 'another-model' }, waits = [{ ...sent, settings }];
    task.bridge.listAgentQueue = async () => waits;
    await task.open();
    const rows = () => task.host.querySelectorAll('.agt-queue__row:not([data-leaving])').length, offer = () => document.querySelector('.sh-toast');
    await until(() => rows() === 1, 'The queued message should show');
    const row = element('.agt-queue__row', task.host).getBoundingClientRect().height, bin = button('Remove from queue', task.host), size = bin.getBoundingClientRect();
    assert(Math.round(size.width) === 24 && Math.round(size.height) === 24 && row <= 36, `A button of 24 px in a row as high as its words: ${size.width} by ${size.height} in ${row}`);
    assert(element('svg', bin).getBoundingClientRect().width === 14, 'Its icon should stay as big as it was');
    const remove = task.hold('removeAgentQueuedInput'), edit = task.hold('editAgentQueuedInput');
    await press(bin);
    assert(rows() === 0 && offer()?.textContent === 'Removed from the queueUndo', 'The row should leave at the click, with a way back');
    await task.tell();
    assert(rows() === 0, 'A read from before the removal should not bring it back');
    await remove.refuse('The task did not reply in time');
    assert(rows() === 1 && offer() === null && task.host.textContent?.includes('The task did not reply in time') === true, 'A removal that failed should bring the row back');

    // Undo pressed before the removal has its answer waits for it, and puts the words above what is written meanwhile.
    await press(button('Remove from queue', task.host));
    changeInput(task.box(), 'Thanks');
    const defaults = task.hold('updateAgentTaskDefaults');
    await press(button('Undo', document));
    assert(edit.calls.length === 0 && offer() === null, 'Undo should wait for the removal');
    waits.length = 0;
    await remove.answer(sent);
    assert(edit.calls[0]?.[2] === sent.id, 'Then it should ask for the message');
    await edit.answer({ message: words, typed: words, settings, attachments: [{ id: 'image-1', name: 'plan.png', mediaType: 'image/png', byteSize: 10, width: 1, height: 1 }] });
    assert(String(task.box().value) === `${words}\n\nThanks` && task.host.querySelector('[aria-label="Remove image plan.png"]') !== null, 'The words and the picture should be back in the box');
    assert((defaults.calls[0]?.[3] as { model: string }).model === 'another-model', 'So should its settings');
    await defaults.answer(await task.bridge.getAgentTask(TASK, WORKSPACE));
    assert(document.activeElement === task.box() && rows() === 0, 'The keyboard should be in the box');
  }
  finally { task.dispose(); }
}

/** Puts the hidden window in front, as when someone writes in it, so the page hears where the keyboard goes. */
const inFront = (enabled: boolean): Promise<unknown> => window.devtools('Emulation.setFocusEmulationEnabled', { enabled });

async function queueSendsNothingTwice(): Promise<void> {
  const task = await liveTask([finished()]);
  await inFront(true);
  try {
    task.begin(finished(), 'Compare the two plans');
    const words = 'Then write it down', queued = await task.bridge.queueAgentInput({ taskId: TASK, workspaceId: WORKSPACE, expectedVersion: 0, message: words, typed: words, idempotencyKey: 'one' });
    task.bridge.listAgentQueue = async () => [{ ...queued, state: 'PAUSED', turnId: null }];
    await task.open();
    await until(() => task.host.querySelector('.agt-queue__row') !== null, 'After a stop, a message waits');
    const box = task.box(), pencil = button('Edit queued message', task.host), enter = (at: Element) => at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const pressed = async (at: HTMLElement) => { at.focus(); enter(at); at.click(); await settle(); };
    task.hold('removeAgentQueuedInput');
    const send = task.hold('startAgentTurn'), edit = task.hold('editAgentQueuedInput');
    // The task keeps what an earlier scenario left in its box.
    changeInput(box, '');
    task.host.querySelector<HTMLElement>('[aria-label^="Remove image"]')?.click();
    await until(() => !pencil.disabled, 'With nothing in the box the message can be edited');
    await pressed(pencil);
    await edit.answer({ message: words, typed: words, settings: queued.settings, attachments: [] });
    await until(() => document.activeElement === box && box.value === words, 'It is in the box, to be changed');
    enter(box); await settle();
    assert(send.calls.length === 0, `Return twice on its pencil should not send it as it was: ${send.calls.length}`);
    await task.tell();
    await until(() => task.host.querySelector('.agt-queue__row') !== null, 'The next read has it in the queue still');
    const bin = button('Remove from queue', task.host);
    changeInput(box, 'And the gui');
    await until(() => !button('Send message', task.host).disabled, 'What is in the box could go');
    await pressed(bin);
    enter(box); await settle();
    assert(document.activeElement === box && String(box.value) === 'And the gui' && send.calls.length === 0, `Return twice on its bin should not send what is half written in the box: ${send.calls.length}`);
  }
  finally { await inFront(false); task.dispose(); }
}

async function removalsStandAlone(): Promise<void> {
  const task = await liveTask();
  try {
    task.begin(running(), 'Compare the two plans');
    const words = 'Then write it down', sent = await task.bridge.queueAgentInput({ taskId: TASK, workspaceId: WORKSPACE, expectedVersion: 0, message: words, typed: words, idempotencyKey: 'one' });
    let waits = [sent, { ...sent, id: 'second', position: sent.position + 1 }];
    task.bridge.listAgentQueue = async () => waits;
    await task.open();
    const rows = () => task.host.querySelectorAll('.agt-queue__row:not([data-leaving])').length;
    await until(() => rows() === 2, 'Both messages should wait');
    const remove = task.hold('removeAgentQueuedInput'), edit = task.hold('editAgentQueuedInput');
    const second = element('[data-row="second"]', task.host), stood = second.getBoundingClientRect().top;
    // What the scenario before this one pressed still spares a second press that long.
    await new Promise(done => setTimeout(done, TWICE_MS));
    await press(button('Remove from queue', task.host));
    const list = element('.agt-queue', task.host), motions = [second, list].flatMap(each => each.getAnimations());
    assert(rows() === 1 && element('[data-leaving]', list).inert && motions.length === 2, 'The first should leave at the click, and the next close up over it');
    motions.forEach(each => { each.pause(); each.currentTime = 0; });
    assert(Math.abs(second.getBoundingClientRect().top - stood) <= 1, `From where it was, not ${second.getBoundingClientRect().top - stood}px off`);
    motions.forEach(each => each.finish());
    // The next one's bin is under the pointer by then, and the second press of a double click is not for it.
    await press(button('Remove from queue', task.host), 2);
    assert(rows() === 1, 'A double click takes one away');
    await press(button('Remove from queue', task.host));
    const offers = () => document.querySelectorAll('.sh-toast:not([data-leaving])').length;
    assert(rows() === 0 && offers() === 2, `Each should leave at its own click, with a way back of its own: ${offers()}`);
    waits = [sent];
    await remove.refuse('It is on its way to the agent');
    assert(rows() === 1 && offers() === 1 && task.host.textContent?.includes('It is on its way to the agent') === true, 'The one that is back should say why, whatever becomes of the other');
    await remove.answer(waits[0]);

    // Undo pressed on both: a failure of the first tells, though the second was asked for after it.
    await press(button('Remove from queue', task.host));
    waits = [];
    await remove.answer(sent);
    const draft = (message: string) => ({ message, typed: message, settings: sent.settings, attachments: [] });
    await press(button('Undo', document));
    await press(button('Undo', document));
    assert(offers() === 0 && edit.calls.map(call => call[2]).join() === `second,${sent.id}`, 'Each Undo should bring its own message back');
    await edit.refuse('The task did not reply in time');
    assert(offers() === 1 && task.host.textContent?.includes('The task did not reply in time') === true, 'One that failed should say why and offer it again');
    await edit.answer(draft('And the guide'));
    assert(String(task.box().value) === 'And the guide', `The words of the other should be in the box: ${task.box().value}`);

    // The page is closed before Undo has its answer, so the words wait for the next one, above those the box had.
    await press(button('Undo', document));
    task.close();
    await edit.answer(draft(words));
    await task.open();
    assert(String(task.box().value) === `${words}\n\nAnd the guide`, `The words should be in the box of the page that is open: ${task.box().value}`);
  }
  finally { task.dispose(); }
}

/** A task at rest, ready for the next message. */
async function atRest() {
  const task = await liveTask([finished()]);
  task.append('user_message', { text: 'Compare the two plans', attachments: [], deliveryKind: 'TURN' });
  task.append('assistant_message', { text: 'They are the same.', messageKind: 'ANSWER', phase: 'FINAL' });
  return { ...task,
    async write(words: string, host = task.host): Promise<void> {
      changeInput(element<HTMLTextAreaElement>('[aria-label="Message the agent"]', host), words);
      await until(() => !button('Send message', host).disabled, 'The message should be sendable');
    } };
}

async function everyPageHasTheSameWords(): Promise<void> {
  const task = await atRest(), { host, root, dispose } = createFixtureRoot();
  host.style.cssText = 'height: 640px; width: 840px';
  const page = (kind: string, shown: boolean) => <Activity key={kind} mode={shown ? 'visible' : 'hidden'}><section id={kind}><AgentTaskScreen workspaceId={WORKSPACE} taskId={TASK} bridge={task.bridge} /></section></Activity>;
  /** The page of the task that is kept, and its card over another page. */
  const draw = async (kept: boolean, card: boolean) => {
    flushSync(() => root.render(<>{page('kept', kept)}{card && page('card', true)}</>));
    await until(() => host.querySelector(`#${card ? 'card' : 'kept'} .agt-turn`) !== null, 'The task should open');
    await settle();
  };
  const at = (kind: string) => element<HTMLElement>(`#${kind}`, host), box = (kind: string) => element<HTMLTextAreaElement>('[aria-label="Message the agent"]', at(kind));
  try {
    await draw(true, false);
    await task.write('Then measure them', at('kept'));
    await draw(false, true);
    assert(box('card').value === 'Then measure them', `The card should go on with the words of the page: ${box('card').value}`);
    await task.write('Then measure them twice', at('card'));
    await draw(true, false);
    assert(box('kept').value === 'Then measure them twice', `And the page with those of the card: ${box('kept').value}`);

    await draw(false, true);
    const start = task.hold('startAgentTurn');
    button('Send message', at('card')).click();
    await settle();
    task.begin(running(), 'Then measure them twice');
    await start.answer(running());
    await draw(true, false);
    assert(box('kept').value === '', `Sent from the one, they are gone from the other: ${box('kept').value}`);
  }
  finally { dispose(); task.dispose(); }
}

async function lostAnswerIsNoSecondMessage(): Promise<void> {
  const task = await atRest(), words = 'Then measure them';
  try {
    await task.open();
    const start = task.hold('startAgentTurn'), send = async () => { button('Send message', task.host).click(); await settle(); };
    const checking = () => task.host.querySelector('.agt-notice')?.textContent?.includes('Checking whether') === true;
    await task.write(words);
    await send();
    await start.refuse(UNCONFIRMED_REQUEST);
    assert(task.box().value === words && checking(), 'Nobody can say what became of it, so its words come back');
    // It never got there. What the log shows next is another message, such as one from the phone.
    task.begin(running(), 'Wait a moment');
    await task.tell();
    await until(() => bubbles(task.host, 'Wait a moment').length === 1, 'The other message should come');
    await settle();
    assert(task.box().value === words, 'Another message must not take the words with it');
    task.record({ state: 'COMPLETED', endedAt: ENDED });
    task.append('lifecycle', { phase: 'TURN_COMPLETED', message: 'Turn completed' });
    await task.tell();

    // Closed and opened again, it is still the same message.
    task.close();
    await task.open();
    await until(() => !button('Send message', task.host).disabled, 'The words should be sendable again');
    await send();
    const [first, second] = start.calls.map(([request]) => (request as { idempotencyKey: string }).idempotencyKey);
    assert(first === second, 'It should go out under the key it had, so that it cannot run twice');
    await start.refuse(UNCONFIRMED_REQUEST);

    // This time it did arrive, which only the log of the next page tells.
    task.close();
    task.begin(running('next'), words);
    await task.open();
    await until(() => bubbles(task.host, words).length === 1 && task.box().value === '', `What the log shows should not wait in the box as well: ${task.box().value}`);
    task.record({ state: 'COMPLETED', endedAt: ENDED });
    task.append('lifecycle', { phase: 'TURN_COMPLETED', message: 'Turn completed' });
    await task.tell();

    // The log has it before its request runs out of time.
    await task.write('And write it down');
    await send();
    task.begin(running('last'), 'And write it down');
    await task.tell();
    await until(() => task.host.querySelector('[data-history-anchor="pending-message"]') === null, 'The log should have it');
    await start.refuse(UNCONFIRMED_REQUEST);
    assert(task.box().value === '' && !checking(), `Then nothing comes back, and nothing is checked: ${task.box().value}`);

    // So does a message for the queue, whose turn came meanwhile. It waits there no longer.
    const queue = task.hold('queueAgentInput'), waits = () => task.host.querySelector('.agt-queue__row:not([data-leaving])') !== null;
    changeInput(task.box(), 'And the guide');
    await until(() => !button('Run next', task.host).disabled, 'A running turn should take a message to run next');
    button('Run next', task.host).click();
    await settle();
    assert(waits(), 'It should stand in the queue at the click');
    task.record({ state: 'COMPLETED', endedAt: ENDED });
    task.append('lifecycle', { phase: 'TURN_COMPLETED', message: 'Turn completed' });
    task.begin(running('queued'), 'And the guide');
    await task.tell();
    await until(() => bubbles(task.host, 'And the guide').length > 0, 'The log should have it');
    await queue.refuse(UNCONFIRMED_REQUEST);
    assert(!waits() && task.box().value === '' && !checking(), `What runs already should not wait as well: ${task.host.querySelector('.agt-queue__row')?.textContent}`);
  }
  finally { task.dispose(); }
}

async function leftWhileItIsSent(): Promise<void> {
  const task = await atRest(), words = 'Then measure them';
  try {
    await task.open();
    const start = task.hold('startAgentTurn');
    await task.write(words);
    button('Send message', task.host).click();
    await settle();
    task.render(false);
    await settle();
    task.render();
    await settle();
    assert(bubbles(task.host, words).length === 1 && task.box().value === '', 'A message still on its way should be in sight when its page is back');
    task.render(false);
    await start.refuse('The task did not reply in time');
    task.render();
    await settle();
    assert(bubbles(task.host, words).length === 0 && task.box().value === words, `One that was refused meanwhile should be back in the box: ${task.box().value}`);
    const said = () => task.host.querySelector('.agt-notice')?.textContent;
    assert(said() === 'The task did not reply in time', 'With the reason');

    // A Stop that fails meanwhile comes back the same way.
    task.begin(running(), 'Go on');
    await task.tell();
    await until(() => button('Stop this turn', task.host).disabled === false, 'The turn should run');
    const stop = task.hold('cancelAgentTurn');
    button('Stop this turn', task.host).click();
    await settle();
    task.render(false);
    await stop.refuse('The turn could not be stopped');
    task.render();
    await settle();
    assert(said() === 'The turn could not be stopped' && !button('Stop this turn', task.host).disabled, `So should a Stop, which can be pressed again: ${said()}`);
  }
  finally { task.dispose(); }
}

async function hiccupsStaySilent(): Promise<void> {
  const task = await liveTask(), now = performance.now.bind(performance), sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  try {
    task.begin(running(), 'Compare the two plans');
    const { getAgentTask: open, getModelSettings: models } = task.bridge;
    task.bridge.getAgentTask = async () => { throw new Error('The backend is not there yet'); };
    task.bridge.getModelSettings = async () => { throw new Error('The backend is not there yet'); };
    task.render();
    await until(() => task.host.querySelector('.agt-transcript [role="alert"]')?.textContent?.includes('Couldn’t open this task') === true, 'A task that could not be opened should say so in its place');
    assert(task.host.textContent?.includes('No activity yet.') === false, 'It should not claim that there is nothing');
    task.bridge.getAgentTask = open;
    button('Try again', task.host).click();
    await until(() => task.host.textContent?.includes('Reading the first plan.') === true, 'Try again should open it');
    const picker = () => element<HTMLButtonElement>('.agt-picker__chip', task.host);
    assert(picker().disabled, 'Its models have not come');
    task.bridge.getModelSettings = models;
    await sleep(1500);
    await until(() => !picker().disabled, 'They should come by themselves');

    const alert = () => task.host.querySelector('[role="alert"]'), mark = () => task.host.querySelector('.task-bar [aria-label="Reconnecting"]');
    const log = element('.agt-transcript', task.host), top = log.getBoundingClientRect().top;
    await task.connection('reconnecting');
    await sleep(700);
    await task.connection('open');
    assert(mark() === null && alert() === null, 'A short hiccup should say nothing');
    await task.connection('reconnecting');
    await sleep(2100);
    await until(() => mark() !== null && task.host.querySelector('.agt-live')?.textContent === 'Reconnecting…', 'After two seconds it should say so');
    assert(alert() === null && log.getBoundingClientRect().top === top, 'The conversation should stay where it is');
    await task.connection('open');
    await sleep(400);
    await until(() => mark() === null && task.host.querySelector('.agt-live')?.textContent === '', 'The mark should go with the wait');

    // A read that fails is tried again in silence, until it is given up.
    const approvals = task.bridge.readAgentPendingApprovals, asks: number[] = [];
    task.append('assistant_message', { text: 'Reading the second plan.', messageKind: 'COMMENTARY', phase: 'FINAL' });
    const giveUp = async (ahead: number) => {
      const before = asks.length;
      task.bridge.readAgentPendingApprovals = async () => { asks.push(now()); throw new Error('The database is busy'); };
      task.append('lifecycle', { phase: 'DEVELOPMENT_AUTOMATION_UPDATED', message: 'Still at it' });
      await task.tell();
      await until(() => asks.length > before, 'The requests should be read again');
      assert(alert() === null, 'The first failure should say nothing');
      performance.now = () => now() + ahead;
      await sleep(1000);
      await until(() => alert() !== null, 'What was given up should say so');
      assert(asks.length > before + 1 && alert()?.textContent === 'Couldn’t check whether the agent asks you somethingThe database is busyTry again', `It should name what could not be read: ${alert()?.textContent}`);
      task.bridge.readAgentPendingApprovals = approvals;
    };
    await giveUp(20_000);
    button('Try again', task.host).click();
    await until(() => alert() === null, 'The line should go once a read works');
    const later = controlTimers(5_000);
    try {
      await giveUp(40_000);
      later.tick();
      await until(() => alert() === null, 'And by itself once the backend is back');
    }
    finally { later.restore(); }

    // The stream itself gave up: one line, and a way back.
    await task.connection('failed', 'stream refused with status 404');
    assert(alert()?.textContent?.includes('Lost the connection to this task') === true, 'A stream that gave up should say so');
    button('Try again', task.host).click();
    await until(() => alert() === null && task.host.textContent?.includes('Reading the second plan.') === true, 'It should be followed again');
  }
  finally { performance.now = now; task.dispose(); }
}

async function sendClosesItsRoomAtOnceUnderReduceMotion(): Promise<void> {
  const task = await liveTask([finished()]);
  try {
    await reduceMotion(true);
    task.append('user_message', { text: 'Compare the two plans', attachments: [], deliveryKind: 'TURN' });
    for (let line = 0; line < 20; line++) task.append('assistant_message', { text: `Line ${line} of the first plan.`, messageKind: 'COMMENTARY', phase: 'FINAL' });
    await task.open();
    const start = task.hold('startAgentTurn'), log = element('.agt-transcript', task.host), box = task.box();
    changeInput(box, 'Then measure them');
    await until(() => !button('Send message', task.host).disabled, 'The message should be sendable');
    button('Send message', task.host).click();
    await settle();
    const latest = () => task.host.querySelector('.agt-turn.is-latest'), top = () => log.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(log).paddingTop);
    assert(Math.abs((latest()?.getBoundingClientRect().top ?? 0) - top()) <= 1, 'The message should stand at the top without a glide');
    task.begin(running(), 'Then measure them');
    await task.tell();
    await until(() => task.host.textContent?.includes('Reading the first plan.') === true, 'The reply should start');
    await settle();
    const under = () => log.getBoundingClientRect().bottom - element('.agt-live', task.host).getBoundingClientRect().bottom;
    assert(under() <= Number.parseFloat(getComputedStyle(log).paddingBottom) + 1, `The room should be closed at once, not ${Math.round(under())}px high`);
    log.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }));
    await settle();
    assert(latest() === null, 'A closed room should stay closed when someone scrolls up');
    await start.answer(running());
  }
  finally { await reduceMotion(false); task.dispose(); }
}

async function nextTurnStartsWithoutAnAlarm(): Promise<void> {
  const turns = [running('before')], task = await liveTask(turns);
  try {
    task.begin(turns[0], 'Compare the two plans');
    await task.open();
    task.record({ state: 'COMPLETED', endedAt: ENDED });
    task.append('lifecycle', { phase: 'TURN_COMPLETED', message: 'Turn completed' });
    // What waited in the queue already holds the task, and neither its message nor its record has been read.
    turns.push(running('next'));
    const read = task.bridge.getAgentTurn;
    task.bridge.getAgentTurn = id => id === 'next' ? new Promise(() => {}) : read(id);
    await task.tell();
    await until(() => task.host.querySelector('.agt-live')?.textContent === 'Starting…', 'The next turn should be starting');
    const stop = task.hold('cancelAgentTurn');
    button('Stop this turn', task.host).click();
    await settle();
    assert(stop.calls[0]?.[0] === 'next', 'Stop should reach the turn that starts, not the one that has ended');
  }
  finally { task.dispose(); }
}

/** A running turn that is longer than the window, read further up, with the line in front of the reader. */
async function readingBack() {
  const task = await liveTask();
  task.begin(running(), 'Compare the two plans');
  for (let line = 0; line < 40; line++) task.append('assistant_message', { text: `Line ${line} of the first plan.`, messageKind: 'COMMENTARY', phase: 'FINAL' });
  await task.open();
  const log = element('.agt-transcript', task.host), latest = () => element('.agt-latest', task.host);
  const shown = () => latest().classList.contains('is-shown'), atEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight <= 1;
  assert(!shown() && atEnd(), 'At the end there is nothing to lead back to');
  return { ...task, log, latest, shown, atEnd,
    async up(): Promise<() => number> {
      // The first turn only stops a glide that is still under way.
      for (let turn = 0; atEnd() && turn < 3; turn++) await wheel(log, -300);
      await until(() => shown() && getComputedStyle(latest()).opacity === '1', 'Reading back should bring the button');
      // The first line in sight, and how far it has moved since.
      const passage = [...log.querySelectorAll<HTMLElement>('.agt-text p')].find(each => each.getBoundingClientRect().top >= log.getBoundingClientRect().top + 24);
      assert(passage !== undefined, 'There should be something to read');
      const top = passage.getBoundingClientRect().top;
      return () => passage.isConnected ? passage.getBoundingClientRect().top - top : Number.NaN;
    } };
}

async function latestLeadsBack(): Promise<void> {
  const task = await readingBack();
  try {
    const moved = await task.up(), box = task.box();
    const arrow = button('Latest', task.host).getBoundingClientRect(), field = element('.agt-bottom .agt-compose__box', task.host).getBoundingClientRect();
    const text = [...task.log.children].find(each => each.getBoundingClientRect().height > 0)?.getBoundingClientRect();
    assert(text?.left === field.left && text.right === field.right, `The text and the box should share both edges: ${text?.left}–${text?.right}, ${field.left}–${field.right}`);
    assert(task.latest().textContent === '' && arrow.width === 28 && arrow.right === field.right, `Only an arrow should stand over the text, at its end: ${arrow.width}, ${arrow.right}`);
    document.documentElement.dataset.theme = 'green-dark';
    const under = getComputedStyle(button('Latest', task.host)).backgroundColor;
    delete document.documentElement.dataset.theme;
    assert(!under.includes('/'), `The words under the button should not show through it in the dark: ${under}`);
    task.append('assistant_message', { text: 'A line that came meanwhile.', messageKind: 'COMMENTARY', phase: 'FINAL' });
    await task.tell();
    assert(Math.abs(moved()) <= 1, `New lines should not move what is read: ${moved()}px`);
    box.focus();
    await press(button('Latest', task.host));
    assert(document.activeElement === box, 'The keyboard should stay in the box');
    await until(() => task.atEnd() && !task.shown(), 'The button should lead back to the end and go');

    // Half way there one turn of the wheel stops the glide.
    await task.up();
    await press(button('Latest', task.host));
    await wheel(task.log, -20);
    const stopped = task.log.scrollTop;
    await new Promise(resolve => setTimeout(resolve, 700));
    assert(Math.abs(task.log.scrollTop - stopped) <= 25 && !task.atEnd(), `A turn of the wheel should stop the glide, not let it run on by ${task.log.scrollTop - stopped}px`);

    // Down by hand, in steps that go on after the key has been let go.
    task.log.focus();
    task.log.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    for (const part of [0.5, 0.9, 1]) { task.log.scrollTop += (task.log.scrollHeight - task.log.clientHeight - task.log.scrollTop) * part; await settle(); }
    await until(() => task.atEnd() && !task.shown(), 'The end reached by hand should be followed again');
    task.append('assistant_message', { text: 'One more line.', messageKind: 'COMMENTARY', phase: 'FINAL' });
    await task.tell();
    await until(() => task.atEnd() && task.log.textContent?.includes('One more line.') === true, 'New lines should be followed from there on');
  }
  finally { task.dispose(); }
}

async function latestSaysThatTheAgentAsks(): Promise<void> {
  const timers = controlTimers(5000), task = await readingBack();
  try {
    const moved = await task.up();
    const read = task.bridge.readAgentHistory, cards = () => task.host.querySelectorAll('.agt-ask').length;
    let arrive = (): void => {};
    task.bridge.readAgentHistory = async (...page) => { await new Promise<void>(resolve => { arrive = resolve; }); return read(...page); };
    task.ask('question', QUESTION)();
    await task.tell();
    await until(() => task.latest().textContent === 'Needs your answer', 'The button should say that the agent waits');
    assert(cards() === 0 && Math.abs(moved()) <= 1, 'A question whose line is still on its way should not stand anywhere else first');
    task.bridge.readAgentHistory = read;
    arrive();
    await until(() => cards() === 1, 'The question should come with its line');
    assert(Math.abs(moved()) <= 1 && element('.agt-turn .agt-ask', task.host) !== null, 'It should come at the end, without moving what is read');
    await press(button('Needs your answer', task.host));
    assert(document.activeElement === element('.agt-ask textarea', task.host), 'One press, and the answer can be written');
    await until(() => task.atEnd() && !task.shown(), 'The question should come into sight');

    // A subagent's request has no line in this log, so it stands at the end at once. Pressed with a key, the button leaves the keyboard in the log.
    task.append('approval_resolved', { approvalId: 'question', outcome: 'ALLOWED', forTask: false });
    await task.tell();
    await until(() => cards() === 0, 'The question should be settled');
    await task.up();
    task.ask('child', { source: { providerThreadId: 'child', providerTurnId: 'now', providerItemId: 'child', providerEventId: null, parentProviderThreadId: 'root', logicalAgentPath: '/child' } })();
    await task.tell();
    await until(() => task.host.querySelector('.agt-transcript-tail .agt-appr') !== null, 'The request of a subagent should stand at the end');
    button('Needs your answer', task.host).focus();
    button('Needs your answer', task.host).click();
    await settle();
    assert(document.activeElement === task.log, 'The keyboard should not go with the button');
    await until(() => task.atEnd() && !task.shown(), 'The request should come into sight');

    // A line that never comes must not hide the question for good.
    const write = task.ask('lineless', QUESTION);
    task.append('assistant_message', { text: 'One more thing.', messageKind: 'COMMENTARY', phase: 'FINAL' });
    await task.tell();
    await until(() => task.host.textContent?.includes('One more thing.') === true, 'The log should go on');
    await settle();
    assert(cards() === 0, 'Its line may still be on its way');
    timers.tick();
    await until(() => task.host.querySelector('.agt-transcript-tail .agt-ask') !== null, 'After a while the question should stand at the end');
    // Its line comes after all, and what was written meanwhile goes with it.
    changeInput(element<HTMLTextAreaElement>('.agt-ask textarea', task.host), 'The smaller one');
    await settle();
    write();
    await task.tell();
    await until(() => task.host.querySelector('.agt-transcript-tail .agt-ask') === null && cards() === 1, 'The question should take its place in the log');
    assert(element<HTMLTextAreaElement>('.agt-ask textarea', task.host).value === 'The smaller one', 'A half-written answer should go with its card');
  }
  finally { timers.restore(); task.dispose(); }
}

async function openedStepStays(): Promise<void> {
  const task = await liveTask();
  try {
    task.begin(running(), 'Compare the two plans');
    for (let line = 0; line < 12; line++) task.append('assistant_message', { text: `Line ${line} of the first plan.`, messageKind: 'COMMENTARY', phase: 'FINAL' });
    const command = (item: string, output: string) => task.append('command', { state: 'COMPLETED', argv: ['cat', item], output, exitCode: 0, truncated: false, cwd: '.', durationMs: 10, actions: [], description: null }, item);
    command('first', 'one line');
    task.append('assistant_message', { text: 'That was short.', messageKind: 'COMMENTARY', phase: 'FINAL' });
    command('second', Array.from({ length: 30 }, (_, line) => `row ${line}`).join('\n'));
    await task.open();
    const log = element('.agt-transcript', task.host), top = (row: Element) => row.getBoundingClientRect().top, folds = () => [...task.host.querySelectorAll<HTMLElement>('.agt-act__fold')];
    const [first, second] = folds(), stood = top(first);
    await press(first);
    assert(first.getAttribute('aria-expanded') === 'true' && Math.abs(top(first) - stood) <= 1, `The step should open where it stands, not ${top(first) - stood}px off`);
    // Near the edge it comes up, just far enough to be read, and it stays in sight itself.
    await press(second);
    const output = element('summary', second.closest('.agt-act') ?? undefined);
    await press(output);
    await new Promise(resolve => setTimeout(resolve, 700));
    const edge = log.getBoundingClientRect(), held = top(output);
    assert(output.closest('details')?.open === true && held >= edge.top && element('.agt-latest', task.host).getBoundingClientRect().top - held >= 120, 'What opens below the edge should come into sight with its row');
    for (let line = 0; line < 5; line++) task.append('assistant_message', { text: `Then line ${line}.`, messageKind: 'COMMENTARY', phase: 'FINAL' });
    await task.tell();
    await until(() => log.textContent?.includes('Then line 4.') === true, 'The agent should work on');
    assert(Math.abs(top(output) - held) <= 1, 'New lines should not carry off the step that is read');
  }
  finally { task.dispose(); }
}

async function wordsInTheLogStay(): Promise<void> {
  const task = await liveTask([finished()]);
  try {
    task.append('user_message', { text: 'Compare the two plans', attachments: [], deliveryKind: 'TURN' });
    task.append('assistant_message', { text: 'The second plan reads fewer files.', messageKind: 'ANSWER', phase: 'FINAL' });
    task.begin(running(), 'Then measure them');
    for (let line = 0; line < 6; line++) task.append('assistant_message', { text: `Measuring ${line}.`, messageKind: 'COMMENTARY', phase: 'FINAL' });
    await task.open();
    const log = element('.agt-transcript', task.host), answer = element('.agt-answer .agt-md', task.host);
    getSelection()?.selectAllChildren(element('p', answer));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await until(() => task.host.querySelector('.agt-disc-pill') !== null, 'A passage of the answer can be asked about');
    await press(element('.agt-disc-pill', task.host));
    const box = element<HTMLTextAreaElement>('[aria-label="Ask about this passage"]', task.host), held = box.getBoundingClientRect().top;
    assert(document.activeElement === box, 'The keyboard should be in its box');
    for (let line = 0; line < 8; line++) task.append('assistant_message', { text: `Then line ${line}.`, messageKind: 'COMMENTARY', phase: 'FINAL' });
    await task.tell();
    await until(() => log.textContent?.includes('Then line 7.') === true, 'The agent should work on');
    assert(Math.abs(box.getBoundingClientRect().top - held) <= 1, `New lines should not carry off the box someone writes in: ${box.getBoundingClientRect().top - held}px`);
    // Latest leads on, also with the keyboard still in that box.
    await until(() => element('.agt-latest', task.host).checkVisibility({ visibilityProperty: true }), 'The way to them should show');
    await press(button('Latest', task.host));
    const end = () => log.scrollHeight - log.scrollTop - log.clientHeight;
    await until(() => end() <= 1 && document.activeElement === box, 'Latest should lead to the end');
    for (let line = 0; line < 12; line++) task.append('assistant_message', { text: `At last ${line}.`, messageKind: 'COMMENTARY', phase: 'FINAL' });
    await task.tell();
    await until(() => log.textContent?.includes('At last 11.') === true && end() <= 1, 'And it should be followed again');
  }
  finally { task.dispose(); }
}

async function turnFoldsSoftly(): Promise<void> {
  const task = await readingBack();
  try {
    const finish = async (words: string) => {
      task.append('assistant_message', { text: words, messageKind: 'ANSWER', phase: 'FINAL' });
      task.record({ state: 'COMPLETED', endedAt: ENDED });
      task.append('lifecycle', { phase: 'TURN_COMPLETED', message: 'Turn completed' });
      await task.tell();
    };
    const moved = await task.up();
    await finish('The first one is better.');
    await until(() => task.log.textContent?.includes('The first one is better.') === true, 'The turn should end');
    assert(Math.abs(moved()) <= 1, `Nothing should fold under someone who reads: ${moved()}px`);

    // Followed to its end, the next one folds by itself, over a moment, and what stays keeps its place.
    await press(button('Latest', task.host));
    task.begin(running('next'), 'And the second?');
    for (let line = 0; line < 12; line++) task.append('assistant_message', { text: `Line ${line} of the second plan.`, messageKind: 'COMMENTARY', phase: 'FINAL' });
    await task.tell();
    await until(() => task.log.textContent?.includes('Line 11 of the second plan.') === true && task.atEnd(), 'The next turn should be followed');
    await finish('It costs less.');
    const closing = element('.agt-log.is-closing', task.host), [motion] = closing.getAnimations(), answer = element('.agt-turn:last-of-type > .agt-answer', task.host);
    assert(motion !== undefined && closing.inert, 'The log should close over a moment, out of reach');
    // The line under the turn arrives meanwhile, and has a little movement of its own.
    element('.agt-turn:last-of-type > .agt-receipt', task.host).getAnimations().forEach(each => each.finish());
    motion.pause();
    motion.currentTime = 110;
    const stood = answer.getBoundingClientRect().top, half = closing.getBoundingClientRect().height;
    assert(half > 0 && half < task.log.clientHeight && task.atEnd(), `Only what is in sight should close: ${half}px`);
    motion.finish();
    await until(() => task.host.querySelector('.agt-log.is-closing') === null, 'The log should be folded');
    assert(Math.abs(answer.getBoundingClientRect().top - stood) <= 1, 'The answer should keep its place');
    // Folded and opened by hand it is there at once.
    const head = element('.agt-turn:last-of-type > .agt-turn__head', task.host);
    for (const open of [true, false]) {
      await press(head);
      assert((task.log.textContent?.includes('Line 11 of the second plan.') === true) === open && task.host.querySelector('.agt-log.is-closing') === null, `The user's own press should ${open ? 'open' : 'fold'} it at once`);
    }
  }
  finally { task.dispose(); }
}

async function steerEndsAPartSoftly(): Promise<void> {
  const task = await readingBack();
  try {
    const steer = async (words: string) => {
      task.append('user_message', { text: words, attachments: [], deliveryKind: 'STEER' });
      for (let line = 0; line < 20; line++) task.append('assistant_message', { text: `${words}, line ${line}.`, messageKind: 'COMMENTARY', phase: 'FINAL' });
      await task.tell();
      await until(() => task.log.textContent?.includes(`${words}, line 19.`) === true, 'The steer and what follows it should come');
    };
    // One that comes from elsewhere, such as the phone, while someone reads further up.
    const moved = await task.up();
    await steer('Use the smaller one');
    assert(Math.abs(moved()) <= 1 && task.host.querySelector('.agt-log.is-closing') === null, `The part it ends should not fold under a reader: ${moved()}px`);
    await press(button('Latest', task.host));
    await until(() => task.atEnd() && !task.shown(), 'The reader should be back at the end');
    await steer('And measure it');
    const closing = element('.agt-log.is-closing', task.host), [motion] = closing.getAnimations();
    assert(motion !== undefined && closing.inert && task.atEnd(), 'The part that ends in a followed log should close over a moment');
    motion.finish();
    await until(() => task.host.querySelector('.agt-log.is-closing') === null && task.log.textContent?.includes('Use the smaller one, line 19.') === false, 'Then it should be folded');
    assert(task.log.textContent?.includes('Line 39 of the first plan.') === true, 'What stayed open for its reader stays open');
  }
  finally { task.dispose(); }
}

const start: NonNullable<AgentTurnDto['start']> = { links: [], more: 0, earlier: [], unread: [], again: false,
  from: [{ kind: 'issue', name: 'owner/repo#7', title: 'Compare the plans', facts: '', state: 'open', address: null, workspaceId: null }] };

async function whatTheAgentGotArrives(): Promise<void> {
  const task = await readingBack(), line = () => element('.started-with', task.host), head = element('.agt-turn__head', task.host);
  const later = await liveTask([{ ...finished(), start }]);
  try {
    // The record says it a moment after the turn began, in front of someone at the end of a log that fills the view.
    const comes = async () => {
      task.record({ start });
      task.append('lifecycle', { phase: 'DEVELOPMENT_AUTOMATION_UPDATED', message: 'Still at it' });
      await task.tell();
      await until(() => task.host.querySelector('.started-with') !== null, 'What the agent got should show under the message');
    };
    const under = () => head.getBoundingClientRect().top - element('.agt-user', task.host).getBoundingClientRect().bottom, before = under();
    await comes();
    const [motion] = line().getAnimations();
    assert(motion !== undefined, 'Its line should come over a moment');
    motion.pause();
    for (const at of [0, 70]) {
      motion.currentTime = at;
      await settle();
      const moved = under() - before;
      assert(at === 0 ? Math.abs(moved) <= 1 : moved > 1, `The head should go down with it instead of jumping: ${moved}px at ${at} ms`);
      assert(task.atEnd(), `The end should stay in sight meanwhile, also at ${at} ms`);
    }
    motion.finish();
    await settle();
    assert(under() - before > 20 && task.atEnd(), 'Then all of it is there');

    // One that is known as the page opens is simply there, and the page still opens at its end.
    later.append('user_message', { text: 'Compare the two plans', attachments: [], deliveryKind: 'TURN' });
    later.append('assistant_message', { text: Array.from({ length: 40 }, (_, row) => `Row ${row}`).join('\n\n'), messageKind: 'ANSWER', phase: 'FINAL' });
    const records = later.hold('getAgentTurn');
    later.render();
    await until(() => later.host.textContent?.includes('Row 39') === true && records.calls.length > 0, 'The log should show');
    while (later.host.querySelector('.started-with') === null) await records.answer({ ...finished(), start });
    const log = element('.agt-transcript', later.host);
    assert(element('.started-with', later.host).getAnimations().length === 0 && log.scrollHeight - log.scrollTop - log.clientHeight <= 1, 'It should be there at once, and the end in sight');
  }
  finally { task.dispose(); later.dispose(); }
}

async function whatTheAgentGotOpens(): Promise<void> {
  const task = await liveTask([{ ...running(), start: { ...start, more: 2 } }]);
  try {
    const say = (line: number) => task.append('assistant_message', { text: `Line ${line} of the first plan.`, messageKind: 'COMMENTARY', phase: 'FINAL' });
    task.begin(running(), 'Compare the two plans');
    for (let line = 0; line < 9; line++) say(line);
    await task.open();
    await until(() => task.host.querySelector('.started-with') !== null, 'What the agent got should show');
    const row = element('.started-with', task.host), log = element('.agt-transcript', task.host), stood = row.getBoundingClientRect().top;
    assert(log.scrollTop > 0 && stood > log.getBoundingClientRect().top, 'The log should be followed at its end, with the line still in view');
    await press(button('2 links', task.host));
    say(9);
    await task.tell();
    await until(() => log.textContent?.includes('Line 9 of') === true, 'The agent should work on');
    assert(row.querySelector('.started-with__list') !== null && Math.abs(row.getBoundingClientRect().top - stood) <= 1, `The line should stay where it was opened, not ${row.getBoundingClientRect().top - stood}px off`);
  }
  finally { task.dispose(); }
}

async function oldTurnsAreSimplyThere(): Promise<void> {
  const task = await liveTask([finished()]);
  try {
    task.begin(finished(), 'Compare the two plans');
    task.append('assistant_message', { text: 'The first one is better.', messageKind: 'ANSWER', phase: 'FINAL' });
    // The log was read without the line that ends its turn, which only the turn's own record tells, a moment later.
    const records = task.hold('getAgentTurn');
    task.render();
    await until(() => task.host.textContent?.includes('The first one is better.') === true && records.calls.length > 0, 'The log should show');
    assert(task.host.querySelector('.agt-receipt') === null && task.host.querySelector('.agt-log') !== null, 'Nobody knows yet that it ended');
    while (task.host.querySelector('.agt-receipt') === null) await records.answer(finished());
    assert(task.host.querySelector('.agt-log, .agt-receipt.is-new') === null, 'A turn that ended long ago should be folded at once');
  }
  finally { task.dispose(); }
}

/** What a turn ran with is whole in sight, however long, also where the log has no room over its line. */
async function whatATurnRanWithIsSeen(): Promise<void> {
  const task = await liveTask([finished()]);
  try {
    task.begin(finished(), 'Compare the two plans');
    task.append('assistant_message', { text: 'The first one is better.', messageKind: 'ANSWER', phase: 'FINAL' });
    const turn = finished();
    task.record({ ...turn, memories: Array.from({ length: 5 }, (_, at) => ({ id: `memory-${at}`, line: `What it was told before, number ${at}` })), guidelines: ['frontend', 'backend style'],
      metrics: { ...turn.metrics, counters: { toolCalls: 17, exploreActions: 4 } } } as Partial<AgentTurnDto>);
    await task.open();
    await until(() => task.host.querySelector('.agt-receipt__time') !== null, 'The turn ended');
    element<HTMLButtonElement>('.agt-receipt__time', task.host).click();
    await settle();
    const pop = element('.agt-receipt__pop', task.host);
    pop.getAnimations().forEach(each => each.finish());
    const box = pop.getBoundingClientRect(), line = element('.agt-receipt__time', task.host).getBoundingClientRect();
    const first = element('dt', pop).getBoundingClientRect();
    assert(pop.textContent?.startsWith('Took') === true && pop.textContent.includes('Tools17') && box.top >= 0 && box.bottom <= innerHeight && (box.bottom <= line.top || box.top >= line.bottom)
      && pop.contains(document.elementFromPoint(first.left + 2, first.top + 2)), `All of it is in sight: ${box.top} to ${box.bottom}, its time at ${line.top}`);
  }
  finally { task.dispose(); }
}

/** Looking for the pull request from the menu shows on the menu's button at once, and says what came of it. */
async function lookingForItsPullRequestAnswers(): Promise<void> {
  const task = await liveTask([finished()]);
  const said: string[] = [], hear = (event: Event) => { said.push((event as CustomEvent<string>).detail); };
  window.addEventListener('shifting:said', hear);
  try {
    task.begin(finished(), 'Compare the two plans');
    await task.open();
    await until(() => task.host.querySelector('.agt-receipt') !== null, 'The turn ended');
    await settle();
    const more = () => element<HTMLButtonElement>('.task-bar [aria-label="More"]', task.host);
    const choice = () => [...document.querySelectorAll<HTMLButtonElement>('.slate-menu__item')].find(each => each.textContent?.startsWith('Look for its pull request'));
    const look = async () => { more().click(); await settle(); choice()?.click(); await settle(); };
    const read = task.hold('listAgentTaskPullRequests');
    await look();
    assert(more().querySelector('.slate-refresh.is-turns') !== null && said.length === 0, 'The press shows on the button it came from');
    more().click(); await settle();
    assert(choice()?.disabled === true && read.calls.length === 1, 'It is not asked for twice');
    more().click(); await settle();
    await read.answer([]); await read.answer([]);
    await until(() => said.join() === 'No pull request on its branch yet', `It says that there is none: ${said.join()}`);
    await look();
    await read.answer([]); await read.refuse('GitHub could not be reached');
    await until(() => said.at(-1) === 'Couldn’t look for its pull request. GitHub could not be reached' && said.length === 2, `and why it could not look: ${said.join()}`);
    await until(() => more().querySelector<HTMLElement>('.slate-refresh.is-failed')?.title === 'GitHub could not be reached', 'which stays on the button');
  }
  finally { window.removeEventListener('shifting:said', hear); task.dispose(); }
}

async function answerCounts(): Promise<void> {
  const task = await liveTask();
  try {
    task.begin(running(), 'Compare the two plans');
    task.ask('question', QUESTION)();
    // The list of open requests has not been read yet, and the log already says that this one is open.
    let read = (): void => {};
    const list = task.bridge.readAgentPendingApprovals;
    task.bridge.readAgentPendingApprovals = async (...of) => { await new Promise<void>(resolve => { read = resolve; }); return list(...of); };
    await task.open();
    const card = () => element('.agt-ask', task.host), own = () => element<HTMLTextAreaElement>('textarea', card()), label = 'Send answer: Which limit?';
    own().focus();
    changeInput(own(), 'The smaller one');
    task.bridge.readAgentPendingApprovals = list;
    read();
    await settle();
    const field = own();
    task.append('assistant_message', { text: 'The tests beside it finished.', messageKind: 'COMMENTARY', phase: 'FINAL' });
    await task.tell();
    await until(() => task.host.textContent?.includes('The tests beside it finished.') === true, 'The agent should work on');
    assert(own() === field && field.value === 'The smaller one' && document.activeElement === field, 'Another step of the agent should not touch a half-written answer');

    const answer = task.hold('resolveAgentApproval'), height = card().getBoundingClientRect().height;
    await press(button(label, card()));
    await press(button(label, card()));
    assert(answer.calls.length === 1 && button(label, card()).getAttribute('aria-busy') === 'true' && button('Dismiss question: Which limit?', card()).disabled, 'The pressed button should wait and take no second press');
    assert(field.closest('[inert]') !== null && field.value === 'The smaller one' && Math.abs(card().getBoundingClientRect().height - height) <= 1, 'The card should keep its size and its words while it waits');
    await answer.refuse('The task did not reply in time');
    const failed = element('.agt-appr__failed', card());
    assert(failed.textContent === 'Not sent. The task did not reply in time' && failed.parentElement?.contains(button(label, card())) === true, 'The reason should stand beside the buttons');
    assert(field.closest('[inert]') === null && field.value === 'The smaller one' && !button('Dismiss question: Which limit?', card()).disabled, 'The words should still be there to send again');

    await press(button(label, card()));
    assert(task.host.querySelector('.agt-appr__failed') === null, 'A new try should take the old reason away');
    await answer.answer();
    const line = () => element('.agt-appr-done', task.host), closing = element('.agt-settle.is-closing > .agt-settle__card', task.host);
    assert(line().textContent === 'Answered —Which limit?' && closing.inert, `The line should be there with the reply: ${line().textContent}`);
    assert(element('.agt-turn__head', task.host).textContent?.includes('Working') === true && document.activeElement === task.box(), 'The turn should go on, and the keyboard should be in the box');
    const [motion] = closing.getAnimations();
    motion.pause();
    motion.currentTime = 200;
    assert(closing.getBoundingClientRect().height < height / 2, 'The room of the card should close over a moment');
    motion.finish();
    await until(() => task.host.querySelector('.agt-settle__card') === null, 'Only the line should be left');
    task.append('approval_resolved', { approvalId: 'question', outcome: 'ALLOWED', forTask: false });
    const kept = line();
    await task.tell();
    await until(() => line() === kept && kept.textContent === 'Answered —Which limit?', 'What the log says afterwards should change nothing');
  }
  finally { task.dispose(); }
}

async function lateAnswerGoesToTheBox(): Promise<void> {
  const task = await liveTask(), elsewhere = document.createElement('input');
  document.body.append(elsewhere);
  await inFront(true);
  try {
    task.begin(running(), 'Compare the two plans');
    await task.open();
    /** Writes an answer until the time to give it is over, with the keyboard in the field given. */
    const runsOut = async (approvalId: string, words: string, keyboard: () => HTMLElement) => {
      task.ask(approvalId, QUESTION)();
      await task.tell();
      await until(() => task.host.querySelector('.agt-settle:not(.is-closing) textarea') !== null, 'The question should come');
      changeInput(element<HTMLTextAreaElement>('.agt-settle:not(.is-closing) textarea', task.host), words);
      keyboard().focus();
      const had = task.host.querySelectorAll('.agt-appr-done').length;
      task.append('approval_resolved', { approvalId, outcome: 'EXPIRED', forTask: false });
      await task.tell();
      await until(() => task.host.querySelectorAll('.agt-appr-done').length === had + 1, 'It should end');
      await settle();
    };
    await runsOut('first', 'The smaller one', () => element('.agt-settle:not(.is-closing) textarea', task.host));
    assert(task.box().value === 'The smaller one' && document.activeElement === task.box(), `The words and the keyboard should go on in the box: "${task.box().value}", ${document.activeElement?.tagName}`);
    await runsOut('second', 'And say why', () => elsewhere);
    assert(task.box().value === 'The smaller one\n\nAnd say why' && document.activeElement === elsewhere, 'Someone who writes somewhere else should keep the keyboard');
  }
  finally {
    await inFront(false);
    elsewhere.remove();
    task.dispose();
  }
}

async function comesBackAsItWasLeft(): Promise<void> {
  const task = await readingBack();
  try {
    task.ask('question', QUESTION)();
    await task.tell();
    const own = () => element<HTMLTextAreaElement>('.agt-ask textarea', task.host);
    await until(() => task.host.querySelector('.agt-ask') !== null, 'The question should come');
    const field = own();
    changeInput(field, 'The smaller one');
    await settle();
    // Another page is on screen, and the requests are slow to be read when this one is back.
    task.render(false);
    await settle();
    const list = task.bridge.readAgentPendingApprovals;
    let read = (): void => {};
    task.bridge.readAgentPendingApprovals = async (...of) => { await new Promise<void>(resolve => { read = resolve; }); return list(...of); };
    task.render();
    await settle();
    assert(own() === field && field.value === 'The smaller one' && task.host.querySelector('.agt-appr-done') === null, 'A page that is back should show its question as it was left');
    task.bridge.readAgentPendingApprovals = list;
    read();
    await settle();
    assert(own() === field && field.value === 'The smaller one', 'So it should once the requests were read again');

    // Closed for good and opened anew, the answer still goes on where it was left, and so does a message.
    changeInput(task.box(), 'Then measure both');
    await settle();
    task.close();
    await task.open();
    await until(() => own().value === 'The smaller one', 'A half-written answer should outlive its page');
    assert(task.box().value === 'Then measure both', `and so should a half-written message, not ${task.box().value}`);
    changeInput(task.box(), '');
    await settle();
    task.close();
    await task.open();
    assert(task.box().value === '', 'One that was taken out again should not come back');
    await until(() => own().value === 'The smaller one', 'The answer waits all the same');

    const log = element('.agt-transcript', task.host);
    for (let turn = 0; log.scrollHeight - log.scrollTop - log.clientHeight < 400 && turn < 6; turn++) await wheel(log, -300);
    const stood = log.scrollTop;
    task.render(false);
    await settle();
    task.render();
    await settle();
    task.append('assistant_message', { text: 'A line that came meanwhile.', messageKind: 'COMMENTARY', phase: 'FINAL' });
    await task.tell();
    assert(Math.abs(log.scrollTop - stood) <= 1 && element('.agt-latest', task.host).classList.contains('is-shown'), `A reader should find the place they left, not one ${log.scrollTop - stood}px off`);
  }
  finally { task.dispose(); }
}

async function questionShowsFromItsTop(): Promise<void> {
  const task = await readingBack();
  try {
    const log = task.log, fromTop = () => element('.agt-ask .slate-dreq-q', task.host).getBoundingClientRect().top - log.getBoundingClientRect().top;
    task.host.style.height = '420px';
    await settle();
    task.ask('question', QUESTION)();
    await task.tell();
    await until(() => task.host.querySelector('.agt-ask') !== null, 'The question should come');
    assert(!task.atEnd() && fromTop() >= 16 && fromTop() <= 40, `A question that is taller than the view should show from its top, not from ${Math.round(fromTop())}px`);
    const stood = fromTop(), step = async (text: string) => {
      task.append('approval_requested', { ...REQUEST, approvalId: text, title: text });
      task.append('approval_resolved', { approvalId: text, outcome: 'ALLOWED', forTask: false });
      await task.tell();
      await until(() => log.textContent?.includes('Allowed once') === true, 'The agent should work on');
      await settle();
    };
    await step('one');
    assert(Math.abs(fromTop() - stood) <= 1, 'What the agent does meanwhile should not push the question off');
    // On the way down to its answer nothing pulls the reader back up.
    for (let turn = 0; !task.atEnd() && turn < 10; turn++) await wheel(log, 200);
    await until(() => task.atEnd() && !task.shown(), 'The end of the question should be reached');
    const top = fromTop();
    await step('two');
    assert(Math.abs(fromTop() - top) <= 1, `The reader should stay with the answer, not ${Math.round(fromTop() - top)}px off`);

    // One that fits is on screen whole, and what stands just above it starts as one closed line.
    task.host.style.height = '640px';
    await until(() => task.atEnd() && fromTop() >= 16, 'A question that fits should be on screen whole');
    const context = button('Latest steps', task.host), line = context.getBoundingClientRect().top;
    assert(context.getAttribute('aria-expanded') === 'false' && task.host.querySelector('.slate-qctx-entries') === null, 'The context should be closed');
    context.click();
    await settle();
    // Everything the task did, and last what the agent said before it asked.
    const entries = element('.slate-qctx-entries', task.host), last = element('[data-part="last"]', task.host);
    assert(entries.children.length >= 40 && task.host.querySelector('.slate-tl-pill') === null, `Opened, the line should hold all of it: ${entries.children.length}`);
    assert(entries.textContent?.includes('Line 38 of the first plan.') === true && !entries.textContent.includes('Line 39 of the first plan.'), 'The last message stands under the steps, not among them too');
    assert(last.textContent?.includes('Line 39 of the first plan.') === true && entries.compareDocumentPosition(last) === Node.DOCUMENT_POSITION_FOLLOWING, 'The last message should follow the steps');
    assert(Math.abs(context.getBoundingClientRect().top - line) <= 1, 'The line should stay where it was pressed');

    // In a narrow page a long name in it goes on in the next line instead of past the edge.
    task.host.style.width = '360px';
    task.ask('long', { ...QUESTION, detail: QUESTION.detail?.replace('Which limit?', `Which limit of ${'PriorityLane'.repeat(8)}?`).replace('The larger one', 'PriorityLane'.repeat(8)) })();
    await task.tell();
    await until(() => task.host.querySelectorAll('.agt-ask').length === 2, 'The second question should come');
    assert(log.scrollWidth <= log.clientWidth, `Nothing should stand past the edge: ${log.scrollWidth} in ${log.clientWidth}`);
  }
  finally { task.dispose(); }
}

async function writeIsAnsweredLikeTheRest(): Promise<void> {
  const task = await liveTask();
  try {
    task.begin(running(), 'Tell them that it works');
    task.ask('write', { title: 'Write in Slack', detail: 'ana in #uploads · Demo\n\nIt works with 20 MB now.', approvalKind: 'TOOL' })();
    await task.open();
    const card = () => element('.write-card', task.host), answer = task.hold('resolveAgentApproval'), post = button('Post message', card()), { width } = post.getBoundingClientRect();
    await press(post);
    await press(post);
    assert(answer.calls.length === 1 && post.getAttribute('aria-busy') === 'true' && !post.disabled && post.getBoundingClientRect().width === width && button('Not now', card()).disabled,
      'The pressed button should wait in its place, with the other one off');
    await answer.refuse('The task did not reply in time');
    assert(element('.agt-appr__failed', card()).textContent === 'Not sent. The task did not reply in time' && !button('Not now', card()).disabled, 'The reason should stand on the card');
    await press(post);
    await answer.answer();
    const line = element('.agt-appr-done', task.host), said = element('[title]', line);
    assert(line.textContent === 'Allowed once —Tell ana in #uploads · Demo' && !said.matches('.agt-mono') && said.title.endsWith('It works with 20 MB now.'), `The line should read like the card: ${line.outerHTML}`);
    await until(() => task.host.querySelector('.agt-settle__card') === null, 'The card should close over its line');
  }
  finally { task.dispose(); }
}

async function denialIsNoFailure(): Promise<void> {
  const task = await liveTask();
  try {
    task.begin(running(), 'Compare the two plans');
    task.ask('command')();
    await task.open();
    const answer = task.hold('resolveAgentApproval'), box = task.box();
    await press(button('Deny: Allow a command', task.host));
    assert(['Allow once: Allow a command'].every(name => button(name, task.host).disabled), 'Nothing else should be pressed meanwhile');
    // Someone who goes on writing keeps the keyboard where it is.
    changeInput(box, 'And');
    box.focus();
    box.setSelectionRange(1, 1);
    await reduceMotion(true);
    await answer.answer();
    const line = element('.agt-appr-done', task.host);
    assert(line.textContent === 'Denied —mvn test' && line.querySelector('.is-failed') === null, `A denial is the user's own choice: ${line.textContent}`);
    assert(document.activeElement === box && box.selectionStart === 1, 'The caret should stay in the words');
    await until(() => task.host.querySelector('.agt-settle__card') === null, 'Without motion the card should go as well');

    // Settled somewhere else while the page looked on: the refusal says so, and the log has the last word.
    task.ask('second', { title: 'Allow a second command' })();
    await task.tell();
    await until(() => task.host.querySelector('[aria-label="Allow once: Allow a second command"]') !== null, 'The second request should show');
    await press(button('Allow once: Allow a second command', task.host));
    const list = task.bridge.readAgentPendingApprovals;
    task.bridge.readAgentPendingApprovals = async () => [];
    await answer.refuse('Approval was already resolved differently');
    const last = () => [...task.host.querySelectorAll('.agt-appr-done')].at(-1)?.textContent;
    await until(() => last() === 'Settled —mvn testNot sent. Approval was already resolved differently', `The reason should stay until the log says how it ended: ${last()}`);
    task.bridge.readAgentPendingApprovals = list;
    task.append('approval_resolved', { approvalId: 'second', outcome: 'DENIED', forTask: false });
    await task.tell();
    await until(() => last() === 'Denied —mvn test', 'It should end as it was decided there');
  }
  finally { await reduceMotion(false); task.dispose(); }
}

export async function run(): Promise<{ name: string; error?: string }[]> {
  return runScenarios([
    ['lets the user watch and take over a local browser beside a task', testBrowserBesideTask],
    ['keeps the keyboard in the box after Send and gives refused words back', sendKeepsTheKeyboard],
    ['leads from the start of a task into its box, writing on', startLeadsIntoTheBox],
    ['shows a steer in its turn at the click and gives a refused one back', steerGoesAtTheClick],
    ['shows a message to run next in the queue at the click', runNextGoesAtTheClick],
    ['takes a queued message away at the click and brings it back', removedMessageComesBack],
    ['sends nothing with the second Return on a message that waits', queueSendsNothingTwice],
    ['lets each removal answer for itself, and keeps what Undo brings back for the next page', removalsStandAlone],
    ['has the same words in every page of a task, and sends them once', everyPageHasTheSameWords],
    ['makes no second message of one whose answer was lost, and loses no words over it', lostAnswerIsNoSecondMessage],
    ['keeps a message on its way in sight when its page was left', leftWhileItIsSent],
    ['stays silent over a hiccup and offers a way on once it has given up', hiccupsStaySilent],
    ['closes the room under a sent message at once under Reduce Motion', sendClosesItsRoomAtOnceUnderReduceMotion],
    ['starts the next turn without an alarm between the two', nextTurnStartsWithoutAnAlarm],
    ['leads back to the end from further up, and stops on the way at a turn of the wheel', latestLeadsBack],
    ['says that the agent asks to someone who reads further up', latestSaysThatTheAgentAsks],
    ['keeps an opened step in front of the reader', openedStepStays],
    ['keeps a box in the log in front of someone who writes in it', wordsInTheLogStay],
    ['folds a finished turn softly, and never under a reader', turnFoldsSoftly],
    ['folds the part of a turn a steer ends softly, and never under a reader', steerEndsAPartSoftly],
    ['lets what the agent got come in under the message without a jump', whatTheAgentGotArrives],
    ['opens the rest of what the agent got in front of the reader', whatTheAgentGotOpens],
    ['shows a turn that ended long ago as it is', oldTurnsAreSimplyThere],
    ['shows all that a turn ran with, also near the top', whatATurnRanWithIsSeen],
    ['says what came of looking for the pull request', lookingForItsPullRequestAnswers],
    ['keeps a half-written answer, sends it once and ends in one line', answerCounts],
    ['denies without red, and leaves a request settled elsewhere to the log', denialIsNoFailure],
    ['answers a card that asks to write as the user like every other one, and leaves a line that reads', writeIsAnsweredLikeTheRest],
    ['shows a question that is taller than the view from its top', questionShowsFromItsTop],
    ['gives the words of an answer to the box when its time runs out', lateAnswerGoesToTheBox],
    ['comes back as it was left, with its half-written answer and its place', comesBackAsItWasLeft],
    ['answers a press on Stop at once and ends in one gray line', stopShowsAtThePress],
  ]);
}
