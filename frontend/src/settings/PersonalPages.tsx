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
import { TriangleAlert } from 'lucide-react';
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
import { Segmented, SelectPill, SettingsCard, SettingsRow, TimePill, Toggle } from './primitives';
import { isClientWindow } from '../clientWindow';
import { PartsCard, WorkPlaceCard } from './WorkPlaceCard';

const RETENTION_DAYS = [3, 7, 14, 30, 90];
const RECENT_DAYS = [7, 14, 30, 90];

function dayLabel(days: number): string {
  return days === 1 ? '1 day' : `${days} days`;
}

export function daysPill(value: number, choices: number[], ariaLabel: string, onSelect: (days: number) => void) {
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

export function GeneralPage({ preferences, quietHours, quietHoursBusy, version, clearing, error, onChange, onQuietHours, onClearRecent }: {
  preferences: AppPreferencesDto;
  quietHours: QuietHoursDto | null;
  quietHoursBusy: boolean;
  version: string;
  clearing: boolean;
  error: string | null;
  onChange: (next: AppPreferencesDto) => void;
  onQuietHours: (next: QuietHoursDto) => void;
  onClearRecent: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [lidError, setLidError] = useState<string | null>(null);

  return (
    <div className="setw-page">
      <h1>General</h1>
      {error !== null && <div className="setw-error" role="alert">{error}</div>}
      {lidError !== null && <div className="setw-error setw-note" role="alert"><TriangleAlert size={14} aria-hidden />{lidError}</div>}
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
        {quietHours === null ? <div className="setw-row-empty">Loading quiet hours…</div> : <div className="setw-quiet-hours">
          <SettingsRow title="Quiet hours" subtitle="Code hosting and Jira · this Mac’s local time">
            <TimePill ariaLabel="Quiet hours start" minute={quietHours.startMinute} disabled={!quietHours.enabled || quietHoursBusy}
              onSelect={startMinute => onQuietHours({ ...quietHours, startMinute })} />
            <span className="setw-row-sub">to</span>
            <TimePill ariaLabel="Quiet hours end" minute={quietHours.endMinute} disabled={!quietHours.enabled || quietHoursBusy}
              onSelect={endMinute => onQuietHours({ ...quietHours, endMinute })} />
            <Toggle on={quietHours.enabled} label="Pause background refresh during quiet hours" disabled={quietHoursBusy} onChange={enabled => onQuietHours({ ...quietHours, enabled })} />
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
            days => onChange({ ...preferences, taskRetentionDays: days }),
          )}
        </SettingsRow>
      </SettingsCard>

      {!isClientWindow() && <LidClosedCard onError={setLidError} />}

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
            days => onChange({ ...preferences, recentRetentionDays: days }),
          )}
        </SettingsRow>
        <SettingsRow title="Clear history">
          {confirming ? (
            <>
              <Button variant="destructive" type="button" className="setw-btn is-danger" disabled={clearing} onClick={onClearRecent}>
                {clearing ? 'Clearing…' : 'Clear recent history'}
              </Button>
              <Button variant="outline" type="button" className="setw-btn" onClick={() => setConfirming(false)}>Cancel</Button>
            </>
          ) : (
            <Button variant="destructive" type="button" className="setw-btn is-danger" onClick={() => setConfirming(true)}>Clear…</Button>
          )}
        </SettingsRow>
      </SettingsCard>

      <div className="setw-version">Shifting {version}</div>
    </div>
  );
}

export function AppearancePage({ preferences, error, onChange }: {
  preferences: AppPreferencesDto;
  error: string | null;
  onChange: (next: AppPreferencesDto) => void;
}) {
  return (
    <div className="setw-page">
      <h1>Appearance</h1>
      {error !== null && <div className="setw-error" role="alert">{error}</div>}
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
            onChange={theme => onChange({ ...preferences, theme })}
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
  const [zoom, setZoom] = useState<number | null>(null);
  // undefined until loaded; null never sleeps.
  const [sleep, setSleep] = useState<number | null | undefined>(undefined);
  const [closeUnused, setCloseUnused] = useState<boolean | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void window.bridge.getDefaultPageZoom().then(level => { if (current) setZoom(level); }, () => {});
    void window.bridge.getPageSleep().then(minutes => { if (current) setSleep(minutes); }, () => {});
    void window.bridge.getCloseUnusedPages().then(enabled => { if (current) setCloseUnused(enabled); }, () => {});
    return () => { current = false; };
  }, []);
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
        {zoom !== null && <SettingsRow title="Page zoom" subtitle="Sites with custom zoom keep their settings.">
          <SelectPill ariaLabel="Page zoom" value={String(zoom)} label={zoomLabel(zoom)}
            options={ZOOM_STEPS.map(level => ({ value: String(level), label: zoomLabel(level) }))}
            onSelect={value => {
              setPageError(null);
              void window.bridge.setDefaultPageZoom(Number(value)).then(() => setZoom(Number(value)),
                cause => setPageError(cause instanceof Error ? cause.message : 'Unable to save the zoom.'));
            }} />
        </SettingsRow>}
        {sleep !== undefined && <SettingsRow title="Sleep unused pages"
          subtitle={`Sleeping pages free up memory and reload where you left off. When your Mac is short on memory, they sleep after ${SHORT_MEMORY_SLEEP_MINUTES} minutes.`}>
          <SelectPill ariaLabel="Sleep unused pages" value={String(sleep)} label={sleepLabel(sleep)}
            options={[...SLEEP_MINUTES, null].map(minutes => ({ value: String(minutes), label: sleepLabel(minutes) }))}
            onSelect={value => {
              const minutes = value === 'null' ? null : Number(value);
              setPageError(null);
              void window.bridge.setPageSleep(minutes).then(() => setSleep(minutes),
                cause => setPageError(cause instanceof Error ? cause.message : 'Unable to save when pages sleep.'));
            }} />
        </SettingsRow>}
        {closeUnused !== null && <SettingsRow title="Close unused pages"
          subtitle="Close pages after two days without a visit. Pin a page to keep it open.">
          <Toggle label="Close unused pages" on={closeUnused} onChange={enabled => {
            setPageError(null);
            void window.bridge.setCloseUnusedPages(enabled).then(() => setCloseUnused(enabled),
              cause => setPageError(cause instanceof Error ? cause.message : 'Unable to save when pages close.'));
          }} />
        </SettingsRow>}
      </SettingsCard>
      {pageError !== null && <div className="setw-error" role="alert">{pageError}</div>}
      <div className="setw-footnote">Saved on this Mac.</div>
      <HistoryDataCard />
    </div>
  );
}
