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
import { useEffect, useRef, useState } from 'react';

/** How long a wait stays silent, and how long the mark of one stays once it shows, so neither ever blinks. */
export const QUIET_MS = 150;
const SEEN_MS = 300;

/** True once `waiting` has lasted long enough to be worth a sign, and then for long enough to be read. What has arrived never waits for it. */
export function useWaiting(waiting: boolean, quiet = QUIET_MS): boolean {
  const [shown, setShown] = useState(false);
  const since = useRef(0);
  useEffect(() => {
    if (waiting === shown) return undefined;
    const wait = waiting ? quiet : Math.max(0, since.current + SEEN_MS - performance.now());
    const timer = setTimeout(() => { if (waiting) since.current = performance.now(); setShown(waiting); }, wait);
    return () => clearTimeout(timer);
  }, [waiting, shown, quiet]);
  return shown;
}
