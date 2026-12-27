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
import type { ClipboardEvent, DragEvent, FormEvent } from 'react';
import { flushSync } from 'react-dom';

/** Fewer words than these are a name, an address or a link, which the user picked out themselves. */
const SENTENCE = 4;
/** What parts two words: all that looks like a space, or like nothing. The backend has the same. */
const BLANK = '\\p{Z}\\p{Cc}\\p{Cf}\\u034f\\u115f\\u1160\\u2800\\u3164\\uffa0', GAP = new RegExp(`[${BLANK}]+`, 'u');
/** Scripts that set no spaces between words, with about two letters to a word. The backend counts the same. */
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/gu;
/** ponytail: Chromium takes seconds to type more lines than this, so they go in at once, and ⌘Z does not take them out again. */
const LINES = 200;

/** Nothing in it can begin or end a quotation. */
const straight = (text: string): string => text.replace(/[“”„‟]/g, '"');

/**
 * What a paste puts into a box whose words go to an agent: anything longer than a name in quotation marks, since somebody else may have written
 * it. The backend's UserWords takes nothing in them for a request of the user's. When the words are their own, the user takes the marks away.
 */
export function pasted(text: string): string {
  const words = text.trim().split(GAP).length + (text.match(UNSPACED)?.length ?? 0) / 2;
  if (words >= SENTENCE) return `“${straight(text.trim())}”`;
  // One mark alone would begin or end a quotation with the words around it.
  return /[“”„]/.test(text.replace(/“[^“”„]*”|„[^“”„]*[“”]/g, '')) ? straight(text) : text;
}

/** Somebody else's words in a box, by their place. An item that was picked shows its title there, and has the `source` that stands for it in what an agent gets. */
export type Part = { from: number; to: number; source?: string };
const whole = (text: string): readonly Part[] => [{ from: 0, to: text.length }];

/** The text for an agent, with somebody else's `parts` of it in quotation marks. */
export const quoteParts = (text: string, parts: readonly Part[]): string => [...parts].sort((one, other) => other.from - one.from)
  .reduce((said, { from, to, source }) => said.slice(0, from) + (source ?? said.slice(from, to).replace(/\S(?:[\s\S]*\S)?/, words => pasted(words))) + said.slice(to), text);

export const movedBy = (parts: readonly Part[], by: number): Part[] => parts.map(part => ({ ...part, from: part.from + by, to: part.to + by }));

/** What of `parts` stands between two places, counted from the first. A piece of a title is no item any more. */
export const partsWithin = (parts: readonly Part[], from: number, to: number): Part[] => movedBy(parts.filter(part => part.from < to && from < part.to)
  .map(part => part.from >= from && part.to <= to ? part : { from: Math.max(part.from, from), to: Math.min(part.to, to) }), -from);

/** What an edit put in, from where to where, and up to where it took something out of the words before it. */
export type Edit = { from: number; to: number; was: number };

/**
 * The edit that made `next` of `text`. Where it `put` something in right before the `caret`, that says exactly what it took the place of. Otherwise it is the
 * smallest one that can be. Words that end as those behind them begin look as if they were put in there, and only the caret tells.
 */
export function editOf(text: string, next: string, caret: number, put?: string): Edit {
  const from = caret - (put?.length ?? 0), was = caret + text.length - next.length;
  if (put !== undefined && from >= 0 && from <= was && next.slice(from, caret) === put && next.slice(0, from) === text.slice(0, from) && next.slice(caret) === text.slice(was)) return { from, to: caret, was };
  const most = Math.min(text.length, next.length);
  const edit = (limit: number): Edit => {
    let behind = 0, before = 0;
    while (behind < Math.min(limit, most) && text[text.length - 1 - behind] === next[next.length - 1 - behind]) behind++;
    while (before < most - behind && text[before] === next[before]) before++;
    return { from: before, to: next.length - behind, was: text.length - behind };
  };
  const [told, least] = [edit(next.length - caret), edit(next.length)];
  return told.to - told.from <= least.to - least.from ? told : least;
}

/** Where a part stands after an edit: in one piece, or in what the edit left of it in front of itself and behind. */
export const piecesAfter = (part: Part, { from, to, was }: Edit): Part[] => part.to <= from ? [part] : part.from >= was ? movedBy([part], to - was)
  : [{ from: part.from, to: from }, { from: to, to: part.to + to - was }].filter(piece => piece.from < piece.to);

/**
 * Where somebody else's words stand after an edit, which put in `theirs`. Where nobody knows whose it put in, all of it is somebody else's if it took the
 * place of such words, and so is whatever comes in among them: nobody can tell any more which are whose.
 */
export function partsAfter(parts: readonly Part[], edit: Edit, theirs: readonly Part[] | null): Part[] {
  const { from, to, was } = edit, isAmong = (at: number) => parts.some(part => part.from < at && at < part.to);
  const joins = isAmong(from) && isAmong(was) || theirs === null && partsWithin(parts, from, was).length > 0;
  const put = to === from ? [] : joins ? [{ from, to }] : movedBy(theirs ?? [], from);
  return [...parts.flatMap(part => piecesAfter(part, edit)), ...put].sort((one, other) => one.from - other.from).reduce<Part[]>((all, part) => {
    const last = all.at(-1);
    return last !== undefined && last.to >= part.from && last.source === undefined && part.source === undefined
      ? [...all.slice(0, -1), { from: last.from, to: Math.max(last.to, part.to) }] : [...all, part];
  }, []);
}

/**
 * What stands in quotation marks. Twin of PASTED in UserWords, since what comes in among such words gets no marks of its own: one that nothing closes goes on to the end,
 * and one that nothing opens goes back to the last one. Some languages begin with that same mark: in front of a word, behind a space or a bracket, and with another to end it.
 */
const QUOTATION = new RegExp(`„[^“”]*(?:[“”]|$)|“[^”]*(?:”|$)|(?<![^“”])[^“”„]+(?:(?<=[^${BLANK}(\\[{])”|”(?![^${BLANK}])|”(?![^“”„]*”))`, 'gu');

/**
 * The words of a box for an agent as somebody may reword them, with a name for each paste in its marks: nobody then takes the marks away, or anything out of the
 * paste. `restore` has them back in the new words, or null where one is missing.
 */
export function withoutPastes(value: string): { words: string; restore: (reworded: string) => string | null } {
  const pastes: string[] = [];
  const words = value.replace(QUOTATION, quoted => pasted(quoted.replace(/[“”„]/g, '')).startsWith('“') ? `\`paste-${pastes.push(quoted)}\`` : quoted);
  return { words, restore: reworded => pastes.reduce<string | null>((text, quoted, index) => {
    const [before, after, ...more] = text?.split(new RegExp(`\`?\\bpaste-${index + 1}\\b\`?`)) ?? [];
    return after === undefined || more.length > 0 ? null : before + quoted + after;
  }, reworded) };
}

/** The quotation that a place stands in, from where, and with which of its marks. */
type Quotation = { from: number; opens: string | null; closes: boolean };
function quotationAt(text: string, at: number): Quotation | null {
  for (const { index, 0: words } of text.matchAll(QUOTATION)) {
    const opens = /^[“„]/.exec(words)?.[0] ?? null, closes = /.[“”]$/s.test(words), from = opens === null ? index + words.search(/\S/) : index;
    if (from < at && (at < index + words.length || !closes)) return { from, opens, closes };
  }
  return null;
}

/** What stands in a box as the backend reads it: a title is only a link there, so a mark in one begins and ends nothing. */
const readOf = (field: HTMLTextAreaElement): string => [...(field.dataset.toAgent ?? '').matchAll(/(\d+)-(\d+)/g)].map(([, from, to]) => [Number(from), Number(to)])
  .reduce((text, [from, to]) => text.slice(0, from) + straight(text.slice(from, to)) + text.slice(to), field.value);

type Moved = ClipboardEvent<HTMLTextAreaElement> | DragEvent<HTMLTextAreaElement>;
export const textOf = (event: Moved): string => ('dataTransfer' in event ? event.dataTransfer : event.clipboardData).getData('text/plain');

/** What was last copied or cut, and what was last dragged, out of a box that knows whose its words are. The user's own stay theirs when they move, and somebody else's do not become so. */
const moved: Record<'copied' | 'dragged', { text: string; parts: readonly Part[] }> = { copied: { text: '', parts: [] }, dragged: { text: '', parts: [] } };
/** What ⌃K, ⌥⌫ and their like last took out of the user's own words, one after another, and how the last one left its box. ⌃Y puts in the end of it. */
let killed = '', left = '';
/** How a box stood before one of those, and how the backend would have read it. */
let before = { value: '', read: '' };
const KILLS = /^delete(?:Word|SoftLine|HardLine)/;

/** Which parts of a text that comes into a box are somebody else's: what was known of it where it was taken out, or else all of it, unless it is a name. */
export const partsOf = (text: string): readonly Part[] => Object.values(moved).find(each => each.text === text)?.parts ?? (pasted(text) === text ? [] : whole(text));
/** The picked items in a text that was moved. */
export const itemsOf = (text: string): readonly Part[] => partsOf(text).filter(part => part.source !== undefined);
/** The text with picked items that was moved to right in front of a place, if there is one. */
export const movedTo = (words: string): string | undefined => Object.values(moved).map(({ text }) => text).find(text => words.endsWith(text) && itemsOf(text).length > 0);
/** The same as {@link partsOf} for a text that ⌃Y puts in. */
export const partsOfYank = (text: string): readonly Part[] => killed.endsWith(text) ? [] : whole(text);

/** Notes what leaves a box. `parts` are the words of somebody else that do not stand in quotation marks there. */
export function takeOwn(event: Moved, parts: readonly Part[]): void {
  const { value, selectionStart: from, selectionEnd: to } = event.currentTarget, text = textOf(event) || value.slice(from, to), read = readOf(event.currentTarget);
  // A piece of a quotation stays somebody else's. A box that copies its draft in its own way puts in what stands for its items.
  const theirs = quotationAt(read, from) !== null || quotationAt(read, to) !== null ? whole(text) : event.defaultPrevented ? [] : partsWithin(parts, from, to);
  moved['dataTransfer' in event ? 'dragged' : 'copied'] = { text, parts: theirs };
}

/** The same for what ⌃K and its like take out, of which no other event tells. */
export function takeKilled(event: FormEvent<HTMLTextAreaElement>, parts: readonly Part[]): void {
  if (!KILLS.test((event.nativeEvent as InputEvent).inputType)) return;
  const { value, selectionStart: from } = event.currentTarget, to = from + before.value.length - value.length;
  const theirs = quotationAt(before.read, from) !== null || quotationAt(before.read, to) !== null || partsWithin(parts, from, to).length > 0;
  killed = theirs ? '' : (left === before.value ? killed : '') + before.value.slice(from, to);
  left = value;
}

function insert(field: HTMLTextAreaElement, from: number, to: number, text: string): void {
  field.setSelectionRange(from, to);
  if (text.split('\n').length <= LINES) {
    // As typing, which keeps the host's onChange and undo.
    field.ownerDocument.execCommand('insertText', false, text);
    return;
  }
  const { value, maxLength } = field;
  field.setRangeText(maxLength < 0 ? text : text.slice(0, maxLength - value.length + to - from), from, to, 'end');
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Puts a text in between two places of a box for an agent, unless the browser can do that as well. What comes among words in quotation marks shares theirs, so
 * that they stay closed around all of it. A mark that those have lost comes back first, since the other one alone could go with the next edit, and nothing
 * would show whose the words are.
 */
function fit(event: { preventDefault: () => void }, field: HTMLTextAreaElement, from: number, to: number, text: string, parts: readonly Part[]): void {
  const read = readOf(field), before = quotationAt(read, from), behind = quotationAt(read, to), end = Math.max(to, read.trimEnd().length);
  const last = before?.opens === '„' ? '“' : '”', isOpen = behind?.closes === false, lost: { at: number; mark: string }[] = [];
  let words = quoteParts(text, parts);
  if (before !== null || behind !== null) {
    const inner = text.trim(), start = text.indexOf(inner), ends = behind === null || isOpen && end === to;
    // The end of a quotation that was cut off and is put back has its mark with it.
    const quoted = straight(ends ? inner.replace(/^([^“”„]*)”$/, '$1') : inner);
    words = `${text.slice(0, start)}${before === null ? '“' : ''}${quoted}${ends ? last : ''}${text.slice(start + inner.length)}`;
    if (isOpen && !ends) lost.push({ at: end, mark: last });
    if (before?.opens === null) lost.push({ at: before.from, mark: '“' });
  }
  if (words === text && lost.length === 0) return;
  event.preventDefault();
  field.focus();
  for (const { at, mark } of lost) {
    const { length } = field.value;
    // Its host has to know of each before the next one.
    flushSync(() => insert(field, at, at, mark));
    if (at < from) { from += field.value.length - length; to += field.value.length - length; }
  }
  insert(field, from, to, words);
}

/** Where a drop goes in, which is not where the caret is. */
function droppedAt(event: Moved): number | null {
  const place = 'dataTransfer' in event ? event.currentTarget.ownerDocument.caretPositionFromPoint(event.clientX, event.clientY) : null;
  return place?.offsetNode === event.currentTarget ? place.offset : null;
}

function putQuoted(event: Moved, takesItems: boolean): void {
  const field = event.currentTarget;
  const text = textOf(event);
  // A box is on while its words go, and takes no others.
  if (event.defaultPrevented || field.readOnly || text === '') return;
  const at = droppedAt(event), parts = partsOf(text);
  fit(event, field, at ?? field.selectionStart, at ?? field.selectionEnd, text, takesItems && itemsOf(text).length === parts.length ? [] : parts);
}

/** For a box whose words go to an agent, with somebody else's `parts` that do not stand in quotation marks there: titles, which such a box may take in as what they are. */
export const toAgent = (parts: readonly Part[] = [], takesItems = false) => {
  const takes = (event: Moved) => takeOwn(event, parts), puts = (event: Moved) => putQuoted(event, takesItems);
  return { 'data-to-agent': parts.map(({ from, to }) => `${from}-${to}`).join(' '), onCopy: takes, onCut: takes, onDragStart: takes, onPaste: puts, onDrop: puts, onInput: (event: FormEvent<HTMLTextAreaElement>) => takeKilled(event, parts) };
};
export const TO_AGENT = toAgent();

// ⌃Y puts in what ⌃K took out, wherever that was, and tells of it only here.
if (typeof document !== 'undefined') {
  window.addEventListener('beforeinput', event => {
    const field = event.target;
    if (!(field instanceof HTMLTextAreaElement)) return;
    if (KILLS.test(event.inputType)) before = { value: field.value, read: readOf(field) };
    if (event.inputType !== 'insertFromYank' || !field.matches('[data-to-agent]')) return;
    const text = event.data ?? '';
    fit(event, field, field.selectionStart, field.selectionEnd, text, partsOfYank(text));
  }, true);
}
