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
import { Check } from 'lucide-react';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Button } from './slate/button';
import { Spinner } from './slate/spinner';
import { QUIET_MS, useWaiting } from './slate/waiting';

/**
 * Runs a change and follows the promise it returns: rejected, it was not kept, and answered with null, nothing changed after all. A change that
 * returns no promise is kept already, or only asked first. `unsaved` leads the reason where the change has a word of its own, such as "Not cleared."
 */
export type Save = (change: () => unknown, unsaved?: string) => void;

type Unsaved = { why: string; again: () => void };
const SaveContext = createContext<Save>(change => { void change(); });
const reason = (failure: unknown) => failure instanceof Error ? failure.message : String(failure);

/**
 * What became of the last change made in a row, for a row of any shape. Toggle, Segmented and SelectPill run their changes through it by themselves,
 * a control of the row's own through `save`. `mark` stands beside the controls: nothing for a quick save, which the control itself shows, else a
 * spinner and then a check. `failure` stands under the row's words with the reason and another try, until there is a new answer.
 */
export function SaveState({ children }: { children: (parts: { save: Save; mark: ReactNode; failure: ReactNode }) => ReactNode }) {
  const [last, setLast] = useState<{ saving: boolean; waited: boolean; failed: Unsaved | null }>({ saving: false, waited: false, failed: null });
  const changes = useRef(0);
  const save = useCallback<Save>(function run(change, unsaved = 'Not saved.') {
    const answer = change();
    if (!(answer instanceof Promise)) return;
    const mine = ++changes.current, began = performance.now();
    const end = (changed: boolean, failed: Unsaved | null) => {
      if (mine === changes.current) setLast({ saving: false, waited: changed && performance.now() - began > QUIET_MS, failed });
    };
    setLast(now => ({ ...now, saving: true }));
    answer.then(kept => end(kept !== null, null), (failure: unknown) => end(false, { why: `${unsaved} ${reason(failure)}`, again: () => run(change, unsaved) }));
  }, []);
  return <SaveContext.Provider value={save}>{children({
    // A button takes no second press. A control may well change again, and then only its last change counts.
    save: (change, unsaved) => { if (!last.saving) save(change, unsaved); },
    mark: last.failed === null && <SaveMark saving={last.saving} waited={last.waited} />,
    failure: last.failed !== null && <div className="setw-unsaved" role="alert"><span>{last.failed.why}</span>
      <Button type="button" variant="link" size="xs" pending={last.saving} onClick={last.failed.again}>Try again</Button></div>,
  })}</SaveContext.Provider>;
}

function SaveMark({ saving, waited }: { saving: boolean; waited: boolean }) {
  const waiting = useWaiting(saving);
  if (waiting) return <span className="setw-save" role="status"><Spinner label="Saving" /></span>;
  return waited && !saving && <span className="setw-save is-kept" role="status"><Check size={14} role="img" aria-label="Saved" /></span>;
}

/**
 * A setting as its control shows it, and what changes it. What the user picks shows at once, and once `onChange` has answered, what holds.
 * `onChange` also hears what showed until then, for a pick of the same again. Outside a row nothing follows the change.
 */
export function useSetting<T>(value: T, onChange: (next: T, shown: T) => unknown): [T, (next: T) => void] {
  const save = useContext(SaveContext);
  const [picked, setPicked] = useState<{ value: T } | null>(null);
  const shown = picked === null ? value : picked.value;
  // Another try changes what holds by then, not what held at the first press.
  const change = useRef(onChange);
  change.current = onChange;
  return [shown, next => save(() => {
    const answer = change.current(next, shown);
    if (!(answer instanceof Promise)) return undefined;
    const mine = { value: next };
    setPicked(mine);
    return answer.finally(() => setPicked(now => now === mine ? null : now));
  })];
}

/** One concern. Rows inside are separated by hairlines; a footer holds the card's one add action. */
export function SettingsCard({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <section className="setw-card">
      {children}
      {footer !== undefined && <div className="setw-card-foot">{footer}</div>}
    </section>
  );
}

/** One setting: a title, at most one short subtitle, and right-aligned controls, which say whether a change was kept. Controls of the row's own get `save`. */
export function SettingsRow({ icon, title, badge, subtitle, children }: {
  icon?: ReactNode;
  title: ReactNode;
  badge?: ReactNode;
  subtitle?: ReactNode;
  children?: ReactNode | ((save: Save) => ReactNode);
}) {
  return (
    <SaveState>{({ save, mark, failure }) => <div className="setw-row">
      {icon !== undefined && <span className="setw-row-icon">{icon}</span>}
      <div className="setw-row-main">
        <div className="setw-row-title">
          {title}
          {badge}
        </div>
        {subtitle !== undefined && subtitle !== null && <div className="setw-row-sub">{subtitle}</div>}
        {failure}
      </div>
      {children !== undefined && <div className="setw-row-controls">{mark}{typeof children === 'function' ? children(save) : children}</div>}
    </div>}</SaveState>
  );
}

export function Badge({ children, tone }: { children: ReactNode; tone?: 'warn' }) {
  return <span className={`setw-badge${tone === 'warn' ? ' is-warn' : ''}`}>{children}</span>;
}

export function StatusDot({ tone }: { tone: 'ok' | 'warn' | 'bad' | 'idle' }) {
  return <span className={`setw-dot${tone === 'idle' ? '' : ` is-${tone}`}`} />;
}

/** The readiness badge's tone as a dot: the prototype shows a dot, the model layer speaks in badges. */
export function dotTone(badgeTone: string): 'ok' | 'warn' | 'bad' | 'idle' {
  if (badgeTone === 'is-ok') return 'ok';
  if (badgeTone === 'is-warn') return 'warn';
  if (badgeTone === 'is-danger') return 'bad';
  return 'idle';
}

export function Toggle({ on, label, disabled, onChange }: {
  on: boolean;
  label: string;
  disabled?: boolean;
  onChange: (next: boolean) => unknown;
}) {
  const [shown, change] = useSetting(on, onChange);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={shown}
      aria-label={label}
      disabled={disabled}
      className={`setw-toggle${shown ? ' is-on' : ''}`}
      onClick={() => change(!shown)}
    >
      <span className="setw-toggle-knob" />
    </button>
  );
}
