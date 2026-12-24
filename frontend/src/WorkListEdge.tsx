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
import { DragEdge } from './DragEdge';

const USUAL = 360, MIN = 240, MAX = 520;
const WIDTH_KEY = 'shifting.work-list-width';

/** The work list's width as last dragged. */
export function readWorkListWidth(): number {
  try {
    const stored = Number(window.localStorage.getItem(WIDTH_KEY));
    return stored >= MIN && stored <= MAX ? stored : USUAL;
  }
  catch { return USUAL; }
}

function saveWorkListWidth(width: number): void {
  try { window.localStorage.setItem(WIDTH_KEY, String(width)); }
  catch { /* the width still holds while Shifting runs */ }
}

/** The edge between the work list and the page. While the list is hidden it stays, out of sight, so the drag that put the list away can bring it back. */
export function WorkListEdge({ width, hidden, onWidth, onHide }: { width: number; hidden: boolean; onWidth: (width: number) => void; onHide: (hide: boolean) => void }) {
  return <DragEdge label="Resize the work list" className={`beside-edge is-list${hidden ? ' is-hidden' : ''}`} column="left" width={width} min={MIN} max={MAX} usual={USUAL}
    onWidth={onWidth} onDone={saveWorkListWidth} onAway={onHide} />;
}
