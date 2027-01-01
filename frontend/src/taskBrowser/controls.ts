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

type Control = { element: HTMLElement; label: string; href?: string };
type Observation = { id: string; url: string; focus: Element | null; controls: Map<string, Control> };
type Operation = 'snapshot' | 'click' | 'type' | 'select' | 'press' | 'scroll';
type Result = { error: string } | { snapshot: string } | { x: number; y: number };

/** Runs in an isolated world of the main frame. Keep the function self-contained. Only it holds the observed DOM nodes. */
export function inspect(origin: string, id: string, operation: Operation, target?: string): Result {
  const world = globalThis as typeof globalThis & { observation?: Observation };
  const stale = { error: 'The page changed. Take a new snapshot before acting.' };
  if (location.protocol !== 'http:' || location.origin !== origin || !document.body) return stale;
  const visible = (node: HTMLElement) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && node.getClientRects().length > 0;
  if (Array.from(document.querySelectorAll<HTMLElement>('input[type=password]')).some(visible)) {
    return { error: 'The page asks for a password. Let the person take over.' };
  }

  const forbidden = 'input[type=password],input[type=file],input[autocomplete*="password" i],input[autocomplete="one-time-code" i],input[name*="password" i],iframe';
  const selector = 'button, a[href], input, textarea, select, summary, [tabindex], [contenteditable=true], [role=button], [role=link], '
    + '[role=checkbox], [role=radio], [role=menuitem], [role=option], [role=tab], [role=switch], [role=combobox]';
  const blocked = (node: Element) => {
    const link = node.closest('a[href]');
    return node.matches(forbidden) || node.closest('[inert], [aria-hidden=true]') !== null ||
      (link !== null && (!(link instanceof HTMLAnchorElement) || link.hasAttribute('download') || link.protocol !== 'http:' ||
        link.origin !== origin || !!link.username || !!link.password || !!link.target && link.target !== '_self'));
  };
  const field = (node: Element) => node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement;
  const label = (node: HTMLElement) => {
    const labelled = node.getAttribute('aria-labelledby')?.split(/\s+/).map(name => document.getElementById(name)?.innerText).join(' ');
    const native = field(node) || node instanceof HTMLSelectElement ? node.labels?.[0]?.innerText : node.innerText;
    const caption = labelled || node.getAttribute('aria-label') || native || node.getAttribute('placeholder') || node.title || node.getAttribute('name') || node.id;
    return caption.trim().replace(/\s+/g, ' ').slice(0, 120);
  };
  const point = (node: HTMLElement) => {
    const box = node.getBoundingClientRect();
    const x = Math.floor((Math.max(0, box.left) + Math.min(innerWidth, box.right)) / 2);
    const y = Math.floor((Math.max(0, box.top) + Math.min(innerHeight, box.bottom)) / 2);
    const hit = document.elementFromPoint(x, y);
    return hit?.closest(selector) === node ? { x, y } : null;
  };

  if (operation === 'snapshot') {
    const controls = new Map<string, Control>();
    world.observation = { id, url: location.href, focus: document.activeElement, controls };
    const rows = [];
    let length = 0;
    for (const node of document.querySelectorAll<HTMLElement>(selector)) {
      if (!(node instanceof HTMLElement)) continue;
      if (blocked(node) || !visible(node) || !point(node)) continue;
      const name = label(node);
      const ref = id + '-' + (controls.size + 1);
      const input = node instanceof HTMLInputElement;
      const row = {
        target: ref, role: (node.getAttribute('role') || (input ? node.type : node.localName)).slice(0, 32), name,
        focused: node === document.activeElement || undefined, disabled: node.matches(':disabled, [aria-disabled=true]') || undefined,
        checked: input && ['checkbox', 'radio'].includes(node.type) ? node.checked : node.getAttribute('aria-checked') ?? undefined,
        expanded: node.getAttribute('aria-expanded') ?? undefined,
        value: field(node) || node instanceof HTMLSelectElement ? node.value.slice(0, 120) : undefined,
      };
      if ((length += JSON.stringify(row).length + 1) > 6000) break;
      controls.set(ref, { element: node, label: name, href: node.closest('a')?.href });
      rows.push(row);
    }
    // A scroll should reveal new text even when the document is much longer than a tool reply.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let text = '';
    for (let node = walker.nextNode(); node && text.length < 3500; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!node.nodeValue?.trim() || !parent || parent.closest('textarea, script, style') || !visible(parent)) continue;
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth) text += ' ' + node.nodeValue.trim().slice(0, 3500 - text.length);
    }
    const page = { path: location.pathname.slice(0, 320), title: document.title.slice(0, 160), scrollY, height: document.documentElement.scrollHeight,
      controls: rows, text: text.trim() };
    while (JSON.stringify(page).length > 12_000) page.text = page.text.slice(0, Math.floor(page.text.length / 2));
    return { snapshot: JSON.stringify(page) };
  }

  const previous = world.observation;
  if (previous?.id !== id || previous.url !== location.href) return stale;
  if (operation === 'scroll' || operation === 'press') {
    if (operation === 'press' && (previous.focus !== document.activeElement || !previous.focus || blocked(previous.focus))) return stale;
    return { x: Math.floor(innerWidth / 2), y: Math.floor(innerHeight / 2) };
  }
  const entry = previous.controls.get(target ?? '');
  if (!entry) return stale;
  const node = entry.element;
  if (!node.isConnected || blocked(node) || !visible(node) || label(node) !== entry.label || node.closest('a')?.href !== entry.href) return stale;
  const at = point(node);
  if (!at || node.matches(':disabled, [aria-disabled=true]')) return { error: 'That control is disabled or covered. Take a new snapshot.' };
  if (operation !== 'click') {
    if (!field(node) || node.readOnly || !['text', 'textarea', 'email', 'tel', 'search', 'url', 'number'].includes(node.type)) {
      return { error: 'Choose an editable text field.' };
    }
    if (operation === 'select') {
      if (document.activeElement !== node) return stale;
      node.select();
      if (document.activeElement !== node) return stale;
    }
  }
  if (operation !== 'select') node.animate([{ outline: '3px solid Highlight' }, { outline: '3px solid transparent' }], 600);
  return at;
}
