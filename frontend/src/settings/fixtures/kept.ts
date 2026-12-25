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
import type { LoadedSettings } from '../saves';

/** Settings that were read, for a page a test draws on its own. */
export const kept = <T>(value: T | null): LoadedSettings<T> => ({ value, change: () => new Promise(() => {}), keep: () => new Promise(() => {}), receive: () => {}, error: null,
  read: async () => {} });
