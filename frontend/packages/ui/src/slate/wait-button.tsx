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
import { useState, type ComponentProps } from 'react';
import { Button } from './button';

/**
 * One of several buttons that do something one at a time. The one pressed waits in its place for the promise its `onClick` gives; one that
 * only opens something gives none. `busy` says that one of them is at it, which turns the others off. The one that waits never goes off.
 */
export function WaitButton({ busy = false, disabled = false, onClick, ...props }: Omit<ComponentProps<typeof Button>, 'pending' | 'onClick'> & { busy?: boolean; onClick: () => unknown }) {
  const [waits, setWaits] = useState(false);
  return <Button type="button" disabled={!waits && (disabled || busy)} {...props} pending={waits} onClick={() => {
    const done = onClick();
    if (!(done instanceof Promise)) return;
    setWaits(true);
    const stop = () => setWaits(false);
    done.then(stop, stop);
  }} />;
}
