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
import type { CalendarDayDto, CalendarFinishedDto, CalendarMeetingDto, ReminderDto } from '../types';
import type { Dated } from './model';
import { HOUR, coversDay, dayCounts, dayHours, lean, moment, monthItems, nextMeeting, nextQuarter, placeDay, spanCounts, startsIn, workMarkers } from './day';

const meeting = (id: string, start: string, end: string, extra: Partial<CalendarMeetingDto> = {}): CalendarMeetingDto => ({
  calendarKey: 'a1|primary', color: 'blue', profile: 'p1', calendarId: 'primary', id, title: id, start, end, allDay: false, declined: false, invited: false, mine: true, ...extra,
});
const at = (time: string) => new Date(`2026-12-09T${time}:00`).toISOString();
const reminder = (title: string, time: string): ReminderDto => ({ id: title, title, note: '', link: null, at: new Date(time).toISOString(), alarmMinutes: 0, repeat: 'NEVER',
  notifyMac: true, notifyPhone: true, snoozedUntil: null, doneAt: null });

describe('the day grid', () => {
  it('shares a work marker among rows of one kind in the same half hour', () => {
    const row = (kind: CalendarFinishedDto['kind'], title: string, time: string): CalendarFinishedDto => ({ kind, title, subject: null, repository: null,
      workspaceId: null, author: null, additions: null, deletions: null, comments: 0, changedLines: null, agent: null, minutes: null, at: `2026-12-09T${time}:00` });
    const marks = workMarkers([row('merged', 'c', '15:44'), row('merged', 'a', '15:42'), row('merged', 'early', '15:29'), row('opened', 'o', '15:43'),
      row('merged', 'b', '15:59'), row('merged', 'late', '16:00')]);
    expect(marks.map(mark => mark.rows.map(each => each.title).join(' '))).toEqual(['early', 'a c b', 'o', 'late']);
    // Markers too close to the one above move down so each stays whole.
    const first = (15 + 29 / 60) * HOUR - 12;
    expect(marks.map(mark => mark.top)).toEqual([first, first + 26, first + 52, first + 78]);
  });

  it('puts overlapping meetings side by side and leaves other days out', () => {
    const placed = placeDay(dayHours([meeting('a', at('10:00'), at('11:00')), meeting('b', at('10:30'), at('11:30')), meeting('c', at('14:00'), at('15:00')),
      meeting('d', new Date('2026-12-10T10:00:00').toISOString(), new Date('2026-12-10T11:00:00').toISOString())], '2026-12-09'));

    expect(placed.map(item => [item.meeting.id, item.start, item.end, item.from, item.share])).toEqual([
      ['a', 10, 11, 0, 0.5], ['b', 10.5, 11.5, 0.5, 0.5], ['c', 14, 15, 0, 1]]);
  });

  it('gives two quarters of an hour in a row, and a reminder at a meeting’s start, a place each', () => {
    const quarters = placeDay(dayHours([meeting('stand-up', at('09:00'), at('09:15')), meeting('triage', at('09:15'), at('09:30')), meeting('later', at('09:30'), at('10:00'))], '2026-12-09'));
    // Each is drawn higher than it lasts, so the first two would cross.
    expect(quarters.map(each => [each.from, each.share])).toEqual([[0, 0.5], [0.5, 0.5], [0, 0.5]]);

    const [planning, book] = placeDay([...dayHours([meeting('planning', at('15:00'), at('16:00'))], '2026-12-09'), moment(at('15:00'))]);
    expect([planning.from, planning.share, book.from, book.share]).toEqual([0, 0.5, 0.5, 0.5]);
    // One late in the evening still stands on the grid.
    expect(moment(at('23:50'))).toEqual({ start: 23.5, end: 24 });
  });

  it('lets a later meeting lie over the one before it in a narrow day, whose first line stays free', () => {
    const width = (things: Parameters<typeof lean>[0]) => lean(things).map(each => [Math.round(each.from * 100), Math.round((each.from + each.share) * 100)]);
    expect(width([{ start: 11, end: 12 }, { start: 11.5, end: 12.5 }])).toEqual([[0, 100], [28, 100]]);
    expect(lean([{ start: 11, end: 12 }, { start: 11.5, end: 12.5 }]).map(each => [each.free, each.line, each.layer])).toEqual([[0.5, 1, 0], [1, 1, 1]]);
    // What begins within twenty minutes stands beside it, also three at once, and two together over a third.
    expect(width([{ start: 9, end: 9.5 }, { start: 9.25, end: 9.75 }])).toEqual([[0, 50], [50, 100]]);
    expect(width([{ start: 10, end: 11 }, { start: 10, end: 11 }, { start: 10.25, end: 11 }])).toEqual([[0, 33], [33, 67], [67, 100]]);
    expect(width([{ start: 10, end: 11 }, { start: 10.5, end: 11.5 }, { start: 10.75, end: 11.25 }])).toEqual([[0, 100], [14, 57], [57, 100]]);
    // One beside which there is room takes it.
    expect(width([{ start: 10.5, end: 11.5 }, { start: 10.5, end: 11 }, { start: 11, end: 12 }])).toEqual([[0, 50], [50, 100], [50, 100]]);
  });

  it('puts what the user declined under what they go to, and never covers another name', () => {
    const [declined, goes] = lean([{ start: 15, end: 16, declined: true }, { start: 15, end: 16 }]);
    expect(goes.layer).toBeGreaterThan(declined.layer);
    expect([declined.from, declined.share, declined.line]).toEqual([0, 1, goes.from]);

    // Whatever a day holds, nothing begins over the first line of something the user goes to, and everything keeps a part of the width.
    let seed = 7;
    const next = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };
    for (let round = 0; round < 300; round += 1) {
      const day = Array.from({ length: 1 + Math.floor(next() * 7) }, () => { const start = 8 + Math.floor(next() * 16) / 4; return { start, end: start + 0.5 + Math.floor(next() * 8) / 4 }; });
      const places = lean(day);
      for (const [index, place] of places.entries()) {
        expect(place.share).toBeGreaterThan(0.05);
        expect(place.line).toBeCloseTo(1);
        for (const [other, under] of places.entries()) {
          const covers = place.layer > under.layer && place.from < under.from + under.share - 1e-9 && under.from < place.from + place.share - 1e-9;
          if (covers && day[index].start < day[other].end) expect(day[index].start - day[other].start).toBeGreaterThanOrEqual(0.35);
        }
      }
    }
  });

  it('finds the quarter of an hour after a moment', () => {
    expect([at('13:40'), at('13:45'), at('23:58')].map(time => nextQuarter(new Date(time)))).toEqual([13.75, 13.75, 24]);
  });

  it('reads an all-day meeting up to the day before its end', () => {
    const offsite = meeting('o', '2026-12-09', '2026-12-11', { allDay: true });
    expect(['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map(day => coversDay(offsite, day))).toEqual([false, true, true, false]);
  });

  it('names the next meeting today that the user is going to', () => {
    const now = new Date(at('13:40'));
    const meetings = [meeting('past', at('10:00'), at('10:30')), meeting('no', at('14:00'), at('15:00'), { declined: true }), meeting('next', at('15:30'), at('16:00')),
      meeting('later', at('16:00'), at('17:00'))];

    expect(nextMeeting(meetings, now)?.id).toBe('next');
    expect(startsIn(at('15:30'), now)).toBe('in 1 h 50 min');
    expect(startsIn(at('14:00'), now)).toBe('in 20 min');
    expect(nextMeeting([meeting('tomorrow', new Date('2026-12-10T09:00:00').toISOString(), new Date('2026-12-10T10:00:00').toISOString())], now)).toBeNull();
  });

  it('counts the day with icons and leaves the zeros out', () => {
    const day = { day: '2026-12-09', old: false, events: [], recap: null, commits: 14, tasksStarted: 0, finished: [
      { kind: 'merged' }, { kind: 'merged' }, { kind: 'approved' }, { kind: 'lesson' }] } as unknown as CalendarDayDto;

    expect(dayCounts(day).map(count => [count.key, count.total])).toEqual([['merged', 2], ['commits', 14], ['reviewed', 1]]);
    expect(dayCounts(day)[1].tip).toBe('14 commits on GitHub');
  });

  it('lists a month cell’s all-day events first, then what comes back, then meetings, with today’s ended ones last', () => {
    const now = new Date(at('13:40'));
    const back: Dated = { kind: 'snooze', title: 'Flaky upload test', subject: 'acme/app#9', repository: 'acme/app', author: null, at: new Date(at('17:00')).getTime(),
      target: null };
    const items = monthItems('2026-12-09', [meeting('standup', at('10:00'), at('10:30')), meeting('review', at('14:00'), at('15:00')),
      meeting('pitch', at('16:00'), at('17:00'), { declined: true }), meeting('oncall', '2026-12-09', '2026-12-10', { allDay: true })], [back],
      [reminder('Cut release notes', at('17:00')), reminder('Reply to Dana', at('11:30')), reminder('Tomorrow’s', '2026-12-10T09:00:00')], now);

    expect(items.map(item => `${item.time} ${item.title}`)).toEqual(['All day oncall', '17:00 Cut release notes', 'Back 17:00 Flaky upload test', '14:00 review',
      '10:00 standup', '11:30 Reply to Dana']);
  });

  it('counts a span’s work and the meetings held so far', () => {
    const day = (commits: number, kinds: string[]) => ({ day: '2026-12-01', old: false, events: [], recap: null, commits, tasksStarted: 1,
      finished: kinds.map(kind => ({ kind })) }) as unknown as CalendarDayDto;
    const counts = spanCounts([day(3, ['merged']), day(4, ['merged', 'opened'])], [meeting('a', at('10:00'), at('11:30')), meeting('b', at('15:00'), at('16:00')),
      meeting('c', at('09:00'), at('09:30'), { declined: true })], new Date(at('13:40')));

    expect(counts.map(count => [count.key, count.total])).toEqual([['merged', 2], ['opened', 1], ['commits', 7], ['tasks', 2], ['meetings', 1]]);
    expect(counts[4].tip).toBe('1 meeting, 1.5 h');
  });
});
