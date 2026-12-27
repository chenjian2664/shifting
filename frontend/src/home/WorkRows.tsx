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
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ChevronDown, Circle, CircleCheck, CircleDashed, CircleDot, CodeXml, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, Ticket,
  type LucideIcon } from 'lucide-react';
import { exactTime, monthName } from '@shifting/ui/displayText';
import { useListMotion } from '@shifting/ui/lists';
import { Button, Spinner } from '@shifting/ui/slate';
import { relativeTime } from '@shifting/ui/relativeTime';
import Avatar from '../Avatar';
import { StepButton, StepSays } from './WorkStep';
import { WORK_GROUPS, type WorkGroup, type WorkPr, type WorkRow } from './work';
import type { RowStep } from './workSteps';

/** One mark and one color for each group, wherever it shows; a null icon is a spinner. */
const GROUP_MARKS: Record<WorkGroup, [LucideIcon | null, string]> = {
  needs: [Circle, 'needs'], run: [null, 'run'], ready: [CircleCheck, 'open'], review: [GitPullRequest, 'open'], draft: [GitPullRequestDraft, 'draft'],
  nopr: [CircleDashed, 'quiet'], merged: [GitMerge, 'merged'], closed: [GitPullRequestClosed, 'closed'],
};

/** A group with its mark. */
export type GroupView = { id: WorkGroup; name: string; mark: ReactNode };

export function Mark({ icon: Icon, tone, label }: { icon: LucideIcon | null; tone: string; label?: string }) {
  return <span className={`mw-mark is-${tone}`}>{Icon === null ? <Spinner size={16} label={label} />
    : <Icon size={16} role={label === undefined ? undefined : 'img'} aria-label={label} aria-hidden={label === undefined || undefined} />}</span>;
}

export const GROUPS: GroupView[] = WORK_GROUPS.map(({ id, name }) => ({ id, name, mark: <Mark icon={GROUP_MARKS[id][0]} tone={GROUP_MARKS[id][1]} /> }));

export function PullMark({ state }: { state: WorkPr['state'] }) {
  if (state === 'merged') return <Mark icon={GitMerge} tone="merged" label="Merged pull request" />;
  if (state === 'closed') return <Mark icon={GitPullRequestClosed} tone="closed" label="Closed pull request" />;
  return state === 'draft' ? <Mark icon={GitPullRequestDraft} tone="draft" label="Draft pull request" /> : <Mark icon={GitPullRequest} tone="open" label="Open pull request" />;
}

export function RowMark({ row: { item, pr, byPull, group } }: { row: Pick<WorkRow, 'item' | 'pr' | 'byPull' | 'group'> }) {
  if (byPull && pr !== null) return <PullMark state={pr.state} />;
  if (item.source === 'jira') return <Mark icon={Ticket} tone="ticket" label="Jira ticket" />;
  return item.source === 'issue' ? <Mark icon={CircleDot} tone={group === 'merged' || group === 'closed' ? 'merged' : 'open'} label="Issue" /> : <Mark icon={CodeXml} tone="quiet" label="Local work" />;
}

/** The heading merged work goes under: this week, last week, then its month. Weeks start on Monday. */
export function mergedWhen(at: string, now: Date): string {
  const day = new Date(at);
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7);
  if (day >= monday) return 'This week';
  if (day >= new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7)) return 'Last week';
  return monthName(day, 'long', day.getFullYear() !== now.getFullYear());
}

/** Where a row's pull request stands apart from what it needs or who works on it, so a filter can say what it leaves out. */
function stage({ pr }: WorkRow): WorkGroup {
  return pr === null ? 'nopr' : pr.state === 'open' ? 'review' : pr.state;
}

const FEW = 5;
const PAGE = 50;
const isEnd = (id: WorkGroup) => id === 'merged' || id === 'closed';

type RowProps = {
  selected: string | null;
  onSelect: (row: WorkRow) => void;
  stepOf: (row: WorkRow) => RowStep | null;
};

/** The groups of one tab. A group picked as the status shows alone; ended work is folded until it is asked for. */
export function WorkGroups({ list, view, rows, groups, only, onOnly, finding, none, ...row }: RowProps & {
  /** What scrolls the groups. */
  list: RefObject<HTMLElement | null>;
  /** What the user looks at; another one is a new list, whose rows stand at once. */
  view: string;
  rows: WorkRow[];
  groups: GroupView[];
  only: WorkGroup | null;
  onOnly: (group: WorkGroup | null) => void;
  /** Words are being looked for, so nothing found stays folded. */
  finding: boolean;
  /** In place of the groups when what narrows the list leaves none; undefined while there is nothing to narrow. */
  none?: ReactNode;
}) {
  const [folded, setFolded] = useState<ReadonlySet<WorkGroup>>(new Set(['merged', 'closed']));
  const [whole, setWhole] = useState<ReadonlySet<WorkGroup>>(new Set());
  useListMotion(list, `${view} ${only}`);
  // A row that goes into a folded group lights its heading for a moment, so the eye can follow it there.
  const last = useRef({ view, rows });
  useLayoutEffect(() => {
    const { view: before, rows: were } = last.current;
    last.current = { view, rows };
    if (before !== view || were.length === 0) return;
    for (const id of folded) {
      const sizes = [were, rows].map(all => all.filter(each => each.group === id).length);
      if (sizes[1] > sizes[0]) list.current?.querySelector(`[data-row="${id}"]`)?.animate([{ backgroundColor: 'var(--selection-fill)', borderRadius: 'var(--radius-md)' }, { borderRadius: 'var(--radius-md)' }], { duration: 700, easing: 'ease-out' });
    }
  }, [list, view, rows, folded]);
  const toggle = (set: ReadonlySet<WorkGroup>, id: WorkGroup) => new Set(set.has(id) ? [...set].filter(each => each !== id) : [...set, id]);
  const shown = groups.filter(group => (only === null || only === group.id) && rows.some(each => each.group === group.id));
  if (shown.length === 0) return none ?? <p className="mw-none" role="status">Nothing here right now.</p>;
  return shown.map(group => {
    const own = rows.filter(each => each.group === group.id);
    const open = only !== null || finding || !folded.has(group.id);
    const cut = isEnd(group.id) || only !== null || finding || whole.has(group.id) || own.length <= FEW + 1 ? own.length : FEW;
    const elsewhere = only === null ? [] : rows.filter(each => each.group !== group.id && stage(each) === group.id);
    const recent = group.id === 'merged' && !open ? own.filter(each => mergedWhen(each.at, new Date()) === 'This week').length : 0;
    return (
      <section key={group.id} className="mw-group" aria-label={group.name}>
        <button type="button" className="mw-group__head" data-row={group.id} aria-expanded={open} title={only === null ? undefined : 'Show every group'}
          onClick={() => only === null ? setFolded(now => toggle(now, group.id)) : onOnly(null)}>
          <ChevronDown size={14} className={`mw-group__fold${open ? '' : ' is-folded'}`} aria-hidden="true" />
          {group.mark}<span>{group.name}</span><small>{own.length}</small>
          {recent > 0 && recent < own.length && <span className="mw-group__note">{recent} this week</span>}
        </button>
        {open && (isEnd(group.id) ? <EndedRows rows={own} weeks={group.id === 'merged'} {...row} />
          : own.slice(0, cut).map(each => <Row key={each.key} row={each} {...row} />))}
        {open && cut < own.length && <Button variant="ghost" size="sm" type="button" className="mw-more" data-row={`more ${group.id}`} onClick={() => setWhole(now => toggle(now, group.id))}>Show {own.length - cut} more</Button>}
        {elsewhere.length > 0 && <p className="mw-foot" data-row={`foot ${group.id}`}>{elsewhere.length} more {elsewhere.length === 1 ? 'is' : 'are'} listed under {
          groups.filter(each => elsewhere.some(other => other.group === each.id)).map(each => each.name).join(' and ')}</p>}
      </section>
    );
  });
}

/** Ended work reaches back years, so it draws a page at a time as its end scrolls into view. */
function EndedRows({ rows, weeks, ...props }: RowProps & { rows: WorkRow[]; weeks: boolean }) {
  const [count, setCount] = useState(PAGE);
  const end = useRef<HTMLParagraphElement>(null);
  const more = rows.length > count;
  useEffect(() => {
    if (end.current === null) return;
    const seen = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setCount(now => now + PAGE); }, { rootMargin: '200px' });
    seen.observe(end.current);
    return () => seen.disconnect();
  }, [count, more]);
  const now = new Date();
  return <>
    {rows.slice(0, count).map((row, index) => {
      const when = weeks ? mergedWhen(row.at, now) : '';
      return <div key={row.key} className="mw-contents">
        {when !== '' && (index === 0 || mergedWhen(rows[index - 1].at, now) !== when) && <h3 className="mw-week" data-row={`week ${when}`}>{when}</h3>}
        <Row row={row} {...props} />
      </div>;
    })}
    {more && <p ref={end} className="mw-foot">{rows.length - count} older ones load as you scroll</p>}
  </>;
}

/** A row's key, which gives way before its title does: whole, else its number or ticket alone, else nothing, never a cut name. */
function RowKey({ text }: { text: string }) {
  const number = /(?:#|^[A-Z][A-Z0-9_]*-)\d+$/.exec(text)?.[0] ?? '';
  const name = text.slice(0, text.length - number.length);
  return <span className="mw-row__ref" style={{ minWidth: name === '' ? 'max-content' : `${number.length + 0.5}ch` }}><span>{name}</span><span>{number}</span></span>;
}

function Row({ row, selected, onSelect, stepOf }: RowProps & { row: WorkRow }) {
  const { note, pr, state } = row;
  const step = stepOf(row);
  const error = step?.error ?? null;
  // Merged, but kept where it was under the user's hand: it says so there.
  const acting = step?.acting ?? (pr?.state === 'merged' && row.byPull && row.group !== 'merged' ? { phase: 'done' as const, label: state.text, at: 0 } : undefined);
  const people = step === null && pr?.state === 'open' ? pr.row?.requestedReviewers ?? [] : [];
  const on = selected === row.key;
  const calm = row.group === 'draft' || row.group === 'nopr';
  // What its heading says already is not said again.
  const stands = acting?.label ?? (calm && WORK_GROUPS.some(({ id, name }) => id === row.group && name === state.text) ? '' : state.text);
  return (
    <div className={`mw-row${note !== null || error !== null ? ' is-loud' : ''}${stands !== '' && error === null ? ' has-state' : ''}${on ? ' is-on' : ''}${calm ? ' is-calm' : ''}`} data-row={row.key}>
      <button type="button" className="mw-row__hit" aria-label={`${row.title}${row.ref === '' ? '' : `, ${row.ref}`}`} aria-pressed={on} onClick={() => onSelect(row)} />
      <RowMark row={row} />
      <div className="mw-row__main">
        <div className="mw-row__title"><span className="mw-cut" title={row.title}>{row.title}</span>{row.ref !== '' && <RowKey text={row.ref} />}</div>
        {error !== null ? <div className="mw-row__note is-error mw-cut" role="alert" title={error}>{error}</div>
          : note !== null && <div className="mw-row__note mw-cut" title={`${note.who} ${note.text}`}><span className="mw-row__who">{note.who}</span> <span className={note.live ? 'slate-shimmer' : undefined}>{note.text}</span></div>}
      </div>
      <span className={`mw-row__state mw-cut is-${acting === undefined ? state.tone : 'neutral'}`} title={stands}>{acting === undefined ? stands : <StepSays acting={acting} />}</span>
      <span className="mw-row__end">
        {people.slice(0, 3).map(login => <span key={login} className="mw-face" title={`${login} · review pending`}><Avatar login={login} size={20} /></span>)}
        {people.length > 3 && <span className="mw-row__others">+{people.length - 3}</span>}
        {step !== null && <StepButton step={step} className="mw-act" />}
      </span>
      <time className="mw-row__age" dateTime={row.at} title={exactTime(row.at)}>{relativeTime(row.at, { suffix: false })}</time>
    </div>
  );
}
