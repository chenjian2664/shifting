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
import { Failure, Loading, WaitButton } from '@shifting/ui/slate';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useAgentAvailability } from '../agents/availability';
import type { VoiceState, VoiceSupport } from '../dictation/contracts';
import { AUTO_SEND_SECONDS, saveAutoSend, useAutoSend } from '../dictation/useDictation';
import { SETUP_CHANGED } from '../onboarding/setup';
import { errorMessage } from '../errorMessage';
import { plural } from '@shifting/ui/displayText';
import { spendKey } from '@shifting/ui/usePopoverDismiss';
import type { AgendaDay, AppPreferencesDto } from '../types';
import { SelectPill, SettingsCard, SettingsRow, Toggle, useSetting } from './primitives';
import { daysPill } from './PersonalPages';
import { settingsRoute } from './routes';
import { Unread } from './Unread';
import { useLoaded, useLoadedSettings, type LoadedSettings } from './saves';

const DAYS: { day: AgendaDay; name: string }[] = [
  { day: 'MONDAY', name: 'Monday' },
  { day: 'TUESDAY', name: 'Tuesday' },
  { day: 'WEDNESDAY', name: 'Wednesday' },
  { day: 'THURSDAY', name: 'Thursday' },
  { day: 'FRIDAY', name: 'Friday' },
  { day: 'SATURDAY', name: 'Saturday' },
  { day: 'SUNDAY', name: 'Sunday' },
];

/**
 * A feature that runs on the global Development agent: off until the user turns it on, its own settings only while on.
 * Without a usable Development agent it can still be turned off, never on.
 */
export function FeatureCard({ section, title, subtitle, unread, on, onChange, children }: {
  section: string;
  title: string;
  subtitle?: string;
  /** Stands in for the switch until it is known whether it is on. */
  unread?: ReactNode;
  on: boolean;
  onChange: (on: boolean) => unknown;
  children: ReactNode;
}) {
  const agent = useAgentAvailability();
  // Whether there is one is known only once the agents were read.
  const unknown = agent.settings === null && !agent.development;
  return <>
    <div className="setw-section">
      <span className="setw-section-title">{section}</span>
      <span className="setw-section-note">runs on your Development agent</span>
    </div>
    <SettingsCard footer={unknown || agent.development ? undefined
      : <div className="setw-foot-row"><span>Choose an available global Development model in <a href={settingsRoute('models')}>Models</a>.</span></div>}>
      {unread ?? <SettingsRow title={title} subtitle={subtitle}>
        <Toggle label={title} on={on} disabled={!on && !agent.development} onChange={onChange} />
      </SettingsRow>}
      {unknown && !agent.loading && !on && <Failure line title="Couldn’t load your agents" why={agent.error} onRetry={agent.refresh} />}
      {on && children}
    </SettingsCard>
  </>;
}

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

/** Today needs no switch or model: it keeps the working days, on which it picks from everything, and the calendar that sizes the list. */
function TodayFeature() {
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
    </SettingsCard>
  </>;
}

function AssistantFeature() {
  const { value: setup, change, ...unread } = useLoadedSettings(() => window.bridge.getSetupPreferences(), async next => {
    const saved = await window.bridge.saveSetupPreferences(next);
    window.dispatchEvent(new Event(SETUP_CHANGED));
    return saved;
  });
  return (
    <FeatureCard section="Assistant" title="Enable Assistant" subtitle="Turning this off keeps task notifications on."
      unread={setup === null ? <Unread {...unread} what="the Assistant’s settings" line /> : undefined}
      on={setup?.assistantEnabled === true} onChange={assistantEnabled => change({ assistantEnabled })}>
      <AssistantPermissionRows />
    </FeatureCard>
  );
}

/** What the Assistant panel may do from the user's words; Decide for me and the other built-in rules are on the Rules page. */
function AssistantPermissionRows() {
  const { value, change, ...unread } = useLoadedSettings(() => window.bridge.getAssistantPermissions(), next => window.bridge.saveAssistantPermissions(next));
  if (value === null) return <Unread {...unread} what="the Assistant’s permissions" line />;
  return <>
    <SettingsRow title="Assistant can start tasks" subtitle={<>Uses your <a href={settingsRoute('workflow')}>Workflow</a> automation.</>}>
      <Toggle label="Assistant can start tasks" on={value.startTasks} onChange={startTasks => change({ startTasks })} />
    </SettingsRow>
    <SettingsRow title="Assistant can answer tasks"
      subtitle="Allow once or deny sandboxed commands, answer questions, and send your replies.">
      <Toggle label="Assistant can answer tasks" on={value.answerTasks} onChange={answerTasks => change({ answerTasks })} />
    </SettingsRow>
    <SettingsRow title="Assistant can change Epics and work items" subtitle="Nothing is pushed.">
      <Toggle label="Assistant can change Epics and work items" on={value.changeWork} onChange={changeWork => change({ changeWork })} />
    </SettingsRow>
    <SettingsRow title="Assistant can change pull requests" subtitle="Can close, comment, label, approve and more on request. Assistant can’t merge.">
      <Toggle label="Assistant can change pull requests" on={value.changePullRequests} onChange={changePullRequests => change({ changePullRequests })} />
    </SettingsRow>
  </>;
}

/** What the Voice card says under its switch: the first check this Mac fails, the one thing the user can do about it, and why that didn't work. */
export function voiceFooter({ support, on, fraction, written, translating, failed = null, onCheck, onPrivacy, onDownload, onTranslate }: {
  support: VoiceSupport | null;
  on: boolean;
  /** Download progress while Shifting fetches the speech model. */
  fraction: number | null;
  /** The name of the language the draft is written in, when it differs from the spoken one. */
  written?: string;
  /** Apple's translation download window is open. */
  translating: boolean;
  failed?: string | null;
  onCheck: () => unknown;
  onPrivacy: () => unknown;
  onDownload: () => void;
  onTranslate: () => void;
}): ReactNode {
  const row = (text: ReactNode, action?: [string, () => unknown]) => <div className="setw-foot-row">
    <span>{text}{failed !== null && <span className="setw-unsaved" role="alert">{failed}</span>}</span>
    {action !== undefined && <WaitButton variant="ghost" size="sm" onClick={action[1]}>{action[0]}</WaitButton>}
  </div>;
  if (support === null) return row(<Loading className="p-0">Checking this Mac…</Loading>);
  if (translating) return row('Finish the download in the window Apple opened.');
  const language = support.language ?? 'this Mac’s language';
  if (fraction !== null || support.state === 'downloading') {
    const percent = fraction === null ? null : Math.round(fraction * 100);
    return <div className="setw-foot-row">
      <span>Downloading the {language} speech model</span>
      <progress max={100} value={percent ?? undefined} aria-label="Speech model download" />
      {percent !== null && <span className="setw-foot-percent">{percent}%</span>}
    </div>;
  }
  switch (support.state) {
    case 'macos-too-old': return row(`Needs macOS 26 or later. This Mac has ${support.macos}. Update macOS first.`);
    case 'unavailable': return row('This Mac can’t run on-device dictation.');
    case 'language-unsupported': return row(`Dictation doesn’t support ${language} yet.`);
    case 'no-microphone': return row('No microphone found. Connect one, then check again.', ['Check again', onCheck]);
    case 'microphone-denied': return row('Shifting can’t use the microphone.', ['Open Privacy settings', onPrivacy]);
    case 'needs-model': return row(`${language} speech model needed.`, ['Download', onDownload]);
    case 'needs-translation': return row(`${language} to ${written ?? 'the chosen language'} translation needed.`, ['Download', onTranslate]);
    case 'ready': return on || failed !== null ? row(on ? 'Hold right ⌥ in any composer to talk.' : null) : undefined;
  }
}

/**
 * Progress moves only a download this card started, because only that download's end clears the bar. Turning dictation on
 * or choosing a language also reports progress while it reserves a model already on disk, and nothing would clear that.
 */
export function downloadProgress(current: number | null, fraction: number): number | null {
  return current === null ? null : fraction;
}

/** The switch always turns off; it turns on only on a Mac that passes every check. */
export function voiceSwitchDisabled(on: boolean, state: VoiceState | undefined, busy: boolean): boolean {
  return busy || state === undefined || !on && state !== 'ready';
}

function VoiceFeature() {
  const [support, setSupport] = useState<VoiceSupport | null>(null);
  const { value: settings, change, receive, ...unread } = useLoadedSettings(() => window.bridge.getVoiceSettings(), async ({ enabled, spoken, written }, part) => {
    const { support: now, ...saved } = await ('enabled' in part ? window.bridge.setVoiceEnabled(enabled) : window.bridge.setVoiceLanguages({ spoken, written }));
    setSupport(now);
    return saved;
  });
  const [fraction, setFraction] = useState<number | null>(null);
  const [translating, setTranslating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fail = useCallback((failure: unknown) => setError(errorMessage(failure)), []);
  const autoSend = useAutoSend();
  const loaded = settings !== null;
  const spoken = settings?.spoken ?? null;
  // Read again for another spoken language, since each one can be written in others.
  const { value: languages, ...listed } = useLoaded(() => window.bridge.getVoiceLanguages(spoken), loaded && (spoken ?? true));
  const [unchecked, setUnchecked] = useState<string | null>(null);
  const check = useCallback(() => window.bridge.checkVoice().then(now => { setSupport(now); setUnchecked(null); }, failure => setUnchecked(errorMessage(failure))), []);

  useEffect(() => {
    void check();
    const offChanged = window.bridge.onVoiceChanged(receive);
    const offProgress = window.bridge.onVoiceInstallProgress(progress => setFraction(current => downloadProgress(current, progress.fraction)));
    // Coming back from System Settings, where the microphone may just have been allowed.
    window.addEventListener('focus', check);
    return () => {
      offChanged();
      offProgress();
      window.removeEventListener('focus', check);
    };
  }, [check, receive]);

  const on = settings?.enabled === true;
  const translate = () => {
    setTranslating(true);
    setError(null);
    // Closing Apple's window is the user's answer, not a failure.
    window.bridge.downloadVoiceTranslation().catch(failure => { if (!errorMessage(failure).includes('cancelled')) fail(failure); }).finally(() => {
      setTranslating(false);
      void check();
    });
  };
  const download = () => {
    setFraction(0);
    setError(null);
    window.bridge.installVoiceModel().catch(fail).finally(() => {
      setFraction(null);
      void check();
    });
  };
  const written = settings?.written ?? null;
  const writtenName = languages?.written.find(language => language.id === written)?.name;
  const footer = unchecked !== null ? undefined : voiceFooter({
    support, on, fraction, written: writtenName, translating, failed: error, onCheck: check,
    onPrivacy: () => { setError(null); return window.bridge.openMicrophonePrivacy().catch(fail); }, onDownload: download, onTranslate: translate,
  });
  // Without on-device speech there is nothing to choose between.
  const chooses = settings !== null && support !== null && support.state !== 'macos-too-old' && support.state !== 'unavailable';
  const spokenName = languages?.spoken.find(language => language.id === spoken)?.name;

  return <>
    <div className="setw-section">
      <span className="setw-section-title">Voice</span>
    </div>
    <SettingsCard footer={footer ?? undefined}>
      {settings === null ? <Unread {...unread} what="your dictation settings" line /> : <SettingsRow title="Enable dictation" subtitle="Speech stays on this Mac.">
        <Toggle label="Enable dictation" on={on} disabled={voiceSwitchDisabled(on, fraction === null ? support?.state : 'downloading', translating)}
          onChange={enabled => change({ enabled }).then(now => now.enabled === enabled ? now : null)} />
      </SettingsRow>}
      {on && <SettingsRow title="Send when I stop talking">
        <Toggle label="Send when I stop talking" on={autoSend.on} onChange={value => saveAutoSend({ ...autoSend, on: value })} />
      </SettingsRow>}
      {on && autoSend.on && <SettingsRow title="Countdown">
        <SelectPill quiet ariaLabel="Countdown before sending" value={String(autoSend.seconds)} label={plural(autoSend.seconds, 'second')}
          options={AUTO_SEND_SECONDS.map(seconds => ({ value: String(seconds), label: plural(seconds, 'second') }))}
          onSelect={value => saveAutoSend({ ...autoSend, seconds: Number(value) })} />
      </SettingsRow>}
      {chooses && listed.error !== null && <Unread {...listed} what="the languages" line />}
      {chooses && languages !== null && <>
        <SettingsRow title="Spoken language">
          <SelectPill quiet ariaLabel="Spoken language" value={spoken ?? ''} label={spokenName ?? 'This Mac’s language'} disabled={translating}
            options={[{ value: '', label: 'This Mac’s language' }, ...languages.spoken.map(language => ({ value: language.id, label: language.name }))]}
            onSelect={value => change({ spoken: value === '' ? null : value })} />
        </SettingsRow>
        <SettingsRow title="Written language">
          <SelectPill quiet ariaLabel="Written language" value={written ?? ''} label={writtenName ?? 'Same as spoken'} disabled={translating}
            options={[{ value: '', label: 'Same as spoken' }, ...languages.written.map(language => ({ value: language.id, label: language.name }))]}
            onSelect={value => change({ written: value === '' ? null : value })} />
        </SettingsRow>
      </>}
      {unchecked !== null && <Failure line title="Couldn’t check this Mac" why={unchecked} onRetry={check} />}
    </SettingsCard>
  </>;
}

const FOCUS_DAYS = [1, 2, 3, 4, 5, 6, 7];

/** How long untouched work stays in the work list's Focus; it does not depend on the Assistant being on. */
function FocusWindowCard({ preferences: { value, change, ...unread } }: { preferences: LoadedSettings<AppPreferencesDto> }) {
  return <SettingsCard>
    {value === null ? <Unread {...unread} what="your Focus window" line /> : <SettingsRow title="Focus window" subtitle="Visits and updates reset the timer.">
      {daysPill(value.focusWindowDays, FOCUS_DAYS, 'Focus window', focusWindowDays => change({ focusWindowDays }))}
    </SettingsRow>}
  </SettingsCard>;
}

/** Today and Assistant need the user's opt-in and a usable Development agent; Voice needs the opt-in and a Mac that supports it. */
export default function FeaturesPage({ preferences }: { preferences: LoadedSettings<AppPreferencesDto> }) {
  return <div className="setw-page">
    <h1>Features</h1>
    <TodayFeature />
    <AssistantFeature />
    <FocusWindowCard preferences={preferences} />
    <VoiceFeature />
  </div>;
}
