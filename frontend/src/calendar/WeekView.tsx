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

import { weekdayDate } from '@shifting/ui/displayText';
import { shiftDay } from '../recent/model';
import type { CalendarDayDto, CalendarMeetingDto } from '../types';
import { HOUR, coversDay } from './day';
import { DayColumn, DayPanel, Hours, PickPopover, Problems, UntimedChips, tint, untimedOf, useWorkingDay, type DayViewProps } from './DayView';
import { useOpenCard } from './GridCard';
import { MedalMarks } from './DayMedals';
import { KINDS, WEEKDAY_SHORT, daysAfter, shade, viewTitle } from './model';
import { leadOf, stopCounts, type DayMedal } from './timeline';

export type WeekViewProps = DayViewProps & {
  /** The week's Monday. */
  from: string;
  onSelect: (day: string) => void;
  onOpenDay: (day: string) => void;
};

/** Seven days on one time grid under a line that runs from day to day through what each finished, with the picked day beside them. */
export function WeekView(props: WeekViewProps) {
  return <>
    <main className="cal-main"><WeekGrid {...props} />{props.sheet}</main>
    {!props.folded && (
      <div className="cal-col">
        {props.side ?? <DayPanel day={props.day} data={props.data} now={props.now} meetings={props.meetings} medals={props.medals.get(props.day)}
          onOpenDay={() => props.onOpenDay(props.day)} />}{props.foot}
      </div>
    )}
  </>;
}

/** The all-day meetings in rows, each across the days it covers, so two never share a cell. */
function allDayRows(meetings: CalendarMeetingDto[], days: string[]): { meeting: CalendarMeetingDto; first: number; last: number; row: number }[] {
  const rows: boolean[][] = [];
  return meetings.filter(meeting => days.some(day => coversDay(meeting, day))).map(meeting => {
    const covered = days.map(day => coversDay(meeting, day));
    const first = covered.indexOf(true);
    const last = covered.lastIndexOf(true);
    let row = rows.findIndex(taken => taken.slice(first, last + 1).every(used => !used));
    if (row < 0) row = rows.push(days.map(() => false)) - 1;
    for (let index = first; index <= last; index += 1) rows[row][index] = true;
    return { meeting, first, last, row };
  });
}

function WeekGrid({ from, day: selected, data, now, meetings, problems, onReadAgain, showWork, openMeeting, onPickMeeting, reminders, openReminder, onPickReminder, popover, onMark,
  onStart, medals, onSelect }: WeekViewProps) {
  const scroller = useWorkingDay(meetings !== null);
  const pick = useOpenCard(from);
  const days = Array.from({ length: 7 }, (_, index) => shiftDay(from, index));
  const allDay = allDayRows(meetings ?? [], days);
  const meetingRows = allDay.reduce((rows, chip) => Math.max(rows, chip.row + 1), 0);
  const column = { data, now, meetings, showWork, openMeeting, onPickMeeting, reminders, openReminder, onPickReminder, onOpenPick: pick.open };
  const untimed = days.map(day => untimedOf({ day, ...column }));
  return (
    <section className="cal-day cal-week" aria-label={viewTitle('week', from)}>
      <Problems problems={problems} onReadAgain={onReadAgain} />
      <div className="cal-week__head">
        <span />
        {days.map((day, index) => {
          const past = showWork && daysAfter(day, data.today) <= 0;
          return <WeekStop key={day} day={day} name={WEEKDAY_SHORT[index]} today={data.today} read={past ? data.days.get(day) : undefined} viewer={data.viewer}
            medals={past ? medals.get(day) : undefined} selected={day === selected} onSelect={onSelect} />;
        })}
      </div>
      {meetingRows + untimed.reduce((sum, { picks, dated }) => sum + picks.length + dated.length, 0) > 0 && <div className="cal-week__allday">
        <span className="cal-day__label">All day</span>
        <div className="cal-week__chips">
          {allDay.map(({ meeting, first, last, row }) => (
            <button key={`${meeting.calendarKey}|${meeting.id}`} type="button" className={`cal-allday${openMeeting === meeting.id ? ' is-on' : ''}`} title={meeting.title}
              style={{ ...tint(meeting.color), gridColumn: `${first + 1} / ${last + 2}`, gridRow: row + 1 }} onClick={click => onPickMeeting(meeting, click)}>
              <span className="cal-cut">{meeting.title || '(no title)'}</span>
            </button>
          ))}
          {days.map((day, index) => (
            <UntimedChips key={day} {...untimed[index]} onOpenPick={pick.open} style={offset => ({ gridColumn: index + 1, gridRow: meetingRows + 1 + offset })} />
          ))}
        </div>
      </div>}
      <div ref={scroller} className="cal-day__scroll">
        <div className="cal-day__grid" style={{ height: 24 * HOUR }}>
          <Hours now={days.includes(data.today) ? now : null} />
          <div className="cal-week__cols">
            {days.map((day, index) => <DayColumn key={day} day={day} {...column} className={index > 4 ? ' is-weekend' : ''} />)}
          </div>
        </div>
      </div>
      <PickPopover card={pick.card} data={data} onClose={pick.close} onMark={onMark} onStart={onStart} />
      {popover}
    </section>
  );
}

const COUNTS = ['merged', 'opened', 'reviewed'] as const;

/** A day's head as a stop on the week's line: its counts and the change it is told by; picking it shows the day beside the grid. */
function WeekStop({ day, name, today, read, viewer, medals, selected, onSelect }: {
  day: string; name: string; today: string; read: CalendarDayDto | undefined; viewer: string | null; medals: DayMedal[] | undefined; selected: boolean; onSelect: (day: string) => void;
}) {
  const finished = read?.finished ?? [];
  const counts = stopCounts(finished);
  const lead = leadOf(finished, viewer);
  const said = [...COUNTS.filter(kind => counts[kind] > 0).map(kind => `${counts[kind]} ${kind}`), (read?.commits ?? 0) > 0 && `${read?.commits} commits`].filter(Boolean);
  return (
    <button type="button" className={`cal-week__day${selected ? ' is-selected' : ''}${daysAfter(day, today) >= 0 ? ' is-coming' : ''}`} aria-pressed={selected}
      aria-label={[weekdayDate(day), ...said].join(', ')} title={[lead?.title, ...said].filter(Boolean).join(' · ') || undefined} onClick={() => onSelect(day)}>
      <span className="cal-week__stop">
        <span className={`cal-node ${day === today ? 'is-today' : `is-h${shade(finished.length)}`}`}>{Number(day.slice(8))}</span>
        <span className="cal-week__name">{name[0]}<span className="cal-week__rest">{name.slice(1)}</span></span>
        <span className="cal-week__line" />
        <MedalMarks medals={medals} />
      </span>
      {lead !== null && <>
        <span className="cal-week__counts">
          {COUNTS.filter(kind => counts[kind] > 0).map(kind => {
            const { icon: Icon, tone } = KINDS[kind];
            return <span key={kind} className={`is-${kind}`}><Icon size={12} className={`cal-ink is-${tone}`} aria-hidden="true" />{counts[kind]}</span>;
          })}
        </span>
        <span className="cal-week__lead">{lead.title}</span>
      </>}
    </button>
  );
}
