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

// Slate's segmented control, ported from the design system's bundle with the same class names and markup.
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from 'cn';
import './segmented.css';

/** A few choices of one thing, all in sight, one of them on. */
export function SegmentedControl<T extends string>({ options, value, onValueChange, className, 'aria-label': label }: {
  options: readonly { value: T; label: ReactNode }[];
  value: T;
  onValueChange: (value: T) => void;
  className?: string;
  'aria-label': string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = options[(options.findIndex(option => option.value === value) + step + options.length) % options.length];
    onValueChange(next.value);
    box.current?.querySelector<HTMLElement>(`[data-value="${next.value}"]`)?.focus();
  };
  return <div ref={box} role="radiogroup" aria-label={label} data-slot="segmented-control" className={cn('slate-seg', className)} onKeyDown={onKeyDown}>
    {options.map(option => <button key={option.value} type="button" role="radio" aria-checked={option.value === value} tabIndex={option.value === value ? 0 : -1} data-value={option.value}
      className="slate-seg-item" onClick={() => onValueChange(option.value)}>{option.label}</button>)}
  </div>;
}
