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
import type { ClipboardEvent, DragEvent } from 'react';

/** Fewer words than these are a name, an address or a link, which the user picked out themselves. */
const SENTENCE = 4;
/** What parts two words, also where nobody sees it. */
const GAP = /[\s\p{Cf}]+/u;
/** Scripts that set no spaces between words, with about two letters to a word. */
const UNSPACED = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]/gu;
/** ponytail: Chromium takes seconds to type more lines than this, so they go in at once, and ⌘Z does not take them out again. */
const LINES = 200;

/**
 * What a paste puts into a box whose words go to an agent: anything longer than a name in quotation marks, since somebody else may have written
 * it. The backend's UserWords takes nothing in them for a request of the user's. When the words are their own, the user takes the marks away.
 */
export function pasted(text: string): string {
  const words = text.trim().split(GAP).length + (text.match(UNSPACED)?.length ?? 0) / 2;
  return words < SENTENCE ? text : `“${text.trim().replace(/[“”„‟]/g, '"')}”`;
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

type Moved = ClipboardEvent<HTMLTextAreaElement> | DragEvent<HTMLTextAreaElement>;
export const textOf = (event: Moved): string => ('dataTransfer' in event ? event.dataTransfer : event.clipboardData).getData('text/plain');

/** What was last copied, cut or dragged out of one of these boxes. The user's own words stay theirs when they move. */
let own = '';

export function takeOwn(event: Moved): void {
  const { value, selectionStart, selectionEnd } = event.currentTarget;
  const before = value.slice(0, selectionStart);
  // A part of a quotation stays somebody else's.
  own = before.lastIndexOf('“') > before.lastIndexOf('”') ? '' : textOf(event) || value.slice(selectionStart, selectionEnd);
}

export function putQuoted(event: Moved): void {
  const field = event.currentTarget;
  const text = textOf(event);
  const next = pasted(text);
  // A box is on while its words go, and takes no others.
  if (event.defaultPrevented || field.readOnly || text === own || next === text) return;
  event.preventDefault();
  field.focus();
  if (next.split('\n').length <= LINES) {
    // As typing, which keeps the host's onChange and undo.
    field.ownerDocument.execCommand('insertText', false, next);
    return;
  }
  const { value, selectionStart, selectionEnd, maxLength } = field;
  field.setRangeText(maxLength < 0 ? next : next.slice(0, maxLength - value.length + selectionEnd - selectionStart), selectionStart, selectionEnd, 'end');
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** For a box whose words go to an agent. */
export const TO_AGENT = { onCopy: takeOwn, onCut: takeOwn, onDragStart: takeOwn, onPaste: putQuoted, onDrop: putQuoted };
