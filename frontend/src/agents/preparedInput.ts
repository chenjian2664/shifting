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
import { useEffect, useRef } from 'react';
import type { About } from '../ContextChip';
import type { AgentAttachmentDto, AgentDraftAttachmentDto } from '../types';
import { closeCards } from '../closeCards';
import { withoutSecrets } from '../webPageRules';
import { createTaskDraft, type TaskDraft } from './model';
import { addToDraft, noteBlock, splitPages, type PageBlock } from './pageBlocks';

// ponytail: one small entry for each task opened in this window; let go of the empty ones if they pile up.
const drafts = new Map<string, TaskDraft>();

/** What is being written to a task. Every page of it holds the same, such as its card over the page that is kept, and it outlives them. */
export function draftOf(taskId: string): TaskDraft {
  const draft = drafts.get(taskId) ?? createTaskDraft();
  drafts.set(taskId, draft);
  return draft;
}

const pending = new Map<string, { text: string; attachments: AgentAttachmentDto[] }>();
const CHANGED = 'shifting:prepared-agent-input';

/** Local draft handoff only. The existing composer retains its explicit Send/Queue/Steer actions. */
export function prepareAgentInput(taskId: string, text: string, attachments: AgentAttachmentDto[] = []): void {
  const previous = pending.get(taskId);
  pending.set(taskId, { text: addToDraft(previous?.text ?? '', text), attachments: [...previous?.attachments ?? [], ...attachments] });
  window.dispatchEvent(new Event(CHANGED));
}

export function usePreparedAgentInput(taskId: string | null, append: (text: string, attachments: AgentAttachmentDto[]) => void): void {
  const receive = useRef(append);
  receive.current = append;
  useEffect(() => {
    if (!taskId) return;
    const take = () => {
      const draft = pending.get(taskId);
      if (draft === undefined) return;
      pending.delete(taskId);
      receive.current(draft.text, draft.attachments);
    };
    window.addEventListener(CHANGED, take); take();
    return () => window.removeEventListener(CHANGED, take);
  }, [taskId]);
}

/**
 * What waits for a new task's composer: words to add, pictures kept as drafts, and long page text kept in main by id. What the box is about and
 * the servers picked for it come back only with a box that was left.
 */
export type NewTaskInput = { text: string; images: AgentDraftAttachmentDto[]; pageIds: string[]; about?: About | null; mcpServerIds?: string[] };
const pendingNew = new Map<string, NewTaskInput>();

/** Keeps what a new task's composer in this workspace held unsent when it closed, for when it opens again. */
export function keepNewTaskInput(workspaceId: string, input: NewTaskInput): void {
  const previous = pendingNew.get(workspaceId);
  pendingNew.set(workspaceId, {
    text: addToDraft(previous?.text ?? '', input.text),
    images: [...previous?.images ?? [], ...input.images],
    pageIds: [...previous?.pageIds ?? [], ...input.pageIds],
    about: input.about ?? previous?.about,
    mcpServerIds: [...previous?.mcpServerIds ?? [], ...input.mcpServerIds ?? []],
  });
}

/** Hands a new task's composer in this workspace what a web page attached; it adds it when it opens, or at once if it is open. */
export function prepareNewTaskInput(workspaceId: string, input: NewTaskInput): void {
  keepNewTaskInput(workspaceId, input);
  window.dispatchEvent(new Event(CHANGED));
}

/** App's one listener goes to the workspace's new-task box, whatever is in front of it. */
export const OPEN_NEW_TASK = 'shifting:open-new-task';

/**
 * Puts something into a workspace's new-task box and shows the box, with the cursor in it. Nothing starts before the user sends it. False when
 * a card on screen stays for its unsaved work instead: then nothing was put there.
 */
export function openNewTask(workspaceId: string, input: NewTaskInput): Promise<boolean> {
  return new Promise(done => closeCards(() => {
    prepareNewTaskInput(workspaceId, input);
    window.dispatchEvent(new CustomEvent<string>(OPEN_NEW_TASK, { detail: workspaceId }));
    done(true);
  }, [], () => {
    // The main process holds what a page attached until a box takes it.
    if (input.images.length > 0) void window.bridge.discardAgentDraftAttachments(input.images.map(image => image.id)).catch(() => {});
    if (input.pageIds.length > 0) void window.bridge.discardPageTextDrafts(input.pageIds).catch(() => {});
    done(false);
  }));
}

// The lines of the pull requests that the user goes on from with a button, until a task has taken them.
const nextTasks = new Set<string>();

/** Opens the box of the task that goes on from a pull request, with the line that names it. */
export function openNextTask(workspaceId: string, text: string): void {
  closeCards(() => {
    splitPages(text).pages.forEach(page => { if (page.kind === 'pull') nextTasks.add(page.source); });
    void openNewTask(workspaceId, { text, images: [], pageIds: [] });
  });
}

/**
 * The pull request that the user chose to go on from. Such a line can also stand in a comment that they paste, and going on opens what the
 * pull request's tasks were given.
 */
export const nextTaskIn = (pages: PageBlock[]) =>
  pages.find((page): page is Extract<PageBlock, { kind: 'pull' }> => page.kind === 'pull' && nextTasks.has(page.source));

/** Once a task goes on from it, or the user left it out, the same line is no choice of theirs any more. */
export const endNextTask = (line: string): void => { nextTasks.delete(line); };

/**
 * A page Ask was about: the open page to read, or null when only its address goes, as a note of this title. Without a title nothing of the
 * page itself goes, only what was marked on it.
 */
export type AskedPage = { tabId: string | null; url: string; note: string | null; quote?: string };

/** What Ask hands a new task: the words, then each page with its text and links, or its address when it can't be read. */
export async function askedInput(words: string, pages: AskedPage[]): Promise<NewTaskInput> {
  const input: NewTaskInput = { text: words, images: [], pageIds: [] };
  // One after another: main holds the text of one page at a time.
  for (const { tabId, url, note, quote } of pages) {
    // The backend reads in the first line, and nowhere else, which page this is from. It is as private as that page.
    if (quote !== undefined) input.text = addToDraft(input.text, noteBlock('What I marked on the page', `From ${withoutSecrets(url)}\n${quote}`));
    if (note === null) continue;
    const read = tabId === null ? null
      : await window.bridge.readInAppPageText(tabId).then(() => window.bridge.attachPageTextDraft()).catch((): null => null);
    input.text = addToDraft(input.text, read?.text ?? noteBlock(note, withoutSecrets(url)));
    if (read?.pageId !== undefined) input.pageIds.push(read.pageId);
  }
  return input;
}

export function usePreparedNewTaskInput(workspaceId: string | null, append: (input: NewTaskInput) => void): void {
  const receive = useRef(append);
  receive.current = append;
  useEffect(() => {
    if (workspaceId === null) return;
    const take = () => {
      const input = pendingNew.get(workspaceId);
      if (input === undefined) return;
      pendingNew.delete(workspaceId);
      receive.current(input);
    };
    window.addEventListener(CHANGED, take); take();
    return () => window.removeEventListener(CHANGED, take);
  }, [workspaceId]);
}
