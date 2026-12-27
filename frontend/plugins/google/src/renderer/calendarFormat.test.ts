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
import { expect, it } from 'vitest';
import type { GoogleEvent } from '../contracts';
import { when } from './calendarFormat';

const event = (start: string, end: string, allDay = false): GoogleEvent => ({ id: 'e', calendarId: 'c', title: 'Sync', start, end, allDay, myReply: null, mine: true });

it('says when an event is', () => {
  expect(when(event('2026-12-10', '2026-12-11', true))).toBe('Thu, Dec 10 · All day');
  expect(when(event('2026-12-07', '2026-12-12', true))).toBe('Mon, Dec 7 – Fri, Dec 11 · All day');
  expect(when(event(new Date(2026, 11, 10, 14).toISOString(), new Date(2026, 11, 10, 14, 45).toISOString()))).toBe('Thu, Dec 10 · 14:00–14:45');
  expect(when(event(new Date(2026, 11, 10, 22).toISOString(), new Date(2026, 11, 11, 1).toISOString()))).toBe('Thu, Dec 10, 22:00 – Fri, Dec 11, 01:00');
});
