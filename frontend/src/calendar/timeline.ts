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
import { isoDay } from '../recent/model';
import type { CalendarFinishedDto, CalendarMeetingDto, MedalKind, MedalsDto, ReminderDto } from '../types';
import { medalPlace } from '../assistant/useMedals';
import { coversDay, meetingOnDay } from './day';
import { daysAfter, monthCells, sameMonth, size, spanLabel, weekStart, type CalendarData } from './model';

/** A medal on the day it was earned: a level an area reached, or a change that keeps its story. */
export type DayMedal = { kind: MedalKind; where: string };

const SHOWN: MedalKind[] = ['contrib', 'regular', 'goto', 'story'];

/** The medals worth a place on the calendar by the day they were earned; firsts and counts stay in Growth. */
export function medalDays(medals: MedalsDto | null): ReadonlyMap<string, DayMedal[]> {
  const days = new Map<string, DayMedal[]>();
  (medals?.medals ?? []).filter(medal => SHOWN.includes(medal.kind)).forEach(({ kind, earned }) => earned.forEach(each => {
    const day = isoDay(new Date(each.at));
    days.set(day, [...days.get(day) ?? [], { kind, where: medalPlace(kind, each) }]);
  }));
  return days;
}

const REVIEWS: CalendarFinishedDto['kind'][] = ['approved', 'changes', 'reviewed'];

type StopCounts = { merged: number; opened: number; reviewed: number };

export function stopCounts(rows: readonly CalendarFinishedDto[]): StopCounts {
  const of = (kinds: CalendarFinishedDto['kind'][]) => rows.filter(row => kinds.includes(row.kind)).length;
  return { merged: of(['merged']), opened: of(['opened']), reviewed: of(REVIEWS) };
}

/** How much a row says about its day: the user's own merges, what they opened, what they did for others, then the rest. */
function rank(row: CalendarFinishedDto, viewer: string | null): number {
  if (row.kind === 'merged') return row.author === null || viewer === null || row.author.toLowerCase() === viewer.toLowerCase() ? 0 : 2;
  if (row.kind === 'finished') return 0;
  if (row.kind === 'opened') return 1;
  if (REVIEWS.includes(row.kind)) return 2;
  return row.kind === 'closed' ? 3 : row.kind === 'lesson' || row.kind === 'pick' ? 5 : 4;
}

/** The one row a day is told by: the user's biggest merged change, else the biggest of what comes next. */
export const leadOf = (rows: readonly CalendarFinishedDto[], viewer: string | null): CalendarFinishedDto | null =>
  rows.toSorted((left, right) => rank(left, viewer) - rank(right, viewer) || size(right) - size(left))[0] ?? null;

/** A day's stop on the month's timeline. */
export type Stop = {
  day: string;
  /** The stretch of days it begins, named on the line. */
  stretch: string | null;
  finished: CalendarFinishedDto[];
  medals: DayMedal[];
  /** How many meetings a day still to come holds; the grid shows them. */
  meetings: number;
};

function stretchOf(day: string, today: string): string {
  if (daysAfter(day, today) > 0 && sameMonth(day, today)) return 'Later this month';
  const weeks = Math.round(daysAfter(weekStart(day), weekStart(today)) / 7);
  return weeks === 0 ? 'This week' : weeks === -1 ? 'Last week' : weeks === 1 ? 'Next week' : spanLabel('week', day);
}

/**
 * The month's days that say something, oldest first: past ones with finished work or a medal, today, coming ones with anything on them, and
 * the one the user opened.
 */
export function monthStops({ cursor, data, meetings, reminders, showWork, medals, opened }: {
  cursor: string; data: CalendarData; meetings: CalendarMeetingDto[]; reminders: ReminderDto[]; showWork: boolean; medals: ReadonlyMap<string, DayMedal[]>;
  opened: string | null;
}): Stop[] {
  let named = '';
  return monthCells(cursor).filter(day => sameMonth(day, cursor)).flatMap(day => {
    const after = daysAfter(day, data.today);
    const finished = showWork && after <= 0 ? data.days.get(day)?.finished ?? [] : [];
    const earned = showWork && after <= 0 ? medals.get(day) ?? [] : [];
    const timed = after > 0 ? meetings.filter(meeting => meetingOnDay(meeting, day) && !meeting.declined).length : 0;
    const dated = after > 0 && (timed > 0 || meetings.some(meeting => coversDay(meeting, day)) || reminders.some(reminder => isoDay(new Date(reminder.at)) === day)
      || showWork && (data.dated.get(day) ?? []).length > 0);
    if (finished.length === 0 && earned.length === 0 && after !== 0 && !dated && day !== opened) return [];
    const stretch = stretchOf(day, data.today);
    const first = stretch !== named;
    named = stretch;
    return [{ day, stretch: first ? stretch : null, finished, medals: earned, meetings: timed }];
  });
}
