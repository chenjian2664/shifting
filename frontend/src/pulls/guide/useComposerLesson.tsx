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
import { Button, Failure, Loading } from '@shifting/ui/slate';
import { GraduationCap } from 'lucide-react';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Composer from '../../Composer';
import { errorMessage } from '../../errorMessage';
import { useModalDialog } from '../../useModalDialog';
import type { GuideSubject } from './contracts';
import { learnIntent } from './learnIntent';
import { lessonPull, resolveLessonPull, type LessonPull } from './lessonPull';
import type { GuideOpening } from './useGuideSession';
import './composerLesson.css';

const PullGuide = lazy(() => import('./PullGuide'));

type Files = readonly { id: string; title: string }[];
type Location = {
  subject: GuideSubject | null;
  title: string | null;
  pull?: LessonPull;
  backLabel?: string;
};
type Source = Location & {
  context?: string | (() => string);
  files?: Files;
};

export type ComposerLesson = {
  matches: (text: string) => boolean;
  start: (text: string, onAccepted?: () => void, files?: Files, override?: { subject?: GuideSubject; context?: string }) => boolean;
  reader: ReactNode;
};

type Lesson = Location & { goal: string; opening: GuideOpening };

function newSubject(source: GuideSubject): GuideSubject {
  const id = crypto.randomUUID();
  if ('topicId' in source) return { workspaceId: source.workspaceId, topicId: id };
  const subject = { ...source, lessonId: id };
  if ('revision' in subject) delete subject.revision;
  return subject;
}

/** Capture the visible source once, before a running task, review or conversation advances. */
export function useComposerLesson({ subject, context, files, ...location }: Source): ComposerLesson {
  const [lesson, setLesson] = useState<Lesson | null>(null);
  return {
    matches: text => (subject !== null || text.trimStart().startsWith('/')) && learnIntent(text) !== null,
    start(text, onAccepted, attachments = files, override) {
      const goal = learnIntent(text);
      const source = override?.subject ?? subject;
      if (goal === null || (!source && !text.trimStart().startsWith('/'))) return false;
      const conversation = typeof context === 'function' ? context() : context;
      const excerpt = [override?.context, conversation].filter(Boolean).join('\n\n').trim();
      const opening = {
        context: excerpt.length > 8000 ? excerpt.slice(0, 7999) + '…' : excerpt || undefined,
        files: attachments?.map(({ id, title }) => ({ id, title })),
        onAccepted,
      };
      setLesson({ ...location, subject: source && newSubject(source), goal, opening });
      return true;
    },
    reader: lesson && createPortal(<ComposerLessonWindow lesson={lesson} onClose={() => setLesson(null)} />, document.body),
  };
}

function ComposerLessonWindow({ lesson, onClose }: { lesson: Lesson; onClose: () => void }) {
  const dialog = useModalDialog();
  const { subject, title } = lesson;
  const [goal, setGoal] = useState(lesson.goal);
  const valid = !!goal.trim() && goal.trim().length <= 3000;
  const [ready, setReady] = useState(valid && !!subject);
  return <dialog ref={dialog} data-soft="dialog" aria-label="Learn" className={ready ? 'pg-window' : 'sh-confirm-dialog pg-prompt'}
    onClick={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }} onKeyDown={event => event.stopPropagation()}>
    {ready && subject
      ? <Suspense fallback={<div className="pg-window__status"><Loading>Opening lesson…</Loading></div>}>
        <LessonReader {...lesson} subject={subject} goal={goal.trim()} onClose={onClose} />
      </Suspense>
      : <>
        <div className="pg-prompt__head">
          <strong><GraduationCap size={16} />Learn</strong>
          <Button type="button" variant="ghost" size="xs" onClick={onClose}>{subject ? 'Cancel' : 'Close'}</Button>
        </div>
        {subject ? <>
          {title && <p className="pg-prompt__source">{'number' in subject && `#${subject.number} · `}{title}</p>}
          <h2 className="sh-confirm-dialog__title">What would you like to learn?</h2>
          <Composer variant="thin" aria-label="Learning goal" value={goal} onChange={event => setGoal(event.target.value)}
            placeholder={'topicId' in subject ? 'Teach me a topic from scratch…' : 'Start with the basics, then trace one example through the code…'}
            submitLabel="Start lesson" submitTitle="Start lesson (Enter)" submitEnabled={valid} onSubmit={() => { if (valid) setReady(true); }} />
          {goal.trim().length > 3000 && <p role="alert">Shorten the goal to 3,000 characters to start.</p>}
          <p>Find your lesson and its questions in Learn → Lessons.</p>
        </> : <p role="alert">No learning context is available yet. Open a workspace or wait for the current view to load and try again.</p>}
      </>}
  </dialog>;
}

function LessonReader({ subject, title, goal, opening, pull, backLabel = 'Back to conversation', onClose }: Lesson & { subject: GuideSubject; onClose: () => void }) {
  const [resolved, setResolved] = useState<{ subject: GuideSubject; title: string | null }>();
  const [problem, setProblem] = useState<string>();
  const [reference] = useState(() => 'topicId' in subject && (pull ?? lessonPull(goal)));
  useEffect(() => {
    if (!reference || !('topicId' in subject) || problem) return;
    let here = true;
    void resolveLessonPull(subject.workspaceId, reference, subject.topicId).then(
      value => { if (here) setResolved(value); },
      error => { if (here) setProblem(errorMessage(error)); });
    return () => { here = false; };
  }, [subject, reference, problem]);
  if (reference && !resolved) return <div className="pg-window__status">
    {problem ? <Failure title="Couldn’t open this change" why={problem} onRetry={() => setProblem(undefined)} />
      : <Loading>Opening #{reference.number}…</Loading>}
    <Button variant="outline" size="sm" onClick={onClose}>{backLabel}</Button>
  </div>;
  const source = resolved?.subject ?? subject;
  return <PullGuide subject={source} scope={JSON.stringify(source)} title={resolved?.title || title || goal} topic={goal} opening={opening}
    active beside={false} backLabel={backLabel} onClose={onClose} />;
}
