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

import { timeValue } from '@shifting/ui/displayText';
import { Button, Failure, Loading, Textarea } from '@shifting/ui/slate';
import { AlignLeft, Check, CircleHelp, Clock, Mail, MapPin, Pencil, Sparkle, SquareArrowOutUpRight, Trash2, Users, Video, X, XCircle } from 'lucide-react';
import { useEffect, useState, type CSSProperties, type MouseEvent, type ReactNode, useRef, type FormEvent, type KeyboardEvent, useSyncExternalStore } from 'react';
import type { GoogleAccount, GoogleCalendar, GoogleEvent, GoogleEventDetail, GoogleEventDraft, GoogleReply } from '../contracts';
import { instant, isoDay, parseDay, shiftDay, when } from './calendarFormat';
import { useGoogleHost } from './host';
import { People } from './MailComposer';
import PersonMark from './PersonMark';
import { useGridCard } from './useGridCard';
import { onePress, useLeave } from './useLeave';

/** An event on a calendar grid: the account it was read with, and its calendar's colour and name. */
export type EventItem = { profile: string; event: GoogleEvent; color: string; calendar: string };
/**
 * The event whose card is open and what on the grid opened it; what was read of it: its details, or why they could not be read; and what the
 * card asks, whether that is on its way to Google, and why Google refused it.
 */
type Open = EventItem & { from: HTMLElement; detail: GoogleEventDetail | null; error: string | null; review: Review; writing: boolean; writeError: string | null };
/**
 * The form asks for the first day alone. One that goes on for days ends as many `days` after it as before, and one that goes past midnight,
 * `overnight`, on the next day for as long as it ends at an earlier hour than it starts.
 */
type Form = { profile: string; calendarId: string; title: string; day: string; days: number; overnight: boolean; startTime: string; endTime: string; allDay: boolean; guests: string[];
  description: string; meet: boolean };
/** `opened` is the form as it opened. `saved` runs once Google took a new event the dialog was opened with, such as one the Assistant offered. */
type Dialog = { form: Form; opened: Form; editing: GoogleEvent | null; review: boolean; saving: boolean; error: string | null; saved?: () => void };

/** A new event's values to open the dialog with: its account and calendar, title, times, guests, description and whether it gets a Meet link. */
export type EventFill = { profile: string; calendarId: string; title: string; start: string; end: string; guests: string[]; description: string; meet: boolean };
type Review = { kind: 'reply'; reply: Exclude<GoogleReply, 'NEEDS_ACTION'> } | { kind: 'delete' } | null;

export const errorText = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback;
const draftOf = (form: Form): GoogleEventDraft => ({
  calendarId: form.calendarId, title: form.title.trim(), description: form.description, allDay: form.allDay, attendees: form.guests, meet: form.meet,
  start: form.allDay ? form.day : instant(form.day, form.startTime),
  end: form.allDay ? shiftDay(form.day, form.days + 1) : instant(shiftDay(form.day, form.overnight && form.endTime <= form.startTime ? 1 : form.days), form.endTime),
});
const daysOf = ({ start, end, allDay }: Pick<GoogleEvent, 'start' | 'end' | 'allDay'>) => {
  const [day, last] = allDay ? [start, shiftDay(end, -1)] : [isoDay(new Date(start)), isoDay(new Date(end))];
  const days = Math.round((parseDay(last).getTime() - parseDay(day).getTime()) / 86_400_000), overnight = !allDay && days === 1 && timeValue(end) <= timeValue(start);
  return { day, days: overnight ? 0 : days, overnight };
};
const editForm = (item: GoogleEventDetail, profile: string): Form => ({
  profile, calendarId: item.event.calendarId, title: item.event.title, description: item.description, ...daysOf(item.event), allDay: item.event.allDay,
  startTime: item.event.allDay ? '09:00' : timeValue(item.event.start), endTime: item.event.allDay ? '10:00' : timeValue(item.event.end),
  guests: item.attendees.filter(person => !person.self).map(person => person.email), meet: false,
});
/** An edit over what its event says by now: only what the user changed stays, so saving it takes nothing back that was changed elsewhere. */
const caughtUp = (dialog: Dialog, now: Form): Dialog => {
  const { form, opened } = dialog;
  const mine = Object.entries(form).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(opened[key as keyof Form]));
  return { ...dialog, opened: now, form: { ...now, ...Object.fromEntries(mine) } };
};
/** Whether something is written that nobody saved. */
const unsaved = ({ form, opened }: Dialog) => JSON.stringify(form) !== JSON.stringify(opened) && [form.title, form.description, ...form.guests].some(text => text.trim() !== '');
const REPLY_WORD: Record<Exclude<GoogleReply, 'NEEDS_ACTION'>, string> = { ACCEPTED: 'Yes', DECLINED: 'No', TENTATIVE: 'Maybe' };

// The dialog covers one page, so another can be opened over a half-written event, which then waits here for the user to come back. Never saved.
let writing: Dialog | null = null;
const watchers = new Set<() => void>();
const watch = (changed: () => void) => { watchers.add(changed); return () => { watchers.delete(changed); }; };
function setDialog(next: Dialog | null | ((now: Dialog | null) => Dialog | null)): void {
  writing = typeof next === 'function' ? next(writing) : next;
  watchers.forEach(changed => changed());
}

/**
 * An event's popover, and the dialog that creates or edits one; every write is reviewed first. The popover belongs in the grid of the
 * {@code span} that is shown, the dialog covers the page it is drawn in. {@code day} is where a new event starts, {@code covered} says that
 * something is drawn above the page, and {@code onChanged} runs after Google took a change.
 */
export function useEventLayer({ accounts, calendars, span, day, covered, onChanged }: {
  accounts: GoogleAccount[]; calendars: Record<string, GoogleCalendar[]>; span: string; day: string; covered: boolean; onChanged: () => Promise<void> | void;
}): {
  open: EventItem | null; pick: (item: EventItem, click: MouseEvent<HTMLElement>) => void; create: () => void;
  createFrom: (fill: EventFill, saved: () => void) => boolean; popover: ReactNode; dialog: ReactNode;
} {
  const { bridge } = useGoogleHost();
  const [open, setOpen] = useState<Open | null>(null);
  const dialog = useSyncExternalStore(watch, () => writing);
  useEffect(() => () => setDialog(now => now !== null && (now.saving || unsaved(now)) ? now : null), []);
  // An edit that waited can be of an event that was changed since.
  useEffect(() => {
    if (writing === null || writing.editing === null || writing.saving) return;
    const { editing, form: { profile } } = writing;
    void bridge.readGoogleEvent(profile, editing.calendarId, editing.id)
      .then(detail => setDialog(now => now?.editing === editing && !now.saving ? caughtUp(now, editForm(detail, profile)) : now), () => {});
  }, [bridge]);

  /** Changes one event's card, or closes it with null. When a late answer comes, it may be gone, or another's in its place, which stays as it is. */
  const patch = ({ event }: EventItem, change: Partial<Open> | null) => setOpen(now => now?.event === event ? change && { ...now, ...change } : now);
  const read = (item: EventItem) => bridge.readGoogleEvent(item.profile, item.event.calendarId, item.event.id)
    .then(detail => patch(item, { detail, error: null }), cause => patch(item, { detail: null, error: errorText(cause, 'Google Calendar did not answer.') }));
  const pick = (item: EventItem, click: MouseEvent<HTMLElement>) => {
    const from = click.currentTarget;
    if (open?.from === from) { setOpen(null); return; }
    setOpen({ ...item, from, detail: null, error: null, review: null, writing: false, writeError: null });
    void read(item);
  };
  /** Closes the card, unless a change is on its way to Google: that one stays, to say how it went. */
  const close = () => setOpen(now => now?.writing ? now : null);
  // Other days have none of these events.
  useEffect(close, [span]);

  const write = async (item: EventItem, action: () => Promise<void>) => {
    patch(item, { writing: true, writeError: null });
    try { await action(); patch(item, null); await onChanged(); }
    catch (cause) { patch(item, { writing: false, writeError: errorText(cause, 'Google Calendar did not take that change.') }); }
  };

  const newForm = (): Form => {
    const account = accounts[0];
    const primary = (calendars[account?.profile ?? ''] ?? []).find(calendar => calendar.primary);
    return { profile: account?.profile ?? '', calendarId: primary?.id ?? 'primary', title: '', day, days: 0, overnight: false, startTime: '14:00', endTime: '14:45',
      allDay: false, guests: [], description: '', meet: false };
  };
  const save = async () => {
    if (!dialog) return;
    const { form, editing } = dialog;
    setDialog({ ...dialog, saving: true, error: null });
    try {
      if (editing) await bridge.updateGoogleEvent(form.profile, editing.id, draftOf(form));
      else await bridge.createGoogleEvent(form.profile, draftOf(form));
      setDialog(null); close(); dialog.saved?.(); await onChanged();
    } catch (cause) {
      setDialog(value => value && { ...value, saving: false, error: errorText(cause, 'Google Calendar did not save it.') });
    }
  };
  /** False when one is half written or on its way to Google, which stays. */
  const openForm = (form: Form, editing: GoogleEvent | null = null, saved?: () => void): boolean => {
    if (writing !== null && (writing.saving || unsaved(writing))) return false;
    setDialog({ form, opened: form, editing, review: false, saving: false, error: null, saved });
    return true;
  };
  const create = () => { close(); openForm(newForm()); };
  const createFrom = (fill: EventFill, saved: () => void) => {
    close();
    return openForm({ profile: fill.profile, calendarId: fill.calendarId, title: fill.title, ...daysOf({ ...fill, allDay: false }), startTime: timeValue(fill.start),
      endTime: timeValue(fill.end), allDay: false, guests: fill.guests, description: fill.description, meet: fill.meet }, null, saved);
  };

  return {
    open,
    pick,
    create,
    createFrom,
    popover: open && <EventPopover key={`${open.profile}|${open.event.calendarId}|${open.event.id}`} open={open} covered={covered || dialog !== null}
      onClose={close} onReview={review => patch(open, { review })} onReadAgain={() => read(open)}
      onReply={reply => { void write(open, () => bridge.answerGoogleInvite(open.profile, open.event.calendarId, open.event.id, reply)); }}
      onDelete={() => { void write(open, () => bridge.deleteGoogleEvent(open.profile, open.event.calendarId, open.event.id)); }}
      onEdit={() => { if (open.detail) openForm(editForm(open.detail, open.profile), open.detail.event); }} />,
    dialog: dialog && <EventDialog dialog={dialog} accounts={accounts} calendars={calendars} onChange={next => setDialog(now => now && next)} onSave={() => { void save(); }} onClose={() => setDialog(null)} />,
  };
}

function EventPopover({ open, covered, onClose, onReview, onReadAgain, onReply, onDelete, onEdit }: {
  open: Open; covered: boolean; onClose: () => void; onReview: (review: Review) => void; onReadAgain: () => Promise<void>;
  onReply: (reply: Exclude<GoogleReply, 'NEEDS_ACTION'>) => void; onDelete: () => void; onEdit: () => void;
}) {
  const host = useGoogleHost();
  const [allGuests, setAllGuests] = useState(false);
  const [allText, setAllText] = useState(false);
  // The card and its questions name the event that was picked, which is the one they act on; its details only fill in.
  const { event, detail, error, review, writing, writeError } = open;
  const card = useGridCard({ from: open.from, beside: true, held: review !== null || writing, covered, onClose,
    onEscape: () => { if (review === null) onClose(); else if (!writing) onReview(null); } });
  const { myReply, mine } = detail?.event ?? event;
  const invite = myReply !== null && !mine;
  const guests = detail?.attendees ?? [];
  const tally = (reply: GoogleReply) => guests.filter(person => person.reply === reply).length;
  const yes = tally('ACCEPTED'); const no = tally('DECLINED'); const waiting = tally('NEEDS_ACTION') + tally('TENTATIVE');
  const others = guests.filter(person => !person.self).length;
  const ask = host.askAbout && <Button variant="ghost" size="sm" type="button" className={`gw-ask${host.askBlocked ? ' gw-blocked' : ''}`}
    aria-disabled={host.askBlocked !== undefined} title={host.askBlocked ?? 'Ask the Assistant about this event'}
    onClick={() => !host.askBlocked && host.askAbout?.({ kind: 'event', profile: open.profile, id: event.id, title: event.title, detail: when(event) })}><Sparkle aria-hidden="true" className="gw-ai" />Ask about this</Button>;
  return <div ref={card} className="gw-pop slate-menu" data-soft="popover" role="dialog" aria-label={event.title || 'Event'} tabIndex={-1}>
    <div className="gw-pop-head">
      <span className="gw-sw" style={{ '--c': open.color } as CSSProperties} aria-hidden="true" />
      <span className="gw-cap gw-cut gw-grow">{open.calendar}</span>
      {detail?.editable && <>
        <Button variant="ghost" size="icon-sm" type="button" className="gw-quiet" aria-label="Edit event" title="Edit event" disabled={writing} onClick={onEdit}><Pencil aria-hidden="true" /></Button>
        <Button variant="ghost" size="icon-sm" type="button" className="gw-quiet" aria-label="Delete event" title="Delete event" disabled={writing} onClick={() => onReview({ kind: 'delete' })}>
          <Trash2 aria-hidden="true" /></Button>
      </>}
      {detail?.link && <Button variant="ghost" size="icon-sm" type="button" className="gw-quiet" aria-label="Open in Google Calendar" title="Open in Google Calendar"
        onClick={() => { if (detail.link) void host.openExternal(detail.link); }}><SquareArrowOutUpRight aria-hidden="true" /></Button>}
      <Button variant="ghost" size="icon-sm" type="button" className="gw-quiet" aria-label="Close" title="Close" disabled={writing} onClick={onClose}><X aria-hidden="true" /></Button>
    </div>
    <div className="gw-pop-body">
      <h3>{event.title || '(no title)'}</h3>
      <div className="gw-prow"><Clock aria-hidden="true" /><span>{when(event)}</span></div>
      {error && <Failure line className="gw-pop-failure" title="Couldn’t read this event" why={error} onRetry={onReadAgain} />}
      {!detail && !error && <Loading className="p-0 text-xs">Reading the event…</Loading>}
      {detail?.video && <div className="gw-prow"><Video aria-hidden="true" /><span className="gw-min">
        <button type="button" className="gw-link" onClick={() => { if (detail.video) void host.openExternal(detail.video); }}>Join the video call</button>
        <span className="gw-cap gw-cut gw-block">{detail.video.replace(/^https:\/\//, '')}</span></span></div>}
      {detail?.place && <div className="gw-prow"><MapPin aria-hidden="true" /><span className="gw-wrap">{detail.place}</span></div>}
      {detail && detail.organizer.email && !detail.organizer.email.endsWith('calendar.google.com') && <div className="gw-prow"><Users aria-hidden="true" />
        <span className="gw-min">
          {guests.length > 0 && <span className="gw-guests" title={`${yes} yes, ${no} no, ${waiting} waiting`}>
            <span>{guests.length === 1 ? '1 guest' : `${guests.length} guests`}</span>
            <span className="gw-tally"><span><Check aria-hidden="true" className="gw-good" />{yes}</span>
              {no > 0 && <span><X aria-hidden="true" className="gw-bad" />{no}</span>}{waiting > 0 && <span><CircleHelp aria-hidden="true" />{waiting}</span>}</span>
          </span>}
          <ul className="gw-people-list">
            {(allGuests ? guests : guests.slice(0, 4)).map(person => <li className="gw-line" key={person.email}>
              <span className="gw-badged"><PersonMark size={24} /><span className={`gw-reply is-${person.reply.toLowerCase()}`} title={person.reply === 'ACCEPTED' ? 'Yes'
                : person.reply === 'DECLINED' ? 'No' : person.reply === 'TENTATIVE' ? 'Maybe' : 'Waiting'}>
                {person.reply === 'ACCEPTED' ? <Check aria-hidden="true" /> : person.reply === 'DECLINED' ? <X aria-hidden="true" /> : <CircleHelp aria-hidden="true" />}</span></span>
              <span className="gw-cut">{person.name || person.email}{person.self ? ' (you)' : ''}</span>
              <span className="gw-cap">{person.organizer ? 'Organizer' : person.optional ? 'Optional' : ''}</span>
            </li>)}
            {guests.length === 0 && <li className="gw-line"><PersonMark size={24} /><span className="gw-cut">{detail.organizer.name || detail.organizer.email}</span>
              <span className="gw-cap">Organizer</span></li>}
            {!allGuests && guests.length > 4 && <li><button type="button" className="gw-link" onClick={() => setAllGuests(true)}>{guests.length - 4} more</button></li>}
          </ul>
        </span></div>}
      {detail?.description && <div className="gw-prow"><AlignLeft aria-hidden="true" /><span className="gw-min">
        <span className={`gw-desc${allText ? '' : ' is-folded'}`}>{detail.description}</span>
        {detail.description.length > 160 && <button type="button" className="gw-link" onClick={() => setAllText(value => !value)}>{allText ? 'Less' : 'More'}</button>}
      </span></div>}
    </div>
    {writeError && <p className="gw-pop-error gw-sm gw-bad gw-wrap" role="alert">{writeError}</p>}
    {review?.kind === 'reply' && detail && <div className="gw-pop-foot gw-pop-review">
      <div className="gw-line gw-top"><span className={`gw-tile ${review.reply === 'DECLINED' ? 'is-bad' : review.reply === 'ACCEPTED' ? 'is-good' : 'is-info'}`}>
        {review.reply === 'ACCEPTED' ? <Check aria-hidden="true" /> : review.reply === 'DECLINED' ? <X aria-hidden="true" /> : <CircleHelp aria-hidden="true" />}</span>
        <span className="gw-stack-2"><span>Reply {REPLY_WORD[review.reply]} to {event.title || 'this event'}</span>
          <span className="gw-sub">{detail.organizer.name || detail.organizer.email || 'The organizer'} sees your reply. Other guests see it in the guest list.</span></span></div>
      <div className="gw-pop-buttons"><Button variant="outline" size="sm" type="button" disabled={writing} onClick={() => onReview(null)}>Cancel</Button>
        <Button size="sm" type="button" pending={writing} onClick={() => onReply(review.reply)}>Send reply</Button></div>
    </div>}
    {review?.kind === 'delete' && <div className="gw-pop-foot gw-pop-review">
      <div className="gw-line gw-top"><span className="gw-tile is-bad"><Trash2 aria-hidden="true" /></span>
        <span className="gw-stack-2"><span>Delete {event.title || 'this event'}?</span>
          <span className="gw-sub">{when(event)}.{others > 0 ? ` Google doesn't email your ${others === 1 ? 'guest' : `${others} guests`} about it.` : ''}</span></span></div>
      <div className="gw-pop-buttons"><Button variant="outline" size="sm" type="button" disabled={writing} onClick={() => onReview(null)}>Cancel</Button>
        <Button variant="destructive" size="sm" type="button" pending={writing} onClick={onDelete}>Yes, delete event</Button></div>
    </div>}
    {!review && detail && (invite ? <div className="gw-pop-foot">
      <span className="gw-muted">Going?</span>
      {(['ACCEPTED', 'DECLINED', 'TENTATIVE'] as const).map(reply => <Button key={reply} variant="outline" size="sm" type="button" aria-pressed={myReply === reply}
        className={myReply === reply ? 'gw-picked' : ''} onClick={() => onReview({ kind: 'reply', reply })}>{REPLY_WORD[reply]}</Button>)}
      <span className="gw-grow" />{ask}
    </div> : ask && <div className="gw-pop-foot gw-end">{ask}</div>)}
  </div>;
}

/** Tab goes round in a dialog over one page, which the browser sees to by itself only in one over the whole window. */
function goRound(event: KeyboardEvent<HTMLElement>) {
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea')].filter(each => !each.matches(':disabled') && each.checkVisibility());
  const [first, last, at] = [stops.at(0), stops.at(-1), document.activeElement];
  // A press between the fields leaves the keyboard on the dialog itself, which stands before its first stop.
  if (event.shiftKey ? at !== first && at !== event.currentTarget : at !== last) return;
  event.preventDefault();
  (event.shiftKey ? last : first)?.focus();
}

/** It covers its own page only, which that page keeps out of reach meanwhile; what is beside the page can still be used. */
function EventDialog({ dialog, accounts, calendars, onChange, onSave, onClose }: {
  dialog: Dialog; accounts: GoogleAccount[]; calendars: Record<string, GoogleCalendar[]>;
  onChange: (dialog: Dialog) => void; onSave: () => void; onClose: () => void;
}) {
  const { DayField, TimeField } = useGoogleHost();
  // The keyboard goes back to what opened it.
  const [opener] = useState(() => document.activeElement);
  useEffect(() => () => { if (opener instanceof HTMLElement && opener.isConnected) opener.focus(); }, [opener]);
  const { form, editing } = dialog;
  const set = (change: Partial<Form>) => onChange({ ...dialog, form: { ...form, ...change } });
  const owner = accounts.find(account => account.profile === form.profile);
  // Opened before the calendars were read, it goes to the account's own one, which Google also knows as primary.
  const goesTo = (calendars[form.profile] ?? []).find(calendar => calendar.id === form.calendarId || calendar.primary && form.calendarId === 'primary');
  // Its account can have been removed while it waited. The list would show the first calendar there is, which the event would not go to.
  const ownerless = editing === null && owner === undefined && accounts.length > 0;
  const valid = form.title.trim().length > 0 && (form.allDay || form.overnight || form.days > 0 || form.endTime > form.startTime) && !ownerless;
  const calendarName = goesTo?.name ?? form.calendarId;
  const title = dialog.review ? (editing ? 'Review the change' : 'Review the new event') : editing ? 'Edit event' : 'New event';
  const { start, end } = draftOf(form);
  const preview: GoogleEvent = { id: '', calendarId: form.calendarId, title: form.title, allDay: form.allDay, myReply: null, mine: true, start, end };
  // Each step takes the keyboard where it begins: the title, or the way back to it.
  const first = useRef<HTMLElement>(null);
  const begins = (element: HTMLElement | null) => { first.current = element; };
  useEffect(() => { first.current?.focus(); }, [dialog.review]);
  const { leave, question } = useLeave({ ask: editing ? 'Discard your changes?' : 'Discard this event?', first, onClose, unsaved: unsaved(dialog) });
  const edit = () => onChange({ ...dialog, review: false, error: null });
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Tab') goRound(event);
    // The month open in it hears the key after the form, and closes alone.
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.currentTarget.querySelector('[data-soft]:not([data-leaving])') !== null) return;
    event.preventDefault();
    event.stopPropagation();
    if (dialog.saving) return;
    if (dialog.review && !question) edit(); else leave();
  };
  const submit = (event: FormEvent) => { event.preventDefault(); if (dialog.review) onSave(); else if (valid) onChange({ ...dialog, review: true }); };
  // A press on the scrim does nothing, so the keyboard stays where it is.
  return <div className="gw-scrim" data-soft="dialog" onMouseDown={press => { if (press.target === press.currentTarget) press.preventDefault(); }}>
    <dialog open className="gw-dialog" aria-label={title} tabIndex={-1} onKeyDown={keys}><form onSubmit={submit}>
      <div className="gw-dialog-head"><h3>{title}</h3>
        <Button variant="ghost" size="icon-sm" type="button" className="gw-quiet" aria-label="Close" disabled={dialog.saving || question !== false} onClick={leave}><X aria-hidden="true" /></Button></div>
      {!dialog.review ? <div className="gw-dialog-body">
        <label className="gw-label"><span>Title</span><input ref={begins} className="gw-input" aria-label="Title" value={form.title} autoFocus onChange={change => set({ title: change.target.value })} /></label>
        <div className="gw-when">
          <div className="gw-label gw-grow"><label htmlFor="gw-event-day">Day</label><DayField id="gw-event-day" value={form.day} onChange={day => set({ day })} /></div>
          {!form.allDay && <>
            <div className="gw-label gw-time"><label htmlFor="gw-event-start">Starts</label>
              <TimeField id="gw-event-start" value={form.startTime} onChange={startTime => set({ startTime })} /></div>
            <div className="gw-label gw-time"><label htmlFor="gw-event-end">Ends</label><TimeField id="gw-event-end" value={form.endTime} onChange={endTime => set({ endTime })} /></div>
          </>}
          <label className="gw-check"><input type="checkbox" checked={form.allDay} onChange={change => set({ allDay: change.target.checked })} />All day</label>
        </div>
        <label className="gw-label"><span>Calendar</span>
          <select className="gw-input" aria-label="Calendar" value={`${form.profile}|${goesTo?.id ?? form.calendarId}`} disabled={editing !== null}
            onChange={change => { const [profile, ...rest] = change.target.value.split('|'); set({ profile, calendarId: rest.join('|') }); }}>
            {ownerless && <option value={`${form.profile}|${form.calendarId}`} disabled>Choose a calendar</option>}
            {accounts.map(account => (calendars[account.profile] ?? []).map(calendar => <option key={`${account.profile}|${calendar.id}`} value={`${account.profile}|${calendar.id}`}>
              {calendar.name} · {account.email}</option>))}
          </select></label>
        <People label="Guests" people={form.guests} onChange={guests => set({ guests })} />
        <label className="gw-label"><span>Description</span>
          <Textarea aria-label="Description" rows={3} value={form.description} onChange={change => set({ description: change.target.value })} /></label>
      </div> : <div className="gw-dialog-body">
        <div className="gw-review">
          <div className="gw-line gw-strong">{form.title.trim()}</div>
          <div className="gw-prow"><Clock aria-hidden="true" /><span>{when(preview)}</span></div>
          <div className="gw-prow"><Users aria-hidden="true" /><span className="gw-wrap">{form.guests.length ? form.guests.join(', ') : 'No guests'}</span></div>
          <div className="gw-prow"><Mail aria-hidden="true" /><span className="gw-cut">{calendarName} · {owner?.email}</span></div>
          {form.meet && <div className="gw-prow"><Video aria-hidden="true" /><span>Google Meet link</span></div>}
          {form.description && <div className="gw-prow"><AlignLeft aria-hidden="true" /><span className="gw-muted gw-wrap">{form.description}</span></div>}
        </div>
        {form.guests.length > 0 && <div className="gw-line gw-top"><span className={`gw-tile ${editing ? '' : 'is-info'}`}><Mail aria-hidden="true" /></span>
          <span className="gw-stack-2">{editing ? <><span>Your guests aren't emailed about this change</span><span className="gw-sub">They see it in their calendars.</span></>
            : <><span>{form.guests.length === 1 ? `${form.guests[0]} gets` : `${form.guests.length} guests get`} an invitation email</span>
              <span className="gw-sub">From {owner?.email}, as soon as you save.</span></>}</span></div>}
        {dialog.error && <div className="gw-line gw-top" role="alert"><span className="gw-tile is-bad"><XCircle aria-hidden="true" /></span>
          <span className="gw-stack-2"><span>Not saved.</span><span className="gw-sub gw-wrap">{dialog.error}</span></span></div>}
      </div>}
      <div className="gw-dialog-foot" onClickCapture={onePress}>
        {question || (dialog.review ? <>
          <Button ref={begins} variant="outline" size="sm" type="button" disabled={dialog.saving} onClick={edit}>Edit</Button>
          <Button size="sm" type="submit" pending={dialog.saving}>{!editing && form.guests.length > 0 ? 'Save and invite' : 'Save'}</Button>
        </> : <>
          <Button variant="ghost" size="sm" type="button" onClick={leave}>Cancel</Button>
          <Button size="sm" type="submit" disabled={!valid}>Review</Button>
        </>)}
      </div>
    </form></dialog>
  </div>;
}
