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

import { clock, hourName, shortClock, shortDate, weekdayDate } from '@shifting/ui/displayText';
import { Button, Failure, Loading, Spinner } from '@shifting/ui/slate';
import { ArrowRight, ArrowUpRight, Check, ChevronRight, RotateCcw, Target, ThumbsDown, ThumbsUp, Undo2, Video, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, useLayoutEffect } from 'react';
import { useMenu } from '@shifting/ui/useMenu';
import Avatar from '../Avatar';
import { areaFolder, whereText } from '../home/today';
import { isoDay } from '../recent/model';
import { openTarget, usePickStep } from '../home/TodayList';
import type { PickMark, TodayAgenda } from '../home/useTodayAgenda';
import type { AgendaItemDto, AgendaTargetDto, CalendarEventDto, CalendarFinishedDto, CalendarMeetingDto, CalendarMeetingsDto, ReminderDto } from '../types';
import { HOUR, coversDay, dayCounts, dayHours, hoursOf, moment, nextMeeting, placeDay, startsIn, workMarkers } from './day';
import {
  EVENTS, KINDS, datedVerb, daysAfter, duration, estimate, pickRef, placePicks, planPicks, refShort, type CalendarData, type Dated,
  type Placed, type Tone,
} from './model';
import { ReminderPill, reminderKey, remindersOn } from './Reminders';
import { MedalLines } from './DayMedals';
import { useGhosts } from './offers';
import { GridCard, useOpenCard } from './GridCard';
import type { DayMedal } from './timeline';

export type DayViewProps = {
  day: string;
  data: CalendarData;
  now: Date;
  /** The shown calendars' meetings for the day, or null while they are read. */
  meetings: CalendarMeetingDto[] | null;
  problems: CalendarMeetingsDto['problems'];
  /** Reads the meetings again, once some could not be read. */
  onReadAgain: () => Promise<void>;
  /** Whether the user's own work shows: the work lane, today's picks and what comes back. */
  showWork: boolean;
  /** The meeting whose popover is open, by id. */
  openMeeting: string | null;
  onPickMeeting: (meeting: CalendarMeetingDto, click: MouseEvent<HTMLElement>) => void;
  /** The span's reminders, none while Reminders is hidden. */
  reminders: ReminderDto[];
  /** The reminder whose card is open, by its key. */
  openReminder: string | null;
  onPickReminder: (reminder: ReminderDto, click: MouseEvent<HTMLElement>) => void;
  /** The open card of an event or a reminder, drawn in the grid. */
  popover?: ReactNode;
  onMark: (ref: string, mark: PickMark | null) => void;
  onStart: TodayAgenda['start'];
  /** The medals worth a place on the calendar, by the day they were earned. */
  medals: ReadonlyMap<string, DayMedal[]>;
  /** The report, open over the grid. */
  sheet?: ReactNode;
  /** The right column in place of the view's own, as the Summary is. */
  side?: ReactNode;
  /** Pinned under the right column. */
  foot?: ReactNode;
  /** The right column is folded away, leaving the grid the width. */
  folded?: boolean;
};

export const tint = (color: string): CSSProperties => ({ '--c': `var(--label-${color})` }) as CSSProperties;

/** One day on a time grid, with the day's work, counts and folds beside it. */
export function DayView(props: DayViewProps) {
  return <>
    <main className="cal-main"><DayGrid {...props} />{props.sheet}</main>
    {!props.folded && <div className="cal-col">{props.side ?? <DayPanel day={props.day} data={props.data} now={props.now} meetings={props.meetings} />}{props.foot}</div>}
  </>;
}

/**
 * Today's open picks, and those the user closed on this page, which keep their place with Undo; placed into the free time around the
 * meetings the user goes to, their reminders and what comes back, and a pick that fits nowhere keeps no time.
 */
function todayPicks(data: CalendarData, meetings: CalendarMeetingDto[], reminders: ReminderDto[]): Placed[] {
  if (data.agenda === null || data.agenda.day !== data.today) return [];
  const picks = planPicks(data.agenda).filter(item => item.status === 'open' || data.closedHere.has(item.ref));
  const moments = [...(data.dated.get(data.today) ?? []).flatMap(each => each.at ?? []), ...remindersOn(reminders, data.today).map(each => each.at)];
  return placePicks(picks, [...dayHours(meetings, data.today).filter(each => !each.declined), ...moments.map(moment)], data.plan);
}

/** How many lines of a name a box of so many hours holds. */
const linesIn = (hours: number): number => Math.max(1, Math.floor((hours * HOUR - 4) / 16));

/** A thing's place on the hours; `--lean-` is the one in a week whose days are too narrow for columns. */
const spot = ({ start, end, from, share, lean }: ReturnType<typeof placeDay>[number]) => ({
  'data-lines': linesIn(end - start), 'data-lean-lines': linesIn(lean.free),
  style: { '--from': from, '--share': share, '--lines': linesIn(end - start), '--lean-from': lean.from, '--lean-share': lean.share, '--lean-lines': linesIn(lean.free), '--lean-line': lean.line,
    '--lean-layer': lean.layer, top: start * HOUR + 1, height: (end - start) * HOUR - 2 } as CSSProperties,
});

/** Where a finished row opens: its pull request, issue, task or work item; a lesson opens nothing. */
export function finishedTarget(row: CalendarFinishedDto): AgendaTargetDto | null {
  if (row.subject === null) return null;
  if (row.kind === 'task' || row.kind === 'work') {
    const id = row.subject.slice(row.subject.indexOf(':') + 1);
    return { kind: row.kind === 'task' ? 'TASK' : 'WORK', workspaceId: row.workspaceId, repo: null, number: null, id, connectionId: null, cloudId: null };
  }
  const hash = row.subject.lastIndexOf('#');
  if (hash < 0) return null;
  return { kind: row.kind === 'closed' ? 'ISSUE' : 'PULL', workspaceId: row.workspaceId, repo: row.subject.slice(0, hash), number: Number(row.subject.slice(hash + 1)),
    id: null, connectionId: null, cloudId: null };
}

function eventTarget(event: CalendarEventDto): AgendaTargetDto {
  const hash = event.subject.lastIndexOf('#');
  return { kind: event.issue ? 'ISSUE' : 'PULL', workspaceId: null, repo: event.subject.slice(0, hash), number: Number(event.subject.slice(hash + 1)), id: null,
    connectionId: null, cloudId: null };
}

function datedTarget(dated: Dated): AgendaTargetDto | null {
  if (dated.target !== null) return dated.target;
  if (dated.subject === null || !dated.subject.includes('#')) return null;
  const hash = dated.subject.lastIndexOf('#');
  return { kind: 'PULL', workspaceId: null, repo: dated.subject.slice(0, hash), number: Number(dated.subject.slice(hash + 1)), id: null, connectionId: null, cloudId: null };
}

/** One marker down the work lane: a single row opens itself; several of a kind in one half hour show their count and open a list of them. */
function WorkMark({ rows, top }: { rows: CalendarFinishedDto[]; top: number }) {
  const [open, setOpen] = useState(false);
  const menu = useMenu(() => setOpen(false));
  const kind = KINDS[rows[0].kind];
  const verb = kind.verb || 'Merged';
  const tip = rows.map(row => `${clock(row.at as string)} · ${verb} · ${row.title}`).join('\n');
  const icon = <Ink icon={kind.icon} size={14} />;
  if (rows.length === 1) {
    const target = finishedTarget(rows[0]);
    return (
      <span className="cal-mark__host" style={{ top }}>
        <button type="button" className={`cal-mark is-${kind.tone}`} title={tip} aria-label={tip} disabled={target === null}
          onClick={() => { if (target !== null) openTarget(target); }}>{icon}</button>
      </span>
    );
  }
  return (
    <span className="cal-mark__host" style={{ top }}>
      <button type="button" className={`cal-mark is-${kind.tone}`} title={tip} aria-label={`${verb} × ${rows.length}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {icon}<span className="cal-mark__n">{rows.length}</span>
      </button>
      {open && <div ref={menu} className="cal-mark__menu slate-menu" data-soft="menu" popover="manual" role="menu" aria-label={`${verb} × ${rows.length}`}>
        {rows.map(row => {
          const target = finishedTarget(row);
          return (
            <button key={row.subject ?? row.title} type="button" role="menuitem" className="slate-menu__item" aria-disabled={target === null} title={row.title}
              onClick={() => {
                if (target === null) return;
                setOpen(false);
                openTarget(target);
              }}>
              <span className="cal-small cal-muted">{clock(row.at as string)}</span><span className="slate-menu__label">{row.title}</span>
            </button>
          );
        })}
      </div>}
    </span>
  );
}

export type ColumnProps = Pick<DayViewProps, 'data' | 'now' | 'meetings' | 'showWork' | 'openMeeting' | 'onPickMeeting' | 'reminders' | 'openReminder' | 'onPickReminder'> & {
  day: string;
  onOpenPick: (ref: string, click: MouseEvent<HTMLElement>) => void;
};

/** One day on the hours: its meetings, today's picks in the free time, what comes back, its reminders, and the line at now. */
export function DayColumn({ day, data, now, meetings, showWork, openMeeting, onPickMeeting, reminders, openReminder, onPickReminder, onOpenPick, className = '' }: ColumnProps & {
  className?: string;
}) {
  const after = daysAfter(day, data.today);
  const isToday = after === 0;
  const picks = isToday && showWork && meetings !== null ? todayPicks(data, meetings, reminders) : [];
  const dated = showWork && after >= 0 ? data.dated.get(day) ?? [] : [];
  const ghosts = useGhosts().filter(ghost => isoDay(new Date(ghost.start)) === day);
  const placed = placeDay([
    ...dayHours(meetings ?? [], day),
    ...dated.flatMap(back => back.at === null ? [] : [{ back, ...moment(back.at) }]),
    ...remindersOn(reminders, day).map(reminder => ({ reminder, ...moment(reminder.at) })),
    ...picks.flatMap(({ item: pick, start, end }) => start === null || end === null ? [] : [{ pick, start, end }]),
  ]);
  return (
    <div className={`cal-day__plane${className}`}>
      {Array.from({ length: 24 }, (_, hour) => <div key={hour} className="cal-day__line" style={{ top: hour * HOUR }} />)}
      {placed.map(each => {
        const { style, ...lines } = spot(each);
        if ('meeting' in each) {
          const { meeting } = each;
          const label = `${meeting.title || '(no title)'}, ${clock(meeting.start)}–${clock(meeting.end)}${meeting.declined ? ', declined'
            : meeting.invited ? ', waiting for your reply' : ''}`;
          const past = after < 0 || Date.parse(meeting.end) <= now.getTime();
          return (
            <button key={`${meeting.calendarKey}|${meeting.id}`} type="button" aria-label={label} title={label} {...lines}
              className={`cal-ev${meeting.declined ? ' is-declined' : meeting.invited ? ' is-invite' : ''}${past ? ' is-past' : ''}${openMeeting === meeting.id ? ' is-on' : ''}${(each.end - each.start) * HOUR < 42 ? ' is-short' : ''}`}
              style={{ ...tint(meeting.color), ...style }} onClick={click => onPickMeeting(meeting, click)}>
              <span className="cal-ev__title">{meeting.title || '(no title)'}</span>
              <span className="cal-ev__time">{clock(meeting.start)}–{clock(meeting.end)}</span>
            </button>
          );
        }
        if ('back' in each) {
          const { back } = each;
          return (
            <button key={`${back.kind}:${back.subject ?? back.title}`} type="button" className={`cal-back${(back.at as number) <= now.getTime() ? ' is-past' : ''}`}
              style={style} title={`${datedVerb(back)} · ${back.title}`} onClick={() => { const target = datedTarget(back); if (target !== null) openTarget(target); }}>
              <RotateCcw size={14} aria-hidden="true" /><span className="cal-back__title">Back: {back.title}</span><span className="cal-back__time">{clock(back.at as number)}</span>
            </button>
          );
        }
        if ('reminder' in each) {
          const { reminder } = each;
          return <ReminderPill key={reminderKey(reminder)} reminder={reminder} now={now} style={style} open={openReminder === reminderKey(reminder)} onPick={click => onPickReminder(reminder, click)} />;
        }
        const { pick } = each;
        return (
          <button key={pick.ref} type="button" className="cal-pick" title={`${pick.title}, today’s pick, about ${duration(estimate(pick))}`} style={style} onClick={click => onOpenPick(pick.ref, click)}>
            <Target size={14} aria-hidden="true" /><span className="cal-pick__title">{pick.title}</span>
            <span className="cal-pick__meta">{duration(estimate(pick))} · today’s pick</span>
          </button>
        );
      })}
      {ghosts.map(ghost => (
        <div key={ghost.id} className="cal-ev is-ghost" aria-label={`Offered: ${ghost.title}, ${clock(ghost.start)}–${clock(ghost.end)}`}
          style={{ ...tint(ghost.color), top: hoursOf(ghost.start) * HOUR + 1, height: Math.max(20, (hoursOf(ghost.end) - hoursOf(ghost.start)) * HOUR - 2) }}>
          <span className="cal-ev__title">{ghost.title}</span>
          <span className="cal-ev__time">{clock(ghost.start)}–{clock(ghost.end)}</span>
        </div>
      ))}
      {isToday && <div className="cal-now" style={{ top: hoursOf(now) * HOUR }} aria-label={`Now, ${clock(now)}`} />}
    </div>
  );
}

/** What a day has without an hour: today's picks that fit no free time, and what comes back without a time. */
export function untimedOf({ day, data, meetings, showWork, reminders }: Pick<ColumnProps, 'day' | 'data' | 'meetings' | 'showWork' | 'reminders'>) {
  const after = daysAfter(day, data.today);
  return {
    picks: after === 0 && showWork && meetings !== null ? todayPicks(data, meetings, reminders).filter(placed => placed.start === null) : [],
    dated: showWork && after >= 0 ? (data.dated.get(day) ?? []).filter(each => each.at === null) : [],
  };
}

/** A day's things that have no hour, among its all-day events. */
export function UntimedChips({ picks, dated, onOpenPick, style }: ReturnType<typeof untimedOf> & Pick<ColumnProps, 'onOpenPick'> & { style?: (index: number) => CSSProperties }) {
  return <>
    {picks.map(({ item }, index) => (
      <button key={item.ref} type="button" className="cal-allday is-pick" style={style?.(index)} title={`Today’s pick · ${duration(estimate(item))}`}
        onClick={click => onOpenPick(item.ref, click)}>
        <Target size={12} aria-hidden="true" /><span className="cal-cut">{item.title}</span>
      </button>
    ))}
    {dated.map((each, index) => (
      <span key={`${each.kind}:${each.subject ?? each.title}`} className="cal-allday is-back" style={style?.(picks.length + index)} title={datedVerb(each)}>
        <RotateCcw size={12} aria-hidden="true" /><span className="cal-cut">{each.title}</span>
      </span>
    ))}
  </>;
}

/** The open pick's card, while the day's list still has the pick. */
export function PickPopover({ card, data, onClose, onMark, onStart }: {
  card: { ref: string; from: HTMLElement } | null; data: CalendarData; onClose: () => void;
} & Pick<DayViewProps, 'onMark' | 'onStart'>) {
  const [busy, setBusy] = useState(false);
  const picked = card === null ? undefined : data.agenda?.items.find(item => item.ref === card.ref);
  return card === null || picked === undefined ? null
    : <GridCard key={card.ref} label={picked.title} from={card.from} busy={busy} onClose={onClose}><PlanPick item={picked} viewer={data.viewer} onMark={onMark} onStart={onStart} onBusy={setBusy} /></GridCard>;
}

/** The hour labels down the grid's left edge, with the time now among them where it is one of the days shown; that one goes without its AM or PM. */
export function Hours({ now }: { now: Date | null }) {
  const at = now === null ? null : hoursOf(now);
  return (
    <div className="cal-day__hours" aria-hidden="true">
      {Array.from({ length: 23 }, (_, index) => index + 1).filter(hour => at === null || Math.abs(hour - at) > 0.3)
        .map(hour => <span key={hour} style={{ top: hour * HOUR }}>{hourName(hour)}</span>)}
      {now !== null && <span className="cal-day__at" style={{ top: hoursOf(now) * HOUR }}>{shortClock(now)}</span>}
    </div>
  );
}

/**
 * The hours start with the working day in view; earlier and later ones are a scroll away. They are put there once more when the events are
 * read, since an all-day row over them leaves less room to scroll in, unless the user moved them. From then on the hour looked at stays.
 */
export function useWorkingDay(read: boolean) {
  const scroller = useRef<HTMLDivElement>(null);
  const put = useRef(0);
  useLayoutEffect(() => {
    const hours = scroller.current;
    if (hours === null || hours.scrollTop !== put.current) return;
    hours.scrollTop = 8 * HOUR - 8;
    put.current = hours.scrollTop;
  }, [read]);
  return scroller;
}

/** The calendars and accounts whose meetings are missing from the grid, above it. */
export function Problems({ problems, onReadAgain }: Pick<DayViewProps, 'problems' | 'onReadAgain'>) {
  if (problems.length === 0) return null;
  const named = problems.map(problem => ({ name: problem.calendar ?? problem.email, why: problem.message }));
  return <Failure line className="cal-day__problem" title={named.length === 1 ? `Couldn’t read ${named[0].name}` : `Couldn’t read ${named.length} calendars`}
    why={named.length === 1 ? named[0].why : named.map(({ name, why }) => `${name}: ${why}`).join(' · ')} onRetry={onReadAgain} />;
}

function DayGrid({ day, data, now, meetings, problems, onReadAgain, showWork, openMeeting, onPickMeeting, reminders, openReminder, onPickReminder, popover, onMark, onStart }: DayViewProps) {
  const scroller = useWorkingDay(meetings !== null);
  const pick = useOpenCard(day);
  const after = daysAfter(day, data.today);
  const allDay = (meetings ?? []).filter(meeting => coversDay(meeting, day));
  const markers = showWork && after <= 0 ? workMarkers(data.days.get(day)?.finished ?? []) : [];
  const column = { day, data, now, meetings, showWork, openMeeting, onPickMeeting, reminders, openReminder, onPickReminder, onOpenPick: pick.open };
  const untimed = untimedOf(column);
  const hasAllDay = allDay.length + untimed.picks.length + untimed.dated.length > 0;
  return (
    <section className="cal-day" aria-label={weekdayDate(day)}>
      <Problems problems={problems} onReadAgain={onReadAgain} />
      {hasAllDay && <div className="cal-day__allday">
        <span className="cal-day__label">All day</span>
        <div className="cal-day__chips">
          {allDay.map(meeting => (
            <button key={`${meeting.calendarKey}|${meeting.id}`} type="button" className={`cal-allday${openMeeting === meeting.id ? ' is-on' : ''}`} style={tint(meeting.color)}
              title={meeting.title} onClick={click => onPickMeeting(meeting, click)}><span className="cal-cut">{meeting.title || '(no title)'}</span></button>
          ))}
          <UntimedChips {...untimed} onOpenPick={pick.open} />
        </div>
        {markers.length > 0 && <span className="cal-day__worklabel">Work</span>}
      </div>}
      <div ref={scroller} className="cal-day__scroll">
        <div className="cal-day__grid" style={{ height: 24 * HOUR }}>
          <Hours now={after === 0 ? now : null} />
          <DayColumn {...column} />
          {markers.length > 0 && (
            <div className="cal-day__lane" aria-label="Work finished">
              {!hasAllDay && <span className="cal-day__worklabel">Work</span>}
              {markers.map(({ rows, top }) => <WorkMark key={`${rows[0].kind}:${rows[0].subject ?? rows[0].title}`} rows={rows} top={top} />)}
            </div>
          )}
        </div>
      </div>
      <PickPopover card={pick.card} data={data} onClose={pick.close} onMark={onMark} onStart={onStart} />
      {popover}
    </section>
  );
}

function Ink({ icon: Icon, size = 15 }: { icon: LucideIcon; size?: number }) {
  return <Icon size={size} aria-hidden="true" />;
}

const STATUS_TEXT: Partial<Record<AgendaItemDto['status'], string>> = { done: 'Done', tomorrow: 'Moved to tomorrow', less: 'You’ll see fewer like this' };

export function PlanPick({ item, viewer, onMark, onStart, onBusy }: {
  item: AgendaItemDto; viewer: string | null;
  /** Hears whether its step is on its way, which may still be refused here. */
  onBusy?: (busy: boolean) => void;
} & Pick<DayViewProps, 'onMark' | 'onStart'>) {
  const open = item.status === 'open';
  const key = whereText(item.target, 'global', item.where);
  const step = usePickStep(item, key, openTarget, onStart);
  useEffect(() => onBusy?.(step.starting), [onBusy, step.starting]);
  const opensPull = item.target.kind === 'PULL' && step.opens && !step.opensReview && step.action !== 'reply';
  const Primary = opensPull ? ArrowUpRight : step.icon;
  return (
    <div className={`cal-plan__pick${open ? '' : ' is-closed'}`}>
      {step.dialog}
      <div className="cal-plan__ref">
        <Target size={14} className="cal-ink is-blue" aria-hidden="true" />
        {pickRef(item) !== '' && <span>{pickRef(item)}</span>}
        <span className="cal-plan__est">· {duration(estimate(item))}</span>
      </div>
      {open ? <button type="button" className="cal-plan__title" onClick={step.open}>{item.title}</button>
        : <div className={`cal-plan__title${item.status === 'done' ? ' is-done' : ''}`}>{item.title}</div>}
      {item.author != null && item.author.toLowerCase() !== viewer?.toLowerCase() && (
        <div className="cal-plan__who"><Avatar login={item.author} size={16} className="cal-avatar" /><span>{item.author}</span></div>
      )}
      {open ? (
        <div className="cal-plan__actions">
          <Button size="sm" type="button" title={opensPull ? `Open ${key}` : step.title} pending={step.starting} disabled={step.rerunning} onClick={step.run}>
            {step.rerunning ? <Spinner /> : <Primary size={14} aria-hidden="true" />}
            {step.rerunning ? 'Rerunning checks' : opensPull ? 'Open PR' : step.label}
          </Button>
          <Button size="sm" variant="outline" type="button" disabled={step.starting} onClick={() => onMark(item.ref, 'DONE')}><Check size={14} aria-hidden="true" />Done</Button>
          <Button size="sm" variant="ghost" type="button" disabled={step.starting} onClick={() => onMark(item.ref, 'TOMORROW')}>Tomorrow</Button>
          <Button size="sm" variant="ghost" type="button" disabled={step.starting} onClick={() => onMark(item.ref, 'LESS')}>Less like this</Button>
        </div>
      ) : (
        <div className="cal-plan__status">
          <span>{STATUS_TEXT[item.status] ?? item.doneText ?? 'Done'}</span>
          {item.byYou && <button type="button" className="cal-plan__undo" onClick={() => onMark(item.ref, null)}><Undo2 size={12} aria-hidden="true" />Undo</button>}
        </div>
      )}
      {open && step.refusal !== null && <div className="cal-note" role="alert">{step.refusal}</div>}
    </div>
  );
}

/** How far another day is from today, by days from it: "Yesterday", "3 days ago", "In 2 days". */
const nearName = (after: number): string => after === -1 ? 'Yesterday' : after === 1 ? 'Tomorrow' : after < 0 ? `${-after} days ago` : `In ${after} days`;

const FINISHED_SHOWN = 6;

/** Says that there is nothing once that is known; until then, that it is being read. What failed is said over the page's days. */
export function Nothing({ known, failed, children }: { known: boolean; failed: boolean; children: string }) {
  return known ? <p className="cal-side__empty">{children}</p> : failed ? null : <Loading className="cal-side__empty">Loading…</Loading>;
}

/** Beside the grid: the day's next meeting, its work as counts, and what it finished or brings back; the week view adds its medals and Open day. */
export function DayPanel({ day, data, now, meetings, medals, onOpenDay }: {
  day: string; data: CalendarData; now: Date; meetings: CalendarMeetingDto[] | null; medals?: DayMedal[]; onOpenDay?: () => void;
}) {
  const after = daysAfter(day, data.today);
  const isToday = after === 0;
  const coming = after > 0;
  const read = data.days.get(day);
  const old = read?.old ?? false;
  const next = isToday && meetings !== null ? nextMeeting(meetings, now) : null;
  const [video, setVideo] = useState<{ id: string; url: string | null } | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [day]);
  useEffect(() => {
    if (next === null) return;
    let live = true;
    // The day's read has no call link; the next meeting's details have it, read once it is next.
    void Promise.resolve().then(() => window.bridge.readGoogleEvent(next.profile, next.calendarId, next.id))
      .then(detail => { if (live) setVideo({ id: next.id, url: detail.video }); }, () => undefined);
    return () => { live = false; };
  }, [next?.profile, next?.calendarId, next?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- read again only when another meeting is next
  const counts = read !== undefined && !coming ? dayCounts(read) : [];
  const finished = (read?.finished ?? []).toSorted((a, b) => (b.at === null ? 0 : Date.parse(b.at)) - (a.at === null ? 0 : Date.parse(a.at)));
  const dated = coming ? data.dated.get(day) ?? [] : [];
  const events = after < 0 && !old ? read?.events ?? [] : [];
  const recap = after < 0 && !old ? read?.recap ?? null : null;
  const join = next !== null && video?.id === next.id ? video.url : null;
  return (
    <aside className="cal-side" aria-label={isToday ? 'Today' : weekdayDate(day)}>
      <div className="cal-side__head">
        <h2>{isToday ? 'Today' : weekdayDate(day)}</h2>
        <span className="cal-muted">{isToday ? shortDate(day) : nearName(after)}</span>
        {onOpenDay !== undefined && (
          <button type="button" className="cal-side__open" onClick={onOpenDay}>Open day<ArrowRight size={14} aria-hidden="true" /></button>
        )}
      </div>
      {old && <p className="cal-side__note">Older than 90 days: only finished work with its size, and lessons, are kept.</p>}
      {next !== null && (
        <div className="cal-next">
          <span className="cal-tile" style={tint(next.color)}><Video size={16} aria-hidden="true" /></span>
          <div className="cal-next__main">
            <div className="cal-cut">{next.title || '(no title)'}</div>
            <div className="cal-muted cal-small">{clock(next.start)} · {startsIn(next.start, now)}</div>
          </div>
          {join !== null && <Button variant="outline" size="sm" type="button" title={join.replace(/^https:\/\//, '')} onClick={() => { void window.bridge.openExternal(join); }}>Join</Button>}
        </div>
      )}
      {counts.length > 0 && (
        <div className="cal-counts">
          {counts.map(count => (
            <div key={count.key} className="cal-counts__cell" title={count.tip}>
              <span className={`cal-ink is-${count.tone}`}><Ink icon={count.icon} size={16} /></span>
              <span className="cal-counts__n">{count.total}</span>
              <span className="cal-muted cal-small">{count.word}</span>
            </div>
          ))}
        </div>
      )}
      {medals !== undefined && medals.length > 0 && <div><MedalLines medals={medals} /></div>}
      {coming ? (
        <section aria-label="Coming back">
          {dated.length > 0 && <h3 className="cal-side__title">Coming back · {dated.length}</h3>}
          {dated.length === 0 ? data.agenda !== null && <p className="cal-side__empty">Nothing comes back</p> : dated.map(each => (
            <Row key={`${each.kind}:${each.subject ?? each.title}`} icon={KINDS[each.kind].icon} tone={KINDS[each.kind].tone} title={each.title}
              where={refShort(each.subject) || (each.repository ?? '')} time={datedVerb(each)} onOpen={() => { const target = datedTarget(each); if (target !== null) openTarget(target); }} />
          ))}
        </section>
      ) : (
        <section aria-label="Finished">
          {finished.length > 0 && <h3 className="cal-side__title">Finished · {finished.length}</h3>}
          {finished.length === 0 ? <Nothing known={data.known} failed={data.failed}>Nothing finished</Nothing> : (all ? finished : finished.slice(0, FINISHED_SHOWN)).map((row, index) => {
            const target = finishedTarget(row);
            return <Row key={`${row.kind}:${row.subject ?? row.title}:${index}`} icon={KINDS[row.kind].icon} tone={KINDS[row.kind].tone} title={row.title}
              where={row.kind === 'finished' ? '' : refShort(row.subject) || (row.repository ?? '')} time={row.at === null ? '' : clock(row.at)}
              tip={KINDS[row.kind].verb || 'Merged'} onOpen={target === null ? undefined : () => openTarget(target)} />;
          })}
          {!all && finished.length > FINISHED_SHOWN && (
            <button type="button" className="cal-side__more" onClick={() => setAll(true)}>{finished.length - FINISHED_SHOWN} more</button>
          )}
        </section>
      )}
      {events.length > 0 && (
        <Fold title="On my work" key={`work:${day}`} counts={eventCounts(events)}>
          {events.map(event => (
            <button key={`${event.kind}:${event.actor}:${event.subject}`} type="button" className="cal-other" title={`${EVENTS[event.kind].verb} ${event.title}`}
              onClick={() => openTarget(eventTarget(event))}>
              <Avatar login={event.actor} size={20} className="cal-avatar" />
              <span className="cal-cut"><span className="cal-muted">{EVENTS[event.kind].verb}</span> {refShort(event.subject)}</span>
              <span className="cal-muted cal-small">{clock(event.at)}</span>
            </button>
          ))}
        </Fold>
      )}
      {recap !== null && (
        <Fold title="Recap" key={`recap:${day}`}>
          {recap.grew.length > 0 && (
            <div className="cal-recap__line">
              <span className="cal-muted cal-small">Grew</span>
              {recap.grew.map(area => <span key={area.area} className="cal-area-chip" title={`+${area.added.toLocaleString('en-US')} effort`}>{areaFolder(area.area)}</span>)}
            </div>
          )}
          {recap.lesson !== null && <p className="cal-recap__lesson">{recap.lesson}</p>}
          {recap.worth !== null && (
            <div className="cal-muted cal-small cal-recap__worth">
              {recap.worth ? <ThumbsUp size={14} aria-hidden="true" /> : <ThumbsDown size={14} aria-hidden="true" />}Worth it? {recap.worth ? 'Yes' : 'Not really'}
            </div>
          )}
        </Fold>
      )}
    </aside>
  );
}

/** Other people's reviews, comments and merges on the user's work, as icons and counts. */
function eventCounts(events: CalendarEventDto[]): { key: string; icon: LucideIcon; total: number; tip: string }[] {
  const kinds = [...new Set(events.map(event => event.kind))];
  return kinds.map(kind => {
    const total = events.filter(event => event.kind === kind).length;
    return { key: kind, icon: EVENTS[kind].icon, total, tip: `${total} × ${EVENTS[kind].verb.toLowerCase()}` };
  });
}

function Fold({ title, counts = [], children }: { title: string; counts?: { key: string; icon: LucideIcon; total: number; tip: string }[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="cal-fold">
      <button type="button" className="cal-fold__head" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <ChevronRight size={14} className="cal-fold__chev" aria-hidden="true" />
        <span className="cal-fold__title">{title}</span>
        {counts.map(count => <span key={count.key} className="cal-fold__count" title={count.tip}><Ink icon={count.icon} size={12} />{count.total}</span>)}
      </button>
      {open && <div className="cal-fold__body">{children}</div>}
    </section>
  );
}

function Row({ icon, tone, title, where, time, tip, onOpen }: { icon: LucideIcon; tone: Tone; title: string; where: string; time: string; tip?: string; onOpen?: () => void }) {
  const parts = <>
    <span className={`cal-tile is-${tone}`}><Ink icon={icon} size={14} /></span>
    <span className="cal-row__main"><span className="cal-cut">{title}</span>{where !== '' && <span className="cal-row__where">{where}</span>}</span>
    <span className="cal-muted cal-small">{time}</span>
  </>;
  return onOpen === undefined ? <div className="cal-row" title={tip}>{parts}</div>
    : <button type="button" className="cal-row is-link" title={tip} onClick={onOpen}>{parts}</button>;
}
