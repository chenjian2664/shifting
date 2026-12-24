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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { JIRA_CHANGED, type JiraBoard, type JiraChoice, type JiraConnection, type JiraIssue, type JiraIssuePage, type JiraPlace, type JiraQuery, type JiraSite, type JiraSprint, type JiraTicketNews, type JiraUser } from '../contracts';
import { useJiraHost } from './host';
import { recentChanges, sinceWhen, type JiraSince } from './news';
import { useJiraStore } from './ticketStore';

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const REFRESH_MS = 60_000;
const SEEN_MS = 6_000;
const NEWS_FOR = 500;

export type JiraWho = 'mine' | 'team' | 'everyone';
export type JiraWhere = { kind: 'active' | 'backlog' | 'any' } | { kind: 'sprint'; sprint: JiraSprint } | { kind: 'board'; board: JiraBoard };
/** Who "My team" is: whoever has a ticket in the viewer's active sprints, without those taken out and with those added, or a team Jira knows. */
export type JiraTeam = { members: JiraUser[]; added: JiraUser[]; out: string[]; group: JiraChoice | null };
export type JiraListed = { who: JiraWho; where: JiraWhere; team: JiraTeam };
type List = { page: JiraIssuePage; news: ReadonlyMap<string, JiraTicketNews> };

const NO_TEAM: JiraTeam = { members: [], added: [], out: [], group: null };
export const FIRST_LIST: JiraListed = { who: 'mine', where: { kind: 'active' }, team: NO_TEAM };
const LISTED_KEY = 'shifting:jira-lists';
const SITE_KEY = 'shifting:jira-site';
const EVERYTHING: JiraQuery = { boardId: null, sprintIds: [], sprints: 'ANY', mine: false, people: [], team: null, completed: false };
const MY_SPRINTS: JiraQuery = { ...EVERYTHING, sprints: 'ACTIVE', mine: true };

function stored(key: string): Record<string, unknown> {
  try { const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}'); return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}; }
  catch { return {}; }
}
function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Optional view preference. */ }
}
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const people = (value: unknown): JiraUser[] => Array.isArray(value)
  ? value.filter(isObject).flatMap(({ accountId, displayName, avatarUrl }) => typeof accountId === 'string' && typeof displayName === 'string' ? [{ accountId, displayName, avatarUrl: typeof avatarUrl === 'string' ? avatarUrl : null }] : []) : [];

/** The list last picked on a site; its sprints, boards and people belong to that site. */
export function savedList(site: string): JiraListed {
  const value = stored(LISTED_KEY)[site];
  if (!isObject(value)) return FIRST_LIST;
  const { who, where, team } = value;
  const { sprint, board, kind } = isObject(where) ? where : {} as Record<string, unknown>;
  const named = (each: unknown): each is { id: number; name: string } => isObject(each) && typeof each.id === 'number' && typeof each.name === 'string';
  const group = isObject(team) ? team.group : null;
  return {
    who: who === 'team' || who === 'everyone' ? who : 'mine',
    where: kind === 'sprint' && named(sprint) ? { kind, sprint: { startDate: null, endDate: null, boardId: null, state: '', ...sprint } as JiraSprint }
      : kind === 'board' && named(board) ? { kind, board: { type: '', ...board } as JiraBoard } : { kind: kind === 'backlog' || kind === 'any' ? kind : 'active' },
    team: isObject(team) ? { members: people(team.members), added: people(team.added), out: Array.isArray(team.out) ? team.out.filter(each => typeof each === 'string') : [],
      group: isObject(group) && typeof group.id === 'string' && typeof group.name === 'string' ? { id: group.id, name: group.name } : null } : NO_TEAM,
  };
}

/** What to ask Jira for; null while it is not known yet whose tickets those are. `mine` are the viewer's own active sprints. */
export function listQuery({ who, where, team }: JiraListed, mine: JiraSprint[] | null, completed: boolean): JiraQuery | null {
  const place: JiraQuery = { ...EVERYTHING, completed, ...where.kind === 'active' ? { sprints: 'ACTIVE' as const } : where.kind === 'backlog' ? { sprints: 'BACKLOG' as const }
    : where.kind === 'sprint' ? { sprintIds: [where.sprint.id] } : where.kind === 'board' ? { boardId: where.board.id, sprints: where.board.type === 'scrum' ? 'ACTIVE' as const : 'ANY' as const } : {} };
  if (who === 'mine') return { ...place, mine: true };
  if (who === 'everyone') return place;
  if (team.group !== null) return { ...place, team: team.group.id };
  // The people of the viewer's sprints are found by listing those sprints, which are the tickets wanted too.
  if (where.kind === 'active' && team.added.length === 0) return mine === null || mine.length === 0 ? null : { ...place, sprints: 'ANY', sprintIds: mine.map(sprint => sprint.id).sort((left, right) => left - right) };
  const ids = [...new Set([...team.members, ...team.added].map(person => person.accountId))].filter(id => !team.out.includes(id)).sort();
  return ids.length === 0 ? null : { ...place, people: ids };
}

/** The connected account and site the tickets come from: the one last picked, else the first that works. */
function pickSite(connections: JiraConnection[], chosen: JiraPlace): { connection: JiraConnection; site: JiraSite } | null {
  const usable = connections.filter(value => value.sites.length > 0);
  const connection = usable.find(value => value.id === chosen.connectionId) ?? usable.find(value => value.state === 'connected') ?? usable.at(0);
  return connection === undefined ? null : { connection, site: connection.sites.find(value => value.id === chosen.cloudId) ?? connection.sites[0] };
}

/**
 * The tickets of one Jira site: whose, in which sprints, and what changed on them. Saved ones show at once, then Jira's own answer, and what
 * comes in while the viewer reads waits until they ask for it.
 *
 * @param shown nothing is read while it is false
 * @param finished also reads the list's whole finished history, which the usual read holds only the newest of
 */
export function useJiraTickets(shown: boolean, finished: boolean) {
  const { bridge, useCovered } = useJiraHost();
  const covered = useCovered();
  const [connections, setConnections] = useState<JiraConnection[] | null>(null);
  const [chosen, setChosen] = useState<JiraPlace>(() => {
    const { connectionId, cloudId } = stored(SITE_KEY);
    return { connectionId: typeof connectionId === 'string' ? connectionId : '', cloudId: typeof cloudId === 'string' ? cloudId : '' };
  });
  const picked = pickSite(connections ?? [], chosen);
  const connection = picked?.connection ?? null;
  const site = picked?.site ?? null;
  const connectionId = connection?.id ?? '';
  const cloudId = site?.id ?? '';
  const place = useMemo<JiraPlace>(() => ({ connectionId, cloudId }), [connectionId, cloudId]);
  const siteKey = `${connectionId}/${cloudId}`;
  // Each site keeps its own choice, so nothing of another one is read first.
  const [choices, setChoices] = useState<Record<string, JiraListed>>({});
  const listed = useMemo(() => choices[siteKey] ?? savedList(siteKey), [choices, siteKey]);
  const [mySprints, setMySprints] = useState<Record<string, JiraSprint[]>>({});
  const mine = mySprints[siteKey] ?? null;
  const [lists, setLists] = useState<Record<string, List>>({});
  const [waiting, setWaiting] = useState<{ key: string; list: List; count: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [since, setSince] = useState<JiraSince>('look');
  /** When the viewer last looked at each ticket before this visit; what they open now stays listed as changed until they leave. */
  const [looks, setLooks] = useState<Record<string, string>>({});
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  // The latest read of each list; an older one that answers late is dropped.
  const [reads] = useState<Record<string, number>>({});
  const live = useRef({ siteKey, lists, looks });
  live.current = { siteKey, lists, looks };

  // What a read teaches, such as the viewer's sprints, must not make the same question a new one: that would read it again.
  const asked = JSON.stringify(connectionId === '' ? null : listQuery(listed, mine, false));
  const query = useMemo(() => JSON.parse(asked) as JiraQuery | null, [asked]);
  const keyOf = useCallback((each: JiraQuery) => `${siteKey} ${JSON.stringify(each)}`, [siteKey]);
  const key = query === null ? null : keyOf(query);
  const doneKey = query === null ? null : keyOf({ ...query, completed: true });
  const viewer = connection?.account?.accountId ?? null;
  const state = connection?.state;

  useEffect(() => {
    if (!shown) return;
    let active = true;
    const load = () => { void bridge.listJiraConnections().then(value => { if (active) setConnections(now => JSON.stringify(now) === JSON.stringify(value) ? now : value); }).catch(cause => { if (active) setError(message(cause)); }); };
    load();
    window.addEventListener(JIRA_CHANGED, load);
    return () => { active = false; window.removeEventListener(JIRA_CHANGED, load); };
  }, [shown, bridge]);
  useEffect(() => { if (connectionId !== '') save(SITE_KEY, place); }, [connectionId, place]);
  // The next visit starts from what is saved, with the looks of this one counted.
  useEffect(() => { if (!shown) { setLists({}); setLooks({}); setOpened(new Set()); setSince('look'); } }, [shown]);

  const choose = useCallback((change: (now: JiraListed) => JiraListed) => setChoices(now => {
    const next = change(now[siteKey] ?? savedList(siteKey));
    save(LISTED_KEY, { ...stored(LISTED_KEY), [siteKey]: next });
    return { ...now, [siteKey]: next };
  }), [siteKey]);

  // My team and the menu of sprints start from the viewer's own active ones, whichever list is open.
  const [menuOpened, setMenuOpened] = useState(false);
  const wantSprints = useCallback(() => setMenuOpened(true), []);
  const sprintsWait = shown && connectionId !== '' && mine === null && (menuOpened || listed.who === 'team' && listed.team.group === null);
  useEffect(() => {
    if (!sprintsWait) return;
    let active = true;
    void (async () => {
      const saved = await bridge.listJiraIssues(place, MY_SPRINTS, false).catch((): null => null);
      const page = saved !== null && saved.sprints.length > 0 ? saved : await bridge.listJiraIssues(place, MY_SPRINTS, true).catch((): null => null);
      if (active) setMySprints(now => ({ ...now, [`${place.connectionId}/${place.cloudId}`]: page?.sprints ?? [] }));
    })();
    return () => { active = false; };
  }, [bridge, place, sprintsWait]);

  const store = useJiraStore();
  const show = useCallback((listKey: string, list: List) => {
    store.know(list.page.issues);
    setLists(now => ({ ...now, [listKey]: list }));
    setWaiting(now => now?.key === listKey ? null : now);
    setLooks(now => ({ ...Object.fromEntries([...list.news.values()].map(each => [each.issueId, each.lookedAt])), ...now }));
  }, [store]);

  const load = useCallback(async (reason: 'open' | 'asked' | 'tick', completed = false, nextPageToken?: string) => {
    if (query === null) return;
    const wanted = { ...query, completed };
    const listKey = keyOf(wanted);
    const request = (reads[listKey] ?? 0) + 1;
    reads[listKey] = request;
    const current = () => reads[listKey] === request;
    const newsOf = async (page: JiraIssuePage, refresh: boolean): Promise<List['news']> => {
      const ids = page.issues.slice(0, NEWS_FOR).map(issue => issue.id);
      return new Map(ids.length === 0 ? [] : (await bridge.readJiraNews(place, ids, refresh)).map(each => [each.issueId, each]));
    };
    if (reason !== 'tick') { setLoading(true); setError(null); }
    try {
      if (live.current.lists[listKey] === undefined) {
        const saved = await bridge.listJiraIssues(place, wanted, false).catch((): null => null);
        if (saved !== null && saved.fetchedAt !== null) {
          const news = await newsOf(saved, false).catch((): List['news'] => new Map());
          if (!current()) return;
          show(listKey, { page: saved, news });
        }
      }
      if (!current()) return;
      const answer = await bridge.listJiraIssues(place, wanted, true, nextPageToken);
      if (!current()) return;
      const before = live.current.lists[listKey];
      // Jira answers a check with its first page; what the viewer loaded after that stays until they leave.
      const told = new Set(answer.issues.map(issue => issue.id));
      const page = answer.nextPageToken === null || before === undefined ? answer : { ...answer, issues: [...answer.issues, ...before.page.issues.filter(issue => !told.has(issue.id))] };
      if (page.error !== null && reason !== 'tick') setError(page.error);
      if (wanted.mine && wanted.sprints === 'ACTIVE' && !completed) setMySprints(now => ({ ...now, [siteKey]: page.sprints }));
      if (before === undefined) show(listKey, { page, news: new Map() });
      const news = await newsOf(page, true).catch(() => before?.news ?? new Map());
      if (!current()) return;
      const list = { page, news };
      // While the viewer reads, rows stay where they are: what is new waits behind one button.
      const count = reason !== 'tick' || before === undefined ? 0 : page.issues.filter(issue => {
        const known = new Set(before.news.get(issue.id)?.changes.map(change => change.id));
        const each = news.get(issue.id);
        return each !== undefined && recentChanges(each.changes, Date.parse(live.current.looks[issue.id] ?? each.lookedAt), viewer).some(change => !known.has(change.id));
      }).length;
      if (count > 0) setWaiting({ key: listKey, list, count });
      else show(listKey, list);
    }
    catch (cause) { if (current() && reason !== 'tick') setError(message(cause)); }
    finally { if (current()) setLoading(false); }
  }, [bridge, keyOf, place, query, reads, show, siteKey, viewer]);

  useEffect(() => {
    if (!shown || key === null) return;
    void load('open');
    return () => { reads[key] = (reads[key] ?? 0) + 1; };
    // Signing in again reads the list as opening it does.
  }, [shown, key, load, reads, state]);
  useEffect(() => {
    if (!shown || !finished || doneKey === null) return;
    void load('open', true);
    return () => { reads[doneKey] = (reads[doneKey] ?? 0) + 1; };
  }, [shown, finished, doneKey, load, reads, state]);
  useEffect(() => {
    if (!shown || covered || key === null) return;
    const timer = window.setInterval(() => { if (!document.hidden) void load('tick'); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [covered, key, load, shown]);

  const list = key === null ? undefined : lists[key];
  const done = doneKey === null || !finished ? undefined : lists[doneKey];
  // Whoever has a ticket in the viewer's sprints is the team, and stays so for the lists that name people.
  const derived = listed.who === 'team' && listed.where.kind === 'active' && listed.team.group === null && listed.team.added.length === 0 ? list?.page.issues : undefined;
  useEffect(() => {
    if (derived === undefined || derived.length === 0) return;
    const found = [...new Map(derived.flatMap(issue => issue.assignee === null ? [] : [[issue.assignee.accountId, issue.assignee]])).values()].sort((left, right) => left.displayName.localeCompare(right.displayName));
    choose(now => JSON.stringify(now.team.members) === JSON.stringify(found) ? now : { ...now, team: { ...now.team, members: found } });
  }, [choose, derived]);

  const issues = useMemo(() => {
    const open = list?.page.issues ?? [];
    const known = new Set(open.map(issue => issue.id));
    return [...open, ...(done?.page.issues ?? []).filter(issue => !known.has(issue.id))]
      .filter(issue => listed.who !== 'team' || issue.assignee !== null && !listed.team.out.includes(issue.assignee.accountId));
  }, [done, list, listed.team.out, listed.who]);

  // Marking everything as seen reaches Jira's reader only once Undo is gone.
  const marking = useRef<{ timer: number; run: () => void } | null>(null);
  useEffect(() => () => { if (marking.current !== null) { window.clearTimeout(marking.current.timer); marking.current.run(); } }, []);
  const markSeen = useCallback((ids: string[]): (() => void) => {
    if (marking.current !== null) { window.clearTimeout(marking.current.timer); marking.current.run(); }
    const before = live.current.looks;
    const at = new Date().toISOString();
    setLooks(now => ({ ...now, ...Object.fromEntries(ids.map(id => [id, at])) }));
    const run = () => { marking.current = null; void bridge.markJiraSeen(place, ids).catch(() => { /* They show as changed again next time. */ }); };
    marking.current = { timer: window.setTimeout(run, SEEN_MS), run };
    return () => {
      if (marking.current === null) return;
      window.clearTimeout(marking.current.timer);
      marking.current = null;
      setLooks(before);
    };
  }, [bridge, place]);
  /** Its dot goes, and it stays among the changed ones until the viewer leaves. */
  const look = useCallback((issueId: string) => setOpened(now => now.has(issueId) ? now : new Set([...now, issueId])), []);
  const lookedAt = useCallback((issueId: string): string | null => looks[issueId] ?? null, [looks]);

  /** What others changed on a ticket in the time picked, newest first. */
  const newsOf = useCallback((issue: JiraIssue) => {
    const news = list?.news.get(issue.id) ?? done?.news.get(issue.id);
    if (news === undefined) return [];
    return recentChanges(news.changes, sinceWhen(since, looks[issue.id] ?? news.lookedAt), viewer);
  }, [done, list, looks, since, viewer]);

  /** The ticket a key names on this site, wherever it is; null when the site changed before Jira answered. */
  const find = useCallback(async (ticket: string): Promise<JiraIssue | null> => {
    const issue = await bridge.refreshJiraIssueByKey(place.connectionId, place.cloudId, ticket);
    return live.current.siteKey === siteKey ? issue : null;
  }, [bridge, place, siteKey]);

  return {
    connections, connection, site, place, listed, choose, chooseSite: setChosen, wantSprints, issues, viewer, since, setSince, newsOf, lookedAt, opened, look, markSeen, find, error, loading,
    mySprints: mine ?? [], teams: list?.page.teams ?? [], fetchedAt: list?.page.fetchedAt ?? null, more: list?.page.nextPageToken ?? null,
    /** My team has nobody to list yet: the viewer has no ticket in an active sprint and added no one. */
    noTeam: listed.who === 'team' && query === null && mine !== null,
    waiting: waiting !== null && waiting.key === key ? { count: waiting.count, show: () => show(waiting.key, waiting.list) } : null,
    moreDone: done?.page.nextPageToken ?? null,
    reload: () => load('asked'), loadMore: (completed: boolean) => load('asked', completed, (completed ? done : list)?.page.nextPageToken ?? undefined),
  };
}

export type JiraTickets = ReturnType<typeof useJiraTickets>;
