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

import { AlarmClock, GitMerge, RotateCcw } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { weekdayDate } from '@shifting/ui/displayText';
import { monthItems, type MonthItem } from './day';
import { MedalMarks } from './DayMedals';
import { Problems, tint, type DayViewProps } from './DayView';
import { MonthTimeline } from './MonthTimeline';
import { reminderKey } from './Reminders';
import { WEEKDAY_SHORT, daysAfter, monthCells, sameMonth, shade, viewTitle } from './model';

export type MonthViewProps = DayViewProps & {
  /** The day the timeline shows whole. */
  opened: string | null;
  onSelect: (day: string) => void;
  onOpenDay: (day: string) => void;
};

/** What a day's cell takes for its edges, its number and the space around, and each thing in it, in pixels. */
const CELL_HEAD = 34;
const CELL_LINE = 20;

/** How many things a day of the month has room for, as high as its cell is now. */
function useRoom(weeks: number) {
  const cells = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(3);
  useLayoutEffect(() => {
    const grid = cells.current;
    if (grid === null) return undefined;
    const measure = () => setRoom(Math.max(1, Math.floor(((grid.firstElementChild as HTMLElement).offsetHeight - CELL_HEAD) / CELL_LINE)));
    measure();
    const sized = new ResizeObserver(measure);
    sized.observe(grid);
    return () => sized.disconnect();
  }, [weeks]);
  return { cells, room };
}

/** The month, each day shaded by what it finished and showing its first things, with its days as a timeline beside it. */
export function MonthView(props: MonthViewProps) {
  // Pointing at a day finds it in both places.
  const [near, setNear] = useState<string | null>(null);
  const { day, data, now, meetings, reminders, showWork, medals, opened, onSelect, onOpenDay } = props;
  return <>
    <main className="cal-main"><MonthGrid {...props} near={near} onNear={setNear} />{props.sheet}</main>
    {!props.folded && (
      <div className="cal-col">
        {props.side ?? <MonthTimeline day={day} data={data} known={data.known && meetings !== null} now={now} meetings={meetings ?? []} reminders={reminders} showWork={showWork} medals={medals} opened={opened}
          near={near} onNear={setNear} onPick={onSelect} onOpenDay={onOpenDay} />}
        {props.foot}
      </div>
    )}
  </>;
}

function MonthGrid({ day: cursor, data, now, meetings, problems, onReadAgain, showWork, openMeeting, onPickMeeting, reminders, openReminder, onPickReminder, popover, medals, onSelect,
  onOpenDay, near, onNear }: MonthViewProps & { near: string | null; onNear: (day: string | null) => void }) {
  const cells = monthCells(cursor);
  const shown = meetings ?? [];
  const weeks = cells.length / 7;
  const { cells: grid, room } = useRoom(weeks);
  return (
    <section className="cal-day cal-month" aria-label={viewTitle('month', cursor)}>
      <Problems problems={problems} onReadAgain={onReadAgain} />
      <div className="cal-month__weekdays" aria-hidden="true">{WEEKDAY_SHORT.map(name => <span key={name}>{name}</span>)}</div>
      <div ref={grid} className="cal-month__cells" style={{ '--weeks': weeks } as CSSProperties}>
        {cells.map(day => {
          const after = daysAfter(day, data.today);
          const read = showWork && after <= 0 ? data.days.get(day) : undefined;
          const merged = read?.finished.filter(row => row.kind === 'merged').length ?? 0;
          const items = monthItems(day, shown, showWork && after >= 0 ? data.dated.get(day) ?? [] : [], reminders, now);
          // What says how many more there are takes a line itself.
          const fits = items.length <= room ? room : Math.max(1, room - 1);
          const more = items.length - fits;
          return (
            <div key={day} className={`cal-mcell is-h${read === undefined ? 0 : shade(read.finished.length)}${sameMonth(day, cursor) ? '' : ' is-outside'}${day === cursor ? ' is-picked' : ''}${day === near ? ' is-near' : ''}`}
              onMouseEnter={() => onNear(day)} onMouseLeave={() => onNear(null)}>
              <button type="button" className="cal-mcell__day" aria-label={weekdayDate(day)} aria-pressed={day === cursor} title="Double-click to open the day"
                onClick={() => onSelect(day)} onDoubleClick={() => onOpenDay(day)}>
                <span className={`cal-mcell__number${day === data.today ? ' is-today' : ''}`}>{Number(day.slice(8))}</span>
                <MedalMarks medals={read === undefined ? undefined : medals.get(day)} />
                {merged > 0 && (
                  <span className="cal-mcell__merged" title={`${merged} merged, ${read?.commits ?? 0} commits`}><GitMerge size={12} aria-hidden="true" />{merged}</span>
                )}
              </button>
              {items.slice(0, fits).map(item => (
                <Chip key={item.key} item={item}
                  open={item.meeting !== null ? openMeeting === item.meeting.id : item.reminder !== null && openReminder === reminderKey(item.reminder)}
                  onClick={click => item.meeting !== null ? onPickMeeting(item.meeting, click) : item.reminder !== null ? onPickReminder(item.reminder, click) : onSelect(day)} />
              ))}
              {more > 0 && <button type="button" className="cal-mcell__more" onClick={() => onSelect(day)}>+{more} more</button>}
            </div>
          );
        })}
      </div>
      {popover}
    </section>
  );
}

function Chip({ item, open, onClick }: { item: MonthItem; open: boolean; onClick: (click: MouseEvent<HTMLElement>) => void }) {
  return (
    <button type="button" className={`cal-mchip${item.meeting !== null && !item.meeting.allDay ? ' is-timed' : ''}${item.dated !== null ? ' is-back' : ''}${item.reminder?.doneAt != null ? ' is-done' : ''}${open ? ' is-on' : ''}`}
      style={tint(item.color)} title={`${item.time} · ${item.reminder !== null ? 'Reminder: ' : ''}${item.title}`} onClick={onClick}>
      {item.dated !== null && <RotateCcw size={12} aria-hidden="true" />}
      {item.reminder !== null && <AlarmClock size={12} aria-hidden="true" />}
      <span className="cal-cut">{item.title}</span>
    </button>
  );
}
