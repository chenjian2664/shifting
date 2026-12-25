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
import { Button, Failure, Loading } from '@shifting/ui/slate';
import { CalendarRange, Compass } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Medal, MEDALS } from '../assistant/Medal';
import { MedalCards, MilestoneList } from '../assistant/Medals';
import { useLately } from '../assistant/useLately';
import { medalPlace, useMedals } from '../assistant/useMedals';
import { isoDay } from '../recent/model';
import { Segmented } from '../settings/primitives';
import type { AgendaItemDto, AgendaTargetDto, MedalKind, RecapDto } from '../types';
import '../css/week.css';
import { CardHead } from './HomeCard';
import { useCardAsk } from './askInCard';
import { areaNames } from './today';
import type { TodayAgenda } from './useTodayAgenda';
import { useWeekWork } from './useWeekWork';
import { GrowthTable, WeekTable, WorkList } from './WeekGrid';
import { growthItems, growthSentence, repositories, sinceMonth, weekCommits, weekDays, weekItems, weekSentence, type WorkPick } from './workGrid';

/** The newest medals Week shows; Growth has them all. */
const MEDALS_SHOWN = 2;
const VIEWS: { value: 'week' | 'growth'; label: string }[] = [{ value: 'week', label: 'Week' }, { value: 'growth', label: 'Growth' }];

/** The week's days as the system writes a range, such as "Oct 5 – 9". */
const days = (from: string, to: string) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).formatRange(new Date(`${from}T12:00:00`), new Date(`${to}T12:00:00`));

/**
 * Week and Growth: what the user did by repository, this week by kind of work and over half a year week by week, each beside the work
 * behind its numbers. The medals, what to learn next and the week's report stand under them.
 */
export default function WeekCard({ today, recap, viewer, growth: opened, onGrowth, onOpen, onReport }: {
  today: TodayAgenda;
  recap: RecapDto | null;
  viewer: string | null;
  /** Growth in place of the week, and the medal it is open on. */
  growth: { medal: MedalKind | null } | null;
  onGrowth: (growth: { medal: MedalKind | null } | null) => void;
  onOpen: (target: AgendaTargetDto) => void;
  /** Writes the report of the week starting that Monday, after its hold. */
  onReport: (week: string) => void;
}) {
  const ask = useCardAsk({ id: 'week', itemRef: 'week', visible: 'week', agents: [], about: 'this week' });
  const { medals } = useMedals();
  const cold = useLately();
  const week = recap?.week ?? null;
  const { from, to } = weekDays(week?.from ?? isoDay(new Date()));
  const { days: read, issues, growth: grown } = useWeekWork(from, to);
  const growth = grown.value;
  // A pick, and how often its list was asked for more, last until the other view or another pick.
  const [chosen, setChosen] = useState<{ pick: WorkPick | null; pages: number }>({ pick: null, pages: 0 });
  const pickNow = (pick: WorkPick | null) => setChosen({ pick, pages: 0 });
  const show = (next: { medal: MedalKind | null } | null) => { pickNow(null); onGrowth(next); };
  const over = opened !== null;
  const { value, unread, again } = over ? grown : read;
  const items = over ? growth === null ? [] : growthItems(growth) : weekItems(read.value ?? [], issues, viewer);
  const commits = weekCommits(over ? [] : read.value ?? []);
  const name = areaNames([...new Set([...repositories(items, commits), ...growth?.items.map(item => item.repository) ?? []])]);
  const next = today.agenda?.items.find(item => item.reason === 'explore' && item.status === 'open');
  const grid = { pick: chosen.pick, onPick: pickNow, name };
  const empty = items.length === 0 && commits.size === 0;
  // A new user's first action trades the medals for its dated milestones, and there is no Learn next yet.
  const since = cold?.cold === true ? cold.since : null;
  return (
    <article className={`home-week${ask.active ? ' is-asking' : ''}`} aria-label="Week">
      <CardHead kind={{ label: over ? 'Growth' : 'Week', icon: CalendarRange }}
        lead={over ? growth !== null && !empty && <span className="home-week__when">{sinceMonth(growth)}</span> : week !== null && <span className="home-week__when">{days(week.from, week.to)}</span>}
        meta={<>{ask.back}<Segmented label="Show" value={over ? 'growth' : 'week'} options={VIEWS} onChange={view => show(view === 'growth' ? { medal: null } : null)} /></>} />
      {unread !== null ? <Failure line title={over ? 'Couldn’t load your growth' : 'Couldn’t load your week'} why={unread} onRetry={again} />
        : value === null ? <Loading className="p-0">{over ? 'Loading your growth…' : 'Loading your week…'}</Loading> : (
        <p className="home-week__line">{over ? empty || growth === null ? 'Growth starts with your first finished work: a review whose pull request merges, or your own change merging.' : growthSentence(growth)
          : weekSentence(items, commits, name)}</p>
      )}
      {ask.active ? <div className="home-week__talk">{ask.thread}</div> : (
        <div className="home-week__body">
          {!empty && (
            <div className={`home-week__split${chosen.pages > 0 ? ' is-long' : ''}`}>
              {over ? growth !== null && <GrowthTable {...grid} growth={growth} medals={medals} /> : <WeekTable {...grid} items={items} commits={commits} growth={growth} />}
              <WorkList {...grid} key={over ? 'growth' : 'week'} items={items} growth={growth} weeks={over ? growth?.weeks : undefined} pages={chosen.pages}
                onMore={() => setChosen(current => ({ ...current, pages: current.pages + 1 }))} onOpen={onOpen} />
            </div>
          )}
          {over ? <>
            {medals !== null && medals.medals.length > 0 && (since !== null ? (
              <section className="home-week__section" aria-label="Milestones">
                <h3 className="home-week__label">Milestones</h3>
                <MilestoneList medals={medals} />
              </section>
            ) : (
              <MedalSection count={medals.medals.reduce((sum, medal) => sum + medal.earned.length, 0)} asked={opened.medal}>
                <MedalCards medals={medals} levels={new Map(growth?.areas.map(area => [area.key, area.level]))} opened={opened.medal} onOpen={medal => onGrowth({ medal })} />
              </MedalSection>
            ))}
            {since === null && next !== undefined && <LearnNext item={next} onOpen={onOpen} />}
          </> : (
            <div className="home-week__tail">
              {medals !== null && medals.medals.length > 0 && <NewestMedals medals={medals} onAll={() => show({ medal: null })} />}
              {next !== undefined && <LearnNext item={next} onOpen={onOpen} />}
            </div>
          )}
        </div>
      )}
      {!ask.active && ask.line}
      {!ask.active && !over && week !== null && (
        <footer className="home-week__foot"><Button size="sm" type="button" onClick={() => onReport(from)}>Write weekly report</Button></footer>
      )}
    </article>
  );
}

/** All the medals; one asked for by name, as a new medal's pop-up does, comes into view. */
function MedalSection({ count, asked, children }: { count: number; asked: MedalKind | null; children: ReactNode }) {
  const section = useRef<HTMLElement>(null);
  const first = useRef(asked);
  useEffect(() => { if (first.current !== null) section.current?.scrollIntoView({ block: 'nearest' }); }, []);
  return (
    <section ref={section} className="home-week__section" aria-label="Medals">
      <h3 className="home-week__label">Medals<span className="home-week__count">{count} earned</span></h3>
      {children}
    </section>
  );
}

function NewestMedals({ medals, onAll }: { medals: NonNullable<ReturnType<typeof useMedals>['medals']>; onAll: () => void }) {
  const seen = Date.parse(medals.seen);
  const earned = medals.medals.flatMap(({ kind, earned: each }) => each.map(one => ({ kind, ...one }))).sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
  const shown = earned.slice(0, MEDALS_SHOWN);
  return (
    <section className="home-week__section" aria-label="Newest medals">
      <h3 className="home-week__label">Newest medals
        {earned.length > MEDALS_SHOWN && <button type="button" className="home-week__link" aria-label={`Show all ${earned.length} medals`} onClick={onAll}>All {earned.length}</button>}
      </h3>
      <div className="home-week__medals" role="list" aria-label="Medals">
        {shown.map(each => (
          <div key={`${each.kind}:${each.area}:${each.at}`} role="listitem" className="home-week__medal"
            title={`${MEDALS[each.kind].name}: earned in ${medalPlace(each.kind, each)} on ${new Date(each.at).toLocaleDateString()}`}>
            <Medal kind={each.kind} size={36} />
            <span className="home-week__medal-said">
              <span className="home-week__medal-name"><span>{MEDALS[each.kind].name}</span>
                {Date.parse(each.at) > seen && <span className="home-week__new" role="img" aria-label="new" />}</span>
              <span className="home-week__medal-where">{medalPlace(each.kind, each)}</span>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Today's pick from a part of the code the user has not worked in yet. */
function LearnNext({ item, onOpen }: { item: AgendaItemDto; onOpen: (target: AgendaTargetDto) => void }) {
  return (
    <section className="home-week__section" aria-label="Learn next">
      <h3 className="home-week__label">Learn next</h3>
      <div className="home-week__learn">
        <span className="home-head__tile" aria-hidden="true"><Compass size={16} /></span>
        <span className="home-week__learn-said">
          <button type="button" className="home-week__next" title={`Open ${item.title}`} onClick={() => onOpen(item.target)}>{item.title}</button>
          {item.why !== '' && <span className="home-week__why">{item.why}</span>}
        </span>
      </div>
    </section>
  );
}
