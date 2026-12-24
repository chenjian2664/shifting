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
import { areaFolder } from '../home/today';
import { useReloads } from '../home/useTodayAgenda';
import type { MedalEarnedDto, MedalKind, MedalsDto } from '../types';

const MEDALS_SEED = 'seed:medals';

/** The medals, read on open and focus and after picks change, since a finish can earn one; `see` marks those so far as seen. */
export function useMedals(): { medals: MedalsDto | null; see: () => Promise<void> } {
  const { value: medals, run, request } = useSeeded<MedalsDto>(MEDALS_SEED);
  // A failed read keeps what is on screen; a bridge without it, such as a test fixture's, draws no medals.
  const load = useCallback(() => run(() => window.bridge.getMedals()).catch(() => undefined), [run]);
  useReloads(load, request);
  const see = useCallback(async () => { await run(() => window.bridge.seeMedals()); }, [run]);
  return { medals, see };
}

/** Where a medal was earned, in few words: the change that keeps its story, else the area's folder. */
export const medalPlace = (kind: MedalKind, earned: Pick<MedalEarnedDto, 'area' | 'subject'>): string =>
  kind === 'story' && earned.subject.includes('#') ? earned.subject.slice(earned.subject.lastIndexOf('/') + 1) : areaFolder(earned.area);

/** The medals earned after the last acknowledgment, the newest first: each kind with the areas it was earned in since then. */
export function newMedals(medals: MedalsDto | null): ({ kind: MedalKind } & MedalEarnedDto)[] {
  if (medals === null) return [];
  const seen = Date.parse(medals.seen);
  return medals.medals.flatMap(medal => medal.earned.filter(earned => Date.parse(earned.at) > seen).map(earned => ({ kind: medal.kind, ...earned })))
    .sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
}
