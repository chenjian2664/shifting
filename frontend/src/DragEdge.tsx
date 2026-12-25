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
import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

/** How far past its smallest width a column is dragged before it goes away. */
const AWAY = 60;

/** The width that the edge which keeps it as `key` was last left on; null before that. */
export function keptWidth(key: string): number | null {
  try {
    const stored = Number(window.localStorage.getItem(key));
    return Number.isFinite(stored) && stored > 0 ? stored : null;
  }
  catch { return null; }
}

/**
 * The edge of a column: dragging it away from the column widens it, and ← and → move it 10 px. The width stays between min and max, and the one
 * a drag or a key ended on is kept on this Mac.
 */
export function DragEdge({ label, className, width, min, max, onWidth, keptAs, column = 'right', usual, onAway }: {
  label: string;
  className: string;
  width: number;
  min: number;
  max: number;
  onWidth: (width: number) => void;
  /** What this Mac keeps the width under. */
  keptAs: string;
  /** The side of the edge its column is on. */
  column?: 'left' | 'right';
  /** The width a double click goes back to. */
  usual?: number;
  /** Dragged far past its smallest width the column goes away, and it is back once the same press returns. Without it the edge stops there. */
  onAway?: (away: boolean) => void;
}) {
  const [dragging, setDragging] = useState(false);
  // One press can put the column away and bring it back, and what does that is another function after each.
  const putAway = useRef(onAway);
  putAway.current = onAway;
  const wider = column === 'left' ? 1 : -1;
  const clamp = (value: number) => Math.round(Math.max(min, Math.min(max, value)));
  const keep = (value: number) => {
    try { window.localStorage.setItem(keptAs, String(value)); }
    catch { /* the width still holds while Shifting runs */ }
  };
  const start = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const edge = event.currentTarget;
    try { edge.setPointerCapture(event.pointerId); } catch { /* a pointer the browser no longer tracks */ }
    const from = event.clientX;
    let last = width, away = false;
    setDragging(true);
    const move = (moved: PointerEvent) => {
      const wanted = width + wider * (moved.clientX - from);
      if (putAway.current !== undefined && (wanted < min - AWAY) !== away) {
        away = !away;
        // Brought back later, it is as wide as before this press.
        if (away) onWidth(width);
        putAway.current(away);
      }
      if (away) return;
      last = clamp(wanted);
      onWidth(last);
    };
    const end = () => {
      edge.removeEventListener('pointermove', move);
      edge.removeEventListener('pointerup', end);
      edge.removeEventListener('pointercancel', end);
      setDragging(false);
      if (!away) keep(last);
    };
    edge.addEventListener('pointermove', move);
    edge.addEventListener('pointerup', end);
    edge.addEventListener('pointercancel', end);
  };
  const go = (next: number) => { onWidth(next); keep(next); };
  const key = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    go(clamp(width + wider * (event.key === 'ArrowRight' ? 10 : -10)));
  };
  return <div className={`${className}${dragging ? ' is-dragging' : ''}`} role="separator" aria-orientation="vertical" aria-label={label}
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} tabIndex={0} title={usual === undefined ? 'Drag to resize' : 'Drag to resize\nDouble-click for the usual width'}
    onPointerDown={start} onKeyDown={key} onDoubleClick={usual === undefined ? undefined : () => go(usual)}><i /></div>;
}
