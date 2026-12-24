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

import { Button, Loading, SegmentedControl } from '@shifting/ui/slate';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Ellipsis, ExternalLink, RefreshCw, Search, Settings } from 'lucide-react';
import { ago } from '@shifting/ui/relativeTime';
import { jiraAccountLabel, jiraSiteDomain, type JiraBoard, type JiraPlace, type JiraSprint, type JiraUser } from '../contracts';
import { sprintNote } from './JiraFields';
import { useJiraHost } from './host';
import { JiraAvatar, MenuItem, Popover } from './parts';
import type { JiraTeam, JiraTickets, JiraWhere, JiraWho } from './useJiraTickets';

const WHOSE: { value: JiraWho; label: string }[] = [{ value: 'mine', label: 'Mine' }, { value: 'team', label: 'My team' }, { value: 'everyone', label: 'Everyone' }];
const WIDE = { active: 'Active sprints', backlog: 'Backlog', any: 'Any sprint' };
const SEARCH_MS = 250;
export const whereName = (where: JiraWhere) => where.kind === 'sprint' ? where.sprint.name : where.kind === 'board' ? where.board.name : WIDE[where.kind];

/** Asks Jira for what the words name once the typing stops; nothing is asked for one letter. */
function useSearched<T>(words: string, find: (words: string) => Promise<T[]>): { found: T[]; searching: boolean } {
  const [answer, setAnswer] = useState<{ words: string; found: T[] }>({ words: '', found: [] });
  const latest = useRef(find);
  latest.current = find;
  const wanted = words.trim();
  useEffect(() => {
    if (wanted.length < 2) return;
    let active = true;
    const timer = window.setTimeout(() => { void latest.current(wanted).catch((): T[] => []).then(found => { if (active) setAnswer({ words: wanted, found }); }); }, SEARCH_MS);
    return () => { active = false; window.clearTimeout(timer); };
  }, [wanted]);
  return { found: answer.words === wanted ? answer.found : [], searching: wanted.length >= 2 && answer.words !== wanted };
}

function Menu({ label, name, className, children }: { label: string; name: string; className?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return <div className="jira-anchor">
    <button type="button" className="jira-chip-button" aria-label={`${label}: ${name}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(now => !now)}><span className="jira-chip-button__value">{name}</span><ChevronDown size={14} aria-hidden="true" /></button>
    {open && <Popover label={label} className={`jira-list-menu ${className ?? ''}`} onClose={close}>{children(close)}</Popover>}
  </div>;
}

function Find({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="jira-field-menu__find"><Search size={14} aria-hidden="true" /><input type="text" aria-label={label} placeholder={label} value={value} onChange={event => onChange(event.target.value)} /></label>;
}

/** The sprints the list shows: the active ones of every board at once, or another found by name. Closed ones show only in a search. */
function WhereMenu({ tickets, close }: { tickets: JiraTickets; close: () => void }) {
  const { bridge } = useJiraHost();
  const { listed, mySprints, place, choose, wantSprints } = tickets;
  const { connectionId, cloudId } = place;
  useEffect(wantSprints, [wantSprints]);
  const [words, setWords] = useState('');
  const [sprints, setSprints] = useState<JiraSprint[]>([]);
  const needle = words.trim().toLowerCase();
  const looking = needle !== '';
  useEffect(() => {
    if (!looking) return;
    let active = true;
    const at: JiraPlace = { connectionId, cloudId };
    void bridge.listJiraSprints(at, null).then(saved => { if (active) setSprints(now => now.length > 0 ? now : saved); }).catch(() => {});
    void bridge.listJiraSprints(at, null, true).then(fresh => { if (active) setSprints(fresh); }).catch(() => {});
    return () => { active = false; };
  }, [bridge, cloudId, connectionId, looking]);
  const { found: boards, searching } = useSearched<JiraBoard>(words, text => bridge.findJiraBoards(place, text));
  const pick = (where: JiraWhere) => { choose(now => ({ ...now, where })); close(); };
  const on = (where: JiraWhere) => where.kind === listed.where.kind && whereName(where) === whereName(listed.where);
  const sprint = (value: JiraSprint) => <MenuItem key={value.id} selected={listed.where.kind === 'sprint' && listed.where.sprint.id === value.id} onPick={() => pick({ kind: 'sprint', sprint: value })}>
    <span className="slate-menu__label">{value.name}</span><span className="slate-menu__note">{sprintNote(value)}</span></MenuItem>;
  const wide = (kind: keyof typeof WIDE) => <MenuItem selected={on({ kind })} onPick={() => pick({ kind })}>{WIDE[kind]}</MenuItem>;
  const named = sprints.filter(value => value.name.toLowerCase().includes(needle)).slice(0, 12);
  return <>
    {!looking && <>{wide('active')}
      <div className="jira-list-menu__in">{mySprints.map(sprint)}{listed.where.kind === 'sprint' && !mySprints.some(each => listed.where.kind === 'sprint' && each.id === listed.where.sprint.id) && sprint(listed.where.sprint)}</div>
      <hr className="slate-menu__line" />{wide('backlog')}{wide('any')}<hr className="slate-menu__line" /></>}
    <Find label="Find another sprint or board" value={words} onChange={setWords} />
    {looking && <div className="jira-field-menu__choices">
      {named.length > 0 && <div className="slate-menu__heading">Sprints</div>}{named.map(sprint)}
      {boards.length > 0 && <div className="slate-menu__heading">Boards</div>}
      {boards.map(board => <MenuItem key={board.id} selected={listed.where.kind === 'board' && listed.where.board.id === board.id} onPick={() => pick({ kind: 'board', board })}><span className="slate-menu__label">{board.name}</span></MenuItem>)}
      {named.length === 0 && boards.length === 0 && <p className="slate-menu__about">{searching ? <Loading className="p-0">Looking…</Loading> : needle.length < 2 ? 'Type two letters or more' : `Nothing is named “${words.trim()}”`}</p>}
    </div>}
  </>;
}

/** Who "My team" is, without a setup: it starts from who shares the viewer's active sprints. */
function TeamMenu({ tickets, close }: { tickets: JiraTickets; close: () => void }) {
  const { bridge } = useJiraHost();
  const { listed: { team }, issues, place, teams, choose, viewer } = tickets;
  const [words, setWords] = useState('');
  const [groups, setGroups] = useState(false);
  const { found, searching } = useSearched<JiraUser>(words, text => bridge.findJiraPeople(place, text));
  const change = (next: Partial<JiraTeam>) => choose(now => ({ ...now, team: { ...now.team, ...next } }));
  const people = [...new Map([...team.members, ...team.added].map(each => [each.accountId, each])).values()];
  const others = found.filter(each => !people.some(person => person.accountId === each.accountId));
  const count = (id: string) => issues.filter(issue => issue.assignee?.accountId === id).length;
  if (team.group !== null) {
    return <><div className="slate-menu__heading">Everyone in {team.group.name}</div><MenuItem onPick={() => { change({ group: null }); close(); }}>Use who shares my sprints instead</MenuItem></>;
  }
  return <>
    <div className="slate-menu__heading">Everyone with a ticket in your active sprints</div>
    <div className="jira-field-menu__choices">{people.map(person => {
      const on = !team.out.includes(person.accountId);
      return <button key={person.accountId} type="button" role="checkbox" aria-checked={on} className="slate-menu__item" onClick={() => change({ out: on ? [...team.out, person.accountId] : team.out.filter(id => id !== person.accountId) })}>
        <span className="jira-checkbox" aria-hidden="true">{on && <Check size={12} />}</span><JiraAvatar person={person} /><span className="slate-menu__label">{person.displayName}{person.accountId === viewer ? ' (you)' : ''}</span>{on && count(person.accountId) > 0 && <span className="slate-menu__note">{count(person.accountId)}</span>}</button>;
    })}</div>
    {people.length === 0 && <p className="slate-menu__about">You have no ticket in an active sprint. Add people here instead.</p>}
    <hr className="slate-menu__line" />
    <Find label="Add someone else" value={words} onChange={setWords} />
    {others.map(person => <MenuItem key={person.accountId} onPick={() => { change({ added: [...team.added, person], out: team.out.filter(id => id !== person.accountId) }); setWords(''); }}><JiraAvatar person={person} /><span className="slate-menu__label">{person.displayName}</span></MenuItem>)}
    {words.trim().length >= 2 && others.length === 0 && <p className="slate-menu__about">{searching ? <Loading className="p-0">Looking…</Loading> : `No one is named “${words.trim()}”`}</p>}
    {words === '' && teams.length > 0 && (groups ? <><div className="slate-menu__heading">Teams your tickets name</div>{teams.map(group => <MenuItem key={group.id} onPick={() => { change({ group }); close(); }}><span className="slate-menu__label">{group.name}</span></MenuItem>)}</>
      : <MenuItem onPick={() => setGroups(true)}>Use a Jira team instead</MenuItem>)}
  </>;
}

/** Whose tickets the list shows and which sprints they are in. */
export function JiraListBar({ tickets }: { tickets: JiraTickets }) {
  const { listed, site, choose } = tickets;
  if (site === null) return null;
  const { team } = listed;
  const people = new Set([...team.members, ...team.added].map(each => each.accountId).filter(id => !team.out.includes(id))).size;
  return <div className="jira-list-bar">
    <SegmentedControl size="sm" aria-label="Whose tickets" options={WHOSE} value={listed.who} onValueChange={who => choose(now => ({ ...now, who }))} />
    {listed.who === 'team' && <Menu label="Who is on my team" name={team.group?.name ?? `${people} ${people === 1 ? 'person' : 'people'}`} className="is-team">{close => <TeamMenu tickets={tickets} close={close} />}</Menu>}
    <i className="jira-list-bar__sep" />
    <Menu label="Which sprints" name={whereName(listed.where)} className="is-where">{close => <WhereMenu tickets={tickets} close={close} />}</Menu>
  </div>;
}

/** Checks Jira now, and what else belongs to the account the list comes from. */
export function JiraListTools({ tickets }: { tickets: JiraTickets }) {
  const host = useJiraHost();
  const { connections, connection, site, listed, fetchedAt, loading } = tickets;
  const [open, setOpen] = useState(false);
  if (connection === null || site === null) return null;
  const sites = (connections ?? []).flatMap(each => each.sites.map(value => ({ connection: each, site: value, key: `${each.id}/${value.id}` })));
  const board = listed.where.kind === 'board' ? listed.where.board.id : listed.where.kind === 'sprint' ? listed.where.sprint.boardId : tickets.mySprints[0]?.boardId ?? null;
  const base = site.url.replace(/\/$/, '');
  const close = () => setOpen(false);
  return <>
    <Button variant="ghost" size="icon-sm" type="button" aria-label="Check Jira now" title={fetchedAt === null ? 'Check Jira now' : `Checked ${ago(fetchedAt)}. Check now`} disabled={loading} onClick={() => { void tickets.reload(); }}>
      {loading ? <span className="slate-spin"><RefreshCw aria-hidden="true" /></span> : <RefreshCw aria-hidden="true" />}</Button>
    <div className="jira-anchor">
      <Button variant="ghost" size="icon-sm" type="button" aria-label="More for Jira" title="More" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(now => !now)}><Ellipsis aria-hidden="true" /></Button>
      {open && <Popover label="More for Jira" className="jira-list-menu is-tools" onClose={close}>
        {sites.length > 1 && <><div className="slate-menu__heading">Site</div>{sites.map(value => <MenuItem key={value.key} selected={value.connection.id === connection.id && value.site.id === site.id} onPick={() => { close(); tickets.chooseSite({ connectionId: value.connection.id, cloudId: value.site.id }); }}>
          <span className="slate-menu__label">{jiraSiteDomain(value.site)}</span><span className="slate-menu__note">{jiraAccountLabel(value.connection)}</span></MenuItem>)}<hr className="slate-menu__line" /></>}
        <MenuItem onPick={() => { close(); void host.openInAppBrowser(board === null ? base : `${base}/secure/RapidBoard.jspa?rapidView=${board}`); }}><ExternalLink aria-hidden="true" />Open {board === null ? '' : 'the board '}in Jira</MenuItem>
        <MenuItem onPick={() => { close(); window.location.hash = host.settingsUrl; }}><Settings aria-hidden="true" />Manage accounts</MenuItem>
      </Popover>}
    </div>
  </>;
}
