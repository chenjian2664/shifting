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
/** Where a setting's name can stand on its page, the settings themselves before the headings over them. */
const NAMES = ['.setw-row-title, .setw-row-label', '.setw-section-title, h2.setw-section, .rs-chead h2, h1'];
/** How long a page may still be reading before another place will do, and before there is none. */
const PATIENCE_MS = 600, LONGEST_MS = 3_000;
/** As long as the light in settings-window.css. */
const LIT_MS = 2_000;

const plain = (text: string | null) => (text ?? '').trim().toLowerCase().replaceAll('’', "'");

let latest = 0;

/** Keeps the row in the middle while what stands over it is still being read, until the person moves the page. */
function hold(row: HTMLElement): void {
  const mine = latest, until = performance.now() + 1_200, moved = new AbortController();
  for (const each of ['wheel', 'pointerdown', 'keydown']) window.addEventListener(each, () => moved.abort(), { capture: true, passive: true, signal: moved.signal });
  const keep = () => {
    if (moved.signal.aborted || mine !== latest || !row.isConnected || performance.now() > until) { moved.abort(); return; }
    row.scrollIntoView({ block: 'center' });
    requestAnimationFrame(keep);
  };
  keep();
}

/** The setting or heading on the open page whose words begin with `name`. */
function placeOf(name: string): HTMLElement | undefined {
  const page = document.querySelector('.app-content');
  for (const kind of NAMES) {
    const found = [...page?.querySelectorAll<HTMLElement>(kind) ?? []].find(each => each.checkVisibility() && plain(each.textContent).startsWith(plain(name)));
    if (found !== undefined) return found.closest<HTMLElement>('.setw-row') ?? found.closest<HTMLElement>('.setw-section') ?? found;
  }
  return undefined;
}

/**
 * Brings a setting of the page that just opened into the middle and lights it for a moment. The page may still be reading; a setting that is not
 * drawn, since what it belongs to is off, then gives way to the next of `names`.
 */
export function landOn(names: readonly string[]): void {
  const mine = ++latest, began = performance.now();
  const look = () => {
    if (mine !== latest) return;
    const waited = performance.now() - began;
    const row = (waited > PATIENCE_MS ? names : names.slice(0, 1)).map(placeOf).find(place => place !== undefined);
    if (row === undefined) { if (waited < LONGEST_MS) setTimeout(look, 50); return; }
    hold(row);
    // Only one is lit at a time.
    document.querySelectorAll<HTMLElement>('[data-landed]').forEach(each => { delete each.dataset.landed; });
    row.dataset.landed = '';
    setTimeout(() => { delete row.dataset.landed; }, LIT_MS);
  };
  // Not before the page of the last press is gone.
  setTimeout(look);
}
