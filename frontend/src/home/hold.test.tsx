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
import { GitMerge } from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HOLD_MS, Stopped, forgetHolds, hold, undo, useHolds, type Held, type HeldRun } from './hold';

const WORDS = { pending: 'Merging', done: 'Merge requested', icon: GitMerge };
const SUBJECT = { verdict: 'Keep sessions signed in', itemKey: 'repository#42', by: 'My work' };

/** What waits, as any part of the window reads it. */
function holds(): readonly Held[] {
  let found: readonly Held[] = [];
  const Read = () => { found = useHolds(); return null; };
  renderToStaticMarkup(<Read />);
  return found;
}

const phase = () => holds().map(held => held.phase).join();
const merge = (run: HeldRun) => hold('work:pr:42', WORDS, SUBJECT, run);

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('window', new EventTarget()); forgetHolds(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('waits its five seconds, then runs once and says what it did', async () => {
  const run = vi.fn(async () => 'Merged');
  merge(run);
  await vi.advanceTimersByTimeAsync(HOLD_MS - 1);
  expect([phase(), run.mock.calls.length]).toEqual(['held', 0]);
  await vi.advanceTimersByTimeAsync(1);
  expect([phase(), run.mock.calls.length, holds()[0].done]).toEqual(['done', 1, 'Merged']);
  await vi.advanceTimersByTimeAsync(10 * HOLD_MS);
  expect(run).toHaveBeenCalledTimes(1);
});

it('takes no second request for what waits or runs already', async () => {
  let finish = () => {};
  const first = vi.fn(() => new Promise<void>(done => { finish = done; })), second = vi.fn(async () => {});
  merge(first);
  merge(second);
  await vi.advanceTimersByTimeAsync(HOLD_MS);
  expect(phase()).toBe('running');
  merge(second);
  finish();
  await vi.advanceTimersByTimeAsync(2 * HOLD_MS);
  expect([phase(), first.mock.calls.length, second.mock.calls.length]).toEqual(['done', 1, 0]);
});

it('does nothing at all once it is taken back', async () => {
  const run = vi.fn(async () => {});
  merge(run);
  await vi.advanceTimersByTimeAsync(HOLD_MS - 1);
  undo('work:pr:42');
  await vi.advanceTimersByTimeAsync(HOLD_MS);
  expect([holds().length, run.mock.calls.length]).toEqual([0, 0]);
});

it('takes the second press of a double click for the button it came from, not for Undo', async () => {
  const run = vi.fn(async () => {});
  merge(run);
  await vi.advanceTimersByTimeAsync(160);
  undo('work:pr:42');
  expect(phase()).toBe('held');
  await vi.advanceTimersByTimeAsync(240);
  undo('work:pr:42');
  expect(phase()).toBe('');
});

it('takes the second press of a double click, and a key held on, for what stood there before', async () => {
  const send = (type: string, more: object) => { const event = Object.assign(new Event(type, { cancelable: true }), more); window.dispatchEvent(event); return event.defaultPrevented; };
  const click = (detail: number) => send('click', { detail }), key = (repeat: boolean) => send('keydown', { repeat });
  merge(async () => {});
  expect([key(true), key(true), key(false), key(true)]).toEqual([true, true, false, false]);
  await vi.advanceTimersByTimeAsync(400);
  undo('work:pr:42');
  expect([click(2), click(3), click(1), key(true), key(false), key(true)]).toEqual([true, true, false, true, false, false]);
  await vi.advanceTimersByTimeAsync(400);
  expect(click(2)).toBe(false);
});

it('keeps why it failed, and whether it stopped itself before it did anything', async () => {
  merge(async () => { throw new Error('Branch protection changed'); });
  hold('question:1', { ...WORDS, pending: 'Sending' }, SUBJECT, async () => { throw new Stopped('Its pull request moved. Nothing was sent.'); });
  await vi.advanceTimersByTimeAsync(HOLD_MS);
  expect(holds().map(({ phase, error, stopped }) => [phase, error, stopped])).toEqual([
    ['failed', 'Branch protection changed', false], ['failed', 'Its pull request moved. Nothing was sent.', true]]);
});
