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
import ClearBrowsingData from '../ClearBrowsingData';
import { ImportBookmarks } from '../WebBookmarks';
import { KeptMark, SaveButton, SettingsCard, SettingsRow } from './primitives';
import { useLoaded } from './saves';
import { useBrowserState } from './useBrowserState';

/** Settings → Browser → History and data. */
export function HistoryDataCard() {
  const { value: browser } = useBrowserState();
  const { value: marks, read: countBookmarks } = useLoaded(() => window.bridge.listBookmarks());
  const bookmarks = marks?.items.filter(item => item.kind === 'page').length;
  const [clearing, setClearing] = useState(false);
  /** How often it was cleared since that was last said. */
  const [cleared, setCleared] = useState(0);
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<string | null>(null);
  return <>
    <div className="setw-section"><span className="setw-section-title">History and data</span></div>
    <SettingsCard>
      <SettingsRow title="History" subtitle="Kept for 30 days on this Mac. Sign-in pages are never kept.">
        <SaveButton variant="outline" className="setw-btn" unsaved="Not opened." onClick={() => window.bridge.openInAppHistory()}>Open history</SaveButton>
      </SettingsRow>
      <SettingsRow title="Bookmarks" subtitle={[imported, bookmarks === undefined ? 'Shared by every space.'
        : `${bookmarks === 1 ? '1 bookmark' : `${bookmarks} bookmarks`}, shared by every space.`].filter(Boolean).join(' ')}>
        <Button variant="outline" type="button" className="setw-btn" onClick={() => setImporting(true)}>Import from…</Button>
        <SaveButton variant="outline" className="setw-btn" unsaved="Not opened." onClick={() => window.bridge.openInAppBookmarks()}>Open bookmarks</SaveButton>
      </SettingsRow>
      <SettingsRow title="Clear browsing data" subtitle="History, site data and sign-ins, cached files.">
        {cleared > 0 && <KeptMark key={cleared} word="Cleared" seconds={4} onSeen={() => setCleared(0)} />}
        <Button variant="outline" type="button" className="setw-btn" onClick={() => setClearing(true)}>Clear…</Button>
      </SettingsRow>
    </SettingsCard>
    {importing && <ImportBookmarks onCancel={() => setImporting(false)} onDone={note => { setImporting(false); setImported(note); void countBookmarks(); }} />}
    {clearing && <ClearBrowsingData spaces={browser?.spaces.filter(space => !space.group) ?? []} onCancel={() => setClearing(false)} onDone={() => { setClearing(false); setCleared(count => count + 1); }} />}
  </>;
}
