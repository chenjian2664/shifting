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
import { errorMessage } from './errorMessage';

/** How long the typing pauses before the words are looked for. */
const PAUSE_MS = 200;

/**
 * Looks for something as the user types. What the last words found stays until the next answer is there, and only the newest question's answer
 * counts. `find` stays the same function for as long as it would find the same; nothing is asked for while `open` is false.
 */
export function useSearch<T>(find: (words: string) => Promise<T>, open = true): {
  query: string;
  setQuery: (query: string) => void;
  /** What the last answer brought; null before the first. */
  found: T | null;
  /** The words have no answer yet, so nothing can be called missing. */
  searching: boolean;
  /** Why the last search failed. */
  error: string | null;
  again: () => Promise<void>;
} {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The question that was answered last, or could not be. */
  const [answered, setAnswered] = useState<{ words: string; find: typeof find } | null>(null);
  const newest = useRef(0);
  const look = useCallback(async (words: string) => {
    const mine = ++newest.current;
    try {
      const answer = await find(words);
      if (mine === newest.current) { setFound(answer); setError(null); }
    }
    catch (failure) { if (mine === newest.current) setError(errorMessage(failure)); }
    finally { if (mine === newest.current) setAnswered({ words, find }); }
  }, [find]);
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => { void look(query); }, PAUSE_MS);
    return () => { newest.current += 1; window.clearTimeout(timer); };
  }, [open, query, look]);
  return { query, setQuery, found, searching: answered?.words !== query || answered.find !== find, error, again: () => look(query) };
}
