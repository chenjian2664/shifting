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
import { Button } from '@shifting/ui/slate';
import { useState } from 'react';
import type { DailyLearningDto } from '../memory/contracts';
import { SaveState } from '../settings/primitives';
import { Unread } from '../settings/Unread';
import { useSettingsGroup, type SettingsGroup } from '../settings/saves';
import { tokenCount } from './TokenCharts';

/** Settings → Usage → Daily learning: loads the cap, and saves a new one. */
export default function DailyLearning() {
  return <DailyLearningCard learning={useSettingsGroup(() => window.bridge.getDailyLearning(), next => window.bridge.saveDailyLearning(next.cap))} />;
}

/**
 * The input tokens a day that the runs memory starts on its own may use across workspaces, and what today's used: daily learning, folds and a
 * new workspace's guides read. None starts once today's runs have used the cap; 0 turns them off.
 */
export function DailyLearningCard({ learning: { value: daily, change, ...unread } }: { learning: SettingsGroup<DailyLearningDto> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? (daily === null ? '' : String(daily.cap));
  const cap = Number(value);
  const valid = value.trim() !== '' && Number.isSafeInteger(cap) && cap >= 0 && cap <= 1_000_000_000;
  return <section aria-label="Daily learning">
    <div className="setw-section"><span className="setw-section-title">Daily learning</span></div>
    <div className="setw-card usage-card">
      <p className="usage-note">Memory learns on its own each day from the pull requests closed the day before, in every workspace whose agents use memory,
        folds its learned rules once a month, and reads a new workspace’s guides. It starts none of these runs once today’s have used this many input
        tokens; 0 turns them off.</p>
      {daily === null ? <Unread {...unread} what="the daily limit" line /> : <SaveState>{({ save, mark, failure }) => <>
        <div className="usage-krow">
          <label className="usage-grow">Input tokens a day <input className="setw-input usage-cap" type="number" min={0} step={100_000} value={value}
            aria-label="Input tokens a day" onChange={event => setDraft(event.target.value)} />{mark}</label>
          <Button size="sm" variant="outline" type="button" disabled={!valid || cap === daily.cap}
            onClick={() => save(() => change({ cap }).then(() => setDraft(now => now === draft ? null : now)))}>Save</Button>
          <span className="usage-muted">{daily.cap === 0 ? 'Off' : `Used today: ${tokenCount(daily.usedToday)} of ${tokenCount(daily.cap)}`}</span>
        </div>
        {failure}
      </>}</SaveState>}
    </div>
  </section>;
}
