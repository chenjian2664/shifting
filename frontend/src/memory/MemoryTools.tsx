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
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { Bot, ChevronDown, GitPullRequest, Globe, Info, User } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { MemoryDto, MemoryPageDto } from './contracts';
import { matches, type MemorySourceFilter } from './model';

const SOURCES = [['PR', GitPullRequest, 'from pull requests'], ['USER', User, 'yours'], ['TASK', Bot, 'from tasks and reviews'], ['PAGE', Globe, 'from pages']] as const;

/** Where memories come from, as icons with their counts. One narrows the list to its own; pressed again it lets go. */
export function SourceChoices({ memories, value, onChange }: { memories: MemoryDto[]; value: MemorySourceFilter; onChange: (source: MemorySourceFilter) => void }) {
  return <div className="mem-sources" role="group" aria-label="Source">{SOURCES.map(([id, Icon, words]) => {
    const count = memories.filter(memory => matches(memory, 'ALL', id, '')).length, on = value === id;
    return (count > 0 || on) && <button key={id} type="button" className="mem-source-choice" aria-pressed={on} aria-label={`${count} ${words}`}
      title={on ? 'Show every source' : `${count} ${words}`} onClick={() => onChange(on ? 'ANY' : id)}><Icon size={14} aria-hidden="true" />{count}</button>;
  })}</div>;
}

type Switches = MemoryPageDto['switches'];

/** Which agents get memory. It is set once, so it rests as a line, which warns where one of them gets none. */
export function MemoryUse({ switches, busy, onSave }: { switches: Switches; busy: boolean; onSave: (next: Switches) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const panel = usePopoverDismiss(() => setOpen(false), true);
  const { reviews, development } = switches;
  const words = reviews && development ? 'Used in reviews and tasks' : reviews ? 'Not used in tasks' : development ? 'Not used in reviews' : 'Not used by agents';
  return <span className="mem-use">
    <button type="button" className={`mem-use__button${reviews && development ? '' : ' is-off'}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(shown => !shown)}>
      {words}<ChevronDown size={14} aria-hidden="true" /></button>
    {open && <div ref={panel} className="mem-use__panel slate-menu" data-soft="popover" role="dialog" aria-label="Agents that get memory">
      <div className="slate-menu__heading">Agents use memory in</div>
      <MemorySwitch on={reviews} busy={busy} onSave={on => onSave({ ...switches, reviews: on })}>Reviews</MemorySwitch>
      <MemorySwitch on={development} busy={busy} onSave={on => onSave({ ...switches, development: on })}>Development tasks</MemorySwitch>
    </div>}
  </span>;
}

/** Whether one kind of agent gets memory. The pick shows at once and takes no other until it is saved. */
function MemorySwitch({ on, busy, onSave, children }: { on: boolean; busy: boolean; onSave: (on: boolean) => Promise<boolean>; children: string }) {
  const [picked, setPicked] = useState<boolean | null>(null);
  return <label><input type="checkbox" checked={picked ?? on} disabled={busy && picked === null} onChange={event => {
    if (picked !== null) return;
    setPicked(event.target.checked);
    void onSave(event.target.checked).then(() => setPicked(null));
  }} />{children}</label>;
}

/** Something that can be run here: its name with what starts or stops it beside, then what it is at. */
export function RunCard({ label, icon, title, action, children }: { label: string; icon: ReactNode; title: ReactNode; action: ReactNode; children: ReactNode }) {
  return <div className="mem-learn" role="group" aria-label={label}>
    <span className="mem-learn__icon">{icon}</span>
    <div className="mem-learn__main">
      <div className="mem-learn__head"><div className="mem-learn__title">{title}</div>{action}</div>
      {children}
    </div>
  </div>;
}

/** One line of what a card is at; how it works is behind the mark. */
export function CardLine({ children, about }: { children: ReactNode; about: string }) {
  return <div className="mem-card-line"><span>{children}</span>
    <button type="button" className="mem-card-about" title={about} aria-label={about}><Info size={14} aria-hidden="true" /></button></div>;
}
