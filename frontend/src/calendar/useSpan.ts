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

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { errorMessage } from '../errorMessage';

/**
 * Reads what two words name, such as a span's first and last day. `fresh` goes past what the backend still remembers. A quiet read is given
 * what the page `shows`, and throws to leave that there, or a `Part` to put that in its place.
 */
export type Reader<T> = (from: string, to: string, fresh: boolean, shows: T | undefined) => Promise<T>;

/** What a quiet read found while something else could not be read, together with what the page still shows of that. */
export class Part<T> extends Error {
  constructor(why: string, readonly value: T) { super(why); }
}

/** `turn` puts the reads in the order they began. */
type Found<T> = { value: T; at: number; turn: number };

/**
 * What the page shows now and, for as long as it is open, what it showed before: days seen before are there at once and are read again
 * quietly, as they are on the way back to the window. Nothing is read ahead. A read that fails says so only when the user asked for it, or
 * when there is nothing else to show.
 */
export function useSpan<T>(read: Reader<T>, from: string | null, to: string) {
  const key = `${from}:${to}`;
  const reader = useRef(read);
  reader.current = read;
  const [kept, setKept] = useState<ReadonlyMap<string, Found<T>>>(() => new Map());
  const [failed, setFailed] = useState<{ key: string; why: string; said: boolean } | null>(null);
  const [asking, setAsking] = useState(0);
  const found = kept.get(key);
  const shown = useRef({ from, to, key, found });
  useLayoutEffect(() => { shown.current = { from, to, key, found }; });
  const turns = useRef({ last: 0, fresh: 0, changed: 0, asked: 0 });

  /** Reads what is shown again: quietly, because the user `asked`, or after something was `changed` here. */
  const again = useCallback(async (how: 'quiet' | 'asked' | 'changed', fresh = how !== 'quiet') => {
    const now = shown.current;
    if (now.from === null) return;
    const turn = ++turns.current.last;
    const at = Date.now();
    if (fresh) turns.current.fresh = turn;
    if (how !== 'quiet') { turns.current.asked = turn; setAsking(turn); }
    if (how === 'changed') {
      // What was changed may have left or joined any other day, so those are read before they show again.
      turns.current.changed = turn;
      setKept(all => new Map([...all].filter(([each]) => each === now.key)));
    }
    try {
      const value = await reader.current(now.from, now.to, turns.current.fresh > (now.found?.turn ?? 0), how === 'quiet' ? now.found?.value : undefined);
      if (turn < turns.current.changed) return;
      setKept(all => (all.get(now.key)?.turn ?? 0) > turn ? all : new Map(all).set(now.key, { value, at, turn }));
      setFailed(last => last?.key === now.key ? null : last);
    }
    catch (failure) {
      const had = now.found;
      if (failure instanceof Part && had !== undefined && turn >= turns.current.changed) {
        setKept(all => all.get(now.key) === had ? new Map(all).set(now.key, { ...had, value: failure.value }) : all);
      }
      // One that began later tells how it went, also to the user who asked for this one.
      if (turn === turns.current.last) setFailed({ key: now.key, why: errorMessage(failure), said: turns.current.asked > (shown.current.found?.turn ?? 0) });
    }
    finally { setAsking(each => each === turn ? 0 : each); }
  }, []);

  useEffect(() => {
    const quietly = () => { void again('quiet'); };
    // Days that failed before are tried anew, so their old failure would only flash by.
    setFailed(null);
    turns.current.asked = 0;
    quietly();
    window.addEventListener('focus', quietly);
    return () => window.removeEventListener('focus', quietly);
  }, [again, key]);

  /** Shows what was just written here; a read already under way knows nothing of it. */
  const keep = useCallback((from: string, to: string, value: T) => {
    const turn = ++turns.current.last;
    setKept(all => new Map(all).set(`${from}:${to}`, { value, at: Date.now(), turn }));
  }, []);

  const failure = failed?.key === key ? failed : null;
  return {
    /** Undefined until it is read. */
    value: found?.value,
    error: failure !== null && (failure.said || found === undefined) ? failure.why : null,
    /** The user waits: they asked, or there is nothing to show yet. */
    waiting: asking !== 0 || from !== null && found === undefined && failure === null,
    /** When what shows was read, once a later read has failed. */
    since: failure !== null && found !== undefined ? found.at : null,
    again,
    keep,
  };
}
