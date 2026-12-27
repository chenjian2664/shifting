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
import type { DailyLearningDto } from '../memory/contracts';
import { SelectPill, SettingsCard, SettingsRow } from '../settings/primitives';
import { Unread } from '../settings/Unread';
import { useLoadedSettings, type LoadedSettings } from '../settings/saves';
import { tokenCount } from './TokenCharts';

const USUAL = 1_000_000;
const SIZES = [0, 250_000, 500_000, USUAL, 2_000_000, 5_000_000];
const sizeLabel = (cap: number) => cap === 0 ? 'Off' : `Up to ${tokenCount(cap)}`;

/** Settings → Usage → Daily learning: loads the cap, and saves a new one. */
export default function DailyLearning() {
  return <DailyLearningCard learning={useLoadedSettings(() => window.bridge.getDailyLearning(), next => window.bridge.saveDailyLearning(next.cap))} />;
}

/**
 * The input tokens a day that the runs memory starts on its own may use across workspaces, and what today's used: daily learning, folds and a
 * new workspace's guides read. None starts once today's runs have used the cap; 0 turns them off.
 */
export function DailyLearningCard({ learning: { value: daily, change, ...unread } }: { learning: LoadedSettings<DailyLearningDto> }) {
  return <section aria-label="Daily learning">
    <div className="setw-section"><span className="setw-section-title">Daily learning</span></div>
    <SettingsCard>
      {daily === null ? <Unread {...unread} what="the daily limit" line /> : <SettingsRow title="Memory learns by itself each day"
        subtitle={`From the pull requests closed the day before${daily.cap === 0 ? '' : ` · ${tokenCount(daily.usedToday)} tokens used today`}`}>
        {/* Another number that was saved stands among the sizes too. */}
        <SelectPill ariaLabel="Most input tokens a day" value={String(daily.cap)} label={sizeLabel(daily.cap)} onSelect={next => change({ cap: Number(next) })}
          options={[...new Set([...SIZES, daily.cap])].toSorted((left, right) => left - right).map(cap => ({ value: String(cap), label: sizeLabel(cap), note: cap === USUAL ? 'usual' : undefined }))} />
      </SettingsRow>}
    </SettingsCard>
  </section>;
}
