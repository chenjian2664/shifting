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
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentTaskDto } from '../types';
import { previewTask } from './fixtures/previewBridge';
import type { AgentBridgePort } from './model';
import PickedText from './PickedText';
import { deliverEarlyInput, startupSteps, type EarlyInput } from './StartingAgentTask';

const prepared = vi.hoisted(() => vi.fn());
vi.mock('./preparedInput', () => ({ prepareAgentInput: prepared }));
afterEach(() => { prepared.mockClear(); });

describe('startupSteps', () => {
  const labels = (phase: Parameters<typeof startupSteps>[0], images = 0) => startupSteps(phase, 'Codex', images).map(step => `${step.state} ${step.label}`);

  it('places every step around the reported one, with none current before the first report', () => {
    expect(labels('WORKTREE', 2)).toEqual(['completed Checking Codex', 'completed Getting the latest commits', 'in-progress Creating a branch and worktree',
      'pending Saving 2 pictures', 'pending Sending your message']);
    expect(labels(null)).toEqual(['pending Checking Codex', 'pending Getting the latest commits', 'pending Creating a branch and worktree', 'pending Sending your message']);
  });

  it('shows the repository sign-in only while the first message waits for it', () => {
    expect(labels('SIGN_IN').slice(-2)).toEqual(['in-progress Waiting for you to sign in', 'pending Sending your message']);
    expect(labels('SESSION').join('\n')).not.toContain('sign in');
  });
});

const said = (...words: string[]): EarlyInput['messages'] => words.map(each => ({ words: each, files: [] }));

describe('deliverEarlyInput', () => {
  const task = { ...previewTask('workspace-1', 'task-1'), mutationClaim: { kind: 'TURN' } } as AgentTaskDto;
  const deliver = async (input: EarlyInput, queue: (message: string) => void) => {
    const bridge = { getAgentTask: async () => task, queueAgentInput: async ({ message }: { message: string }) => queue(message) } as unknown as AgentBridgePort;
    await deliverEarlyInput(bridge, task, { input });
  };

  it('lines up each message in order behind the first turn and hands over the unfinished words', async () => {
    const queued: string[] = [];
    await deliver({ messages: said('Then run the tests', 'Then open a PR'), draft: ' And also ', files: [] }, message => queued.push(message));
    expect(queued).toEqual(['Then run the tests', 'Then open a PR']);
    expect(prepared.mock.calls).toEqual([['task-1', 'And also']]);
  });

  it('runs already queued instructions while a lesson is open and never hands the accepted goal to the task', async () => {
    const read = Promise.withResolvers<void>(), queued = Promise.withResolvers<string>();
    const typed = { input: { messages: said('Run tests'), draft: '/learn query plans', files: [] }, reading: read.promise };
    const bridge = { getAgentTask: async () => task, queueAgentInput: async ({ message }: { message: string }) => queued.resolve(message) } as unknown as AgentBridgePort;
    const delivery = deliverEarlyInput(bridge, task, typed);
    expect(await queued.promise).toBe('Run tests');
    typed.input.draft = '';
    read.resolve();
    await delivery;
    expect(prepared).not.toHaveBeenCalled();
  });

  it('keeps every message that could not be lined up in the task’s composer', async () => {
    const queued: string[] = [];
    await deliver({ messages: said('First', 'Second', 'Third'), draft: 'Typing', files: [] }, message => {
      if (message === 'Second') throw new Error('Refused');
      queued.push(message);
    });
    expect(queued).toEqual(['First']);
    expect(prepared.mock.calls).toEqual([['task-1', 'Second\n\nThird\n\nTyping']]);
  });

  it('loses none that wait when one is taken out while it is on its way', async () => {
    const typed: { input: EarlyInput } = { input: { messages: said('First', 'Second', 'Third', 'Third'), draft: '', files: [] } }, queued: string[] = [];
    const bridge = { getAgentTask: async () => task, queueAgentInput: async ({ message }: { message: string }) => {
      queued.push(message);
      if (message === 'First') typed.input = { ...typed.input, messages: typed.input.messages.slice(1) };
    } } as unknown as AgentBridgePort;
    await deliverEarlyInput(bridge, task, typed);
    expect(queued).toEqual(['First', 'Second', 'Third', 'Third']);
    expect(prepared).not.toHaveBeenCalled();
  });

  it('gives each message its own files, and hands those of the unfinished words to the composer', async () => {
    const file = (id: string) => ({ id, title: `${id}.png`, detail: '1 KB', picture: true });
    const calls: unknown[] = [];
    vi.stubGlobal('window', { bridge: { discardAgentDraftAttachments: async (ids: string[]) => { calls.push(['gone', ...ids]); } } });
    const bridge = { getAgentTask: async () => task,
      attachAgentDrafts: async (_task: string, _workspace: string, files: { id: string }[]) => ({ attachments: files.map(({ id }) => ({ id: `task-${id}` })), text: files[0].id === 'log' ? 'File line' : '' }),
      queueAgentInput: async ({ message, typed, attachments }: { message: string; typed: string; attachments?: string[] }) => {
        calls.push([message, typed, attachments]);
        if (message === 'Refused') throw new Error('Refused');
      } } as unknown as AgentBridgePort;
    await deliverEarlyInput(bridge, task, { input: { messages: [{ words: 'Like this', files: [file('shot')] }, { words: 'Read it', files: [file('log')] }, { words: 'Refused', files: [file('late')] }],
      draft: 'And', files: [file('last')] } });
    expect(calls).toEqual([['gone', 'shot'], ['Like this', 'Like this', ['task-shot']], ['gone', 'log'], ['Read it\n\nFile line', 'Read it', ['task-log']],
      ['gone', 'late'], ['Refused', 'Refused', ['task-late']], ['gone', 'last']]);
    expect(prepared.mock.calls).toEqual([['task-1', 'Refused\n\nAnd', [{ id: 'task-late' }, { id: 'task-last' }]]]);
    vi.unstubAllGlobals();
  });

  it('runs nothing behind a turn the user stopped', async () => {
    await deliverEarlyInput({} as AgentBridgePort, task, { input: { messages: said('Then run the tests'), draft: 'Typing', files: [] } }, false);
    expect(prepared.mock.calls).toEqual([['task-1', 'Then run the tests\n\nTyping']]);
  });

  it('leaves the task’s composer alone when nothing was typed', async () => {
    await deliver({ messages: [], draft: '  ', files: [] }, () => {});
    expect(prepared).not.toHaveBeenCalled();
  });
});

it('colors only the command a message opens with', () => {
  const html = (text: string) => renderToStaticMarkup(<PickedText text={text} />);
  expect(html('/contribute bug')).toBe('<span class="agt-compose__keyword">/contribute</span> bug');
  for (const text of ['Explain /contribute', '/contributed', '/usr/bin is full']) expect(html(text)).toBe(text);
});
