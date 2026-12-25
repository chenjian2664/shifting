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

const GIVE_UP_MS = 15_000;
/** How often what was given up is still tried, so that its line goes by itself once the backend is back. */
const STILL_MS = 5_000;

/** Lets a person start something over. It runs again whenever `run` changes and calls `run.settled` once it has ended, which `again` waits for. */
export function useRestart(): [{ settled: () => void }, () => Promise<void>] {
  const [run, setRun] = useState({ settled: () => {} });
  const again = useCallback(() => new Promise<void>(settled => { setRun({ settled }); }), []);
  return [run, again];
}

type BackgroundRead = { failure: string | null; again: () => Promise<void> };

/**
 * Runs a read nobody asked for, and once more whenever `subject` changes. A failure stays silent while it is tried again, after 1, 2, 4 and
 * 8 s; `failure` says why once it is given up, until a later read works. `again` tries once more by hand.
 */
export function useBackgroundRead(enabled: boolean, subject: string, read: (current: () => boolean) => Promise<unknown>): BackgroundRead {
  const [failure, setFailure] = useState<string | null>(null);
  const failing = useRef<number | null>(null);
  const latest = useRef(read);
  latest.current = read;
  const [run, again] = useRestart();
  useEffect(() => {
    let current = true, timer: ReturnType<typeof setTimeout> | undefined;
    const worked = (): void => { failing.current = null; setFailure(null); };
    const attempt = (): void => {
      latest.current(() => current).then(() => { if (current) worked(); }, (cause: unknown) => {
        if (!current) return;
        const now = performance.now(), waited = now - (failing.current ??= now), givenUp = waited >= GIVE_UP_MS;
        if (givenUp) setFailure(errorMessage(cause));
        timer = setTimeout(attempt, givenUp ? STILL_MS : Math.max(1000, waited));
      }).finally(run.settled);
    };
    if (enabled) attempt();
    else worked();
    return () => { current = false; clearTimeout(timer); run.settled(); };
  }, [enabled, run, subject]);
  return { failure, again };
}

/** What a page has given up on, as `Failure` tells it. */
export type GaveUp = { title: string; why: string | null; onRetry: () => Promise<unknown> };

/** Several reads as one: why the first of those that were given up, and a way to try them all again. */
export function gaveUpOn(...reads: BackgroundRead[]): Omit<GaveUp, 'title'> {
  const failed = reads.filter(read => read.failure !== null);
  return { why: failed[0]?.failure ?? null, onRetry: () => Promise.all(failed.map(read => read.again())) };
}
