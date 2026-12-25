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
import type { AppPreferencesDto, AutomationLevel, DevelopmentAutomationDto, ModelProviderDto } from '../types';
import { AUTOMATION_STEPS, includesLevel, levelIndex } from '../agents/developmentAutomation';
import { AutomationSlider, CiProviderRow } from '../agents/AutomationControl';
import { SelectPill, SettingsCard, SettingsRow, useSetting } from './primitives';
import { Unread } from './Unread';
import type { Known, LoadedSettings } from './saves';

const MERGE_DELAYS = [0, 10, 30, 60, 120, 1440];

function delayLabel(minutes: number): string {
  return minutes === 0 ? 'No delay' : minutes < 60 ? `${minutes} minutes` : minutes === 60 ? '1 hour' : `${minutes / 60} hours`;
}

const STOP_LABELS: Record<AutomationLevel, string> = {
  COMMIT: 'Commit', DRAFT_PR: 'Draft PR', CI_FIX: 'Fix CI', REVIEW_FIX: 'Fix reviews', MERGE: 'Merge',
};

type LevelProps = { value: AutomationLevel; onChange?: (level: AutomationLevel) => unknown };

export function AutomationLevelRow({ value, onChange }: LevelProps) {
  const step = AUTOMATION_STEPS[levelIndex(value)];
  return <SettingsRow title={step.title} subtitle={step.description}><LevelSlider value={value} onChange={onChange} /></SettingsRow>;
}

function LevelSlider({ value, onChange }: LevelProps) {
  const [shown, change] = useSetting(value, level => onChange?.(level));
  const stops = shown === 'COMMIT' ? AUTOMATION_STEPS : AUTOMATION_STEPS.slice(1);
  return <div className="agt-auto-inline">
    <AutomationSlider value={shown} onChange={onChange && change} />
    <div className="setw-automation-labels" aria-hidden="true">
      {stops.map(({ level }) => <span key={level} className={level === shown ? 'is-current' : undefined}>{STOP_LABELS[level]}</span>)}
    </div>
  </div>;
}

export default function WorkflowPage({ automation, preferences, providers }: {
  automation: LoadedSettings<DevelopmentAutomationDto>;
  preferences: LoadedSettings<AppPreferencesDto>;
  providers: Known<ModelProviderDto[]>;
}) {
  const { value, change } = automation;
  const mergeDelay = preferences.value?.autoMergeDelayMinutes;
  return <div className="setw-page">
    <h1>Workflow</h1>
    {value === null ? <Unread {...automation} what="your automation" /> : <>
      <SettingsCard>
        <AutomationLevelRow value={value.level} onChange={level => change({ level })} />
        {includesLevel(value.level, 'CI_FIX') && (providers.value === null ? <Unread {...providers} what="your agents" line />
          : <CiProviderRow value={value.ciLaneId} providers={providers.value} onChange={ciLaneId => change({ ciLaneId })} />)}
        {includesLevel(value.level, 'MERGE') && (mergeDelay === undefined ? <Unread {...preferences} what="the auto-merge delay" line /> : <SettingsRow title="Auto-merge delay"
          subtitle="Time to stop an eligible merge. Also applies to merges already waiting.">
          <SelectPill quiet ariaLabel="Auto-merge delay" value={String(mergeDelay)} label={delayLabel(mergeDelay)}
            options={MERGE_DELAYS.map(minutes => ({ value: String(minutes), label: delayLabel(minutes) }))}
            onSelect={minutes => preferences.change({ autoMergeDelayMinutes: Number(minutes) })} />
        </SettingsRow>)}
      </SettingsCard>
      <p className="setw-footnote">Each step includes the ones before it. You can override this default before a new task starts.</p>
      {includesLevel(value.level, 'CI_FIX') && <p className="setw-footnote">CI monitoring has no time limit. It allows up to 3 repairs per run and 3 reruns per revision.</p>}
    </>}
  </div>;
}
