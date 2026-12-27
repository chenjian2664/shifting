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
import { describe, expect, it } from 'vitest';
import type { CalendarDayDto, CalendarFinishedDto, CalendarMeetingDto, MedalsDto, ReminderDto } from '../types';
import type { CalendarData } from './model';
import { leadOf, medalDays, monthStops } from './timeline';

const row = (kind: CalendarFinishedDto['kind'], title: string, extra: Partial<CalendarFinishedDto> = {}): CalendarFinishedDto => ({
  kind, title, subject: null, repository: null, workspaceId: null, author: null, additions: null, deletions: null, comments: 0, changedLines: null, agent: null, minutes: null, at: null, ...extra,
});
const day = (date: string, finished: CalendarFinishedDto[]): [string, CalendarDayDto] => [date, { day: date, old: false, finished, events: [], recap: null, commits: 0, commitsIn: {}, tasksStarted: 0 }];
const earned = (area: string, at: string, subject = 'owner/repo#12') => ({ area, at, subject, title: null, target: null });
const MEDALS: MedalsDto = { seen: '2026-12-01T00:00:00Z', stories: {}, medals: [
  { kind: 'contrib', earned: [earned('owner/repo:guides', '2026-12-14T09:00:00'), earned('owner/repo:reader', '2026-12-22T09:00:00')] },
  { kind: 'story', earned: [earned('owner/repo:reader', '2026-12-22T18:00:00')] },
  { kind: 'merge', earned: [earned('owner/repo:reader', '2026-12-10T09:00:00')] },
] };

describe('the calendar as a timeline', () => {
  it('tells a day by the user’s own biggest merged change, then by what comes next', () => {
    const rows = [row('approved', 'review', { additions: 900 }), row('merged', 'theirs', { author: 'sam', additions: 800 }), row('merged', 'small', { author: 'You', additions: 5 }),
      row('merged', 'big', { author: 'you', additions: 60 }), row('opened', 'opened', { additions: 700 }), row('task', 'task')];
    expect(leadOf(rows, 'you')?.title).toBe('big');
    expect(leadOf(rows.filter(each => each.author === null || each.author === 'sam'), 'you')?.title).toBe('opened');
    expect(leadOf([row('lesson', 'lesson'), row('task', 'task')], 'you')?.title).toBe('task');
    expect(leadOf([], 'you')).toBeNull();
  });

  it('puts levels and stories on the day they were earned, and leaves firsts to Growth', () => {
    expect([...medalDays(MEDALS)]).toEqual([
      ['2026-12-14', [{ kind: 'contrib', where: 'guides' }]],
      ['2026-12-22', [{ kind: 'contrib', where: 'reader' }, { kind: 'story', where: 'repo#12' }]],
    ]);
    expect(medalDays(null).size).toBe(0);
  });

  it('stops at the days that say something, today always, and names each stretch once', () => {
    const data: CalendarData = { known: true, failed: false, today: '2026-12-24', dated: new Map(), agenda: null, viewer: 'you', closedHere: new Set(), plan: { from: 9, starts: new Map() },
      days: new Map([day('2026-11-30', [row('merged', 'before')]), day('2026-12-02', [row('merged', 'a')]), day('2026-12-15', [row('merged', 'b')]), day('2026-12-16', []),
        day('2026-12-21', [row('opened', 'c')]), day('2026-12-24', [])]) };
    const meeting: CalendarMeetingDto = { calendarKey: 'a|c', color: 'blue', profile: 'a', calendarId: 'c', id: 'm', title: 'Q1 planning', start: '2026-12-29T10:00:00', end: '2026-12-29T11:00:00',
      allDay: false, declined: false, invited: false, mine: true };
    const reminder: ReminderDto = { id: 'r', title: 'Renew', note: '', link: null, at: '2026-12-30T09:00:00', alarmMinutes: 0, repeat: 'NEVER', notifyMac: true, notifyPhone: false, snoozedUntil: null, doneAt: null };
    const stops = (opened: string | null, showWork = true) => monthStops({ cursor: '2026-12-24', data, meetings: [meeting], reminders: [reminder], showWork, medals: medalDays(MEDALS), opened })
      .map(stop => [stop.day.slice(8), stop.stretch, stop.finished.length, stop.medals.length, stop.meetings]);
    expect(stops(null)).toEqual([
      ['02', 'Nov 30 – Dec 6', 1, 0, 0], ['14', 'Last week', 0, 1, 0], ['15', null, 1, 0, 0], ['21', 'This week', 1, 0, 0], ['22', null, 0, 2, 0], ['24', null, 0, 0, 0],
      ['29', 'Later this month', 0, 0, 1], ['30', null, 0, 0, 0]]);
    // A quiet day has a stop once the user asks for it.
    expect(stops('2026-12-16').map(stop => stop[0])).toContain('16');
    // With My work hidden only today and the dated days stay.
    expect(stops(null, false).map(stop => stop[0])).toEqual(['24', '29', '30']);
  });
});
