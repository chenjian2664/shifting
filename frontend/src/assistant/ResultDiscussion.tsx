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
import { useMemo, useRef, useState } from 'react';
import { LockKeyhole, MessageCircleQuestion, X } from 'lucide-react';
import { AttachButton } from '../agents/AddWork';
import Composer from '../Composer';
import { IconButton } from '../cards/Card';
import { DiscussionsPanel } from '../agents/discussions/DiscussionsPanel';
import { DiscussionLesson } from '../agents/discussions/DiscussionLesson';
import type { TaskDiscussionDto } from '../agents/discussions/contracts';
import { useTaskDiscussions } from '../agents/discussions/useTaskDiscussions';
import { useComposerLesson, type ComposerLesson } from '../pulls/guide/useComposerLesson';
import { reviewThreadBridge } from '../pulls/PrivateThread';
import { unsentWords, useReviewDraft } from '../pulls/ReviewDrafts';
import type { AssistantReportDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { lessonSubject } from './useAssistantLesson';
import { useQuestionFiles } from './questionFiles';

/** A finished task's or review's result, whose turn its private discussion is anchored to, can be asked about. */
export const askable = ({ target, sourceTurnId, state }: AssistantReportDto): boolean =>
  sourceTurnId !== null && target.id !== null && target.workspaceId !== null && (target.kind === 'TASK' || target.kind === 'REVIEW') && state !== 'PROGRESS';

/**
 * Questions use the work's private, read-only discussion, anchored by the server to this exact result. It opens with questions drawn
 * from the card, each sent with one click, and says what it can see.
 */
export function ResultDiscussion({ report, suggestions, scope, placeholder, onClose }: {
  report: AssistantReportDto;
  suggestions: string[];
  /** The panel's heading, such as "Ask about this review". */
  scope: string;
  placeholder: string;
  onClose: () => void;
}) {
  const { target, sourceTurnId } = report;
  // Its card goes with the bar or the page it stands on.
  const [question, setQuestion] = useReviewDraft('question', '', unsentWords('result', String(sourceTurnId)));
  const [writing, setWriting] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const files = useQuestionFiles(`result:${sourceTurnId}`, box);
  const { busy: sending, error: failure, run } = useAsyncAction();
  const [created, setCreated] = useState<TaskDiscussionDto | null>(null);
  const focus = useMemo(() => created === null ? null : { id: created.id }, [created]);
  const bridge = useMemo(() => target.kind === 'REVIEW' && target.id !== null ? reviewThreadBridge(target.id) : undefined, [target.kind, target.id]);
  const query = target.id === null || target.workspaceId === null ? null : { taskId: target.id, workspaceId: target.workspaceId };
  const guide = useComposerLesson({
    subject: query, title: target.repo,
    context: () => [report.assessment, ...report.evidence].filter(Boolean).join('\n'),
  });
  const discussions = useTaskDiscussions(query, { bridge });
  if (sourceTurnId === null || query === null || !askable(report)) return null;
  // The result and its replies share a reader. A review id resolves to a PR revision or the task under review.
  const learn: ComposerLesson = target.kind === 'TASK' ? guide : {
    ...guide,
    start(text, accepted, added, override) {
      if (!guide.matches(text)) return false;
      if (!sending) void run(async () => {
        const subject = await lessonSubject(query.workspaceId, `review:${target.id}`);
        guide.start(text, accepted, added, { ...override, subject });
      });
      return true;
    },
  };
  const learning = learn.matches(question);
  const saved = discussions.discussions.filter(discussion => discussion.turnId === sourceTurnId || discussion.id === created?.id);
  const rows = created === null || saved.some(discussion => discussion.id === created.id) ? saved : [...saved, created];
  const ask = async (text: string) => {
    const asked = text.trim();
    if (asked === '' || sending) return;
    if (text === question && learn.start(asked, () => {
      setQuestion(now => now.trim() === asked ? '' : now);
      files.clear();
    }, files.files)) return;
    await run(async () => {
      const discussion = await files.send(added => window.bridge.askAssistantResult(target, sourceTurnId, asked, ...added === undefined ? [] : [added]));
      setCreated(discussion);
      // The card can have been opened again meanwhile, and other words written there. They were not asked yet.
      setQuestion(now => now.trim() === asked ? '' : now);
      setWriting(false);
      await discussions.refresh();
    });
  };
  return <div className="assistant-ask" role="group" aria-label={scope}>
    {learn.reader}
    <div className="assistant-ask__head">
      <MessageCircleQuestion size={14} aria-hidden="true" /><span>{scope}</span><span className="assistant-spacer" />
      <IconButton label="Close" title="Close" onClick={onClose}><X size={14} aria-hidden="true" /></IconButton>
    </div>
    {rows.length > 0 && <DiscussionLesson value={learn}>
      <DiscussionsPanel discussions={{ ...discussions, discussions: rows }} repository={target.repo} focus={focus} />
    </DiscussionLesson>}
    {rows.length === 0 && suggestions.length > 0 && <div className="assistant-options">
      {suggestions.map(suggestion => <button key={suggestion} type="button" className="assistant-option" disabled={sending} onClick={() => void ask(suggestion)}>{suggestion}</button>)}
    </div>}
    {/* A discussion takes the further questions, but for one that is written here already. */}
    {(rows.length === 0 || writing || question !== '' || files.any) && <Composer variant="thin" inputRef={box} autoFocus={suggestions.length === 0} aria-label={scope} placeholder={placeholder}
      value={question} onChange={event => { setWriting(true); setQuestion(event.target.value); }} readOnly={sending} busy={sending}
      onSubmit={() => { void ask(question); }} submitShortcut="mod-enter" submitEnabled={!sending && !discussions.busy && question.trim() !== ''}
      submitLabel={learning ? 'Start lesson' : 'Ask'} submitContent={learning ? 'Learn' : 'Ask'}
      onPaste={files.paste} header={files.chips} add={<AttachButton title="Add files or photos (⌘U)" enabled={!sending} onAttach={files.attach} />}
      end={<span className="assistant-dim assistant-ask__scope"><LockKeyhole size={12} aria-hidden="true" />Reads the result and the code · private</span>} />}
    {(files.error ?? failure ?? discussions.error) !== null && <p className="assistant-error" role="alert">{files.error ?? failure ?? discussions.error}</p>}
  </div>;
}
