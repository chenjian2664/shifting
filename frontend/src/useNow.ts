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
import { useEffect, useState } from 'react';
import { approvalTimeLeft } from './notices/contracts';

/** The time, read again each second while it's `ticking`, or after `every` so many milliseconds. */
export function useNow(ticking: boolean, every = 1_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), every);
    // Stopping reads the clock once more. A caller that stops it by the time, such as Up front once its last row has lingered, would
    // otherwise go on drawing the last tick's time: that row would stay, faded out, as empty space.
    return () => { window.clearInterval(timer); setNow(Date.now()); };
  }, [ticking, every]);
  return now;
}

/** The time left before a deadline, ticking each second while there is one; null without one or once it has passed. */
export function useTimeLeft(expiresAt: string | null | undefined): ReturnType<typeof approvalTimeLeft> {
  const deadline = expiresAt ?? null;
  const now = useNow(deadline !== null);
  return deadline === null ? null : approvalTimeLeft(deadline, now);
}
