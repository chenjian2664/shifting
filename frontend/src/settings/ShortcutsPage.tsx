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
import { SettingsCard } from './primitives';
import { SHORTCUTS, type Shortcut } from './shortcutList';

const NAMES: Record<string, string> = { '⌘': 'Command', '⌥': 'Option', '⇧': 'Shift', '⌃': 'Control', '↵': 'Return', '↑': 'Up', '↓': 'Down', '←': 'Left', '→': 'Right' };

/** Settings → App → Keyboard shortcuts: a list to look a key up in, one line each. */
export default function ShortcutsPage() {
  return <div className="setw-page keys-page">
    <h1>Keyboard shortcuts</h1>
    {SHORTCUTS.map(({ title, note, rows }) => <section key={title} aria-label={title}>
      <div className="setw-section"><span className="setw-section-title">{title}</span>{note !== undefined && <span className="setw-section-note">{note}</span>}</div>
      <SettingsCard>{rows.map(row => <ShortcutRow key={row.name} {...row} />)}</SettingsCard>
    </section>)}
  </div>;
}

function ShortcutRow({ name, keys, when, more }: Shortcut) {
  return <div className="setw-row keys-row" title={more}>
    <span className="setw-row-title keys-name">{name}{when !== undefined && <span className="keys-when">{when}</span>}</span>
    <span className="keys-chords">{keys.map(chord => <Chord key={chord} keys={chord} />)}</span>
  </div>;
}

/** A chord as its keys, one cap each; what a sign means is its tip. */
function Chord({ keys }: { keys: string }) {
  return <span className="keys-chord">{keys.split(' ').map((key, at) => <kbd key={at} title={NAMES[key]}>{key}</kbd>)}</span>;
}
