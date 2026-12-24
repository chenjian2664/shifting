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
import { LoaderCircle } from 'lucide-react';
import { cn } from 'cn';
import './spinner.css';

/**
 * The one spinner, a turn a second. With Reduce Motion it stands still and the words beside it carry the wait; `label` says it where there are none.
 * It is 14 px, and in a button as large as the button's icons, unless `size` names its own.
 */
export function Spinner({ size, label, className }: { size?: number; label?: string; className?: string }) {
  return <span className={cn('slate-spinner', className)} {...label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label }}>
    <span style={size === undefined ? undefined : { width: size, height: size }}><LoaderCircle size={size ?? 14} className={size === undefined ? undefined : 'size-full'} aria-hidden="true" /></span>
  </span>;
}
