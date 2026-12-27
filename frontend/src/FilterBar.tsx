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
import { useRef, useState, type ReactNode, type Ref } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { MenuItem, Popover } from '@shifting/jira/renderer';
import { Button } from '@shifting/ui/slate';
import './css/filter-bar.css';

/*
 * What narrows a list of work, the same on every page: quiet words on one line (`.mw-strip`), or beside a page's tabs
 * (`.filter-words`), and search as an icon at its end. They look as the Jira tab's own menus do.
 */

/** One filter: a button that says what is picked, with ✕ to take it back, over its choices. */
export function FilterMenu({ name, any, value, onClear, children }: { name: string; any: string; value: string | null; onClear: () => void; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);
  return (
    <div className="jira-anchor">
      <button ref={button} type="button" className={`jira-chip-button${value === null ? '' : ' is-on'}`} aria-label={`${name}: ${value ?? any}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(now => !now)}>
        <span className="jira-chip-button__value">{value ?? any}</span>{value === null && <ChevronDown size={14} aria-hidden="true" />}</button>
      {value !== null && <button type="button" className="mw-filter__off" aria-label={any} title={any} onClick={() => { onClear(); close(); button.current?.focus(); }}><X size={14} aria-hidden="true" /></button>}
      {open && <Popover label={name} className="mw-filter__menu" onClose={close}>{children(close)}</Popover>}
    </div>
  );
}

/** A filter over a few choices, the first of which is no filter. */
export function Filter<T extends string | number>({ name, value, options, onChange }: {
  name: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const [any] = options;
  return <FilterMenu name={name} any={any.label} value={value === any.value ? null : options.find(each => each.value === value)?.label ?? null} onClear={() => onChange(any.value)}>
    {close => options.map(option => <MenuItem key={option.value} selected={option.value === value} onPick={() => { onChange(option.value); close(); }}>{option.label}</MenuItem>)}
  </FilterMenu>;
}

/** A filter that is only on or off. */
export function FilterToggle({ on, title, onChange, children }: { on: boolean; title?: string; onChange: (on: boolean) => void; children: ReactNode }) {
  return <button type="button" className={`jira-chip-button filter-toggle${on ? ' is-on' : ''}`} title={title} aria-pressed={on} onClick={() => onChange(!on)}>{children}{on && <X size={14} aria-hidden="true" />}</button>;
}

/** Search as an icon, which opens its field in place; the field stays while it has words. */
export function Find({ value, onChange, placeholder, label, inputRef }: { value: string; onChange: (value: string) => void; placeholder: string; label: string; inputRef?: Ref<HTMLInputElement> }) {
  const [open, setOpen] = useState(false);
  // Put away on purpose, it hands the keyboard to its icon.
  const back = useRef(false);
  const stop = () => { back.current = true; onChange(''); setOpen(false); };
  if (!open && value === '') return <Button ref={button => { if (button !== null && back.current) { back.current = false; button.focus(); } }} variant="ghost" size="icon-sm" type="button" aria-label={label} title={label}
    onClick={() => setOpen(true)}><Search aria-hidden="true" /></Button>;
  return <label className="mw-find" onBlur={event => { if (value === '' && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}><Search size={14} aria-hidden="true" />
    <input ref={inputRef} autoFocus={open} type="search" placeholder={placeholder} aria-label={label} value={value} onChange={event => onChange(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); stop(); } }} />
    <button type="button" className="mw-filter__off" aria-label="Stop finding" title="Stop finding" onClick={stop}><X size={14} aria-hidden="true" /></button></label>;
}
