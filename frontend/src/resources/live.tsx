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
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../errorMessage';

/** Samples a live line keeps: two minutes at one read every 2 seconds. */
export const HISTORY = 60;

function visible(): boolean {
  return document.visibilityState === 'visible';
}

/**
 * Polls `read` while the page is showing; a read that fails leaves the last value, and nothing piles up behind a slow one.
 * A change of `restartOn` reads at once, so what someone just opened does not wait for the next turn. Answers why the last read failed, unless a later
 * one worked, and what reads right away.
 */
export function usePoll<T>(read: () => Promise<T>, every: number | null, onValue: (value: T) => void, restartOn?: unknown): { error: string | null; read: () => Promise<void> } {
  const latest = useRef({ read, onValue });
  latest.current = { read, onValue };
  const [error, setError] = useState<string | null>(null);
  const turn = useRef<() => Promise<void>>(() => Promise.resolve());
  useEffect(() => {
    if (every === null) return;
    let reading: Promise<void> | null = null;
    let live = true;
    setError(null);
    turn.current = () => reading ??= latest.current.read().then(value => { if (live) { setError(null); latest.current.onValue(value); } },
      (failure: unknown) => { if (live) setError(errorMessage(failure)); }).finally(() => { reading = null; });
    // The first read runs as the page opens; later ones only while the window is showing it.
    void turn.current();
    const timer = window.setInterval(() => { if (visible()) void turn.current(); }, every);
    return () => { live = false; window.clearInterval(timer); };
  }, [every, restartOn]);
  return { error, read: useCallback(() => turn.current(), []) };
}

export function Spark({ values, top }: { values: number[]; top: number }) {
  if (values.length < 2) return <svg className="rs-spark" aria-hidden="true" />;
  const points = values.map((value, index) => `${(index * 120 / (HISTORY - 1)).toFixed(1)} ${(34 - Math.min(value, top) / Math.max(top, 1) * 30).toFixed(1)}`);
  const offset = 120 - (values.length - 1) * 120 / (HISTORY - 1);
  const line = `M${points.join('L')}`;
  return (
    <svg className="rs-spark" viewBox="0 0 120 36" preserveAspectRatio="none" aria-hidden="true">
      <g transform={`translate(${offset.toFixed(1)} 0)`}>
        <path className="rs-spark__area" d={`${line}L${((values.length - 1) * 120 / (HISTORY - 1)).toFixed(1)} 36L0 36Z`} />
        <path className="rs-spark__line" d={line} />
      </g>
    </svg>
  );
}
