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
import { Button } from '@shifting/ui/slate';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '../errorMessage';
import { pullRequestAttentionKey } from '../home/attention';
import { recordAttentionAction } from '../home/useAttentionVisit';
import type { PullRequestDetailDto, PullRequestDto } from '../types';
import BetterWordsButton from './BetterWordsButton';
import MarkdownBody, { toggleMarkdownTask } from './MarkdownBody';
import MarkdownEditor, { writesElsewhere } from './MarkdownEditor';
import { asPosted } from './wordsPictures';
import type { PullDetailUpdater } from './pullDetail';
import { usePullRequestBridge } from './PullRequestWorkspace';
import { useReviewDraft } from './ReviewDrafts';

/**
 * The pull request's description: `text` draws it, with its task list to tick, and `edit` puts `editor` in its place for whoever may change it.
 * Its user is keyed by the pull request.
 */
export function usePullDescription(pr: Pick<PullRequestDto, 'origin'>, detail: PullRequestDetailDto, onDetailUpdate: PullDetailUpdater):
{ body: string; text: ReactNode; editor: ReactNode; edit: (() => void) | undefined; error: ReactNode } {
  const bridge = usePullRequestBridge();
  const serverBody = detail.body ?? '';
  const [localBody, setLocalBody] = useState<string | null>(null);
  /** What is being written, and the description it was opened on. */
  const [draft, setDraft] = useReviewDraft<{ base: string; body: string } | null>('description', null);
  const [opened, setOpened] = useState(false);
  /** The description as the host has it, while a new one is on its way there. */
  const [standing, setStanding] = useState<string | null>(null), saving = standing !== null;
  const [error, setError] = useState<string | null>(null);
  const writeInFlight = useRef(false);
  const body = localBody ?? serverBody;
  const [preview, setPreview] = useState(false);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const canEdit = detail.viewerCanWrite || pr.origin === 'AUTHORED';

  useEffect(() => {
    if (!saving && localBody === serverBody) setLocalBody(null);
  }, [localBody, saving, serverBody]);

  const persistBody = async (nextBody: string) => {
    if (writeInFlight.current || nextBody === body) return false;
    const previousLocal = localBody;
    const previousBody = previousLocal ?? detail.body;
    writeInFlight.current = true;
    setStanding(previousBody ?? '');
    setError(null);
    setLocalBody(nextBody);
    onDetailUpdate(detail.repo, detail.number, current => ({ ...current, body: nextBody }));
    try {
      await bridge.updatePrDescription(detail.repo, detail.number, nextBody);
      recordAttentionAction(pullRequestAttentionKey(detail), 'update');
      const posted = asPosted(nextBody);
      setLocalBody(current => current === nextBody ? posted : current);
      onDetailUpdate(detail.repo, detail.number, current => ({ ...current, body: posted }));
      return true;
    }
    catch (failure) {
      onDetailUpdate(detail.repo, detail.number, current => current.body === nextBody
        ? { ...current, body: previousBody }
        : current);
      setLocalBody(current => current === nextBody ? previousLocal : current);
      // An edit that was opened on the words that were not saved goes on from the ones they were to replace.
      setDraft(current => current?.base === nextBody ? { ...current, base: body } : current);
      setError(`Could not update description. ${errorMessage(failure)}`);
      return false;
    }
    finally {
      writeInFlight.current = false;
      setStanding(null);
    }
  };

  const saveEdit = async () => {
    if (draft === null) return;
    if (body !== draft.base) {
      setError('The description changed while you were editing. Reopen the editor to use the latest version.');
      return;
    }
    setDraft(null);
    if (await persistBody(draft.body)) return;
    if (writesElsewhere(null)) setOpened(false);
    // Not saved, they come back, unless others are being written by now.
    setDraft(current => current ?? draft);
  };

  return {
    body,
    text: <MarkdownBody posted={standing ?? true} body={body || 'No description provided.'} repository={detail.repo} tasksDisabled={saving}
      onTaskToggle={canEdit ? (taskIndex, checked) => {
        const nextBody = toggleMarkdownTask(body, taskIndex, checked);
        if (nextBody !== body) void persistBody(nextBody);
      } : undefined} />,
    editor: draft !== null && <MarkdownEditor className="pr-description-editor" ariaLabel="Pull request description" pictures={{ page: detail.htmlUrl, until: 'you save it' }}
      value={draft.body} onChange={next => setDraft({ ...draft, body: next })} repository={detail.repo} busy={saving} autoFocus={opened}
      textareaRef={editorRef} preview={preview} onPreviewChange={setPreview} onSubmit={() => { void saveEdit(); }}
      betterWords={<BetterWordsButton text={draft.body} textareaRef={editorRef} repository={detail.repo} disabled={saving || preview}
        onError={failure => setError(failure === null ? null : errorMessage(failure))} />}>
      <Button variant="ghost" type="button" disabled={saving} onClick={() => {
        setDraft(null);
        setError(null);
      }}>Cancel</Button>
      <Button type="button" disabled={saving || draft.body === body} onClick={() => { void saveEdit(); }}>Save</Button>
    </MarkdownEditor>,
    edit: canEdit ? () => {
      setDraft({ base: body, body });
      setOpened(true);
      setError(null);
      setPreview(false);
    } : undefined,
    error: error && <div className="pr-description__error" role="alert">{error}</div>,
  };
}
