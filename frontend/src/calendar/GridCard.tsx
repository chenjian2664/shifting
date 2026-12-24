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
import { useGridCard } from '@shifting/google/renderer';
import { X } from 'lucide-react';
import { useContext, useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { LayerCovered } from '../Zoom';

/** Which thing's card is open, and what on the grid opened it, which closes it again; it closes too when the grid moves to another span. */
export function useOpenCard(span: string) {
  const [card, setCard] = useState<{ ref: string; from: HTMLElement } | null>(null);
  useEffect(() => setCard(null), [span]);
  const open = (ref: string, click: MouseEvent<HTMLElement>) => {
    const from = click.currentTarget;
    setCard(now => now?.from === from ? null : { ref, from });
  };
  return { card, open, close: () => setCard(null) };
}

/** A small card over the grid for the thing on it that opened it. */
export function GridCard({ label, className = '', busy = false, held = false, children, onClose, onEscape = onClose, ...behavior }: {
  label: string;
  className?: string;
  /** Something it was asked to do is under way; it stays, to say if that fails. */
  busy?: boolean;
  children: ReactNode;
} & Parameters<typeof useGridCard>[0]) {
  const card = useGridCard({ covered: useContext(LayerCovered), onClose, onEscape: () => { if (!busy) onEscape(); }, held: held || busy, ...behavior });
  return (
    <div ref={card} className={`cal-pickpop${className} slate-menu`} data-soft="popover" role="dialog" aria-label={label} tabIndex={-1}>
      <button type="button" className="cal-pickpop__close" aria-label="Close" title="Close" disabled={busy} onClick={onClose}><X size={14} aria-hidden="true" /></button>
      {children}
    </div>
  );
}
