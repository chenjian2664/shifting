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

/** A list of words this Mac keeps, empty before there is one. */
export function keptWords(key: string): string[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.filter((word): word is string => typeof word === 'string') : [];
  }
  catch { return []; }
}

/** The groups of a list the user folded, by id, kept across restarts; `fold` folds one or opens it again. */
export function useFolds(key: string): [folded: readonly string[], fold: (id: string) => void] {
  const [folded, setFolded] = useState(() => keptWords(key));
  const fold = (id: string) => {
    const next = folded.includes(id) ? folded.filter(each => each !== id) : [...folded, id];
    setFolded(next);
    try { window.localStorage.setItem(key, JSON.stringify(next)); }
    catch { /* The fold still holds while Shifting runs. */ }
  };
  return [folded, fold];
}
