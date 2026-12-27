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

import { CalendarDays } from 'lucide-react';
import { clock, typedTime, weekdayDate } from '@shifting/ui/displayText';
import { useMenu } from '@shifting/ui/useMenu';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { useEffect, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { isoDay } from '../recent/model';
import { sameMonth, stepCursor } from './model';
import { MonthGrid } from './Sources';
import '../css/calendar.css';

// The system's date and time pickers paint the chosen value blue whatever the page's colours, so Shifting draws its own.

const TIMES = Array.from({ length: 96 }, (_, index) => `${String(Math.floor(index / 4)).padStart(2, '0')}:${String(index % 4 * 15).padStart(2, '0')}`);

/** A field's own list closes when focus leaves the field. */
const leaves = (close: () => void) => (event: FocusEvent<HTMLElement>) => { if (!event.currentTarget.contains(event.relatedTarget)) close(); };

/** A day, chosen from a month like the Calendar's own; an empty value is no day yet. */
export function DayField({ id, value, onChange }: { id: string; value: string; onChange: (day: string) => void }) {
  const [month, setMonth] = useState<string | null>(null);
  const dismiss = usePopoverDismiss(() => setMonth(null), true);
  const today = isoDay(new Date());
  const year = value.slice(0, 4) === today.slice(0, 4) ? '' : `, ${value.slice(0, 4)}`;
  return (
    <div className="cal-drop" onBlur={leaves(() => setMonth(null))}>
      <button id={id} type="button" className="cal-input cal-drop__button" aria-haspopup="dialog" aria-expanded={month !== null}
        onClick={() => setMonth(month === null ? value || today : null)}>
        {value === '' ? 'Any day' : <>{weekdayDate(value)}{year}</>}<CalendarDays size={14} aria-hidden="true" />
      </button>
      {month !== null && (
        <div ref={dismiss} className="cal-drop__pop cal-mini slate-menu" data-soft="popover" role="dialog" aria-label="Choose a day" onMouseDown={event => event.preventDefault()}>
          <MonthGrid month={month} onMonth={steps => setMonth(stepCursor('month', month, steps))} day={day => (
            <button key={day} type="button" aria-label={weekdayDate(day)} aria-pressed={day === value}
              className={`cal-mini__day${day === today ? ' is-today' : ''}${day === value ? ' is-cursor' : ''}${sameMonth(day, month) ? '' : ' is-outside'}`}
              onClick={() => { onChange(day); setMonth(null); }}>
              {Number(day.slice(8))}
            </button>
          )} />
        </div>
      )}
    </div>
  );
}

/** A time to type, or to choose from every quarter hour; `onChange` hears only whole times, and what was typed is written as the clock does when focus leaves. */
export function TimeField({ id, value, onChange }: { id: string; value: string; onChange: (time: string) => void }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const menu = useMenu<HTMLUListElement>(() => setOpen(false), true);
  // A time the form did not take, such as while it is being saved, gives way to the one it has.
  const now = typed !== null ? typedTime(typed) : null, shown = typed === null || now !== null && now !== value ? clock(value) : typed;
  const near = TIMES.find(each => each >= value) ?? TIMES[TIMES.length - 1];
  useEffect(() => {
    const list = open ? document.getElementById(`${id}-list`) : null, item = list?.querySelector<HTMLElement>(`[data-time="${near}"]`);
    if (list && item) list.scrollTop = item.offsetTop - (list.clientHeight - item.offsetHeight) / 2;
  }, [id, open, near]);
  const choose = (time: string) => { setTyped(null); onChange(time); };
  const key = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const next = event.key === 'ArrowDown' ? TIMES.find(each => each > value) : TIMES.findLast(each => each < value);
    if (next !== undefined) choose(next);
    setOpen(true);
  };
  return (
    <div className="cal-drop" onBlur={leaves(() => { setOpen(false); setTyped(null); })}>
      <input id={id} className="cal-input" required value={shown} maxLength={8} autoComplete="off" role="combobox" aria-expanded={open}
        aria-controls={`${id}-list`} onFocus={() => setOpen(true)} onMouseDown={() => setOpen(true)} onKeyDown={key}
        onChange={event => { const time = typedTime(event.target.value); setTyped(event.target.value); if (time !== null) onChange(time); }} />
      {open && (
        <ul id={`${id}-list`} ref={menu} className="cal-drop__pop is-list slate-menu" data-soft="menu" role="listbox" aria-label="Times" onMouseDown={event => event.preventDefault()}>
          {TIMES.map(each => (
            <li key={each} role="option" aria-selected={each === value} data-time={each} className="slate-menu__item" onClick={() => { choose(each); setOpen(false); }}>{clock(each)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
