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
import { afterEach, expect, it, vi } from 'vitest';
import { clock } from '@shifting/ui/displayText';
import { clockArguments, readMacClock, writesPm } from './macClock';

const mac = vi.hoisted(() => ({ locale: 'en-US', forced: '' }));
vi.mock('electron', () => ({ app: { getSystemLocale: () => mac.locale }, systemPreferences: { getUserDefault: (key: string) => key === mac.forced } }));
vi.stubGlobal('process', { ...process, platform: 'darwin' });

afterEach(() => { Object.assign(mac, { locale: 'en-GB', forced: '' }); readMacClock(); });

it('reads the clock of a locale’s region, also one set apart from its language', () => {
  expect(['en-US', 'en-GB', 'de-DE', 'en-US@rg=gbzzzz', 'en-US@rg=sgzzzz', 'en-GB@calendar=buddhist;rg=uszzzz', 'C'].map(writesPm)).toEqual([true, false, false, false, true, true, false]);
});

it('follows the Mac’s own switch over its region, in main and in the windows', () => {
  const at = (locale: string, forced = '') => { Object.assign(mac, { locale, forced }); readMacClock(); return [clock('13:05').replace('\u202f', ' '), ...clockArguments()]; };
  expect(at('en-US')).toEqual(['1:05 PM', '--shifting-12-hours']);
  expect(at('en-US', 'AppleICUForce24HourTime')).toEqual(['13:05']);
  expect(at('de-DE')).toEqual(['13:05']);
  expect(at('de-DE', 'AppleICUForce12HourTime')).toEqual(['1:05 PM', '--shifting-12-hours']);
});
