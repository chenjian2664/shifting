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
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Filter, FilterToggle, Find } from './FilterBar';

const DAYS = [{ value: 30, label: 'Past 30 days' }, { value: 7, label: 'Past 7 days' }];
const period = (value: number) => renderToStaticMarkup(<Filter name="Period" value={value} options={DAYS} onChange={() => {}} />);
const nothing = () => {};

describe('what narrows a list', () => {
  it('is a quiet word until a choice is picked, then says it and offers the way back', () => {
    expect(period(30)).toContain('aria-label="Period: Past 30 days"');
    expect(period(30)).not.toMatch(/is-on|mw-filter__off/);
    expect(period(7)).toContain('class="jira-chip-button is-on" aria-label="Period: Past 7 days"');
    expect(period(7)).toContain('class="mw-filter__off" aria-label="Past 30 days"');
  });

  it('tells a screen reader whether a filter without choices is on', () => {
    const only = (on: boolean) => renderToStaticMarkup(<FilterToggle on={on} onChange={nothing}>Open only</FilterToggle>);
    expect(only(false)).toBe('<button type="button" class="jira-chip-button filter-toggle" aria-pressed="false">Open only</button>');
    expect(only(true)).toMatch(/^<button type="button" class="jira-chip-button filter-toggle is-on" aria-pressed="true">Open only<svg/);
  });

  it('keeps search an icon, and its field open while there are words in it', () => {
    const find = (value: string) => renderToStaticMarkup(<Find value={value} label="Search recent" placeholder="Find in recent" onChange={nothing} />);
    expect(find('')).toMatch(/<button[^>]*aria-label="Search recent"/);
    expect(find('')).not.toContain('<input');
    expect(find('retry')).toMatch(/<input[^>]*aria-label="Search recent" value="retry"/);
  });
});
