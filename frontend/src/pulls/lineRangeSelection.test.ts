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
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  draggedLineSelection,
  inlineReviewComment,
  nextLineSelection,
  NO_RANGE_SELECTION,
  rangeHeading,
  rangeSelectionReducer,
  type RangeSelection,
  type RangeSelectionAction,
} from './lineRangeSelection';

const run = (actions: RangeSelectionAction[], state: RangeSelection = NO_RANGE_SELECTION) =>
  actions.reduce(rangeSelectionReducer, state);
const right = (line: number): RangeSelectionAction => ({ type: 'drag', oldLine: null, newLine: line });

describe('line range selection', () => {
  it('selects a consecutive range on one side of the diff', () => {
    const first = nextLineSelection(null, 'LEFT', 48, false);

    expect(nextLineSelection(first, 'LEFT', 59, true)).toEqual({ side: 'LEFT', start: 48, end: 59 });
    expect(nextLineSelection(first, 'RIGHT', 60, true)).toEqual({ side: 'RIGHT', start: 60, end: 60 });
  });

  it('keeps extending a drag from anywhere on each diff row', () => {
    const anchor = { side: 'LEFT' as const, line: 48, oldLine: 48, newLine: 48 };

    expect(draggedLineSelection(anchor, 59, null)).toEqual({ side: 'LEFT', start: 48, end: 59 });
    expect(draggedLineSelection({ ...anchor, newLine: null }, null, 60)).toBeNull();
  });

  it('continues a downward drag from context into added lines', () => {
    const anchor = { side: 'LEFT' as const, line: 303, oldLine: 303, newLine: 303 };

    expect(draggedLineSelection(anchor, null, 316)).toEqual({ side: 'RIGHT', start: 303, end: 316 });
    expect(draggedLineSelection({ ...anchor, oldLine: 303, newLine: null }, null, 316)).toBeNull();
  });

  it('drags on one side past the other side’s rows', () => {
    const anchor = { side: 'RIGHT' as const, line: 144, oldLine: null as number | null, newLine: 144 };

    expect(draggedLineSelection(anchor, 144, null)).toBeNull();
    expect(draggedLineSelection(anchor, null, 147)).toEqual({ side: 'RIGHT', start: 144, end: 147 });
  });

  it('keeps a dragged selection and ends the drag on finish', () => {
    const dragging = run([
      { type: 'start', side: 'RIGHT', line: 3, extend: false, oldLine: 3, newLine: 3 },
      { type: 'drag', oldLine: 4, newLine: 5 },
    ]);
    expect(dragging).toEqual({
      selection: { side: 'RIGHT', start: 3, end: 5 },
      anchor: { side: 'RIGHT', line: 3, oldLine: 3, newLine: 3 },
    });

    expect(rangeSelectionReducer(dragging, { type: 'finish' })).toEqual({ selection: dragging.selection, anchor: null });
  });

  it('returns the same state when a drag changes nothing', () => {
    const idle = run([{ type: 'select', side: 'RIGHT', line: 3, extend: false }]);
    expect(rangeSelectionReducer(idle, right(5))).toBe(idle);
    expect(rangeSelectionReducer(idle, { type: 'finish' })).toBe(idle);

    const dragging = run([{ type: 'start', side: 'RIGHT', line: 3, extend: false, oldLine: null, newLine: 3 }, right(5)]);
    expect(rangeSelectionReducer(dragging, right(5))).toBe(dragging);
    expect(rangeSelectionReducer(dragging, { type: 'drag', oldLine: 4, newLine: null })).toBe(dragging);
  });

  it('moves the anchor to the new side when a drag leaves context for added lines', () => {
    const migrated = run([
      { type: 'start', side: 'LEFT', line: 303, extend: false, oldLine: 303, newLine: 303 },
      { type: 'drag', oldLine: null, newLine: 316 },
    ]);
    expect(migrated.selection).toEqual({ side: 'RIGHT', start: 303, end: 316 });
    expect(migrated.anchor).toEqual({ side: 'RIGHT', line: 303, oldLine: 303, newLine: 303 });

    expect(rangeSelectionReducer(migrated, { type: 'drag', oldLine: null, newLine: 318 }).selection)
      .toEqual({ side: 'RIGHT', start: 303, end: 318 });
  });

  it('extends a keyboard selection to the union without starting a drag', () => {
    const state = run([
      { type: 'select', side: 'LEFT', line: 10, extend: false },
      { type: 'select', side: 'LEFT', line: 14, extend: true },
      { type: 'select', side: 'LEFT', line: 12, extend: true },
    ]);

    expect(state).toEqual({ selection: { side: 'LEFT', start: 10, end: 14 }, anchor: null });
  });

  it('clears the selection and any drag', () => {
    const dragging = run([{ type: 'start', side: 'RIGHT', line: 3, extend: false, oldLine: null, newLine: 3 }]);

    expect(rangeSelectionReducer(dragging, { type: 'clear' })).toBe(NO_RANGE_SELECTION);
  });

  it('selects upward when a drag starts below its end', () => {
    const state = run([{ type: 'start', side: 'RIGHT', line: 20, extend: false, oldLine: null, newLine: 20 }, right(12)]);

    expect(state.selection).toEqual({ side: 'RIGHT', start: 12, end: 20 });
  });

  it('drags a Shift-press from the far end of the existing range', () => {
    const existing = run([{ type: 'select', side: 'RIGHT', line: 10, extend: false }, { type: 'select', side: 'RIGHT', line: 14, extend: true }]);
    const shift = (line: number): RangeSelectionAction => ({ type: 'start', side: 'RIGHT', line, extend: true, oldLine: null, newLine: line });

    const below = rangeSelectionReducer(existing, shift(20));
    expect(below.selection).toMatchObject({ start: 10, end: 20 });
    expect(rangeSelectionReducer(below, right(16)).selection).toMatchObject({ start: 10, end: 16 });
    expect(rangeSelectionReducer(below, { type: 'finish' }).selection).toMatchObject({ start: 10, end: 20 });

    const above = rangeSelectionReducer(existing, shift(5));
    expect(above.selection).toMatchObject({ start: 5, end: 14 });
    expect(rangeSelectionReducer(above, right(8)).selection).toMatchObject({ start: 8, end: 14 });

    expect(run([shift(13), right(12)], existing).selection).toMatchObject({ start: 10, end: 12 });

    const otherSide = run([{ type: 'start', side: 'LEFT', line: 20, extend: true, oldLine: 20, newLine: null }, { type: 'drag', oldLine: 22, newLine: null }], existing);
    expect(otherSide.selection).toEqual({ side: 'LEFT', start: 20, end: 22 });
  });

  it('names one line, a range and the old side', () => {
    expect(rangeHeading({ side: 'RIGHT', start: 10, end: 10 })).toBe('Add a comment on line R10');
    expect(rangeHeading({ side: 'RIGHT', start: 10, end: 14 })).toBe('Add a comment on lines R10 to R14');
    expect(rangeHeading({ side: 'LEFT', start: 2, end: 3 })).toBe('Add a comment on lines L2 to L3');
  });

  it('builds the inline review comment for a line or a range', () => {
    expect(inlineReviewComment('a.ts', '  \n', { side: 'RIGHT', start: 1, end: 1 }, 'abc')).toBeNull();
    expect(inlineReviewComment('a.ts', ' Why? ', { side: 'RIGHT', start: 4, end: 4 }, null)).toEqual({
      path: 'a.ts', body: 'Why?', line: 4, side: 'RIGHT', startLine: null, startSide: null, commitId: null,
    });
    expect(inlineReviewComment('a.ts', 'Why?', { side: 'LEFT', start: 2, end: 3 }, 'abc')).toEqual({
      path: 'a.ts', body: 'Why?', line: 3, side: 'LEFT', startLine: 2, startSide: 'LEFT', commitId: 'abc',
    });
  });

  it('paints selected diff rows and Tears of time lines with the shared selection token', () => {
    const css = (name: string) => readFileSync(resolve(process.cwd(), `src/css/${name}`), 'utf8');

    expect(css('tokens.css')).toContain('--diff-selected: var(--warning-subtle);');
    expect(css('pulls.css')).toMatch(/\.pull-diff-code tr\.is-selected \.is-source \{[^}]*background: var\(--diff-selected\)/);
    expect(css('code-tests.css')).toMatch(/\.ct-snapshot__line\.is-selected \{[^}]*background: var\(--diff-selected\)/);
    expect(css('code-tests.css')).toMatch(/\.ct-snapshot__line\.is-selected \.ct-snapshot__number \{[^}]*background: var\(--diff-selected\)/);
  });
});
