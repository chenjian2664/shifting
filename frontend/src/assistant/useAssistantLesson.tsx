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
import { useLayoutEffect, useRef, useState } from 'react';
import RepositoryPicker, { type RepositoryChoice } from '../agents/RepositoryPicker';
import { LEARN_COMMAND } from '../agents/useTaskSuggestions';
import type { GuideSubject } from '../pulls/guide/contracts';
import { learnIntent } from '../pulls/guide/learnIntent';
import { resolveLessonPull } from '../pulls/guide/lessonPull';
import { useComposerLesson } from '../pulls/guide/useComposerLesson';
import type { AssistantItemDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import type { MessageFile } from './MessageFiles';

export const recentChat = (items: readonly AssistantItemDto[]) => items.filter(item => item.kind === 'USER' || item.kind === 'REPLY')
  .slice(-4).map(item => `${item.kind}: ${item.text.slice(0, 650)}`).join('\n');

/** Resolve a revision only when the learner asks. The Assistant's on-screen refs don't carry a head. */
export async function lessonSubject(workspaceId: string, ref: string | null): Promise<GuideSubject> {
  if (ref?.startsWith('task:')) return { workspaceId, taskId: ref.slice(5) };
  if (ref?.startsWith('review:')) {
    const review = await window.bridge.getAgentReview(ref.slice(7));
    if (review.workspaceId !== workspaceId) throw new Error('Open the review in its workspace to start this lesson.');
    if (review.number === null) {
      if (review.sourceTaskId) return { workspaceId, taskId: review.sourceTaskId };
      return { workspaceId, topicId: '' };
    }
    if (review.observedHeadSha) return { workspaceId, repo: review.repo, number: review.number, head: review.observedHeadSha };
    ref = `pr:${review.repo}#${review.number}`;
  }
  const pull = ref && /^pr:(?:[^:]+:)?([^#]+)#(\d+)$/.exec(ref);
  if (!pull) return { workspaceId, topicId: '' };
  return (await resolveLessonPull(workspaceId, { repo: pull[1], number: Number(pull[2]) })).subject;
}

/** The global Assistant has no default repository. A named one must match exactly one watched workspace. */
async function namedWorkspace(tag: string) {
  const list = await window.bridge.listWorkspaces();
  const matches = list.filter(({ monitoredOwner, monitoredRepo }) =>
    [monitoredRepo, `${monitoredOwner}/${monitoredRepo}`].some(name => name.toLowerCase() === tag.toLowerCase()));
  if (matches.length !== 1) throw new Error('Name a watched repository using @repo-owner/name.');
  return matches[0].id;
}

export function useAssistantLesson({ text, workspaceId, ref, title, context, files, onAccepted, disabled, selected, enabled = true }: {
  text: string; workspaceId?: string | null; ref?: string | null; title: string | null; context: () => string; files: readonly MessageFile[];
  onAccepted: () => void; disabled: boolean; enabled?: boolean;
  /** The top bar already has its own repository picker. */
  selected?: RepositoryChoice | null;
}) {
  const [picked, setPicked] = useState<RepositoryChoice | null>(null);
  const named = /^@repo-(\S+)\s+/i.exec(text.trim());
  const words = named ? text.trim().slice(named[0].length) : text.trim();
  const space = selected?.id ?? workspaceId ?? picked?.id;
  const learning = (enabled || words.startsWith('/')) && learnIntent(words) !== null;
  const excerpt = learning ? context() : '';
  const learn = useComposerLesson({ subject: space ? { workspaceId: space, topicId: '' } : null, title });
  const attachments = files.map(file => file.id).join(',');
  const { busy, error, setError, run } = useAsyncAction();
  const attempt = useRef(0);
  // A late preview must not take the learner away from a different message or a different page.
  useLayoutEffect(() => {
    setError(null);
    attempt.current++;
  }, [setError, disabled, text, space, workspaceId, ref, attachments, excerpt, title]);
  const start = () => {
    if (disabled || busy) return;
    const ticket = ++attempt.current;
    void run(async () => {
      const id = named ? await namedWorkspace(named[1]) : space;
      if (!id || ticket !== attempt.current) return;
      const same = id === workspaceId;
      const subject = await lessonSubject(id, same || (!workspaceId && ref?.startsWith('pr:')) ? ref ?? null : null);
      if (ticket === attempt.current) learn.start(words, onAccepted, files, { subject, context: !workspaceId || same ? excerpt : undefined });
    });
  };
  const missing = !space && !named;
  return {
    reader: learn.reader, learning,
    action: learning ? {
      submitLabel: 'Start lesson', submitTitle: 'Start lesson (Enter)', submitEnabled: !missing && !disabled && !busy,
      submitContent: <><LEARN_COMMAND.icon size={14} aria-hidden="true" />Learn</>, onSubmit: start,
    } : undefined,
    picker: learning && !workspaceId && !named && selected === undefined &&
      <RepositoryPicker selected={picked?.name ?? null} none="Choose repository" onSelect={setPicked} />,
    notice: learning && (error ? <p className="assistant-error" role="alert">{error}</p>
      : <p className="assistant-waiting-line" role="status"><LEARN_COMMAND.icon size={14} aria-hidden="true" />
        {missing ? 'Choose a repository for this lesson.' : busy ? 'Opening lesson…' : 'Start a lesson'}
      </p>),
  };
}
