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
import { useState } from 'react';
import { Button, WaitMark, WaitSeconds } from '@shifting/ui/slate';
import { HOLD_MS, useShowsHold, type Acting } from './hold';
import type { RowStep } from './workSteps';

/**
 * A step as its button, in the box its first words made: while the action waits, Undo stands there beside the ring, and while it runs the spinner
 * alone. Once it is done there is nothing left to press.
 */
export function StepButton({ step: { key, label, title, acting, disabled, run }, className = '' }: { step: RowStep; className?: string }) {
  useShowsHold(key);
  const phase = acting?.phase, waits = phase === 'held';
  return <Button variant="outline" size="sm" type="button" className={`mw-step ${className}`} data-phase={phase} disabled={disabled} aria-disabled={phase === 'running' || undefined}
    aria-label={waits ? 'Undo' : acting?.label} title={waits ? 'Take it back before anything happens' : title} onClick={acting === undefined ? run : waits ? acting.onUndo : undefined}>
    <span className="mw-step__first">{label}</span>
    {acting !== undefined && phase !== 'done' && <StepNow key={acting.at} acting={acting} />}
  </Button>;
}

/** What stands in a button's box while its action waits or runs. Undo is dim for its first moment, when a second press still means the step. */
export function StepNow({ acting: { phase, at } }: { acting: Acting }) {
  const [delay] = useState(() => at - Date.now());
  return <span className="mw-step__now" style={{ animationDelay: `${delay}ms` }}><WaitMark phase={phase} since={at} ms={HOLD_MS} /><span><span>Undo</span></span></span>;
}

/** Where a step stands: when it runs, that it does, or what it did. */
export function StepSays({ acting: { phase, label, at } }: { acting: Pick<Acting, 'phase' | 'label' | 'at'> }) {
  return <span className="mw-says">{phase === 'done' && <WaitMark phase="done" since={at} ms={HOLD_MS} />}
    <span className="mw-cut">{label}{phase === 'held' && <> in <WaitSeconds since={at} ms={HOLD_MS} /></>}</span></span>;
}

/** A step in the details, with where it stands beside it. */
export function Step({ step }: { step: RowStep }) {
  return <>{step.acting !== undefined && <StepSays acting={step.acting} />}{step.acting?.phase !== 'done' && <StepButton step={step} />}</>;
}
