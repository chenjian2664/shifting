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

// Slate's open-question pieces: what a person needs to answer an agent's question without opening the task, and the
// task's history folded so the question stays on screen. Ported from the design system's bundle with the same class names and markup.
import { Children, isValidElement, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from 'cn';
import { ChevronRight, CircleCheck, CircleX, FileCode, FilePen, FileText, FlaskConical, History, MessageSquare, MessageSquareText, Search,
  SquareTerminal, Wrench, type LucideIcon } from 'lucide-react';
import { plural } from '../displayText';
import { DiffStat, MorePill, TimelineGroup, TimelineMore } from './activity';
import { Spinner } from './spinner';
import './question.css';

/** A file and line range: the last two path segments, the full path on hover. */
export function CodeRef({ path, lines, href, onOpen, full = false, className }:
  { path: string; lines?: string; href?: string; /** Opens it inside the app, in place of following `href`. */ onOpen?: () => void; full?: boolean; className?: string }) {
  const parts = path.split('/');
  const body = <>
    <FileCode />
    <span className="slate-coderef-path">{full || parts.length <= 2 ? path : `…/${parts.slice(-2).join('/')}`}</span>
    {lines !== undefined && <span className="slate-coderef-lines">:{lines}</span>}
  </>;
  const title = path + (lines === undefined ? '' : `:${lines}`);
  return onOpen === undefined
    ? <a href={href} data-slot="code-ref" className={cn('slate-coderef', className)} title={title}>{body}</a>
    : <button type="button" data-slot="code-ref" className={cn('slate-coderef', className)} title={title} onClick={onOpen}>{body}</button>;
}

/** One line of the task's log: the agent's own update, a command or path, a search, a test, a tool, or an edit with its diff. */
export type ContextLogLine = {
  time: string; dateTime: string; kind: 'message' | 'command' | 'read' | 'edit' | 'search' | 'test' | 'tool'; text: ReactNode;
  result?: ReactNode; additions?: number; deletions?: number; status?: 'ok' | 'failed' | 'running';
};

/** Something others did on the work while the question waited: when, its icon, who and what, and its content, such as their words, under it. */
export type ContextEvent = { time: string; dateTime: string; icon: ReactNode; avatar?: ReactNode; actor: ReactNode; action: ReactNode; body?: ReactNode };

// The icon for each kind, and whether its text is a command or path shown in mono; anything else draws as a tool.
const TOOL: [LucideIcon, boolean] = [Wrench, false];
const KIND: Partial<Record<ContextLogLine['kind'], [LucideIcon, boolean]>> = {
  command: [SquareTerminal, true], read: [FileText, true], edit: [FilePen, true], search: [Search, false], test: [FlaskConical, false], tool: TOOL, message: [MessageSquareText, false],
};

const LATEST_STEPS = 5;

function Entry({ line, showTime }: { line: ContextLogLine; showTime: boolean }) {
  const [Icon, mono] = KIND[line.kind] ?? TOOL;
  const running = line.status === 'running';
  const icon = running ? <Spinner /> : line.status === 'failed' ? <CircleX /> : line.status === 'ok' ? <CircleCheck /> : <Icon />;
  const body = line.kind === 'message' ? <span className="slate-qctx-msg">{line.text}</span>
    : mono ? <code className={running ? 'slate-shimmer' : undefined}>{line.text}</code>
      : <span className={cn('slate-qctx-logtext', running && 'slate-shimmer')}>{line.text}</span>;
  const result = line.additions !== undefined || line.deletions !== undefined
    ? <DiffStat additions={line.additions} deletions={line.deletions} bar={false} /> : line.result;
  return <li className="slate-qctx-entry" data-kind={line.kind} data-status={line.status}>
    <time className="slate-qctx-time" dateTime={line.dateTime} aria-hidden={showTime ? undefined : true}>{showTime ? line.time : ''}</time>
    {icon}{body}<span className="slate-qctx-result">{result}</span>
  </li>;
}

/** What one side said, with when they said it. */
export type ContextWords = { text: ReactNode; time?: string; dateTime?: string };

function Words({ part, icon, title, words }: { part: 'asked' | 'last'; icon: ReactNode; title: string; words: ContextWords }) {
  return <div className="slate-qctx-part" data-part={part}>
    <p className="slate-qctx-head">{icon}<span>{title}</span>
      {words.time !== undefined && <time className="slate-qctx-meta" dateTime={words.dateTime}>{words.time}</time>}</p>
    <div className="slate-qctx-say">{words.text}</div>
  </div>;
}

/**
 * The context of an open question, oldest first: what the user `asked` that led to it, its latest steps, the rest behind a link above them,
 * then the agent's `last` message, then what others did on the work `since` it asked.
 * A time shows only where it changes. Built when shown; never saved with the answer.
 * `folded`, for a page that shows the same just above, it starts as one closed line and holds all of it once opened.
 */
export function QuestionContext({ asked, log = [], last, since, logTitle, empty, folded = false, 'aria-label': label, className }: {
    /** The user's own message that started the turn that asked; none when something else did. */
    asked?: ContextWords;
    log?: ContextLogLine[];
    /** The agent's last words in the turn that asked. */
    last?: ContextWords;
    /** Others' events on the work while it waited, under their own heading, such as "On #1663 while it waited". */
    since?: { icon?: ReactNode; title: ReactNode; meta?: ReactNode; events: ContextEvent[] };
    logTitle?: ReactNode; empty?: ReactNode; folded?: boolean; 'aria-label'?: string; className?: string }) {
  const [all, setAll] = useState(false);
  const earlier = folded ? log.length : Math.max(0, log.length - LATEST_STEPS);
  let previous: string | null = null;
  const rows = (all ? log : log.slice(earlier)).map((line, index) => {
    const row = <Entry key={index} line={line} showTime={line.time !== previous} />;
    previous = line.time;
    return row;
  });
  let said: string | null = null;
  const events = since?.events.map((event, index) => {
    const showTime = event.time !== said;
    said = event.time;
    return <li key={index}>
      <div className="slate-qctx-wline">
        <time className="slate-qctx-time" dateTime={event.dateTime} aria-hidden={showTime ? undefined : true}>{showTime ? event.time : ''}</time>
        {event.icon}{event.avatar}<span className="slate-qctx-actor">{event.actor}</span><span className="slate-qctx-what">{event.action}</span>
      </div>
      {event.body !== undefined && event.body !== null && <div className="slate-qctx-wbody">{event.body}</div>}
    </li>;
  }) ?? [];
  // Nothing led to it, such as a task whose steps aren't read: no empty box.
  if (log.length === 0 && (empty === undefined || empty === null) && asked === undefined && last === undefined && events.length === 0) return null;
  const title = <><History /><span>{logTitle ?? 'Latest steps'}</span></>;
  return <section aria-label={label ?? 'What led to this question'} data-slot="question-context" data-folded={folded ? '' : undefined} className={cn('slate-qctx', className)}>
    {folded && <button type="button" className="slate-qctx-head" aria-expanded={all} onClick={() => setAll(!all)}>{title}<ChevronRight /></button>}
    {(all || !folded) && <>
      {asked !== undefined && <Words part="asked" icon={<MessageSquare />} title="Your last message" words={asked} />}
      {rows.length > 0
        ? <div className="slate-qctx-steps">
          {!folded && <p className="slate-qctx-head">{title}</p>}
          {!folded && earlier > 0 && <MorePill open={all} onClick={() => setAll(!all)}>{all ? 'Hide earlier steps' : plural(earlier, 'earlier step')}</MorePill>}
          <ol className="slate-qctx-entries" aria-label="Latest steps">{rows}</ol>
        </div>
        : empty !== undefined && empty !== null && <p className="slate-qctx-empty">{empty}</p>}
      {last !== undefined && <Words part="last" icon={<MessageSquareText />} title="Its last message" words={last} />}
      {events.length > 0 && <div className="slate-qctx-part" data-part="since">
        <p className="slate-qctx-head">{since?.icon}<span>{since?.title}</span>{since?.meta !== undefined && <span className="slate-qctx-meta">{since.meta}</span>}</p>
        <ol className="slate-qctx-waited">{events}</ol>
      </div>}
    </>}
  </section>;
}

/** An open question: the question, its QuestionContext, the answers as children, then actions. Replaced by TimelineDecision once answered. */
export function DecisionRequest({ question, context, actions, children, className }:
  { question?: ReactNode; context?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string }) {
  return <div data-slot="decision-request" className={cn('slate-dreq', className)}>
    {question !== undefined && question !== null && <p className="slate-dreq-q">{question}</p>}
    {context}
    {children !== undefined && children !== null && <div className="slate-dreq-answer">{children}</div>}
    {actions !== undefined && actions !== null && <div className="slate-dreq-actions">{actions}</div>}
  </div>;
}

export type ActivityFit = { visible: number; latest: number; hidden: number; total: number; expanded: boolean; measuring: boolean };
type Fit = { mode: 'measure' | 'measure2' } | { mode: 'fit'; all: true } | { mode: 'fit'; all: false; headEnd: number; start: number; label: number };
const MEASURE: Fit = { mode: 'measure' };

function scrollParent(element: Element | null) {
  let node = element?.parentElement ?? null;
  while (node !== null && node !== document.body && node !== document.documentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return node;
    node = node.parentElement;
  }
  return null;
}

function isGroup(node: ReactNode) {
  return isValidElement<Record<string, unknown>>(node) && (node.type === TimelineGroup || node.props['data-group'] !== undefined && node.props['data-group'] !== null);
}

/**
 * A task's history above an open question, like GitHub's: keep the first `head` events, fold the middle, and show as many of the latest
 * as fit with the whole `pinned` question on screen (at least `minTail`). The pill between them shows the rest, then folds them again.
 */
export function ActivityTimeline({ children, pinned, head = 2, minTail = 2, refitKey, hold = false, fitRoot, bottomGap = 24, 'aria-label': label, className }: {
  children: ReactNode; pinned?: ReactNode | ((fit: ActivityFit) => ReactNode); head?: number; minTail?: number; refitKey?: unknown; /** Folds nothing that shows while something in it is open, such as a reply being written. */ hold?: boolean; fitRoot?: string; bottomGap?: number;
  'aria-label'?: string; className?: string }) {
  const items = Children.toArray(children);
  const events = items.filter(item => !isGroup(item)).length;
  const [fit, setFit] = useState<Fit>(MEASURE);
  /** Where the events the user asked for start, and how many they are. */
  const [opened, setOpened] = useState<{ at: number; count: number } | null>(null);
  const expanded = opened !== null;
  const ref = useRef<HTMLOListElement>(null);
  const first = useRef(true);
  const refocus = useRef(false);
  const signature = `${items.map(item => isValidElement(item) ? item.key : '').join('|')}#${refitKey === undefined || refitKey === null ? '' : String(refitKey)}`;

  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!expanded && !hold) setFit(MEASURE);
  }, [signature, expanded, hold]);

  // Folding measures again, which takes the pill away for a moment and the focus with it.
  useLayoutEffect(() => {
    if (!refocus.current || expanded || fit.mode !== 'fit') return;
    refocus.current = false;
    ref.current?.querySelector<HTMLElement>('.slate-tl-more button')?.focus({ preventScroll: true });
  }, [expanded, fit]);

  useLayoutEffect(() => {
    if (expanded || fit.mode === 'fit') return;
    // Measure on the second pass, after the events' own layout updates (clamped quotes adding "Show more") have settled.
    if (fit.mode === 'measure') { setFit({ mode: 'measure2' }); return; }
    const list = ref.current;
    if (list === null) return;
    const count = items.length;
    const heights = [...list.children].slice(0, count).map(child => child.getBoundingClientRect().height);
    const root = (fitRoot !== undefined ? list.closest(fitRoot) : null) ?? list.closest('[data-slot=card]') ?? list.parentElement ?? list;
    const scroller = scrollParent(root);
    const box = root.getBoundingClientRect();
    const viewHeight = scroller !== null ? scroller.clientHeight : window.innerHeight;
    const top = scroller !== null ? box.top - scroller.getBoundingClientRect().top + scroller.scrollTop : box.top + window.scrollY;
    const sum = (from: number, to: number) => { let total = 0; for (let index = from; index < to; index++) total += heights[index]; return total; };
    const room = viewHeight - top - (box.height - sum(0, count)) - bottomGap;
    if (sum(0, count) <= room) { setFit({ mode: 'fit', all: true }); return; }
    const free = room - 36; // the fold row
    let headEnd = 0;
    for (let seen = 0; headEnd < count && seen < head; headEnd++) if (!isGroup(items[headEnd])) seen++;
    const tail = (budget: number, floor: number) => {
      let used = 0; let start = count; let shown = 0;
      for (let index = count - 1; index >= floor; index--) {
        if (used + heights[index] > budget) break;
        used += heights[index]; start = index;
        if (!isGroup(items[index])) shown++;
      }
      // The latest events keep their day label; drop events from the top of the tail until it fits.
      let groupLabel = -1;
      if (start < count && !isGroup(items[start])) for (let index = start - 1; index >= floor; index--) if (isGroup(items[index])) { groupLabel = index; break; }
      if (groupLabel >= 0 && used + heights[groupLabel] > budget) {
        while (start < count && used + heights[groupLabel] > budget && !isGroup(items[start])) { used -= heights[start]; shown--; start++; }
        if (start < count && isGroup(items[start])) groupLabel = -1;
      }
      return { start, label: groupLabel, shown };
    };
    let latest = tail(free - sum(0, headEnd), headEnd);
    if (latest.shown < minTail) {
      // Too little room: still keep the first and the latest events, and let the page scroll.
      let start = count; let shown = 0;
      while (start > headEnd && shown < minTail) { start--; if (!isGroup(items[start])) shown++; }
      let groupLabel = -1;
      for (let index = start - 1; index >= headEnd; index--) if (isGroup(items[index])) { groupLabel = index; break; }
      latest = { start, label: groupLabel, shown };
    }
    let hidden = 0;
    for (let index = headEnd; index < latest.start; index++) if (!isGroup(items[index]) && index !== latest.label) hidden++;
    setFit(hidden === 0 ? { mode: 'fit', all: true } : { mode: 'fit', all: false, headEnd, start: latest.start, label: latest.label });
  }, [expanded, fit.mode, items, fitRoot, bottomGap, minTail, head]);

  useEffect(() => {
    let frame = 0;
    const refit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setFit(current => current.mode === 'fit' && !hold ? MEASURE : current));
    };
    window.addEventListener('resize', refit);
    const scroller = scrollParent(ref.current);
    let lastHeight = scroller?.clientHeight ?? 0;
    const observer = scroller === null ? null : new ResizeObserver(() => { if (scroller.clientHeight !== lastHeight) { lastHeight = scroller.clientHeight; refit(); } });
    if (scroller !== null) observer?.observe(scroller);
    return () => { window.removeEventListener('resize', refit); observer?.disconnect(); cancelAnimationFrame(frame); };
  }, [hold]);

  const measuring = !expanded && fit.mode !== 'fit';
  let shown: ReactNode[] = items; let hidden = 0; let latest = events;
  if (!expanded && fit.mode === 'fit' && !fit.all) {
    shown = items.slice(0, fit.headEnd); latest = 0;
    for (let index = fit.headEnd; index < fit.start; index++) if (!isGroup(items[index]) && index !== fit.label) hidden++;
    const fold = { at: fit.headEnd, count: hidden };
    shown.push(<TimelineMore key="more" count={hidden} onClick={() => setOpened(fold)}>{fold.at > 0 ? plural(hidden, 'more event') : undefined}</TimelineMore>);
    if (fit.label >= 0) shown.push(items[fit.label]);
    for (let index = fit.start; index < items.length; index++) { shown.push(items[index]); if (!isGroup(items[index])) latest++; }
  }
  if (opened !== null) {
    const fold = () => { refocus.current = true; setOpened(null); setFit(MEASURE); };
    shown = [...items.slice(0, opened.at), <TimelineMore key="more" count={opened.count} open disabled={hold} onClick={fold} />, ...items.slice(opened.at)];
  }
  const pin = typeof pinned === 'function' ? pinned({ visible: events - hidden, latest, hidden, total: events, expanded, measuring }) : pinned;
  return <ol ref={ref} data-slot="timeline" data-fit={measuring ? 'measuring' : expanded ? 'expanded' : fit.mode === 'fit' && fit.all ? 'all' : 'fit'} aria-label={label}
    className={cn('slate-tl', className)}>{shown}{pin}</ol>;
}
