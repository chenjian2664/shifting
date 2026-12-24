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
import type { SiteSettings } from '../types';
import { zoomLabel } from '../zoomSteps';
import { SettingsCard, SettingsRow } from './primitives';
import { useKept } from './saves';
import { Unread } from './Unread';

/** What a site's own settings say, such as "Notifications allowed · Zoom 110%". */
export function siteSummary(site: SiteSettings): string {
  const answer = (name: string, choice: SiteSettings['notifications']) => choice === 'ask' ? [] : [`${name} ${choice === 'allow' ? 'allowed' : 'blocked'}`];
  return [...answer('Notifications', site.notifications), ...answer('Location', site.geolocation), ...(site.zoom === null ? [] : [`Zoom ${zoomLabel(site.zoom)}`])].join(' · ');
}

/** Settings → Browser → Site permissions: the sites with their own answers or zoom. */
export function SitePermissionsCard() {
  const { value: sites, ...known } = useKept(() => window.bridge.listSiteSettings());
  return <>
    <div className="setw-section">
      <span className="setw-section-title">Site permissions</span>
      <span className="setw-section-note">Camera and microphone are always blocked.</span>
    </div>
    <SettingsCard>
      {sites === null && <Unread {...known} what="site permissions" line />}
      {sites?.length === 0 && <SettingsRow title="No site has its own settings" subtitle="Sites you answer or zoom show here." />}
      {sites?.map(site => <SettingsRow key={site.origin} title={site.origin.replace(/^https:\/\//, '')} subtitle={siteSummary(site)}>
        {save => <Button variant="outline" type="button" className="setw-btn"
          onClick={() => save(() => window.bridge.resetSiteSettings(site.origin).then(known.read), 'Not reset.')}>Reset</Button>}
      </SettingsRow>)}
    </SettingsCard>
  </>;
}
