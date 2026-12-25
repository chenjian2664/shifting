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

import { onePress, useLeave } from '@shifting/google/renderer';
import { Button } from '@shifting/ui/slate';
import { AlarmClock, Bell, Check, Link2, Monitor, Repeat, Smartphone, Trash2, X } from 'lucide-react';
import { useContext, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { errorMessage } from '../errorMessage';
import { createListeners } from '../listeners';
import { ringsAt } from '../notices/contracts';
import { isoDay } from '../recent/model';
import type { ReminderDraft, ReminderDto, ReminderRepeat } from '../types';
import { useModalDialog } from '../useModalDialog';
import { LayerCovered } from '../Zoom';
import { HOUR, clock24, hoursOf } from './day';
import { DayField, TimeField } from './DayTimeFields';
import { GridCard } from './GridCard';
import { weekdayDate } from './model';

const ALARMS: { minutes: number; label: string }[] = [
  { minutes: 0, label: 'At the time' }, { minutes: 5, label: '5 min before' }, { minutes: 10, label: '10 min before' },
  { minutes: 30, label: '30 min before' }, { minutes: 60, label: '1 hour before' },
];
const REPEATS: { repeat: ReminderRepeat; label: string }[] = [
  { repeat: 'NEVER', label: 'Never' }, { repeat: 'DAILY', label: 'Every day' }, { repeat: 'WEEKDAYS', label: 'Every weekday' }, { repeat: 'WEEKLY', label: 'Every week' },
];

/** A reminder at one of its times; a repeating one is listed once per time. */
export const reminderKey = (reminder: ReminderDto): string => `${reminder.id}|${reminder.at}`;

export const remindersOn = (reminders: ReminderDto[], day: string): ReminderDto[] => reminders.filter(reminder => isoDay(new Date(reminder.at)) === day);

/** Whether its alarm is going off now: not done, and its time has come. */
export const ringing = (reminder: ReminderDto, now: Date): boolean => reminder.doneAt === null && ringsAt(reminder) <= now.getTime();

/** A reminder on the hours: an amber pill at its time, struck through once done. */
export function ReminderPill({ reminder, now, open, onPick }: { reminder: ReminderDto; now: Date; open: boolean; onPick: (click: MouseEvent<HTMLElement>) => void }) {
  const done = reminder.doneAt !== null;
  const label = `Reminder: ${reminder.title}, ${clock24(reminder.at)}${done ? ', done' : ringing(reminder, now) ? ', ringing' : ''}`;
  return (
    <button type="button" className={`cal-rem${done ? ' is-done' : ''}${open ? ' is-on' : ''}`} style={{ top: hoursOf(reminder.at) * HOUR - 12 }}
      aria-label={label} title={label} onClick={onPick}>
      <AlarmClock size={14} aria-hidden="true" /><span className="cal-rem__title">{reminder.title}</span><span className="cal-rem__time">{clock24(reminder.at)}</span>
    </button>
  );
}

/** An open reminder's card: what and when, then Done, Snooze while it rings, Edit and Delete. */
export function ReminderPopover({ reminder, from, now, onClose, onEdit, onChanged }: {
  reminder: ReminderDto; from: HTMLElement; now: Date; onClose: () => void; onEdit: () => void; onChanged: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [running, setRunning] = useState<'done' | 'snooze' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = (which: 'done' | 'snooze' | 'delete', action: Promise<unknown>) => {
    setRunning(which);
    setError(null);
    action.then(() => { onChanged(); onClose(); }, (failure: unknown) => { setError(errorMessage(failure)); setRunning(null); });
  };
  const waits = (which: typeof running) => ({ pending: running === which, disabled: running !== null && running !== which });
  const repeat = REPEATS.find(each => each.repeat === reminder.repeat);
  const alarm = ALARMS.find(each => each.minutes === reminder.alarmMinutes);
  return (
    <GridCard label={reminder.title} className=" cal-rempop" from={from} held={deleting} busy={running !== null} onClose={onClose}
      onEscape={deleting ? () => setDeleting(false) : onClose}>
      <div className="cal-rempop__title"><AlarmClock size={16} aria-hidden="true" /><span>{reminder.title}</span></div>
      <div className="cal-muted cal-small">
        {weekdayDate(isoDay(new Date(reminder.at)))} · {clock24(reminder.at)}{alarm !== undefined && alarm.minutes > 0 ? ` · alarm ${alarm.label}` : ''}
        {reminder.repeat !== 'NEVER' && repeat !== undefined && <> · <Repeat size={12} aria-hidden="true" /> {repeat.label}</>}
      </div>
      {reminder.link !== null && <div className="cal-rempop__link"><Link2 size={14} aria-hidden="true" /><span className="cal-cut">{reminder.link.ref} · {reminder.link.title}</span></div>}
      {reminder.note !== '' && <p className="cal-rempop__note">{reminder.note}</p>}
      {deleting ? (
        <div className="cal-rempop__actions">
          <span className="cal-small">Delete this reminder{reminder.repeat === 'NEVER' ? '' : ' and every time it repeats'}?</span>
          <Button size="sm" variant="destructive" type="button" {...waits('delete')} onClick={() => run('delete', window.bridge.deleteReminder(reminder.id))}>Delete</Button>
          <Button size="sm" variant="ghost" type="button" disabled={running !== null} onClick={() => setDeleting(false)}>Keep</Button>
        </div>
      ) : (
        <div className="cal-rempop__actions">
          {reminder.doneAt === null ? (
            <Button size="sm" type="button" {...waits('done')} onClick={() => run('done', window.bridge.reminderDone(reminder.id))}><Check size={14} aria-hidden="true" />Done</Button>
          ) : <span className="cal-muted cal-small">Done</span>}
          {ringing(reminder, now) && (
            <Button size="sm" variant="outline" type="button" {...waits('snooze')} onClick={() => run('snooze', window.bridge.snoozeReminder(reminder.id))}>Snooze 10 min</Button>
          )}
          <Button size="sm" variant="ghost" type="button" disabled={running !== null} onClick={onEdit}>Edit</Button>
          <Button size="icon-sm" variant="ghost" type="button" className="cal-rempop__delete" disabled={running !== null} aria-label="Delete reminder" title="Delete reminder" onClick={() => setDeleting(true)}>
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      )}
      {error !== null && <p className="cal-note" role="alert">{error}</p>}
    </GridCard>
  );
}

/** The next whole half hour on a day: now's on today, the morning's start on any other day. */
function nextSlot(day: string, now: Date): string {
  if (day !== isoDay(now)) return '09:00';
  const minutes = Math.min(23 * 60 + 30, Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / 30) * 30);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** What the form holds. `opened` is that as it opened. */
type Written = Omit<ReminderDraft, 'at'> & { date: string; time: string };
type Writing = Written & { reminder: ReminderDto | null; opened: Written; saving: boolean; error: string | null };

// Another page can be opened over a half-written reminder, such as from the Assistant's answer, so it waits here for the user to come back. Never saved.
let writing: Writing | null = null;
const { subscribe, notify } = createListeners();
export const useReminderForm = (): Writing | null => useSyncExternalStore(subscribe, () => writing, () => null);
const write = (change: Partial<Writing> | null): void => { writing = change === null || writing === null ? null : { ...writing, ...change }; notify(); };
/** What the user changes. One on its way takes nothing more, which would go with the form. */
const change = (part: Partial<Written>): void => { if (writing?.saving === false) write(part); };
const unsaved = ({ opened, ...now }: Writing): boolean => (now.title.trim() !== '' || now.note.trim() !== '')
  && (Object.keys(opened) as (keyof Written)[]).some(key => typeof opened[key] === 'string' ? opened[key].trim() !== String(now[key]).trim() : opened[key] !== now[key]);

/** Opens the form for a new reminder, or for one there is. One that is half written, or on its way, comes back instead. */
export function openReminderForm(reminder: ReminderDto | null, day: string, now: Date): void {
  if (writing !== null && (writing.saving || unsaved(writing))) return;
  const start = reminder === null ? null : new Date(reminder.at);
  const opened: Written = { title: reminder?.title ?? '', note: reminder?.note ?? '', link: reminder?.link ?? null, date: start === null ? day : isoDay(start), time: start === null ? nextSlot(day, now) : clock24(start),
    alarmMinutes: reminder?.alarmMinutes ?? 0, repeat: reminder?.repeat ?? 'NEVER', notifyMac: reminder?.notifyMac ?? true, notifyPhone: reminder?.notifyPhone ?? true };
  writing = { ...opened, reminder, opened, saving: false, error: null };
  notify();
}

/** New reminder, or Edit reminder: what, a note, what it links to, when, its alarm and repeat, and where it rings. */
export function ReminderForm({ form, onSaved }: { form: Writing; onSaved: () => void }) {
  const { reminder, title, note, link, date, time, alarmMinutes, repeat, notifyMac, notifyPhone, saving, error } = form;
  const first = useRef<HTMLInputElement>(null);
  const dialog = useModalDialog(first, !useContext(LayerCovered));
  useEffect(() => {
    // Back with words in it, they are gone on with, not typed over.
    if (writing !== null && unsaved(writing)) first.current?.setSelectionRange(first.current.value.length, first.current.value.length);
    return () => { if (writing !== null && !writing.saving && !unsaved(writing)) write(null); };
  }, []);
  const { leave, question } = useLeave({ ask: reminder === null ? 'Discard this reminder?' : 'Discard your changes?', first, onClose: () => write(null), unsaved: unsaved(form) });
  const at = new Date(`${date}T${time}`);
  const ready = title.trim() !== '' && !Number.isNaN(at.getTime());
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || saving) return;
    write({ saving: true, error: null });
    window.bridge.saveReminder({ title: title.trim(), note: note.trim(), link, at: at.toISOString(), alarmMinutes, repeat, notifyMac, notifyPhone }, reminder?.id)
      .then(() => { onSaved(); write(null); }, (failure: unknown) => write({ saving: false, error: errorMessage(failure) }));
  };
  return (
    <dialog ref={dialog} data-soft="dialog" className="cal-dialog" aria-labelledby="cal-rem-heading" onCancel={event => { event.preventDefault(); if (!saving) leave(); }}>
      <form onSubmit={save}>
        <div className="cal-dialog__head">
          <AlarmClock size={16} className="cal-ink is-yellow" aria-hidden="true" />
          <h2 id="cal-rem-heading">{reminder === null ? 'New reminder' : 'Edit reminder'}</h2>
          <button type="button" className="cal-pickpop__close" aria-label="Close" title="Close" disabled={saving || question !== false} onClick={leave}><X size={14} aria-hidden="true" /></button>
        </div>
        <label className="cal-field">
          <span className="cal-field__label">What</span>
          <input ref={first} className="cal-input" value={title} maxLength={300} readOnly={saving} onChange={event => change({ title: event.target.value })} />
        </label>
        <label className="cal-field">
          <span className="cal-field__label">Note</span>
          <textarea className="cal-input is-note" rows={2} value={note} maxLength={4000} readOnly={saving} onChange={event => change({ note: event.target.value })} />
        </label>
        {link !== null && (
          <div className="cal-field">
            <span className="cal-field__label">Linked to</span>
            <span className="cal-linkchip"><Link2 size={14} aria-hidden="true" /><span className="cal-cut">{link.ref} · {link.title}</span>
              <button type="button" aria-label="Remove link" title="Remove link" onClick={() => change({ link: null })}><X size={12} aria-hidden="true" /></button></span>
          </div>
        )}
        <div className="cal-dialog__grid">
          <div className="cal-field"><label className="cal-field__label" htmlFor="cal-rem-day">Day</label>
            <DayField id="cal-rem-day" value={date} onChange={day => change({ date: day })} /></div>
          <div className="cal-field"><label className="cal-field__label" htmlFor="cal-rem-time">Time</label>
            <TimeField id="cal-rem-time" value={time} onChange={clock => change({ time: clock })} /></div>
          <label className="cal-field"><span className="cal-field__label">Alarm</span>
            <select className="cal-input" value={alarmMinutes} onChange={event => change({ alarmMinutes: Number(event.target.value) })}>
              {ALARMS.map(each => <option key={each.minutes} value={each.minutes}>{each.label}</option>)}
            </select></label>
          <label className="cal-field"><span className="cal-field__label">Repeat</span>
            <select className="cal-input" value={repeat} onChange={event => change({ repeat: event.target.value as ReminderRepeat })}>
              {REPEATS.map(each => <option key={each.repeat} value={each.repeat}>{each.label}</option>)}
            </select></label>
        </div>
        <div className="cal-field">
          <span className="cal-field__label">Notify on</span>
          <Toggle icon={<Monitor size={16} aria-hidden="true" />} name="This Mac" on={notifyMac} onChange={on => change({ notifyMac: on })} />
          <Toggle icon={<Smartphone size={16} aria-hidden="true" />} name="iPhone" on={notifyPhone} onChange={on => change({ notifyPhone: on })} />
        </div>
        {error !== null && <p className="cal-note" role="alert">{error}</p>}
        <div className="cal-dialog__actions" onClickCapture={onePress}>
          {question || <>
            <Button variant="ghost" size="sm" type="button" disabled={saving} onClick={leave}>Cancel</Button>
            <Button size="sm" type="submit" pending={saving} disabled={!ready}><Bell size={14} aria-hidden="true" />Save reminder</Button>
          </>}
        </div>
      </form>
    </dialog>
  );
}

function Toggle({ icon, name, on, onChange }: { icon: ReactNode; name: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="cal-toggle">
      {icon}<span>{name}</span>
      <button type="button" role="switch" aria-checked={on} aria-label={`Notify on ${name === 'This Mac' ? 'this Mac' : name}`} className="cal-switch"
        onClick={() => onChange(!on)}><span /></button>
    </div>
  );
}
