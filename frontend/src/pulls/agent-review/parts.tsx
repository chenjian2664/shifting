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
import { CircleAlert, CircleHelp, CircleMinus, Lock, MessageSquare, OctagonAlert, PencilLine, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { Button } from '@shifting/ui/slate';
import { useMenu } from '@shifting/ui/useMenu';
import type { FindingKind } from './model';

export type TileTone = 'info' | 'ok' | 'bad' | 'warn' | 'neutral';

/** A small tinted square with an icon: how a state or a kind shows, in place of a coloured line or border. */
export function Tile({ tone, size, title, children }: { tone: TileTone; size?: 'sm' | 'lg'; title?: string; children: ReactNode }) {
  return <span className={`sm-tile is-${tone}${size === undefined ? '' : ` is-${size}`}`} title={title}>{children}</span>;
}

/** A part of Summary beside a review, in one line: its mark, its name with a gray line about it, then what can be done there. */
export function SummaryLine({ icon: Icon, name, says, children }: { icon: LucideIcon; name: string; says: string; children: ReactNode }) {
  return <div className="sm-row is-line">
    <Tile tone="neutral"><Icon size={12} aria-hidden="true" /></Tile>
    <span className="sm-row__name"><span>{name}</span><span className="sm-muted sm-small sm-ell">{says}</span></span>
    {children}
  </div>;
}

const KIND_ICONS: Record<FindingKind, LucideIcon> = {
  Critical: OctagonAlert, High: TriangleAlert, Medium: CircleAlert, Low: CircleMinus, Suggestion: MessageSquare, Question: CircleHelp, Nit: PencilLine,
};

/** The mark of how bad a finding is: red for what should not be merged, gray for the rest and for one that is settled. */
export function KindMark({ kind, settled = false }: { kind: FindingKind; settled?: boolean }) {
  const Icon = KIND_ICONS[kind];
  return <Tile tone={!settled && (kind === 'Critical' || kind === 'High') ? 'bad' : 'neutral'} size="sm"><Icon size={12} aria-hidden="true" /></Tile>;
}

/** A finding card's action that waits for an answer, where it was pressed. */
export function CardAction(props: ComponentProps<typeof Button>) {
  return <Button variant="ghost" size="sm" type="button" className="px-2 @max-[440px]/finding:px-1.5" {...props} />;
}

/** Nothing in a review reaches GitHub without a click; every review surface says so. */
export function LocalNote() {
  return <span className="sm-local" title="Nothing reaches GitHub until you click Post or submit your review">
    <Lock size={12} aria-hidden="true" />Local<span className="sm-local__more"> · never posted</span>
  </span>;
}

/** A button with a menu hanging from it; the menu closes on a pick, an outside press or Escape. */
export function MenuButton({ button, label, title, up = false, left = false, width, onOpen, children }: {
  /** The button's class and content. */
  button: { className: string; content: ReactNode };
  label?: string;
  title?: string;
  /** Opens above the button, as at the foot of a card. */
  up?: boolean;
  /** Hangs from the button's left edge. */
  left?: boolean;
  width?: number;
  onOpen?: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const menu = useMenu(close, true);
  return <span className="sm-menu-host">
    <button type="button" className={button.className} aria-label={label} title={title} aria-haspopup="menu" aria-expanded={open}
      onClick={() => { if (!open) onOpen?.(); setOpen(!open); }}>{button.content}</button>
    {open && <div ref={menu} className={`sm-menu slate-menu${up ? ' is-up' : ''}${left ? ' is-left' : ''}`} data-soft="menu" role="menu" aria-label={label} style={width === undefined ? undefined : { width }}>
      {children(close)}
    </div>}
  </span>;
}
