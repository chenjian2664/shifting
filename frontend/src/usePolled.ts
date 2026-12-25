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
import { LayerCovered } from './Zoom';

const EVERY = 15_000;

/**
 * What `read` answers for `about`, asked again every few seconds while the page is in sight, and at once by `reload`. Null until the first answer.
 * A read that fails keeps the last one, and one that is overtaken by a newer read is dropped.
 */
export function usePolled<T>(about: string, read: () => Promise<T>): { value: T | null; reload: () => Promise<void> } {
  const [kept, setKept] = useState<{ about: string; value: T } | null>(null);
  const covered = useContext(LayerCovered);
  const latest = useRef({ read, version: 0 });
  useEffect(() => { latest.current.read = read; });
  const reload = useCallback(async () => {
    const version = ++latest.current.version;
    try {
      const value = await latest.current.read();
      if (version === latest.current.version) setKept({ about, value });
    }
    catch { /* kept */ }
  }, [about]);
  useEffect(() => {
    if (covered) return;
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    const poll = async (first: boolean) => {
      if (first || !document.hidden) await reload();
      if (active) timer = setTimeout(() => { void poll(false); }, EVERY);
    };
    void poll(true);
    return () => { active = false; clearTimeout(timer); };
  }, [covered, reload]);
  return { value: kept?.about === about ? kept.value : null, reload };
}
