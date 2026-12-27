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
import { errorMessage } from '../errorMessage';

/**
 * Renderer-side helpers shared by the *Browser.tsx fixtures.
 *
 * These run inside the packaged page, so nothing here may touch node or electron — browserFixture.ts
 * is the node half and cannot hold them.
 */

/**
 * Two frames, which is when React has committed and the browser has painted, then one message turn: a busy renderer
 * runs late frames back to back ahead of the message-channel tasks that carry React's scheduled renders, and a
 * message posted now runs after those. Fixtures may stub setTimeout, so this does not use it.
 */
export const settle = async (): Promise<void> => {
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  await new Promise<void>(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
    channel.port2.postMessage(null);
  });
};

/** Advance one application delay while rendering and unrelated timers keep running normally. */
export function controlTimers(delayMs: number) {
  const originalSet = window.setTimeout;
  const originalClear = window.clearTimeout;
  let id = 1_000_000;
  const timers = new Map<number, () => void>();
  window.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]): number => {
    if (delay !== delayMs || typeof handler !== 'function') return originalSet(handler, delay, ...args);
    const key = ++id;
    timers.set(key, () => handler(...args));
    return key;
  }) as typeof window.setTimeout;
  window.clearTimeout = key => { if (typeof key === 'number' && timers.delete(key)) return; originalClear(key); };
  return {
    tick: () => { const due = [...timers.values()]; timers.clear(); due.forEach(run => run()); return due.length; },
    restore: () => { window.setTimeout = originalSet; window.clearTimeout = originalClear; timers.clear(); },
  };
}

/** The fixture window is hidden, which pauses the shared reads and polls; on screen the page is visible. Gives back the real values. */
export function showPage(): () => void {
  const saved = (['hidden', 'visibilityState'] as const).map(name => [name, Object.getOwnPropertyDescriptor(Document.prototype, name)] as const);
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => false });
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'visible' });
  return () => saved.forEach(([name, descriptor]) => { if (descriptor !== undefined) Object.defineProperty(Document.prototype, name, descriptor); });
}

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const clock = performance.now.bind(performance);
/** Settles until the condition holds: a load that chains requests and effects can outlast one settle on a slow machine. A fast screen draws its frames in half the time, so it waits by the clock too. */
export async function until(condition: () => boolean, message: string): Promise<void> {
  const patient = clock() + 4_000;
  for (let frame = 0; (frame < 120 || clock() < patient) && !condition(); frame++) await settle();
  assert(condition(), message);
}

/** A key that does nothing itself. The Return after it is not the second press of a double one, which means what stood there before. */
export function otherKey(at: Element = document.body): void {
  at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Unidentified', bubbles: true }));
}

/** Sets a controlled textarea or input the way a user would, so React sees the change, and a key was pressed. */
export function changeInput(input: HTMLTextAreaElement | HTMLInputElement, value: string): void {
  otherKey(input);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Has the browser put `text` into a box, or take out what is chosen there. ⌘Z works on nothing but typing here, so that is what it does, and the box hears what else it was. */
export function browserDoes(box: HTMLTextAreaElement | HTMLInputElement, inputType: string, text?: string): void {
  const hush = (event: Event) => event.stopImmediatePropagation();
  window.addEventListener('input', hush, true);
  try { document.execCommand(text === undefined ? 'delete' : 'insertText', false, text); }
  finally { window.removeEventListener('input', hush, true); }
  box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data: text ?? null }));
}

/** Pastes `text` into a box as a person does. What the box does not put in itself, the browser does, once the page has drawn what came of the event. */
export async function putIn(box: HTMLTextAreaElement | HTMLInputElement, text: string): Promise<void> {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', text);
  box.focus();
  const left = box.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  await settle();
  if (left && !box.readOnly) browserDoes(box, 'insertFromPaste', text);
  await settle();
}

/** Copies or cuts what is chosen in a box, and tells what the clipboard then has. */
export async function takeOut(box: HTMLTextAreaElement | HTMLInputElement, by: 'copy' | 'cut'): Promise<string> {
  const clipboardData = new DataTransfer(), text = box.value.slice(box.selectionStart ?? 0, box.selectionEnd ?? 0);
  box.focus();
  const left = box.dispatchEvent(new ClipboardEvent(by, { bubbles: true, cancelable: true, clipboardData }));
  if (left && by === 'cut') browserDoes(box, 'deleteByCut');
  await settle();
  return left ? text : clipboardData.getData('text/plain');
}

/** Main's part in a pasted picture: `gone` lists the drafts it was told to let go of. */
export const pictureDrafts = (gone: string[] = []) => ({
  pasteAgentDraftAttachments: async () => [{ id: 'shot', name: 'pasted-image.png', mediaType: 'image/png', bytes: new Uint8Array([1]) }],
  discardAgentDraftAttachments: async (ids: string[]) => { gone.push(...ids); },
});
export const SHOT = { id: 'shot', title: 'pasted-image.png' };
/** The chips of the files that wait with a box's words. */
export const waitingFiles = (box: ParentNode): number => box.querySelectorAll('[aria-label="Leave out pasted-image.png"]').length;

/** ⌘V with a picture on the clipboard and no words, such as a screenshot. */
export function pastePicture(input: HTMLTextAreaElement): void {
  const clipboardData = new DataTransfer();
  clipboardData.items.add(new File([new Uint8Array([1])], 'image.png', { type: 'image/png' }));
  input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
}

export function element<T extends Element = HTMLElement>(selector: string, root: ParentNode = document, message = `Missing ${selector}`): T {
  const found = root.querySelector<T>(selector);
  assert(found !== null, message);
  return found;
}

export function button(label: string, root: ParentNode = document, message = `Missing button: ${label}`): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find(candidate => candidate.textContent?.trim() === label || candidate.getAttribute('aria-label') === label);
  assert(found !== undefined, message);
  return found;
}

/** A task chip's task name, which its label gives after the task's part ("Dev · Fix the parser · Running"). */
export function workChipName(chip: Element): string {
  return chip.getAttribute('aria-label')?.split(' · ')[1] ?? '';
}

/** A work-list row by its title: an item's, or a task chip's by its task's name. */
export function workRow(title: string, root: ParentNode = document, message = `Missing work row: ${title}`): HTMLElement {
  const found = [...root.querySelectorAll<HTMLElement>('.slate-witem-main, .slate-wchip')]
    .find(row => (row.classList.contains('slate-wchip') ? workChipName(row) : row.querySelector('.slate-witem-text')?.textContent) === title);
  assert(found !== undefined, message);
  return found;
}

/** The work list, or Settings' own in its place; null while it is hidden, also on its way out. */
export const workList = (): HTMLElement | null => document.querySelector<HTMLElement>('.app-shell > :not([inert]) > .app-sidebar');

/** Waits for the work list to have slid away or back, so the page is measured where it stays. */
export async function workListArrived(): Promise<void> {
  await settle();
  await until(() => document.querySelector('.browser-workspace[data-sliding]') === null, 'The work list has slid');
}

export function textButton(label: string, root: ParentNode = document, message = `Missing ${label} button`): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find(candidate => candidate.textContent === label);
  assert(found !== undefined, message);
  return found;
}

/** Takes back what waits. For its first 0.4 seconds Undo is still the second press of a double click, so the clock is past that. */
export async function takeBack(undo: HTMLButtonElement | null | undefined): Promise<void> {
  assert(undo != null, 'Something waits, with Undo');
  const clock = Date.now;
  Date.now = () => clock() + 400;
  try { undo.click(); }
  finally { Date.now = clock; }
  await settle();
  otherKey();
}

/** Runs in order and records each failure without preventing the next scenario from exercising its own setup. */
export async function runScenarios(
  scenarios: readonly (readonly [string, () => unknown])[],
  afterEach?: () => void | Promise<void>,
): Promise<{ name: string; error?: string }[]> {
  const results: { name: string; error?: string }[] = [];
  for (const [name, run] of scenarios) {
    try { await run(); results.push({ name }); }
    catch (error) { results.push({ name, error: errorMessage(error) }); }
    const cleanup = afterEach?.();
    if (cleanup) await cleanup;
  }
  return results;
}

/** Opens the menu of the pull request's header, or of its task's bar, and finds a choice in it. */
export async function headerChoice(label: string, root: ParentNode = document): Promise<HTMLButtonElement> {
  const heads = [...root.querySelectorAll<HTMLElement>('.work-head, .task-bar')].filter(candidate => candidate.offsetHeight > 0);
  assert(heads.length > 0, 'The page has no header');
  const choice = () => [...document.querySelectorAll<HTMLButtonElement>('.atn-menu:not([data-leaving]) .slate-menu__item')].find(item => item.querySelector('.slate-menu__label')?.textContent === label);
  for (const head of heads) {
    if (choice() !== undefined) break;
    closeMenu();
    await settle();
    head.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.click();
    await settle();
  }
  const found = choice();
  assert(found !== undefined, `The header's menu offers ${label}`);
  return found;
}

/** Takes a choice from the … menu that has this name, such as "More for wiki.example.com". */
export async function choose(label: string, menu: string, root: ParentNode = document): Promise<void> {
  button(menu, root).click();
  await settle();
  const choice = [...document.querySelectorAll<HTMLElement>('[role="menu"]:not([data-leaving]) [role^="menuitem"]')].find(item => item.textContent?.trim() === label);
  assert(choice !== undefined, `${menu} offers no ${label}`);
  choice.click();
  await settle();
}

/** Presses a button as a person does, which gives it the keyboard; a menu opened with a key has its first or its chosen row lit. */
export function press(target: HTMLElement, by: 'pointer' | 'keys' = 'pointer'): void {
  document.documentElement.dataset.by = by;
  target.focus();
  target.click();
}

/** Waits for a menu or a popover to have arrived, so it is measured where it stays. */
export const arrived = async (box: Element): Promise<void> => { await Promise.allSettled(box.getAnimations().map(each => each.finished)); };

/** Closes a menu by pressing outside it. */
export const closeMenu = (): void => { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); };
