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
import { flushSync } from 'react-dom';
import { assert, button, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { AgentStreamMessage, AgentTurnDto, Bridge } from '../../types';
import AgentTaskScreen from '../AgentTaskScreen';
import type { AgentEventEnvelope } from '../events';
import type { AgentBridgePort } from '../model';
import { agentTurn, createPreviewBridge, previewTask } from './previewBridge';

const TASK = 'live-task', WORKSPACE = 'workspace-1', AT = '2026-09-06T16:03:00Z', ENDED = '2026-09-06T16:03:44Z';
const outside: Pick<Bridge, 'getLinkedWorkspaceWork' | 'getRelatedWorkspaceRequest' | 'getBackportChains'> = {
  getLinkedWorkspaceWork: async () => [], getRelatedWorkspaceRequest: async () => null, getBackportChains: async () => [],
};

/** A call that waits until the scenario answers it. */
type Held = { calls: unknown[][]; answer: (value?: unknown) => Promise<void>; refuse: (why: string) => Promise<void> };

/** One task on its real screen. The scenarios write its log and its records, and answer its calls when they like. */
async function liveTask(turns: AgentTurnDto[] = [agentTurn('RUNNING', { id: 'now', taskId: TASK, startedAt: AT })]) {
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
    task.append('user_message', { text: 'Compare the two plans', attachments: [], deliveryKind: 'TURN' });
    task.append('lifecycle', { phase: 'TURN_STARTED', message: 'Turn started' });
    task.append('assistant_message', { text: 'Reading the first plan.', messageKind: 'COMMENTARY', phase: 'FINAL' });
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

export async function run(): Promise<{ name: string; error?: string }[]> {
  return runScenarios([
    ['answers a press on Stop at once and ends in one gray line', stopShowsAtThePress],
  ]);
}
