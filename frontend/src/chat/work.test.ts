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
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { ChatWork, ChatWorkStep } from '@shifting/remote/contracts';
import { setClock } from '@shifting/ui/displayText';
import { lasted, nowWords, restWords, stepWords, workHead, workLine, workPull, workQuote, workTime, type WorkMessage } from './work';

const [JANE, SAM, LEO] = [{ id: 1002, login: 'jane-example' }, { id: 1003, login: 'sam-example' }, { id: 1005, login: 'leo-example' }];
const at = (time: string) => new Date(`2026-12-28T${time}`).getTime();
const READS_JANE = { you: JANE, others: [SAM] }, READS_SAM = { you: SAM, others: [JANE] }, READS_LEO = { you: LEO, others: [JANE, SAM, LEO] };
const START: ChatWorkStep = { what: 'start', at: at('16:50') };
const fix = (more: Partial<ChatWork>): WorkMessage => ({ id: 'card', from: SAM, sentAt: at('16:50'), work: { kind: 'fix', pull: 'owner/repo#41', comments: [1], whom: [JANE.id], agent: true, again: false, steps: [START], ...more } });
const review = (more: Partial<ChatWork>): WorkMessage => ({ ...fix({ kind: 'review', comments: [], whom: [SAM.id], again: true, ...more }), from: JANE });
const now = (what: NonNullable<ChatWork['now']>['what'], since = '17:12') => ({ now: { what, since: at(since) } });
const end = (how: NonNullable<ChatWork['end']>['how'], more: ChatWorkStep[] = []) => ({ end: { how, at: at('17:20') }, steps: [START, ...more] });
const CHANGE: ChatWorkStep = { what: 'change', at: at('17:06'), count: 4, added: 64, removed: 12 };
const PUSH: ChatWorkStep = { what: 'push', at: at('17:20'), count: 1, commit: '8be21f0' };
const post = (verdict: 'approved' | 'changes' | 'commented', count?: number): ChatWorkStep => ({ what: 'post', at: at('17:20'), verdict, ...count === undefined ? {} : { count } });

beforeAll(() => setClock(12));
afterAll(() => setClock(undefined));

it('says whose work it is and what it’s about, to each who reads it', () => {
  expect(workHead(fix(now('read')), READS_JANE)).toEqual({ who: 'sam-example’s agent', about: 'Fixes your comment on ' });
  expect(workHead(fix(now('read')), READS_SAM)).toEqual({ who: 'Your agent', about: 'Fixes jane-example’s comment on ' });
  expect(workHead(fix({ ...end('done', [PUSH]), comments: [1, 2] }), READS_LEO).about).toBe('Fixed jane-example’s 2 comments on ');
  expect(workHead(fix({ ...now('read'), whom: [] }), READS_LEO).about).toBe('Fixes a review comment on ');
  expect(workHead(fix({ ...now('read'), whom: [], comments: [1, 2] }), READS_LEO).about).toBe('Fixes 2 review comments on ');
  expect(workHead(review(now('read')), READS_SAM)).toEqual({ who: 'jane-example’s review', about: 'Looks at what changed in #41' });
  expect(workHead(review({ ...now('person'), again: false, agent: false }), READS_JANE)).toEqual({ who: 'Your review', about: 'Looks at #41' });
  expect(workHead(fix({ ...now('read'), kind: 'check' }), READS_JANE).about).toBe('Fixes a failed check on #41');
  expect(workHead(fix({ ...end('done', [PUSH]), kind: 'task' }), READS_JANE).about).toBe('Worked on #41');
  // Nobody else has it before it's pushed.
  expect(workHead(fix(end('done')), READS_JANE).about).toBe('Fixes your comment on ');
  expect(workPull(fix(now('read')).work)).toEqual({ kind: 'pull', owner: 'owner', repo: 'repo', number: 41, href: 'https://github.com/owner/repo/pull/41' });
});

it('says each step and what goes on now', () => {
  const task = fix(now('test'));
  const steps: ChatWorkStep[] = [START, { what: 'read', at: 1, count: 7 }, { what: 'change', at: 1, count: 1, added: 64, removed: 12 }, { what: 'wait', at: 1, count: 1, took: 4 * 60_000 }, { what: 'test', at: 1, passed: true }, PUSH];
  expect(steps.map(step => stepWords(step, task, READS_JANE))).toEqual(['Started', 'Read 7 files', 'Changed 1 file', 'Waited for sam-example, 4m', 'Tests passed', 'Pushed 1 commit']);
  expect(stepWords({ what: 'wait', at: 1, count: 3, took: 12 * 60_000 }, task, READS_SAM)).toBe('Waited for you 3 times, 12m');
  expect(stepWords({ what: 'test', at: 1, passed: false }, task, READS_JANE)).toBe('Tests failed');
  expect(stepWords({ what: 'test', at: 1, count: 2 }, task, READS_JANE)).toBe('Ran the tests');
  const reviewed: ChatWorkStep[] = [{ what: 'read', at: 1, count: 5 }, { what: 'check', at: 1 }, { what: 'person', at: 1 }, post('changes', 2)];
  expect(reviewed.map(step => stepWords(step, review(now('person')), READS_SAM))).toEqual(['The agent read what changed in 5 files', 'The agent checked its points', 'jane-example went through them', 'Asked for changes, 2 comments']);

  expect(nowWords(fix(now('wait')), READS_JANE, at('17:14'))).toBe('Waiting for sam-example, 2m');
  expect(nowWords(fix(now('wait')), READS_SAM, at('17:12'))).toBe('Waiting for you');
  expect(nowWords(task, READS_JANE, at('17:14'))).toBe('Running the tests');
  expect(nowWords(review(now('person')), READS_SAM, 0)).toBe('jane-example goes through its points');
  expect(nowWords(review({ ...now('person'), agent: false }), READS_SAM, 0)).toBe('jane-example reads the change');
});

it('never looks busy where nothing goes on', () => {
  expect(restWords(fix(now('test')), READS_JANE)).toBeNull();
  expect(restWords(fix({ ...now('test'), awaySince: at('17:10') }), READS_JANE)).toEqual({ mark: 'away', words: 'Paused since 5:10 PM. sam-example’s Mac is asleep or offline.' });
  const words = (message: WorkMessage, readers = READS_JANE) => restWords(message, readers)?.words;
  expect(words(fix(end('done', [PUSH])))).toBe('Pushed');
  expect([end('done', [CHANGE]), end('done')].map(each => words(fix(each)))).toEqual(['Done. Not pushed yet.', 'Done. Nothing was changed.']);
  expect(words(fix(end('failed')))).toBe('Didn’t finish. Nothing was pushed.');
  expect(words(fix(end('failed', [PUSH])))).toBe('Didn’t finish.');
  expect(words(fix(end('stopped')))).toBe('Stopped by sam-example. Nothing was pushed.');
  expect(words(fix(end('stopped')), READS_SAM)).toBe('You stopped it. Nothing was pushed.');
  expect(words(fix(end('unshared')))).toBe('sam-example stopped sharing at 5:20 PM.');
  expect(restWords(review(end('done', [post('approved')])), READS_SAM)).toEqual({ mark: 'done', words: 'Approved' });
  expect(restWords(review(end('done', [post('changes', 2)])), READS_SAM)).toEqual({ mark: 'changes', words: 'Asked for changes, 2 comments' });
  expect(words(review(end('failed')), READS_SAM)).toBe('The agent didn’t finish.');
  expect(words(review(end('stopped')), READS_SAM)).toBe('Ended without a review.');
});

it('fits on one line in the list, and where it’s quoted', () => {
  const line = (message: WorkMessage, readers = READS_JANE) => { const { words, tone } = workLine(message, readers); return `${words} (${tone})`; };
  expect([fix(now('test')), fix(now('start')), fix(now('wait')), fix({ ...now('test'), awaySince: 1 }), fix(end('done', [CHANGE])), fix(end('done')), fix(end('done', [PUSH])), fix(end('failed')), fix(end('unshared'))].map(each => line(each))).toEqual([
    'Agent is running the tests (going)', 'Agent is working (going)', 'Agent waits for an answer (waits)', 'Agent is paused (rests)', 'Agent is done, not pushed yet (rests)', 'Agent is done, nothing changed (rests)', 'Agent fixed your comment (done)', 'Agent didn’t finish (rests)',
    'Stopped sharing progress on #41 (rests)']);
  expect(line(fix(now('wait')), READS_SAM)).toBe('Your agent waits for you (needs)');
  expect(line(fix(end('done', [PUSH])), READS_LEO)).toBe('Agent fixed a comment (done)');
  expect([review(now('read')), review(now('person')), review({ ...now('person'), agent: false }), review(end('done', [post('approved')])), review(end('done', [post('changes')]))].map(each => line(each, READS_SAM))).toEqual([
    'Agent reads the change (going)', 'Goes through the agent’s points (going)', 'Reads #41 (going)', 'Approved #41 (done)', 'Asked for changes on #41 (rests)']);
  expect(workQuote(fix(now('test')), READS_JANE)).toBe('sam-example’s agent: Running the tests');
  expect(workQuote(fix(end('done', [PUSH])), READS_JANE)).toBe('sam-example’s agent: Pushed 8be21f0');
});

it('counts the time it was at it, and not the time its computer was away', () => {
  expect([30_000, 27 * 60_000, 84 * 60_000, 50 * 3_600_000].map(lasted)).toEqual(['', '27m', '1h 24m', '2d']);
  expect(workTime(fix(now('test')).work, at('17:17'))).toBe('27m');
  expect(workTime(fix({ ...now('test'), awaySince: at('17:10') }).work, at('18:17'))).toBe('20m');
  expect(workTime(fix(end('done', [PUSH])).work, at('19:00'))).toBe('30m');
});
