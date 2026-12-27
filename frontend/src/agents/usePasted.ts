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
import { useRef, type FormEvent } from 'react';
import { editOf, movedBy, partsAfter, partsOf, partsOfYank, partsWithin, quoteParts, takeKilled, takeOwn, textOf, TO_AGENT, withoutPastes, type Part } from './pasted';

/** What of the words in a box is somebody else's, for the words as it last had them. */
export type Pasted = { text: string; parts: readonly Part[] };
export const NOTHING_PASTED: Pasted = { text: '', parts: [] };
/** Whether an agent gets any of it as somebody else's. A name is the user's own, wherever it was pasted from. */
const isTheirs = ({ text, parts }: Pasted): boolean => quoteParts(text, parts) !== text;

/** Tells texts apart without keeping them, since one can be a long log. */
function keyOf(text: string): string {
  let one = 0, other = 0;
  for (let at = 0; at < text.length; at++) {
    one = Math.imul(one, 31) + text.charCodeAt(at) | 0;
    other = Math.imul(other ^ text.charCodeAt(at), 16777619);
  }
  return `${text.length} ${one} ${other}`;
}

/** Looks up what was somebody else's of a text that stood in a box before, which ⌘Z and Discard bring back. */
export function useStood(text: string, parts: readonly Part[] | null): (text: string) => readonly Part[] | undefined {
  const stood = useRef(new Map<string, readonly Part[]>());
  if (parts !== null) stood.current.set(keyOf(text), parts);
  // ponytail: the oldest go, far beyond where ⌘Z ends.
  for (const first of stood.current.keys()) {
    if (stood.current.size <= 10_000) break;
    stood.current.delete(first);
  }
  return before => stood.current.get(keyOf(before));
}

/** The same for all that such a box sent to people while the app runs, by its words, which come back when they were not taken. */
const sent = new Map<string, readonly Part[]>();

/** Whose the next words are that come into the box: those of a paste, as it says, words that stood here before, or what the user types. */
type Coming = Pasted | 'back' | 'typed' | 'theirs';

/**
 * For a box whose words can go to people or to an agent. It shows a paste as it is, and only the agent gets it in quotation marks. `kept` is what the box
 * knew of the words that stand there. Of words that did not come through it nobody knows whose they are, so they count as somebody else's.
 */
export function usePasted(text: string, kept: Pasted, keep: (pasted: Pasted) => void, toAgent = false) {
  const said = text.trim(), start = text.indexOf(said);
  const parts = kept.text === text ? kept.parts : said === '' ? [] : movedBy(sent.get(said) ?? [{ from: 0, to: said.length }], start);
  const words: Pasted = { text: said, parts: partsWithin(parts, start, start + said.length) };
  const now = useRef<Pasted>({ text, parts });
  now.current = { text, parts };
  const stood = useStood(text, parts), hadTheirs = useRef(false);
  hadTheirs.current ||= isTheirs(now.current);
  /** `held` is what is put in piece by piece. */
  const coming = useRef<Coming | null>(null), held = useRef(false);
  /** What the browser just did right in front of a place, and where a drag began. */
  const done = useRef<{ caret: number; put?: string } | null>(null), dragged = useRef(0);

  /** Whose the words are that an edit puts in, `size` letters of them; null where nobody knows. */
  const whose = (way: Coming | null, size: number): readonly Part[] | null => {
    const all = [{ from: 0, to: size }];
    switch (way) {
      case null: return null;
      case 'typed': return [];
      case 'theirs': return all;
      // It can also bring back words that never stood here just so.
      case 'back': return hadTheirs.current ? all : [];
      default: return way.parts.length === 0 || way.text.length === size ? way.parts : all;
    }
  };
  const change = (next: string): void => {
    const { text, parts } = now.current, way = coming.current, before = way === 'back' ? stood(next) : undefined;
    const edit = editOf(text, next, done.current?.caret ?? 0, done.current?.put), size = edit.to - edit.from;
    // A drag inside the box takes its words out before it puts them in.
    if (!held.current && (size > 0 || typeof way === 'string')) coming.current = null;
    done.current = null;
    now.current = { text: next, parts: next.trim() === '' ? [] : before ?? partsAfter(parts, edit, whose(way, size)) };
    keep(now.current);
  };
  const takes = (event: Parameters<typeof takeOwn>[0]) => {
    takeOwn(event, now.current.parts);
    if (event.type === 'dragstart') dragged.current = event.currentTarget.selectionStart;
  };
  const comes = (event: Parameters<typeof textOf>[0]) => {
    const text = textOf(event);
    if (text !== '' && !event.defaultPrevented && !event.currentTarget.readOnly) coming.current = { text, parts: partsOf(text) };
  };
  const hears = (event: FormEvent<HTMLTextAreaElement>) => {
    const { inputType = '', data } = event.nativeEvent as Partial<InputEvent>;
    takeKilled(event, now.current.parts);
    // ⌘Z can change any place, and a drag takes its words from where it began.
    done.current = inputType === '' || inputType.startsWith('history') ? null : {
      caret: inputType === 'deleteByDrag' ? dragged.current : event.currentTarget.selectionEnd,
      put: inputType.startsWith('delete') ? '' : /^insert(?:LineBreak|Paragraph)$/.test(inputType) ? '\n' : data ?? undefined,
    };
    if (held.current) return;
    if (inputType.startsWith('history')) coming.current = 'back';
    // A box for an agent alone has marks around all that needs them by then.
    else if (toAgent) coming.current = inputType.startsWith('insert') ? 'typed' : null;
    else if (inputType === 'insertFromYank') coming.current = { text: data ?? '', parts: partsOfYank(data ?? '') };
    else coming.current ??= inputType.startsWith('insertFrom') ? 'theirs' : inputType.startsWith('insert') ? 'typed' : null;
  };
  return {
    /** For the box itself. */
    box: { ...toAgent ? TO_AGENT : { onPaste: comes, onDrop: comes }, onCopy: takes, onCut: takes, onDragStart: takes, onInput: hears },
    /** Hears of the words that the box has next. */
    change,
    /**
     * Runs `put`, which has other words for all that stands there, or brings the ones from before `back`. In place of somebody else's nobody knows whose the new
     * ones are. Where those stand in quotation marks, only a box for an agent alone leaves them out of it.
     */
    replace: (put: () => boolean, back: boolean): boolean => {
      const { text } = now.current;
      coming.current = back ? 'back' : isTheirs(now.current) || !toAgent && withoutPastes(text).words !== text ? 'theirs' : 'typed';
      held.current = true;
      try { return put(); }
      finally { held.current = false; coming.current = null; }
    },
    words,
    /** What an agent gets of them. */
    quoted: quoteParts(words.text, words.parts),
    /** They go to people, who can give them back, and the box begins anew. */
    sends: () => { sent.set(words.text, words.parts); keep(NOTHING_PASTED); },
  };
}
