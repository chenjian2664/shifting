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
import { afterEach, expect, it, vi } from 'vitest';
import type { JiraBridge } from '../contracts';
import { JiraTicketStore } from './ticketStore';

afterEach(() => { vi.useRealTimers(); });

it('tells each time the viewer opens a ticket, and marks what was new when their look began', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const at = { connectionId: 'account', cloudId: 'cloud', issueId: '7' };
  let looked = '2026-12-20T09:00:00.000Z';
  const markJiraSeen = vi.fn(async () => {
    const lookedAt = looked;
    looked = new Date().toISOString();
    return [{ issueId: '7', lookedAt, changes: [] }];
  });
  const store = new JiraTicketStore({ markJiraSeen } as Partial<JiraBridge> as JiraBridge, () => {});
  const open = async (time: string) => {
    vi.setSystemTime(new Date(`2026-12-24T${time}:00.000Z`));
    await store.look(at);
    return store.state(at).lookedAt;
  };

  expect(await open('10:00')).toBe('2026-12-20T09:00:00.000Z');
  // The page of the ticket that the list just showed.
  expect(await open('10:20')).toBe('2026-12-20T09:00:00.000Z');
  expect(looked).toBe('2026-12-24T10:20:00.000Z');
  expect(await open('11:00')).toBe('2026-12-24T10:20:00.000Z');
  expect(markJiraSeen).toHaveBeenCalledTimes(3);
});
