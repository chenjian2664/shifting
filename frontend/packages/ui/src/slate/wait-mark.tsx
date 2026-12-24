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
import { Check } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Spinner } from './spinner';
import './wait-mark.css';

/** Where an action stands that can be taken back for a while: it still waits, it runs, or it ran. */
export type WaitPhase = 'held' | 'running' | 'done';

/**
 * Where such an action stands, in one small mark: a ring that empties over the time it has left, the spinner while it runs, a check once it ran.
 * `since` is when the wait began, in milliseconds since 1970, and `ms` how long it lasts. The words beside it say the same, so it says nothing itself.
 */
export function WaitMark({ phase, since, ms }: { phase: WaitPhase; since: number; ms: number }) {
  return <span className="slate-wait-mark" data-phase={phase} aria-hidden="true">
    <Ring since={since} ms={ms} />
    {phase === 'running' && <Spinner size={14} />}
    {phase === 'done' && <Check className="size-full" />}
  </span>;
}

/**
 * It shows what is left by now, also when it is drawn late or in a second place. A script empties it: a style's animation would start over in a part
 * that moves on the page, as a toast does into a dialog.
 */
function Ring({ since, ms }: { since: number; ms: number }) {
  const left = useRef<SVGCircleElement>(null);
  useLayoutEffect(() => {
    // Nothing runs dry with Reduce Motion: it steps down with the seconds.
    const easing = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? `steps(${Math.ceil(ms / 1000)})` : 'linear';
    const drain = left.current?.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: 1 }], { duration: ms, delay: since - Date.now(), fill: 'both', easing });
    return () => drain?.cancel();
  }, [since, ms]);
  // The size is a class of its own, or a button around it would give it the size of its icons.
  return <svg className="slate-wait-mark__ring size-full" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.5" /><circle ref={left} cx="7" cy="7" r="5.5" pathLength="1" /></svg>;
}

/** The whole seconds a wait has left, down to 1, each changing the moment it is over. */
export function WaitSeconds({ since, ms }: { since: number; ms: number }) {
  const [, tick] = useState(0);
  const left = Math.min(Math.ceil(ms / 1000), Math.max(1, Math.ceil((since + ms - Date.now()) / 1000)));
  useEffect(() => {
    const timer = setTimeout(() => tick(count => count + 1), since + ms - (left - 1) * 1000 - Date.now());
    return () => clearTimeout(timer);
  }, [since, ms, left]);
  // Read out, a countdown would talk over everything else.
  return <span className="slate-wait-seconds" aria-hidden="true">{left}s</span>;
}
