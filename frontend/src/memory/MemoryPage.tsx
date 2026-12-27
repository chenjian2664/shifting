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
import { Button, Failure, Spinner, WaitButton } from '@shifting/ui/slate';
import { AgentSetupNotice, useAgentAvailability } from '../agents/availability';
import { BookOpen, Check, ChevronRight, FileText, GitPullRequest, Globe, Quote, Sprout, SquareTerminal, ThumbsDown, ThumbsUp, TriangleAlert, User, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import Toast from '../Toast';
import '../css/memory.css';
import '../css/repository-context.css';
import { errorMessage } from '../errorMessage';
import { RunLine, SpecCheckDrawer, SpecFinding, type SpecCheckActions, type SpecCheckData } from '../repository-context/ContextSpecCheck';
import type { ContextBuildViewDto, ContextSpecCheckDto } from '../repository-context/contracts';
import { Icon } from '../repository-context/icons';
import { activeCheck, checkActive, checkProgress, modelLine, plural, shortDate, shortSha } from '../repository-context/model';
import { CHECK_STATE, checkSummary, openFindings } from '../repository-context/specChecks';
import { useLoaded } from '../settings/saves';
import { Unread } from '../settings/Unread';
import type { AgentRuntimeStopImpactDto, ModelSettingsDto, WorkspaceDto } from '../types';
import { useNow } from '../useNow';
import { workItemRoute } from '../workitems/contracts';
import { workspaceReviewTaskRoute } from '../workspaces/model';
import { MemoryDrawer } from './MemoryDrawer';
import { CardLine, MemoryUse, RunCard, SourceChoices } from './MemoryTools';
import { ReplayDrawer, ReplaysSection } from './ReplaysSection';
import { findingGroupLabel } from './contracts';
import type { MemoryDto, MemoryKind, MemoryPageDto, MemoryPullDto } from './contracts';
import {
  age,flagged,
  kilobytes,
  KIND_LABEL,
  matches,MEMORY_CHANGED,memoryFlags,sourceChip,titleRepeated,type MemoryKindFilter,type MemorySourceFilter,
} from './model';
import { replayRunning } from './replays';

const KINDS: MemoryKind[] = ['RULE', 'RECIPE', 'SPEC'];
const TABS = [
  ['memories', 'Memories'], ['outcomes', 'Outcomes'], ['learn', 'Learn from PRs'], ['needs', 'Needs you'],
  ['specs', 'Spec checks'], ['replays', 'Replays'], ['guidelines', 'Guidelines'],
] as const;
type MemoryTab = typeof TABS[number][0];
type ContextRun = NonNullable<ContextBuildViewDto['build']>;

/** What the workspace's one restricted run is called where a message names it. */
const RUN_NAMES: Record<ContextRun['kind'], string> = { CHECK: 'check', HARVEST: 'harvest', GUIDES: 'guides read', FOLD: 'fold' };
type Drawer = { kind: 'spec'; directory: string | null } | { kind: 'memory'; id: string } | { kind: 'replay'; id: string };

/**
 * The workspace's repository memory: what agents receive, what needs the user, the guideline files every turn reads, the spec
 * checks, and the review replays. Opening the page only reads local state; a check starts only from Check against spec.
 */
export default function MemoryPage({ workspace }: { workspace: WorkspaceDto }) {
  const workspaceId = workspace.id;
  const availability = useAgentAvailability(workspaceId);
  const repository = `${workspace.monitoredOwner}/${workspace.monitoredRepo}`;
  const [page, setPage] = useState<MemoryPageDto | null>(null);
  const [checks, setChecks] = useState<ContextSpecCheckDto[] | null>(null);
  const [build, setBuild] = useState<ContextBuildViewDto | null>(null);
  // Behind the agent routes, which refuse until agent startup recovery ends; the rest of the page does not wait for them.
  const { value: replays, keep: keepReplays, ...unreadReplays } = useLoaded(() => window.bridge.listReviewReplays(workspaceId), workspaceId);
  const readReplays = unreadReplays.read;
  const [deleting, setDeleting] = useState<string | null>(null);
  const [models, setModels] = useState<ModelSettingsDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ id: number; text: string; undo: string | null } | null>(null);
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [tab, setTab] = useState<MemoryTab>('memories');
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => { if (scroll.current !== null) scroll.current.scrollTop = 0; }, [tab]);
  const [impact, setImpact] = useState<AgentRuntimeStopImpactDto | null>(null);
  const [kind, setKind] = useState<MemoryKindFilter>('ALL');
  const [source, setSource] = useState<MemorySourceFilter>('ANY');
  const [query, setQuery] = useState('');
  const mounted = useRef(true);
  /** Settles once what runs is done. */
  const inFlight = useRef<Promise<void> | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  const say = useCallback((text: string, undo: string | null = null) => setToast({ id: Date.now(), text, undo }), []);
  const searchPulls = useCallback((query: string) => window.bridge.searchMemoryPulls(workspaceId, query), [workspaceId]);
  const load = useCallback(async () => {
    const [nextPage, nextChecks, nextBuild] = await Promise.all([window.bridge.getMemoryPage(workspaceId),
      window.bridge.getRepositoryContextSpecChecks(workspaceId), window.bridge.getRepositoryContextBuild(workspaceId)]);
    if (!mounted.current) return;
    setPage(nextPage);
    setChecks(nextChecks);
    setBuild(nextBuild);
    setLoadError(null);
  }, [workspaceId]);

  const read = useCallback(() => load().catch(cause => { if (mounted.current) setLoadError(errorMessage(cause)); }), [load]);
  useEffect(() => {
    mounted.current = true;
    void read();
    void window.bridge.getModelSettings(workspaceId).then(value => { if (mounted.current) setModels(value); }).catch(() => {});
    return () => { mounted.current = false; };
  }, [read, workspaceId]);

  const running = (checks !== null && activeCheck(checks) !== null) || build?.build?.outcome === 'RUNNING' || build?.build?.task?.state === 'OPEN'
    || replays?.some(replayRunning) === true;
  // A check saves candidates and results during its turns, and between them says whether it goes on.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => { void load().catch(() => {}); void readReplays(); }, 2000);
    return () => { clearInterval(timer); };
  }, [load, readReplays, running]);
  const now = useNow(running);

  const drawerOpen = drawer !== null;
  useEffect(() => {
    if (drawerOpen) panel.current?.focus();
    else opener.current?.focus();
  }, [drawerOpen]);

  const perform = useCallback(async (operation: () => Promise<void>) => {
    if (inFlight.current !== null) return false;
    const { promise, resolve } = Promise.withResolvers<void>();
    inFlight.current = promise;
    setBusy(true);
    setActionError(null);
    try { await operation(); return true; }
    catch (cause) { if (mounted.current) { setActionError(errorMessage(cause)); void load().catch(() => {}); } return false; }
    finally { inFlight.current = null; resolve(); if (mounted.current) setBusy(false); }
  }, [load]);

  /** Applies a change the backend answered with the whole page, and tells the sidebar count. */
  const change = useCallback((operation: () => Promise<MemoryPageDto>, done: () => void): Promise<boolean> => perform(async () => {
    const next = await operation();
    if (!mounted.current) return;
    setPage(next);
    window.dispatchEvent(new CustomEvent(MEMORY_CHANGED, { detail: workspaceId }));
    done();
  }), [perform, workspaceId]);

  // A fold may take away the memory that is open; its drawer goes along.
  useEffect(() => {
    if (drawer?.kind === 'memory' && page?.memories.some(memory => memory.id === drawer.id) === false) setDrawer(null);
  }, [drawer, page]);

  // Its views stand there before anything is read, each with its number and its spinner once that is known.
  const run = build?.build ?? null;
  const needs = page?.memories.filter(flagged) ?? [];
  const tabs = <div className="mem-page-tabs" data-tabs="page" role="tablist" aria-label="Memory sections">
    {TABS.map(([id, label], index) => <button type="button" key={id} id={`mem-tab-${id}`} role="tab"
      aria-selected={tab === id} aria-controls={`mem-panel-${id}`} tabIndex={tab === id ? 0 : -1}
      title={id === 'guidelines' && page?.head != null ? `As of ${shortSha(page.head)}` : undefined}
      onClick={() => setTab(id)}
      onKeyDown={event => {
        const next = event.key === 'ArrowRight' ? (index + 1) % TABS.length
          : event.key === 'ArrowLeft' ? (index + TABS.length - 1) % TABS.length
            : event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : null;
        if (next === null) return;
        event.preventDefault();
        setTab(TABS[next][0]);
        event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
      }}>
      {label}{id === 'needs' && needs.length > 0 && <span className="mem-page-tab__needs">{needs.length}</span>}
      {((id === 'learn' && (run?.kind === 'HARVEST' || run?.kind === 'FOLD') && run.outcome === 'RUNNING') || (id === 'guidelines' && run?.kind === 'GUIDES' && run.outcome === 'RUNNING')
        || (id === 'specs' && checks !== null && activeCheck(checks) !== null) || (id === 'replays' && replays?.some(replayRunning)))
        && <Spinner size={12} label="Running" />}
    </button>)}
  </div>;
  if (page === null || checks === null || build === null) {
    return <div className="rcp"><div className="rcp-content">
      <div className="mem-page-header"><div className="rcp-inner mem-inner"><h1 className="sr-only">Memory</h1>{tabs}</div></div>
      <div className="rcp-scroll mem-page-scroll"><div className="rcp-inner mem-inner mem-panel" id={`mem-panel-${tab}`} role="tabpanel" aria-labelledby={`mem-tab-${tab}`}>
        <Unread what="memory" error={loadError} read={read} /></div></div>
    </div></div>;
  }

  const data: SpecCheckData = { workspaceId, repository, checks, build, model: modelLine(models), now };
  const actions: SpecCheckActions = {
    start: (directory, specs, maxReproductions) => perform(async () => {
      const started = await window.bridge.startRepositoryContextSpecCheck(workspaceId, { requestKey: crypto.randomUUID(),
        expectedBuildSequence: build.buildRequestSequence, directory, specs, maxReproductions });
      if (!mounted.current) return;
      setBuild(started.build);
      setChecks(value => [...(value ?? []).filter(item => item.directory !== started.check.directory), started.check]);
      say('Spec check started · findings appear as their tests fail');
    }),
    stop: taskId => perform(async () => {
      setBuild(await window.bridge.stopRepositoryContextBuild(workspaceId, taskId));
      await load();
      say('Spec check stopped · confirmed findings kept');
    }),
    dismissFinding: (check, candidateId, reason, rule) => perform(async () => {
      const saved = await window.bridge.dismissRepositoryContextSpecFinding(workspaceId, check.id, candidateId, rule === null ? { reason } : { reason, rule });
      if (!mounted.current) return;
      setChecks(value => (value ?? []).map(item => item.id === saved.id ? saved : item));
      if (rule !== null) await load();
      say(rule === null ? 'Finding dismissed · nothing was posted' : 'Finding dismissed · your rule is in memory · nothing was posted');
    }),
    openIssue: (check, candidate) => perform(async () => {
      const item = await window.bridge.specWorkItem(workspaceId, check.id, candidate.id);
      window.location.hash = workItemRoute(workspaceId, item.id);
    }),
  };
  const open = (next: Drawer) => {
    if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
    if (next.kind === 'spec') setTab('specs');
    setActionError(null);
    setDrawer(next);
  };
  const close = () => { setActionError(null); setDrawer(null); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && drawer !== null && !event.defaultPrevented) { close(); event.preventDefault(); }
  };
  const openUrl = (url: string): void => void window.bridge.openInAppBrowser(url);
  const task = run?.task ?? null;
  const settle = (operation: () => Promise<ContextBuildViewDto>) => perform(async () => { setBuild(await operation()); });
  const ordered = checks.toSorted((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt));
  const memories = page.memories;
  const visible = memories.filter(memory => matches(memory, kind, source, query));
  const selected = drawer?.kind === 'memory' ? memories.find(memory => memory.id === drawer.id) ?? null : null;
  const replay = drawer?.kind === 'replay' ? replays?.find(item => item.id === drawer.id) ?? null : null;
  // Why something did not work stands where it was asked: in a dialog, else in the drawer, else on the page.
  const asking = deleting !== null || impact !== null;
  const drawerError = asking ? null : actionError;
  const mark = (id: string, commentId: string, memory: boolean, raised: boolean) => perform(async () => {
    await keepReplays(async held => {
      const next = await window.bridge.markReviewReplay(workspaceId, id, { commentId, memory, raised });
      return (held ?? []).map(item => item.id === next.id ? next : item);
    });
  });
  const fresh = new Set(page.harvest.last?.outcome === 'DONE' || page.harvest.last?.outcome === 'FULL' ? page.harvest.last.saved : []);
  const learn = (pull: number | null) => perform(async () => {
    const started = await window.bridge.startMemoryHarvest(workspaceId, { requestKey: crypto.randomUUID(), expectedBuildSequence: build.buildRequestSequence,
      pull, repo: pull === null ? null : repository });
    if (!mounted.current) return;
    setBuild(started.view);
    await load();
    const what = pull === null ? plural(started.pulls, 'pull request') : `#${pull}`;
    say(started.started ? `Learning from ${what} · ${plural(started.threads, 'maintainer thread')} to read` : `No new maintainer threads in ${what}`);
  });
  const readGuides = () => perform(async () => {
    const read = await window.bridge.readMemoryGuides(workspaceId, { requestKey: crypto.randomUUID(), expectedBuildSequence: build.buildRequestSequence });
    if (!mounted.current) return;
    setBuild(read.view);
    await load();
    say(read.started ? `Reading ${plural(read.files, 'guide file')} · conventions become specs, commands recipes`
      : read.removed > 0 ? `No guide changed · ${plural(read.removed, 'memory', 'memories')} of removed guides deleted` : 'No guide changed since the last read');
  });
  const fold = () => perform(async () => {
    const started = await window.bridge.foldMemory(workspaceId, { requestKey: crypto.randomUUID(), expectedBuildSequence: build.buildRequestSequence });
    if (!mounted.current) return;
    setBuild(started.view);
    await load();
    const retired = started.retired > 0 ? ` · ${plural(started.retired, 'unused rule')} retired` : '';
    say(started.started ? `Folding learned rules${retired}` : `Fewer than two learned rules to fold${retired}`);
  });
  /** Waits for what runs, and is offered again where it did not work. */
  const undoDelete = async (id: string) => {
    setToast(null);
    await inFlight.current;
    if (!await change(() => window.bridge.undoDeleteMemory(workspaceId, id), () => say('Memory restored'))) say('Memory deleted', id);
  };
  const saveSwitches = (next: { reviews: boolean; development: boolean }) =>
    change(() => window.bridge.saveMemorySwitches(workspaceId, next), () => say(next.reviews || next.development ? 'Memory switches saved' : 'Agents get no memory now'));
  const outcomeCount = page.outcomes.reviews.length + page.outcomes.development.length + page.outcomes.growing.length;
  const hideNote = (key: string, hidden: boolean, who: string) => change(() => window.bridge.hideMemoryOutcome(workspaceId, key, hidden),
    () => say(hidden ? `${who} no longer get this note` : `${who} get this note again`));
  return <div className="rcp" onKeyDown={onKeyDown}>
    <div className="rcp-content" inert={drawer !== null}>
      <div className="mem-page-header">
        <div className="rcp-inner mem-inner">
          <h1 className="sr-only">Memory</h1>
          {tabs}
          {availability.development && tab === 'specs' && <div className="rcp-head__actions">
            <Button size="sm" type="button" onClick={() => open({ kind: 'spec', directory: null })}><Icon name="bolt" size={14} />
              Check against spec</Button>
          </div>}
          {/* Over what scrolls, since what was pressed may be far down. */}
          {actionError !== null && drawer === null && !asking && <div className="rcp-error" role="alert">{actionError}
            <button type="button" className="rcp-link" onClick={() => setActionError(null)}>Dismiss</button></div>}
        </div>
      </div>
      <div className="rcp-scroll mem-page-scroll" ref={scroll}>
        <div className="rcp-inner mem-inner mem-panel" id={`mem-panel-${tab}`} role="tabpanel" aria-labelledby={`mem-tab-${tab}`} tabIndex={0}>
          {tab === 'learn' && <section className="mem-section is-cards" aria-label="Learn from PRs">
            <LearnCard page={page} data={data} busy={busy} onLearn={learn} onSearch={searchPulls} onStop={actions.stop}
              onDelete={id => change(() => window.bridge.deleteMemory(workspaceId, id), () => say('Memory deleted', id))}
              onOpen={id => open({ kind: 'memory', id })} />
            <FoldCard page={page} data={data} busy={busy} onFold={fold} onStop={actions.stop}
              onUndo={id => change(() => window.bridge.undoMemoryFold(workspaceId, id), () => say('Undone · the rules are back'))} />
          </section>}
          {tab === 'specs' && run !== null && run.kind === 'CHECK' && run.outcome === 'RUNNING' && <div className="rcp-status" role="status" aria-live="polite"><div className="rcp-status__row">
            <span className="rcp-status__icon rcp-tone--blue"><Spinner /></span>
            <div className="rcp-status__main">
              <div className="rcp-status__headline">Checking {checks.find(check => check.id === run.checkId)?.directory ?? 'a directory'}</div>
              {activeCheck(checks) !== null && <div className="rcp-status__text">{checkProgress(activeCheck(checks) as ContextSpecCheckDto)}</div>}
              <RunFeed run={run} />
              {run.pendingApprovals > 0 && <div className="rcp-alert">This check is waiting for approval. Checks cannot be steered; stop it to end the pending request.</div>}
              <div className="rcp-actions"><StopRun run={run} busy={busy} onStop={actions.stop} /></div>
            </div>
          </div></div>}
          {run !== null && run.outcome !== 'RUNNING' && task !== null && !build.canStart && <div className="rcp-alert">
            {task.mutationClaim === 'RECOVERY' ? `The last ${RUN_NAMES[run.kind]}’s agent process needs recovery before another run can start.`
              : task.state === 'OPEN' ? `The last ${RUN_NAMES[run.kind]} hasn’t settled yet. It usually finishes on its own.`
                : `The last ${RUN_NAMES[run.kind]}’s worktree is still retained. Clean it up before starting another run.`}
            <div className="rcp-actions">
              {task.mutationClaim === 'RECOVERY' && <WaitButton variant="outline" size="sm" busy={busy} onClick={() => perform(async () => {
                const found = await window.bridge.getRepositoryContextBuildStopImpact(workspaceId, task.id);
                if (found.taskId !== task.id) throw new Error('The runtime belongs to another task.');
                setImpact(found);
              })}>Stop remaining processes</WaitButton>}
              {task.state === 'OPEN' && run.activeTurn === null && <WaitButton variant="outline" size="sm" busy={busy}
                onClick={() => settle(() => window.bridge.failRepositoryContextBuild(workspaceId, task.id, 'User ended the spec check.'))}>Mark failed</WaitButton>}
              {task.state !== 'OPEN' && task.worktreeRemovedAt === null && <WaitButton variant="outline" size="sm" busy={busy}
                onClick={() => settle(() => window.bridge.cleanupRepositoryContextBuild(workspaceId, task.id))}>Clean up worktree</WaitButton>}
            </div>
          </div>}

          {tab === 'needs' && <section className="mem-section" aria-label="Needs you">
            <h2 className="sr-only">Needs you · {needs.length}</h2>
            {needs.length === 0 ? <div className="rcp-empty">No memories need your attention.</div> : <div className="mem-box">{needs.map(memory => {
              const flag = memoryFlags(memory)[0];
              return <button type="button" key={memory.id} className="mem-need" onClick={() => open({ kind: 'memory', id: memory.id })}>
                <span className="mem-need__icon"><TriangleAlert size={16} aria-hidden="true" /></span>
                <span className="mem-need__main"><span className="mem-need__title">{memory.title}</span>
                  <span className="mem-need__meta"><span className="mem-warn">{flag.title}</span> · {flag.detail}</span></span>
                <span className="rcp-age">{age(memory.reports.at(-1)?.at ?? memory.updatedAt, now)}</span>
                <ChevronRight size={14} aria-hidden="true" className="mem-chevron" />
              </button>;
            })}</div>}
          </section>}

          {tab === 'memories' && <section className="mem-section" aria-label="Memories">
            <div className="mem-section__bar">
              {memories.length > 0 && <>
                <input type="search" aria-label="Filter memories" placeholder="Search memories" className="mem-filter" value={query} onChange={event => setQuery(event.target.value)} />
                <div data-tabs="choice" role="group" aria-label="Kind">
                  {(['ALL', ...KINDS] as MemoryKindFilter[]).map(value => <button type="button" key={value} aria-pressed={kind === value}
                    onClick={() => setKind(value)}>
                    {value === 'ALL' ? 'All' : KIND_LABEL[value].many} <span className="mem-muted">{memories.filter(memory => matches(memory, value, 'ANY', '')).length}</span>
                  </button>)}
                </div>
                <SourceChoices memories={memories} value={source} onChange={setSource} />
              </>}
              <MemoryUse switches={page.switches} busy={busy} onSave={saveSwitches} />
            </div>
            {memories.length === 0
              ? <div className="mem-empty">
                <span>No rules, recipes or specs saved yet.</span>
                {availability.development && <Button type="button" size="sm" variant="outline" onClick={() => {
                  setTab('learn');
                  document.getElementById('mem-tab-learn')?.focus();
                }}>Learn from pull requests</Button>}
              </div>
              : visible.length === 0 ? <div className="mem-empty">
                <span>No matching memories.</span>
                <Button type="button" size="sm" variant="outline" onClick={() => { setKind('ALL'); setSource('ANY'); setQuery(''); }}>Clear filters</Button>
              </div>
                : KINDS.map(group => {
                  const items = visible.filter(memory => memory.kind === group);
                  if (items.length === 0) return null;
                  return <div className="mem-group" key={group}>
                    {kind === 'ALL' && <div className="mem-group__label">{KIND_LABEL[group].many}</div>}
                    <div className="mem-list">{items.map(memory => <MemoryRow key={memory.id} memory={memory} now={now} fresh={fresh.has(memory.id)}
                      selected={selected?.id === memory.id} onOpen={() => open({ kind: 'memory', id: memory.id })} />)}</div>
                  </div>;
                })}
          </section>}

          {tab === 'outcomes' && <section className="mem-section" aria-label="Outcomes">
            <h2 className="sr-only">From outcomes · {outcomeCount}</h2>
            <div className="mem-muted">Agents get these lines with their memory: reviews learn which findings you use and authors act on, development tasks how your merged
              changes went over the last 90 days, and both where you are growing, so they explain instead of deciding for you.</div>
            {outcomeCount === 0
              ? <div className="rcp-empty">No notes yet. A note appears once enough of your work here went one way: five settled findings of one kind, or
                three merged changes in an area.</div>
              : <>
                {page.outcomes.growing.length > 0 && <div className="mem-group">
                  <div className="mem-group__label">Growing areas · {page.outcomes.growing.length}</div>
                  <div className="mem-box">{page.outcomes.growing.map(note => <OutcomeRow key={note.key} tone="grow" hidden={note.hidden} who="Agents"
                    title={note.area} count={note.how} busy={busy}
                    tip="You are building skill here, so reviews and development tasks explain the why behind what they do and leave design decisions to you, and rules that would prepare a review or start a task only watch."
                    onHide={hidden => hideNote(note.key, hidden, 'Agents')} />)}</div>
                </div>}
                {page.outcomes.reviews.length > 0 && <div className="mem-group">
                  <div className="mem-group__label">Reviews · {page.outcomes.reviews.length}</div>
                  <div className="mem-box">{page.outcomes.reviews.map(note => <OutcomeRow key={note.key} tone={note.kind === 'KEEP' ? 'keep' : 'change'} hidden={note.hidden}
                    who="Reviews" title={findingGroupLabel(note.group)} count={`${note.used}/${note.decided} used`} busy={busy}
                    tip={`You posted or had fixed ${note.used} of the ${note.decided} ${findingGroupLabel(note.group)} you settled; the rest you resolved without `
                      + 'either, or left open when the pull request closed.'
                      + (note.judged === 0 ? '' : ` Authors acted on ${note.acted} of the ${note.judged} posted ones a later review judged.`)}
                    onHide={hidden => hideNote(note.key, hidden, 'Reviews')} />)}</div>
                </div>}
                {page.outcomes.development.length > 0 && <div className="mem-group">
                  <div className="mem-group__label">Development tasks · {page.outcomes.development.length}</div>
                  <div className="mem-box">{page.outcomes.development.map(note => <OutcomeRow key={note.key} tone={note.kind === 'KEEP' ? 'keep' : 'change'} hidden={note.hidden}
                    who="Development tasks" title={note.area ?? 'This repository'} busy={busy}
                    count={note.kind === 'KEEP' ? `${note.count}/${note.of} clean` : `${note.count}/${note.of} needed more`}
                    tip={note.kind === 'KEEP' ? `${note.count} of your last ${note.of} changes here merged after the first review round, with no failed check to fix.`
                      : `${note.count} of your last ${note.of} changes here needed 2 or more extra review rounds or a failed check fixed`
                        + (note.roughLines === null ? '.' : `; they had a median of ${note.roughLines} changed lines, the others ${note.otherLines ?? 0}.`)}
                    onHide={hidden => hideNote(note.key, hidden, 'Development tasks')} />)}</div>
                </div>}
              </>}
          </section>}

          {tab === 'specs' && <section className="mem-section" aria-label="Spec checks">
            <h2 className="sr-only">Spec checks · {ordered.length}</h2>
            {ordered.length === 0
              ? <div className="rcp-empty">No spec check yet. A check reads the pages a directory’s code links, decides which are specifications, and reproduces each
                gap it finds with a test. Only a gap whose test fails is reported, and each specification it used becomes a memory.</div>
              : ordered.map(check => {
                const findings = openFindings(check);
                return <article key={check.id} className="mem-box mem-spec-check" aria-label={check.directory}>
                  <button type="button" className={`rcp-review rcp-tone--${CHECK_STATE[check.state].tone}`}
                    onClick={() => open({ kind: 'spec', directory: check.directory })}>
                    <span className="rcp-review__main"><span className="rcp-review__title">{check.directory}</span>
                      <span className="rcp-review__meta"><span className="rcp-review__kind">{CHECK_STATE[check.state].label}</span><span className="rcp-sep">·</span>
                        <span className="rcp-review__origin">{checkActive(check) ? checkProgress(check) : checkSummary(check)}</span></span></span>
                    <span className="rcp-age">{shortDate(check.endedAt ?? check.startedAt, now)}</span>
                    <span className="rcp-link">Check details</span>
                  </button>
                  <div className="mem-spec-findings">
                    <h3 className="mem-section__title">Findings · {findings.length}</h3>
                    {findings.length === 0 && <p className="mem-muted">{checkActive(check)
                      ? 'Confirmed gaps appear here as their tests fail.' : 'No confirmed findings to review.'}</p>}
                    {findings.map(candidate => <SpecFinding key={candidate.id} data={data} actions={actions} busy={busy} check={check} candidate={candidate} />)}
                  </div>
                </article>;
              })}
          </section>}

          {tab === 'replays' && (replays === null ? <Unread {...unreadReplays} what="replays" />
            : <ReplaysSection replays={replays} now={now} onOpen={id => open({ kind: 'replay', id })} />)}

          {tab === 'guidelines' && <section className="mem-section" aria-label="Guidelines">
            <GuidesCard page={page} data={data} busy={busy} onRead={readGuides} onStop={actions.stop}
              onDelete={id => change(() => window.bridge.deleteMemory(workspaceId, id), () => say('Memory deleted', id))}
              onOpen={id => open({ kind: 'memory', id })} />
            <h2 className="mem-section__title">Guidelines · {plural(page.guidelines.length, 'file')}</h2>
            <div className="mem-muted">Every agent turn gets these files as reference data, read from the commit it starts at; reviews read their base branch.
              Reviews also read the CLAUDE.md or AGENTS.md beside the paths they change.</div>
            {page.guidelines.length === 0
              ? <div className="rcp-empty">No CLAUDE.md, AGENTS.md, CONTRIBUTING.md or DEVELOPMENT.md at the root or in .github at the monitored head.</div>
              : <div className="mem-box">{page.guidelines.map(file => <div className="mem-guideline" key={file.path}>
                <FileText size={14} aria-hidden="true" className="mem-chevron" />
                <span className="mem-guideline__path">{file.path}</span>
                <span className={file.cut ? 'mem-warn' : 'mem-muted'}>{kilobytes(file.bytes)}{file.cut ? ', cut at 16 KB' : ''}</span>
                <button type="button" className="rcp-link" onClick={() => openUrl(file.url)}>Open</button>
              </div>)}</div>}
          </section>}
        </div>
      </div>
    </div>
    {drawer !== null && (drawer.kind === 'spec' || selected !== null || replay !== null) && <div data-soft="sheet" className="rcp-scrim"
      onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
      <div ref={panel} className="rcp-drawer" role="dialog" aria-modal="true" aria-label={drawer.kind === 'spec' ? 'Spec check' : drawer.kind === 'replay' ? 'Replay' : 'Memory'}
        tabIndex={-1}>
        {drawer.kind === 'spec'
          ? <SpecCheckDrawer key={drawer.directory ?? 'new'} data={data} actions={actions} busy={busy} error={drawerError} directory={drawer.directory}
            onClose={close} />
          : replay !== null ? <ReplayDrawer replay={replay} busy={busy} error={drawerError} now={now} onClose={close}
            onMark={(commentId, memory, raised) => mark(replay.id, commentId, memory, raised)}
            onDelete={() => { setActionError(null); setDeleting(replay.id); }} onOpenUrl={openUrl}
            onOpenReview={reviewId => { window.location.hash = workspaceReviewTaskRoute(workspaceId, reviewId); }} />
          : selected !== null && <MemoryDrawer key={selected.id} memory={selected} busy={busy} error={drawerError} now={now} onClose={close}
            onOpen={openUrl}
            onSave={(title, text) => change(() => window.bridge.editMemory(workspaceId, selected.id, selected.version, title, text),
              () => say('Memory saved · it is yours now'))}
            onRestore={() => change(() => window.bridge.restoreMemory(workspaceId, selected.id, selected.version), () => say('Previous version restored'))}
            onKeep={() => change(() => window.bridge.keepMemory(workspaceId, selected.id), () => say('Kept as it is'))}
            onDelete={() => change(() => window.bridge.deleteMemory(workspaceId, selected.id), () => { setDrawer(null); say('Memory deleted', selected.id); })} />}
      </div>
    </div>}
    {deleting !== null && <ConfirmDialog title="Delete replay" confirmLabel="Delete" destructive pending={busy} error={actionError} onCancel={() => { setActionError(null); setDeleting(null); }}
      onConfirm={() => void perform(async () => {
        await keepReplays(async held => {
          await window.bridge.deleteReviewReplay(workspaceId, deleting);
          return (held ?? []).filter(item => item.id !== deleting);
        });
        if (!mounted.current) return;
        setDeleting(null);
        setDrawer(null);
        say('Replay deleted');
      })}>
      Delete this replay’s comparison and your calls on it. Its two reviews end and stay in the review history.
    </ConfirmDialog>}
    {impact !== null && <ConfirmDialog title="Stop remaining processes" confirmLabel="Stop processes" destructive pending={busy} error={actionError} onCancel={() => { setActionError(null); setImpact(null); }}
      onConfirm={() => void settle(async () => {
        const view = await window.bridge.stopRepositoryContextBuildRuntime(workspaceId, impact.taskId, impact.generation);
        setImpact(null);
        return view;
      })}>
      Stop the remaining agent runtime of this check. Its findings and worktree are kept. {impact.liveProcess ? 'An agent process is still running.' : 'No live agent process was reported.'}
    </ConfirmDialog>}
    {toast !== null && <Toast key={toast.id} text={toast.text} onDismiss={() => setToast(null)} onUndo={toast.undo === null ? undefined : () => void undoDelete(toast.undo as string)} />}
  </div>;
}

const OUTCOME_TONES = {
  keep: { label: 'Keep doing', Icon: ThumbsUp }, change: { label: 'Change', Icon: ThumbsDown }, grow: { label: 'Growing', Icon: Sprout },
} as const;

/** One outcome note: what agents are told, its count with the sentence on hover, and That's wrong to stop it, or Show again. */
function OutcomeRow({ tone, title, count, tip, hidden, who, busy, onHide }: {
  tone: keyof typeof OUTCOME_TONES; title: string; count: string; tip: string; hidden: boolean; who: string; busy: boolean; onHide: (hidden: boolean) => Promise<boolean>;
}) {
  const { label, Icon } = OUTCOME_TONES[tone];
  return <div className={`mem-outcome${hidden ? ' is-hidden' : ''}`}>
    <span className={`mem-outcome__icon is-${tone}`}><Icon size={16} aria-hidden="true" /></span>
    <span className="mem-outcome__main">
      <span className="mem-outcome__title">{label} · {title}</span>
      <span className="mem-muted" title={tip}>{count}{hidden ? ` · ${who} no longer get it` : ''}</span>
    </span>
    <WaitButton variant="link" className="h-auto p-0" busy={busy} onClick={() => onHide(!hidden)}>{hidden ? 'Show again' : 'That’s wrong'}</WaitButton>
  </div>;
}

function MemoryRow({ memory, now, fresh, selected, onOpen }: { memory: MemoryDto; now: number; fresh: boolean; selected: boolean; onOpen: () => void }) {
  const chip = sourceChip(memory);
  const flag = memoryFlags(memory)[0];
  return <button type="button" className={`mem-row${selected ? ' is-selected' : ''}`} onClick={onOpen}>
    <span className="mem-row__main">
      {!titleRepeated(memory) && <span className="mem-row__title">{memory.title}</span>}
      <span className="mem-row__text">{memory.text}</span>
      <span className="mem-row__meta">
        {memory.scope.map(path => <span key={path} className="mem-scope is-path">{path}</span>)}
        <span className="mem-source-chip">{chip.kind === 'PR' ? <GitPullRequest size={14} aria-hidden="true" /> : chip.kind === 'USER' ? <User size={14} aria-hidden="true" />
          : chip.kind === 'COMMAND' ? <SquareTerminal size={14} aria-hidden="true" /> : <Globe size={14} aria-hidden="true" />}
          <span>{chip.label}</span>{chip.more !== '' && <span className="mem-muted">{chip.more}</span>}</span>
        {memory.origin.user && <span className="mem-source-chip"><User size={14} aria-hidden="true" />Yours</span>}
        {fresh && <span className="mem-new">New</span>}
        {flag !== undefined && <span className="mem-warn mem-source-chip"><TriangleAlert size={14} aria-hidden="true" />{flag.title}</span>}
      </span>
    </span>
    <span className="mem-row__side">
      {memory.cited > 0 && <span className="mem-count" title={`Cited ${memory.cited} ${memory.cited === 1 ? 'time' : 'times'} by findings or answers`}><Quote size={14} aria-hidden="true" />
        {memory.cited}</span>}
      <span className="rcp-age">{age(memory.createdAt, now)}</span>
    </span>
  </button>;
}

/**
 * Learn from pull requests: how far the harvest has read, the run that reads it, what the last run saved, and a search for one closed pull
 * request to learn from.
 */
export function LearnCard({ page, data, busy, onLearn, onSearch, onStop, onDelete, onOpen }: {
  page: MemoryPageDto; data: SpecCheckData; busy: boolean; onLearn: (pull: number | null) => Promise<boolean>; onSearch: (query: string) => Promise<MemoryPullDto[]>;
  onStop: (taskId: string) => Promise<boolean>; onDelete: (id: string) => Promise<boolean>; onOpen: (id: string) => void;
}) {
  const availability = useAgentAvailability(data.workspaceId);
  const run = data.build.build;
  const last = page.harvest.last;
  const saved = last === null || (last.outcome !== 'DONE' && last.outcome !== 'FULL') ? [] : last.saved.map(id => page.memories.find(memory => memory.id === id)).filter(memory => memory !== undefined);
  const { cursor, learnedThrough, skipped } = page.harvest;
  if (run !== null && run.kind === 'HARVEST' && run.outcome === 'RUNNING') {
    return <RunCard label="Learn" icon={<GitPullRequest size={16} aria-hidden="true" />} action={<StopRun run={run} busy={busy} onStop={onStop} />}
      title={<><Spinner />{last?.label ?? 'Learning'}{last !== null && ` · reading ${plural(last.threads, 'maintainer thread')} in ${plural(last.pulls, 'pull request')}`}</>}>
      <RunFeed run={run} />
    </RunCard>;
  }
  const reads = 'Reads the closed pull requests you wrote or reviewed, up to 30 a run, and saves the rules their maintainers asked for. '
    + 'Each day it also learns from every pull request closed the day before, within the daily token cap in Settings, Usage.';
  const byHand = skipped.length === 0 ? '' : ` Skipped ${skipped.slice(-3).join(', ')}: more than 30 closed, so learn those days by hand.`;
  return <RunCard label="Learn" icon={<GitPullRequest size={16} aria-hidden="true" />} title="Learn from pull requests"
    action={availability.development && <StartRun data={data} busy={busy} what="reads the maintainer threads it finds and saves rules" onStart={() => onLearn(null)}>Learn from my PRs</StartRun>}>
    <CardLine about={`${reads}${byHand}`}>
      {cursor === null ? 'Nothing learned yet' : `Learned up to #${cursor.number}`}{learnedThrough !== null && `, every day up to ${shortDate(learnedThrough, data.now)}`}
      {skipped.length > 0 && ` · ${plural(skipped.length, 'day')} skipped`}</CardLine>
    {last !== null && last.outcome !== 'RUNNING' && <LastRun last={last} saved={saved} busy={busy} onDelete={onDelete} onOpen={onOpen} />}
    {availability.development ? <>
      <Blocked data={data} />
      <PullSearch busy={busy} disabled={!data.build.canStart || data.model.blocker !== null} onSearch={onSearch} onLearn={onLearn} />
    </> : <AgentSetupNotice workspaceId={data.workspaceId} />}
  </RunCard>;
}

/**
 * Folds: what monthly folds merged and retired, each with Undo, the run that folds, and Fold now. A fold merges rules Learn saved that ask
 * the same thing into one general rule with all their sources, after retiring the ones reviews never used.
 */
export function FoldCard({ page, data, busy, onFold, onStop, onUndo }: {
  page: MemoryPageDto; data: SpecCheckData; busy: boolean; onFold: () => Promise<boolean>; onStop: (taskId: string) => Promise<boolean>; onUndo: (id: string) => Promise<boolean>;
}) {
  const availability = useAgentAvailability(data.workspaceId);
  const run = data.build.build;
  const { last, entries } = page.folds;
  const running = run !== null && run.kind === 'FOLD' && run.outcome === 'RUNNING';
  return <RunCard label="Folds" icon={<BookOpen size={16} aria-hidden="true" />} title={running ? <><Spinner />Folding learned rules</> : 'Fold learned rules'}
    action={running ? <StopRun run={run} busy={busy} onStop={onStop} />
      : availability.development && <StartRun data={data} busy={busy} what="merges rules that ask the same thing" quiet onStart={onFold}>Fold now</StartRun>}>
    {running ? <RunFeed run={run} /> : <>
      <CardLine about="After it retired rules that 20 turns received and no finding cited. The new rule keeps all their sources. Your rules and specs are never folded.">
        Once a month, rules that ask the same thing become one</CardLine>
      {last?.outcome === 'DONE' && <div className="mem-learn__last"><div>The last fold made {plural(last.folded, 'general rule')}
        {last.retired > 0 && <span className="mem-muted"> · {plural(last.retired, 'unused rule')} retired</span>}</div></div>}
      {last?.outcome === 'FAILED' && <div className="mem-learn__last mem-warn">The last fold did not finish; what it folded stays, with Undo.</div>}
      {availability.development && <Blocked data={data} />}
    </>}
    {entries.length > 0 && <div className="mem-learn__saved">{entries.map(entry => <div className="mem-learn__item" key={entry.id}>
      <span className="mem-learn__text">{entry.kind === 'FOLDED'
        ? <>Folded {entry.removed.map(line => line.split(' · ')[0]).join(', ')} into {entry.into ?? 'a general rule'}</>
        : <>Retired {entry.removed.join('; ')}</>}
        <span className="mem-muted"> · {shortDate(entry.at, data.now)}</span></span>
      <WaitButton variant="link" className="h-auto p-0" busy={busy} title={entry.removed.join('\n')} onClick={() => onUndo(entry.id)}>Undo</WaitButton>
    </div>)}</div>}
  </RunCard>;
}

/** Learn from one pull request: the closed ones a typed number or title words name, each with Learn. */
function PullSearch({ busy, disabled, onSearch, onLearn }: {
  busy: boolean; disabled: boolean; onSearch: (query: string) => Promise<MemoryPullDto[]>; onLearn: (pull: number) => Promise<boolean>;
}) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; pulls: MemoryPullDto[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const searches = useRef(0);
  const typed = query.trim();
  const search = useCallback(async () => {
    const mine = ++searches.current;
    const end = (next: typeof found, why: string | null) => { if (mine === searches.current) { setFound(next); setError(why); } };
    await onSearch(typed).then(pulls => end({ query: typed, pulls }, null), (cause: unknown) => end(null, errorMessage(cause)));
  }, [onSearch, typed]);
  useEffect(() => {
    if (typed === '') { setFound(null); setError(null); return undefined; }
    // Each search reads GitHub, so it waits for typing to pause.
    const timer = setTimeout(() => void search(), 400);
    return () => { searches.current += 1; clearTimeout(timer); };
  }, [search, typed]);
  return <div className="mem-pull-search">
    <label className="mem-edit">Learn from one closed pull request
      <input type="search" value={query} placeholder="Number, link or title words" onChange={event => setQuery(event.target.value)} />
    </label>
    {error !== null && <Failure line className="px-0" title="Couldn’t search pull requests" why={error} onRetry={search} />}
    {found !== null && found.pulls.length === 0 && <div className="mem-muted">No closed pull request matches “{found.query}”.</div>}
    {found !== null && found.pulls.length > 0 && <div className="mem-learn__saved">{found.pulls.map(pull => <div className="mem-learn__item" key={pull.number}>
      <span className="mem-pull__title"><span className="mem-muted">#{pull.number}</span> {pull.title}</span>
      <span className="mem-muted">{pull.merged ? 'merged' : 'closed'}</span>
      <WaitButton variant="link" className="h-auto p-0" busy={busy} disabled={disabled} onClick={() => onLearn(pull.number)}>Learn</WaitButton>
    </div>)}</div>}
  </div>;
}

/** What a running turn did last. */
function RunFeed({ run }: { run: ContextRun }) {
  return run.activity.length > 0 && <div className="rcp-feed">{run.activity.slice(-3).map((line, index) =>
    <div className={`rcp-feed__line rcp-tone--${line.tone === 'FAILED' ? 'red' : 'green'}`} key={index}>
      <span className="rcp-feed__mark">{line.tone === 'FAILED' ? <X size={12} aria-hidden="true" /> : <Check size={12} aria-hidden="true" />}</span><span className="rcp-feed__text">{line.text}</span></div>)}</div>;
}

function StopRun({ run, busy, onStop }: { run: ContextRun; busy: boolean; onStop: (taskId: string) => Promise<boolean> }) {
  return <WaitButton variant="outline" size="sm" className="text-destructive" busy={busy} disabled={run.activeTurn?.cancellationRequestedAt != null}
    onClick={() => onStop(run.taskId)}>Stop</WaitButton>;
}

/** Starts a run, with what it costs before the button. A tab has one that is not `quiet`. */
function StartRun({ data, busy, what, quiet = false, onStart, children }: {
  data: SpecCheckData; busy: boolean; what: string; quiet?: boolean; onStart: () => Promise<boolean>; children: string;
}) {
  const blocked = data.model.blocker !== null;
  return <span className="mem-learn__start">
    {!blocked && <small title={`Starts 1 run · ${what} · ${data.model.label}`}>1 run · {data.model.label}</small>}
    <WaitButton size="sm" variant={quiet ? 'outline' : undefined} busy={busy} disabled={!data.build.canStart || blocked} onClick={onStart}><Icon name="bolt" size={14} />{children}</WaitButton>
  </span>;
}

/** Why no run can start with the agent this workspace has. */
function Blocked({ data }: { data: SpecCheckData }) {
  return data.model.blocker !== null && <RunLine workspaceId={data.workspaceId} blocked>{data.model.blocker}</RunLine>;
}

function LastRun({ last, saved, busy, onDelete, onOpen }: {
  last: NonNullable<MemoryPageDto['harvest']['last']>; saved: MemoryDto[]; busy: boolean; onDelete: (id: string) => Promise<boolean>; onOpen: (id: string) => void;
}) {
  if (last.outcome === 'NOTHING') return <div className="mem-learn__last">{last.label} found no new maintainer threads in {plural(last.pulls, 'pull request')}.</div>;
  if (last.outcome === 'FAILED') return <div className="mem-learn__last mem-warn">{last.label} did not finish; what it saved is kept.</div>;
  return <div className="mem-learn__last">
    <div>{last.label} read {plural(last.threads, 'maintainer thread')} in {plural(last.pulls, 'pull request')}
      {[last.saved.length > 0 ? `${last.saved.length} new` : '', last.seenAgain > 0 ? `${last.seenAgain} seen again` : '',
        last.replaced > 0 ? `${last.replaced} replaced` : '', last.flagged > 0 ? `${last.flagged} flagged for you` : '']
        .filter(part => part !== '').map(part => <span key={part} className="mem-muted"> · {part}</span>)}</div>
    {last.outcome === 'FULL' && <div className="mem-warn">Memory is full: {plural(last.refused, 'ask')} not saved, and no rule is left that Learn may
      retire. Delete memories you no longer need; the next run reads those threads again.</div>}
    {last.retired.length > 0 && <div className="mem-muted">Retired to make room: {last.retired.join('; ')}</div>}
    <SavedList saved={saved} busy={busy} onDelete={onDelete} onOpen={onOpen} />
  </div>;
}

/** What a run saved, each opening its memory, with Delete. */
function SavedList({ saved, busy, onDelete, onOpen }: { saved: MemoryDto[]; busy: boolean; onDelete: (id: string) => Promise<boolean>; onOpen: (id: string) => void }) {
  if (saved.length === 0) return null;
  return <div className="mem-learn__saved">{saved.map(memory => <div className="mem-learn__item" key={memory.id}>
    <button type="button" className="mem-learn__text" onClick={() => onOpen(memory.id)}>{memory.title}</button>
    <WaitButton variant="link" className="h-auto p-0 text-destructive" busy={busy} onClick={() => onDelete(memory.id)}>Delete</WaitButton>
  </div>)}</div>;
}

/**
 * Read guides: the guide files new or changed since the last read, the run that reads them, and what the last read saved. A read keeps
 * the conventions as specs and the commands and test layout as recipes, and replaces what earlier reads saved from the files it reads.
 */
export function GuidesCard({ page, data, busy, onRead, onStop, onDelete, onOpen }: {
  page: MemoryPageDto; data: SpecCheckData; busy: boolean; onRead: () => Promise<boolean>; onStop: (taskId: string) => Promise<boolean>; onDelete: (id: string) => Promise<boolean>;
  onOpen: (id: string) => void;
}) {
  const availability = useAgentAvailability(data.workspaceId);
  const run = data.build.build;
  const { last, unread } = page.guides;
  if (run !== null && run.kind === 'GUIDES' && run.outcome === 'RUNNING') {
    return <RunCard label="Read guides" icon={<BookOpen size={16} aria-hidden="true" />} title={<><Spinner />Reading {plural(last?.files.length ?? 0, 'guide file')}</>}
      action={<StopRun run={run} busy={busy} onStop={onStop} />}><RunFeed run={run} /></RunCard>;
  }
  const saved = last?.outcome === 'DONE' ? last.saved.map(id => page.memories.find(memory => memory.id === id)).filter(memory => memory !== undefined) : [];
  return <RunCard label="Read guides" icon={<BookOpen size={16} aria-hidden="true" />} title="Read guides into memory"
    action={availability.development && <StartRun data={data} busy={busy} what="saves conventions as specs and commands as recipes" quiet onStart={onRead}>Read guides</StartRun>}>
    <div className="mem-muted">{unread.length === 0
      ? last === null ? 'No contributor guide, agent instructions or lint and test configuration found at the monitored head.'
        : 'Every guide file at the monitored head has been read.'
      : `${plural(unread.length, 'guide file')} new or changed since the last read: ${unread.slice(0, 3).join(', ')}${unread.length > 3 ? `, +${unread.length - 3} more` : ''}`}</div>
    {last?.outcome === 'DONE' && <div className="mem-learn__last"><div>Read {plural(last.files.length, 'guide file')}
      {[`${last.saved.length} saved`, last.removed > 0 ? `${last.removed} earlier ${last.removed === 1 ? 'one' : 'ones'} deleted` : '']
        .filter(part => part !== '').map(part => <span key={part} className="mem-muted"> · {part}</span>)}</div></div>}
    {last?.outcome === 'FAILED' && <div className="mem-learn__last mem-warn">The last read did not finish; what it saved is kept, and the next
      read reads those files again.</div>}
    <SavedList saved={saved} busy={busy} onDelete={onDelete} onOpen={onOpen} />
    {availability.development ? <Blocked data={data} /> : <AgentSetupNotice workspaceId={data.workspaceId} />}
  </RunCard>;
}
