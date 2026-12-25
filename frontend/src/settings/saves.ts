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

/** Runs saves one after another, so what an earlier one answers never comes over a later one's. */
export function useInOrder(): <T>(save: () => Promise<T>) => Promise<T> {
  const last = useRef<Promise<unknown>>(Promise.resolve());
  return useCallback(save => {
    const next = last.current.then(save);
    last.current = next.catch(() => undefined);
    return next;
  }, []);
}

/** What the backend keeps, as a page shows it. */
export type Loaded<T> = {
  /** What holds, null until it was read. A change shows on its own control until it does. */
  value: T | null;
  /** Runs a save over what the ones before it left. What it answers holds from then on; it rejects when it was not kept. */
  keep: (save: (held: T | null) => Promise<T>) => Promise<T>;
  /** Takes what changed somewhere else. */
  receive: (value: T) => void;
  /** Why it could not be read. */
  error: string | null;
  read: () => Promise<void>;
};

/** What was read, or why it could not be, for a part that changes nothing in it. */
export type Known<T> = Pick<Loaded<T>, 'value' | 'error' | 'read'>;

/** Reads it when the page opens and again whenever `wanted` changes, but not while that is false. */
export function useLoaded<T>(ask: () => Promise<T>, wanted: unknown = true): Loaded<T> {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const held = useRef<T | null>(null);
  const latest = useRef(ask);
  latest.current = ask;
  const inOrder = useInOrder();
  const receive = useCallback((next: T) => { held.current = next; setValue(next); setError(null); }, []);
  const read = useCallback(() => inOrder(async () => receive(await latest.current())).catch((failure: unknown) => setError(errorMessage(failure))), [inOrder, receive]);
  useEffect(() => { if (wanted !== false) void read(); }, [wanted, read]);
  const keep = useCallback((save: (held: T | null) => Promise<T>) => {
    const saved = inOrder(async () => {
      const next = await save(held.current);
      receive(next);
      return next;
    });
    // One whose answer got lost may have been kept after all.
    saved.catch(() => { void read(); });
    return saved;
  }, [inOrder, receive, read]);
  return { value, keep, receive, error, read };
}

export type LoadedSettings<T> = Loaded<T> & {
  /** Saves one part, and answers with what holds then or rejects when it was not kept. */
  change: (part: Partial<T>) => Promise<T>;
};

/** Settings that are read and saved as one, such as the app's preferences: two quick changes are both kept, and one that fails takes no other along. */
export function useLoadedSettings<T extends object>(ask: () => Promise<T>, write: (next: T, part: Partial<T>) => Promise<T>, wanted?: unknown): LoadedSettings<T> {
  const loaded = useLoaded(ask, wanted);
  return { ...loaded, change: part => loaded.keep(async held => held === null ? ask() : write({ ...held, ...part }, part)) };
}
