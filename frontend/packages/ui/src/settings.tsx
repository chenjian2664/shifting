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
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react';
import { Button } from './slate/button';
import { Spinner } from './slate/spinner';
import { WaitButton } from './slate/wait-button';
import { QUIET_MS, useWaiting } from './slate/waiting';
import { spendKey } from './usePopoverDismiss';

type Asked = {
  /** Rejected, it was not kept, and answered with null, nothing changed after all. One that returns no promise is kept already, or only asked first. */
  change: () => unknown;
  /** Leads the reason where the change has a word of its own, such as "Not cleared." */
  unsaved?: string;
  /** Said once it was kept, after a quick one too, where what was pressed or typed looks the same before and after: with a check, or a word beside one. */
  tells?: true | string;
};
/** Where a change shows that it is under way: on the row's mark, on the button that made it, or on the one that tries it again. */
type On = 'mark' | 'button' | 'again';
type Kept = { word?: string; seconds: number };

const SaveContext = createContext<{
  run: (asked: Asked, on: On) => Promise<void> | undefined;
  /** One of the row's buttons waits, so what stands beside it is off. */
  pressed: boolean;
}>({ run: ({ change }) => { void change(); return undefined; }, pressed: false });
const reason = (failure: unknown) => failure instanceof Error ? failure.message : String(failure);

/**
 * What became of the last change made in a row, for a row of any shape. Toggle, Segmented, SelectPill, NameField and SaveButton run their changes
 * through it by themselves. `mark` stands beside the controls: nothing for a quick save, which the control itself shows, else a spinner and then a
 * check. `failure` stands under the row's words with the reason and another try, until there is a new answer.
 */
export function SaveState({ children }: { children: (parts: { mark: ReactNode; failure: ReactNode }) => ReactNode }) {
  const [last, setLast] = useState<{ on: On | null; kept: Kept | null; failed: { why: string; asked: Asked } | null }>({ on: null, kept: null, failed: null });
  const changes = useRef(0);
  const run = useCallback((asked: Asked, on: On) => {
    const { change, unsaved = 'Not saved.', tells } = asked;
    const answer = change();
    if (!(answer instanceof Promise)) return undefined;
    const mine = ++changes.current, began = performance.now();
    const end = (kept: Kept | null, why?: string) => { if (mine === changes.current) setLast({ on: null, kept, failed: why === undefined ? null : { why, asked } }); };
    setLast(now => ({ ...now, on, kept: null }));
    return answer.then(changed => {
      const waited = on === 'mark' && performance.now() - began > QUIET_MS;
      end(changed === null ? null : typeof tells === 'string' ? { word: tells, seconds: 4 } : tells ? { seconds: 2 } : waited ? { seconds: 1.4 } : null);
    }, (failure: unknown) => end(null, `${unsaved} ${reason(failure)}`));
  }, []);
  const { on, kept, failed } = last;
  const pressed = on === 'button' || on === 'again';
  const context = useMemo(() => ({ run, pressed }), [run, pressed]);
  return <SaveContext.Provider value={context}>{children({
    mark: <SaveMark saving={on === 'mark'} kept={kept} />,
    // While a newer change is on its way, another try of the old one would take its place.
    failure: failed !== null && <div className="setw-unsaved" role="alert"><span>{failed.why}</span>
      <Button type="button" variant="link" size="xs" pending={on === 'again'} disabled={on !== null && on !== 'again'} onClick={() => { void run(failed.asked, 'again'); }}>Try again</Button></div>,
  })}</SaveContext.Provider>;
}

function SaveMark({ saving, kept }: { saving: boolean; kept: Kept | null }) {
  const waiting = useWaiting(saving);
  const [seen, setSeen] = useState<Kept | null>(null);
  if (waiting) return <span className="setw-save" role="status"><Spinner label="Saving" /></span>;
  return kept !== null && kept !== seen && <KeptMark {...kept} onSeen={() => setSeen(kept)} />;
}

/** Says among a row's controls that a change was kept, for so many seconds: a check, or a word beside one, such as "Cleared". */
export function KeptMark({ word, seconds, onSeen }: Kept & { onSeen: () => void }) {
  return <span className={`setw-save is-kept${word === undefined ? '' : ' has-word'}`} role="status" style={{ '--kept-for': `${seconds}s` } as CSSProperties}
    onAnimationEnd={event => { if (event.animationName === 'leave') onSeen(); }}>
    {word === undefined ? <Check size={14} role="img" aria-label="Saved" /> : <><Check size={14} aria-hidden="true" />{word}</>}
  </span>;
}

/**
 * A setting as its control shows it, and what changes it. What the user picks shows at once, and once `onChange` has answered, what holds.
 * `onChange` also hears what showed until then, for a pick of the same again. Outside a row nothing follows the change.
 */
export function useSetting<T>(value: T, onChange: (next: T, shown: T) => unknown): [T, (next: T) => void] {
  const { run } = useContext(SaveContext);
  const [picked, setPicked] = useState<{ value: T } | null>(null);
  const shown = picked === null ? value : picked.value;
  // Another try changes what holds by then, not what held at the first press.
  const change = useRef(onChange);
  change.current = onChange;
  return [shown, next => {
    void run({ change: () => {
      const answer = change.current(next, shown);
      if (!(answer instanceof Promise)) return undefined;
      const mine = { value: next };
      setPicked(mine);
      return answer.finally(() => setPicked(now => now === mine ? null : now));
    } }, 'mark');
  }];
}

/**
 * The system's own list, whose choice is saved as it is picked. It shows at once, and until there is an answer the list keeps its strength and the
 * keyboard and takes no other. `onSave` rejects when it was not kept, and the page says why.
 */
export function SavedSelect({ value, disabled, onSave, ...select }: Omit<ComponentProps<'select'>, 'value' | 'onChange'> & { value: string; onSave: (value: string) => Promise<unknown> }) {
  const [shown, change] = useSetting(value, next => onSave(next).catch(() => undefined));
  const saving = shown !== value;
  return <select {...select} value={shown} disabled={disabled && !saving} aria-busy={saving || undefined} onChange={event => { if (!saving) change(event.target.value); }} />;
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

/** One setting: a title, at most one short subtitle, and right-aligned controls, which say whether a change was kept. */
export function SettingsRow({ icon, title, badge, subtitle, children }: {
  icon?: ReactNode;
  title: ReactNode;
  badge?: ReactNode;
  subtitle?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <SaveState>{({ mark, failure }) => <div className="setw-row">
      {icon !== undefined && <span className="setw-row-icon">{icon}</span>}
      <div className="setw-row-main">
        <div className="setw-row-title">
          {title}
          {badge}
        </div>
        {subtitle !== undefined && subtitle !== null && <div className="setw-row-sub">{subtitle}</div>}
        {failure}
      </div>
      {children !== undefined && <div className="setw-row-controls">{mark}{children}</div>}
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
  const { pressed } = useContext(SaveContext);
  const [shown, change] = useSetting(on, onChange);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={shown}
      aria-label={label}
      disabled={disabled || pressed}
      className={`setw-toggle${shown ? ' is-on' : ''}`}
      onClick={() => { spendKey(); change(!shown); }}
    >
      <span className="setw-toggle-knob" />
    </button>
  );
}

/**
 * A button of a row's own, such as Reset: a WaitButton whose row says under its words why its change was not kept. The row's other buttons are off
 * meanwhile, and another try does what the button would do by then. One that only opens or closes something waits for nothing. `disabled` says that
 * there is nothing left to do; what can't be done just now is `busy`, so another try says why again.
 */
export function SaveButton({ unsaved, tells, busy = false, disabled, onClick, ...button }: ComponentProps<typeof WaitButton> & Pick<Asked, 'unsaved' | 'tells'>) {
  const { run, pressed } = useContext(SaveContext);
  const latest = useRef(onClick);
  // With nothing left to do, another try only takes the old reason away.
  latest.current = disabled === true ? () => Promise.resolve(null) : onClick;
  return <WaitButton {...button} busy={busy || pressed} disabled={disabled} onClick={() => run({ change: () => latest.current(), unsaved, tells }, 'button')} />;
}

/**
 * A name to type over, saved on Return or once the field is left, also with its page. What was typed stays until it is kept, also after a save that
 * failed, and another try saves what the field says by then. An emptied field goes back to the saved name.
 */
export function NameField({ name, onSave, className = 'setw-input', ...field }: {
  'aria-label': string;
  name: string;
  onSave: (name: string) => unknown;
  className?: string;
  maxLength?: number;
  style?: CSSProperties;
}) {
  const { run } = useContext(SaveContext);
  const [typed, setTyped] = useState<string | null>(null);
  const latest = useRef({ name, typed, onSave });
  latest.current = { name, typed, onSave };
  /** What was sent last, until it is kept, and how many are on their way. */
  const sent = useRef<string | null>(null), underway = useRef(0);
  const change = useCallback(async () => {
    const { name, typed, onSave } = latest.current, next = typed?.trim() ?? '';
    let kept: unknown = null;
    sent.current = next;
    // The saved name again is no change, which also takes back a try that failed, but not while another name is about to take its place.
    if (next !== '' && (next !== name || underway.current > 0)) {
      underway.current += 1;
      try {
        const answer = onSave(next);
        // One that gives no promise is kept already, as the field itself shows.
        if (answer instanceof Promise) kept = await answer;
      }
      finally { underway.current -= 1; }
    }
    if (sent.current === next) sent.current = null;
    setTyped(now => now === typed ? null : now);
    return kept;
  }, []);
  const save = () => { if (typed !== null) void run({ tells: true, change }, 'mark'); };
  // A page left by a shortcut takes its fields along without leaving them first.
  useEffect(() => () => { if (latest.current.typed !== null && latest.current.typed.trim() !== sent.current) change().catch(() => {}); }, [change]);
  return <input {...field} className={className} value={typed ?? name} onChange={event => setTyped(event.target.value)}
    // What Return sent is not sent once more as the field is left, whatever became of it.
    onBlur={() => { if (typed?.trim() !== sent.current) save(); }}
    onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) save(); }} />;
}
