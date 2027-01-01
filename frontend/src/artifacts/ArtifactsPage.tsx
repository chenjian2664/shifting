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
import { Button, Failure, SegmentedControl, Spinner } from '@shifting/ui/slate';
import { ArrowLeft, BookOpen, Clock, FileText, Files, GraduationCap, MessagesSquare, TriangleAlert } from 'lucide-react';
import { Activity, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFocusBreakSurface } from '../focus/background';
import { AgentConversation, ConversationComposer, useApprovalReads, useConversationHistory, type ApprovalDecider, type ConversationHistory } from '../agents/AgentConversation';
import type { AgentEventEnvelope } from '../agents/events';
import { LostMark } from '../agents/TaskTopBar';
import { messageArrived, type PendingMessage } from '../agents/model';
import { closeCards } from '../closeCards';
import { addToDraft, notHeld } from '../agents/pageBlocks';
import { prepareAgentInput, usePreparedAgentInput } from '../agents/preparedInput';
import type { AgentHistoryPageDto } from '../types';
import { projectTranscript, withApprovalAuthority } from '../agents/transcript';
import { stopwatch } from '@shifting/ui/displayText';
import { ago } from '@shifting/ui/relativeTime';
import { useNoticeSource } from '../notices/useNoticeSource';
import { unsentWords, useReviewDraft } from '../pulls/ReviewDrafts';
import PullGuide from '../pulls/guide/PullGuide';
import { useComposerLesson } from '../pulls/guide/useComposerLesson';
import { errorMessage } from '../errorMessage';
import { placeCovered } from '../placeCovered';
import { useNow } from '../useNow';
import { useResizablePane } from '../useResizablePane';
import { LayerCovered } from '../Zoom';
import { openRoute } from '../workListOpening';
import { workspaceRoute } from '../workspaces/model';
import type { ArtifactOfferDto, ArtifactPageDto, ArtifactReaderPage, ArtifactRowDto, ArtifactViewDto } from './contracts';
import LearningLibrary, { type OpenLesson } from './LearningLibrary';
import '../css/artifacts.css';

const LIST_POLL_MS = 2_000;
const VIEW_POLL_MS = 1_000;
const BUSY = 'Wait for';
const NO_RECORDS = {};
const MAX_EVENTS = 1000;
const NO_QUESTIONS: string[] = [];

type OpenConversation = { id: string; view: ArtifactViewDto | null; pageId?: string };
// A conversation another page asked Learn to show, now or when its workspace opens.
let started: (OpenConversation & { workspaceId: string }) | null = null;
const OPEN_ARTIFACT = 'shifting:open-artifact';

/** Shows a conversation in Learn; `view` is what a page that just started it already has. */
export function openArtifact(workspaceId: string, id: string, view: ArtifactViewDto | null = null, pageId?: string): void {
  closeCards(() => {
    started = { workspaceId, id, view, pageId };
    window.dispatchEvent(new Event(OPEN_ARTIFACT));
    openRoute(workspaceRoute(workspaceId, 'artifacts'));
  });
}

/** A workspace's lessons and the pages and conversations they can grow from. Keyed by workspace. */
export default function ArtifactsPage({ workspaceId }: { workspaceId: string }) {
  const [open, setOpen] = useState<OpenConversation | null>(() => started?.workspaceId === workspaceId ? started : null);
  const [tab, setTab] = useState<'lessons' | 'conversations'>(open ? 'conversations' : 'lessons');
  const [lesson, setLesson] = useState<OpenLesson | null>(null);
  // One that was begun after its reader went elsewhere opens when the list shows again.
  const [begun, setBegun] = useState<ArtifactViewDto | null>(null);
  useEffect(() => { if (begun !== null && open?.id === begun.artifact.id) setBegun(null); }, [begun, open]);
  useEffect(() => {
    started = null;
    const opened = () => {
      if (started?.workspaceId !== workspaceId) return;
      setLesson(null);
      setTab('conversations');
      setOpen(started);
      started = null;
    };
    window.addEventListener(OPEN_ARTIFACT, opened);
    return () => window.removeEventListener(OPEN_ARTIFACT, opened);
  }, [workspaceId]);
  const scope = JSON.stringify(lesson?.subject);
  return <>
    <Activity mode={lesson ? 'hidden' : 'visible'}>
      {open === null ? <section className="artifacts-page" aria-label="Learn">
        <header className="artifacts-bar">
          <h1 className="artifacts-bar__title">Learn</h1>
          <SegmentedControl aria-label="Learn library" size="sm" value={tab} onValueChange={setTab} options={[
            { value: 'lessons', label: <><GraduationCap size={15} aria-hidden="true" />Lessons</> },
            { value: 'conversations', label: <><MessagesSquare size={14} aria-hidden="true" />Pages &amp; chats</> },
          ]} />
        </header>
        <div className="artifacts-scroll" key={tab}>
          {tab === 'lessons' ? <LearningLibrary workspaceId={workspaceId} onOpen={setLesson} onPage={(id, pageId) => setOpen({ id, pageId, view: null })} />
            : <ConversationList workspaceId={workspaceId} started={begun} onStarted={setBegun} onOpen={(id, view) => setOpen({ id, view })} />}
        </div>
      </section> : <Conversation key={JSON.stringify([open.id, open.pageId])} workspaceId={workspaceId} artifactId={open.id} initial={open.view} initialPage={open.pageId} onBack={() => setOpen(null)}
        onLearn={page => setLesson({ subject: { workspaceId, artifactId: open.id, pageId: page.id }, title: page.title })} />}
    </Activity>
    {lesson && <div className="artifacts-page">
      <PullGuide key={scope} scope={scope} subject={lesson.subject} title={lesson.title} topic={lesson.topic} active beside={false}
        fromLibrary={lesson.fromLibrary} backLabel={open ? 'Back to conversation' : 'Back to lessons'} onClose={() => setLesson(null)} />
    </div>}
  </>;
}

function ConversationList({ workspaceId, started, onStarted, onOpen }: {
  workspaceId: string; started: ArtifactViewDto | null; onStarted: (view: ArtifactViewDto) => void; onOpen: (id: string, view: ArtifactViewDto | null) => void;
}) {
  const [rows, setRows] = useState<ArtifactRowDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = useLive();
  const refresh = useCallback(() => window.bridge.listArtifacts(workspaceId).then(items => {
    if (!live.current) return;
    setRows(items);
    setError(null);
  }, failure => { if (live.current) setError(errorMessage(failure)); }), [live, workspaceId]);
  useEffect(() => { void refresh(); }, [refresh]);
  usePoll(refresh, rows?.some(row => row.artifact.working) ?? false, LIST_POLL_MS);

  const words = unsentWords('artifacts', workspaceId);
  const [draft, setDraft] = useReviewDraft('message', '', words);
  const learn = useComposerLesson({ subject: { workspaceId, topicId: '' }, title: null });
  // Why it did not go is told with its words, also where the page was opened anew meanwhile, and goes with the page that told it.
  const [startError, setStartError] = useReviewDraft<string | null>('refused', null, words);
  useEffect(() => () => setStartError(null), [setStartError]);
  const [sending, setSending] = useState(false);
  // The words leave the box as they go, so no other page can start them a second time. Only a failure brings them back.
  const start = () => {
    const text = draft.trim();
    if (text === '' || sending) return;
    setStartError(null);
    setSending(true);
    setDraft('');
    window.bridge.startArtifact(workspaceId, text).then(onStarted, failure => {
      setStartError(errorMessage(failure));
      setSending(false);
      setDraft(now => addToDraft(text, now));
    });
  };
  // The conversation takes the place of this list, and what was written since goes on there. Where its page was closed by then, it waits in the box.
  useLayoutEffect(() => {
    if (started === null) return;
    // Beside a refusal stands the question that was refused, which begins another one.
    if (startError === null) {
      if (draft.trim() !== '') prepareAgentInput(started.artifact.id, draft.trim());
      setDraft('');
    }
    onOpen(started.artifact.id, started);
  }, [draft, onOpen, setDraft, startError, started]);
  return <div className={`artifacts-list${rows?.length === 0 ? ' is-empty' : ''}`}>
    {learn.reader}
    <h2 className="artifacts-lessons__heading">Ask about this repository</h2>
    <ConversationComposer learn={learn} value={draft} onChange={setDraft} onSend={start} onStop={() => {}} onSteer={() => {}} onQueue={() => {}}
      running={false} sending={sending} disabled={false} sendEnabled={draft.trim() !== '' && !sending}
      steerEnabled={false} queueEnabled={false} models={[]} model={null} connection="open" placeholder="Ask a question, request an interactive page or type /learn…" turnControls={false} />
    {startError !== null && <Notice text={startError} />}
    <h2 className="artifacts-lessons__heading">Saved pages &amp; chats</h2>
    {rows === null ? error !== null && <Failure title="Couldn’t load your conversations" why={error} onRetry={refresh} />
      : rows.length === 0 ? <span className="artifacts-dim">Briefs, stories and chats appear here. Open a page and choose Guide me to turn it into a lesson.</span>
        : <div className="artifacts-rows">
          {rows.map(({ artifact, pages }) => <button key={artifact.id} type="button" className="artifacts-row" onClick={() => onOpen(artifact.id, null)}>
            {artifact.story === null ? <MessagesSquare size={16} className="artifacts-row__icon" aria-hidden="true" />
              : <BookOpen size={16} className="artifacts-row__icon" aria-label="Story" />}
            <span className="artifacts-row__title">{artifact.title}</span>
            {artifact.story?.state === 'DRAFT' && <span className="artifacts-row__draft" title="A story Shifting drafted from your finished work; open it to keep or discard it">
              Draft
            </span>}
            {artifact.working && <span className="artifacts-row__working" title="Answering"><Spinner label="Answering" /></span>}
            {pages > 0 && <span className="artifacts-row__pages" title={pages === 1 ? '1 page' : `${pages} pages`}><Files size={14} aria-hidden="true" />{pages}</span>}
            <span className="artifacts-row__age">{ago(artifact.updatedAt)}</span>
          </button>)}
        </div>}
  </div>;
}

/** One conversation, rendered as a task's transcript is: the same turns, steps, answers and question cards, with the page beside it. */
function Conversation({ workspaceId, artifactId, initial, initialPage, onBack, onLearn }: {
  workspaceId: string; artifactId: string; initial: ArtifactViewDto | null; initialPage?: string; onBack: () => void; onLearn: (page: ArtifactPageDto) => void;
}) {
  const [view, setView] = useState<ArtifactViewDto | null>(initial);
  const [events, setEvents] = useState<AgentEventEnvelope[]>([]);
  /** The last read that failed. What a poll reads heals by itself; an older or a newer part waits for the reader who asked for it. */
  const [missed, setMissed] = useState<{ why: string; direction: 'poll' | 'older' | 'newer' | 'latest' } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useReviewDraft('message', '', unsentWords('artifact', artifactId));
  usePreparedAgentInput(artifactId, text => setDraft(current => addToDraft(current, text)));
  const [pending, setPending] = useState<PendingMessage | null>(null);
  const [shown, setShown] = useState<string | null>(initialPage ?? null);
  useEffect(() => window.bridge.onArtifactReading(target => {
    if (target.workspaceId === workspaceId && target.artifactId === artifactId) setShown(target.pageId);
  }), [workspaceId, artifactId]);
  const [activityChoice, setActivityChoice] = useState<Record<string, boolean>>({});
  const [turnChoice, setTurnChoice] = useState<Record<string, boolean>>({});
  const live = useLive();
  // One that was just started takes the keyboard over from the box it was written in.
  const box = useRef<HTMLTextAreaElement>(null), fresh = useRef(initial !== null);
  useEffect(() => { if (fresh.current) box.current?.focus(); fresh.current = false; }, []);
  // A question that times out while the conversation shows needs no alert.
  useNoticeSource(artifactId);
  const held = useRef<AgentHistoryPageDto | null>(null);
  const following = useRef(true);
  const [loading, setLoading] = useState(false);
  const reading = useRef<{ promise: Promise<void>; latest: boolean } | null>(null);
  // Each answer bumps this, so a read that left before a send cannot bring back the idle state the send ended.
  const latest = useRef(0);
  const took = useCallback((next: ArtifactViewDto) => {
    latest.current++;
    if (live.current) setView(next);
  }, [live]);
  // One bounded read per refresh keeps the conversation usable even when its saved log is large.
  const refresh = useCallback((direction: 'poll' | 'older' | 'newer' | 'latest' = 'poll'): Promise<void> => {
    if (!live.current) return Promise.resolve();
    if (reading.current !== null) {
      if (direction === 'latest' && !reading.current.latest) {
        reading.current.latest = true;
        reading.current.promise = reading.current.promise.then(() => refresh('latest'));
      }
      return reading.current.promise;
    }
    const promise = (async () => {
      const asked = ++latest.current;
      // Once history is visible, the once-a-second poll stays silent.
      if (direction !== 'poll' || held.current === null) setLoading(true);
      const ended = (miss: typeof missed) => setMissed(current => direction === 'poll' && (current?.direction === 'older' || current?.direction === 'newer') ? current : miss);
      try {
        const next = await window.bridge.viewArtifact(workspaceId, artifactId);
        if (!live.current) return;
        const previous = held.current;
        if (direction !== 'poll' || following.current || previous === null) {
          const before = direction === 'older' ? previous?.beforeCursor ?? undefined : undefined;
          const after = direction === 'newer' ? previous?.afterCursor ?? undefined
            : direction === 'poll' && previous !== null ? String(previous.events.at(-1)?.sequence ?? 0) : undefined;
          const page = await window.bridge.artifactEvents(workspaceId, artifactId, before, after);
          if (!live.current) return;
          const joined = previous === null || direction === 'latest' ? page.events
            : direction === 'older' ? [...page.events, ...previous.events].slice(0, MAX_EVENTS)
            : [...previous.events, ...page.events].slice(-MAX_EVENTS);
          const first = joined[0]?.sequence ?? 1;
          const last = joined.at(-1)?.sequence ?? 0;
          held.current = { events: joined, firstSequence: joined.length > 0 ? first : null, lastSequence: joined.length > 0 ? last : null, latestSequence: page.latestSequence,
            beforeCursor: first > 1 ? String(first) : null, afterCursor: last < page.latestSequence ? String(last) : null };
          if (page.events.length > 0 || previous === null || direction === 'latest') setEvents(joined);
        }
        if (asked === latest.current) setView(next);
        ended(null);
      }
      catch (failure) {
        if (live.current) ended({ why: errorMessage(failure), direction });
      }
      finally {
        reading.current = null;
        if (live.current) setLoading(false);
      }
    })();
    reading.current = { promise, latest: direction === 'latest' };
    return promise;
  }, [artifactId, live, workspaceId]);
  useEffect(() => { void refresh(); }, [refresh]);
  const working = view?.artifact.working ?? false;
  usePoll(refresh, working || pending !== null || (missed?.direction === 'poll' && held.current !== null) || held.current?.afterCursor != null && following.current, VIEW_POLL_MS);
  const now = useNow(working);

  // The sent message shows at once, until its own event arrives.
  if (pending !== null && messageArrived(pending, events)) setPending(null);

  const before = held.current?.beforeCursor ?? null;
  const after = held.current?.afterCursor ?? null;
  const approvalReads = useApprovalReads(view?.questions ?? NO_QUESTIONS);
  const turns = useMemo(() => withApprovalAuthority(projectTranscript(events, null, {}, before === null, after === null),
    approvalReads, after === null && working), [events, before, after, approvalReads, working]);
  const history: ConversationHistory = { before, after, loading,
    onLoad: direction => { void refresh(direction); }, onFollow: value => {
      const resumed = value && !following.current;
      following.current = value;
      // At the end no other part is missed.
      if (value) setMissed(current => current?.direction === 'poll' ? current : null);
      if (resumed) void refresh('latest');
    } };
  const scroll = useConversationHistory(events, null, history);
  const current = working && after === null ? turns.at(-1) : undefined;
  /** The turn Stop was pressed on, until that failed. */
  const [stoppingTurn, setStoppingTurn] = useState<string | null>(null);
  const stopping = current?.turnId != null && current.turnId === stoppingTurn;
  const activeTurn = current?.turnId != null ? { id: current.turnId, state: 'RUNNING', cancellationRequestedAt: stopping ? current.startedAt : null } : null;
  const pages = view?.pages ?? [];
  const offers = view?.offers ?? [];
  // A new save shows at once; until the next one the panel stays on what the user picked.
  const newest = pages.length === 0 ? null : pages[pages.length - 1].id;
  const [lastPage, setLastPage] = useState(newest);
  if (newest !== lastPage) {
    setLastPage(newest);
    // The first read of a lesson's source must show the version it was taught from.
    if (lastPage !== null || !initialPage) setShown(newest);
  }
  const page = pages.find(entry => entry.id === shown) ?? pages[pages.length - 1] ?? null;
  const learn = useComposerLesson({
    subject: page ? { workspaceId, artifactId, pageId: page.id } : { workspaceId, topicId: '' },
    title: page?.title ?? view?.artifact.title ?? null,
    context: () => turns.slice(-3).flatMap(turn => [
      ...turn.users.map(user => `User: ${user.text.slice(0, 500)}`),
      ...turn.answer ? [`Assistant: ${turn.answer.text.slice(0, 900)}`] : [],
    ]).join('\n'),
  });
  const offer = offers.at(-1) ?? null;
  const making = working && pages.length === 0 && offer?.state === 'ACCEPTED';
  const since = events.findLast(event => event.type === 'user_message')?.occurredAt ?? view?.artifact.updatedAt ?? new Date().toISOString();

  const adopt = (next: ArtifactViewDto): Promise<void> => {
    took(next);
    // A read started before the action may still hold the old log, even if the action finished its turn.
    const inFlight = reading.current;
    return inFlight === null ? refresh() : inFlight.promise.then(() => refresh());
  };
  const act = (work: Promise<ArtifactViewDto>): Promise<void> => {
    setNotice(null);
    return work.then(adopt, failure => {
      setNotice(errorMessage(failure));
      throw failure;
    });
  };
  const submit = () => {
    const text = draft.trim();
    if (text === '' || working || pending !== null) return;
    scroll.followSend();
    setPending({ text, attachments: [], after: held.current?.latestSequence ?? 0, delivery: 'TURN' });
    setDraft('');
    act(window.bridge.sendArtifact(workspaceId, artifactId, text)).catch(() => {
      setPending(null);
      setDraft(current => addToDraft(text, current));
    });
  };
  const answer = (offerId: string, accept: boolean) => act(window.bridge.answerArtifactOffer(workspaceId, artifactId, offerId, accept)).catch(() => {});
  const decide: ApprovalDecider = (approvalId, decision, answers) =>
    window.bridge.answerArtifactQuestion(workspaceId, artifactId, approvalId, decision !== 'DENY', answers ?? {}).then(adopt);
  const stop = () => {
    setStoppingTurn(current?.turnId ?? null);
    window.bridge.stopArtifact(workspaceId, artifactId).catch(failure => { setStoppingTurn(null); setNotice(errorMessage(failure)); });
  };
  // A discarded story leaves the list, so the conversation closes behind it.
  const [deciding, setDeciding] = useState<'keep' | 'discard' | null>(null);
  const decideStory = (keep: boolean) => {
    setDeciding(keep ? 'keep' : 'discard');
    act(window.bridge.decideArtifactStory(workspaceId, artifactId, keep)).then(() => { if (!keep) onBack(); }, () => {}).finally(() => setDeciding(null));
  };

  const container = useRef<HTMLElement>(null);
  const { width, startResize } = useResizablePane(window.innerWidth < 1100 ? 340 : 420, 300, () => (container.current?.clientWidth ?? 1000) - 360);
  const split = pages.length > 0 || making;
  // Offers and pages show at the end of the turn that made them; pages saved before turns were recorded follow the transcript.
  const marks = (turnId: string | null) => <TurnMarks offers={offers.filter(entry => entry.turnId === turnId)} pages={pages.filter(entry => entry.turnId === turnId)}
    shown={page?.id ?? null} working={working} onShow={setShown} onAnswer={answer} />;

  return <section ref={container} className={`artifacts-page artifacts-conversation${split ? ' has-page' : ''}`} aria-label={view?.artifact.title ?? 'Conversation'}>
    {learn.reader}
    <div className="artifacts-chat" style={split ? { width: width ?? 420 } : undefined}>
      <header className="artifacts-bar">
        <button type="button" className="artifacts-icon-button" aria-label="Back to Learn" title="Back to Learn" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
        <span className="artifacts-bar__title">{view?.artifact.title}</span>
        <LostMark lost={missed?.direction === 'poll' && held.current !== null} />
        {page && <Button type="button" variant="ghost" size="sm" title={`Learn from ${page.title} · v${page.version}`} onClick={() => onLearn(page)}>
          <GraduationCap size={15} aria-hidden="true" />Guide me
        </Button>}
      </header>
      {view?.artifact.story?.state === 'DRAFT' && (
        <div className="artifacts-story" role="group" aria-label="Story draft">
          <BookOpen size={14} className="artifacts-story__icon" aria-hidden="true" />
          <span className="artifacts-story__text" title="Shifting drafted this story from your finished work. Keep it, discard it, or ask below for a change.">
            Story draft from your finished work
          </span>
          <Button variant="outline" size="sm" type="button" className="artifacts-button is-accent" pending={deciding === 'keep'} disabled={deciding === 'discard'} onClick={() => decideStory(true)}>Keep</Button>
          <Button variant="outline" size="sm" type="button" className="artifacts-button" pending={deciding === 'discard'} disabled={deciding === 'keep'} onClick={() => decideStory(false)}>Discard</Button>
        </div>
      )}
      <AgentConversation label="Conversation" turns={turns} durableTurns={NO_RECORDS} models={[]} now={now} scroll={scroll} connection="open"
        running={working} activeTurn={activeTurn} waiting={(view?.questions.length ?? 0) > 0} pendingMessage={pending} pendingApprovals={view?.pendingApprovals ?? []}
        activityChoice={activityChoice} turnChoice={turnChoice}
        onToggleTurn={(id, open) => setTurnChoice(current => ({ ...current, [id]: open }))}
        onToggleActivity={(id, open) => setActivityChoice(current => ({ ...current, [id]: open }))}
        onDecide={decide} onUseAgain={text => { setDraft(current => addToDraft(current, notHeld(current, text))); box.current?.focus(); }} turnFooter={marks}
        empty={missed !== null ? <Failure title="Couldn’t load this conversation" why={missed.why} onRetry={() => refresh('latest')} /> : view === null ? null : undefined}
        transcriptFooter={marks(null)}>
        {missed !== null && missed.direction !== 'poll' && held.current !== null && <Failure line title="Couldn’t load more activity" why={missed.why} onRetry={() => refresh(missed.direction)} />}
        {notice !== null && <div className="artifacts-notice"><Notice text={notice} /></div>}
        <ConversationComposer learn={learn} composerRef={box} value={draft} onChange={setDraft} onSend={submit} onStop={stop} onSteer={() => {}} onQueue={() => {}}
          running={working} sending={pending !== null} disabled={false} sendEnabled={draft.trim() !== '' && !working && pending === null}
          steerEnabled={false} queueEnabled={false} models={[]} model={null} connection="open" placeholder={page ? 'Ask a question, request a change or type /learn…' : 'Reply, or ask for a change…'}
          stopLabel="Stop" stopTitle="Stops the answer; what it said or saved stays" stopping={stopping} turnControls={false} />
      </AgentConversation>
    </div>
    {split && <>
      <div className="artifacts-divider" role="separator" aria-orientation="vertical" aria-label="Resize the conversation" title="Drag to resize"
        onMouseDown={event => startResize(event)} />
      <PagePanel workspaceId={workspaceId} artifactId={artifactId} pages={pages} page={page} title={offer?.title ?? 'New page'} since={since} />
    </>}
  </section>;
}

/** What a turn made beside its answer: the page it offered, as a card until answered, and each page version it saved. */
function TurnMarks({ offers, pages, shown, working, onShow, onAnswer }: {
  offers: ArtifactOfferDto[]; pages: ArtifactPageDto[]; shown: string | null; working: boolean;
  onShow: (pageId: string) => void; onAnswer: (offerId: string, accept: boolean) => Promise<void>;
}) {
  const [answering, setAnswering] = useState<{ id: string; accept: boolean } | null>(null);
  const reply = (id: string, accept: boolean) => {
    const sent = answering?.id === id ? answering.accept : null;
    return { pending: sent === accept, disabled: working || (sent !== null && sent !== accept),
      onClick: () => { setAnswering({ id, accept }); void onAnswer(id, accept).finally(() => setAnswering(null)); } };
  };
  if (offers.length === 0 && pages.length === 0) return null;
  return <div className="artifacts-marks">
    {pages.map(page => <button key={page.id} type="button" className={`artifacts-pageline${page.id === shown ? ' is-shown' : ''}`} title={`Show v${page.version} in the panel`}
      onClick={() => onShow(page.id)}>
      <FileText size={16} className="artifacts-pageline__icon" aria-hidden="true" />{page.title}<span className="artifacts-dim">· v{page.version}</span>
    </button>)}
    {offers.map(offer => offer.state !== 'SHOWN'
      ? <div key={offer.id} className="artifacts-line" title={`Offered “${offer.title}”; ${offer.state === 'ACCEPTED' ? 'you made it' : 'you said not yet'}`}>
        <FileText size={14} className="artifacts-line__icon" aria-hidden="true" />Page offered<span className="artifacts-dim" aria-hidden="true">·</span>
        {offer.state === 'ACCEPTED' ? 'made' : 'not yet'}
      </div>
      : <div key={offer.id} className="artifacts-offer">
        <div className="artifacts-offer__head">
          <FileText size={16} className="artifacts-offer__icon" aria-hidden="true" />
          <div className="artifacts-offer__text">
            <div className="artifacts-offer__title">{offer.title}</div>
            <div className="artifacts-offer__covers">{offer.covers}</div>
          </div>
        </div>
        <div className="artifacts-offer__actions">
          <Button variant="outline" size="sm" type="button" className="artifacts-button is-accent" {...reply(offer.id, true)}>Make the page</Button>
          <Button variant="outline" size="sm" type="button" className="artifacts-button" {...reply(offer.id, false)}>Not yet</Button>
        </div>
      </div>)}
  </div>;
}

/** A message the backend refused, said where it was sent; a busy workspace gets a clock, anything else a warning. */
function Notice({ text }: { text: string }) {
  const busy = text.startsWith(BUSY);
  return <div className="artifacts-line" role="alert" title={busy ? 'Only one conversation per repository answers at a time. Send again when it finishes.' : undefined}>
    {busy ? <Clock size={14} className="artifacts-line__icon" aria-hidden="true" /> : <TriangleAlert size={14} className="artifacts-line__icon is-warn" aria-hidden="true" />}
    <span className="artifacts-line__what">{text}</span>
  </div>;
}

function PagePanel({ workspaceId, artifactId, pages, page, title, since }: {
  workspaceId: string; artifactId: string; pages: ArtifactPageDto[]; page: ArtifactPageDto | null; title: string; since: string;
}) {
  return <section className="artifacts-panel" aria-label="Page">
    {page !== null
      ? <ArtifactFrame workspaceId={workspaceId} artifactId={artifactId} pageId={page.id} pages={pages} />
      : <>
        <header className="artifacts-bar artifacts-panel__bar">
          <span className="artifacts-panel__title"><FileText size={16} aria-hidden="true" /><span>{title}</span></span>
        </header>
        <div className="artifacts-panel__placeholder" role="status">
          <Spinner />Writing the page…<Elapsed since={since} />
        </div>
      </>}
  </section>;
}

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1_000));
  return <span className="artifacts-elapsed">{stopwatch(seconds)}</span>;
}

function useLive() {
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  return live;
}

function usePoll(refresh: () => Promise<unknown>, active: boolean, ms: number): void {
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => { void refresh(); }, ms);
    return () => window.clearInterval(timer);
  }, [active, ms, refresh]);
}

/** The page itself is a native view main lays over this box; it hides whenever app content covers the box. */
export function ArtifactFrame({ workspaceId, artifactId, pageId, pages, bare = false }: {
  workspaceId: string; artifactId: string; pageId: string; pages: ArtifactPageDto[];
  /** Leaves the reader's own bar out, for a host that draws one. */
  bare?: boolean;
}) {
  const book = JSON.stringify(pages.map(({ id, key, version, title, commit }) => ({ id, key, version, title, commit })));
  const element = useRef<HTMLDivElement>(null);
  const sent = useRef<string | null>(null);
  const covered = useContext(LayerCovered);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const invalidateBackground = useFocusBreakSurface(!covered && error === null ? JSON.stringify([workspaceId, artifactId, pageId]) : null);

  useEffect(() => { setError(null); }, [pageId]);

  useEffect(() => {
    const frame = element.current;
    if (frame === null) return;
    const readerPages = JSON.parse(book) as ArtifactReaderPage[];
    let live = true;
    let awaitingPage = true;
    const present = (allowFocusRestore = true) => {
      const obscured = placeCovered(frame);
      const box = frame.getBoundingClientRect();
      const active = error === null && !covered && box.width > 0 && box.height > 0;
      const visible = active && !obscured;
      const target = active ? { workspaceId, artifactId, pageId, pages: readerPages, bare } : null;
      const bounds = visible ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
      // Every DOM change anywhere in the app lands here; only a real change reaches main.
      const key = JSON.stringify([target, bounds, attempt, allowFocusRestore]);
      if (key === sent.current) return;
      sent.current = key;
      const loadingPage = visible && awaitingPage;
      if (loadingPage) awaitingPage = false;
      window.bridge.showArtifact(target, bounds, allowFocusRestore).then(() => {
        // The reused native view may still show its old document until this first load finishes.
        if (live && loadingPage) invalidateBackground?.();
      }).catch(failure => {
        if (!live) return;
        sent.current = null;
        setError(errorMessage(failure));
      });
    };
    const layout = () => present();
    const focus = (event: FocusEvent) => {
      const focused = event.target;
      const entrance = document.querySelector('[data-focus-break-entrance]');
      if (event.isTrusted && focused instanceof HTMLElement && focused !== document.body && focused !== document.documentElement
        && entrance?.checkVisibility() && !entrance.contains(focused)) present(false);
    };
    const resize = new ResizeObserver(layout);
    resize.observe(frame);
    const dialogs = new MutationObserver(layout);
    dialogs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'data-focus-break-entrance'] });
    window.addEventListener('resize', layout);
    document.addEventListener('focusin', focus);
    layout();
    return () => { live = false; resize.disconnect(); dialogs.disconnect(); window.removeEventListener('resize', layout); document.removeEventListener('focusin', focus); };
  }, [artifactId, attempt, bare, book, covered, error, pageId, workspaceId, invalidateBackground]);

  useEffect(() => () => {
    // Returning from a lesson can restore this same frame at exactly the same bounds.
    sent.current = null;
    void window.bridge.showArtifact(null, null).catch(() => {});
  }, []);

  return <div className="artifacts-page__view" data-native-view="" ref={element}>
    {error !== null && <Failure title="Couldn’t open this page" why={error} onRetry={() => { setError(null); setAttempt(value => value + 1); }} />}
  </div>;
}
