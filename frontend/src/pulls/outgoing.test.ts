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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Outgoing, send, unconfirmedComments, unsentCount } from './outgoing';
import { wordsOf } from './ReviewDrafts';

const viewer = { login: 'jordan', avatarUrl: null };
let number = 0;
/** What the window said. */
const told: string[] = [];
beforeEach(() => {
  number++;
  told.length = 0;
  vi.stubGlobal('window', { dispatchEvent: ({ detail }: CustomEvent<string>) => told.push(detail) });
});
afterEach(() => { vi.unstubAllGlobals(); });
const page = () => ({ id: 1, number });
const list = () => (wordsOf(page()).read('outgoing') ?? []) as Outgoing[];
const said = (remoteId: number, body: string, actor = 'jordan') => ({ remoteId, actor, body });
const words = (body: string, there: ReturnType<typeof said>[] = []) => ({ to: { kind: 'comment' as const }, body, viewer, there });

describe('sending words', () => {
  it('sends them one after the other, however long each takes', async () => {
    const order: string[] = [];
    const first = Promise.withResolvers<void>();
    const one = send(page(), words('One'), { post: async () => { order.push('one goes'); await first.promise; order.push('one is there'); } });
    const two = send(page(), words('Two'), { post: async () => { order.push('two goes'); } });
    await Promise.resolve();
    expect(list().map(each => each.state)).toEqual(['sending', 'sending']);
    first.resolve();

    expect(await Promise.all([one, two])).toEqual([true, true]);
    expect(order).toEqual(['one goes', 'one is there', 'two goes']);
  });

  it('keeps words that were not taken, with the reason, and goes on with the next', async () => {
    const taken = await Promise.all([
      send(page(), words('One'), { post: async () => { throw new Error('GitHub did not answer in time.'); } }),
      send(page(), words('Two'), { post: async () => {} }),
    ]);

    expect(taken).toEqual([false, true]);
    expect(list().map(({ body, state, error }) => ({ body, state, error }))).toEqual([
      { body: 'One', state: 'failed', error: 'GitHub did not answer in time.' }, { body: 'Two', state: 'sent', error: null }]);
    expect(unconfirmedComments(page())).toEqual(['One']);
    // They stand on no page here, which could say it.
    expect(told).toEqual([`Couldn’t send your comment on #${number}. GitHub did not answer in time.`]);
    const waiting = unsentCount();
    list()[0].drop();
    expect(unsentCount()).toBe(waiting - 1);
  });

  it('says of words that stand there by then that they arrived, however late the host fails to answer', async () => {
    const answer = Promise.withResolvers<void>(), post = vi.fn(() => answer.promise);
    const sent = send(page(), words('Done'), { post });
    await vi.waitFor(() => expect(post).toHaveBeenCalled());
    list()[0].drop(41);
    answer.reject(new Error('GitHub did not answer in time.'));

    expect(await sent).toBe(true);
    expect(told).toEqual([]);
  });

  it('looks whether the host has them before it sends them again', async () => {
    const post = vi.fn(async () => { throw new Error('GitHub did not answer in time.'); });
    const look = vi.fn(async () => [said(1, 'Done'), said(2, 'Done\r\n'), said(3, 'Done', 'dana-park')]);
    await send(page(), words('Done', [said(1, 'Done')]), { post, look });
    list()[0].again();
    expect(list()[0]).toMatchObject({ state: 'sending', error: null });
    await vi.waitFor(() => expect(list()[0].state).toBe('sent'));

    expect(post).toHaveBeenCalledTimes(1);
    expect(look).toHaveBeenCalledTimes(1);
  });

  it('sends them again when the host has only what it had, or somebody else’s', async () => {
    let fails = true;
    const post = vi.fn(async () => { if (fails) throw new Error('GitHub did not answer in time.'); });
    await send(page(), words('Done', [said(1, 'Done')]), { post, look: async () => [said(1, 'Done'), said(3, 'Done', 'dana-park')] });
    fails = false;
    list()[0].again();
    await vi.waitFor(() => expect(list()[0].state).toBe('sent'));

    expect(post).toHaveBeenCalledTimes(2);
  });

  it('never sends them again when it cannot look', async () => {
    const post = vi.fn(async () => { throw new Error('GitHub did not answer in time.'); });
    await send(page(), words('Done'), { post, look: async () => { throw new Error('You are offline.'); } });
    list()[0].again();
    await vi.waitFor(() => expect(list()[0]).toMatchObject({ state: 'failed', error: 'You are offline.' }));

    expect(post).toHaveBeenCalledTimes(1);
  });

  it('leaves the page to words that their own box still holds, with what went wrong', async () => {
    const review = send(page(), { ...words('Looks good'), to: { kind: 'review', state: 'APPROVED' } }, { held: true, post: async () => { throw new Error('The pull request was closed.'); } });
    expect(list().map(each => each.state)).toEqual(['sending']);

    await expect(review).rejects.toThrow('The pull request was closed.');
    expect(list()).toEqual([]);
    expect(await send(page(), words('Next'), { post: async () => {} })).toBe(true);
  });

  it('waits for no comment after a command, which may leave none', async () => {
    const command = send(page(), words('/label ~bug'), { post: async () => {} });
    expect(list().map(each => each.state)).toEqual(['sending']);
    expect(await command).toBe(true);

    expect(list()).toEqual([]);
  });

  it('takes one comment of the host’s for one of two in the same words', async () => {
    await Promise.all([send(page(), words('+1'), { post: async () => {} }), send(page(), words('+1'), { post: async () => {} })]);
    list()[0].drop(41);

    expect(list()).toHaveLength(1);
    expect(list()[0].known.has(41)).toBe(true);
  });
});
