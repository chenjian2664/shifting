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
import { Button, Failure, Loading, Spinner } from '@shifting/ui/slate';
import { shortSha } from '@shifting/ui/displayText';
import { ArrowLeft, GraduationCap, PanelLeft, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import Composer from '../../Composer';
import { forgetCached, getCached, setCached } from '../../dataCache';
import { SummaryLine, Tile } from '../agent-review/parts';
import type { PendingReviewCommentChange } from '../ReviewDrafts';
import type { GuideSubject, GuideView } from './contracts';
import GuideReader from './GuideReader';
import { useGuideSession, type GuideOpening } from './useGuideSession';
import './guide.css';

type SubjectProps = { subject: GuideSubject; active: boolean };

function stale(view: GuideView, subject: GuideSubject) {
  return !!view.lesson && (view.version === 0 || ('head' in subject && view.lesson.head !== subject.head));
}

export function GuideRow({ start, subject, active, onOpen }: SubjectProps & { /** Before a review, among the ways to begin. */ start: boolean; onOpen: () => void }) {
  const [view, setView] = useState<GuideView | null>(null);
  useEffect(() => {
    if (!active || !window.bridge.getGuide) return;
    let here = true;
    void window.bridge.getGuide(subject).then(value => { if (here) setView(value); }, () => {});
    return () => { here = false; };
  }, [active, subject]);
  const lesson = view?.lesson;
  const changed = view && stale(view, subject);
  const chapter = lesson?.chapters.findIndex(item => item.key === lesson.moment?.scene) ?? -1;
  const description = changed ? 'Changed since your last visit' : view?.running ? 'Preparing the lesson…'
    : lesson ? (chapter < 0 ? 'Return to your lesson' : `Resume at topic ${chapter + 1} of ${lesson.chapters.length}`) : 'Read how the change works, ask questions and check your understanding';
  const kept = lesson?.recall && <details className="pg-summary"><summary>{changed ? 'What you kept · check it again' : 'What you kept'}</summary>
    <div>{lesson.recall}</div></details>;
  const open = <Button type="button" size="sm" variant="outline" className={`sm-btn${start ? ' is-lg' : ''}`} disabled={!active} onClick={onOpen}>{changed ? 'Revisit guide' : lesson ? 'Resume guide' : 'Open'}</Button>;
  if (!start) return <>
    <SummaryLine icon={GraduationCap} name="Guide me" says={description}>{open}</SummaryLine>
    {kept && <div className="sm-rows__more">{kept}</div>}
  </>;
  return <div className="sm-row is-start">
    <Tile tone="neutral" size="lg"><GraduationCap size={17} aria-hidden="true" /></Tile>
    <div className="sm-start__txt">
      <div className="sm-start__name"><span>Guide me</span></div>
      <span className="sm-small sm-muted">{description}</span>
      {kept}
    </div>
    {open}
  </div>;
}

type Props = SubjectProps & {
  scope: string;
  title: string | null;
  author?: string | null;
  beside: boolean;
  onToggleReview?: () => void;
  onClose: () => void;
  onGuideDraft?: PendingReviewCommentChange;
  topic?: string;
  opening?: GuideOpening;
  backLabel?: string;
  fromLibrary?: boolean;
};

export default function PullGuide(props: Props) {
  const [focus, setFocus] = useState<{ id: string; goal: string }>();
  const { subject } = props;
  const selected = useMemo<GuideSubject>(() => {
    if (!focus) return subject;
    const next = { ...subject, lessonId: focus.id };
    if ('revision' in next) delete next.revision;
    return next;
  }, [subject, focus]);
  const opening = useMemo(() => focus ? { context: props.opening?.context } : props.opening, [focus, props.opening]);
  return <LessonWindow {...props} key={focus?.id ?? 'default'} subject={selected} scope={focus ? props.scope + ':' + focus.id : props.scope}
    opening={opening}
    fromLibrary={!focus && props.fromLibrary} topic={focus?.goal ?? props.topic}
    onNew={goal => setFocus({ id: crypto.randomUUID(), goal })} />;
}

function LessonWindow({ subject, scope, title, beside, onToggleReview, onClose, active, onGuideDraft, onNew,
  backLabel = 'Back to Agent review', fromLibrary = false, topic, opening }: Props & { onNew: (goal: string) => void }) {
  const [choosing, setChoosing] = useState(false);
  const draftKey = 'learning-goal:' + scope;
  const [goal, setGoal] = useState(() => getCached<string>(draftKey) ?? '');
  const session = useGuideSession(subject, active, fromLibrary, topic, opening);
  const { view, working, problem, read, start, stop } = session;
  const lesson = view?.lesson ?? null;
  const older = !!view && stale(view, subject);
  const [showLast, setShowLast] = useState(false);
  if (lesson && !older && !showLast) setShowLast(true);
  const open = lesson && (!older || showLast || fromLibrary);
  const write = () => start({ action: 'open', requestId: crypto.randomUUID(), version: view?.version ?? 0, question: topic });
  const failure = problem ?? view?.failure;
  const revision = 'head' in subject ? (open ? lesson.head : subject.head) : undefined;
  return <section className={`pg${beside ? ' pg--split' : ''}`} aria-label="Learn">
    <header className="pg-head">
      <button type="button" className="pg-icon" title={backLabel} aria-label={backLabel} onClick={onClose}><ArrowLeft /></button>
      <strong className="pg-brand"><GraduationCap />Learn</strong>
      <span className="pg-quiet pg-clip pg-head__title" title={title ?? undefined}>{'number' in subject && `#${subject.number} · `}{title}</span>
      <span className="pg-quiet pg-head__revision">{revision && <>{open && older ? 'Older revision' : 'Revision'} <code>{shortSha(revision)}</code></>}</span>
      {open && older && !fromLibrary && <Button type="button" size="sm" variant="outline" onClick={() => setShowLast(false)}>New commits</Button>}
      {open && !older && !('topicId' in subject) && <Button type="button" variant="outline" size="xs" aria-expanded={choosing}
        onClick={() => setChoosing(!choosing)}><Plus />New lesson</Button>}
      {onToggleReview && <button type="button" aria-pressed={beside} className="pg-icon" onClick={onToggleReview}
        aria-label={beside ? 'Hide review' : 'Show review alongside'} title={beside ? 'Hide review' : 'Show review alongside'}><PanelLeft /></button>}
    </header>
    {choosing && open && !older && <div className="pg-new" data-soft="panel">
      <div className="pg-between"><strong>What should the lesson focus on?</strong>
        <Button type="button" variant="ghost" size="xs" onClick={() => setChoosing(false)}>Cancel</Button></div>
      <Composer variant="thin" autoFocus aria-label="Learning goal" value={goal} maxLength={3000} onChange={event => {
        setGoal(event.target.value);
        setCached(draftKey, event.target.value);
      }} placeholder="I know the basics. Trace one example from the syntax to the code that runs it…"
      submitLabel="Start lesson" submitTitle="Start lesson (Enter)" submitEnabled={!!goal.trim()} onSubmit={() => {
        if (!goal.trim()) return;
        forgetCached(draftKey);
        onNew(goal.trim());
      }} />
      <p className="pg-quiet pg-note">The current lesson and its answers stay in Learn → Lessons.</p>
    </div>}
    {open && lesson
      ? <GuideReader key={lesson.head + lesson.base} session={session} lesson={lesson} workspaceId={subject.workspaceId} active={active} closed={older}
        scope={[scope, lesson.head, lesson.base].join(':')} onGuideDraft={onGuideDraft} />
      : <div className="pg-welcome">
        {failure ? <Failure title="Couldn’t prepare the lesson" why={failure} onRetry={problem || fromLibrary ? read : write} />
          : !view ? <Loading>Opening lesson…</Loading>
            : working ? <><Spinner /><h2 role="status">Preparing your lesson…</h2>
              <p className="pg-quiet">{'number' in subject ? 'Reading the change and tracing an example.' : 'Building the first example.'} You can leave and come back.</p>
              <Button variant="outline" size="sm" disabled={!view.running || session.sending} onClick={stop}>Stop</Button></>
              : fromLibrary ? <Failure title="Lesson unavailable" onRetry={read} />
                : <><h2>{older ? 'This change has a new revision' : 'Start a lesson'}</h2>
                  <p className="pg-quiet">{older ? 'Your last lesson and its questions are still available.' : title}</p>
                  <Button size="sm" onClick={write}>{older ? 'Learn this revision' : 'Prepare lesson'}</Button></>}
        {lesson && !fromLibrary && <details className="pg-summary"><summary>Your last lesson</summary>
          <div>{lesson.recall}</div>{lesson.notes.map((note, i) => <div key={i}>{note.text}</div>)}</details>}
        {lesson && !working && !fromLibrary && <Button variant="ghost" size="sm" onClick={() => setShowLast(true)}>Read previous lesson</Button>}
      </div>}
  </section>;
}
