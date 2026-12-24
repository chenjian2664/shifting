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
import { Button, SegmentedControl } from '@shifting/ui/slate';
import { Check, ChevronDown, Plus, X } from 'lucide-react';
import { type CSSProperties, Fragment, type ReactNode, useId, useRef, useState } from 'react';
import { useConfirm, useModalDialog } from '../useModalDialog';
import { useSetting } from '@shifting/ui/settings';
import { useMenu } from '@shifting/ui/useMenu';
import { formatMinuteOfDay, MINUTE_OPTIONS } from './model';
import '../css/confirm-dialog.css';

const TIME_OPTIONS = MINUTE_OPTIONS.map(minute => ({ value: String(minute), label: formatMinuteOfDay(minute) }));

export { SaveState, SettingsCard, SettingsRow, Badge, StatusDot, dotTone, Toggle, useSetting } from '@shifting/ui/settings';
export type { Save } from '@shifting/ui/settings';

export type SegmentedOption<T extends string> = { value: T; label: string; disabled?: boolean };

export function Segmented<T extends string>({ value, options, label, size, onChange }: {
  value: T;
  options: SegmentedOption<T>[];
  label: string;
  size?: 'sm';
  /** Hears what showed until then as well, as onSelect of a SelectPill does. */
  onChange: (next: T, shown: T) => unknown;
}) {
  const [shown, change] = useSetting(value, onChange);
  return <SegmentedControl aria-label={label} size={size} options={options} value={shown} onValueChange={change} />;
}

export type PillOption = {
  value: string;
  label: string;
  /** Right-aligned muted text, used for the provider a model comes from. */
  note?: string;
  /** Drawn before the label, such as the provider's logo beside a model. */
  icon?: ReactNode;
  /** Non-selectable, with the reason surfaced as its title. */
  disabled?: boolean;
  disabledReason?: string;
  /** Starts a new labelled block in the menu. */
  group?: string;
  /** What choosing it means, on a line of its own under the label. */
  description?: string;
};

/** A button that says what is chosen, and its list with tick marks. */
export function SelectPill({ value, label, icon, options, ariaLabel, quiet, disabled, wide, align, footer, onSelect }: {
  value: string;
  label: string;
  icon?: ReactNode;
  options: PillOption[];
  ariaLabel: string;
  quiet?: boolean;
  disabled?: boolean;
  wide?: boolean;
  align?: 'left';
  footer?: ReactNode;
  onSelect: (value: string, shown: string) => unknown;
}) {
  const [open, setOpen] = useState(false);
  const [shown, change] = useSetting(value, onSelect);
  // What was just picked goes by its option's words and icon until the caller's own follow.
  const picked = shown === value ? { label, icon } : options.find(option => option.value === shown) ?? { label, icon };
  const listId = useId();
  const menu = useMenu(() => setOpen(false), true);
  // The list hangs from the button, so a button half out of view comes into it first.
  const show = (button: HTMLButtonElement) => { button.scrollIntoView({ block: 'nearest', inline: 'nearest' }); setOpen(true); };

  let lastGroup: string | undefined;
  return (
    <div className="setw-pill-wrap">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        onKeyDown={event => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          show(event.currentTarget);
        }}
        className={`setw-pill${quiet === true ? ' is-quiet' : ''}`}
        aria-label={ariaLabel}
        aria-expanded={open}
        disabled={disabled}
        onClick={event => { if (open) setOpen(false); else show(event.currentTarget); }}
      >
        {picked.icon}
        <span className="setw-pill-label">{picked.label}</span>
        <ChevronDown size={12} color="var(--muted-foreground)" />
      </button>
      {open && (
        <div className={`setw-menu slate-menu${wide === true ? ' is-wide' : ''}${align === 'left' ? ' is-left' : ''}`} data-soft="menu"
          ref={menu} id={listId} role="listbox" aria-label={ariaLabel}>
          {options.map(option => {
            const heading = option.group !== undefined && option.group !== lastGroup
              ? <div className="slate-menu__heading">{option.group}</div>
              : null;
            lastGroup = option.group;
            return (
              <Fragment key={option.value}>
                {heading}
                <button
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={option.value === shown}
                  className="slate-menu__item"
                  disabled={option.disabled}
                  title={option.disabledReason}
                  onClick={() => { change(option.value); setOpen(false); }}
                >
                  {option.icon}
                  <span className="slate-menu__label">{option.label}
                    {option.description !== undefined && <span className="setw-menu-desc">{option.description}</span>}</span>
                  {option.note !== undefined && <span className="slate-menu__note">{option.note}</span>}
                  <span className="slate-menu__check">{option.value === shown && <Check aria-hidden="true" />}</span>
                </button>
              </Fragment>
            );
          })}
          {footer !== undefined && <>
            <hr className="slate-menu__line" />
            <div onClick={() => setOpen(false)} role="presentation">{footer}</div>
          </>}
        </div>
      )}
    </div>
  );
}

export function TimePill({ minute, ariaLabel, disabled, onSelect }: {
  minute: number;
  ariaLabel: string;
  disabled?: boolean;
  onSelect: (minute: number) => unknown;
}) {
  return <SelectPill quiet ariaLabel={ariaLabel} value={String(minute)} label={formatMinuteOfDay(minute)} disabled={disabled}
    options={TIME_OPTIONS} onSelect={value => onSelect(Number(value))} />;
}

/** A name to type over, saved on blur or Enter. An emptied one goes back to the saved one. */
export function NameField({ name, onSave, className = 'setw-input', ...field }: {
  'aria-label': string;
  name: string;
  onSave: (name: string) => unknown;
  className?: string;
  maxLength?: number;
  style?: CSSProperties;
}) {
  const [shown, change] = useSetting(name, onSave);
  const [typed, setTyped] = useState<string | null>(null);
  const save = () => {
    const next = typed?.trim();
    setTyped(null);
    if (next && next !== shown) change(next);
  };
  return <input {...field} className={className} value={typed ?? shown} onChange={event => setTyped(event.target.value)} onBlur={save}
    onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) save(); }} />;
}

/** The card-footer add action shared by Models, Skills and Remotes. */
export function AddAction({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}>
      <Plus size={14} />
      <span>{label}</span>
    </button>
  );
}

/**
 * Modal over the settings window. Escape cancels; the primary action is
 * disabled until the form is answerable, which is what the prototype shows.
 */
export function Dialog({ title, children, confirmLabel, confirmDisabled = false, pending = false, error = null, cancelLabel = 'Cancel', danger, destructive, wide, onConfirm, onCancel }: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  confirmDisabled?: boolean;
  /** What was confirmed is under way. The dialog stays until it is closed, so a failure is told where it was asked. */
  pending?: boolean;
  /** Why it didn't work. */
  error?: string | null;
  /** The second button's words; null leaves only the confirm button, as when a step is done. */
  cancelLabel?: string | null;
  /** The confirm button removes something, as Remove server does. */
  danger?: boolean;
  /** A destructive action for the thing being edited, kept left of Cancel and away from the primary. */
  destructive?: ReactNode;
  /** Room for a form with several fields side by side. */
  wide?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();

  const cancel = useRef<HTMLButtonElement>(null);
  const dialog = useModalDialog(cancel);
  const confirm = useConfirm({ pending, disabled: confirmDisabled, error, onConfirm });

  return (
    <dialog ref={dialog} data-soft="dialog" className={`setw-dialog${wide === true ? ' is-wide' : ''}`} role="dialog" aria-modal="true" aria-busy={pending} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); if (!pending) onCancel(); }} onKeyDown={confirm.onKeyDown}>
        <div className="setw-dialog-head">
          <span id={titleId}>{title}</span>
          <button type="button" className="setw-dialog-close" aria-label="Close" disabled={pending} onClick={onCancel}>
            <X size={16} color="var(--muted-foreground)" />
          </button>
        </div>
        <div className="setw-dialog-body">{children}</div>
        {error !== null && <p className="dialog-error" role="alert">{error}</p>}
        <div className="setw-dialog-foot">
          {destructive !== undefined && <div className="setw-dialog-foot-start">{destructive}</div>}
          {cancelLabel !== null && <Button variant="outline" ref={cancel} type="button" className="setw-btn" disabled={pending} onClick={onCancel}>{cancelLabel}</Button>}
          <Button variant={danger === true ? 'destructive' : 'default'} ref={confirm.button} type="button" className={danger === true ? 'setw-btn is-danger' : 'setw-btn-primary'}
            pending={pending} disabled={confirmDisabled && !pending} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
    </dialog>
  );
}
