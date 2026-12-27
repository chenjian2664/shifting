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

/**
 * The same for a box whose words can go to people, too, where a paste stands as it is: the text for the agent. Once the user changed a paste, nobody
 * can tell any more which words are whose, so all of it is in quotation marks.
 */
export function quotePastes(text: string, pastes: readonly string[]): string {
  // The longest first, so that one inside another opens no second quotation.
  const others = pastes.map(paste => paste.trim()).filter(paste => pasted(paste) !== paste).sort((one, other) => other.length - one.length);
  if (others.length === 0) return text;
  if (!others.every(paste => text.includes(paste))) return pasted(text);
  return text.replace(new RegExp(others.map(paste => paste.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g'), pasted);
}

/**
 * What stands in quotation marks. Twin of PASTED in UserWords, since what comes in among such words gets no marks of its own: one that nothing closes goes on to the end,
 * and one that nothing opens goes back to the last one. Some languages begin with that same mark: in front of a word, behind a space or a bracket, and with another to end it.
 */
const QUOTATION = new RegExp(`„[^“”]*(?:[“”]|$)|“[^”]*(?:”|$)|(?<![^“”])[^“”„]+(?:(?<=[^${BLANK}(\\[{])”|”(?![^${BLANK}])|”(?![^“”„]*”))`, 'gu');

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

/** What of the user's own was last copied or cut, and what of it was last dragged, out of a box for an agent. It stays theirs when it moves. */
const moved = { copied: '', dragged: '' };
/** What ⌃K, ⌥⌫ and their like last took out of the user's own words, one after another, and how the last one left its box. ⌃Y puts in the end of it. */
let killed = '', left = '';
/** How a box stood before one of those, and how the backend would have read it. */
let before = { value: '', read: '' };
const KILLS = /^delete(?:Word|SoftLine|HardLine)/;

/** Notes what leaves a box. A piece of a quotation stays somebody else's. */
function takeOwn(event: Moved): void {
  const { value, selectionStart: from, selectionEnd: to } = event.currentTarget, read = readOf(event.currentTarget);
  moved['dataTransfer' in event ? 'dragged' : 'copied'] = quotationAt(read, from) !== null || quotationAt(read, to) !== null ? '' : textOf(event) || value.slice(from, to);
}

/** The same for what ⌃K and its like take out, of which no other event tells. */
function takeKilled(event: FormEvent<HTMLTextAreaElement>): void {
  if (!KILLS.test((event.nativeEvent as InputEvent).inputType)) return;
  const { value, selectionStart: from } = event.currentTarget, to = from + before.value.length - value.length;
  const theirs = quotationAt(before.read, from) !== null || quotationAt(before.read, to) !== null;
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
function fit(event: { preventDefault: () => void }, field: HTMLTextAreaElement, from: number, to: number, text: string, isOwn: boolean): void {
  const read = readOf(field), before = quotationAt(read, from), behind = quotationAt(read, to), end = Math.max(to, read.trimEnd().length);
  const last = before?.opens === '„' ? '“' : '”', isOpen = behind?.closes === false, lost: { at: number; mark: string }[] = [];
  let words = isOwn ? text : pasted(text);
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

function putQuoted(event: Moved): void {
  const field = event.currentTarget;
  const text = textOf(event);
  // A box is on while its words go, and takes no others.
  if (event.defaultPrevented || field.readOnly || text === '') return;
  const at = droppedAt(event);
  fit(event, field, at ?? field.selectionStart, at ?? field.selectionEnd, text, Object.values(moved).includes(text));
}

/** For a box whose words go to an agent, with the places of the titles in it, which are somebody else's words. */
export const toAgent = (titles: readonly { from: number; to: number }[] = []) => ({
  'data-to-agent': titles.map(({ from, to }) => `${from}-${to}`).join(' '), onCopy: takeOwn, onCut: takeOwn, onDragStart: takeOwn, onPaste: putQuoted, onDrop: putQuoted, onInput: takeKilled,
});
export const TO_AGENT = toAgent();

// ⌃Y puts in what ⌃K took out, wherever that was, and tells of it only here.
if (typeof document !== 'undefined') {
  window.addEventListener('beforeinput', event => {
    const field = event.target;
    if (!(field instanceof HTMLTextAreaElement)) return;
    if (KILLS.test(event.inputType)) before = { value: field.value, read: readOf(field) };
    if (event.inputType !== 'insertFromYank' || !field.matches('[data-to-agent]')) return;
    const text = event.data ?? '';
    fit(event, field, field.selectionStart, field.selectionEnd, text, killed.endsWith(text));
  }, true);
}
