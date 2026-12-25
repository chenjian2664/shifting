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
import { SaveButton, SettingsCard, SettingsRow, Toggle } from './primitives';
import { useLoaded } from './saves';
import { Unread } from './Unread';

/** Settings → Browser → Downloads: where web pages save files. */
export function DownloadsCard() {
  const { value: settings, error, read } = useLoaded(() => window.bridge.getDownloadSettings());
  return <>
    <div className="setw-section"><span className="setw-section-title">Downloads</span></div>
    <SettingsCard>
      {settings === null ? <Unread what="the download settings" error={error} read={read} line /> : <>
        <SettingsRow title="Save files to" subtitle={<span className="setw-mono">{settings.folder.replace(/^\/Users\/[^/]+/, '~')}</span>}>
          <SaveButton variant="outline" className="setw-btn" onClick={() => window.bridge.chooseDownloadsFolder().then(folder => folder === null ? null : read())}>Change…</SaveButton>
        </SettingsRow>
        <SettingsRow title="Ask where to save each file">
          <Toggle on={settings.ask} label="Ask where to save each file" onChange={ask => window.bridge.setDownloadsAsk(ask).then(read)} />
        </SettingsRow>
      </>}
    </SettingsCard>
  </>;
}
