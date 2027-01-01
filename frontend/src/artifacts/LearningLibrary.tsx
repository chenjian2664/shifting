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
import { shortSha } from '@shifting/ui/displayText';
import { ago } from '@shifting/ui/relativeTime';
import { Button, Failure, Loading, Spinner, WaitButton } from '@shifting/ui/slate';
import { ArrowUpRight, FileText, GitPullRequest, GraduationCap, MessagesSquare, RefreshCw, SquareTerminal, X } from 'lucide-react';
import { useEffect } from 'react';
import Composer from '../Composer';
import RoleModel from '../agents/RoleModel';
import { unsentWords, useReviewDraft } from '../pulls/ReviewDrafts';
import type { GuideLibraryEntry, GuideSubject } from '../pulls/guide/contracts';
import { learnIntent } from '../pulls/guide/learnIntent';
import { lessonPull } from '../pulls/guide/lessonPull';
import { useComposerLesson } from '../pulls/guide/useComposerLesson';
import { useLoaded } from '../settings/saves';

export type OpenLesson = { subject: GuideSubject; title: string; topic?: string; fromLibrary?: boolean };
type Topic = { subject: { workspaceId: string; topicId: string }; title: string; topic: string };

/** A new topic has no source page to return to before its first successful save. */
function PendingTopic({ topic, refresh, onOpen, onDismiss }: {
  topic: Topic; refresh: () => Promise<void>; onOpen: () => void; onDismiss: () => void;
}) {
  const { value, error, read } = useLoaded(() => window.bridge.getGuide(topic.subject));
  useEffect(() => {
    if (value?.lesson) void refresh();
    else if (value?.running) {
      const timer = window.setTimeout(() => { void read(); }, 2000);
      return () => window.clearTimeout(timer);
    }
  }, [read, refresh, value]);
  return <div className="artifacts-line">
    {value?.running && <Spinner label="Preparing lesson" />}
    <span className="artifacts-row__title" title={topic.title}>{topic.title}</span>
    <Button variant="outline" size="sm" type="button" onClick={onOpen}>{value?.running ? 'View progress' : value?.failure ? 'Review failure' : 'Open topic'}</Button>
    {(error || value && !value.running && !value.lesson) && <Button variant="ghost" size="icon-sm" type="button" aria-label="Dismiss topic" onClick={onDismiss}><X /></Button>}
  </div>;
}

function source({ subject, head }: GuideLibraryEntry) {
  if ('number' in subject) return { Icon: GitPullRequest, label: `#${subject.number} · ${shortSha(head)}` };
  if ('taskId' in subject) return { Icon: SquareTerminal, label: 'Task' };
  if ('artifactId' in subject) return { Icon: FileText, label: 'Page' };
  return { Icon: GraduationCap, label: 'Topic' };
}

export default function LearningLibrary({ workspaceId, onOpen, onPage }: {
  workspaceId: string; onOpen: (lesson: OpenLesson) => void; onPage: (conversation: string, pageId: string) => void;
}) {
  const { value: rows, error, read } = useLoaded(() => window.bridge.listGuides(workspaceId), workspaceId);
  const words = unsentWords('learn', workspaceId);
  const [draft, setDraft] = useReviewDraft('topic', '', words);
  const learn = useComposerLesson({ subject: { workspaceId, topicId: '' }, title: null, backLabel: 'Back to lessons' });
  const [pending, setPending] = useReviewDraft<Topic[]>('pending', [], words);
  useEffect(() => {
    if (!rows || !pending.length) return;
    const saved = new Set(rows.flatMap(row => 'topicId' in row.subject ? [row.subject.topicId] : []));
    const left = pending.filter(topic => !saved.has(topic.subject.topicId));
    if (left.length !== pending.length) setPending(left);
  }, [pending, rows, setPending]);
  const topic = learnIntent(draft) ?? draft.trim();
  const start = () => {
    if (!draft.trim()) return;
    if (!topic || lessonPull(topic)) {
      learn.start(`/learn ${topic}`, () => {
        setDraft(current => current === draft ? '' : current);
        void read();
      });
      return;
    }
    const lesson = { subject: { workspaceId, topicId: crypto.randomUUID() }, title: topic, topic };
    setDraft('');
    setPending([lesson, ...pending]);
    onOpen(lesson);
  };
  return <div className="artifacts-list">
    {learn.reader}
    <h2 className="artifacts-lessons__heading">What do you want to understand?</h2>
    <Composer variant="fat" aria-label="Lesson topic" placeholder="Name a topic or paste a pull request link. Tell me what you already know…"
      value={draft} onChange={event => setDraft(event.target.value)} maxLength={3000} submitEnabled={draft.trim() !== ''} onSubmit={start}
      submitLabel="Start lesson" submitTitle="Start lesson (Enter)">
      <RoleModel type="DEVELOPMENT" workspaceId={workspaceId} />
    </Composer>
    {pending.map(topic => <PendingTopic key={topic.subject.topicId} topic={topic} refresh={read} onOpen={() => onOpen(topic)}
      onDismiss={() => setPending(pending.filter(item => item !== topic))} />)}
    <div className="artifacts-lessons__bar">
      <h2 className="artifacts-lessons__heading">Saved lessons</h2>
      <WaitButton variant="ghost" size="icon-sm" aria-label="Refresh lessons" title="Refresh lessons" onClick={read}><RefreshCw aria-hidden="true" /></WaitButton>
    </div>
    {rows === null ? error === null ? <Loading>Loading lessons…</Loading> : <Failure title="Couldn’t load lessons" why={error} onRetry={read} />
      : rows.length === 0 ? <span className="artifacts-dim">Type /learn in a task, review or chat to start with its context. Your lessons and questions will appear here.</span>
        : <div className="artifacts-rows">{rows.map(row => {
          const { Icon, label } = source(row);
          const { subject } = row;
          return <div className="artifacts-lesson" key={JSON.stringify(subject)}>
            <button type="button" className="artifacts-row" title={row.title} onClick={() => onOpen({ subject, title: row.title, fromLibrary: true })}>
              <Icon size={16} className="artifacts-row__icon" aria-hidden="true" />
              <span className="artifacts-row__title">{row.title}</span>
            </button>
            {'artifactId' in subject
              ? <Button type="button" variant="ghost" size="sm" title="Open the page version this lesson uses"
                  aria-label={`Source page for ${row.title}`} onClick={() => onPage(subject.artifactId, subject.pageId)}>Source page<ArrowUpRight aria-hidden="true" /></Button>
              : <span className="artifacts-row__pages">{label}</span>}
            {row.questions > 0 && <span className="artifacts-row__pages" aria-label={row.questions === 1 ? '1 saved question' : `${row.questions} saved questions`}>
              <MessagesSquare size={14} aria-hidden="true" />{row.questions}</span>}
            <span className="artifacts-row__age">{ago(row.updatedAt)}</span>
          </div>;
        })}</div>}
  </div>;
}
