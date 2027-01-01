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
import type { RefObject } from 'react';
import type { AddedFile } from '../types';
import { dropFiles, useMessageFiles, type MessageFile } from './MessageFiles';
import { keepUnsentFiles, useUnsentFiles } from './unsent';

/** Files as they go with their words; undefined for none, so words alone are sent as they always were. */
export const added = (files: readonly MessageFile[]): AddedFile[] | undefined => files.length === 0 ? undefined : files.map(({ id, title }) => ({ id, title }));

/** What a question gives beside its words, for a call that takes them last. */
export const given = (shared: string[] | undefined, files: AddedFile[] | undefined): [shared?: string[], files?: AddedFile[]] =>
  files !== undefined ? [shared, files] : shared === undefined || shared.length === 0 ? [] : [shared];

/**
 * The files of a box that keeps its words until its question was taken, which wait under `id` like them: they go once it was, and stay when it
 * was refused.
 */
export function useQuestionFiles(id: string, inputRef: RefObject<HTMLTextAreaElement | null>, kept = 0) {
  const files = useUnsentFiles(id);
  const clear = (sent: readonly MessageFile[] = files) => {
    keepUnsentFiles(id, now => now.filter(file => !sent.includes(file)));
    dropFiles(sent);
  };
  return {
    ...useMessageFiles({ files, kept, change: update => keepUnsentFiles(id, update), inputRef }),
    files,
    any: files.length > 0,
    ids: files.map(file => file.id),
    /** Takes them out of the box with words that leave it at once; `back` returns them when those were refused. */
    take: (): readonly MessageFile[] => {
      keepUnsentFiles(id, () => []);
      return files;
    },
    back: (sent: readonly MessageFile[]) => keepUnsentFiles(id, now => [...sent, ...now]),
    clear: () => clear(),
    send: async <T,>(ask: (files: AddedFile[] | undefined) => Promise<T>): Promise<T> => {
      const answer = await ask(added(files));
      clear(files);
      return answer;
    },
  };
}

export type QuestionFiles = ReturnType<typeof useQuestionFiles>;
