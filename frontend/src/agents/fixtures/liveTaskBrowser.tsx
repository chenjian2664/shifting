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

import '../../css/tokens.css';
import '../../css/motion.css';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { assert, button, changeInput, element, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { AgentStreamMessage, AgentTurnDto, Bridge } from '../../types';
import AgentTaskScreen from '../AgentTaskScreen';
import AgentTasksView from '../AgentTasksView';
import { UNCONFIRMED_REQUEST } from '../contracts';
import type { AgentEventEnvelope } from '../events';
import type { AgentBridgePort } from '../model';
import { agentTurn, createPreviewBridge, previewTask } from './previewBridge';

declare global {
  interface Window {
    liveTask: {
      /** Presses the real mouse at a point, which moves the focus as a hand does. */
      press: (at: { x: number; y: number }) => Promise<void>;
      reduceMotion: (on: boolean) => Promise<void>;
    };
  }
}

const TASK = 'live-task', WORKSPACE = 'workspace-1', AT = '2026-09-06T16:03:00Z', ENDED = '2026-09-06T16:03:44Z';
const outside: Pick<Bridge, 'getLinkedWorkspaceWork' | 'getRelatedWorkspaceRequest' | 'getBackportChains'> = {
  getLinkedWorkspaceWork: async () => [], getRelatedWorkspaceRequest: async () => null, getBackportChains: async () => [],
};

/** A call that waits until the scenario answers it. */
type Held = { calls: unknown[][]; answer: (value?: unknown) => Promise<void>; refuse: (why: string) => Promise<void> };

const running = (id = 'now'): AgentTurnDto => agentTurn('RUNNING', { id, taskId: TASK, startedAt: AT });
const finished = (id = 'before'): AgentTurnDto => agentTurn('COMPLETED', { id, taskId: TASK, startedAt: AT, endedAt: ENDED });

/** One task on its real screen. The scenarios write its log and its records, and answer its calls when they like. */
async function liveTask(turns: AgentTurnDto[] = [running()]) {
  const bridge = createPreviewBridge(WORKSPACE);
  const events: AgentEventEnvelope[] = [];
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
    readAgentPendingApprovals: async () => [],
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
    host, bridge, dispose, append, tell,
    box: () => element<HTMLTextAreaElement>('[aria-label="Message the agent"]', host),
    /** A turn of the user's own words, with one line of the agent's. */
    begin(turn: AgentTurnDto, words: string): void {
      if (turns.length === 0 || current().id !== turn.id) turns.push(turn);
      append('user_message', { text: words, attachments: [], deliveryKind: 'TURN' });
      append('lifecycle', { phase: 'TURN_STARTED', message: 'Turn started' });
      append('assistant_message', { text: 'Reading the first plan.', messageKind: 'COMMENTARY', phase: 'FINAL' });
    },
    async open(): Promise<void> {
      flushSync(() => root.render(<AgentTaskScreen workspaceId={WORKSPACE} taskId={TASK} bridge={bridge} />));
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
    await press();
    await stop.answer(task.record({ cancellationRequestedAt: ENDED }));
    assert(button('Stopping…', task.host).disabled, 'The reply should change nothing on screen');
    task.record({ state: 'CANCELLED', endedAt: ENDED });
    task.append('lifecycle', { phase: 'TURN_COMPLETED', message: 'Turn cancelled: Cancelled by the user' });
    await task.tell();
    const line = () => task.host.querySelector<HTMLElement>('.agt-usage');
    await until(() => line() !== null, 'The turn should end');
    assert(line()?.textContent?.startsWith('Turn 1 stopped after 44s') === true && line()?.querySelector('.is-failed') === null, `A stop is no failure: ${line()?.textContent}`);
    assert(task.host.querySelector('.agt-error') === null, 'A stop needs no error line');
    // Its line arrives once, and is still from then on, also when the page is shown again.
    await until(() => line()?.getAnimations().length === 0 && line()?.classList.contains('is-new') === false, 'The line should come to rest');
  }
  finally { task.dispose(); }
}

const bubbles = (host: HTMLElement, words: string): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('.agt-user__bubble')].filter(each => each.textContent?.includes(words));
const press = async (target: HTMLElement): Promise<void> => {
  const { left, top, width, height } = target.getBoundingClientRect();
  await window.liveTask.press({ x: Math.round(left + width / 2), y: Math.round(top + height / 2) });
  await settle();
};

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
      changeInput(box('Message the agent'), next);
      await settle();
      created();
      await until(() => host.querySelector('.agt-turn') !== null && document.activeElement === box('Message the agent'), `The keyboard should be in the box of the task that opens, not on ${document.activeElement?.tagName}`);
      assert(box('Message the agent').value === next && box('Message the agent').selectionStart === next.length, 'The next words should go on where they were');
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
    await until(() => bubbles(task.host, 'Steered into the running turn').length === 3, 'The log should have it after all');
    assert(String(box.value) === `${words} for both` && task.host.querySelector('.agt-notice') === null, `Changed words are another message, and nothing is being checked any more: ${box.value}`);
  }
  finally { task.dispose(); }
}

async function runNextGoesAtTheClick(): Promise<void> {
  const task = await liveTask();
  try {
    task.begin(running(), 'Compare the two plans');
    await task.open();
    const box = task.box(), rows = () => [...task.host.querySelectorAll<HTMLElement>('.agt-queue__row')], words = 'Then write it down';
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
    assert((queue.calls[0][0] as { idempotencyKey: string }).idempotencyKey === (queue.calls[1][0] as { idempotencyKey: string }).idempotencyKey, 'A retry of the same words is the same message');
  }
  finally { task.dispose(); }
}

async function sendClosesItsRoomAtOnceUnderReduceMotion(): Promise<void> {
  const task = await liveTask([finished()]);
  try {
    await window.liveTask.reduceMotion(true);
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
  finally { await window.liveTask.reduceMotion(false); task.dispose(); }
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

export async function run(): Promise<{ name: string; error?: string }[]> {
  return runScenarios([
    ['keeps the keyboard in the box after Send and gives refused words back', sendKeepsTheKeyboard],
    ['leads from the start of a task into its box, writing on', startLeadsIntoTheBox],
    ['shows a steer in its turn at the click and gives a refused one back', steerGoesAtTheClick],
    ['shows a message to run next in the queue at the click', runNextGoesAtTheClick],
    ['closes the room under a sent message at once under Reduce Motion', sendClosesItsRoomAtOnceUnderReduceMotion],
    ['starts the next turn without an alarm between the two', nextTurnStartsWithoutAnAlarm],
    ['answers a press on Stop at once and ends in one gray line', stopShowsAtThePress],
  ]);
}
