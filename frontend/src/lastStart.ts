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
import { app } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AppThemeDto } from './types';

/** What the opening screen needs before the backend can say: the theme last in use, and the version that last started. */
type LastStart = { theme?: AppThemeDto; version?: string };

const file = () => path.join(app.getPath('userData'), 'last-start.json');

export function lastStart(): LastStart {
  try {
    const { theme, version } = JSON.parse(readFileSync(file(), 'utf8')) as { theme?: unknown; version?: unknown };
    return { ...theme === 'SYSTEM' || theme === 'LIGHT' || theme === 'DARK' ? { theme } : {}, ...typeof version === 'string' ? { version } : {} };
  }
  catch { return {}; }
}

export function keepLastStart(change: LastStart): void {
  const last = lastStart();
  const next = { ...last, ...change };
  if (next.theme === last.theme && next.version === last.version) return;
  try { writeFileSync(file(), JSON.stringify(next)); }
  catch (error) { console.warn('Unable to keep how this start looked', error); }
}
