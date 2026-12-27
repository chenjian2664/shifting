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
export const shortSha = (sha: string) => sha.slice(0, 7);
export const plural = (count: number, one: string, many = one + 's') => `${count} ${count === 1 ? one : many}`;
/** A count in a small badge, which more digits would push over what it sits on. */
export const badgeCount = (count: number) => count > 99 ? '99+' : String(count);
/** Lines added or removed, as every place writes them: "3108", and "12.3k" from ten thousand on, so they fit in a list's column. */
export const lineCount = (count: number): string => count < 10_000 ? String(count) : `${Math.round(count / 100) / 10}k`;
/** Whole seconds as a stopwatch reads them, such as 4:05. */
export const stopwatch = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

type Moment = string | number | Date;

/** A stored day stands for its noon, so that no time zone moves it to the day before, and a stored time for today's. */
const dateOf = (value: Moment): Date => new Date(typeof value !== 'string' ? value : /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00`
  : /^\d{2}:\d{2}$/.test(value) ? new Date().setHours(Number(value.slice(0, 2)), Number(value.slice(3)), 0, 0) : value);
const inDays = (value: Moment, parts: Intl.DateTimeFormatOptions, withYear = false): string => dateOf(value).toLocaleDateString('en-US', { ...parts, ...withYear ? { year: 'numeric' } : {} });

/** A day: "Dec 27", or "Dec 27, 2026". */
export const shortDate = (value: Moment, withYear = false): string => inDays(value, { month: 'short', day: 'numeric' }, withYear);
/** A day with its weekday: "Sun, Dec 27". */
export const weekdayDate = (value: Moment, withYear = false): string => inDays(value, { weekday: 'short', month: 'short', day: 'numeric' }, withYear);
export const weekdayName = (value: Moment, weekday: 'long' | 'short' | 'narrow' = 'long'): string => inDays(value, { weekday });
export const monthName = (value: Moment, month: 'long' | 'short' = 'long', withYear = false): string => inDays(value, { month }, withYear);
/** The days from one to another: "Dec 21 – 27", "Nov 30 – Dec 6", or the one day. */
export const daySpan = (from: Moment, to: Moment): string => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).formatRange(dateOf(from), dateOf(to));

let twelveHours = false;

/** Whether times are written 13:00 or 1:00 PM, as this Mac is set. Each window says it once, before it draws. */
export function setClock(hours: 12 | 24 | undefined): void {
  twelveHours = hours === 12;
}

/** A time of day: "09:30", or "9:30 AM". A stored "09:30" reads the same way. */
export const clock = (value: Moment): string => dateOf(value).toLocaleTimeString('en-US', twelveHours ? { hour: 'numeric', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** A time of day where the times around it say which half of the day it is: "9:30". */
export const shortClock = (value: Moment): string => clock(value).replace(/ [AP]M$/, '');
/** The width of a column of times: that of its longest, so what follows them starts at one edge. */
export const clockWidth = (): string => `max(40px, ${clock('22:00').length}ch)`;
/** A whole hour beside a grid: "13:00", or "1 PM". */
export const hourName = (hour: number): string => twelveHours ? new Date(2000, 0, 1, hour).toLocaleTimeString('en-US', { hour: 'numeric' }) : `${String(hour).padStart(2, '0')}:00`;
/** Exactly when, as the tip over an age says it: "Sun, Dec 27, 17:31", with the year of another year. */
export const exactTime = (value: Moment): string => `${weekdayDate(value, dateOf(value).getFullYear() !== new Date().getFullYear())}, ${clock(value)}`;

/** A time of day as fields and the backend hold it, whatever the clock on the screen: "09:30". */
export const timeValue = (value: Moment): string => { const date = dateOf(value); return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`; };
/** What someone typed as such a time: "9:30", "13:00", "1 pm" or "1:30 PM"; null until it is one. */
export function typedTime(text: string): string | null {
  const [, typed, minutes = '00', half] = /^(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?$/i.exec(text.trim()) ?? [];
  if (typed === undefined || (half === undefined && !text.includes(':'))) return null;
  const hour = Number(typed), pm = half?.toLowerCase() === 'pm';
  if (half === undefined ? hour > 23 : hour < 1 || hour > 12) return null;
  return `${String(half === undefined ? hour : hour % 12 + (pm ? 12 : 0)).padStart(2, '0')}:${minutes}`;
}

/** A pull request or an issue as every place writes it: "query-engine #4802", and "query-engine !45" for a merge request. */
export const refText = (text: string): string => text.replace(/([\w.-])([#!]\d+)/g, '$1 $2');
