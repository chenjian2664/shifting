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
import { Timeline, TimelineGroup, TimelineItem } from '@shifting/ui/slate';
import { plural } from '@shifting/ui/displayText';
import { AlarmClock, ArrowRight, CalendarClock, RotateCcw } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { openTarget } from '../home/TodayList';
import type { CalendarFinishedDto, CalendarMeetingDto, ReminderDto } from '../types';
import { MedalLines } from './DayMedals';
import { finishedTarget, Nothing, tint } from './DayView';
import { clock24, coversDay, meetingOnDay, spanCounts } from './day';
import { KINDS, daysAfter, refShort, sameMonth, shade, viewTitle, weekdayDate, weekdayName, type CalendarData } from './model';
import { reminderKey, remindersOn } from './Reminders';
import { leadOf, monthStops, stopCounts, type DayMedal, type Stop } from './timeline';

/** What the month's column draws from. */
type MonthTimelineProps = {
  /** The picked day, which the column brings into view. */
  day: string;
  data: CalendarData;
  /** All that the month's days hold was read, so one without anything is empty. */
  known: boolean;
  now: Date;
  meetings: CalendarMeetingDto[];
  reminders: ReminderDto[];
  showWork: boolean;
  medals: ReadonlyMap<string, DayMedal[]>;
  /** The day shown whole, at its stop. */
  opened: string | null;
  /** The day under the pointer, in the grid or here. */
  near: string | null;
  onNear: (day: string | null) => void;
  onPick: (day: string) => void;
  onOpenDay: (day: string) => void;
};

/** The month so far in counts over its days as a timeline: what each finished, then from now on what comes. */
export function MonthTimeline(props: MonthTimelineProps) {
  const { day, data, known, now, meetings, reminders, showWork, medals, opened } = props;
  const days = useRef<HTMLDivElement>(null);
  const stops = monthStops({ cursor: day, data, meetings, reminders, showWork, medals, opened });
  useStopInView(days, { day, opened, today: data.today, held: stops.length + dayRows(data.today, props).length + (medals.get(data.today)?.length ?? 0) });
  const past = [...data.days.values()].filter(each => sameMonth(each.day, day) && daysAfter(each.day, data.today) <= 0);
  const counts = showWork ? spanCounts(past, meetings.filter(meeting => sameMonth(meeting.start.slice(0, 10), day)), now) : [];
  const month = viewTitle('month', day).split(' ')[0];
  return (
    <aside className="cal-side cal-tl" aria-label={`${month}, day by day`}>
      <div className="cal-side__head">
        <h2>{month}</h2>
        {sameMonth(day, data.today) && <span className="cal-muted">so far</span>}
      </div>
      {counts.length > 0 && (
        <div className="cal-counts">
          {counts.map(count => {
            const Icon = count.icon;
            return (
              <div key={count.key} className="cal-counts__cell" title={count.tip}>
                <span className={`cal-ink is-${count.tone}`}><Icon size={14} aria-hidden="true" /></span>
                <span className="cal-counts__n">{count.total}</span>
                <span className="cal-muted cal-small">{count.word}</span>
              </div>
            );
          })}
        </div>
      )}
      <div ref={days} className="cal-tl__days">
        {stops.length === 0 ? <Nothing known={known} failed={data.failed}>Nothing in this month</Nothing> : (
          <Timeline aria-label={`${month}, oldest first`}>
            {stops.map(stop => (
              <Fragment key={stop.day}>
                {stop.stretch !== null && <TimelineGroup label={stop.stretch} />}
                <DayStop {...props} stop={stop} />
              </Fragment>
            ))}
          </Timeline>
        )}
      </div>
    </aside>
  );
}

/**
 * Keeps the picked day's stop in sight: today with the days before it over it, any other day near the top. A month opens without a move, and
 * while what it holds comes in, `held` counts its days and what today holds, and the stop finds its place again, unless the user has scrolled.
 */
function useStopInView(box: RefObject<HTMLDivElement | null>, { day, opened, today, held }: { day: string; opened: string | null; today: string; held: number }): void {
  const last = useRef<{ day: string; opened: string | null; touched: boolean }>({ day: '', opened: null, touched: false });
  useEffect(() => {
    const list = box.current;
    const touch = () => { last.current.touched = true; };
    const kinds = ['wheel', 'pointerdown', 'keydown'] as const;
    kinds.forEach(kind => list?.addEventListener(kind, touch, { passive: true }));
    return () => kinds.forEach(kind => list?.removeEventListener(kind, touch));
  }, [box]);
  useLayoutEffect(() => {
    const list = box.current;
    const same = last.current.day === day && last.current.opened === opened;
    if (list === null || same && last.current.touched) return;
    const moved = !same && last.current.day.slice(0, 7) === day.slice(0, 7);
    last.current = { day, opened, touched: false };
    const stop = list.querySelector<HTMLElement>(`[data-day="${day}"]`);
    const over = stop === null ? 0 : day === today ? Math.max(40, (list.clientHeight - stop.offsetHeight) * 0.72) : 44;
    const top = stop === null ? 0 : list.scrollTop + stop.getBoundingClientRect().top - list.getBoundingClientRect().top - over;
    list.scrollTo({ top, behavior: moved && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' });
  }, [box, day, opened, today, held]);
}

type Row = { key: string; at: number; time: string; allDay: boolean; title: string; tip: string; mark: ReactNode; meeting: boolean; done: boolean; open: () => void };

/** A day in time order: its meetings, reminders, what it finished and what comes back. */
function dayRows(day: string, { data, meetings, reminders, showWork, onOpenDay }: MonthTimelineProps): Row[] {
  const start = new Date(`${day}T00:00:00`).getTime();
  const after = daysAfter(day, data.today);
  const open = () => onOpenDay(day);
  const meeting = (each: CalendarMeetingDto): Row => ({ key: `m:${each.calendarKey}|${each.id}`, at: each.allDay ? start : Date.parse(each.start), time: each.allDay ? 'All day' : clock24(each.start),
    allDay: each.allDay, title: each.title || '(no title)', tip: each.title, mark: <span className="cal-dot" style={tint(each.color)} aria-hidden="true" />, meeting: true, done: false, open });
  const rows: Row[] = [
    ...meetings.filter(each => coversDay(each, day) || meetingOnDay(each, day) && !each.declined).map(meeting),
    ...remindersOn(reminders, day).map((reminder): Row => ({ key: `r:${reminderKey(reminder)}`, at: Date.parse(reminder.at), time: clock24(reminder.at), allDay: false, title: reminder.title,
      tip: `Reminder: ${reminder.title}`, mark: <AlarmClock size={14} className="cal-ink is-yellow" aria-hidden="true" />, meeting: false, done: reminder.doneAt !== null, open })),
  ];
  if (showWork && after <= 0) (data.days.get(day)?.finished ?? []).forEach((row, index) => rows.push(finishedRow(row, index, start, open)));
  if (showWork && after >= 0) {
    (data.dated.get(day) ?? []).forEach((each, index) => rows.push({ key: `d:${index}`, at: each.at ?? start, time: each.at === null ? 'Kept' : clock24(each.at), allDay: false,
      title: `Back: ${each.title}`, tip: each.title, mark: <RotateCcw size={14} className="cal-ink cal-muted" aria-hidden="true" />, meeting: false, done: false, open }));
  }
  return rows.sort((a, b) => a.at - b.at);
}

function finishedRow(row: CalendarFinishedDto, index: number, start: number, openDay: () => void): Row {
  const Icon = KINDS[row.kind].icon;
  const target = finishedTarget(row);
  return { key: `f:${index}`, at: row.at === null ? start : Date.parse(row.at), time: row.at === null ? '' : clock24(row.at), allDay: false, title: row.title, tip: rowTip(row),
    mark: <Icon size={14} className={`cal-ink is-${KINDS[row.kind].tone}`} aria-hidden="true" />, meeting: false, done: false, open: target === null ? openDay : () => openTarget(target) };
}

const rowTip = (row: CalendarFinishedDto): string => [KINDS[row.kind].verb || 'Merged', row.title, refShort(row.subject)].filter(part => part !== '').join(' · ');

const COUNTS = ['merged', 'opened', 'reviewed'] as const;
/** The rows an opened day shows before the rest are asked for. */
const ROWS = 12;

/** A day on the line: its counts, the change it is told by and its medals; opened, all of it in time order. Today also holds what is left. */
function DayStop({ stop, ...props }: MonthTimelineProps & { stop: Stop }) {
  const { data, known, now, opened, near, day: picked, onNear, onPick, onOpenDay } = props;
  const { day, finished, medals, meetings } = stop;
  const [all, setAll] = useState(false);
  const after = daysAfter(day, data.today);
  const [today, coming, open] = [after === 0, after > 0, opened === day];
  const counts = stopCounts(finished);
  const lead = open || coming ? null : leadOf(finished, data.viewer);
  const rows = open || today || coming ? dayRows(day, props) : [];
  const past = coming || !open ? [] : today ? rows.filter(row => row.at < now.getTime()) : rows;
  const next = coming ? open ? rows : rows.filter(row => !row.meeting || row.allDay) : today ? rows.filter(row => row.at >= now.getTime()) : [];
  const cut = !all && past.length > ROWS + 2;
  const said = COUNTS.filter(kind => counts[kind] > 0).map(kind => `${counts[kind]} ${kind}`).join(', ');
  return (
    <TimelineItem data-day={day} current={today} className={`${coming ? 'is-coming' : ''}${picked === day ? ' is-picked' : ''}${near === day ? ' is-near' : ''}`}
      onMouseEnter={() => onNear(day)} onMouseLeave={() => onNear(null)} icon={<span className={`cal-node is-h${shade(finished.length)}`}>{Number(day.slice(8))}</span>}
      action={(
        <button type="button" className="cal-tl__head" aria-expanded={open} aria-label={`${weekdayDate(day)}${said === '' ? '' : `: ${said}`}`} onClick={() => { setAll(false); onPick(day); }}
          onDoubleClick={() => onOpenDay(day)}>
          <span className="cal-tl__day">{today ? 'Today' : weekdayName(day)}</span>
          {!coming && COUNTS.map(kind => {
            const { icon: Icon, tone } = KINDS[kind];
            return <span key={kind} className="cal-tl__count" title={counts[kind] > 0 ? `${counts[kind]} ${kind}` : undefined}>{counts[kind] > 0 && <><Icon size={12} className={`cal-ink is-${tone}`} aria-hidden="true" />{counts[kind]}</>}</span>;
          })}
          {coming && !open && meetings > 0 && <span className="cal-tl__count is-last" title={plural(meetings, 'meeting')}><CalendarClock size={12} aria-hidden="true" />{meetings}</span>}
        </button>
      )}>
      {lead !== null && <Lead row={lead} rest={finished.length - 1} onMore={() => onPick(day)} />}
      {(cut ? past.slice(0, ROWS) : past).map(row => <TimeRow key={row.key} row={row} />)}
      {cut && <button type="button" className="cal-tl__more is-rows" onClick={() => setAll(true)}>{past.length - ROWS} more</button>}
      <MedalLines medals={medals} />
      {today && <div className="cal-side__now" aria-label={`Now, ${clock24(now)}`}><span>{clock24(now)}</span></div>}
      {next.map(row => <TimeRow key={row.key} row={row} />)}
      {open && rows.length === 0 && <Nothing known={known} failed={data.failed}>Nothing on this day</Nothing>}
      {open && <button type="button" className="cal-side__open" onClick={() => onOpenDay(day)}>Open day<ArrowRight size={14} aria-hidden="true" /></button>}
    </TimelineItem>
  );
}

function Lead({ row, rest, onMore }: { row: CalendarFinishedDto; rest: number; onMore: () => void }) {
  const Icon = KINDS[row.kind].icon;
  const target = finishedTarget(row);
  const what = <><Icon size={14} className={`cal-ink is-${KINDS[row.kind].tone}`} aria-hidden="true" /><span className="cal-tl__title">{row.title}</span></>;
  const where = refShort(row.subject) || (row.repository ?? '');
  return (
    <div>
      {target === null ? <div className="cal-tl__work" title={rowTip(row)}>{what}</div>
        : <button type="button" className="cal-tl__work" title={rowTip(row)} onClick={() => openTarget(target)}>{what}</button>}
      {(where !== '' || rest > 0) && (
        <div className="cal-tl__sub"><span className="cal-tl__ref">{where}</span>{rest > 0 && <button type="button" className="cal-tl__more" onClick={onMore}>{rest} more</button>}</div>
      )}
    </div>
  );
}

function TimeRow({ row }: { row: Row }) {
  return (
    <button type="button" className={`cal-tl__row${row.done ? ' is-done' : ''}`} title={row.tip} onClick={row.open}>
      <span className={`cal-tl__time${row.allDay ? ' is-words' : ''}`}>{row.time}</span>{row.mark}<span className="cal-tl__title">{row.title}</span>
    </button>
  );
}
