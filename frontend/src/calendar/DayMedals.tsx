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
import { MEDALS, Medal } from '../assistant/Medal';
import '../css/medals.css';
import type { DayMedal } from './timeline';

/** A day's medals as they stand on it, each named on hover. */
export function MedalMarks({ medals }: { medals: readonly DayMedal[] | undefined }) {
  return <>{(medals ?? []).map(medal => (
    <span key={`${medal.kind}:${medal.where}`} className="cal-medal" title={`${MEDALS[medal.kind].name} · ${medal.where}`}><Medal kind={medal.kind} size={24} /></span>
  ))}</>;
}

/** A day's medals in words, a line each. */
export function MedalLines({ medals }: { medals: readonly DayMedal[] | undefined }) {
  return <>{(medals ?? []).map(medal => (
    <div key={`${medal.kind}:${medal.where}`} className="cal-won" title={MEDALS[medal.kind].about}>
      <Medal kind={medal.kind} size={24} /><span className="cal-cut">{MEDALS[medal.kind].name} <span className="cal-muted">{medal.where}</span></span>
    </div>
  ))}</>;
}
