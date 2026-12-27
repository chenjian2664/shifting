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

import { shortDate } from '@shifting/ui/displayText';
import { ago as elapsed } from '@shifting/ui/relativeTime';
import { SettingsRow } from '@shifting/ui/settings';
import { Badge, WaitButton } from '@shifting/ui/slate';
import { CircleAlert, Cloud, Laptop, Monitor, Smartphone } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { RemoteComparison, RemoteDeviceKind } from '../contracts';
import { useRemoteHost } from './host';

/** The settings cards' small parts, for a server of your own and for the one anyone may sign up to. */
export const icon = { size: 16, strokeWidth: 1.7, 'aria-hidden': true } as const;

/** What a server knows of whoever is on it. */
export const SEEN = 'Your email, your GitHub username, your devices’ names, which devices talk, when, and how big each message is. It can’t read them, except your chats with people, if you turn chat on.';

export function Tile({ tone, children }: { tone?: 'good' | 'warning' | 'bad'; children: ReactNode }) {
  return <span className={`setw-tile${tone === undefined ? '' : ` is-${tone}`}`} aria-hidden="true">{children}</span>;
}

/** A quiet word on where something stands, as high as the line it's in. */
export function Pill({ children }: { children: ReactNode }) {
  return <Badge variant="secondary" className="-my-px text-muted-foreground">{children}</Badge>;
}

/** A row led by a tile: the server, a device or a person. Devices under a person sit indented. */
export function TileRow({ tile, title, sub, live, indent, children }: {
  tile: ReactNode; title: ReactNode; sub: ReactNode; live?: boolean; indent?: boolean; children?: ReactNode;
}) {
  return <div className={`setw-row${indent === true ? ' remote-indent' : ''}`}>
    {tile}
    <div className="setw-row-main">
      <div className="setw-row-title">{title}</div>
      <div className="setw-row-sub" role={live === true ? 'status' : undefined}>{sub}</div>
    </div>
    {children !== undefined && <div className="setw-row-controls">{children}</div>}
  </div>;
}

/** A labelled field, with what's wrong with it in place of the line under the label. */
export function FieldRow({ id, label, sub, note, children }: { id: string; label: string; sub: string; note: string | null; children: ReactNode }) {
  return <div className="setw-row">
    <div className="setw-row-main">
      <label className="setw-row-title" htmlFor={id}>{label}</label>
      {note === null ? <div className="setw-row-sub">{sub}</div> : <Note>{note}</Note>}
    </div>
    <div className="setw-row-controls">{children}</div>
  </div>;
}

/** `busy` says that the page is at something: the button that gave its promise waits for it, and the others are off. */
type Press = { children: ReactNode; busy?: boolean; disabled?: boolean; onClick: () => unknown };

/** `label` tells it from others that read the same. */
export function Outline({ label, ...press }: Press & { label?: string }) {
  return <WaitButton variant="outline" className="setw-btn" aria-label={label} {...press} />;
}

/** Takes a row's thing out of its list. */
export function Quiet(press: Press) {
  return <WaitButton variant="ghost" className="setw-btn is-quiet" {...press} />;
}

export function Primary(press: Press) {
  return <WaitButton className="setw-btn-primary" {...press} />;
}

/** Asks before something only the server can do. Without its answer the dialog stays, says why with `failure`, and can try again. */
export function AskDialog({ busy, work, failure, onClose, ...dialog }: {
  title: string; confirmLabel: string; confirmDisabled?: boolean; danger?: boolean; children: ReactNode;
  busy: boolean; work: () => Promise<boolean>; failure: string | null; onClose: () => void;
}) {
  const { Dialog } = useRemoteHost();
  const [failed, setFailed] = useState(false);
  const ask = () => {
    setFailed(false);
    void work().then(done => { if (done) onClose(); else setFailed(true); });
  };
  return <Dialog {...dialog} pending={busy} error={failed ? failure : null} onConfirm={ask} onCancel={onClose} />;
}

/** A card's last line: something to do, and a word on it. */
export function Foot({ children }: { children: ReactNode }) {
  return <div className="setw-foot-row">{children}</div>;
}

/** What a card doesn't say itself, once, under it. */
export function Under({ children }: { children: ReactNode }) {
  return <div className="setw-footnote">{children}</div>;
}

export function Note({ children }: { children: ReactNode }) {
  return <div className="setw-row-sub setw-note is-bad"><CircleAlert size={14} aria-hidden="true" /><span>{children}</span></div>;
}

export function Section({ children }: { children: ReactNode }) {
  return <div className="setw-section"><span className="setw-section-title">{children}</span></div>;
}

/** A device's tile; a task host's is the cloud mark, a cloud on a filled tile, as everywhere the app names it. */
export function DeviceTile({ kind }: { kind: RemoteDeviceKind }) {
  if (kind === 'host') return <span className="cloud-mark is-32" aria-hidden="true"><Cloud size={16} /></span>;
  return <Tile>{kind === 'phone' ? <Smartphone {...icon} /> : kind === 'client' ? <Monitor {...icon} /> : <Laptop {...icon} />}</Tile>;
}

export function day(at: number): string {
  return shortDate(at);
}

/** "just now", "2m ago", "3h ago", then the day. */
export function ago(at: number, now: number): string {
  return now - at < 24 * 60 * 60_000 ? elapsed(at, now) : day(at);
}

/** 482913 as 482 913, easier to read aloud. */
export function spaced(code: string): string {
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

/** "Studio Mac and Jane’s iPhone"; past three, the first two and how many more. */
export function listed(names: string[], type: 'conjunction' | 'disjunction'): string {
  return new Intl.ListFormat('en-GB', { type }).format(names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} others`] : names);
}

/** While several devices compare with this Mac, each with its own digits: any one of them can let it in. */
export function SeveralDigits({ comparisons, busy, onConfirm }: { comparisons: RemoteComparison[]; busy: boolean; onConfirm: (digits: string) => unknown }) {
  const matching = comparisons.filter(one => one.confirmed).map(one => one.name);
  return <>
    {matching.length === 0
      ? <SettingsRow title="Which of these shows the same digits?" subtitle="Any one is enough. Choose They match beside it, then type them there." />
      : <SettingsRow title={`Now type its digits on ${listed(matching, 'disjunction')}`} subtitle="This page moves on by itself." />}
    {comparisons.map(({ name, digits, confirmed }) => <SettingsRow key={`${name} ${digits}`} title={name}>
      <output aria-label={`Code for ${name}`} className="remote-code">{spaced(digits)}</output>
      {!confirmed && <Outline label={`They match on ${name}`} busy={busy} onClick={() => onConfirm(digits)}>They match</Outline>}
    </SettingsRow>)}
  </>;
}
