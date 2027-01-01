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
import { clock, shortDate } from '@shifting/ui/displayText';
import { ChevronRight, MessagesSquare } from 'lucide-react';
import { useState } from 'react';
import type { PendingReviewCommentChange } from '../ReviewDrafts';
import type { GuideActivity, GuideExchange, GuideLesson, GuideMoment, GuideScene } from './contracts';
import GuideEvidence from './GuideEvidence';
import { Citations } from './GuideTopic';
import { answerMoment, materialNumber, placeName, sourceLabel, usesOf } from './pages';
import type { Reading } from './GuidePages';

type Source = GuideLesson['evidence'][number];

function sceneSources({ cues, workshop }: GuideScene) {
  const ids = cues.flatMap(cue => cue.sources);
  if (workshop) ids.push(workshop.testSource, ...workshop.steps.map(step => step.source));
  return ids;
}

function evidenceKind(source: Source) {
  switch (source.kind) {
    case 'description': return 'Description';
    case 'discussion': return 'Discussion';
    case 'conversation': return 'Context';
    case 'task': return 'Task snapshot';
    case 'topic': return 'Starting question';
    case 'artifact': return 'Saved page';
    case 'removed': return 'Removed code';
    case 'doc': return 'Documentation';
    case 'test-source': return 'Test source';
    default: return 'Code';
  }
}

export function Sources({ reading, open, moment, scope, show, ask, onGuideDraft, onFile }: {
  reading: Reading; open?: Source; moment: GuideMoment; scope: string; show: (id: string) => void;
  onFile: (path: string) => void; ask: (id: string, line: number) => void; onGuideDraft?: PendingReviewCommentChange;
}) {
  const { lesson, closed, jump } = reading;
  const [query, setQuery] = useState('');
  const [uncitedOnly, setUncitedOnly] = useState(false);
  const cited = new Set([...lesson.scenes.flatMap(sceneSources),
    ...lesson.exchanges.flatMap(exchange => exchange.scene ? [...exchange.sources, ...sceneSources(exchange.scene)] : exchange.sources)]);
  const found = lesson.evidence.filter(item => (item.path + ' ' + item.excerpt).toLowerCase().includes(query.trim().toLowerCase()));
  const primary = (item: Source) => item.kind === 'conversation' || cited.has(item.id);
  const other = found.filter(item => !primary(item));
  const files = lesson.changedPaths?.filter(path => path.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const quoted = new Set(lesson.evidence.filter(item => cited.has(item.id) && ['code', 'removed', 'test-source', 'doc'].includes(item.kind)).map(item => item.path));
  const total = lesson.changedPaths?.length ?? 0;
  const count = lesson.changedPaths?.filter(path => quoted.has(path)).length ?? 0;
  const discussions = lesson.evidence.filter(item => item.kind === 'discussion' && item.path.startsWith('Open review'));
  const rows = (items: Source[]) => items.map(item => <button type="button" className="pg-row" key={item.id} aria-current={item === open || undefined}
    title={item.path} onClick={() => show(item.id)}><span>{sourceLabel(item)}</span><small>{evidenceKind(item)}</small></button>);
  return <>
    <h2>Sources</h2>
    {open && <section className="pg-stack">
      <GuideEvidence source={open} head={lesson.head} draftKey={scope} selectedLine={moment.source === open.id ? moment.line : undefined}
        onAsk={closed ? undefined : ask} onGuideDraft={closed ? undefined : onGuideDraft} />
      <div className="pg-by">{usesOf(lesson, open.id).map(({ chapter, idea, title }) => {
        const scene = lesson.scenes.find(item => item.key === lesson.chapters[chapter].key);
        return scene && <button key={chapter + '-' + idea} type="button" className="pg-link"
          onClick={() => jump({ scene: scene.key, cue: scene.cues[idea].id, progress: 1, material: scene.key === moment.scene ? moment.material : undefined })}>
          {title}<ChevronRight /></button>;
      })}</div>
    </section>}
    <div className="pg-part">
      <h3>What the lesson used</h3>
      {total > 0 && <p>Passages cited from {count} of {total} changed files. A citation can cover just one part of a file.</p>}
      <p className="pg-quiet">Examples illustrate possible results. Test source shows the assertion, not a test run.</p>
      {lesson.gaps.map((gap, index) => <p className="pg-quiet" key={index}>{gap}</p>)}
      {discussions.length > 0 && <div><h3>Open discussions when this lesson started</h3>{rows(discussions)}</div>}
    </div>
    <input type="search" className="pg-search" placeholder="Find a file or passage" aria-label="Search sources" value={query} onChange={event => setQuery(event.target.value)} />
    {files.length > 0 && <details className="pg-more" open={query !== '' || undefined}>
      <summary>Changed files ({files.length})</summary>
      {!closed && <p className="pg-quiet pg-note">Choose a file to draft a question about its patch.</p>}
      <label className="pg-by"><input type="checkbox" checked={uncitedOnly} onChange={event => setUncitedOnly(event.target.checked)} />
        Only uncited files ({files.filter(path => !quoted.has(path)).length})</label>
      {files.filter(path => !uncitedOnly || !quoted.has(path)).map(path => <button type="button" key={path} className="pg-row" title={path} disabled={closed} onClick={() => onFile(path)}>
        <span><code>{path}</code></span><small>{quoted.has(path) ? 'Cited' : 'Uncited'}</small></button>)}
    </details>}
    {found.length === 0 && !files.length && <p role="status">No matching passages.</p>}
    <div>{rows(found.filter(primary))}</div>
    {other.length > 0 && <details className="pg-more" open={query !== '' || undefined}>
      <summary>Other available excerpts</summary>{rows(other)}</details>}
  </>;
}

export function unanswered(lesson: GuideLesson) {
  const answered = new Set(lesson.exchanges.map(item => item.id));
  return lesson.activity?.filter(event => event.kind === 'asked' && event.requestId && !answered.has(event.requestId)) ?? [];
}

export function Questions({ reading, busy, running, retry, follow, unfold, source }: {
  reading: Reading; busy: boolean; running?: string | null; retry: (event: GuideActivity) => void; follow: (exchange: GuideExchange) => void;
  unfold: (exchange: GuideExchange) => void; source: (id: string, moment: GuideMoment) => void;
}) {
  const { lesson, closed, jump } = reading;
  const open = unanswered(lesson);
  const threads = Map.groupBy(lesson.exchanges, item => item.thread);
  return <>
    <h2>Questions</h2>
    {threads.size === 0 && open.length === 0 && <p className="pg-quiet">Choose a step, arrow or line of code to ask about it. Your questions and answers will stay here.</p>}
    {open.toReversed().map(event => <section key={event.requestId} className="pg-part">
      <h3>{event.text}</h3>
      <div className="pg-by">{running === event.requestId ? 'Answering…' : 'Unanswered'}
        {event.moment && <button type="button" className="pg-link" onClick={() => event.moment && jump(event.moment)}>{placeName(lesson, event.moment)}</button>}
        {!closed && running !== event.requestId && <Button size="xs" variant="outline" disabled={busy} onClick={() => retry(event)}>Retry question</Button>}
      </div>
    </section>)}
    {[...threads].reverse().map(([id, replies]) => <section className="pg-part" key={id}>
      {replies.map(exchange => <article key={exchange.id} className="pg-exchange" data-answer={exchange.id} tabIndex={-1}>
        <h3>{exchange.question}</h3>
        <p className="pg-words">{exchange.answer}</p>
        <div className="pg-by"><Citations lesson={lesson} ids={exchange.sources} open={key => source(key, exchange.moment)} /></div>
        <p className="pg-quiet">{exchange.takeaway}</p>
        <div className="pg-by">
          <button className="pg-link" type="button" onClick={() => jump(exchange.moment)}>
            {exchange.moment.material && !exchange.moment.source ? 'Restore inputs' : 'Show in lesson'} · {placeName(lesson, exchange.moment)}</button>
          {exchange.material && <Button size="xs" variant="outline" title={exchange.material.title}
            onClick={() => jump(answerMoment(exchange))}>Open version {materialNumber(lesson, answerMoment(exchange))}</Button>}
          {exchange.scene && <Button size="xs" variant="outline" onClick={() => unfold(exchange)}>Open example</Button>}
        </div>
      </article>)}
      {!closed && <div><Button size="sm" variant="outline" onClick={() => follow(replies[replies.length - 1])}><MessagesSquare />Follow up</Button></div>}
    </section>)}
  </>;
}

export function Activity({ lesson, jump }: Reading) {
  const events = lesson.activity ?? [];
  return <>
    <h2>Activity</h2>
    {!events.length && <p className="pg-quiet">No activity recorded yet.</p>}
    {events.toReversed().map(({ kind, at, moment, text }, i) => <article key={events.length - i} className="pg-event">
      <time className="pg-quiet" dateTime={at}>{shortDate(at)} · {clock(at)}</time>
      <div><strong>{kind === 'updated' ? 'Updated example' : kind[0].toUpperCase() + kind.slice(1)}</strong><p className="pg-words">{text}</p>
        {moment && <button type="button" className="pg-link" onClick={() => jump(moment)}>{placeName(lesson, moment)}<ChevronRight /></button>}</div>
    </article>)}
  </>;
}
