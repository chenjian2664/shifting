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
import type { JiraPlace, JiraSprint } from '../contracts';
import { useJiraHost } from './host';
import { message } from './parts';

const SEARCH_MS = 250;

export type JiraRead<T> = {
  /** Null until it was read. */
  value: T | null;
  /** Why the last try failed. It stays until the next one is answered. */
  error: string | null;
  read: () => Promise<void>;
};

/** Reads something from Jira once, as soon as it is wanted. */
export function useRead<T>(ask: () => Promise<T>, wanted: boolean): JiraRead<T> {
  const [answer, setAnswer] = useState<{ value: T | null; error: string | null }>({ value: null, error: null });
  const latest = useRef(ask);
  latest.current = ask;
  const read = useCallback(() => latest.current().then(value => setAnswer({ value, error: null }), (cause: unknown) => setAnswer(now => ({ ...now, error: message(cause) }))), []);
  const missing = wanted && answer.value === null;
  useEffect(() => {
    if (!missing) return;
    // Why it failed the last time it was wanted says nothing of now.
    setAnswer({ value: null, error: null });
    void read();
  }, [missing, read]);
  return { ...answer, read };
}

/** Every sprint of a site: the saved ones until Jira has answered. */
export function useSprints({ connectionId, cloudId }: JiraPlace, wanted: boolean): JiraRead<JiraSprint[]> {
  const { bridge } = useJiraHost();
  const saved = useRead(() => bridge.listJiraSprints({ connectionId, cloudId }, null), wanted);
  const fresh = useRead(() => bridge.listJiraSprints({ connectionId, cloudId }, null, true), wanted);
  return { ...fresh, value: fresh.value ?? (saved.value?.length === 0 ? null : saved.value) };
}

/** Asks Jira for what the words name once the typing stops; nothing is asked for one letter. What the last words found stays until the next answer. */
export function useSearched<T>(words: string, find: (words: string) => Promise<T[]>): {
  found: T[];
  /** The words have no answer yet, so nothing can be called missing. */
  searching: boolean;
  /** Why the search for these words failed. */
  error: string | null;
  again: () => Promise<void>;
} {
  const [answer, setAnswer] = useState<{ words: string; found: T[]; error: string | null }>({ words: '', found: [], error: null });
  const wanted = words.trim(), enough = wanted.length >= 2, searching = enough && answer.words !== wanted;
  const latest = useRef({ find, wanted });
  latest.current = { find, wanted };
  const look = useCallback(async () => {
    const asked = latest.current;
    const next = await asked.find(asked.wanted).then(found => ({ found, error: null }), (cause: unknown) => ({ found: [], error: message(cause) }));
    if (latest.current.wanted === asked.wanted) setAnswer({ words: asked.wanted, ...next });
  }, []);
  useEffect(() => {
    if (!enough) return;
    const timer = window.setTimeout(() => { void look(); }, SEARCH_MS);
    return () => window.clearTimeout(timer);
  }, [wanted, enough, look]);
  return { found: enough ? answer.found : [], searching, error: enough && !searching ? answer.error : null, again: look };
}
