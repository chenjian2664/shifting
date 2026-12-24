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
import { useCallback } from 'react';
import { useSeeded } from '../dataCache';
import type { AuthoredIssueDto, CalendarDayDto, GrowthDto } from '../types';
import { AUTHORED_ISSUES_SEED } from './useMyWork';
import { useReloads } from './useTodayAgenda';

/** What `read` answers, drawn from its last answer first and read again on open and focus; a failed read keeps what is on screen. */
function useRead<T>(seed: string, read: () => Promise<T>): T | null {
  const { value, run, request } = useSeeded<T>(seed);
  const load = useCallback(() => run(read).catch(() => undefined), [run, read]);
  useReloads(load, request);
  return value;
}

const readIssues = () => window.bridge.fetchAuthoredIssues();
const readGrowth = () => window.bridge.getGrowth();

/** The week's days, the user's open issues and Growth's half year, read while the Week tab shows. */
export function useWeekWork(from: string, to: string): { days: CalendarDayDto[] | null; issues: AuthoredIssueDto[]; growth: GrowthDto | null } {
  const readDays = useCallback(() => window.bridge.getCalendarDays(from, to).then(range => range.days), [from, to]);
  const days = useRead<CalendarDayDto[]>(`seed:week:${from}`, readDays);
  const issues = useRead<AuthoredIssueDto[]>(AUTHORED_ISSUES_SEED, readIssues);
  const growth = useRead<GrowthDto>('seed:growth', readGrowth);
  return { days, issues: issues ?? [], growth };
}
