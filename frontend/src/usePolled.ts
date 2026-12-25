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
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { errorMessage } from './errorMessage';
import { pollVisible } from './ide/pollVisible';
import { STEPS_CHANGED } from './pulls/steps';
import { LayerCovered } from './Zoom';

const EVERY = 15_000;
/** What the user just sent has ended by then, and what was read behind the first answer is there. */
export const SOON = 4_000;

/**
 * What `read` answers for `about`, asked as the page `opens`, again every few seconds while it is in sight, and at once by `reload`. The first answer
 * may be a copy with a newer one on its way behind it. After the user changed a step, `changed` has every such list on the screen read again, and
 * waits for this one. A new `stand` is read at once, over what is there. Null until the first answer, with the `error` while there is none.
 * A read that fails keeps the last one, and one that is overtaken by a newer read is dropped.
 */
export function usePolled<T>(about: string, read: (opens: boolean) => Promise<T>, stand = ''): { value: T | null; error: string | null; reload: () => Promise<void>; changed: () => Promise<void> } {
  const [kept, setKept] = useState<{ about: string; value: T } | null>(null);
  const [failed, setFailed] = useState<{ about: string; why: string } | null>(null);
  const covered = useContext(LayerCovered);
  const latest = useRef({ read, version: 0, reading: Promise.resolve() });
  useEffect(() => { latest.current.read = read; });
  const load = useCallback(async (opens: boolean) => {
    const version = ++latest.current.version;
    try {
      const value = await latest.current.read(opens);
      if (version === latest.current.version) setKept({ about, value });
    }
    catch (failure) { if (version === latest.current.version) setFailed({ about, why: errorMessage(failure) }); }
  }, [about]);
  const reload = useCallback(() => load(false), [load]);
  useEffect(() => {
    if (covered) return;
    let opens = true;
    const stop = pollVisible(() => {
      const first = opens;
      opens = false;
      return load(first);
    }, EVERY);
    let soon: ReturnType<typeof setTimeout>;
    const again = () => {
      clearTimeout(soon);
      soon = setTimeout(() => { void reload(); }, SOON);
    };
    const answered = () => {
      latest.current.reading = reload();
      again();
    };
    again();
    window.addEventListener(STEPS_CHANGED, answered);
    return () => { stop(); clearTimeout(soon); window.removeEventListener(STEPS_CHANGED, answered); };
  }, [covered, load, reload, stand]);
  const changed = useCallback(() => {
    window.dispatchEvent(new Event(STEPS_CHANGED));
    return latest.current.reading;
  }, []);
  const value = kept?.about === about ? kept.value : null;
  return { value, error: value === null && failed?.about === about ? failed.why : null, reload, changed };
}
