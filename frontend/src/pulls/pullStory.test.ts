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
import { ISSUE, OLDER_TICKET, PAGE, TICKET, workRef } from '../fixtures/workRefs';
import type { TimelineEntry } from '../types';
import { entry, NEXT_TASK, REPAIR_TASK, STORY, STORY_PULL, STORY_TASK } from './fixtures/pullStory';
import { timelineActivity } from './fixtures/pullRequest';
import { pullEnd, pullStanding, pullStory, type PullStory } from './pullStory';

const told = (rows: TimelineEntry[]): PullStory => {
  const story = pullStory(rows);
  if (story === null) throw new Error('No story');
  return story;
};
/** Each row in a word, and what folds in brackets. */
const outline = (rows: TimelineEntry[]) => told(rows).rows.map(row => row.kind !== 'event' ? row.kind : row.folds ? `[${row.view.actor} ${row.view.action}]` : `${row.view.actor} ${row.view.action}`);

describe('pullStory', () => {
  it('says what the line shows closed', () => {
    const { from, agents, tasks, reviewed, next } = told(STORY);
    expect({ from, agents, tasks, reviewed, next }).toEqual({ from: [PAGE], agents: ['Codex'], tasks: 1, reviewed: true, next: [NEXT_TASK] });
  });

  it('tells it oldest first, and folds what the user need not see', () => {
    expect(outline(STORY)).toEqual(['started', 'read', '[Codex answered]', '[You asked Codex]', '[Codex wants to run a command]', '[You allowed a command once]', '[Codex answered]', '[Codex asked a question]',
      '[You asked Codex]', '[Codex wants to run a command]', '[You denied a command]', 'Codex answered', 'Reviewer found 1 problem', 'repaired', 'ended', 'went']);
  });

  it('starts each task with the user’s own words, not what stood beside them', () => {
    expect(told(STORY).rows[0]).toEqual({ kind: 'started', id: 'agent:dev', at: '2026-12-20T10:00:00Z', you: true, task: STORY_TASK, from: [PAGE], words: 'Fix the upload limit this page describes' });
    // A Start button or a rule wrote the first message: nobody's words, and the message stays in the history.
    const started = STORY.map(row => row.id === 'request:turn-1:1' ? { ...row, label: 'Shifting asked the dev agent', text: 'Implement DEMO-7' } : row);
    expect(told(started).rows[0]).toMatchObject({ you: false, words: '' });
    expect(outline(started)).toContain('[Shifting asked Codex]');
  });

  it('puts what was read and what was not in one row', () => {
    expect(told(STORY).rows[1]).toMatchObject({ kind: 'read', agent: 'Codex', at: '2026-12-20T10:05:00Z', read: [TICKET, OLDER_TICKET, ISSUE], unread: [{ name: 'DEMO-9', facts: 'Jira sign-in ended' }] });
    expect(told(STORY.filter(row => !row.id.startsWith('read:'))).rows[1]).toMatchObject({ kind: 'read', at: '2026-12-20T10:06:00Z', read: [], unread: [{ name: 'DEMO-9' }] });
  });

  it('keeps the end, the repair and what came next with what they name', () => {
    expect(told(STORY).rows.slice(-3)).toEqual([
      { kind: 'repaired', id: 'repair:run', at: '2026-12-22T09:00:00Z', agent: 'CI Autofix', what: '1 failed check', task: REPAIR_TASK },
      { kind: 'ended', id: 'result:PULL:8:40', at: '2026-12-23T12:00:00Z', merged: true, after: 'after 2 days', facts: { turns: 5, reviews: 1, repairs: 1 } },
      { kind: 'went', id: 'went:TASK:next', at: '2026-12-24T12:00:00Z', on: [NEXT_TASK], planned: false },
    ]);
  });

  it('shows what went out for it in its place, also when nobody of the user’s worked on it', () => {
    const steps = [entry('step:closed', '23T12:02', 'Set DEMO-7 to Done', '', { taskId: null, links: [TICKET] }), entry('went:TASK:next', '23T12:03', 'Started', 'Limit by plan', { taskId: 'next', links: [NEXT_TASK] })];
    const allowed = entry('resolved:mail', '21T08:30', 'You let the dev agent email cleo', 'Upload limits', { links: [workRef('link', 'cleo')] });
    const asked = entry('approval:mail', '21T08:29', 'Wants to email cleo', '', { links: [workRef('link', 'cleo')] });
    expect(outline([...steps, allowed, asked, ...STORY.filter(row => !row.id.startsWith('went:'))]).slice(-9)).toEqual(['[You denied a command]', '[Codex wants to email cleo]',
      'You let Codex email cleo', 'Codex answered', 'Reviewer found 1 problem', 'repaired', 'ended', 'Shifting set DEMO-7 to Done', 'went']);
    expect(told(steps)).toMatchObject({ agents: [], tasks: 0, next: [NEXT_TASK], rows: [{ kind: 'event', folds: false }, { kind: 'went', planned: true }] });
    // A task that the user started from somebody else's pull request is no history of that one.
    expect(pullStory(STORY.filter(row => row.id.startsWith('went:')))).toBeNull();
  });

  it('names every agent once and counts their tasks, without the repairs', () => {
    const second = [entry('agent:docs', '22T10:00', 'Worked on', 'claude', { taskId: 'docs', links: [workRef('task', 'task:docs', 'Say it in the guide')] }),
      entry('started:TASK:docs', '22T10:00', 'Started from', 'task “Read the upload limit”', { taskId: 'docs', links: [STORY_TASK, TICKET] }),
      entry('agent:third', '22T11:00', 'Worked on', 'codex-account-7', { taskId: 'third', links: [workRef('task', 'task:third', 'Again')] }),
      entry('agent:fix', '22T08:00', 'Worked on', 'claude', { taskId: 'fix', links: [REPAIR_TASK] })];
    const story = told([...second, ...STORY]);
    expect([story.agents, story.tasks]).toEqual([['Codex', 'Claude'], 3]);
    // One of its own tasks is no reason for the pull request, though it is one for the task.
    expect(story.from).toEqual([PAGE, TICKET]);
    expect(story.rows.find(row => row.id === 'agent:docs')).toMatchObject({ you: false, from: [STORY_TASK, TICKET] });
    expect(story.rows.find(row => row.kind === 'repaired')).toMatchObject({ agent: 'Claude' });
    expect(story.rows.some(row => row.id === 'agent:fix')).toBe(false);
  });

  it('counts what a review found, and says when it did not read everything', () => {
    const found = (text: string, id = 'finished:review-turn') => {
      const row = told([entry(id, '21T10:00', 'Review finished', text, { reviewId: 'review' })]).rows[0];
      return row.kind === 'event' ? [row.view.action, row.view.attachment] : row;
    };
    expect(found('The limit is read once at startup\nThe error has no text')).toEqual(['found 2 problems', undefined]);
    expect(found('No new findings.')).toEqual(['found nothing new', undefined]);
    expect(found('No new findings. Coverage is incomplete.')).toEqual(['found nothing new', { kind: 'quote', text: 'Coverage is incomplete.' }]);
    expect(found('The error has no text Coverage is incomplete.')).toEqual(['found 1 problem', { kind: 'quote', text: 'Coverage is incomplete.' }]);
    // A run that only looked at new lines or kept an earlier result says what it did in a sentence.
    expect(found('The change is the same as before.', 'review-result:run')).toEqual(['finished a private review', { kind: 'quote', text: 'The change is the same as before.' }]);
  });

  it('shows a review once, and one of which only Home’s notice is left', () => {
    const notice = STORY.find(row => row.id === 'review-result:run:4:5f1c');
    expect(outline(STORY).filter(row => row.startsWith('Reviewer'))).toHaveLength(1);
    expect(outline(notice === undefined ? [] : [notice])).toEqual(['Reviewer finished a private review']);
  });

  it('puts what is left of deleted tasks to the task it is of, though the rows no longer name it', () => {
    const gone = (title: string) => ({ taskId: null, links: [workRef('task', `task:${title}`, title, { facts: 'deleted' })] });
    const left = [entry('agent:a', '20T10:00', 'Worked on', 'codex', gone('First')), entry('started:TASK:a', '20T10:00', 'Started from', '', { taskId: null, links: [TICKET] }),
      entry('request:one:1', '20T10:01', 'You asked the dev agent', 'Fix it', { taskId: null }), entry('finished:one', '20T10:30', 'Dev agent', 'Done.', { taskId: null }),
      entry('agent:b', '20T12:00', 'Worked on', 'claude', gone('Second')), entry('request:two:1', '20T12:01', 'You asked the dev agent', 'Say it in the guide', { taskId: null }),
      entry('finished:two', '20T12:30', 'Dev agent', 'Said.', { taskId: null })];
    const story = told([...left, ...STORY]);
    expect(story.rows.filter(row => row.kind === 'started').map(row => row.kind === 'started' ? [row.task?.title, row.from, row.words] : [])).toEqual([
      ['Read the upload limit from the settings', [PAGE], 'Fix the upload limit this page describes'], ['First', [TICKET], 'Fix it'], ['Second', [], 'Say it in the guide']]);
    expect(outline(left)).toEqual(['started', '[Codex answered]', 'started', 'Claude answered']);
  });

  it('goes on without a task that is gone, and names a lost one’s answer', () => {
    const left = [entry('finished:turn-4', '21T08:50', 'Work delivered', 'Done.', { taskId: 'gone' }), entry('started:PULL:8:40', '20T10:00', 'Started from', 'owner/repo#39 Raise the limit',
      { taskId: null, links: [workRef('pull', 'owner/repo#39', 'Raise the limit')] })];
    const story = told(left);
    expect(story).toMatchObject({ from: [{ name: 'owner/repo#39' }], agents: [], tasks: 0, reviewed: false });
    expect(outline(left)).toEqual(['started', 'Dev agent answered']);
    expect(story.rows[0]).toMatchObject({ you: false, task: null, words: '' });
  });

  it('is empty without a task, an origin or a review of the user’s', () => {
    expect(pullStory([])).toBeNull();
    expect(pullStory(STORY.filter(row => /^(?:agenda|decision|discussion|review-message|approval|request):/.test(row.id)))).toBeNull();
    // A review that stopped is one too, and alone it is not folded.
    expect(outline([entry('review-stopped:run', '21T10:00', 'Review stopped', 'The review did not finish.')])).toEqual(['Reviewer stopped a review']);
    expect(told(STORY.filter(row => row.reviewId === 'review'))).toMatchObject({ agents: [], reviewed: true });
  });
});

describe('how a pull request stands', () => {
  it('takes who ended it, and when, from the page’s own events', () => {
    expect(pullEnd(STORY_PULL, true)).toEqual({ at: '2026-12-23T12:00:00Z', by: 'ben' });
    const closed = [timelineActivity({ actor: 'cleo', eventType: 'closed', timestamp: '2026-12-22T09:00:00Z' }), timelineActivity({ actor: 'ana', eventType: 'reopened' }),
      timelineActivity({ actor: 'ana', eventType: 'closed', timestamp: '2026-12-24T09:00:00Z' })];
    expect(pullEnd({ mergedAt: null, recentActivity: closed }, false)).toEqual({ at: '2026-12-24T09:00:00Z', by: 'ana' });
    expect(pullEnd({ mergedAt: null, recentActivity: [] }, true)).toEqual({ at: null, by: null });
  });

  it('says it in words, by the days of the calendar', () => {
    // Without a zone these are the local days that the words are about.
    const now = Date.parse('2026-12-24T14:00:00');
    const open = (createdAt: string | null) => pullStanding(null, createdAt, null, now);
    expect([open('2026-12-22T13:00:00'), open('2026-12-23T23:00:00'), open('2026-12-24T09:00:00'), open('2026-12-24T13:30:00'), open(null)])
      .toEqual(['open for 2 days', 'open for 1 day', 'open for 5 hours', 'just opened', 'open']);
    const ended = (state: 'merged' | 'closed', at: string | null) => pullStanding(state, '2026-12-21T09:00:00', at, now);
    expect([ended('merged', '2026-12-23T08:00:00'), ended('closed', '2026-12-24T10:00:00'), ended('merged', '2026-12-21T23:59:00'), ended('merged', '2026-12-22T00:01:00'), ended('closed', null)])
      .toEqual(['merged after 2 days', 'closed after 3 days', 'merged the same day', 'merged after 1 day', 'closed']);
  });
});
