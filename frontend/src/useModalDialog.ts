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
import { useEffect, useRef, type RefObject } from 'react';

/** Whether a field takes words now, which a choice, a file and one that is off or only shows something don't. */
const takesWords = (field: Element): boolean => field.matches('input:read-write, textarea:read-write');

/** The first field a dialog shows, when it asks for words. A choice that is made already is passed over; one still open, or a list, is where it begins. */
function firstWords(dialog: HTMLElement): HTMLElement | undefined {
  const first = [...dialog.querySelectorAll<HTMLElement>('input, textarea, select, [role="radiogroup"]:not(:has([aria-checked="true"]))')].find(field => field.checkVisibility());
  return first !== undefined && takesWords(first) ? first : undefined;
}

/**
 * Opens a dialog over the window, with the keyboard in the field it asks for first, else on `start`, else where the browser puts it, and gives
 * the keyboard back to what opened it. `open` keeps one closed while something else lies over it.
 */
export function useModalDialog(start?: RefObject<HTMLElement | null>, open = true) {
  const dialogRef = useRef<HTMLDialogElement>(null), opener = useRef<Element | null>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || dialog === null) return undefined;
    // Back from under something else, it is still the same part that opened it.
    opener.current ??= document.activeElement;
    // One in another opens after it when both come back, or it would lie under it.
    const outer = dialog.parentElement?.closest('dialog');
    if (outer?.open === false) outer.showModal();
    dialog.showModal();
    const words = firstWords(dialog);
    (words ?? start?.current)?.focus();
    // What is there already is replaced by typing.
    if (words instanceof HTMLInputElement) words.select();
    return () => {
      dialog.close();
      if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus();
    };
  }, [start, open]);
  return dialogRef;
}
