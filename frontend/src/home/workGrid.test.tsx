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
import type { AuthoredIssueDto, CalendarDayDto, CalendarFinishedDto, GrowthDto, MedalsDto } from '../types';
import { GrowthTable, WeekTable, WorkList } from './WeekGrid';
import { byTalk, growthItems, growthSentence, heat, isNew, levelOf, levelsReached, months, repositories, weekCommits, weekDays, weekItems, weekSentence, weekShade, type WorkPick } from './workGrid';

const row = (kind: CalendarFinishedDto['kind'], repo: string, number: number, extra: Partial<CalendarFinishedDto> = {}): CalendarFinishedDto => ({
  kind, title: `Change ${number}`, subject: `owner/${repo}#${number}`, repository: `owner/${repo}`, workspaceId: null, author: 'you', additions: 10, deletions: 2, comments: 0,
  changedLines: null, agent: null, minutes: null, at: '2026-12-22T10:00:00', ...extra,
});
const day = (date: string, finished: CalendarFinishedDto[], commitsIn: Record<string, number> = {}): CalendarDayDto => ({
  day: date, old: false, finished, events: [], recap: null, commits: 0, commitsIn, tasksStarted: 0,
});
const issue = (number: number, createdAt: string): AuthoredIssueDto => ({ repo: 'owner/engine', number, title: `Issue ${number}`, htmlUrl: '', labels: [], assignees: [], commentCount: 9,
  createdAt, updatedAt: createdAt });

const DAYS = [
  day('2026-12-21', [row('opened', 'engine', 1), row('approved', 'engine', 2, { author: 'sam' }), row('task', 'engine', 0, { subject: 'task:7f3c' })], { 'owner/engine': 3, 'owner/docs': 5 }),
  day('2026-12-22', [row('merged', 'engine', 1, { comments: 4 }), row('merged', 'engine', 2, { author: 'sam' }), row('changes', 'reader', 3, { author: 'kim' })], { 'owner/engine': 2 }),
];
const kinds = (items: ReturnType<typeof weekItems>) => items.map(item => `${item.subject.split('/')[1]} ${item.kind}${item.said === null ? '' : ` (${item.said})`}`);
const name = (repository: string) => repository.split('/')[1];

describe('the week by repository', () => {
  it('counts a change once, at the furthest it got, and only the issues opened that week', () => {
    const items = weekItems(DAYS, [issue(7, '2026-12-22T09:00:00'), issue(6, '2026-12-19T09:00:00')], 'You');
    expect(kinds(items)).toEqual(['engine#1 merged', 'engine#2 reviewed (Merged)', 'reader#3 reviewed (Asked for changes)', 'engine#7 issue']);
    // Whose change it was is said only for someone else's.
    expect(items.map(item => item.author)).toEqual([null, 'sam', 'kim', null]);
    expect(repositories(items, weekCommits(DAYS))).toEqual(['owner/engine', 'owner/reader', 'owner/docs']);
    expect([...weekCommits(DAYS)]).toEqual([['owner/engine', 5], ['owner/docs', 5]]);
    expect(weekDays('2026-12-24')).toEqual({ from: '2026-12-21', to: '2026-12-27' });
  });

  it('gives a number the same shade every week', () => {
    expect([1, 2, 3, 4, 5, 12].map(weekShade)).toEqual([1, 2, 3, 3, 4, 4]);
  });

  it('says the week in words, and where most of it was only when that is so', () => {
    const say = (rows: CalendarFinishedDto[], commits: Record<string, number> = {}) => {
      const days = [day('2026-12-21', rows, commits)];
      return weekSentence(weekItems(days, [], 'you'), weekCommits(days), name);
    };
    const merged = (repo: string, ...numbers: number[]) => numbers.map(number => row('merged', repo, number));
    expect(say([...merged('engine', 1, 2, 3), row('approved', 'reader', 4, { author: 'sam' })])).toBe('3 of your changes merged and you reviewed 1 for others. Most of it was in engine.');
    expect(say([...merged('engine', 1, 2), ...merged('reader', 3, 4)])).toBe('4 of your changes merged. All of it was in engine and reader.');
    expect(say(merged('engine', 1, 2, 3))).toBe('3 of your changes merged. All of it was in engine.');
    expect(say(['a', 'b', 'c', 'd', 'e'].map((repo, at) => row('opened', repo, at)))).toBe('You opened 5 changes.');
    expect(say([], { 'owner/engine': 1 })).toBe('1 commit so far, nothing opened or merged yet.');
    expect(say([])).toBe('Nothing finished yet.');
  });

  it('shades a square against the busiest one, and never leaves work unshaded', () => {
    expect([0, 1, 3, 9, 12].map(count => heat(count, 12))).toEqual([0, 1, 1, 3, 4]);
  });
});

const WEEKS = ['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'];
/** So many merged and reviewed in each week; `reader` begins in the last weeks. */
const growthOf = (weeks: string[], merged: number[], reviewed: number[]): GrowthDto => ({
  weeks,
  areas: [{ key: 'owner/engine:planner', level: 'regular' }, { key: 'owner/engine', level: 'contributor' }, { key: 'owner/reader:pages', level: 'new' }],
  items: weeks.flatMap((week, at) => [...Array.from({ length: merged[at] }, () => true), ...Array.from({ length: reviewed[at] }, () => false)].map((own, index) => ({
    own, at: `${week}T12:00:00`, subject: `owner/${own ? 'engine' : 'reader'}#${at * 100 + index}`, repository: own ? 'owner/engine' : 'owner/reader', title: `Change ${at * 100 + index}`,
    author: own ? null : 'sam', comments: index, additions: 5, deletions: 1,
  }))),
});
const MEDALS: MedalsDto = { seen: '2026-12-01T00:00:00Z', stories: {}, medals: [
  { kind: 'regular', earned: [{ area: 'owner/engine:planner', at: '2026-11-18T10:00:00', subject: 'owner/engine#300', title: null, target: null }] },
  { kind: 'first', earned: [{ area: 'owner/engine:planner', at: '2026-10-27T10:00:00', subject: 'owner/engine#1', title: null, target: null }] },
] };
const GROWTH = growthOf(WEEKS, [1, 1, 1, 1, 2, 3, 3, 4, 9], [0, 0, 0, 0, 0, 2, 2, 2, 0]);

describe('growth by repository and week', () => {
  it('says the pace of the last four full weeks against the first four, or the totals of a shorter history', () => {
    // The running week's nine are not a pace yet.
    expect(growthSentence(GROWTH)).toBe('You merge about 3 changes a week, up from 1 in October, and review 2, up from none.');
    expect(growthSentence(growthOf(WEEKS.slice(-2), [2, 1], [0, 1]))).toBe('You merged 3 changes and reviewed 1 for others since December.');
    expect(growthSentence(growthOf(WEEKS, [4, 1, 0, 0, 0, 0, 0, 0, 0], WEEKS.map(() => 0)))).toBe('You merged 5 changes since October, with little in the last weeks.');
  });

  it('gives a repository the best level of its areas, marks when one was reached, and names a repository new', () => {
    expect(levelOf(GROWTH, 'Owner/Engine')).toBe('regular');
    expect(levelOf(GROWTH, 'owner/none')).toBe('new');
    // The first step is no level.
    expect([...levelsReached(MEDALS, WEEKS, 'owner/engine')]).toEqual([[3, [{ kind: 'regular', area: 'owner/engine:planner' }]]]);
    expect([isNew(GROWTH, 'owner/reader'), isNew(GROWTH, 'owner/engine')]).toEqual([true, false]);
    expect(months(WEEKS)).toEqual([{ name: '', weeks: 1 }, { name: 'Nov', weeks: 5 }, { name: 'Dec', weeks: 3 }]);
  });
});

describe('the grid', () => {
  const grid = { pick: null, onPick: () => {}, name };

  it('gives each number a button that says what it counts, leaves zeros empty and hides Issues when there are none', () => {
    const items = weekItems(DAYS, [], 'you');
    const html = renderToStaticMarkup(<WeekTable {...grid} items={items} commits={weekCommits(DAYS)} growth={null} />);
    expect(html.match(/class="home-week__cell /g)).toHaveLength(3);
    expect(html).toContain('aria-label="1 merged in engine"');
    expect(html).not.toContain('>0<');
    expect(html).not.toContain('Issues');
    expect(renderToStaticMarkup(<WeekTable {...grid} items={weekItems(DAYS, [issue(7, '2026-12-22T09:00:00')], 'you')} commits={new Map()} growth={null} />)).toContain('aria-label="1 issue opened in engine"');
  });

  it('draws a square a week that says its counts and the level reached in it, empty ones closed', () => {
    const html = renderToStaticMarkup(<GrowthTable {...grid} growth={GROWTH} medals={MEDALS} />);
    expect(html.match(/class="home-week__square /g)).toHaveLength(2 * WEEKS.length);
    expect(html).toContain('aria-label="engine, this week · 9 merged · 0 reviewed"');
    expect(html).toContain('1 merged · 0 reviewed · Regular in planner"');
    expect(html.match(/disabled=""/g)).toHaveLength(6);
  });

  it('lists the most talked about first, and what a pick holds with the rest a click away', () => {
    const items = growthItems(GROWTH);
    expect(byTalk(items)[0].comments).toBe(8);
    const list = (pick: WorkPick | null, pages = 0) => renderToStaticMarkup(
      <WorkList {...grid} pick={pick} items={items} growth={GROWTH} weeks={WEEKS} pages={pages} onMore={() => {}} onOpen={() => {}} />);
    // With nothing picked, only the user's own.
    expect(list(null)).toContain('Your most talked-about work');
    expect(list(null)).not.toContain('reader');
    expect(list({ repository: 'owner/reader', week: 5 })).toContain('>2</span>');
    const whole = list({ repository: 'owner/engine' });
    expect(whole).toContain('aria-label="Your level in engine"');
    expect(whole).toContain('>22 more</button>');
    expect(list({ repository: 'owner/engine' }, 2)).not.toContain('more</button>');
  });
});
