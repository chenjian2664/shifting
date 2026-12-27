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
import type { ComposerSuggestionDto } from '../types';
import { cutPieces } from './composerPicks';
import { editOf, piecesAfter } from './pasted';

export type ComposerReference = {
  item: ComposerSuggestionDto;
};

export function referenceLabel(item: Pick<ComposerSuggestionDto, 'title' | 'number'>): string {
  const title = [...item.title.replace(/\s+/g, ' ').trim()];
  return `${title.length > 40 ? title.slice(0, 39).join('') + '…' : title.join('')} #${item.number}`;
}

/** The canonical draft owns the reference; metadata only changes how that exact leading URL is shown. */
export function referenceDraft(draft: string, reference: ComposerReference | null | undefined): { text: string; start: number; end: number } | null {
  if (!reference) return null;
  const match = /^(\s*@backport[ \t]+)(\S+)/i.exec(draft);
  if (match === null || match[2] !== reference.item.url) return null;
  const label = referenceLabel(reference.item);
  return { text: match[1] + label + draft.slice(match[0].length), start: match[1].length, end: match[1].length + label.length };
}

export function removeReferenceDraft(draft: string, reference: ComposerReference | null | undefined): string {
  const selected = referenceDraft(draft, reference);
  return selected === null ? draft : selected.text.slice(0, selected.start) + selected.text.slice(selected.end).replace(/^[ \t]/, '');
}

/** The draft behind a text that has the reference after its command, by its title or by its URL; null where it has not. */
export function draftWith(text: string, reference: ComposerReference): string | null {
  const command = /^(\s*@backport[ \t]+)([\s\S]*)$/i.exec(text), label = referenceLabel(reference.item);
  if (command !== null && command[2].startsWith(label) && /^(?:\s|$)/.test(command[2].slice(label.length))) return command[1] + reference.item.url + command[2].slice(label.length);
  return referenceDraft(text, reference) === null ? null : text;
}

/** The draft behind an edit of the text that showed the reference as `shown`, and where the caret goes. An edit that breaks the reference takes its title away, too. */
export function editReferenceDraft(text: string, reference: ComposerReference, shown: NonNullable<ReturnType<typeof referenceDraft>>, caret = text.length):
{ draft: string; caret: number; reference: ComposerReference | null } {
  const kept = draftWith(text, reference);
  if (kept !== null) return { draft: kept, caret, reference };
  const { text: draft, caret: at } = cutPieces(text, caret, piecesAfter({ from: shown.start, to: shown.end }, editOf(shown.text, text, caret)));
  return { draft, caret: at, reference: null };
}
