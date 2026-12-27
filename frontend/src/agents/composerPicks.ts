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
import { editOf, itemsOf, movedBy, movedTo, piecesAfter, quoteParts, type Part } from './pasted';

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

/** The text without these pieces of a label, and where its caret goes. A label is a title that somebody else wrote, so no part of it may stay as words that the user typed. */
export function cutPieces(text: string, caret: number, pieces: readonly Part[]): { text: string; caret: number } {
  return pieces.reduceRight(({ text: rest, caret: at }, { from, to }) => ({ text: rest.slice(0, from) + rest.slice(to), caret: at >= to ? at - to + from : Math.min(at, from) }), { text, caret });
}

/** The draft behind an edit of the shown text, and where the caret goes in the text it then shows. A pick that the edit left whole or moved keeps its ref, and what it left of another goes. */
export function editPicks(draft: string, next: string, caret = next.length): { draft: string; caret: number } {
  const { text, picks } = shownPicks(draft);
  if (next === text) return { draft, caret };
  const least = editOf(text, next, caret);
  // A title that takes the place of words with the same first letters came as a whole all the same. Letters come one by one.
  const edit = least.to - least.from > 1 ? editOf(text, next, caret, movedTo(next.slice(0, caret))) : least;
  const labels = picks.flatMap(({ start, end, source }) => piecesAfter({ from: start, to: end, source }, edit));
  return {
    draft: quoteParts(next, [...labels.map(label => ({ source: '', ...label })), ...movedBy(itemsOf(next.slice(edit.from, edit.to)), edit.from)]),
    caret: cutPieces(next, caret, labels.filter(label => label.source === undefined)).caret,
  };
}

/** Where a position in the shown text falls in the draft, outside any label. */
function draftIndex(picks: ShownPick[], position: number): number {
  return position + picks.filter(pick => pick.end <= position).reduce((sum, pick) => sum + pick.source.length - (pick.end - pick.start), 0);
}

/** The draft with `[start, end)` of the shown text replaced by a pick and a space, and where the caret goes in the shown text. Another pick that this takes a piece of goes as a whole. */
export function insertPick(draft: string, start: number, end: number, item: Pick<ComposerItemDto, 'title' | 'number' | 'ref'>): { draft: string; caret: number } {
  const { picks } = shownPicks(draft), cut = picks.filter(pick => [start, end].some(at => pick.start < at && at < pick.end));
  const from = Math.min(start, ...cut.map(pick => pick.start)), to = Math.max(end, ...cut.map(pick => pick.end));
  const label = pickLabel(item);
  const rest = draft.slice(draftIndex(picks, to)).replace(/^[ \t]+/, '');
  return { draft: `${draft.slice(0, draftIndex(picks, from))}[${label}](${item.ref}) ${rest}`, caret: from + label.length + 1 };
}

/** The draft without the pick whose label ends at `end`, and where its label began, or null when none ends there. */
export function removePickEndingAt(draft: string, end: number): { draft: string; caret: number } | null {
  const { picks } = shownPicks(draft);
  const pick = picks.find(each => each.end === end);
  if (pick === undefined) return null;
  const from = draftIndex(picks, pick.start);
  return { draft: draft.slice(0, from) + draft.slice(from + pick.source.length), caret: pick.start };
}
