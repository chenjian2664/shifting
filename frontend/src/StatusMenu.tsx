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
import { Check, ChevronDown } from 'lucide-react';
import { useCallback, useState, type CSSProperties, type ReactNode } from 'react';
import { Spinner, useWaiting } from '@shifting/ui/slate';
import { useMenu } from '@shifting/ui/useMenu';
import './css/status-menu.css';

export type StatusTone = 'open' | 'draft' | 'queued' | 'merged' | 'closed';
/** A step work can be at; its mark takes the color of `tone` in a list and the button's own on the button. */
export type StatusChoice = { id: string; label: string; icon: ReactNode; tone: StatusTone };

const FILLS: Record<StatusTone, string> = { open: '--success', draft: '--draft', queued: '--warning', merged: '--merged', closed: '--closed' };

/** What a pull request or an issue is at: a filled button whose list changes it. Without choices it only says so. */
export default function StatusMenu({ current, choices, busy = false, onPick, next }: {
  current: StatusChoice;
  /** Null while they are still being read: the button has its place and opens nothing yet. */
  choices: readonly StatusChoice[] | null;
  /** It is being changed, which the button waits for. */
  busy?: boolean;
  onPick: (choice: StatusChoice) => void;
  /** What a choice still has to ask, such as which issue a duplicate repeats; it takes the list's place, and `close` puts it away. */
  next?: (choice: StatusChoice, close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState<'list' | StatusChoice | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const menu = useMenu<HTMLDivElement>(close, true);
  const waiting = useWaiting(busy);
  const face = <>{waiting ? <Spinner /> : current.icon}<span>{current.label}</span></>;
  // The step before, whose color a new one turns from.
  const [turn, setTurn] = useState<{ to: StatusTone; from?: StatusTone }>({ to: current.tone });
  if (turn.to !== current.tone) setTurn({ to: current.tone, from: turn.to });
  const look = { className: `status-menu__button is-${current.tone}`, style: turn.from && { '--was': `var(${FILLS[turn.from]})` } as CSSProperties };
  if (choices?.length === 0) return <span {...look}>{face}</span>;
  const off = busy || choices === null;
  return <div className="status-menu">
    <button type="button" {...look} title="Change the status" aria-label={`Status: ${current.label}`} aria-haspopup="menu" aria-expanded={open === 'list'}
      aria-disabled={off || undefined} aria-busy={busy || undefined} onClick={() => { if (!off) setOpen(value => value === null ? 'list' : null); }}>{face}<ChevronDown aria-hidden="true" /></button>
    {open === 'list' && choices !== null && <div ref={menu} className="status-menu__list slate-menu" data-soft="menu" role="menu" aria-label="Status">{choices.map(choice => <button key={choice.id} type="button" role="menuitemradio"
      className="slate-menu__item" aria-checked={choice.id === current.id} onClick={() => {
        const asks = choice.id === current.id ? null : next?.(choice, close) ?? null;
        setOpen(asks === null ? null : choice);
        if (asks === null && choice.id !== current.id) onPick(choice);
      }}><span className="slate-menu__check">{choice.id === current.id && <Check aria-hidden="true" />}</span>
      <span className={`slate-menu__icon status-menu__mark is-${choice.tone}`}>{choice.icon}</span>{choice.label}</button>)}</div>}
    {open !== null && open !== 'list' && next?.(open, close)}
  </div>;
}
