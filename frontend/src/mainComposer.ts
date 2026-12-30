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
import { spendKey } from '@shifting/ui/usePopoverDismiss';

/** What lies over the page and has the keys to itself. A card is not one: it is a page with a composer of its own. */
const OVER = 'dialog:modal, [aria-modal="true"], .agt-overview';
const shown = (element: Element) => element.checkVisibility({ visibilityProperty: true });

/**
 * Where to write from `from`: in the pane it is in, else in the first box of the page in front. A page says with `data-main-composer` which part
 * of it holds that box.
 */
function mainComposer(from: Element): HTMLTextAreaElement | HTMLInputElement | null {
  const front = [...document.querySelectorAll(OVER)].findLast(each => shown(each) && !each.closest('[inert]')) ?? document.body;
  for (let at: Element | null = front.contains(from) ? from : front; at !== null && front.contains(at); at = at.parentElement) {
    const field = [...at.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('[data-main-composer] textarea:enabled, input[data-main-composer]:enabled')]
      .find(each => shown(each) && each.closest('[inert]') === null);
    if (field !== undefined) return field;
  }
  return null;
}

/** I goes to the page's main composer, from anywhere on the page where no letters are typed. */
export function watchMainComposer(): () => void {
  const hear = (event: KeyboardEvent) => {
    if (event.key.toLowerCase() !== 'i' || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || event.repeat || event.isComposing || event.defaultPrevented) return;
    const from = event.target instanceof Element ? event.target : document.body;
    if (from.matches(':read-write') || from.closest('select, .cm-editor, .xterm') !== null) return;
    const field = mainComposer(from);
    if (field === null) return;
    event.preventDefault();
    // Held down, it types nothing into the box it led to.
    spendKey();
    field.focus({ preventScroll: true });
    if (field instanceof HTMLInputElement) {
      field.select();
      return;
    }
    field.setSelectionRange(field.value.length, field.value.length);
    // The whole of it, so its buttons are in sight too.
    field.closest('[data-main-composer]')?.scrollIntoView({ block: 'nearest' });
  };
  window.addEventListener('keydown', hear);
  return () => window.removeEventListener('keydown', hear);
}
