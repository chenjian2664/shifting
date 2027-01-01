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
import { assert, button, changeInput, element, settle, until } from '../../fixtures/harness';
import type { GuideBridge } from '../../pulls/guide/contracts';
import { mountComposer } from './backportChainsBrowser';
import { liveTask } from './liveTaskBrowser';
import { agentTurn } from './previewBridge';

async function enter(box: HTMLTextAreaElement, text: string) {
  box.focus();
  changeInput(box, text);
  await settle();
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  await settle();
}

export async function run() {
  const task = await liveTask();
  const empty = { lesson: null, failure: null, running: null, version: 0 };
  const openings: Parameters<GuideBridge['startGuide']>[] = [];
  Object.assign(window.bridge, {
    getGuide: async () => empty,
    startGuide: async (...args) => { openings.push(args); return { ...empty, failure: 'Try again' }; },
  } satisfies Pick<GuideBridge, 'getGuide' | 'startGuide'>);
  try {
    const sends = ['queueAgentInput', 'steerAgentTurn', 'startAgentTurn'] as const;
    const held = sends.map(method => task.hold(method));
    task.begin(agentTurn('RUNNING', { id: 'now', taskId: 'live-task' }), 'Check cache invalidation');
    task.ask('cache-policy', { approvalKind: 'OTHER', scope: ['AskUserQuestion'], detail: JSON.stringify({
      questions: [{ question: 'Which policy?', options: [{ label: 'Write-through' }, { label: 'Write-back' }] }],
    }) })();
    await task.open();
    await enter(task.box(), '/lea');
    assert(task.box().value === '/learn ', 'Completing the command should leave room for a topic');
    await enter(task.box(), '/learn');
    const goal = element<HTMLTextAreaElement>('dialog [aria-label="Learning goal"]');
    assert(!openings.length, 'A bare command waits for a goal');
    await enter(goal, 'Trace a cache miss');
    await until(() => openings.length === 1, 'The task should open a lesson');
    const [subject, request] = openings[0];
    assert('taskId' in subject && subject.taskId === 'live-task' && subject.workspaceId === 'workspace-1', 'Keep the running task');
    assert(request.action === 'open' && request.question === 'Trace a cache miss' && request.context?.includes('Check cache invalidation'), 'Pass the visible exchange to Learn');
    assert(request.context?.includes('Which policy?') && request.context.includes('Write-through'), 'Include the open decision and its choices');
    assert(held.every(call => !call.calls.length), 'A lesson must not send, steer or queue');
    button('Back to task').click();
    await settle();
    assert(task.box().value === '/learn', 'A lesson that failed to open should keep the draft');
  } finally { task.dispose(); }

  const view = mountComposer('Home', 'workspace-1');
  try {
    const box = element<HTMLTextAreaElement>('[aria-label="Describe a task"]', view.host);
    await enter(box, '/lea');
    assert(box.value === '/learn ', 'Workspace slash suggestions should complete Learn');
    await enter(box, 'Teach me how the cache works');
    await until(() => openings.length === 2, 'Natural language should open a lesson from Home');
    const [subject, request] = openings[1];
    assert('topicId' in subject && subject.topicId && subject.workspaceId === 'workspace-1', 'Use a fresh topic in the current workspace');
    assert(request.action === 'open' && request.context?.includes('example/repository'), 'Keep repository context');
    assert(!view.sends.length && !view.asks.length, 'A lesson must not create a task or an Artifacts conversation');
  } finally { view.close(); }
  return 'ok';
}
