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
import { CircleDot, Eye, GitMerge, GitPullRequestArrow, MessageSquare, X, type LucideIcon } from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { plural } from '@shifting/ui/displayText';
import { LevelRings } from '../assistant/Lately';
import { MEDALS } from '../assistant/Medal';
import RepoAvatar from '../RepoAvatar';
import type { AgendaTargetDto, GrowthDto, MedalsDto } from '../types';
import { LEVEL_NAMES } from './DoneCard';
import { areaFolder, shortDay } from './today';
import {
  areasOf, byTalk, growthItems, heat, isNew, itemTarget, levelOf, levelsReached, matches, months, repositories, samePick, weekIndex,
  type WorkItem, type WorkKind, type WorkPick,
} from './workGrid';

const KINDS: Record<WorkKind, { icon: LucideIcon; tone: string; name: string; word: string }> = {
  merged: { icon: GitMerge, tone: 'is-merged', name: 'Merged', word: 'merged' },
  opened: { icon: GitPullRequestArrow, tone: 'is-open', name: 'Opened', word: 'opened' },
  reviewed: { icon: Eye, tone: '', name: 'Reviewed', word: 'reviewed' },
  issue: { icon: CircleDot, tone: 'is-open', name: 'Issues', word: 'opened' },
};
const COLUMNS: WorkKind[] = ['merged', 'opened', 'reviewed', 'issue'];
/** The repositories a grid shows before the rest are asked for. */
const ROWS = 8;

type GridProps = {
  pick: WorkPick | null;
  onPick: (pick: WorkPick | null) => void;
  /** A repository's short name, or its full one where two share it. */
  name: (repository: string) => string;
};

/** Picking what is picked already takes the pick back. */
const toggled = (current: WorkPick | null, next: WorkPick): WorkPick | null => samePick(current, next) ? null : next;

const counted = (count: number, kind: WorkKind): string => kind === 'issue' ? `${plural(count, 'issue')} opened` : `${count} ${KINDS[kind].word}`;

function Mark({ repository, size = 14 }: { repository: string; size?: number }) {
  const [owner, repo] = repository.split('/');
  return <RepoAvatar owner={owner} repo={repo ?? owner} size={size} radius={4} />;
}

/** The first rows, and a button for the rest. */
function useRows(names: string[]): { shown: string[]; more: ReactNode } {
  const [all, setAll] = useState(false);
  const left = names.length - ROWS;
  return { shown: all ? names : names.slice(0, ROWS),
    more: left > 0 && !all && <button type="button" className="home-week__link is-rows" onClick={() => setAll(true)}>{plural(left, 'more repository', 'more repositories')}</button> };
}

/** The week by repository and kind of work; a number lists what it counts. */
export function WeekTable({ items, commits, growth, pick, onPick, name }: GridProps & {
  items: WorkItem[];
  commits: ReadonlyMap<string, number>;
  growth: GrowthDto | null;
}) {
  const { shown, more } = useRows(repositories(items, commits));
  const of = (repository: string | null, kind: WorkKind) => items.filter(item => item.kind === kind && (repository === null || item.repository === repository)).length;
  const columns = COLUMNS.filter(kind => kind !== 'issue' || of(null, 'issue') > 0);
  const committed = [...commits.values()].reduce((sum, count) => sum + count, 0);
  const busiest = Math.max(1, ...shown.flatMap(repository => columns.map(kind => of(repository, kind))));
  return (
    <div className="home-week__grid">
      <table className="home-week__table" aria-label="This week by repository and kind of work">
        <thead>
          <tr>
            <th scope="col" className="is-repo">Repository</th>
            {columns.map(kind => {
              const Icon = KINDS[kind].icon;
              return <th key={kind} scope="col" title={KINDS[kind].name}><span>{KINDS[kind].name}</span><Icon size={14} aria-hidden="true" /></th>;
            })}
            {committed > 0 && <th scope="col">Commits</th>}
          </tr>
        </thead>
        <tbody>
          {shown.map(repository => {
            const on = samePick(pick, { repository });
            return (
              <tr key={repository}>
                <th scope="row" className="is-repo">
                  <button type="button" className={`home-week__repo${on ? ' is-on' : ''}`} aria-pressed={on} title={repository} onClick={() => onPick(toggled(pick, { repository }))}>
                    <Mark repository={repository} /><span className="home-week__cut">{name(repository)}</span>
                    {isNew(growth, repository) && <span className="home-week__fresh">new</span>}
                  </button>
                </th>
                {columns.map(kind => {
                  const count = of(repository, kind);
                  const cell = { repository, kind };
                  const chosen = samePick(pick, cell);
                  return (
                    <td key={kind}>
                      {count > 0 && (
                        <button type="button" className={`home-week__cell is-h${heat(count, busiest)}${chosen ? ' is-on' : ''}`} aria-pressed={chosen}
                          aria-label={`${counted(count, kind)} in ${name(repository)}`} title={`${counted(count, kind)} in ${name(repository)}`}
                          onClick={() => onPick(toggled(pick, cell))}>{count}</button>
                      )}
                    </td>
                  );
                })}
                {committed > 0 && <td className="is-quiet">{commits.get(repository)?.toLocaleString('en-US')}</td>}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="is-repo">All</th>
            {columns.map(kind => <td key={kind}>{of(null, kind) || ''}</td>)}
            {committed > 0 && <td>{committed.toLocaleString('en-US')}</td>}
          </tr>
        </tfoot>
      </table>
      {more}
    </div>
  );
}

const weekName = (weeks: readonly string[], week: number): string => week === weeks.length - 1 ? 'this week' : `week of ${shortDay(`${weeks[week]}T00:00`)}`;

/** Growth by repository and week, darker for more merged and reviewed; a diamond marks a week an area reached a new level. */
export function GrowthTable({ growth, medals, pick, onPick, name }: GridProps & { growth: GrowthDto; medals: MedalsDto | null }) {
  const items = growthItems(growth);
  const { weeks } = growth;
  const names = repositories(items);
  const { shown, more } = useRows(names);
  const counts = new Map(names.map(repository => [repository, weeks.map((): { merged: number; reviewed: number } => ({ merged: 0, reviewed: 0 }))]));
  items.forEach(item => {
    const cell = counts.get(item.repository)?.[weekIndex(weeks, item.at)];
    if (cell !== undefined) cell[item.kind === 'merged' ? 'merged' : 'reviewed']++;
  });
  const busiest = Math.max(1, ...shown.flatMap(repository => counts.get(repository)?.map(cell => cell.merged + cell.reviewed) ?? []));
  return (
    <div className="home-week__grid">
      <div className="home-week__weeks" style={{ '--weeks': weeks.length } as CSSProperties} role="group" aria-label="Merged and reviewed by repository and week">
        <span />
        {months(weeks).map((month, index) => <span key={index} className="home-week__month" style={{ gridColumn: `span ${month.weeks}` }}>{month.name}</span>)}
        <span />
        {shown.map(repository => {
          const on = samePick(pick, { repository });
          const reached = levelsReached(medals, weeks, repository);
          const cells = counts.get(repository) ?? [];
          return [
            <button key={repository} type="button" className={`home-week__repo${on ? ' is-on' : ''}`} aria-pressed={on} title={repository} onClick={() => onPick(toggled(pick, { repository }))}>
              <LevelRings level={levelOf(growth, repository)} /><span className="home-week__cut">{name(repository)}</span>
            </button>,
            ...cells.map((cell, week) => {
              const total = cell.merged + cell.reviewed;
              const chosen = samePick(pick, { repository, week });
              const levels = reached.get(week) ?? [];
              const tip = [`${name(repository)}, ${weekName(weeks, week)}`, `${cell.merged} merged`, `${cell.reviewed} reviewed`,
                ...levels.map(level => `${MEDALS[level.kind].name} in ${areaFolder(level.area)}`)].join(' · ');
              return (
                <button key={`${repository}:${week}`} type="button" className={`home-week__square is-h${heat(total, busiest)}${chosen ? ' is-on' : ''}`} disabled={total === 0}
                  aria-pressed={chosen} aria-label={tip} title={tip} onClick={() => onPick(toggled(pick, { repository, week }))}>
                  {levels.length > 0 && <span className="home-week__diamond" />}
                </button>
              );
            }),
            <span key={`${repository}:total`} className="home-week__total">{cells.reduce((sum, cell) => sum + cell.merged + cell.reviewed, 0)}</span>,
          ];
        })}
      </div>
      {more}
      <div className="home-week__key" aria-hidden="true">
        <span>Fewer<span className="home-week__ramp">{[1, 2, 3, 4].map(level => <i key={level} className={`is-h${level}`} />)}</span>more, merged and reviewed</span>
        <span><i className="home-week__diamond" />a new level</span>
      </div>
    </div>
  );
}

/** What a pick is called over its list. */
function pickTitle(pick: WorkPick, weeks: readonly string[], name: (repository: string) => string): string {
  const where = name(pick.repository);
  if (pick.kind !== undefined) return pick.kind === 'issue' ? `Issues opened in ${where}` : `${KINDS[pick.kind].name} in ${where}`;
  return pick.week === undefined ? where : `${where}, ${weekName(weeks, pick.week)}`;
}

/** A repository's areas and the user's level in each, over what they did there. */
const AREAS = 4;
const FIRST = 4;
const PAGE = 12;

/** Beside a grid: what is picked there, or the user's own work people talked about most. */
export function WorkList({ items, growth, weeks = [], pick, pages, onMore, onPick, name, onOpen }: GridProps & {
  items: WorkItem[];
  growth: GrowthDto | null;
  /** Growth's weeks, while its grid shows. */
  weeks?: readonly string[];
  /** How many times the list was asked for more. */
  pages: number;
  onMore: () => void;
  onOpen: (target: AgendaTargetDto) => void;
}) {
  const whole = weeks.length > 0 && pick !== null && pick.kind === undefined && pick.week === undefined;
  const areas = whole ? areasOf(growth, pick.repository).slice(0, AREAS) : [];
  const found = byTalk(items.filter(item => pick === null ? item.kind !== 'reviewed' : matches(item, pick, weeks)));
  const shown = found.slice(0, (pick === null || whole ? FIRST - 1 : FIRST) + pages * PAGE);
  if (found.length === 0) return null;
  return (
    <section className="home-week__side" aria-label={pick === null ? 'Your most talked-about work' : pickTitle(pick, weeks, name)}>
      <h3 className="home-week__label">
        <span className="home-week__cut">{pick === null ? 'Your most talked-about work' : pickTitle(pick, weeks, name)}</span>
        {pick !== null && (whole ? (['merged', 'reviewed'] as const).map(kind => {
          const Icon = KINDS[kind].icon;
          const count = found.filter(item => item.kind === kind).length;
          return count > 0 && <span key={kind} className="home-week__count" title={counted(count, kind)}><Icon size={12} aria-hidden="true" />{count}</span>;
        }) : <span className="home-week__count">{found.length}</span>)}
        {pick !== null && <button type="button" className="home-week__clear" aria-label="Show all" title="Show all" onClick={() => onPick(null)}><X size={14} aria-hidden="true" /></button>}
      </h3>
      {areas.length > 0 && (
        <div className="home-week__areas" role="list" aria-label={`Your level in ${name(pick?.repository ?? '')}`}>
          {areas.map(area => (
            <div key={area.key} role="listitem"><LevelRings level={area.level} /><span className="home-week__cut" title={area.key}>{areaFolder(area.key)}</span><span>{LEVEL_NAMES[area.level]}</span></div>
          ))}
        </div>
      )}
      <div className="home-week__list">
        {shown.map(item => <Work key={item.subject} item={item} near={pick !== null} name={name} onOpen={onOpen} />)}
        {pick !== null && found.length > shown.length && <button type="button" className="home-week__link" onClick={onMore}>{found.length - shown.length} more</button>}
      </div>
    </section>
  );
}

/** One change or issue: its title, then where it is, whose, how much was said and its size. */
function Work({ item, near, name, onOpen }: { item: WorkItem; near: boolean; name: (repository: string) => string; onOpen: (target: AgendaTargetDto) => void }) {
  const { icon: Icon, tone } = KINDS[item.kind];
  const number = item.subject.slice(item.subject.lastIndexOf('#'));
  const tip = [item.title, item.subject, item.author !== null && `by ${item.author}`, item.said ?? { merged: 'Merged', opened: 'Opened', reviewed: 'Reviewed', issue: 'Issue you opened' }[item.kind],
    item.comments > 0 && plural(item.comments, 'comment')].filter(Boolean).join(' · ');
  return (
    <button type="button" className="home-week__work" title={tip} onClick={() => onOpen(itemTarget(item))}>
      <Icon size={16} className={tone} aria-hidden="true" />
      <span className="home-week__title">{item.title}</span>
      <span className="home-week__meta">
        <span className="home-week__ref">{!near && <Mark repository={item.repository} />}<span className="home-week__cut">{near ? number : `${name(item.repository)} ${number}`}</span></span>
        {near && item.author !== null && <span className="home-week__cut">{item.author}</span>}
        {item.comments > 0 && <span className="home-week__talked"><MessageSquare size={12} aria-hidden="true" />{item.comments}</span>}
        {item.additions + item.deletions > 0 && (
          <span className="home-week__size">
            {item.additions > 0 && <span className="is-added">+{item.additions.toLocaleString('en-US')}</span>}
            {item.deletions > 0 && <span className="is-removed">−{item.deletions.toLocaleString('en-US')}</span>}
          </span>
        )}
      </span>
    </button>
  );
}
