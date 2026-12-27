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

import type { MouseEvent, ReactNode } from 'react';
import { Spinner } from './slate/spinner';
import { useWaiting } from './slate/waiting';
import './cards.css';

export type CardTone = 'blue' | 'amber' | 'red' | 'green' | 'neutral' | 'orange' | 'purple';

type ClickableProps = {
  className?: string;
  /** What a screen reader calls the whole card or row. */
  label?: string;
  title?: string;
  onOpen: () => void;
  children: ReactNode;
};

/** A card or row that opens on a click, Enter or Space, leaving keys meant for a control inside it alone. */
export function Clickable({ className, label, title, onOpen, children }: ClickableProps): React.JSX.Element {
  return (
    <div className={className} role="button" tabIndex={0} aria-label={label} title={title} onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        onOpen();
      }}>
      {children}
    </div>
  );
}

/** A card: the box every list of things to open draws. Compact ones are the small cards on Home. */
export function Card({ compact = false, selected = false, className = '', ...props }: ClickableProps & { compact?: boolean; selected?: boolean }): React.JSX.Element {
  return <Clickable {...props} className={`card${compact ? ' is-compact' : ''}${selected ? ' is-selected' : ''} ${className}`.trim()} />;
}


/** A small action on a card; it never opens the card it sits on. */
export function IconButton({ label, title = label, tone, pressed, pending = false, off = false, disabled, onClick, children }: {
  label: string;
  title?: string;
  /** Ack turns green and danger red under the pointer; active is an on toggle, and selected the chosen one of a set. */
  tone?: 'ack' | 'danger' | 'active' | 'selected';
  pressed?: boolean;
  /** Its action is under way: it waits in place, as Slate's Button does. */
  pending?: boolean;
  /** It takes no press now, but keeps the keyboard, and its tip can say why. */
  off?: boolean;
  disabled?: boolean;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}): React.JSX.Element {
  const waiting = useWaiting(pending);
  return (
    <button type="button" className={`card-iconbtn${tone === undefined ? '' : ` is-${tone}`}${off ? ' is-off' : ''}`} title={title} aria-label={label} aria-pressed={pressed}
      aria-disabled={pending || off || undefined} aria-busy={pending || undefined} disabled={disabled}
      onClick={(event) => { event.stopPropagation(); if (!pending && !off) onClick(event); }}>
      {waiting ? <Spinner /> : children}
    </button>
  );
}

/** A short label in a tone, or a plain outline for where an item stands; a running state spins. */
export function Pill({ tone = 'neutral', outline = false, waiting = false, spinning = false, className = '', title, children }: {
  tone?: CardTone;
  outline?: boolean;
  /** An outline's edge is amber where the item waits on the user, and only there. */
  waiting?: boolean;
  spinning?: boolean;
  /** `is-square` and `is-struck` draw a ticket's status as it moved. */
  className?: string;
  title?: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <span className={`pill ${outline ? `is-outline${waiting ? ' is-waiting' : ''}` : `is-${tone}`}${spinning ? ' is-spinning' : ''} ${className}`.trim()} title={title}>
      {spinning && <Spinner size={12} />}
      {children}
    </span>
  );
}
