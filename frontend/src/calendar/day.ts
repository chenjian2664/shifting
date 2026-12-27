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

import { dayLayout, eventHours } from '@shifting/google/contracts';
import { clock, plural } from '@shifting/ui/displayText';
import { Bot, CalendarClock, Eye, GitCommitHorizontal, GitMerge, GitPullRequestArrow, type LucideIcon } from 'lucide-react';
import { isoDay, shiftDay } from '../recent/model';
import type { CalendarDayDto, CalendarFinishedDto, CalendarMeetingDto, ReminderDto } from '../types';
import { datedVerb, type Block, type Dated, type Tone } from './model';

/** One hour of the day grid, in pixels. */
export const HOUR = 52;

const midnight = (day: string): Date => new Date(`${day}T00:00:00`);

/** Hours past midnight of a moment, on the local clock. */
export const hoursOf = (at: string | number | Date): number => { const date = new Date(at); return date.getHours() + date.getMinutes() / 60; };

/** Whether a timed meeting is on a day's grid at all. */
export const meetingOnDay = (meeting: CalendarMeetingDto, day: string): boolean =>
  !meeting.allDay && new Date(meeting.start) < midnight(shiftDay(day, 1)) && new Date(meeting.end) > midnight(day);

/** Whether an all-day meeting covers a day; Google gives the day after its last as its end. */
export const coversDay = (meeting: CalendarMeetingDto, day: string): boolean => meeting.allDay && meeting.start <= day && day < meeting.end;

/** What a meeting's box takes at least, in hours: a quarter of an hour alone would be too low for its name. */
const LEAST = 22 / HOUR;

/** A day's timed meetings with the hours their boxes take. */
export const dayHours = (meetings: CalendarMeetingDto[], day: string): (Block & { meeting: CalendarMeetingDto; declined: boolean })[] =>
  meetings.filter(meeting => meetingOnDay(meeting, day)).map(meeting => {
    const { start, end } = eventHours(meeting, day);
    return { meeting, declined: meeting.declined, start, end: Math.max(end, start + LEAST) };
  });

/** A moment on the hours, such as a reminder: half an hour of the grid holds its pill. */
export const moment = (at: string | number): Block => {
  const start = Math.min(hoursOf(at), 23.5);
  return { start, end: start + 0.5 };
};

/** The quarter of an hour a moment is in, or the next one. */
export const nextQuarter = (now: Date): number => Math.ceil(hoursOf(now) * 4) / 4;

/** A part of the day's width: where it begins, and how much it takes. */
type Width = { from: number; share: number };

/** Where a thing stands in a day too narrow for columns. */
export type Lean = Width & {
  /** The hours its name has before something lies over the lines after them. */
  free: number;
  /** How much of its first line is in sight. */
  line: number;
  /** Which lies over which. */
  layer: number;
};

/** A day's things side by side where they are on at the same time, so nothing lies over another's words; and how they stand where the day is too narrow for that. */
export function placeDay<Thing extends Block & { declined?: boolean }>(things: Thing[]): (Thing & Width & { lean: Lean })[] {
  const columns = dayLayout(things);
  const leaning = lean(things);
  return things.map((thing, index) => ({ ...thing, from: columns[index].column / columns[index].columns, share: 1 / columns[index].columns, lean: leaning[index] }));
}

/** How long after a box another may begin and lie over it, in hours: until then the first line of its name is not done. */
const FIRST_LINE = 0.35;
/** How far in from the left edge of what it lies over a box begins, and where it begins at the latest, as parts of the day's width. */
const STEP = 0.28;
const LAST = 0.6;

/**
 * A day too narrow for columns: what begins later lies over the one before it, set in from its left edge, and what the user goes to over what
 * they declined. Only what begins together, so that one would hide the other's name, still stands side by side.
 */
export function lean(things: (Block & { declined?: boolean })[]): Lean[] {
  const order = things.map((_, index) => index).sort((a, b) => things[a].start - things[b].start || Number(things[b].declined === true) - Number(things[a].declined === true)
    || things[b].end - things[a].end);
  const together = (before: number, index: number) => things[before].end > things[index].start && things[index].start - things[before].start < FIRST_LINE
    && (things[before].declined !== true || things[index].declined === true);
  const rows: { index: number; column: number }[][] = [];
  for (const index of order) {
    const row = rows.at(-1) ?? [];
    const taken = row.filter(each => together(each.index, index)).map(each => each.column);
    if (taken.length === 0) { rows.push([{ index, column: 0 }]); continue; }
    let column = 0;
    while (taken.includes(column)) column += 1;
    row.push({ index, column });
  }
  const places = things.map(({ start, end }, index) => ({ from: 0, to: 1, free: end - start, line: 1, layer: order.indexOf(index) }));
  const stands: number[] = [];
  for (const row of rows) {
    const columns = Math.max(...row.map(each => each.column)) + 1;
    const step = STEP / columns;
    const runs = (index: number) => stands.filter(before => things[before].end > things[index].start);
    // Beside one that leaves room at its right, or else over it.
    const edge = Math.min(LAST / columns, Math.max(0, ...row.flatMap(({ index }) => runs(index)).map(before => places[before].to <= LAST ? places[before].to : places[before].from + step)));
    for (const { index, column } of row) {
      const own = places[index];
      own.from = edge + column * (1 - edge) / columns;
      own.to = own.from + (1 - edge) / columns;
      for (const before of runs(index)) {
        const under = places[before];
        if (under.to <= own.from || under.from >= own.to) continue;
        if (row.some(each => each.index === before)) own.from = Math.max(own.from, under.from + step);
        const after = things[index].start - things[before].start;
        if (after < FIRST_LINE) under.line = Math.min(under.line, own.from);
        under.free = Math.min(under.free, after);
      }
      stands.push(index);
    }
  }
  return places.map(({ from, to, free, line, layer }) => ({ from, share: to - from, free, line: Math.min(1, (line - from) / (to - from)), layer }));
}

/**
 * The finished rows with a time, as markers down the work lane: rows of one kind in the same half hour (:00–:29 or :30–:59) share a marker,
 * and a marker too close to the one above moves down so both stay whole.
 */
export function workMarkers(rows: CalendarFinishedDto[]): { rows: CalendarFinishedDto[]; top: number }[] {
  const slots = new Map<string, CalendarFinishedDto[]>();
  for (const row of rows.filter(each => each.at !== null).sort((a, b) => hoursOf(a.at as string) - hoursOf(b.at as string))) {
    const slot = `${row.kind}:${Math.floor(hoursOf(row.at as string) * 2)}`;
    slots.set(slot, [...slots.get(slot) ?? [], row]);
  }
  let last = -Infinity;
  return [...slots.values()].map(group => {
    last = Math.max(hoursOf(group[0].at as string) * HOUR - 12, last + 26);
    return { rows: group, top: last };
  });
}

/** Today's next meeting that hasn't started and that the user didn't decline. */
export function nextMeeting(meetings: CalendarMeetingDto[], now: Date): CalendarMeetingDto | null {
  const end = midnight(shiftDay(isoDay(now), 1));
  return meetings.filter(meeting => !meeting.allDay && !meeting.declined && new Date(meeting.start) > now && new Date(meeting.start) < end)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0] ?? null;
}

/** "in 20 min", "in 1 h" or "in 1 h 5 min". */
export function startsIn(start: string, now: Date): string {
  const minutes = Math.max(1, Math.round((Date.parse(start) - now.getTime()) / 60_000));
  return minutes < 60 ? `in ${minutes} min` : `in ${Math.floor(minutes / 60)} h${minutes % 60 > 0 ? ` ${minutes % 60} min` : ''}`;
}

export type Count = { key: string; total: number; word: string; icon: LucideIcon; tone: Tone; tip: string };

/** A day's work as icons and counts, zeros left out: changes merged and opened, commits, reviews, and agent tasks started. */
export function dayCounts(day: CalendarDayDto): Count[] {
  const rows = (kinds: string[]) => day.finished.filter(row => kinds.includes(row.kind)).length;
  const counts: [string, number, string, LucideIcon, Tone, (total: number) => string][] = [
    ['merged', rows(['merged']), 'merged', GitMerge, 'purple', total => `${plural(total, 'pull request')} merged`],
    ['opened', rows(['opened']), 'opened', GitPullRequestArrow, 'green', total => `${plural(total, 'pull request')} opened`],
    ['commits', day.commits, 'commits', GitCommitHorizontal, 'gray', total => `${plural(total, 'commit')} on GitHub`],
    ['reviewed', rows(['approved', 'changes', 'reviewed']), 'reviewed', Eye, 'blue', total => `${plural(total, 'review')} (approved, changes requested or commented)`],
    ['tasks', day.tasksStarted, 'tasks', Bot, 'blue', total => `${plural(total, 'agent task')} started`],
  ];
  return counts.filter(([, total]) => total > 0).map(([key, total, word, icon, tone, tip]) => ({ key, total, word, icon, tone, tip: tip(total) }));
}

/** One line in a month cell or the picked day's list: an all-day event, something coming back, or a meeting. */
export type MonthItem = {
  key: string; title: string; time: string; color: string; meeting: CalendarMeetingDto | null; dated: Dated | null; reminder: ReminderDto | null;
};

/**
 * A day's things for its month cell, most worth seeing first: all-day events, then reminders still to come, then what comes back, then
 * meetings by time; on today, meetings that already ended come next, and reminders done or past come last. A declined meeting is left out.
 */
export function monthItems(day: string, meetings: CalendarMeetingDto[], dated: Dated[], reminders: ReminderDto[], now: Date): MonthItem[] {
  const allDay = meetings.filter(meeting => coversDay(meeting, day));
  const timed = meetings.filter(meeting => meetingOnDay(meeting, day) && !meeting.declined).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const ended = (meeting: CalendarMeetingDto) => isoDay(now) === day && new Date(meeting.end) <= now;
  const meeting = (each: CalendarMeetingDto): MonthItem =>
    ({ key: `${each.calendarKey}|${each.id}`, title: each.title || '(no title)', time: each.allDay ? 'All day' : clock(each.start), color: each.color, meeting: each, dated: null,
      reminder: null });
  const mine = reminders.filter(each => isoDay(new Date(each.at)) === day);
  const coming = (each: ReminderDto) => each.doneAt === null && new Date(each.at) >= now;
  const reminder = (each: ReminderDto): MonthItem =>
    ({ key: `r:${each.id}|${each.at}`, title: each.title, time: clock(each.at), color: 'amber', meeting: null, dated: null, reminder: each });
  return [
    ...allDay.map(meeting),
    ...mine.filter(coming).map(reminder),
    ...dated.map(each => ({ key: `${each.kind}:${each.subject ?? each.title}`, title: each.title, time: datedVerb(each), color: 'gray', meeting: null, dated: each,
      reminder: null })),
    ...timed.filter(each => !ended(each)).map(meeting),
    ...timed.filter(ended).map(meeting),
    ...mine.filter(each => !coming(each)).map(reminder),
  ];
}

/** A span's work and meetings so far as icons and counts, zeros left out. */
export function spanCounts(days: CalendarDayDto[], meetings: CalendarMeetingDto[], now: Date): Count[] {
  const total = { ...days[0], commits: days.reduce((sum, day) => sum + day.commits, 0), tasksStarted: days.reduce((sum, day) => sum + day.tasksStarted, 0),
    finished: days.flatMap(day => day.finished) } as CalendarDayDto;
  const held = meetings.filter(meeting => !meeting.allDay && !meeting.declined && new Date(meeting.start) <= now);
  const hours = held.reduce((sum, meeting) => sum + (Date.parse(meeting.end) - Date.parse(meeting.start)) / 3_600_000, 0);
  const counts = days.length === 0 ? [] : dayCounts(total);
  return held.length === 0 ? counts : [...counts, { key: 'meetings', total: held.length, word: 'meetings', icon: CalendarClock, tone: 'gray',
    tip: `${plural(held.length, 'meeting')}, ${Math.round(hours * 10) / 10} h` }];
}
