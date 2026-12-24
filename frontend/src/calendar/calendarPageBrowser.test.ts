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
import { testBrowserScenarios } from '../fixtures/browserScenarios';

testBrowserScenarios([
  {
    name: 'opens Calendar on today, works on its picks, summarizes spans, asks the Assistant, tells its days as a timeline, and writes reminders',
    expected: 5, timeout: 30_000,
    fixture: { prefix: 'shifting-calendar-page-', entry: 'src/calendar/fixtures/calendarPageBrowser.tsx', global: 'CalendarPageTests', styles: true, width: 1280, height: 820 },
  },
  {
    name: 'keeps the days it has read and the hour looked at, and reads again without a word in Chromium',
    expected: 5, timeout: 30_000,
    fixture: { prefix: 'shifting-calendar-reads-', entry: 'src/calendar/fixtures/calendarReadsBrowser.tsx', global: 'CalendarReadsTests', styles: true, width: 1280, height: 820 },
  },
]);
