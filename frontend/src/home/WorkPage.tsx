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
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { useStillRows } from '@shifting/ui/lists';
import { Button, Failure, Loading, NothingFound, type WayOn, wordsAlone } from '@shifting/ui/slate';
import { JiraConnect, JiraList, JiraListBar, JiraListTools, JiraSignedOut, JiraTicketPanel, jiraHasTickets, useJiraStore, useJiraTickets, type JiraRow } from '@shifting/jira/renderer';
import { errorMessage } from '../errorMessage';
import { zoomReference } from '../githubReference';
import { JiraIntegration } from '../jira/JiraHost';
import { jiraIssueKey, jiraIssueLocation, jiraLocation, type JiraIssue } from '../jira/contracts';
import { moveTab } from '../tabNavigation';
import Toast from '../Toast';
import { LayerCovered } from '../Zoom';
import '../css/upfront.css';
import '../css/my-work.css';
import { isUnderLayer } from './askInCard';
import { useKept } from './hold';
import { useMyWork } from './useMyWork';
import { rowUnder, stepRow, useKeptPlace } from './rowKeys';
import { useTodayAgenda } from './useTodayAgenda';
import { WORK_GROUPS, pullPlace, repoName, workRow, workRows, type WorkGroup, type WorkRow, type WorkTab } from './work';
import { DateFilter, EVERYTHING, RepositoryFilter, StatusFilter, changedWithin, type Narrow } from './WorkFilters';
import WorkPanel from './WorkPanel';
import { DetailsLink } from './WorkReply';
import { GROUPS, PullMark, WorkGroups } from './WorkRows';
import { idleStep, useWorkSteps, type RowStep } from './workSteps';
import { StepButton, StepSays } from './WorkStep';

const TABS: { id: WorkTab; name: string }[] = [
  { id: 'all', name: 'All' }, { id: 'pr', name: 'Pull requests' }, { id: 'issue', name: 'Issues' }, { id: 'jira', name: 'Jira' }, { id: 'local', name: 'Local' },
];

/** What the page keeps while the app shows another, so coming back finds it as it was left. */
const PAGE = 'my-work-page';

const isTab = (tab: string | null): tab is WorkTab => TABS.some(({ id }) => id === tab);

/** The group a link asks for, as Home's line of counts does. */
export function askedGroup(hash: string): WorkGroup | null {
  const show = new URLSearchParams(hash.split('?')[1]).get('show');
  return WORK_GROUPS.find(group => group.id === show)?.id ?? null;
}

const NOT_FOUND = { busy: false, error: null };

/** While a key is held down only the row moves; the details follow this long after it stopped. */
const REST_MS = 120;

/** Set by someone who does not use Jira, until they connect it. */
const JIRA_HIDDEN = 'shifting:my-work-jira-hidden';
const jiraHidden = () => { try { return localStorage.getItem(JIRA_HIDDEN) === 'true'; } catch { return false; } };

/** What a ticket's row says beyond Jira: who works on it or asks something on its pull request, else where that one stands. */
function ticketNote({ note, pr, state, action }: WorkRow) {
  const mark = pr !== null && <PullMark state={pr.state} />;
  // Its own newest comment is news already.
  if (note !== null && (action !== 'reply' || pr !== null && pullPlace(pr).action === 'reply')) {
    return <span className="mw-row__pull" title={`${note.who} ${note.text}`}>{!note.live && mark}<span className="mw-cut"><span className="mw-row__who">{note.who}</span> <span className={note.live ? 'slate-shimmer' : undefined}>{note.text}</span></span></span>;
  }
  return pr === null || pr.state === 'merged' || pr.state === 'closed' ? null
    : <span className="mw-row__pull">{mark}<span className="mw-cut">{repoName(pr.repo)} #{pr.number} · {state.text}</span></span>;
}

const isDated = (limits: Narrow) => limits.days !== null || limits.from !== '' || limits.to !== '';

const words = (row: WorkRow) => [row.title, row.ref, row.item.title, row.item.label, ...row.item.repos, ...row.item.agents, ...row.item.prs.map(pr => `${pr.repo}#${pr.number} #${pr.number}`)].join(' ').toLowerCase();

/** Everything the viewer works on, by where it stands: one list, one row that filters it, and the details of what is picked. */
export default function WorkPage({ github }: { github: boolean }) {
  return <JiraIntegration><Work github={github} /></JiraIntegration>;
}

function Work({ github }: { github: boolean }) {
  const today = useTodayAgenda();
  const covered = useContext(LayerCovered);
  const [tab, setTab] = useKept<WorkTab>(PAGE, 'tab', 'all');
  const [only, setOnly] = useKept<WorkGroup | null>(PAGE, 'only', null);
  const [narrow, setNarrow] = useKept<Narrow>(PAGE, 'narrow', EVERYTHING);
  const [selected, setSelected] = useKept<string | null>(PAGE, 'selected', null);
  // The row whose details show; the keys can be past it for a moment.
  const [shown, setShown] = useState(selected);
  const rest = useRef<number>(undefined);
  // The words looked for; null while the find box is away.
  const [find, setFind] = useState<string | null>(null);
  const [answering, setAnswering] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const [hidden, setHidden] = useState(jiraHidden);
  const onJira = tab === 'jira';
  const [doneOpen, setDoneOpen] = useState(false);
  const tickets = useJiraTickets(onJira, doneOpen);
  const store = useJiraStore();
  const { profile, loading, work, ticketWork, jira, unread } = useMyWork({ ended: true, tickets: tickets.issues });
  const [note, setNote] = useState<{ id: number; text: string; undo: () => void; keep: () => void } | null>(null);
  const [found, setFound] = useState<{ busy: boolean; error: string | null }>(NOT_FOUND);

  const select = useCallback((key: string | null, passing = false) => {
    setSelected(key); setAnswering(0);
    window.clearTimeout(rest.current);
    if (passing) rest.current = window.setTimeout(() => setShown(key), REST_MS); else setShown(key);
  }, [setSelected]);
  // One more than the last time, so a row that is open already gets the caret again.
  const answer = (row: WorkRow) => { select(row.key); setAnswering(answering + 1); };
  const { stepOf, fixOf, telling, dialog } = useWorkSteps({ today, onDetails: answer, onTicket: detail => store.replace(detail) });

  useEffect(() => {
    const go = () => {
      if (/^#\/jira(\?|$)/.test(window.location.hash)) {
        setTab('jira'); setOnly(null); setFind(null); select(null);
        const ticket = jiraLocation(window.location.hash);
        if (ticket !== null) zoomReference({ kind: 'jira', ...ticket });
        return;
      }
      const link = new URLSearchParams(window.location.hash.split('?')[1]), from = link.get('tab');
      if (isTab(from)) {
        setTab(from); select(link.get('row'));
        // Once followed it leaves the address, so the same link leads here again after another row was picked.
        window.history.replaceState(window.history.state, '', '#/work');
        return;
      }
      const show = askedGroup(window.location.hash);
      if (show === null) return;
      setTab('all'); setOnly(show); setNarrow(EVERYTHING); setFind(null); select(null);
    };
    go();
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, [select, setNarrow, setOnly, setTab]);

  const all = useMemo(() => tab === 'jira' ? ticketWork.map(item => workRow(item, item.prs, true)).sort((left, right) => Date.parse(right.at) - Date.parse(left.at))
    : workRows(work, tab), [work, tab, ticketWork]);
  const needle = (find ?? '').trim().toLowerCase();
  // The Jira tab narrows by person and sprint instead.
  const within = onJira ? EVERYTHING : narrow;
  const dated = isDated(within);
  /** The rows that these words and filters leave. */
  const left = (looked: string, limits: Narrow, group: WorkGroup | null) => all.filter(row => (looked === '' || looked.split(/\s+/).every(word => words(row).includes(word)))
    && (limits.repo === '' || row.item.repos.includes(limits.repo)) && (!isDated(limits) || changedWithin(row.at, limits)) && (group === null || row.group === group));
  const rows = left(needle, within, null);
  // Nothing changes places under the user's hand, nor while a row waits or says what it did.
  const list = useRef<HTMLDivElement>(null), view = JSON.stringify([tab, needle, within]);
  const still = useStillRows(list, GROUPS.map(({ id }) => ({ id, items: rows.filter(row => row.group === id) })), { keyOf: row => row.key, view, hold: telling || undefined })
    .flatMap(({ id, items }) => items.map(row => ({ ...row, group: id })));
  // An issue closed in its details, or a ticket given to someone else, leaves the list with the next read; they stay until something else is picked.
  const last = useRef<WorkRow | null>(null);
  const open = all.find(row => row.key === shown) ?? (last.current?.key === shown && last.current.item.source !== 'pr' ? last.current : null);
  last.current = open;
  const ticketShown = open?.item.ticket?.id, { look } = tickets;
  useEffect(() => { if (ticketShown !== undefined) look(ticketShown); }, [ticketShown, look]);
  useKeptPlace(list);
  const looking = needle !== '' || within.repo !== '' || dated;
  const failed = [...github ? unread : [], ...jira.error === null ? [] : [{ title: jira.error, why: null, read: jira.read }]];

  // Nothing to list or find until an account is connected.
  const unconnected = onJira && tickets.connections !== null && !jiraHasTickets(tickets.connections) ? tickets.connections : null;
  const signedOut = onJira && tickets.connection !== null && tickets.connection.state !== 'connected';
  const key = onJira ? jiraIssueKey(find ?? '') : null;
  const finds = onJira ? 'Find a ticket' : 'Find in my work';
  /** The key that is looked for by now: a ticket found after that has changed opens over nothing else. */
  const wanted = useRef<string | null>(null);
  useEffect(() => { wanted.current = key; return () => { wanted.current = null; }; }, [key]);
  // Words filter the tickets listed; a key or a link finds any ticket the account can read.
  const openKey = async () => {
    if (key === null || found.busy) return;
    const listed = all.find(row => row.item.label === key);
    if (listed !== undefined) { select(listed.key); return; }
    setFound({ busy: true, error: null });
    try {
      const issue = await tickets.find(key);
      if (issue !== null && wanted.current === key) zoomReference({ kind: 'jira', ...jiraIssueLocation(issue) });
      setFound(NOT_FOUND);
    }
    catch (cause) { setFound({ busy: false, error: errorMessage(cause) }); }
  };
  const ticketStep = (row: WorkRow, issue: JiraIssue): RowStep | null => {
    // Someone just wrote on it, so an answer comes before a start.
    if ((row.action === null || row.action === 'start') && tickets.newsOf(issue).some(change => change.kind === 'COMMENT')) {
      return { ...idleStep(row), label: 'Reply', title: 'Read it and reply', run: () => answer(row) };
    }
    const step = stepOf(row);
    return step !== null && signedOut && row.action === 'done' ? { ...step, disabled: true, title: 'Sign in to Jira again first' } : step;
  };
  const ticketRows = !onJira ? [] : rows.flatMap((row): JiraRow[] => {
    const { ticket: issue, decision } = row.item;
    if (issue === null) return [];
    const step = ticketStep(row, issue);
    return [{
      key: row.key, issue, note: ticketNote(row), error: step?.error ?? null, quiet: row.action === 'start' && step?.acting === undefined,
      ask: decision !== null ? { kind: 'agent', at: decision.occurredAt } : row.action === 'done' ? { kind: 'merged', at: row.pr?.row?.mergedAt ?? row.at } : null,
      step: step === null ? null : <>{step.acting !== undefined && <small><StepSays acting={step.acting} /></small>}<StepButton step={step} /></>,
    }];
  });
  const panelTicket = (issue: JiraIssue): Parameters<typeof WorkPanel>[0]['ticket'] => own => (
    <JiraTicketPanel key={`${issue.cloudId}:${issue.id}`} issue={issue} disabled={signedOut} {...own} />
  );

  const anyTime = { ...within, days: null, from: '', to: '' }, anywhere = { ...within, repo: '' };
  const way = (label: string, rest: WorkRow[], run: () => void): WayOn => ({ label, count: rest.length, run });
  const nothing = <NothingFound title={needle === '' ? 'Nothing matches these filters' : `Nothing matches “${(find ?? '').trim()}”`} field={search}
    onClear={() => { setFind(null); if (!onJira) { setOnly(null); setNarrow(EVERYTHING); } }} ways={onJira ? [] : [
      dated && way('Any time', left(needle, anyTime, only), () => setNarrow(anyTime)),
      within.repo !== '' && way('All repositories', left(needle, anywhere, only), () => setNarrow(anywhere)),
      only !== null && way('Any status', left(needle, within, null), () => setOnly(null)),
      ...wordsAlone(needle).map(word => way(`“${word}”`, left(word, within, only), () => setFind(word))),
      needle !== '' && [dated, within.repo !== '', only !== null].filter(Boolean).length > 1
        && way('Without filters', left(needle, EVERYTHING, null), () => { setOnly(null); setNarrow(EVERYTHING); }),
    ]} />;

  // Opening the box puts the caret in it; `/` also returns to one left open.
  const startFinding = useCallback(() => { setFind(now => now ?? ''); search.current?.focus(); }, []);

  const detailed = open !== null;
  /** The keyboard goes back to the row when it was in the details, or nowhere. */
  const close = useCallback(() => {
    const row = list.current === null ? null : rowUnder(list.current, document.body);
    if (document.activeElement === document.body || document.activeElement?.closest('.mw-panel') != null) row?.querySelector('button')?.focus({ preventScroll: true });
    select(null);
  }, [select]);

  useEffect(() => {
    if (covered) return;
    const keys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey && event.key !== 'Enter' || isUnderLayer()) return;
      const target = event.target instanceof HTMLElement ? event.target : document.body, box = list.current;
      const typing = target.isContentEditable || target.closest('input, textarea, select') !== null;
      if (event.key === '/' && !typing) { event.preventDefault(); startFinding(); }
      // Words being written stay; the next Escape closes the details.
      else if (event.key === 'Escape' && detailed) { if (typing) target.blur(); else close(); }
      else if (typing || box === null || target !== document.body && !box.contains(target)) return;
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const to = stepRow(box, target, event.key === 'ArrowDown', detailed);
        if (to === null) return;
        event.preventDefault();
        const key = all.find(row => row.key === to.dataset.row || to.dataset.ticket !== undefined && row.item.ticket?.key === to.dataset.ticket)?.key;
        if (detailed && key !== undefined && key !== selected) select(key, event.repeat);
      }
      else if (event.key === 'Enter' && event.metaKey) rowUnder(box, target)?.querySelector<HTMLElement>('.mw-step')?.click();
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [covered, detailed, selected, all, select, close, startFinding]);

  return (
    <div className="mw-page">
      <header className="mw-bar">
        <h1>My work</h1>
        <div data-tabs="page" role="tablist" aria-label="Where work comes from" onKeyDown={moveTab}>
          {TABS.filter(({ id }) => id !== 'jira' || !hidden || jira.connected || onJira).map(({ id, name }) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} tabIndex={tab === id ? 0 : -1}
              onClick={() => { setTab(id); setOnly(null); select(null); }}>{name}</button>
          ))}
        </div>
      </header>
      {unconnected !== null ? <JiraConnect connections={unconnected} onHide={() => {
        try { localStorage.setItem(JIRA_HIDDEN, 'true'); } catch { /* The tab stays until the app can save this. */ }
        setHidden(true); setTab('all');
      }} /> : <>
      <div className="mw-strip" role="group" aria-label="Filters">
        {onJira ? <JiraListBar tickets={tickets} /> : <>
          <StatusFilter groups={GROUPS} rows={rows} only={only} onOnly={setOnly} />
          <DateFilter narrow={narrow} onNarrow={setNarrow} />
          <RepositoryFilter rows={all} narrow={narrow} onNarrow={setNarrow} />
        </>}
        <div className="mw-strip__end">
          {find === null ? <Button variant="ghost" size="icon-sm" type="button" aria-label={finds} title={`${finds} (/)`} onClick={startFinding}><Search aria-hidden="true" /></Button>
            : <label className="mw-find" onBlur={event => { if (find === '' && !event.currentTarget.contains(event.relatedTarget)) setFind(null); }}><Search size={14} aria-hidden="true" />
              <input ref={search} autoFocus type="search" placeholder={onJira ? 'Find by words, key or link' : 'Find in my work'} aria-label={finds} value={find}
                onChange={event => { setFind(event.target.value); setFound(NOT_FOUND); }} onKeyDown={event => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) void openKey();
                  else if (event.key === 'Escape') { event.preventDefault(); setFind(null); }
                }} />
              <button type="button" className="mw-filter__off" aria-label="Stop finding" title="Stop finding" onClick={() => setFind(null)}><X size={14} aria-hidden="true" /></button></label>}
          {onJira && <JiraListTools tickets={tickets} />}
        </div>
      </div>
      {onJira && <JiraSignedOut tickets={tickets} />}
      <div className="mw-cols">
        <div className="mw-list" ref={list}>
          {key !== null && !all.some(row => row.item.label === key) && (
            <div className="mw-elsewhere"><Button variant="ghost" size="sm" type="button" pending={found.busy} onClick={() => { void openKey(); }}><Search aria-hidden="true" />Find {key} in Jira</Button>
              {found.error !== null && <span className="mw-row__note is-error" role="alert">{found.error}</span>}</div>
          )}
          {onJira ? needle !== '' && rows.length === 0 && all.length > 0 ? nothing : <JiraList tickets={tickets} rows={ticketRows} selected={selected} finding={needle !== ''} doneOpen={doneOpen} onDone={setDoneOpen} disabled={signedOut}
            onSelect={row => select(row.key === selected ? null : row.key)} onNote={(text, undo, keep) => setNote(now => ({ id: (now?.id ?? 0) + 1, text, undo, keep }))} />
            : all.length === 0 && failed.length > 0 ? <Failure title="Couldn’t load your work" why={failed[0].why ?? failed[0].title} onRetry={() => Promise.all(failed.map(({ read }) => read()))} />
              : all.length === 0 && loading ? <Loading className="px-4 py-8 text-center">Loading your work…</Loading> : <>
                {failed.map(({ title, why, read }) => <Failure key={title} line title={title} why={why} onRetry={read} />)}
                <WorkGroups list={list} view={view} rows={still} groups={GROUPS} only={only} onOnly={setOnly} finding={looking} selected={selected}
                  onSelect={row => select(row.key === selected ? null : row.key)} stepOf={stepOf} none={all.length === 0 ? undefined : nothing} />
              </>}
        </div>
        {open !== null && <DetailsLink.Provider value={`#/work?${new URLSearchParams({ tab, row: open.key })}`}><WorkPanel row={open} step={stepOf(open)} fix={fixOf(open)} today={today} viewer={profile?.login ?? null} answering={answering} ticket={open.item.ticket === null ? null : panelTicket(open.item.ticket)} onClose={close} /></DetailsLink.Provider>}
      </div></>}
      {dialog}
      {note !== null && !covered && <Toast key={note.id} text={note.text} onUndo={() => { note.undo(); setNote(null); }} onDismiss={() => { note.keep(); setNote(null); }} />}
    </div>
  );
}
