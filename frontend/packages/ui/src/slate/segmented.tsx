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

// Slate's segmented control, ported from the design system's bundle and drawn as every strip of tabs is.
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import './tabs.css';

/** A few choices of one thing, all in sight, one of them on. */
export function SegmentedControl<T extends string>({ options, value, onValueChange, size, className, 'aria-label': label }: {
  options: readonly { value: T; label: ReactNode; disabled?: boolean }[];
  value: T;
  onValueChange: (value: T) => void;
  /** As high as the controls beside it: 28px, or 32px. */
  size?: 'sm';
  className?: string;
  'aria-label': string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const open = options.filter(option => option.disabled !== true);
  const first = options.some(option => option.value === value) ? value : open[0]?.value;
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = open[(open.findIndex(option => option.value === value) + step + open.length) % open.length];
    if (next === undefined || next.value === value) return;
    onValueChange(next.value);
    box.current?.querySelector<HTMLElement>(`[data-value="${next.value}"]`)?.focus();
  };
  // One that is off for a moment, while a choice is saved, keeps the focus, which `disabled` would take away.
  return <div ref={box} role="radiogroup" aria-label={label} data-slot="segmented-control" data-tabs="choice" data-size={size} className={className} onKeyDown={onKeyDown}>
    {options.map(option => <button key={option.value} type="button" role="radio" aria-checked={option.value === value} aria-disabled={option.disabled} tabIndex={option.value === first ? 0 : -1} data-value={option.value}
      onClick={() => { if (option.disabled !== true) onValueChange(option.value); }}>{option.label}</button>)}
  </div>;
}
