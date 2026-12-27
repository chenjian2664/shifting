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
import { setClock } from '@shifting/ui/displayText';
import { app, systemPreferences } from 'electron';

/**
 * Whether people write 1:00 PM rather than 13:00 where a locale is from. macOS names a region set apart from the language in it:
 * "en-US@rg=gbzzzz" is English with Britain's times.
 */
export function writesPm(locale: string): boolean {
  const [language, keywords = ''] = locale.split('@'), region = /\brg=([a-z]{2})/.exec(keywords)?.[1];
  try {
    return new Intl.DateTimeFormat(new Intl.Locale(language, region === undefined ? {} : { region }), { hour: 'numeric' }).resolvedOptions().hour12 === true;
  }
  catch { return false; }
}

let hours: 12 | 24 = 24;

/** Reads this Mac's clock for main's own words and for the windows. Its 24-hour switch leaves a mark only where it goes against the region. */
export function readMacClock(): void {
  const forced = (each: 12 | 24) => process.platform === 'darwin' && systemPreferences.getUserDefault(`AppleICUForce${each}HourTime`, 'boolean') === true;
  hours = forced(24) || !(forced(12) || writesPm(app.getSystemLocale())) ? 24 : 12;
  setClock(hours);
}

/** What tells a window's preload, for one that shows times. */
export const clockArguments = (): string[] => hours === 12 ? ['--shifting-12-hours'] : [];
