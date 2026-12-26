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
import { giveTo, pressedAway, spendKey } from '@shifting/ui/usePopoverDismiss';
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { toastsIn } from './Toast';

/** Whether a field takes words now, which a choice, a file and one that is off or only shows something don't. */
const takesWords = (field: Element): boolean => field.matches('input:read-write, textarea:read-write');

/** The first field a dialog shows, when it asks for words. A choice that is made already is passed over; one still open, or a list, is where it begins. */
function firstWords(dialog: HTMLElement): HTMLElement | undefined {
  const first = [...dialog.querySelectorAll<HTMLElement>('input, textarea, select, [role="radiogroup"]:not(:has([aria-checked="true"]))')].find(field => field.checkVisibility());
  return first !== undefined && takesWords(first) ? first : undefined;
}

/**
 * Opens a dialog over the window, with the keyboard in the field it asks for first, else on `start`, else where the browser puts it, and gives
 * the keyboard back to what opened it. `open` keeps one closed while something else lies over it; back from there, the keyboard is where it was.
 */
export function useModalDialog(start?: RefObject<HTMLElement | null>, open = true) {
  const dialogRef = useRef<HTMLDialogElement>(null), opener = useRef<Element | null>(null), left = useRef<HTMLElement | null>(null), toastsOut = useRef(() => {});
  // Before the dialog is taken off the page, or the toasts would go with it.
  useLayoutEffect(() => () => toastsOut.current(), []);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || dialog === null) return undefined;
    // Back from under something else, it is still the same part that opened it.
    const again = opener.current !== null;
    opener.current ??= document.activeElement;
    // One in another opens after it when both come back, or it would lie under it.
    const outer = dialog.parentElement?.closest('dialog');
    if (outer?.open === false) outer.showModal();
    dialog.showModal();
    // It comes and goes under the hand, so the second press of a double click would answer it, or reach what stands under it once it is gone.
    pressedAway();
    toastsOut.current = toastsIn(dialog);
    const words = firstWords(dialog);
    (left.current?.isConnected ? left.current : words ?? start?.current)?.focus();
    // What is there already is replaced by typing, and several lines are written on from their end. Back from under something else, both are as they were.
    if (!again && words instanceof HTMLInputElement) words.select();
    else if (!again && words instanceof HTMLTextAreaElement) words.setSelectionRange(words.value.length, words.value.length);
    // Its owner alone takes a dialog away. On an Escape soon after another the browser would, whatever the owner answers, so just then it may not.
    // Held down, it answers this dialog alone, not the card behind it too. Heard first, since the owner may take the dialog away at once.
    const closedBy = dialog.getAttribute('closedby');
    const keep = () => {
      spendKey();
      dialog.setAttribute('closedby', 'none');
      setTimeout(() => { if (closedBy === null) dialog.removeAttribute('closedby'); else dialog.setAttribute('closedby', closedBy); });
    };
    dialog.addEventListener('cancel', keep, true);
    return () => {
      dialog.removeEventListener('cancel', keep, true);
      toastsOut.current();
      left.current = document.activeElement instanceof HTMLElement && dialog.contains(document.activeElement) ? document.activeElement : null;
      dialog.close();
      pressedAway();
      if (opener.current instanceof HTMLElement && opener.current.isConnected) giveTo(opener.current, dialog);
    };
  }, [start, open]);
  return dialogRef;
}

/**
 * What a dialog that does one thing shares, whatever it looks like: Return in a field confirms, ⌘Return in one of several lines, and not twice.
 * A field nobody wrote in confirms nothing that is `destructive`: the dialog opened with the keyboard there.
 * After a failure the keyboard is on the confirm button, unless it still is in a field, since the fields are off while the dialog waits.
 */
export function useConfirm({ pending, disabled, destructive = false, error, onConfirm }: { pending: boolean; disabled: boolean; destructive?: boolean; error: string | null; onConfirm: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (error !== null && (document.activeElement === document.body || document.activeElement === button.current?.closest('dialog'))) button.current?.focus(); }, [error]);
  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    const field = event.target as HTMLInputElement | HTMLTextAreaElement;
    // A field in a form of its own, or in a dialog over this one, has its own Return. The one that opened the dialog may still be down.
    if (event.key !== 'Enter' || event.repeat || event.defaultPrevented || event.nativeEvent.isComposing || pending || disabled
      || !takesWords(field) || field.closest('form, dialog') !== event.currentTarget || field instanceof HTMLTextAreaElement && !event.metaKey
      || destructive && field.value.trim() === '') return;
    event.preventDefault();
    onConfirm();
  };
  return { button, onKeyDown };
}
