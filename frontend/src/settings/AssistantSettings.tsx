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
import { Failure } from '@shifting/ui/slate';
import { spendKey } from '@shifting/ui/usePopoverDismiss';
import type { ReactNode } from 'react';
import { useAgentAvailability } from '../agents/availability';
import { SETUP_CHANGED } from '../onboarding/setup';
import type { AgendaDay, AppPreferencesDto } from '../types';
import { daysPill } from './PersonalPages';
import { SettingsCard, SettingsRow, Toggle, useSetting } from './primitives';
import { settingsRoute } from './routes';
import { useLoaded, useLoadedSettings, type LoadedSettings } from './saves';
import { Unread } from './Unread';

/** Settings → Agents → Assistant: whether it is on, what it may do when asked, and how Today picks. */
export default function AssistantSettings({ preferences }: { preferences: LoadedSettings<AppPreferencesDto> }) {
  const { value: setup, change, ...unread } = useLoadedSettings(() => window.bridge.getSetupPreferences(), async next => {
    const saved = await window.bridge.saveSetupPreferences(next);
    window.dispatchEvent(new Event(SETUP_CHANGED));
    return saved;
  });
  const on = setup?.assistantEnabled === true;
  return <div className="setw-page">
    <h1>Assistant</h1>
    <AssistantSwitch on={on} unread={setup === null ? <Unread {...unread} what="the Assistant’s settings" line /> : undefined} onChange={assistantEnabled => change({ assistantEnabled })} />
    {on && <>
      <div className="setw-section"><span className="setw-section-title">When you ask, it may</span></div>
      <SettingsCard><AssistantPermissionRows /></SettingsCard>
      <div className="setw-footnote">What it does without being asked is in <a href={settingsRoute('rules')}>Rules</a>.</div>
    </>}
    <TodayCard preferences={preferences} />
  </div>;
}

/** The Assistant runs on the global Development agent: without a usable one it can still be turned off, never on. */
export function AssistantSwitch({ on, unread, onChange }: {
  on: boolean;
  /** Stands in for the switch until it is known whether it is on. */
  unread?: ReactNode;
  onChange: (on: boolean) => unknown;
}) {
  const agent = useAgentAvailability();
  // Whether there is one is known only once the agents were read.
  const unknown = agent.settings === null && !agent.development;
  return <>
    <SettingsCard>
      {unread ?? <SettingsRow title="Enable Assistant" subtitle="Runs on your Development agent. Turning it off keeps task notifications on.">
        <Toggle label="Enable Assistant" on={on} disabled={!on && !agent.development} onChange={onChange} />
      </SettingsRow>}
      {unknown && !agent.loading && !on && <Failure line title="Couldn’t load your agents" why={agent.error} onRetry={agent.refresh} />}
    </SettingsCard>
    {!unknown && !agent.development && <div className="setw-footnote">Choose an available global Development model in <a href={settingsRoute('models')}>Models</a>.</div>}
  </>;
}

/** What the Assistant panel may do from the user's words; Decide for me and the other built-in rules are on the Rules page. */
function AssistantPermissionRows() {
  const { value, change, ...unread } = useLoadedSettings(() => window.bridge.getAssistantPermissions(), next => window.bridge.saveAssistantPermissions(next));
  if (value === null) return <Unread {...unread} what="the Assistant’s permissions" line />;
  return <>
    <SettingsRow title="Start tasks" subtitle={<>They go as far as you allow in <a href={settingsRoute('rules')}>Rules</a>.</>}>
      <Toggle label="Assistant can start tasks" on={value.startTasks} onChange={startTasks => change({ startTasks })} />
    </SettingsRow>
    <SettingsRow title="Answer tasks" subtitle="Allow once or deny sandboxed commands, answer questions, and send your replies.">
      <Toggle label="Assistant can answer tasks" on={value.answerTasks} onChange={answerTasks => change({ answerTasks })} />
    </SettingsRow>
    <SettingsRow title="Change Epics and work items" subtitle="Nothing is pushed.">
      <Toggle label="Assistant can change Epics and work items" on={value.changeWork} onChange={changeWork => change({ changeWork })} />
    </SettingsRow>
    <SettingsRow title="Change pull requests" subtitle="Close, comment, label, approve and more. It can’t merge.">
      <Toggle label="Assistant can change pull requests" on={value.changePullRequests} onChange={changePullRequests => change({ changePullRequests })} />
    </SettingsRow>
  </>;
}

const DAYS: { day: AgendaDay; name: string }[] = [
  { day: 'MONDAY', name: 'Monday' },
  { day: 'TUESDAY', name: 'Tuesday' },
  { day: 'WEDNESDAY', name: 'Wednesday' },
  { day: 'THURSDAY', name: 'Thursday' },
  { day: 'FRIDAY', name: 'Friday' },
  { day: 'SATURDAY', name: 'Saturday' },
  { day: 'SUNDAY', name: 'Sunday' },
];

function WorkingDays({ days, onChange }: { days: AgendaDay[]; onChange: (days: AgendaDay[]) => Promise<unknown> }) {
  const [shown, change] = useSetting(days, onChange);
  return <span className="setw-days" role="group" aria-label="Working days">
    {DAYS.map(({ day, name }) => {
      const on = shown.includes(day);
      return <button key={day} type="button" className={`setw-day${on ? ' is-on' : ''}`} aria-pressed={on} aria-label={name} title={name}
        onClick={() => { spendKey(); change(on ? shown.filter(value => value !== day) : [...shown, day]); }}>{name.slice(0, 2)}</button>;
    })}
  </span>;
}

const FOCUS_DAYS = [1, 2, 3, 4, 5, 6, 7];

/** Today needs no switch or model: it keeps the working days, on which it picks from everything, the calendar that sizes the list, and how long untouched work stays in Focus. */
function TodayCard({ preferences: { value: kept, change: keep, ...unkept } }: { preferences: LoadedSettings<AppPreferencesDto> }) {
  const { value: schedule, change, ...unread } = useLoadedSettings(() => window.bridge.getAgendaSchedule(), next => window.bridge.saveAgendaSchedule(next));
  const { value: google, ...unknown } = useLoaded(() => window.bridge.getGoogleStatus());
  // The account already chosen, else the first one signed in. Without one the calendar row stays hidden; there is nothing to nudge toward here.
  const account = google?.accounts.find(item => item.accountId === schedule?.calendarAccountId) ?? google?.accounts[0] ?? null;

  return <>
    <div className="setw-section"><span className="setw-section-title">Today</span></div>
    <SettingsCard>
      {schedule === null ? <Unread {...unread} what="your working days" line /> : <>
        <SettingsRow title="Working days" subtitle="On days off, Today shows only requests from others.">
          <WorkingDays days={schedule.days} onChange={days => change({ days })} />
        </SettingsRow>
        {account !== null && (
          <SettingsRow title="Use my calendar's busy times" subtitle={account.email}>
            <Toggle on={schedule.calendarAccountId === account.accountId} label="Use my calendar's busy times to size Today"
              onChange={on => change({ calendarAccountId: on ? account.accountId : null })} />
          </SettingsRow>
        )}
        {google === null && schedule.calendarAccountId !== null && <Unread {...unknown} what="your calendar’s account" line />}
      </>}
      {kept === null ? <Unread {...unkept} what="your Focus window" line /> : <SettingsRow title="Focus window" subtitle="Visits and updates reset the timer.">
        {daysPill(kept.focusWindowDays, FOCUS_DAYS, 'Focus window', focusWindowDays => keep({ focusWindowDays }))}
      </SettingsRow>}
    </SettingsCard>
  </>;
}
