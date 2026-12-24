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
import { relativeTime } from '@shifting/ui/relativeTime';
import { useEffect, useRef, useState } from 'react';
import { ItemRow, PageRow } from './recent/RecentPalette';
import type { UsedThing } from './lastUsed';
import { useModalDialog } from './useModalDialog';
import './css/recent.css';

/** A quick press and release is over before the list would show. */
const SHOW_MS = 150;

type Held = { things: UsedThing[]; at: number };

/**
 * ⌃Tab goes to what was used last; held, ⌃ keeps the list open while Tab moves through it, and letting go opens the row. A press in a web
 * page or an editor comes through the main process, which gives this window the keys first, so ⌃ is let go here.
 */
export default function UsedLast({ things, onOpen, onNone, onShown }: {
  /** What was used last, first; null while a form is open, which keeps the key. */
  things: () => UsedThing[] | null;
  onOpen: (thing: UsedThing) => void;
  /** There is nothing to go to. */
  onNone: () => void;
  onShown: (shown: boolean) => void;
}) {
  // Keys come faster than draws, so the list lives here and is drawn from a copy.
  const held = useRef<Held | null>(null);
  const [drawn, setDrawn] = useState<Held | null>(null);
  const calls = useRef({ things, onOpen, onNone });
  calls.current = { things, onOpen, onNone };
  const shown = drawn !== null;
  useEffect(() => onShown(shown), [onShown, shown]);

  const end = useRef(() => {});
  const release = useRef(() => {});
  useEffect(() => {
    let timer = 0;
    const show = () => {
      window.clearTimeout(timer);
      if (held.current !== null) setDrawn({ ...held.current });
    };
    end.current = () => {
      window.clearTimeout(timer);
      held.current = null;
      setDrawn(null);
    };
    release.current = () => {
      const last = held.current;
      end.current();
      if (last !== null) calls.current.onOpen(last.things[last.at]);
    };
    const press = (direction: -1 | 1) => {
      if (held.current !== null) {
        const { length } = held.current.things;
        held.current.at = (held.current.at + direction + length) % length;
        show();
        return;
      }
      const list = calls.current.things();
      if (list === null) return;
      const next = list.findIndex(thing => !thing.here);
      if (list.length < 2 || next < 0) {
        calls.current.onNone();
        return;
      }
      held.current = { things: list, at: direction > 0 ? next : list.length - 1 };
      timer = window.setTimeout(show, SHOW_MS);
    };
    const take = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const down = (event: KeyboardEvent) => {
      if (event.key === 'Tab' && event.ctrlKey && !event.metaKey && !event.altKey) {
        take(event);
        if (!event.repeat) press(event.shiftKey ? -1 : 1);
      }
      else if (held.current !== null && event.key === 'Escape') {
        take(event);
        end.current();
      }
      else missed(event);
    };
    const up = (event: KeyboardEvent) => { if (event.key === 'Control') release.current(); };
    // ⌃ let go where this window could not hear it: the next key or move without it opens the row.
    const missed = (event: KeyboardEvent | PointerEvent) => {
      if (held.current === null || event.ctrlKey) return;
      take(event);
      release.current();
    };
    // Leaving Shifting while ⌃ is held stays where you are.
    const leave = () => end.current();
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('pointermove', missed, true);
    window.addEventListener('blur', leave);
    const stop = window.bridge.onUsedLast?.(press);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('pointermove', missed, true);
      window.removeEventListener('blur', leave);
      stop?.();
    };
  }, []);

  return drawn === null ? null : <UsedList {...drawn} onHover={at => {
    if (held.current === null || held.current.at === at) return;
    held.current.at = at;
    setDrawn({ ...held.current });
  }} onOpen={() => release.current()} onClose={() => end.current()} />;
}

function UsedList({ things, at, onHover, onOpen, onClose }: Held & { onHover: (at: number) => void; onOpen: () => void; onClose: () => void }) {
  const dialog = useModalDialog();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  return (
    <dialog ref={dialog} className="rc-palette" aria-label="Used last" aria-modal="true" onCancel={event => { event.preventDefault(); onClose(); }}
      // With ⌃ held, macOS makes a click a right-click.
      onContextMenu={event => {
        event.preventDefault();
        if (event.target instanceof Element && event.target.closest('.rc-item') !== null) onOpen();
      }}>
      <div className="rc-palette__list" ref={list}>
        <div className="rc-group">Used last</div>
        {things.map((thing, index) => {
          const shared = { active: index === at, onHover: () => onHover(index), onOpen, used: thing.here ? 'Here' : relativeTime(thing.at, { suffix: false }) };
          return thing.kind === 'work' ? <ItemRow key={thing.key} row={thing.row} change={undefined} {...shared} /> : <PageRow key={thing.key} page={thing} {...shared} />;
        })}
      </div>
      <div className="rc-palette__foot">
        <span>⇥ Next</span>
        <span>⇧⇥ Previous</span>
        <span>Let go of ⌃ to open</span>
        <span>esc Stay here</span>
      </div>
    </dialog>
  );
}
