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
import { useId, useRef, type ReactNode } from 'react';
import { useConfirm, useModalDialog } from './useModalDialog';
import './css/confirm-dialog.css';

interface ConfirmDialogProps {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  extraAction?: ReactNode;
  cancelLabel?: string;
  /** What was confirmed is under way. The dialog stays until it is closed, so a failure is told where it was asked. */
  pending?: boolean;
  confirmDisabled?: boolean;
  destructive?: boolean;
  /** Why it didn't work. */
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Asks before something is done. It starts in the field it asks for, else on Cancel. */
export function ConfirmDialog({ title, children, extraAction, confirmLabel, cancelLabel = 'Cancel', pending = false, confirmDisabled = false, destructive = false, error = null, onConfirm, onCancel }: ConfirmDialogProps) {
  const cancel = useRef<HTMLButtonElement>(null);
  const dialog = useModalDialog(cancel);
  const confirm = useConfirm({ pending, disabled: confirmDisabled, destructive, error, onConfirm });
  const id = useId();

  return (
    <dialog
      ref={dialog}
      data-soft="dialog"
      className="sh-confirm-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      aria-modal="true"
      aria-busy={pending}
      onCancel={(event) => {
        // React hands a dialog's cancel to its ancestors; a confirm inside another dialog must not close that one too.
        event.preventDefault();
        event.stopPropagation();
        if (!pending) onCancel();
      }}
      onKeyDown={(event) => { event.stopPropagation(); confirm.onKeyDown(event); }}
    >
      <h2 id={`${id}-title`} className="sh-confirm-dialog__title">{title}</h2>
      <div id={`${id}-body`} className="sh-confirm-dialog__body">{children}</div>
      {error !== null && <p className="dialog-error" role="alert">{error}</p>}
      <div className="sh-confirm-dialog__actions">
        {extraAction}
        <Button variant="outline" size="sm" ref={cancel} type="button" className="sh-button" disabled={pending} onClick={onCancel}>{cancelLabel}</Button>
        <Button variant={destructive ? 'destructive' : 'default'} size="sm" ref={confirm.button} type="button" className={`sh-button ${destructive ? 'sh-confirm-dialog__confirm is-destructive' : 'sh-button--primary'}`}
          pending={pending} disabled={confirmDisabled && !pending} onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </dialog>
  );
}
