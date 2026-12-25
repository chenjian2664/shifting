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
import { useState } from 'react';
import { usePoll } from '../resources/live';
import { useAsyncAction } from '../useAsyncAction';
import { lidClosedLine, type LidClosedMode, type LidClosedStatus } from './lidClosedModel';
import { Dialog, Segmented, SettingsCard, SettingsRow } from './primitives';
import { useLoaded, type Loaded } from './saves';
import { Unread } from './Unread';

const MODES = [
  { value: 'SLEEP' as const, label: 'Sleep' },
  { value: 'FINISH_TASKS' as const, label: 'Finish tasks' },
  { value: 'STAY_AWAKE' as const, label: 'Stay awake' },
];

export function useLidClosed(): Loaded<LidClosedStatus> {
  const lid = useLoaded(() => window.bridge.getLidClosed(), false);
  // Running tasks and the battery change by themselves.
  usePoll(lid.read, 5_000, () => {});
  return lid;
}

export function LidClosedLine({ status }: { status: LidClosedStatus }) {
  const line = lidClosedLine(status);
  if (line.tone === 'plain') return <>{line.text}</>;
  if (line.tone === 'warn') return <span className="setw-link-note is-warn"><TriangleAlert size={14} aria-hidden />{line.text}</span>;
  return <span className="setw-link-note"><span className={`setw-dot${line.tone === 'ok' ? ' is-ok' : ''}`} />{line.text}</span>;
}

type Changes = { status: LidClosedStatus } & Pick<Loaded<LidClosedStatus>, 'keep'>;

export function LidClosedContents({ status, keep }: Changes) {
  return <SettingsCard footer={status.mode === 'SLEEP' ? undefined : <div className="setw-foot-row">
    <span>Shifting lets this Mac sleep at 20% battery or when it gets too hot. A closed Mac in a bag still warms up.</span>
  </div>}>
    <SettingsRow title="When you close the lid" subtitle={<LidClosedLine status={status} />}><LidModes status={status} keep={keep} /></SettingsRow>
    {status.permitted && <SettingsRow title="Sleep permission" subtitle="Shifting can change this Mac’s sleep setting without asking for your password.">
      <RemovePermission keep={keep} />
    </SettingsRow>}
  </SettingsCard>;
}

/** Keeping the Mac awake needs a permission macOS asks a password for, so the first pick of it asks before anything is saved. */
function LidModes({ status, keep }: Changes) {
  const [asking, setAsking] = useState<LidClosedMode | null>(null);
  const { busy, error, setError, run } = useAsyncAction();
  const pick = (mode: LidClosedMode, shown: LidClosedMode) => {
    if (mode === shown) return undefined;
    if (mode === 'SLEEP' || status.permitted) return keep(() => window.bridge.saveLidClosed(mode));
    setError(null);
    setAsking(mode);
    return undefined;
  };
  return <>
    <Segmented label="When you close the lid" value={status.mode} onChange={pick} options={MODES} />
    {asking !== null && <Dialog title="Keep this Mac awake with the lid closed?" confirmLabel="Continue" pending={busy} error={error} onCancel={() => setAsking(null)}
      onConfirm={() => void run(async () => { await keep(() => window.bridge.allowLidClosed(asking)); setAsking(null); })}>
      <div className="setw-lid-dialog">
        <p>macOS asks for your password once. After that, Shifting can change this Mac’s sleep setting without asking.</p>
        <ul>
          <li>A closed Mac still warms up, more so in a bag. Shifting lets it sleep at 20% battery or when it gets too hot.</li>
          <li>Quitting Shifting puts sleep back to normal.</li>
        </ul>
      </div>
    </Dialog>}
  </>;
}

function RemovePermission({ keep }: Pick<Changes, 'keep'>) {
  const [asking, setAsking] = useState(false);
  const { busy, error, setError, run } = useAsyncAction();
  return <>
    <Button variant="outline" type="button" className="setw-btn" onClick={() => { setError(null); setAsking(true); }}>Remove…</Button>
    {asking && <Dialog title="Remove sleep permission?" confirmLabel="Remove permission" danger pending={busy} error={error} onCancel={() => setAsking(false)}
      onConfirm={() => void run(async () => { await keep(() => window.bridge.removeLidClosedPermission()); setAsking(false); })}>
      <div className="setw-lid-dialog">
        <p>This Mac goes back to sleeping when you close the lid, and Shifting can’t change that again until you allow it.</p>
        <p className="is-muted">macOS asks for your password to remove it.</p>
      </div>
    </Dialog>}
  </>;
}

export function LidClosedCard() {
  const { value: status, keep, ...unread } = useLidClosed();
  return <>
    <div className="setw-section"><span className="setw-section-title">Lid closed</span></div>
    {status === null ? <SettingsCard><Unread {...unread} what="the lid setting" line /></SettingsCard> : <LidClosedContents status={status} keep={keep} />}
  </>;
}
