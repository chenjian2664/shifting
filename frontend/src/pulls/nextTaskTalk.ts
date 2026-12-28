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
import { useSyncExternalStore } from 'react';
import { shownPicks } from '../agents/composerPicks';
import { errorMessage } from '../errorMessage';
import { createListeners } from '../listeners';
import type { NextTaskDraft, NextTaskMessage, StepAction, StepPull } from './steps';

type NextTask = Extract<StepAction, { kind: 'TASK' }>;

/** Who writes the task down, which is who will do it. */
export type Writer = { agent: string; model: string; effort: string | null };

/** The next task of a pull request while it is being written: the user's words, what was said about it with the agent, and the task as it stands. */
export type Talk = {
  /** What stands in the box. Before anything was said it is the task itself. */
  words: string;
  /** `asks` marks what the button asked for a user who wrote nothing. */
  said: { role: NextTaskMessage['role']; text: string; asks?: true; read?: string[] }[];
  /** What the agent wrote down, as the user left it. */
  draft: NextTaskDraft | null;
  /** What the draft may retell, which the new task has to be told. */
  added: string[];
  /** What the user said the task is not for. */
  notFor: string[];
  editing: boolean;
  answering: { key: string; since: number } | null;
  /** Why the last message got no answer. */
  unanswered: string | null;
};

// They outlive the form and the page it is on, so an answer comes also while the user looks at something else.
const talks = new Map<string, Talk>();
const { subscribe, notify } = createListeners();

/** The backend's NextTaskDrafts.MAX_TEXT. */
export const MOST_WORDS = 8_000;

const refOf = (pick: string): string | undefined => shownPicks(pick).picks[0]?.ref;
/** A pick as people read it: the title and the number. */
export const pickName = (pick: string): string => shownPicks(pick).text;

/** What the task is called until it starts: the first line of what it is asked, without the marks of a paste. */
export function titleOf(words: string): string {
  const line = shownPicks(words).text.replace(/[“”]/g, '').trim().split('\n')[0];
  return line.length <= 80 ? line : `${line.slice(0, 80).replace(/\s+\S*$/, '')}…`;
}

/** A step as it is saved, or an empty one, as the talk goes on from it. */
export const talkOf = ({ title, text, draft }: NextTask): Talk => ({
  words: draft == null ? text : '', said: [], draft: draft == null ? null : { title, text, delivers: draft.works }, added: draft?.added ?? [], notFor: [], editing: false, answering: null, unanswered: null,
});

/** Whether nothing was done to it, so that what stands in the step counts. */
const isIdle = (talk: Talk, start: Talk): boolean => JSON.stringify({ ...talk, editing: false }) === JSON.stringify(start);

/** Whether something waits there that the step does not have. */
export const hasTalk = (key: string): boolean => talks.has(key);
export const hasTalkAt = (start: string): boolean => [...talks.keys()].some(key => key.startsWith(start));

export const useTalk = (key: string): Talk | undefined => useSyncExternalStore(subscribe, () => talks.get(key), () => talks.get(key));

const set = (key: string, talk: Talk | undefined): void => {
  if (talk === undefined) talks.delete(key);
  else talks.set(key, talk);
  notify();
};

/** `start` is how the step has it. A talk that is back there is none, so words that the step gets meanwhile are not hidden by it. */
export function changeTalk(key: string, start: Talk, change: Partial<Talk>): void {
  const next = { ...(talks.get(key) ?? start), ...change };
  set(key, isIdle(next, start) && !next.editing ? undefined : next);
}

/** A form that folds away with its words open and unchanged leaves nothing behind. */
export function restTalk(key: string, start: Talk): void {
  const talk = talks.get(key);
  if (talk !== undefined && isIdle(talk, start)) set(key, undefined);
}

/** Forgets it, once the step is saved or the user lets go of it. */
export function dropTalk(key: string): void {
  const answering = talks.get(key)?.answering ?? null;
  set(key, undefined);
  if (answering !== null) void window.bridge.stopNextTaskDraft(answering.key).catch(() => {});
}

/** What Add plans: what was written down, or else the user's own words. A title that somebody gave the step stays as long as its words do. */
export function taskOf(talk: Talk, { title, text, draft }: NextTask): Pick<NextTask, 'title' | 'text' | 'draft'> {
  if (talk.draft !== null) return { title: talk.draft.title, text: talk.draft.text, draft: { works: talk.draft.delivers, added: talk.added } };
  // Asked and not answered yet, or answered with nothing to do: what they asked is still what they want.
  const own = [...talk.said.filter(({ role, asks }) => role === 'USER' && asks !== true).map(said => said.text), ...talk.said.length === 0 || talk.words.trim() !== '' ? [talk.words] : []].join('\n\n');
  return { title: draft != null || title === '' || title === titleOf(text) ? titleOf(own) : title, text: own, draft: null };
}

/** Why the task cannot be added as it stands, although there is one. */
export const holdsAdd = (talk: Talk | undefined): string | null => talk === undefined ? null : talk.answering !== null ? 'Wait for the answer or stop it'
  : talk.said.length > 0 && talk.words.trim() !== '' || talk.draft !== null && talk.words.trim() !== '' ? 'Send your last words or clear them first' : null;

/** What the user asks when they press Talk it over and wrote nothing. */
export const whatIsLeft = ({ stands }: StepPull): string => `What is left to do ${stands === 'MERGED' ? 'now that this is merged' : stands === 'CLOSED' ? 'now that this is closed' : 'once this merges'}?`;

/** Sends what stands in the box, or asks what is left. */
export function say(key: string, start: Talk, place: { workspaceId: string; number: number }, writer: Writer, left: string): void {
  const talk = talks.get(key) ?? start;
  if (talk.answering !== null) return;
  const words = talk.words.trim();
  // Who only asks what is left says nothing that the task is asked to do.
  set(key, { ...talk, words: '', editing: false, said: [...talk.said, words === '' ? { role: 'USER', text: left, asks: true } : { role: 'USER', text: words }] });
  void ask(key, place, writer);
}

/** The talk as the agent reads it: with the task as the user left it, also when it was written down in an earlier talk or one of its fields is empty by now. */
function messagesOf({ said, draft }: Talk): NextTaskMessage[] {
  const messages = said.map(({ role, text }): NextTaskMessage => ({ role, text, draft: null }));
  if (draft === null) return messages;
  const shown = { ...draft, title: draft.title.trim() || 'Untitled', text: draft.text.trim() || 'Nothing is written yet.' };
  const last = messages.findLastIndex(({ role }) => role === 'AGENT');
  return last < 0 ? [{ role: 'AGENT', text: 'This is the task so far.', draft: shown }, ...messages] : messages.with(last, { ...messages[last], draft: shown });
}

/** Has the agent answer the talk, which ends with the user's words. */
export async function ask(key: string, { workspaceId, number }: { workspaceId: string; number: number }, writer: Writer): Promise<void> {
  const talk = talks.get(key);
  if (talk === undefined || talk.answering !== null) return;
  const answer = crypto.randomUUID();
  const own = () => { const now = talks.get(key); return now?.answering?.key === answer ? now : undefined; };
  set(key, { ...talk, editing: false, answering: { key: answer, since: Date.now() }, unanswered: null });
  try {
    const reply = await window.bridge.draftNextTask(workspaceId, number, { key: answer, ...writer, messages: messagesOf(talk), added: talk.added });
    const now = own();
    if (now === undefined) return;
    const written = reply.draft;
    const draft = written === null ? now.draft : { ...written, delivers: written.delivers !== null && now.notFor.includes(refOf(written.delivers) ?? '') ? null : written.delivers };
    // What the user let go of is still in the words, so it stays among what the task is told of.
    const added = [...new Set([...now.added, ...reply.added, ...written?.delivers != null && draft?.delivers === null ? [written.delivers] : []])];
    set(key, { ...now, answering: null, draft, added, said: [...now.said, { role: 'AGENT', text: reply.message, read: reply.read }] });
  }
  catch (failure) {
    const now = own();
    if (now !== undefined) set(key, { ...now, answering: null, unanswered: errorMessage(failure) });
  }
}

/** Stops the answer and gives the words back, unless others were typed meanwhile. */
export function stop(key: string): void {
  const talk = talks.get(key);
  if (talk === undefined || talk.answering === null) return;
  void window.bridge.stopNextTaskDraft(talk.answering.key).catch(() => {});
  const last = talk.said.at(-1);
  set(key, { ...talk, answering: null, ...last !== undefined && talk.words === '' ? { said: talk.said.slice(0, -1), words: last.asks === true ? '' : last.text } : { unanswered: 'Stopped.' } });
}

/** The task is not for this. The agent may still name it, but does not put it back. */
export function letGo(key: string, start: Talk): void {
  const talk = talks.get(key) ?? start;
  const works = talk.draft?.delivers ?? null;
  if (talk.draft === null || works === null) return;
  // Its text stays in the draft, so the task still has to be told what that is from.
  set(key, { ...talk, draft: { ...talk.draft, delivers: null }, added: [...new Set([...talk.added, works])], notFor: [...talk.notFor, refOf(works) ?? ''] });
}
