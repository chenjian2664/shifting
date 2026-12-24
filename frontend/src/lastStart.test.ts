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
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keepLastStart, lastStart } from './lastStart';

let folder = '';
vi.mock('electron', () => ({ app: { getPath: () => folder } }));
beforeEach(() => { folder = mkdtempSync(path.join(tmpdir(), 'shifting-last-start-')); });
afterEach(() => { rmSync(folder, { recursive: true, force: true }); });

it('keeps the theme and the version apart, and starts plain without either', () => {
  expect(lastStart()).toEqual({});
  keepLastStart({ theme: 'DARK' });
  keepLastStart({ version: '0.7.0' });
  keepLastStart({ theme: 'LIGHT' });
  expect(lastStart()).toEqual({ theme: 'LIGHT', version: '0.7.0' });
  expect(JSON.parse(readFileSync(path.join(folder, 'last-start.json'), 'utf8'))).toEqual({ theme: 'LIGHT', version: '0.7.0' });
});

it.each(['', 'null', '[]', '{"theme":"NEON","version":7}'])('reads nothing from a file that holds %j', text => {
  writeFileSync(path.join(folder, 'last-start.json'), text);
  expect(lastStart()).toEqual({});
});
