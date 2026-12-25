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
import type { ComposerItemDto } from '../types';

/**
 * An item picked from a composer's pr:, issue:, jira: or work: list, as the draft keeps it: `[label](ref)`, the Markdown ref link the
 * Assistant writes too. The field shows only the label, in blue. The backend's ComposerItems.PICKED reads the same shape.
 */
const PICK = /\[([^\]\n]+)\]\(((?:pr|issue|jira|work):[^)\s]+)\)/g;

export type ShownPick = { start: number; end: number; ref: string; source: string };

/** What a pick shows: its title, cut to forty characters, and its number or key. */
export function pickLabel(item: Pick<ComposerItemDto, 'title' | 'number'>): string {
  const title = [...item.title.replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim()];
  const shown = title.length > 40 ? title.slice(0, 39).join('') + '…' : title.join('');
  return item.number === null ? shown : `${shown} ${item.number}`;
}

/** The text a field shows for a draft, each pick as its label, and where each label sits. */
export function shownPicks(draft: string): { text: string; picks: ShownPick[] } {
  const picks: ShownPick[] = [];
  let text = '';
  let at = 0;
  for (const match of draft.matchAll(PICK)) {
    text += draft.slice(at, match.index);
    picks.push({ start: text.length, end: text.length + match[1].length, ref: match[2], source: match[0] });
    text += match[1];
    at = match.index + match[0].length;
  }
  return { text: text + draft.slice(at), picks };
}

/** Where a label that stood at `[start, end)` of `text` stands in `next`, an edit of it: in one piece, or in what the edit left before and behind itself. */
export function labelPieces({ start, end }: { start: number; end: number }, text: string, next: string): [number, number][] {
  const longest = Math.min(text.length, next.length);
  let prefix = 0;
  while (prefix < longest && text[prefix] === next[prefix]) prefix++;
  let suffix = 0;
  while (suffix < longest - prefix && text[text.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
  const shift = next.length - text.length;
  if (end <= prefix) return [[start, end]];
  // By its label rather than by where the edit ended: words that end as the label begins look as if they were typed inside it.
  if (next.startsWith(text.slice(start, end), start + shift)) return [[start + shift, end + shift]];
  return ([[start, prefix], [Math.max(start, text.length - suffix) + shift, end + shift]] satisfies [number, number][]).filter(([from, to]) => from < to) as [number, number][];
}

/** The text without these pieces of a label, and where its caret goes. A label is a title that somebody else wrote, so no part of it may stay as words that the user typed. */
export function cutPieces(text: string, caret: number, pieces: readonly [number, number][]): { text: string; caret: number } {
  return pieces.reduceRight(({ text: rest, caret: at }, [from, to]) => ({ text: rest.slice(0, from) + rest.slice(to), caret: at >= to ? at - to + from : Math.min(at, from) }), { text, caret });
}

/** The draft behind an edit of the shown text, and where the caret goes in the text it then shows. A pick that the edit left whole keeps its ref, and what it left of another goes. */
export function editPicks(draft: string, next: string, caret = next.length): { draft: string; caret: number } {
  const { text, picks } = shownPicks(draft);
  if (picks.length === 0 || next === text) return { draft: picks.length === 0 ? next : draft, caret };
  let edited = { text: next, caret };
  for (const pick of [...picks].reverse()) {
    const pieces = labelPieces(pick, text, next);
    const [[from, to]] = pieces.length === 1 ? pieces : [[0, 0]];
    if (to - from === pick.end - pick.start) edited.text = edited.text.slice(0, from) + pick.source + edited.text.slice(to);
    else edited = cutPieces(edited.text, edited.caret, pieces);
  }
  return { draft: edited.text, caret: edited.caret };
}

/** Where a position in the shown text falls in the draft, outside any label. */
function draftIndex(picks: ShownPick[], position: number): number {
  return position + picks.filter(pick => pick.end <= position).reduce((sum, pick) => sum + pick.source.length - (pick.end - pick.start), 0);
}

/** The draft with `[start, end)` of the shown text replaced by a pick and a space, and where the caret goes in the shown text. */
export function insertPick(draft: string, start: number, end: number, item: Pick<ComposerItemDto, 'title' | 'number' | 'ref'>): { draft: string; caret: number } {
  const { picks } = shownPicks(draft);
  const label = pickLabel(item);
  const rest = draft.slice(draftIndex(picks, end)).replace(/^[ \t]+/, '');
  return { draft: `${draft.slice(0, draftIndex(picks, start))}[${label}](${item.ref}) ${rest}`, caret: start + label.length + 1 };
}

/** The draft without the pick whose label ends at `end`, and where its label began, or null when none ends there. */
export function removePickEndingAt(draft: string, end: number): { draft: string; caret: number } | null {
  const { picks } = shownPicks(draft);
  const pick = picks.find(each => each.end === end);
  if (pick === undefined) return null;
  const from = draftIndex(picks, pick.start);
  return { draft: draft.slice(0, from) + draft.slice(from + pick.source.length), caret: pick.start };
}
