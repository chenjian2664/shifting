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
import { ArrowLeft, ArrowRight, Check, CircleDashed, CodeXml, List, X } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import { dropFiles } from '../../assistant/MessageFiles';
import { forgetCached, getCached, setCached } from '../../dataCache';
import type { PendingReviewCommentChange } from '../ReviewDrafts';
import type { GuideActivity, GuideExchange, GuideInteraction, GuideLesson, GuideMoment } from './contracts';
import GuideAsk, { type AskField, type Question } from './GuideAsk';
import GuideExercise from './GuideExercise';
import GuideFooter, { type GuideSpeed } from './GuideFooter';
import { Activity, Questions, Sources, unanswered } from './GuideHistory';
import { NotesPage, RecallPage, recallKey, RECALL_LIMIT, type Save } from './GuidePages';
import GuideTopic from './GuideTopic';
import { answerMoment, detourOf, placeName } from './pages';
import { guideFrame, guideMoment, guidePlayer, resumeGuide, startScene, type GuideEvent, type GuidePlayer } from './player';
import { useGuidePlayback } from './useGuidePlayback';
import type { GuideSession } from './useGuideSession';

type Props = {
  session: GuideSession;
  lesson: GuideLesson;
  workspaceId: string;
  scope: string;
  /** The pull request has newer commits than this guide, which can still be read. */
  closed: boolean;
  active: boolean;
  onGuideDraft?: PendingReviewCommentChange;
};

function reduce(player: GuidePlayer, event: GuideEvent | { type: 'jump'; player: GuidePlayer }) {
  return event.type === 'jump' ? event.player : guidePlayer(player, event);
}

/** The chapter under any closer looks. */
function chapterPlayer(player: GuidePlayer): GuidePlayer {
  return player.parent ? chapterPlayer(player.parent) : player;
}

const rested = (player: GuidePlayer): GuidePlayer => ({ ...player, paused: 'restored', replay: undefined, waitingFor: undefined });

// A burst of changes to a control should leave one snapshot in Activity.
function useBookmark({ active, closed, session, lesson }: Props, player: GuidePlayer) {
  const latest = useRef<() => void>(() => {});
  const initial = useRef(guideMoment(player));
  const edited = useRef<GuideMoment['material']>(undefined);
  useLayoutEffect(() => {
    if (player.paused === 'experiment') edited.current = player.material;
  }, [player]);
  useLayoutEffect(() => {
    latest.current = () => {
      const moment = guideMoment(player);
      if (closed || !session.view || session.sending || session.problem || session.view.failure ||
        JSON.stringify(moment) === JSON.stringify(lesson.moment ?? initial.current)) return;
      const interaction = edited.current && edited.current === moment.material ? 'experiment' : moment.source ? 'source' : 'viewed';
      edited.current = undefined;
      void session.save({ version: session.view.version, moment, recall: lesson.recall, interaction });
    };
  });
  useEffect(() => {
    if (!active || session.sending || player.paused === null || player.waitingFor || player.replay) return;
    const timer = window.setTimeout(() => latest.current(), 1600);
    return () => window.clearTimeout(timer);
  }, [active, player, session.sending]);
  useEffect(() => {
    if (active) return () => latest.current();
  }, [active]);
}

const tabs = ['Read', 'Sources', 'Questions', 'Notes', 'Recall', 'Activity'] as const;
const stages = { learn: 'Learn the basics', trace: 'Trace execution', build: 'Write the code', review: 'Review the change' };
type Tab = typeof tabs[number];

function readingTab(moment: GuideMoment | null): Tab {
  return moment?.source && moment.exerciseStep === undefined ? 'Sources' : 'Read';
}

function focusExercise(scroll: HTMLElement | null, step?: number) {
  const section = scroll?.querySelector<HTMLElement>(step === undefined ? '.pg-workshop' : `[data-exercise-step="${step}"]`);
  section?.focus({ preventScroll: true });
  section?.scrollIntoView({ block: 'start' });
}

function focusExample(scroll: HTMLElement | null) {
  const example = scroll?.querySelector<HTMLElement>('.pg-material');
  example?.focus({ preventScroll: true });
  example?.scrollIntoView({ block: 'start' });
}

export default function GuideReader(props: Props) {
  const { active, closed, lesson, session, scope, workspaceId, onGuideDraft } = props;
  const { view, working, pending, problem, start } = session;
  const [player, dispatch] = useReducer(reduce, lesson, value => resumeGuide(value, matchMedia('(prefers-reduced-motion: reduce)').matches));
  const root = chapterPlayer(player);
  const [chapter, setChapter] = useState(root.scene.key);
  const [tab, setTab] = useState<Tab>(() => readingTab(lesson.moment));
  const [outline, setOutline] = useState(false);
  const [answer, setAnswer] = useState<GuideExchange>();
  const [news, setNews] = useState<GuideExchange>();
  const [speed, setSpeed] = useState<GuideSpeed>(1);
  const [feedback, setFeedback] = useState<string>();
  const [exercises, setExercises] = useState(() => new Map([[player.scene.key, player.anchor.exerciseStep ?? 0]]));
  const [returnStep, setReturnStep] = useState<number>();
  const field = useRef<AskField>(null);
  const reader = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const places = useRef(new Map<string, GuidePlayer>());
  const sent = useRef<{ requestId: string; question: Question } | null>(null);
  const listening = useRef(false);
  const { voice, narration } = useGuidePlayback(player, dispatch, active && tab === 'Read', speed);
  useBookmark(props, player);

  const chapterIndex = lesson.chapters.findIndex(item => item.key === chapter);
  const prepared = lesson.scenes.find(scene => scene.key === chapter);
  const next = lesson.chapters[chapterIndex + 1];
  const detour = player.parent && detourOf(lesson, player.scene.key);
  const moment = guideMoment(player);
  const playing = player.paused === null || !!player.replay;
  const stop = view?.running && !session.sending ? session.stop : undefined;
  const failure = working ? null : problem ?? view?.failure ?? null;
  const taught = pending?.action === 'teach' && !lesson.scenes.some(item => item.key === pending.chapter) ? pending.chapter : null;
  const asking = pending?.action === 'ask' ? pending : null;
  const here = asking && asking.moment.material?.id === moment.material?.id && asking.moment.scene === moment.scene && asking.moment.cue === moment.cue &&
    asking.moment.selected === moment.selected && asking.moment.source === moment.source && asking.moment.line === moment.line && asking.moment.exerciseStep === moment.exerciseStep;
  const pendingHere = !!here && !!sent.current && !!asking && player.waitingFor === asking.requestId && !lesson.exchanges.some(item => item.id === asking.requestId);
  const currentSource = lesson.evidence.find(item => item.id === moment.source);
  const displayedSource = tab === 'Sources' ? moment.source : undefined;
  const questions = lesson.exchanges.length + unanswered(lesson).length;

  const save: Save = async memory => {
    if (!view || session.sending || closed) return false;
    return !!(await session.save({ version: view.version, moment, ...memory }))?.lesson;
  };
  const record = async (interaction: GuideInteraction, at = moment) => {
    if (await save({ recall: lesson.recall, moment: at, interaction })) {
      if (interaction === 'complete') setFeedback('Lesson completed');
      else if (interaction === 'helpful' || interaction === 'unclear' || interaction === 'error') setFeedback('Feedback saved');
    }
  };
  const reset = () => {
    setAnswer(undefined);
    setFeedback(undefined);
    setReturnStep(undefined);
    setOutline(false);
    listening.current = false;
    dispatch({ type: 'pause', reason: 'drawer' });
  };
  const take = (value: GuidePlayer) => {
    places.current.set(root.scene.key, rested(root));
    dispatch({ type: 'jump', player: { ...value, reducedMotion: player.reducedMotion } });
    setChapter(chapterPlayer(value).scene.key);
  };
  const showExercise = (step?: number) => {
    dispatch({ type: 'pause', reason: 'user' });
    requestAnimationFrame(() => focusExercise(scroll.current, step));
  };
  const visit = (to: Tab) => {
    reset();
    setTab(to);
    if (to === 'Questions') setNews(undefined);
    if (to === 'Read' && returnStep !== undefined) showExercise(returnStep);
    if (to === 'Read' && moment.source && moment.exerciseStep === undefined) dispatch({ type: 'select', anchor: {} });
    if (to === 'Sources' && moment.exerciseStep !== undefined) {
      setReturnStep(moment.exerciseStep);
      dispatch({ type: 'select', anchor: { source: moment.source } });
    }
    else if (to === 'Sources' && !moment.source) dispatch({ type: 'select', anchor: { source: player.scene.cues[player.index].sources[0] } });
  };
  const jump = (at: GuideMoment) => {
    reset();
    const step = at.exerciseStep;
    if (step !== undefined) setExercises(current => new Map(current).set(at.scene, Math.max(step, current.get(at.scene) ?? 0)));
    take(resumeGuide({ ...lesson, moment: at }, player.reducedMotion));
    setTab(readingTab(at));
    if (at.material && !at.source) requestAnimationFrame(() => focusExample(scroll.current));
  };
  const showAnswer = (id: string) => {
    visit('Questions');
    requestAnimationFrame(() => {
      const article = scroll.current?.querySelector<HTMLElement>(`[data-answer="${CSS.escape(id)}"]`);
      article?.focus({ preventScroll: true });
      article?.scrollIntoView({ block: 'start' });
    });
  };
  const unfold = (exchange: GuideExchange) => {
    if (!exchange.scene) return;
    jump({ scene: exchange.scene.key, cue: exchange.scene.cues[0].id, progress: 0 });
  };
  const write = (key: string) => {
    if (!view || working || closed) return;
    start({ action: 'teach', chapter: key, requestId: crypto.randomUUID(), version: view.version });
  };
  const selectChapter = (key: string) => {
    reset();
    setTab('Read');
    setChapter(key);
    const scene = lesson.scenes.find(item => item.key === key);
    if (!scene) {
      write(key);
      return;
    }
    const selected = root.scene.key === key ? rested(root) : places.current.get(key) ?? startScene(scene, player.reducedMotion, lesson.activity, lesson.exchanges);
    take({ ...selected, anchor: selected.anchor.source ? {} : selected.anchor });
  };
  useEffect(() => {
    if (prepared && root.scene.key !== prepared.key) {
      places.current.set(root.scene.key, rested(root));
      dispatch({ type: 'jump', player: startScene(prepared, player.reducedMotion, lesson.activity, lesson.exchanges) });
    }
  }, [prepared, root, player.reducedMotion, lesson.activity, lesson.exchanges]);
  useLayoutEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [tab, chapter, player.scene.key, displayedSource]);
  useLayoutEffect(() => {
    if (active && tab === 'Read' && moment.exerciseStep !== undefined) focusExercise(scroll.current, moment.exerciseStep);
  }, [active, tab, chapter, player.scene.key, moment.exerciseStep]);
  useLayoutEffect(() => {
    reader.current?.querySelector('.pg-outline [aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [chapter, outline]);
  useEffect(() => {
    const focused = document.activeElement;
    if (active && (!focused || focused === document.body || focused === reader.current?.closest('dialog'))) reader.current?.focus({ preventScroll: true });
  }, [active]);
  useEffect(() => {
    const submission = sent.current;
    const exchange = submission && lesson.exchanges.find(item => item.id === submission.requestId);
    if (!submission || !exchange) return;
    sent.current = null;
    const { draftKey, files, text } = submission.question;
    if (getCached<string>(draftKey)?.trim() === text) forgetCached(draftKey);
    dropFiles(files);
    if (!active || player.waitingFor !== exchange.id) {
      setNews(exchange);
      return;
    }
    dispatch({ type: 'reply', exchange });
    if (exchange.scene || exchange.material) setTab('Read');
    if (exchange.material) requestAnimationFrame(() => focusExample(scroll.current));
    setAnswer(exchange);
  }, [active, lesson.exchanges, player.waitingFor]);

  useEffect(() => {
    if (!listening.current || player.paused === null) return;
    const following = player.paused === 'end' && !player.parent && !player.scene.workshop && next && lesson.scenes.find(item => item.key === next.key);
    listening.current = !!following;
    if (following) {
      places.current.set(root.scene.key, rested(root));
      setChapter(following.key);
      dispatch({ type: 'jump', player: startScene(following, player.reducedMotion, lesson.activity, lesson.exchanges) });
      dispatch({ type: 'play' });
    }
  }, [lesson.scenes, lesson.activity, lesson.exchanges, next, player.parent, player.paused, player.reducedMotion, player.scene.workshop, root]);

  const focus = (question?: string) => requestAnimationFrame(() => field.current?.focus(question));
  const toIdea = (index: number, reveal = false) => {
    setAnswer(undefined);
    dispatch({ type: 'idea', index, reveal });
    if (moment.material) scroll.current?.querySelector('.pg-heading')?.scrollIntoView({ block: 'start' });
    else if (scroll.current) scroll.current.scrollTop = 0;
  };
  const showSource = (source: string, at: GuideMoment = moment) => {
    jump({ scene: at.scene, cue: at.cue, progress: at.progress, choice: at.choice, material: at.material, source });
  };
  const ask = (question: Question, at = moment, retryEvent?: GuideActivity) => {
    if (working || !view || closed) return;
    const requestId = retryEvent?.requestId ?? crypto.randomUUID();
    sent.current = { requestId, question };
    dispatch({ type: 'ask', requestId });
    start({ action: 'ask', requestId, version: view.version, moment: at, thread: retryEvent ? retryEvent.thread : answer?.thread ?? detour?.thread, question: question.text },
      question.files.map(({ id, title }) => ({ id, title })));
  };
  const retry = (event: GuideActivity) => {
    if (!event.moment || !event.requestId) return;
    jump(event.moment);
    ask({ text: event.text, draftKey: draftId(scope, event.moment), files: [] }, event.moment, event);
  };
  const keep = (text: string) => {
    const key = recallKey(scope);
    const draft = getCached<string>(key) ?? lesson.recall;
    if (!draft.includes(text) && [draft, text].filter(Boolean).join('\n\n').length <= RECALL_LIMIT) {
      setCached(key, [draft, text].filter(Boolean).join('\n\n'));
    }
    visit('Recall');
  };
  const listen = () => {
    if (playing) return dispatch({ type: 'pause', reason: 'user' });
    if (guideFrame(player, voice).prediction) {
      scroll.current?.querySelector('.pg-idea[aria-current] .pg-question')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    setAnswer(undefined);
    const ended = player.progress === 1 && player.index === player.scene.cues.length - 1;
    if (player.reducedMotion) return ended && next ? selectChapter(next.key) : dispatch({ type: 'step', direction: 1 });
    listening.current = true;
    dispatch({ type: ended ? 'replay' : 'play' });
  };
  const back = () => {
    if (outline) setOutline(false);
    else if (tab !== 'Read') visit('Read');
    else if (detour) jump(detour.moment);
    else if (answer || moment.selected || moment.exerciseStep !== undefined) { setAnswer(undefined); dispatch({ type: 'select', anchor: {} }); }
    else return false;
    return true;
  };
  const keyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || !active || event.defaultPrevented) return;
    const element = event.target as HTMLElement;
    if (element.closest('input,textarea,select,[contenteditable=true]') || reader.current?.querySelector(':popover-open')) return;
    if (event.key === 'Escape') { if (!back()) return; }
    else if (event.key === '?' && !closed) focus();
    else if (tab !== 'Read' || !prepared || element.closest('.pg-workshop')) return;
    else if (event.key === ' ' && !element.closest('button')) listen();
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') toIdea(player.index - 1);
    else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') toIdea(player.index + 1);
    else if (event.key.toLowerCase() === 'r') dispatch({ type: 'replay' });
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const reading = { lesson, closed, jump };
  const topic = lesson.chapters[chapterIndex];
  return <div ref={reader} className="pg-reader" tabIndex={-1} onKeyDown={keyboard}>
    <div className="pg-bar">
      <span className="pg-toggle"><Button size="sm" variant="ghost" aria-expanded={outline} onClick={() => setOutline(value => !value)}><List />Topics</Button></span>
      <nav data-tabs="page" aria-label="Lesson views">{tabs.map(name => <button key={name} type="button" aria-label={name} className="pg-tab" aria-current={name === tab ? 'page' : undefined}
        onClick={() => visit(name)}>{name}{name === 'Questions' && questions > 0 && <span className="pg-count">{questions}</span>}</button>)}</nav>
    </div>
    {closed && <div className="pg-status">Saved revision · read only</div>}
    {view?.running && !pendingHere && <div className="pg-status" role="status"><Spinner />
      {taught ? 'Preparing ' + lesson.chapters.find(item => item.key === taught)?.title : asking ? 'Answering your question…' : 'Preparing lesson…'}
      {stop && <button type="button" className="pg-link" onClick={stop}>Stop</button>}</div>}
    {news && <div className="pg-status" role="status"><button type="button" className="pg-link" onClick={() => showAnswer(news.id)}>
      {news.material ? 'Updated example' : 'New answer'} · View questions</button></div>}
    {failure && !pendingHere && <Failure line title={taught ? 'Couldn’t prepare this topic' : 'Couldn’t update the lesson'} why={failure}
      onRetry={() => problem ? session.read() : taught ? selectChapter(taught) : visit('Questions')} />}
    <div className="pg-layout" data-outline={outline || undefined}>
      <nav className="pg-outline" aria-label="Topics">
        <div className="pg-between"><strong>Topics</strong><small className="pg-quiet">{lesson.scenes.length} of {lesson.chapters.length} ready</small>
          <button className="pg-icon pg-toggle" aria-label="Close topics" onClick={() => setOutline(false)}><X /></button></div>
        <p className="pg-goal">{lesson.question}</p>
        {lesson.chapters.map(({ key, title, stage }, i) => {
          const ready = lesson.scenes.some(item => item.key === key);
          return <Fragment key={key}>
            {stage && lesson.chapters[i - 1]?.stage !== stage && <div className="pg-stage" role="heading" aria-level={3}>{stages[stage]}</div>}
            <button className="pg-row" aria-current={key === chapter ? 'step' : undefined} type="button" disabled={!ready && (working || closed)}
              onClick={() => selectChapter(key)} title={ready ? title : 'Prepare this topic'}>
              <small>{String(i + 1).padStart(2, '0')}</small>
              <span>{title}</span>{!ready && (taught === key && working ? <Spinner /> : <CircleDashed size={14} aria-label="Prepare" />)}</button>
          </Fragment>;
        })}
      </nav>
      <div className="pg-main">
        <div className="pg-scroll" ref={scroll}>
          <div className="pg-content">
            {tab === 'Read' && (!prepared || prepared.key !== root.scene.key
              ? <><h2>{topic.title}</h2>
                {working ? <Loading>Tracing this example…</Loading> : !closed && <Button size="sm" onClick={() => write(chapter)}>Prepare topic</Button>}
                <Button size="sm" variant="ghost" onClick={() => selectChapter(root.scene.key)}>Back to {root.scene.title}</Button></>
              : <>
                <div className="pg-between pg-kicker">
                  {detour ? <button type="button" className="pg-link" onClick={() => jump(detour.moment)}><ArrowLeft />Back to {root.scene.title}</button>
                    : <span>{topic.stage && stages[topic.stage] + ' · '}Topic {chapterIndex + 1} of {lesson.chapters.length}</span>}
                  {player.scene.workshop && <button type="button" className="pg-link" onClick={() => showExercise()}><CodeXml />Coding exercise</button>}
                  {chapterIndex > 0 && !detour && <button type="button" className="pg-link" onClick={() => selectChapter(lesson.chapters[chapterIndex - 1].key)}>Previous topic</button>}
                </div>
                <GuideTopic player={player} lesson={lesson} voice={voice} translate={narration.translate} language={narration.language}
                  active={active}
                  onVersion={id => { setAnswer(undefined); dispatch({ type: 'version', id }); }}
                  onControls={dispatch}
                  onChangeRequest={closed ? undefined : () => {
                    dispatch({ type: 'select', anchor: {} });
                    focus('Change this interactive example so I can ');
                  }}
                  onSource={(id, index) => showSource(id, guideMoment({ ...player, index, progress: 1 }))}
                  onAsk={closed ? undefined : (index, anchor = {}, question) => {
                    if (player.index !== index) dispatch({ type: 'idea', index });
                    setAnswer(undefined);
                    dispatch({ type: 'select', anchor });
                    focus(question);
                  }} onIdea={toIdea}
                  onAnswer={showAnswer}
                  onRetry={index => { setAnswer(undefined); dispatch({ type: 'retry', index }); }}
                  onPredict={(index, choice) => {
                    dispatch({ type: 'idea', index });
                    dispatch({ type: 'predict', choice });
                    void record('practice', { scene: player.scene.key, cue: player.scene.cues[index].id, choice, progress: 1, material: moment.material });
                  }}
                  onKeep={closed ? undefined : keep}
                  controls={<GuideFooter narration={narration} speed={speed} setSpeed={setSpeed} still={player.reducedMotion}
                    toggleStill={() => dispatch({ type: 'motion', reduced: !player.reducedMotion })} playing={playing} onListen={listen} />} />
                {player.scene.workshop && <GuideExercise lesson={lesson} scene={player.scene.key} workshop={player.scene.workshop} onAnswer={showAnswer}
                  revealed={exercises.get(player.scene.key) ?? 0}
                  reveal={step => {
                    if (moment.exerciseStep !== undefined) {
                      setAnswer(undefined);
                      dispatch({ type: 'select', anchor: {} });
                    }
                    setExercises(current => new Map(current).set(player.scene.key, step));
                    showExercise(step || undefined);
                  }}
                  open={(id, step) => { showSource(id); setReturnStep(step); }}
                  ask={closed ? undefined : (source, exerciseStep, question) => {
                    setAnswer(undefined);
                    dispatch({ type: 'select', anchor: { source, exerciseStep } });
                    focus(question);
                  }} />}
                {detour ? <div className="pg-between"><p>{detour.takeaway}</p>
                  {!closed && <Button size="sm" variant="outline" onClick={() => keep(detour.takeaway)}>Keep this</Button>}</div>
                  : <div className="pg-by pg-actions">
                    {next && <Button size="sm" className="h-auto whitespace-normal" disabled={(working || closed) && !lesson.scenes.some(item => item.key === next.key)}
                      onClick={() => selectChapter(next.key)}>{next.title}<ArrowRight /></Button>}
                    {!closed && <Button size="sm" variant="outline" disabled={working} onClick={() => void record('complete')}><Check />Finish lesson</Button>}
                  </div>}
                {!closed && <div className="pg-by pg-feedback"><span>Was this clear?</span>
                  {(['helpful', 'unclear', 'error'] as const).map((item, i) => <Button size="xs" key={item} variant="ghost" disabled={working}
                    onClick={() => void record(item)}>{['Helpful', 'Still unclear', 'Something’s wrong'][i]}</Button>)}
                  <span role="status">{feedback}</span></div>}
              </>)}
            {tab === 'Sources' && returnStep !== undefined && <button className="pg-link" type="button" onClick={() => visit('Read')}><ArrowLeft />Back to exercise</button>}
            {tab === 'Sources' && <Sources reading={reading} open={currentSource} moment={moment} scope={scope} onGuideDraft={onGuideDraft}
              onFile={path => {
                setAnswer(undefined);
                dispatch({ type: 'select', anchor: {} });
                focus(`How does the change in ${path} work, and what should I verify? Please cite the patch.`);
              }}
              show={id => showSource(id)} ask={(source, line) => { setAnswer(undefined); dispatch({ type: 'select', anchor: { source, line } }); focus(); }} />}
            {tab === 'Questions' && <Questions reading={reading} busy={working} running={view?.running} retry={retry} unfold={unfold} source={showSource}
              follow={exchange => { jump(answerMoment(exchange)); setAnswer(exchange); focus(); }} />}
            {tab === 'Notes' && <NotesPage reading={reading} moment={moment} scope={scope} busy={working} save={save} />}
            {tab === 'Recall' && <RecallPage reading={reading} scope={scope} busy={working} save={save} />}
            {tab === 'Activity' && <Activity {...reading} />}
          </div>
        </div>
        {!closed && <GuideAsk ref={field} key={draftId(scope, moment, answer?.id)} draftKey={draftId(scope, moment, answer?.id)} workspaceId={workspaceId}
          place={placeName(lesson, moment)} interactive={!!moment.material} asking={pendingHere && working && asking ? asking.question : null} held={working}
          answer={answer} failure={pendingHere ? failure : null} onAsk={question => ask(question)} anchored={!!moment.selected || moment.line !== undefined || (tab === 'Read' && !!moment.source)}
          onFocus={() => { if (playing) dispatch({ type: 'pause', reason: 'user' }); }}
          onStop={() => { sent.current = null; session.stop(); }} stoppable={!!stop} onShowAnswer={() => { if (answer) showAnswer(answer.id); }}
          onClose={() => { setAnswer(undefined); dispatch({ type: 'select', anchor: displayedSource ? { source: displayedSource } : {} }); }} />}
      </div>
    </div>
  </div>;
}

function draftId(scope: string, { scene, cue, selected, source, line, exerciseStep, material }: GuideMoment, answer?: string) {
  return 'guide-entry:' + JSON.stringify([scope, 'ask', scene, cue, selected, source, line, exerciseStep, answer, material?.id]);
}
