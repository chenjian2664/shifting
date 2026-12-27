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
import { monthName, plural } from '@shifting/ui/displayText';
import { weekStart } from '../calendar/model';
import { isoDay, shiftDay } from '../recent/model';
import type { AgendaTargetDto, AuthoredIssueDto, CalendarDayDto, CalendarFinishedDto, GrowthDto, LatelyAreaDto, MedalsDto } from '../types';

export type WorkKind = 'merged' | 'opened' | 'reviewed' | 'issue';
export type Level = LatelyAreaDto['level'];

/** One piece of the user's work, as Week and Growth count and list it. */
export type WorkItem = {
  kind: WorkKind;
  /** "owner/repo#12". */
  subject: string;
  repository: string;
  title: string;
  at: string;
  /** Whose change it is, when it is not the user's and is known. */
  author: string | null;
  /** What the user's review said. */
  said: string | null;
  comments: number;
  additions: number;
  deletions: number;
  workspaceId: string | null;
};

/** What the user chose in a grid: a repository, a kind of work in it, or its week. */
export type WorkPick = { repository: string; kind?: WorkKind; week?: number };

const SAID: Partial<Record<CalendarFinishedDto['kind'], string>> = { approved: 'Approved', changes: 'Asked for changes', reviewed: 'Reviewed', merged: 'Merged' };
// How far a change got, the furthest first: a change counts once a week, there.
const STEPS: WorkKind[] = ['merged', 'reviewed', 'opened'];

const sameName = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/** The work of a week's days, each change once at the furthest it got, and the issues the user opened in it that are still open. */
export function weekItems(days: readonly CalendarDayDto[], issues: readonly AuthoredIssueDto[], viewer: string | null): WorkItem[] {
  const items = new Map<string, WorkItem>();
  days.flatMap(day => day.finished).forEach(row => {
    if (row.subject === null || row.repository === null || row.at === null || !row.subject.includes('#')) return;
    // Until the app knows who the user is, a merge counts as theirs: most are.
    const own = row.author === null || viewer === null || sameName(row.author, viewer);
    const kind: WorkKind | null = row.kind === 'opened' ? 'opened' : row.kind === 'merged' && own ? 'merged' : SAID[row.kind] === undefined ? null : 'reviewed';
    if (kind === null) return;
    const kept = items.get(row.subject);
    if (kept !== undefined && STEPS.indexOf(kept.kind) < STEPS.indexOf(kind)) return;
    items.set(row.subject, { kind, subject: row.subject, repository: row.repository, title: row.title, at: row.at, author: kind === 'reviewed' ? row.author : null,
      said: kind === 'reviewed' ? SAID[row.kind] ?? null : null, comments: row.comments, additions: row.additions ?? 0, deletions: row.deletions ?? 0,
      workspaceId: row.workspaceId });
  });
  const [first, last] = [days[0]?.day, days.at(-1)?.day];
  const opened = issues.filter(issue => first !== undefined && last !== undefined && isoDay(new Date(issue.createdAt)) >= first && isoDay(new Date(issue.createdAt)) <= last);
  return [...items.values(), ...opened.map((issue): WorkItem => ({ kind: 'issue', subject: `${issue.repo}#${issue.number}`, repository: issue.repo, title: issue.title,
    at: issue.createdAt, author: null, said: null, comments: issue.commentCount, additions: 0, deletions: 0, workspaceId: null }))];
}

/** The commits of a week's days by repository. */
export function weekCommits(days: readonly CalendarDayDto[]): Map<string, number> {
  const commits = new Map<string, number>();
  days.forEach(day => Object.entries(day.commitsIn).forEach(([repository, count]) => commits.set(repository, (commits.get(repository) ?? 0) + count)));
  return commits;
}

/** Growth's changes as the lists draw them. */
export const growthItems = (growth: GrowthDto): WorkItem[] => growth.items.map(item => ({ kind: item.own ? 'merged' : 'reviewed', subject: item.subject, repository: item.repository,
  title: item.title, at: item.at, author: item.author, said: null, comments: item.comments, additions: item.additions, deletions: item.deletions, workspaceId: null }));

/** Which of the weeks shown a moment falls in, or -1 before the first. */
export const weekIndex = (weeks: readonly string[], at: string): number => weeks.indexOf(weekStart(isoDay(new Date(at))));

/** Every repository with work, the most first; one with commits alone comes last. */
export function repositories(items: readonly WorkItem[], commits: ReadonlyMap<string, number> = new Map()): string[] {
  const counts = new Map<string, number>([...commits.keys()].map(name => [name, 0]));
  items.forEach(item => counts.set(item.repository, (counts.get(item.repository) ?? 0) + 1));
  return [...counts.keys()].sort((left, right) => (counts.get(right) ?? 0) - (counts.get(left) ?? 0) || (commits.get(right) ?? 0) - (commits.get(left) ?? 0));
}

const ofRepository = (area: string, repository: string) => sameName(area.split(':')[0], repository);

/** A repository's areas, the most worked in first. */
export const areasOf = (growth: GrowthDto | null, repository: string) => (growth?.areas ?? []).filter(area => ofRepository(area.key, repository));

const LEVELS: Level[] = ['new', 'contributor', 'regular', 'go_to'];

/** A repository stands at the best level of its areas. */
export const levelOf = (growth: GrowthDto | null, repository: string): Level =>
  LEVELS[Math.max(0, ...areasOf(growth, repository).map(area => LEVELS.indexOf(area.level)))];

/** The levels a repository's areas reached in each week shown, by the week's place. */
export function levelsReached(medals: MedalsDto | null, weeks: readonly string[], repository: string): Map<number, { kind: 'contrib' | 'regular' | 'goto'; area: string }[]> {
  const reached = new Map<number, { kind: 'contrib' | 'regular' | 'goto'; area: string }[]>();
  (medals?.medals ?? []).forEach(({ kind, earned }) => {
    if (kind !== 'contrib' && kind !== 'regular' && kind !== 'goto') return;
    earned.filter(each => ofRepository(each.area, repository)).forEach(each => {
      const week = weekIndex(weeks, each.at);
      if (week >= 0) reached.set(week, [...reached.get(week) ?? [], { kind, area: each.area }]);
    });
  });
  return reached;
}

const NEW_WEEKS = 4;

/** A repository whose first work was in the last four weeks. */
export function isNew(growth: GrowthDto | null, repository: string): boolean {
  if (growth === null || growth.weeks.length <= NEW_WEEKS) return false;
  const since = growth.weeks[growth.weeks.length - NEW_WEEKS];
  const items = growth.items.filter(item => sameName(item.repository, repository));
  return items.length > 0 && items.every(item => isoDay(new Date(item.at)) >= since);
}

/** A square's shade in the week: the same number has the same one every week, so weeks can be compared. */
export const weekShade = (count: number): 1 | 2 | 3 | 4 => count > 4 ? 4 : count > 2 ? 3 : count > 1 ? 2 : 1;

/** A square's shade in Growth, against the busiest one. */
export const heat = (count: number, busiest: number): 0 | 1 | 2 | 3 | 4 => count === 0 ? 0 : Math.min(4, Math.ceil(count / Math.max(1, busiest) * 4)) as 1 | 2 | 3 | 4;

export const matches = (item: WorkItem, pick: WorkPick, weeks: readonly string[] = []): boolean =>
  item.repository === pick.repository && (pick.kind === undefined || item.kind === pick.kind) && (pick.week === undefined || weekIndex(weeks, item.at) === pick.week);

export const samePick = (left: WorkPick | null, right: WorkPick | null): boolean =>
  left?.repository === right?.repository && left?.kind === right?.kind && left?.week === right?.week;

/** The most talked about first, then the biggest. */
export const byTalk = (items: readonly WorkItem[]): WorkItem[] =>
  items.toSorted((left, right) => right.comments - left.comments || right.additions + right.deletions - left.additions - left.deletions);

const count = (items: readonly WorkItem[], kind: WorkKind) => items.filter(item => item.kind === kind).length;

/** The week in words: what merged, what the user reviewed for others, and where most of it was. */
export function weekSentence(items: readonly WorkItem[], commits: ReadonlyMap<string, number>, name: (repository: string) => string): string {
  const [merged, reviewed, opened] = [count(items, 'merged'), count(items, 'reviewed'), count(items, 'opened')];
  const committed = [...commits.values()].reduce((sum, each) => sum + each, 0);
  const did = merged > 0 && reviewed > 0 ? `${merged} of your changes merged and you reviewed ${reviewed} for others.`
    : merged > 0 ? `${merged} of your changes merged.`
      : reviewed > 0 ? `You reviewed ${plural(reviewed, 'change')} for others.`
        : opened > 0 ? `You opened ${plural(opened, 'change')}.`
          : committed > 0 ? `${plural(committed, 'commit')} so far, nothing opened or merged yet.` : 'Nothing finished yet.';
  if (items.length < 3) return did;
  const busiest = repositories(items);
  const share = (names: string[]) => items.filter(item => names.includes(item.repository)).length / items.length;
  const most = [busiest.slice(0, 1), busiest.slice(0, 2)].find(names => share(names) > 0.5);
  return most === undefined ? did : `${did} ${share(most) === 1 ? 'All' : 'Most'} of it was in ${most.map(name).join(' and ')}.`;
}

const PACE_WEEKS = 4;

/** The weekly pace of the last four full weeks against the first four shown; a shorter history says its totals. */
export function growthSentence(growth: GrowthDto): string {
  const items = growthItems(growth);
  const month = monthName(growth.weeks[0]);
  const [merged, reviewed] = [count(items, 'merged'), count(items, 'reviewed')];
  const totals = `You ${[merged > 0 && `merged ${plural(merged, 'change')}`, reviewed > 0 && `reviewed ${merged > 0 ? reviewed : plural(reviewed, 'change')} for others`]
    .filter(Boolean).join(' and ')} since ${month}`;
  if (growth.weeks.length < 2 * PACE_WEEKS + 1) return `${totals}.`;
  const pace = (kind: WorkKind, from: number) => Math.round(items.filter(item => {
    const week = weekIndex(growth.weeks, item.at);
    return item.kind === kind && week >= from && week < from + PACE_WEEKS;
  }).length / PACE_WEEKS);
  // The running week is not over, so the last four before it say the pace.
  const last = growth.weeks.length - 1 - PACE_WEEKS;
  const against = (kind: WorkKind, where: string) => {
    const [before, now] = [pace(kind, 0), pace(kind, last)];
    return before === now ? '' : `, ${now > before ? 'up' : 'down'} from ${before === 0 ? 'none' : before}${where}`;
  };
  const [merges, reviews] = [pace('merged', last), pace('reviewed', last)];
  if (merges === 0 && reviews === 0) return `${totals}, with little in the last weeks.`;
  if (merges === 0) return `You review about ${plural(reviews, 'change')} a week${against('reviewed', ` in ${month}`)}.`;
  const merging = `You merge about ${plural(merges, 'change')} a week${against('merged', ` in ${month}`)}`;
  return reviews === 0 ? `${merging}.` : `${merging}, and review ${reviews}${against('reviewed', '')}.`;
}

/** The months over the weeks, each with how many weeks it spans; one that spans a single week has no room for its name. */
export function months(weeks: readonly string[]): { name: string; weeks: number }[] {
  const out: { month: string; weeks: number }[] = [];
  weeks.forEach(week => {
    const month = monthName(week, 'short');
    if (out.at(-1)?.month === month) out[out.length - 1].weeks++;
    else out.push({ month, weeks: 1 });
  });
  return out.map(each => ({ name: each.weeks > 1 ? each.month : '', weeks: each.weeks }));
}

/** "since September". */
export const sinceMonth = (growth: GrowthDto): string => `since ${monthName(growth.weeks[0])}`;

/** Where an item opens. */
export const itemTarget = (item: WorkItem): AgendaTargetDto => ({ kind: item.kind === 'issue' ? 'ISSUE' : 'PULL', workspaceId: item.workspaceId, repo: item.repository,
  number: Number(item.subject.slice(item.subject.lastIndexOf('#') + 1)), id: null, connectionId: null, cloudId: null });

/** The seven days from a week's Monday. */
export const weekDays = (from: string): { from: string; to: string } => ({ from: weekStart(from), to: shiftDay(weekStart(from), 6) });
