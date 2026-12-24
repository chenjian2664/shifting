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
import { useEffect, useRef, useState } from 'react';
import { lidClosedLine, type LidClosedMode, type LidClosedStatus } from './lidClosedModel';
import { Dialog, Segmented, SettingsCard, SettingsRow, type Save } from './primitives';
import { useInOrder } from './saves';

const MODES = [
  { value: 'SLEEP' as const, label: 'Sleep' },
  { value: 'FINISH_TASKS' as const, label: 'Finish tasks' },
  { value: 'STAY_AWAKE' as const, label: 'Stay awake' },
];

/** Reads the setting while visible; a missing bridge call (an older fixture) leaves the card out. */
export function useLidClosed(): [LidClosedStatus | null, (status: LidClosedStatus) => void] {
  const [status, setStatus] = useState<LidClosedStatus | null>(null);
  useEffect(() => {
    let active = true;
    const read = () => {
      if (document.visibilityState !== 'visible') return;
      try {
        void window.bridge.getLidClosed().then(next => { if (active) setStatus(next); }).catch(() => {});
      }
      catch { /* no bridge call: the card stays out */ }
    };
    read();
    // Running tasks and the battery change by themselves.
    const timer = setInterval(read, 5000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  return [status, setStatus];
}

export function LidClosedLine({ status }: { status: LidClosedStatus }) {
  const line = lidClosedLine(status);
  if (line.tone === 'plain') return <>{line.text}</>;
  if (line.tone === 'warn') return <span className="setw-link-note is-warn"><TriangleAlert size={14} aria-hidden />{line.text}</span>;
  return <span className="setw-link-note"><span className={`setw-dot${line.tone === 'ok' ? ' is-ok' : ''}`} />{line.text}</span>;
}

type Changes = { status: LidClosedStatus; onStatus: (status: LidClosedStatus) => void };

export function LidClosedContents({ status, onStatus }: Changes) {
  return <>
    <div className="setw-section"><span className="setw-section-title">Lid closed</span></div>
    <SettingsCard footer={status.mode === 'SLEEP' ? undefined : <div className="setw-foot-row">
      <span>Shifting lets this Mac sleep at 20% battery or when it gets too hot. A closed Mac in a bag still warms up.</span>
    </div>}>
      <SettingsRow title="When you close the lid" subtitle={<LidClosedLine status={status} />}>
        {save => <LidModes status={status} save={save} onStatus={onStatus} />}
      </SettingsRow>
      {status.permitted && <SettingsRow title="Sleep permission" subtitle="Shifting can change this Mac’s sleep setting without asking for your password.">
        {save => <RemovePermission save={save} onStatus={onStatus} />}
      </SettingsRow>}
    </SettingsCard>
  </>;
}

/** Keeping the Mac awake needs a permission macOS asks a password for, so the first pick of it asks before anything is saved. */
function LidModes({ status, save, onStatus }: Changes & { save: Save }) {
  const [asking, setAsking] = useState<LidClosedMode | null>(null);
  // One password sheet at a time.
  const allowing = useRef(false);
  const inOrder = useInOrder();
  const pick = (mode: LidClosedMode, shown: LidClosedMode) => {
    if (allowing.current || mode === shown) return undefined;
    if (mode === 'SLEEP' || status.permitted) return inOrder(() => window.bridge.saveLidClosed(mode)).then(onStatus);
    setAsking(mode);
    return undefined;
  };
  const allow = async (mode: LidClosedMode) => {
    allowing.current = true;
    try { onStatus(await window.bridge.allowLidClosed(mode)); }
    finally { allowing.current = false; }
  };
  return <>
    <Segmented label="When you close the lid" value={status.mode} onChange={pick} options={MODES} />
    {asking !== null && <Dialog title="Keep this Mac awake with the lid closed?" confirmLabel="Continue" onCancel={() => setAsking(null)}
      onConfirm={() => { setAsking(null); save(() => allow(asking)); }}>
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

function RemovePermission({ save, onStatus }: Pick<Changes, 'onStatus'> & { save: Save }) {
  const [asking, setAsking] = useState(false);
  return <>
    <Button variant="outline" type="button" className="setw-btn" onClick={() => setAsking(true)}>Remove…</Button>
    {asking && <Dialog title="Remove sleep permission?" confirmLabel="Remove permission" danger onCancel={() => setAsking(false)}
      onConfirm={() => { setAsking(false); save(() => window.bridge.removeLidClosedPermission().then(onStatus), 'Not removed.'); }}>
      <div className="setw-lid-dialog">
        <p>This Mac goes back to sleeping when you close the lid, and Shifting can’t change that again until you allow it.</p>
        <p className="is-muted">macOS asks for your password to remove it.</p>
      </div>
    </Dialog>}
  </>;
}

export function LidClosedCard() {
  const [status, setStatus] = useLidClosed();
  return status === null ? null : <LidClosedContents status={status} onStatus={setStatus} />;
}
