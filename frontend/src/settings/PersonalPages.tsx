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
import { useEffect, useState } from 'react';
import { OPEN_SETUP } from '../onboarding/setup';
import { readPageOpening, savePageOpening, type PageOpening } from '../pageOpening';
import type { AppPreferencesDto, AppThemeDto, QuietHoursDto } from '../types';
import { FocusBreakSettings } from '../focus/FocusBreakSettings';
import { BrowserSpacesCard } from './BrowserSpacesCard';
import { DefaultBrowserCard } from './DefaultBrowserCard';
import { DownloadsCard } from './DownloadsCard';
import { SitePermissionsCard } from './SitePermissionsCard';
import { WebsitesCard } from './SourceRepositories';
import { HistoryDataCard } from './HistoryDataCard';
import { LidClosedCard } from './LidClosedCard';
import { PasswordsCard, PasswordsPage } from './PasswordsPages';
import { ZOOM_STEPS, zoomLabel } from '../zoomSteps';
import { SHORT_MEMORY_SLEEP_MINUTES, SLEEP_MINUTES, sleepLabel } from '../pageSleep';
import { SaveButton, Segmented, SelectPill, SettingsCard, SettingsRow, TimePill, Toggle, useSetting } from './primitives';
import { isClientWindow } from '../clientWindow';
import { PartsCard, WorkPlaceCard } from './WorkPlaceCard';
import { Unread } from './Unread';
import { useLoaded, type LoadedSettings } from './saves';

const RETENTION_DAYS = [3, 7, 14, 30, 90];
const RECENT_DAYS = [7, 14, 30, 90];

function dayLabel(days: number): string {
  return days === 1 ? '1 day' : `${days} days`;
}

export function daysPill(value: number, choices: number[], ariaLabel: string, onSelect: (days: number) => unknown) {
  return (
    <SelectPill
      quiet
      ariaLabel={ariaLabel}
      value={String(value)}
      label={dayLabel(value)}
      options={choices.map(days => ({ value: String(days), label: dayLabel(days) }))}
      onSelect={next => onSelect(Number(next))}
    />
  );
}

/** One setting, so what is changed quickly one after the other is saved together. */
function QuietHoursControls({ quiet, onChange }: { quiet: QuietHoursDto; onChange: (next: QuietHoursDto) => Promise<unknown> }) {
  const [shown, change] = useSetting(quiet, onChange);
  return <>
    <TimePill ariaLabel="Quiet hours start" minute={shown.startMinute} disabled={!shown.enabled} onSelect={startMinute => change({ ...shown, startMinute })} />
    <span className="setw-row-sub">to</span>
    <TimePill ariaLabel="Quiet hours end" minute={shown.endMinute} disabled={!shown.enabled} onSelect={endMinute => change({ ...shown, endMinute })} />
    <Toggle on={shown.enabled} label="Pause background refresh during quiet hours" onChange={enabled => change({ ...shown, enabled })} />
  </>;
}

export function GeneralPage({ preferences, quietHours, version, onChange, onClearRecent }: {
  preferences: AppPreferencesDto;
  quietHours: LoadedSettings<QuietHoursDto>;
  version: string;
  onChange: (part: Partial<AppPreferencesDto>) => Promise<unknown>;
  onClearRecent: () => Promise<void>;
}) {
  const quiet = quietHours.value;

  return (
    <div className="setw-page">
      <h1>General</h1>
      <WorkPlaceCard />
      <PartsCard />
      <SettingsCard>
        <SettingsRow title="Setup guide">
          <Button variant="outline" type="button" className="setw-btn" onClick={() => window.dispatchEvent(new Event(OPEN_SETUP))}>Open setup</Button>
        </SettingsRow>
      </SettingsCard>

      <FocusBreakSettings />

      <div className="setw-section"><span className="setw-section-title">Background refresh</span></div>
      <SettingsCard>
        {quiet === null ? <Unread {...quietHours} what="quiet hours" line /> : <div className="setw-quiet-hours">
          <SettingsRow title="Quiet hours" subtitle="Code hosting and Jira · this Mac’s local time">
            <QuietHoursControls quiet={quiet} onChange={quietHours.change} />
          </SettingsRow>
        </div>}
        <div className="setw-foot-row"><span>Manual refresh and notifications still work during quiet hours.</span></div>
      </SettingsCard>

      <div className="setw-section"><span className="setw-section-title">Tasks</span></div>
      <SettingsCard>
        <SettingsRow title="Keep detailed task runtime">
          {daysPill(
            preferences.taskRetentionDays,
            RETENTION_DAYS,
            'Keep detailed task runtime',
            taskRetentionDays => onChange({ taskRetentionDays }),
          )}
        </SettingsRow>
      </SettingsCard>

      {!isClientWindow() && <LidClosedCard />}

      <div className="setw-section">
        <span className="setw-section-title">Recent</span>
        <span className="setw-section-note">On this Mac only · never synced</span>
      </div>
      <SettingsCard>
        <SettingsRow title="Keep recent activity">
          {daysPill(
            preferences.recentRetentionDays,
            RECENT_DAYS,
            'Keep recent activity',
            recentRetentionDays => onChange({ recentRetentionDays }),
          )}
        </SettingsRow>
        <SettingsRow title="Clear history"><ClearHistory onClear={onClearRecent} /></SettingsRow>
      </SettingsCard>

      <div className="setw-version">Shifting {version}</div>
    </div>
  );
}

/** Clears it after a second press. The keyboard goes along: to Cancel while it asks, and back to the button that asked. */
function ClearHistory({ onClear }: { onClear: () => Promise<void> }) {
  const [asking, setAsking] = useState<boolean | null>(null);
  if (asking !== true) return <Button variant="outline" type="button" className="setw-btn" autoFocus={asking === false} onClick={() => setAsking(true)}>Clear…</Button>;
  return <>
    <SaveButton variant="destructive" className="setw-btn is-danger" unsaved="Not cleared." tells="Cleared" onClick={() => onClear().then(() => setAsking(false))}>Clear recent history</SaveButton>
    {/* Nothing changed after all, which also takes back a try that failed. */}
    <SaveButton variant="outline" className="setw-btn" autoFocus onClick={async () => { setAsking(false); return null; }}>Cancel</SaveButton>
  </>;
}

export function AppearancePage({ preferences, onChange }: {
  preferences: AppPreferencesDto;
  onChange: (part: Partial<AppPreferencesDto>) => Promise<unknown>;
}) {
  return (
    <div className="setw-page">
      <h1>Appearance</h1>
      <SettingsCard>
        <SettingsRow title="Theme">
          <Segmented<AppThemeDto>
            label="Theme"
            value={preferences.theme}
            options={[
              { value: 'SYSTEM', label: 'System' },
              { value: 'LIGHT', label: 'Light' },
              { value: 'DARK', label: 'Dark' },
            ]}
            onChange={theme => onChange({ theme })}
          />
        </SettingsRow>
      </SettingsCard>
      <div className="setw-footnote">System follows your Mac’s appearance.</div>
      <PageOpeningCard noteClass="setw-footnote" />
    </div>
  );
}

/** How a page opens from another one; Appearance and the setup guide both offer it. */
export function PageOpeningCard({ noteClass }: { noteClass: string }) {
  const [opening, setOpening] = useState(readPageOpening);
  return <>
    <SettingsCard>
      <SettingsRow title="Open pages" subtitle="Pull requests, issues, tickets, tasks, and web pages">
        <Segmented<PageOpening>
          label="Open pages"
          value={opening}
          options={[{ value: 'zoom', label: 'Zoom' }, { value: 'fullscreen', label: 'Full screen' }]}
          onChange={next => { savePageOpening(next); setOpening(next); }}
        />
      </SettingsRow>
    </SettingsCard>
    <div className={noteClass}>{opening === 'zoom' ? 'The first page fills the app. A page you open from it shows as a card over it.' : 'Every page fills the app. Back returns to the one before.'}</div>
  </>;
}

export function BrowserPage() {
  // Passwords is a page under Browser: #/settings/app/browser/passwords.
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const changed = () => setHash(window.location.hash);
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  if (hash.split('?')[0].endsWith('/browser/passwords')) return <PasswordsPage />;

  return (
    <div className="setw-page">
      <h1>Browser</h1>
      <DefaultBrowserCard />
      <BrowserSpacesCard />
      <PasswordsCard />
      <SitePermissionsCard />
      <WebsitesCard />
      <DownloadsCard />
      <div className="setw-section"><span className="setw-section-title">Pages</span></div>
      <SettingsCard>
        <PageZoomRow />
        <SleepRow />
        <CloseUnusedRow />
      </SettingsCard>
      <div className="setw-footnote">Saved on this Mac.</div>
      <HistoryDataCard />
    </div>
  );
}

function PageZoomRow() {
  const { value: zoom, keep, ...unread } = useLoaded(() => window.bridge.getDefaultPageZoom());
  if (zoom === null) return <Unread {...unread} what="page zoom" line />;
  return <SettingsRow title="Page zoom" subtitle="Sites with custom zoom keep their settings.">
    <SelectPill ariaLabel="Page zoom" value={String(zoom)} label={zoomLabel(zoom)} options={ZOOM_STEPS.map(level => ({ value: String(level), label: zoomLabel(level) }))}
      onSelect={value => keep(() => window.bridge.setDefaultPageZoom(Number(value)).then(() => Number(value)))} />
  </SettingsRow>;
}

function SleepRow() {
  // In an object, since null minutes never sleep.
  const { value: sleep, keep, ...unread } = useLoaded(async () => ({ minutes: await window.bridge.getPageSleep() }));
  if (sleep === null) return <Unread {...unread} what="“Sleep unused pages”" line />;
  return <SettingsRow title="Sleep unused pages"
    subtitle={`Sleeping pages free up memory and reload where you left off. When your Mac is short on memory, they sleep after ${SHORT_MEMORY_SLEEP_MINUTES} minutes.`}>
    <SelectPill ariaLabel="Sleep unused pages" value={String(sleep.minutes)} label={sleepLabel(sleep.minutes)}
      options={[...SLEEP_MINUTES, null].map(minutes => ({ value: String(minutes), label: sleepLabel(minutes) }))}
      onSelect={value => {
        const minutes = value === 'null' ? null : Number(value);
        return keep(() => window.bridge.setPageSleep(minutes).then(() => ({ minutes })));
      }} />
  </SettingsRow>;
}

function CloseUnusedRow() {
  const { value: closes, keep, ...unread } = useLoaded(() => window.bridge.getCloseUnusedPages());
  if (closes === null) return <Unread {...unread} what="“Close unused pages”" line />;
  return <SettingsRow title="Close unused pages" subtitle="Close pages after two days without a visit. Pin a page to keep it open.">
    <Toggle label="Close unused pages" on={closes} onChange={enabled => keep(() => window.bridge.setCloseUnusedPages(enabled).then(() => enabled))} />
  </SettingsRow>;
}
