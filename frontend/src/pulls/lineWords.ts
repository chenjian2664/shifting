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
import { useCallback, useMemo, useRef, useState } from 'react';
import { parseUnifiedDiff, type DiffRow } from '../diffParse';
import { NO_RANGE_SELECTION, rangeSelectionReducer, type LineSelection, type RangeSelection, type RangeSelectionAction } from './lineRangeSelection';
import { useReviewDraft, type DraftStorage } from './ReviewDrafts';

/** With more changed lines than this on either side, only what stands above and below the change is matched, so the page never stops to compare. */
const MOST_LINES = 1_500;

const same = (left: DiffRow, right: DiffRow) => left.content === right.content && (left.newLine === null) === (right.newLine === null);

/** For each line of `after`, which line of `before` it is, or -1 for a new one: the same text in the same order, as a diff of the two reads. */
export function sameLines(before: readonly DiffRow[], after: readonly DiffRow[]): number[] {
  const turned = (found: readonly number[], length: number) => {
    const back = new Array<number>(length).fill(-1);
    found.forEach((at, index) => { if (at >= 0) back[at] = index; });
    return back;
  };
  // First what came in, then, read the other way round, what went away.
  return turned(settled(turned(settled(commonLines(before, after), after), before.length), before), after.length);
}

/**
 * Lines that came in as one block may stand a few lines higher when they end the way the text above them does: a new test before another could
 * start at its own annotation or at the next one's. They start after a blank line, where a person says they start, so no line is taken for its twin.
 */
function settled(found: number[], lines: readonly DiffRow[]): number[] {
  const blank = (index: number) => lines[index].content.trim() === '';
  for (let start = 1; start < found.length; start++) {
    if (found[start] >= 0 || found[start - 1] < 0) continue;
    const end = found.findIndex((at, index) => index > start && at >= 0);
    if (end < 0 || found[end] !== found[start - 1] + 1 || blank(start - 1)) continue;
    let up = 1;
    while (start - up > 0 && found[start - up] >= 0 && same(lines[start - up], lines[end - up]) && !blank(start - up - 1)) up++;
    if (start - up <= 0 || found[start - up] < 0 || !same(lines[start - up], lines[end - up])) continue;
    for (let at = 1; at <= up; at++) {
      found[end - at] = found[start - at];
      found[start - at] = -1;
    }
  }
  return found;
}

function commonLines(before: readonly DiffRow[], after: readonly DiffRow[]): number[] {
  const found = new Array<number>(after.length).fill(-1);
  let top = 0, end = 0;
  while (top < before.length && top < after.length && same(before[top], after[top])) { found[top] = top; top++; }
  while (end < before.length - top && end < after.length - top && same(before[before.length - 1 - end], after[after.length - 1 - end])) {
    end++;
    found[after.length - end] = before.length - end;
  }
  const rows = before.length - top - end, columns = after.length - top - end;
  if (rows === 0 || columns === 0 || rows > MOST_LINES || columns > MOST_LINES) return found;
  const width = columns + 1, longest = new Uint16Array((rows + 1) * width);
  for (let row = rows - 1; row >= 0; row--) {
    for (let column = columns - 1; column >= 0; column--) {
      longest[row * width + column] = same(before[top + row], after[top + column]) ? longest[(row + 1) * width + column + 1] + 1
        : Math.max(longest[(row + 1) * width + column], longest[row * width + column + 1]);
    }
  }
  for (let row = 0, column = 0; row < rows && column < columns;) {
    if (same(before[top + row], after[top + column])) found[top + column++] = top + row++;
    else if (longest[(row + 1) * width + column] >= longest[row * width + column + 1]) row++;
    else column++;
  }
  return found;
}

const rowsOf = (patch: string | null) => parseUnifiedDiff(patch).flatMap(hunk => hunk.rows);

/** Where chosen lines are in a newer patch of their file, or null once one of them changed or something came between them. */
export function movedSelection(before: string | null, after: string | null, selection: LineSelection): LineSelection | null {
  if (before === after) return selection;
  const older = rowsOf(before), newer = rowsOf(after);
  const lineOf = (row: DiffRow) => selection.side === 'LEFT' ? row.oldLine : row.newLine;
  const first = older.findIndex(row => lineOf(row) === selection.start), last = older.findIndex(row => lineOf(row) === selection.end);
  if (first < 0 || last < first) return null;
  const match = sameLines(older, newer), start = match.indexOf(first), end = start + last - first;
  if (start < 0 || older.slice(first, last + 1).some((_, index) => match[start + index] !== first + index)) return null;
  const from = lineOf(newer[start]), to = lineOf(newer[end]);
  return from === null || to === null ? null : { side: selection.side, start: from, end: to };
}

/** A key for each line, which it keeps in newer patches of the file: the row of a line that is still there stays, and so does what is open under it. */
export function useLineKeys(rows: readonly DiffRow[]): readonly number[] {
  const held = useRef<{ rows: readonly DiffRow[]; keys: readonly number[]; next: number }>({ rows: [], keys: [], next: 0 });
  if (held.current.rows !== rows) {
    const { rows: before, keys } = held.current;
    let { next } = held.current;
    held.current = { rows, keys: sameLines(before, rows).map(at => at < 0 ? next++ : keys[at]), next };
  }
  return held.current.keys;
}

/** The file as it was when the words were written, whose line numbers `range` counts in. `key` names words that came back from being sent. */
type LineWords = { patch: string | null; headSha: string | null; range: RangeSelection; body: string; key?: string };

const LINE = 'line:';
const wordsKey = (path: string) => `${LINE}${path}`;

/** The files with a comment being written on their lines, and its words. */
export const writtenFiles = (storage: DraftStorage): [path: string, body: string][] => [...storage.keys()].flatMap(key => {
  const words = key.startsWith(LINE) ? storage.read(key) as LineWords | null | undefined : null;
  return words == null ? [] : [[key.slice(LINE.length), words.body]];
});

/**
 * The comment being written on lines of a file. It is about those lines, not about their numbers: when newer files take the place of these
 * it goes along with them, and once they changed it is `adrift`, still about the file it was written on. A file that is not `unfolded` has put it away.
 */
export function useLineWords(path: string, patch: string | null, headSha: string | null, unfolded: boolean) {
  const [kept, keep] = useReviewDraft<LineWords | null>(wordsKey(path), null);
  // Opened here, the box takes the keyboard and may stand empty. One that comes back from where its words were kept does neither.
  const [opened, setOpened] = useState(false);
  if (opened && !unfolded) setOpened(false);
  const words = kept !== null && (opened || kept.body.trim() !== '') ? kept : null;
  const chosen = words?.range.selection ?? null;
  const from = words?.patch ?? null;
  const selection = useMemo(() => chosen === null ? null : movedSelection(from, patch, chosen), [chosen, from, patch]);
  // Without words a box goes with its lines. One that lost them stays, also while its words are erased for others.
  const lost = useRef(false);
  lost.current = words !== null && chosen !== null && selection === null && (lost.current || words.body.trim() !== '');
  const adrift = words === null || chosen === null || !lost.current ? null : { patch: words.patch, headSha: words.headSha, selection: chosen };

  const page = useRef({ patch, headSha });
  page.current = { patch, headSha };
  const dispatch = useCallback((action: RangeSelectionAction) => {
    const { patch, headSha } = page.current;
    if (action.type === 'start' || action.type === 'select') setOpened(true);
    // Words that lost their lines go to the ones now chosen, and from here on they count in the files on the page.
    keep(current => {
      const { selection, anchor } = current?.range ?? NO_RANGE_SELECTION;
      const range = rangeSelectionReducer({ selection: selection && movedSelection(current?.patch ?? null, patch, selection), anchor }, action);
      return range.selection === null ? null : { patch, headSha, range, body: current?.body ?? '' };
    });
  }, [keep]);

  return {
    selection,
    selecting: words !== null && words.range.anchor !== null,
    adrift,
    body: words?.body ?? '',
    key: words?.key,
    write: useCallback((body: string) => { setOpened(true); keep(current => current && { ...current, body }); }, [keep]),
    opened,
    dispatch,
    /** Puts the box away. Once its words were `sent`, what was written since stays. */
    close: useCallback((sent?: string) => { setOpened(false); keep(current => sent === undefined || current?.body === sent ? null : current); }, [keep]),
    /** The words were sent, and the box stands ready for more about the same lines. */
    empty: useCallback(() => keep(current => current && { ...current, body: '', key: undefined }), [keep]),
    /** Puts words that were not sent back at the lines they are about. */
    restore: useCallback((sent: Omit<LineWords, 'range'> & { selection: LineSelection }) => {
      const { selection, ...words } = sent;
      setOpened(true);
      keep({ ...words, range: { selection, anchor: null } });
    }, [keep]),
  };
}
