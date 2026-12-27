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
import { afterEach, describe, expect, it } from 'vitest';
import { clock, daySpan, exactTime, hourName, lineCount, monthName, refText, setClock, shortClock, shortDate, timeValue, typedTime, weekdayDate, weekdayName } from '@shifting/ui/displayText';

afterEach(() => setClock(24));
const plain = (text: string) => text.replace(/[\u202f\u2009]/g, ' ');

describe('days', () => {
  it('writes a day one way, whether it is stored as a day or as a moment', () => {
    expect([shortDate('2026-12-27'), shortDate(new Date(2026, 11, 27, 23, 50)), shortDate('2026-12-27', true)]).toEqual(['Dec 27', 'Dec 27', 'Dec 27, 2026']);
    expect([weekdayDate('2026-12-27'), weekdayDate('2026-12-27', true), weekdayName('2026-12-27'), weekdayName('2026-12-27', 'short')])
      .toEqual(['Sun, Dec 27', 'Sun, Dec 27, 2026', 'Sunday', 'Sun']);
    expect([monthName('2026-12-27'), monthName('2026-12-27', 'short'), monthName('2026-12-27', 'long', true)]).toEqual(['December', 'Dec', 'December 2026']);
  });

  it('joins the days of a span', () => {
    expect([daySpan('2026-12-21', '2026-12-27'), daySpan('2026-11-30', '2026-12-06'), daySpan('2026-12-27', '2026-12-27')].map(plain))
      .toEqual(['Dec 21 – 27', 'Nov 30 – Dec 6', 'Dec 27']);
  });
});

describe('times of day', () => {
  const at = new Date(new Date().getFullYear(), 0, 5, 13, 5);

  it('follows the one clock everywhere', () => {
    expect([clock(at), clock('09:30'), clock('00:00'), hourName(9), exactTime(at).slice(-14)]).toEqual(['13:05', '09:30', '00:00', '09:00', ', Jan 5, 13:05']);
    setClock(12);
    expect([clock(at), clock('09:30'), clock('00:00'), hourName(9), hourName(13)].map(plain)).toEqual(['1:05 PM', '9:30 AM', '12:00 AM', '9 AM', '1 PM']);
    expect(shortClock(at)).toBe('1:05');
    expect(exactTime(new Date(2020, 0, 5, 13, 5))).toContain('Jan 5, 2020, 1:05');
  });

  it('holds a time the same way whatever the clock, and reads both ways of typing it', () => {
    setClock(12);
    expect(timeValue(at)).toBe('13:05');
    expect(['9:30', '13:00', '1 pm', '1:30 PM', '12 am', '12:15pm'].map(typedTime)).toEqual(['09:30', '13:00', '13:00', '13:30', '00:00', '12:15']);
    expect(['', '9', '13', '24:00', '9:3', '13 pm', '0:30 am', 'noon'].map(typedTime)).toEqual(Array(8).fill(null));
  });
});

it('writes lines changed in digits, and shortens them once they would not fit a list', () => {
  expect([0, 1204, 9999, 10_000, 12_345].map(lineCount)).toEqual(['0', '1204', '9999', '10k', '12.3k']);
});

it('writes a reference with its space, and leaves one that has it', () => {
  expect(['query-engine#4802', 'northwind/lakehouse#9931', 'group/app!45', 'query-engine #4802', '#12', 'see #12'].map(refText))
    .toEqual(['query-engine #4802', 'northwind/lakehouse #9931', 'group/app !45', 'query-engine #4802', '#12', 'see #12']);
});
