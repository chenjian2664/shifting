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

import { exactTime } from '@shifting/ui/displayText';
import { Button, Failure, Loading, WaitButton } from '@shifting/ui/slate';
import { Fragment, useState, type ReactNode } from 'react';
import { ArrowUp, Bot, CalendarDays, CheckCheck, ChevronDown, ChevronsUp, CircleDot, GitMerge, MessageSquare, UserRound, type LucideIcon } from 'lucide-react';
import { relativeTime } from '@shifting/ui/relativeTime';
import { jiraIssueLocation, type JiraIssue } from '../contracts';
import { ChangeMark, ChangeParts } from './JiraActivity';
import { JiraFieldControl, listedField } from './JiraFields';
import { JiraStatusButton } from './JiraStatusButton';
import { NEWS_KINDS, SINCE, newsKind, newsLines, sinceWhen, type JiraNewsKind, type JiraNewsLine, type JiraSince } from './news';
import { JiraStatusMark, JiraTypeIcon, MenuItem, Popover } from './parts';
import { JIRA_WORKFLOW_GROUPS, jiraWorkflowGroup } from './presentation';
import { STATUS, useJiraTicketStates } from './ticketStore';
import { whereName } from './JiraListBar';
import type { JiraTickets } from './useJiraTickets';

const KIND_ICONS: Record<JiraNewsKind, LucideIcon> = { comment: MessageSquare, priority: ChevronsUp, status: CircleDot, assignee: UserRound, planning: CalendarDays, merged: GitMerge, agent: Bot };
/** What is worked on comes first, and what is finished last. */
const GROUP_ORDER = ['In progress', 'In review', 'To do'];
const LINES = 2;

/** A listed ticket with what the app knows of it beyond Jira. */
export type JiraRow = {
  key: string;
  issue: JiraIssue;
  /** Something that waits on the viewer: an agent's question, or a merged pull request the ticket does not know of yet. */
  ask: { kind: 'merged' | 'agent'; at: string } | null;
  /** Under the title: who works on it, or its pull request. */
  note: ReactNode;
  /** Its one next step. A `quiet` one shows on the row the viewer points at. */
  step: ReactNode;
  quiet: boolean;
  error: string | null;
};

/** A comment's first words as plain text, for one line of a list. */
const plainWords = (markdown: string) => markdown.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\\([\\`*_[\]#!+().~-])/g, '$1').replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim();

function NewsLine({ line }: { line: JiraNewsLine }) {
  return <div className="jira-news__line"><span className="jira-news__mark">{line.kind === 'comment' ? <MessageSquare size={14} aria-hidden="true" /> : <ChangeMark line={line} />}</span>
    <span className="jira-cut"><b>{line.by?.displayName ?? 'Jira'}</b> {line.words === null ? <ChangeParts parts={line.parts} /> : plainWords(line.words)}</span></div>;
}

/** The tickets of a list: first what others changed and what waits on the viewer, then the rest by status. */
export function JiraList({ tickets, rows, selected, onSelect, finding, doneOpen, onDone, onNote, disabled }: {
  tickets: JiraTickets;
  /** The listed tickets the viewer's words leave. */
  rows: JiraRow[];
  selected: string | null;
  onSelect: (row: JiraRow) => void;
  /** Words are being looked for, so nothing found stays folded. */
  finding: boolean;
  doneOpen: boolean;
  onDone: (open: boolean) => void;
  /** Says what was done, with a way back. `keep` is to be called once that is gone. */
  onNote: (text: string, undo: () => void, keep: () => void) => void;
  /** Nothing can be written, such as while Jira is signed out. */
  disabled: boolean;
}) {
  const store = useJiraTicketStates();
  const [kind, setKind] = useState<JiraNewsKind | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [choosing, setChoosing] = useState(false);
  const { since, newsOf, lookedAt, opened, waiting } = tickets;

  const all = rows.map(row => {
    const issue = store.issue(row.issue);
    const news = newsOf(issue);
    const from = lookedAt(issue.id);
    const asks = row.ask !== null && (row.ask.kind === 'agent' || from === null || Date.parse(row.ask.at) > sinceWhen(since, from)) ? row.ask : null;
    const kinds = new Set<JiraNewsKind>([...news.flatMap(change => newsKind(change) ?? []), ...asks === null ? [] : [asks.kind]]);
    return { row, issue, news, asks, kinds, at: Math.max(asks === null ? 0 : Date.parse(asks.at), ...news.map(change => Date.parse(change.at))) };
  });
  type Shown = typeof all[number];
  const changed = all.filter(each => each.kinds.size > 0).sort((left, right) => right.at - left.at);
  const rest = all.filter(each => each.kinds.size === 0);
  const counts = NEWS_KINDS.map(each => ({ ...each, count: changed.filter(one => one.kinds.has(each.id)).length })).filter(each => each.count > 0);
  const only = kind !== null && counts.some(each => each.id === kind) ? kind : null;
  const listed = only === null ? changed : changed.filter(each => each.kinds.has(only));
  const groups = [...GROUP_ORDER, ...new Set(rest.map(each => jiraWorkflowGroup(each.issue)).filter(name => !(JIRA_WORKFLOW_GROUPS as readonly string[]).includes(name))), 'Done']
    .map(name => ({ name, rows: rest.filter(each => jiraWorkflowGroup(each.issue) === name), above: changed.filter(each => jiraWorkflowGroup(each.issue) === name).length }))
    .filter(group => group.rows.length > 0 || group.name === 'Done' && (doneOpen || tickets.fetchedAt !== null && !finding));

  const draw = ({ row, issue, news, asks }: Shown, lines: JiraNewsLine[]) => {
    const at = jiraIssueLocation(issue);
    const { refused } = store.state(at);
    const on = selected === row.key;
    const error = row.error ?? (refused[STATUS] !== undefined ? refused[STATUS] : Object.values(refused)[0]) ?? null;
    // Two lines of news say enough, unless the note is what waits on the viewer.
    const note = asks !== null || lines.length < LINES ? row.note : null;
    const loud = lines.length > 0 || note !== null || error !== null;
    const unread = (news.length > 0 || asks !== null) && since === 'look' && !opened.has(issue.id);
    return <div key={row.key} className={`jira-news__row${loud ? ' is-loud' : ''}${on ? ' is-on' : ''}`} data-ticket={issue.key}>
      <button type="button" className="jira-news__hit" aria-label={`${issue.key}, ${issue.title}`} aria-pressed={on} onClick={() => onSelect(row)} />
      <span className={`jira-news__dot${unread ? ' is-on' : ''}`} role={unread ? 'img' : undefined} aria-label={unread ? 'New since you last looked' : undefined} />
      <JiraTypeIcon type={issue.type} size={16} />
      <div className="jira-news__title"><span className="jira-cut" title={issue.title}>{issue.title}</span><span className="jira-news__key">{issue.key}</span></div>
      <span className="jira-news__cell is-status"><JiraStatusButton issue={issue} disabled={disabled} /></span>
      <span className="jira-news__cell is-priority">{issue.priority !== null && <JiraFieldControl at={at} issue={issue} field={listedField(issue, 'priority')} disabled={disabled} />}</span>
      <span className="jira-news__cell is-person"><JiraFieldControl bare at={at} issue={issue} field={listedField(issue, 'assignee')} disabled={disabled} /></span>
      <time className="jira-news__age" dateTime={lines[0]?.at ?? issue.updatedAt} title={exactTime(lines[0]?.at ?? issue.updatedAt)}>{relativeTime(lines[0]?.at ?? issue.updatedAt, { suffix: false })}</time>
      {(loud || row.step !== null && !row.quiet) && <div className="jira-news__more">
        <div className="jira-news__lines">{lines.slice(0, LINES).map(line => <NewsLine key={line.key} line={line} />)}
          {note !== null && <div className="jira-news__line">{note}</div>}
          {lines.length > LINES && <small>and {lines.length - LINES} more</small>}
          {error !== null && <div className="jira-news__line is-error" role="alert">Jira said no: {error}</div>}</div>
        {row.step !== null && <span className="jira-news__step">{row.step}</span>}</div>}
      {!loud && row.step !== null && row.quiet && <span className="jira-news__step is-quiet">{row.step}</span>}
    </div>;
  };

  if (rows.length === 0) return <><Nothing tickets={tickets} finding={finding} />{tickets.open.known && tickets.open.failed !== null && <Further tickets={tickets} completed={false} />}</>;
  return <>
    {waiting !== null && <div className="jira-news__waiting"><button type="button" onClick={waiting.show}><ArrowUp size={14} aria-hidden="true" />{waiting.count} new {waiting.count === 1 ? 'change' : 'changes'}</button></div>}
    {(!finding || changed.length > 0) && <section className="jira-news__group is-changed" aria-label="What changed">
      <div className="jira-news__head"><h2>What changed</h2>{listed.length > 0 && <small>{listed.length}</small>}
        <div className="jira-anchor"><button type="button" className="jira-chip-button" aria-label={`Changes ${SINCE[since]}`} aria-haspopup="dialog" aria-expanded={choosing} onClick={() => setChoosing(now => !now)}><span className="jira-chip-button__value">{SINCE[since]}</span><ChevronDown size={14} aria-hidden="true" /></button>
          {choosing && <Popover label="Since when" className="jira-list-menu is-since" onClose={() => setChoosing(false)}>{(Object.keys(SINCE) as JiraSince[]).map(value => <MenuItem key={value} selected={since === value} onPick={() => { tickets.setSince(value); setKind(null); setChoosing(false); }}>{SINCE[value]}</MenuItem>)}</Popover>}</div>
        <div className="jira-news__kinds" role="group" aria-label="Kinds of change">{counts.map(each => { const Icon = KIND_ICONS[each.id];
          return <button key={each.id} type="button" className="jira-news__kind" aria-pressed={only === each.id} aria-label={`${each.name}, ${each.count}`} title={only === each.id ? 'Show every change' : `Only ${each.name.toLowerCase()}`} onClick={() => setKind(now => now === each.id ? null : each.id)}><Icon size={14} aria-hidden="true" /><span>{each.name}</span><small>{each.count}</small></button>; })}</div>
        {since === 'look' && changed.some(each => each.news.length > 0 || each.asks?.kind === 'merged') && <Button variant="ghost" size="icon-sm" type="button" className="jira-news__seen" aria-label="Mark all as seen" title="Mark all as seen"
          onClick={() => { const ids = changed.map(each => each.issue.id), { undo, keep } = tickets.markSeen(ids); setKind(null); onNote(`${ids.length} marked as seen`, undo, keep); }}><CheckCheck aria-hidden="true" /></Button>}
      </div>
      {listed.map(each => draw(each, newsLines(only === null ? each.news : each.news.filter(change => newsKind(change) === only))))}
      {tickets.news.failed !== null ? <Failure line title="Couldn’t load what changed" why={tickets.news.failed} onRetry={tickets.open.again} />
        : changed.length === 0 && (tickets.news.known ? <p className="jira-news__calm">Nothing changed {SINCE[since]}. New comments, priorities, dates and moves show here first.</p>
          : <Loading className="jira-news__calm">Reading what changed…</Loading>)}
    </section>}
    {only === null && groups.map(group => {
      const done = group.name === 'Done';
      const open = finding || (done ? doneOpen : !folded.has(group.name));
      return <section key={group.name} className="jira-news__group" aria-label={group.name}>
        <button type="button" className="jira-news__head" aria-expanded={open} onClick={() => done ? onDone(!doneOpen) : setFolded(now => new Set(now.has(group.name) ? [...now].filter(name => name !== group.name) : [...now, group.name]))}>
          <ChevronDown size={14} className={open ? undefined : 'is-folded'} aria-hidden="true" />
          <JiraStatusMark issue={{ status: { id: '', name: group.name, category: done ? 'done' : group.name === 'To do' ? 'new' : group.name === 'In progress' || group.name === 'In review' ? 'indeterminate' : '' } }} />
          <span>{group.name}</span>{group.rows.length > 0 && <small>{group.rows.length}</small>}{group.above > 0 && <small>{group.above} more above</small>}</button>
        {open && group.rows.map(each => draw(each, []))}
        {open && done && group.rows.length === 0 && tickets.done.failed === null && (tickets.done.known ? <p className="jira-news__calm">Nothing finished here.</p>
          : <Loading className="jira-news__calm">Reading finished tickets…</Loading>)}
        {open && done && <Further tickets={tickets} completed />}
      </section>;
    })}
    {(only === null || tickets.open.failed !== null) && <Further tickets={tickets} completed={false} />}
  </>;
}

/** How a list goes on: its next page, or why it could not be read and the way to try that again. */
function Further({ tickets, completed }: { tickets: JiraTickets; completed: boolean }) {
  const { known, more, reading, failed, readOn, again } = completed ? tickets.done : tickets.open;
  if (failed !== null) return <Failure line title={failed.more ? 'Couldn’t load more tickets' : `Couldn’t ${known ? 'refresh' : 'load'} ${completed ? 'finished' : 'your'} tickets`} why={failed.why} onRetry={again} />;
  return more && <WaitButton variant="ghost" size="sm" className="jira-news__load" busy={reading} onClick={readOn}>{completed ? 'Load older ones' : 'Load more tickets'}</WaitButton>;
}

/** Why the list is empty, and what to do about it. */
function Nothing({ tickets, finding }: { tickets: JiraTickets; finding: boolean }) {
  const { listed, open, noTeam, choose, issues } = tickets;
  const wider = listed.where.kind === 'active' ? <Button variant="outline" size="sm" type="button" onClick={() => choose(now => ({ ...now, where: { kind: 'any' } }))}>Show tickets in any sprint</Button> : null;
  if (finding && issues.length > 0) return <p className="jira-news__none" role="status">Nothing matches.</p>;
  if (open.failed !== null && !open.known) return <Failure title="Couldn’t load your tickets" why={open.failed.why} onRetry={open.again} />;
  if (noTeam) return <div className="jira-news__none" role="status"><p>You have no ticket in an active sprint, so there is no team to show yet. Add people above.</p></div>;
  if (!open.known) return <div className="jira-skeleton is-rows" role="status" aria-label="Loading your tickets">{[0, 1, 2, 3, 4].map(row => <Fragment key={row}><i /></Fragment>)}</div>;
  return <div className="jira-news__none" role="status">
    <p>{listed.who === 'mine' ? 'No tickets for you' : listed.who === 'team' ? 'No tickets for your team' : 'No tickets'} {listed.where.kind === 'active' ? 'in an active sprint' : listed.where.kind === 'backlog' ? 'in the backlog' : listed.where.kind === 'any' ? 'right now' : `in ${whereName(listed.where)}`}</p>
    <div>{wider}{listed.who === 'mine' && <Button variant={wider === null ? 'outline' : 'ghost'} size="sm" type="button" onClick={() => choose(now => ({ ...now, who: 'everyone' }))}>Show everyone’s</Button>}</div>
  </div>;
}
