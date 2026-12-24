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
import { Check, CircleAlert, RefreshCw } from 'lucide-react';
import { useState, type ComponentProps } from 'react';
import { cn } from 'cn';
import { Button } from './button';
import './refresh-mark.css';

/**
 * How a refresh the user asked for is going, in the place of one icon: it turns while it reads, always to the end of a turn, and then a check shows for a
 * moment. One that failed shows so until the next. With `rests` the icon is there in between too, as on a button; else the mark is there only while it
 * has something to say. A page's own background reads stay silent, so `reading` is about none of those.
 */
export function RefreshMark({ reading, asked = true, failed, rests = false, size = 16, className }: {
  reading: boolean;
  /** False while it reads for something other than a refresh, such as another month, and then comes to rest without a check. */
  asked?: boolean;
  /** Why the last one failed, null when it did not. It is the mark's tip. Undefined where nobody can tell, so it ends without a check. */
  failed: string | null | undefined;
  rests?: boolean;
  size?: number;
  className?: string;
}) {
  const [phase, setPhase] = useState<'rest' | 'turns' | 'done' | 'failed'>('rest');
  const [checks, setChecks] = useState(asked);
  if (reading && phase !== 'turns') setPhase('turns');
  if (reading && checks !== asked) setChecks(asked);
  if (phase === 'failed' && failed == null) setPhase('rest');
  if (phase === 'rest' && !rests) return null;
  return <span className={cn('slate-refresh', `is-${phase}`, className)} title={phase === 'failed' ? failed || undefined : undefined} aria-hidden="true"
    onAnimationIteration={() => { if (phase === 'turns' && !reading) setPhase(failed === undefined ? 'rest' : failed !== null ? 'failed' : checks ? 'done' : 'rest'); }}
    onAnimationEnd={event => { if (event.animationName === 'leave') setPhase('rest'); }}>
    {phase === 'done' && <Check size={size} />}
    {phase === 'failed' ? <CircleAlert size={size} /> : (phase === 'turns' || rests) && <RefreshCw size={size} />}
  </span>;
}

/**
 * A refresh button whose icon is that mark. While it reads it takes no second press but keeps its strength and the focus, and when it failed its tip says why,
 * which is also read out.
 */
export function RefreshButton({ onRefresh, title, ...button }: Omit<ComponentProps<typeof Button>, 'onClick' | 'children'> & {
  /** Rejects when it failed, or answers false where the page says why itself. */
  onRefresh: () => Promise<unknown>;
}) {
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const refresh = async () => {
    setReading(true);
    setFailed(null);
    try { setFailed(await onRefresh() === false ? '' : null); }
    catch (failure) { setFailed(failure instanceof Error ? failure.message : String(failure)); }
    finally { setReading(false); }
  };
  return <>
    <Button variant="ghost" size="icon-sm" type="button" {...button} title={failed || title} aria-busy={reading || undefined} aria-disabled={reading || undefined}
      onClick={reading ? undefined : () => { void refresh(); }}><RefreshMark reading={reading} failed={failed} rests /></Button>
    {failed && <span className="sr-only" role="alert">{failed}</span>}
  </>;
}
