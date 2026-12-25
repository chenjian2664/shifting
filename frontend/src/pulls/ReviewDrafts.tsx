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
import { createListeners } from '../listeners';
import { changeSavedComment, type PendingCommentChange } from './pendingReviewComment';
import type { InlineReviewCommentDto } from '../types';
import { createContext, useCallback, useContext, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';

export type PendingReviewCommentChange = (change: PendingCommentChange) => void | Promise<void>;
export const PendingReviewComments = createContext<{ target: { repo: string; number: number } | null; comments: InlineReviewCommentDto[]; onChange: PendingReviewCommentChange } | null>(null);

/** Where words that are not sent are kept, so they outlast the part of the page they are written in, or the window too where it `lasts`. */
export type DraftStorage = { read: (key: string) => unknown; write: (key: string, value: unknown) => void; keys: () => Iterable<string>; listen: (hear: () => void) => () => void; lasts: boolean };
export const ReviewDraftStorage = createContext<DraftStorage | null>(null);

/** Keeps drafts in memory, the same for every part that shows them; `disk` holds them for the next window too. */
export function draftStorage(disk?: Pick<DraftStorage, 'read' | 'write'>): DraftStorage {
  const drafts = new Map<string, unknown>();
  const { subscribe, notify } = createListeners();
  return {
    read: key => {
      if (disk !== undefined && !drafts.has(key)) drafts.set(key, disk.read(key));
      return drafts.get(key);
    },
    write: (key, value) => {
      drafts.set(key, value);
      disk?.write(key, value);
      notify();
    },
    keys: () => drafts.keys(),
    listen: subscribe,
    lasts: disk !== undefined,
  };
}

const unsent = new Map<string, DraftStorage>();

/** What is written about a pull request, an issue or a ticket and not sent, for as long as the app runs: another view, subject or page loses none of it. */
export function unsentWords(place: string, id: number | string): DraftStorage {
  const subject = `${place}#${id}`;
  const words = unsent.get(subject) ?? draftStorage();
  unsent.set(subject, words);
  return words;
}

/** A pull request by its row, which stays when its repository moves and is another one on another server, or an issue by its place. */
export type Subject = { id: number | string; number: number };
/** The number belongs to it, since the id of a row is given out again once the row is deleted. */
export const wordsOf = ({ id, number }: Subject): DraftStorage => unsentWords(String(id), number);

/** State that is `kept` where it says, else where the page keeps its drafts, or with the part itself where the page keeps none. */
export function useReviewDraft<T>(key: string, initial: T, kept?: DraftStorage): [T, Dispatch<SetStateAction<T>>] {
  const page = useContext(ReviewDraftStorage);
  const [own] = useState(() => draftStorage());
  const storage = kept ?? page ?? own;
  const read = useCallback(() => storage.read(key) as T | undefined, [key, storage]);
  const written = useSyncExternalStore(storage.listen, read, read);
  const unwritten = useRef(initial);
  unwritten.current = initial;
  const update = useCallback<Dispatch<SetStateAction<T>>>(next => {
    const current = read();
    const value = typeof next === 'function' ? (next as (previous: T) => T)(current === undefined ? unwritten.current : current) : next;
    storage.write(key, Object.is(value, unwritten.current) ? undefined : value);
  }, [key, read, storage]);
  return [written === undefined ? initial : written, update];
}

/**
 * Where what is written on the card of a comment or a finding is kept: with that comment or finding, so it is there on every page that draws the
 * card, and the review's sheet finds it. A window whose drafts last keeps it with those.
 */
export function useCardWords(id: string): DraftStorage {
  const page = useContext(ReviewDraftStorage);
  return page?.lasts === true ? page : unsentWords('card', id);
}

const changeKey = (id: string | undefined) => `pending:${id}:edit`;
/** `comment` is as it was when Edit was chosen. */
type PendingEdit = { comment: InlineReviewCommentDto; body: string };
const FINDING_PARTS = ['composer', 'remember', 'text', 'edit'] as const;
export const findingKey = (id: string, part: typeof FINDING_PARTS[number]) => `finding:${id}:${part}`;
/** What the text of a finding that waits in the review said when Edit was chosen, and in which version of its draft. */
export type FindingEdit = { from: string; version: number };

type WaitingComment = { id: string; findingId: string | null; body: string };

/** What somebody is still changing a comment that waits for the review to, there or on the finding it came from. One that was only opened is no change. */
export function changeTo({ id, findingId, body }: WaitingComment): string | null {
  const changed = (from: string, to: string) => ![from.trim(), body.trim()].includes(to.trim());
  const comment = unsentWords('card', id).read(changeKey(id)) as PendingEdit | null | undefined;
  if (comment != null && changed(comment.comment.body, comment.body)) return comment.body;
  if (findingId === null) return null;
  const words = unsentWords('card', findingId), finding = words.read(findingKey(findingId, 'edit')) as FindingEdit | null | undefined;
  const text = words.read(findingKey(findingId, 'text')) as string | undefined ?? '';
  return finding != null && changed(finding.from, text) ? text : null;
}

/** Lets go of a change that was settled elsewhere. One that was written on since is another change, which stays. */
export function settleChange(item: WaitingComment, change: string): void {
  if (changeTo(item) !== change) return;
  const comment = unsentWords('card', item.id), edit = comment.read(changeKey(item.id)) as PendingEdit | null | undefined;
  if (edit?.body === change) comment.write(changeKey(item.id), undefined);
  else if (item.findingId !== null) for (const part of FINDING_PARTS) unsentWords('card', item.findingId).write(findingKey(item.findingId, part), undefined);
}

/**
 * An edit of a comment that waits for the review, which goes with the comment wherever newer code puts it. It keeps the comment as it was
 * first shown, so a change made elsewhere meanwhile is refused instead of being written over. Only where it was `opened` it takes the keyboard.
 */
export function usePendingCommentEdit(comment: InlineReviewCommentDto, change: PendingReviewCommentChange) {
  const [edit, setEdit] = useReviewDraft<PendingEdit | null>(changeKey(comment.draftItemId), null, useCardWords(comment.draftItemId ?? ''));
  const [opened, setOpened] = useState(false);
  const write = (body: string | null) => setEdit(body === null ? null : { comment: edit?.comment ?? comment, body });
  return {
    body: edit?.body ?? null,
    opened,
    open: () => { setOpened(true); write(comment.body); },
    write,
    save: async () => {
      if (edit === null) return;
      await change(changeSavedComment(edit.comment, edit.body));
      // What was written since goes on from what the comment says now.
      setEdit(current => current === null || current.body === edit.body ? null : { ...current, comment: { ...current.comment, body: edit.body.trim() } });
    },
    discard: async () => {
      await change(changeSavedComment(comment, null));
      setEdit(null);
    },
  };
}
