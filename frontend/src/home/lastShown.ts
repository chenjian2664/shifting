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

/** What the details beside a list showed last, by what they are of. */
const last = new Map<string, unknown>();
/** Enough to go down a list and back up. */
const KEPT = 30;

/** Keeps what a read brought, also after the user has gone on, so they find it when they come back. */
export function keepShown(name: string, value: unknown): void {
  last.delete(name);
  last.set(name, value);
  for (const oldest of last.keys()) { if (last.size <= KEPT) break; last.delete(oldest); }
}

/** State that starts with what was shown last under this name, so coming back to it draws at once; the read behind it brings it up to date. */
export function useLastShown<T>(name: string) {
  const [value, setValue] = useState(() => (last.get(name) as T | undefined) ?? null);
  useEffect(() => { if (value !== null) keepShown(name, value); }, [name, value]);
  return [value, setValue] as const;
}

/** For tests: nothing was shown. */
export const forgetShown = (): void => last.clear();
