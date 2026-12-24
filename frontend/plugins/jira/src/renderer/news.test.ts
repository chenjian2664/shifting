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

import { describe, expect, it } from 'vitest';
import type { JiraChange, JiraSprint, JiraUser } from '../contracts';
import { changeWords, newsLines, recentChanges, sinceWhen } from './news';
import { sprintNote } from './JiraFields';
import { FIRST_LIST, listQuery, savedList, type JiraListed } from './useJiraTickets';

const person = (accountId: string): JiraUser => ({ accountId, displayName: accountId, avatarUrl: null });
const change = (kind: JiraChange['kind'], at: string, extra: Partial<JiraChange> = {}): JiraChange => ({ id: `${kind}${at}`, kind, at, actor: person('ana'), field: null, from: null, to: null, text: null, ...extra });
const said = (value: JiraChange) => { const { verb, from, to } = changeWords(value); return [verb, from, to].filter(each => each !== null).join(' | '); };
const AT = '2026-12-24T10:00:00Z';

describe('what changed', () => {
  it('says each change in plain words', () => {
    expect(said(change('PRIORITY', AT, { from: 'Medium', to: 'High' }))).toBe('raised the priority | Medium | High');
    expect(said(change('PRIORITY', AT, { from: 'High', to: 'Low' }))).toBe('lowered the priority | High | Low');
    expect(said(change('PRIORITY', AT, { from: 'Ours', to: 'Theirs' }))).toBe('changed the priority | Ours | Theirs');
    expect(said(change('PRIORITY', AT, { from: 'High' }))).toBe('cleared the priority | High');
    expect(said(change('ASSIGNEE', AT, { from: 'Sam', to: null }))).toBe('took it from | Sam');
    expect(said(change('SPRINT', AT, { to: 'Sprint 31' }))).toBe('added it to | Sprint 31');
    expect(said(change('OTHER', AT, { field: 'summary', from: 'Old', to: 'New' }))).toBe('renamed it to | New');
    expect(said(change('OTHER', AT, { field: 'description' }))).toBe('edited the description');
    expect(said(change('OTHER', AT, { field: 'Severity', to: 'Major' }))).toBe('set the severity to | Major');
  });

  it('puts what one person did within the hour on one line and leaves comments alone', () => {
    const lines = newsLines([change('DUE', '2026-12-24T09:59:00Z', { to: '2027-01-09' }), change('PRIORITY', AT, { from: 'Low', to: 'High' }), change('COMMENT', '2026-12-24T09:58:00Z', { text: 'Done?' }),
      change('POINTS', '2026-12-24T09:57:00Z', { to: '5' }), change('STATUS', '2026-12-24T09:56:00Z', { actor: person('sam'), to: 'Done' }), change('STATUS', '2026-12-24T08:00:00Z', { actor: person('sam'), to: 'To do' })]);
    expect(lines.map(line => [line.by?.accountId, line.words, line.parts.length])).toEqual([['ana', null, 2], ['ana', 'Done?', 0], ['ana', null, 1], ['sam', null, 1], ['sam', null, 1]]);
  });

  it('leaves out the viewer’s own changes, older ones and those that only the ticket shows', () => {
    const changes = [change('COMMENT', AT), change('PRIORITY', AT, { actor: person('me') }), change('STATUS', '2026-12-01T00:00:00Z'), change('OTHER', AT, { field: 'description' })];
    expect(recentChanges(changes, Date.parse('2026-12-20T00:00:00Z'), 'me').map(each => each.kind)).toEqual(['COMMENT']);
    const now = new Date(2026, 11, 24, 15);
    expect(sinceWhen('look', AT, now)).toBe(Date.parse(AT));
    expect(sinceWhen('today', AT, now)).toBe(new Date(2026, 11, 24).getTime());
    expect(sinceWhen('week', AT, now)).toBe(now.getTime() - 7 * 86_400_000);
  });
});

describe('which tickets a list asks for', () => {
  const sprint = (id: number, state = 'active'): JiraSprint => ({ id, name: `Sprint ${id}`, state, startDate: null, endDate: '2026-12-27T00:00:00Z', boardId: 8 });
  const team = (extra: Partial<JiraListed['team']> = {}): JiraListed => ({ who: 'team', where: { kind: 'active' }, team: { ...FIRST_LIST.team, ...extra } });

  it('starts with the viewer’s own tickets in every active sprint', () => {
    expect(listQuery(FIRST_LIST, null, false)).toMatchObject({ mine: true, sprints: 'ACTIVE', sprintIds: [], boardId: null, completed: false });
    expect(listQuery({ ...FIRST_LIST, who: 'everyone', where: { kind: 'board', board: { id: 8, name: 'Team', type: 'scrum' } } }, null, false)).toMatchObject({ mine: false, boardId: 8, sprints: 'ACTIVE' });
    // A Kanban board has no sprints to be active.
    expect(listQuery({ ...FIRST_LIST, where: { kind: 'board', board: { id: 9, name: 'Ops', type: 'kanban' } } }, null, true)).toMatchObject({ boardId: 9, sprints: 'ANY', completed: true });
  });

  it('finds the team in the viewer’s sprints, and names people only elsewhere', () => {
    expect(listQuery(team(), null, false)).toBeNull();
    expect(listQuery(team(), [], false)).toBeNull();
    expect(listQuery(team({ members: [person('ana')] }), [sprint(12), sprint(11)], false)).toMatchObject({ sprintIds: [11, 12], people: [], mine: false });
    const chosen = { members: [person('sam'), person('ana')], added: [person('kim')], out: ['sam'] };
    expect(listQuery(team(chosen), [sprint(11)], false)).toMatchObject({ people: ['ana', 'kim'], sprints: 'ACTIVE', sprintIds: [] });
    expect(listQuery({ ...team(chosen), where: { kind: 'backlog' } }, [sprint(11)], false)).toMatchObject({ people: ['ana', 'kim'], sprints: 'BACKLOG' });
    expect(listQuery(team({ ...chosen, group: { id: 'team-1', name: 'Platform' } }), null, false)).toMatchObject({ team: 'team-1', people: [] });
  });

  it('opens on the first list when nothing usable is saved', () => {
    const saved = new Map<string, string>();
    globalThis.localStorage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key, value); } } as Storage;
    try {
      expect(savedList('site')).toEqual(FIRST_LIST);
      saved.set('shifting:jira-lists', '{"site":{"who":"nobody","where":{"kind":"sprint"},"team":{"members":[{"accountId":7}]}}}');
      expect(savedList('site')).toEqual(FIRST_LIST);
      saved.set('shifting:jira-lists', JSON.stringify({ site: { ...team({ added: [person('kim')] }), where: { kind: 'sprint', sprint: sprint(11) } } }));
      expect(savedList('site')).toMatchObject({ who: 'team', where: { kind: 'sprint', sprint: { id: 11 } }, team: { added: [person('kim')] } });
      saved.set('shifting:jira-lists', 'not json');
      expect(savedList('site')).toEqual(FIRST_LIST);
    }
    finally { Reflect.deleteProperty(globalThis, 'localStorage'); }
  });

  it('says how a sprint stands', () => {
    const now = new Date(2026, 11, 24, 15).getTime();
    const ends = (day: number, hour: number) => sprintNote({ ...sprint(11), endDate: new Date(2026, 11, day, hour).toISOString() }, now);
    expect([ends(24, 18), ends(25, 9), ends(27, 9), ends(24, 9)]).toEqual(['ends today', 'ends tomorrow', 'ends in 3 days', 'ended Dec 24']);
    expect(sprintNote({ ...sprint(12, 'future'), startDate: null }, now)).toBe('not started');
    expect(sprintNote({ ...sprint(11), endDate: null }, now)).toBe('');
  });
});
