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
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { waitingStep, waitingSteps } from '../pulls/fixtures/waitingSteps';
import { parsePullStep, parseWaitingSteps, type WaitingSteps } from '../pulls/steps';
import type { PartHold } from './hold';
import { StepsDecideCard } from './StepsDecideCard';

const card = (work: WaitingSteps, held: Partial<PartHold> = {}) => renderToStaticMarkup(<StepsDecideCard work={work}
  answering={() => ({ held: { hold: () => {}, undo: () => {}, phase: null, ...held }, onAnswer: async () => {} })} />);
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(match => words(match[1])).filter(label => label !== '');
/** What the card says under its head, without the bar that repeats the first question once the head has scrolled away. */
const body = (html: string) => html.slice(html.indexOf('steps-decide__step'));

describe('StepsDecideCard', () => {
  it('asks what its button does, then shows what goes out and why it asks', () => {
    const html = card(waitingSteps(waitingStep()));
    expect(html).toContain('<span class="decision-card__question">Tell ana in #uploads that it merged?</span>');
    expect(words(body(html))).toMatch(/An upload over the limit says why now: https:\/\/github\.com\/owner\/repo\/pull\/40 Merged 3 days ago Send Leave out$/);
    expect(buttons(body(html))).toEqual(['Send', 'Leave out']);
    expect(html).toContain('aria-label="Open the pull request"');
    expect(html).not.toContain('role="alert"');
  });

  it('says why a step failed, and offers to try again', () => {
    const failed = waitingStep({ state: 'FAILED', detail: 'Google sign-in ended', button: 'Try again',
      question: 'Email cleo@demo.example that it merged?' });
    const html = card(waitingSteps(failed));
    expect(words(body(html))).toContain('Google sign-in ended Try again Leave out');
    expect(html).not.toContain('Merged 3 days ago');
  });

  it('says once, as an alert, why the last click did nothing', () => {
    const failed = waitingStep({ state: 'FAILED', detail: 'Google sign-in ended', button: 'Try again' });
    expect(words(body(card(waitingSteps(failed), { phase: 'failed', failed: 'Google sign-in ended' })))).toMatch(/pull\/40 Try again Leave out Google sign-in ended$/);
    const refused = body(card(waitingSteps(waitingStep()), { phase: 'failed', failed: 'Open Slack first' }));
    expect(words(refused)).toMatch(/Merged 3 days ago Send Leave out Open Slack first$/);
    expect(refused).toMatch(/role="alert"[^>]*>Open Slack first</);
  });

  it('has the user look first where a step may have happened already', () => {
    const unsure = waitingStep({ state: 'UNSURE', detail: 'Slack did not answer, so it may be there already', button: 'Send again' });
    const html = body(card(waitingSteps(unsure)));
    expect(words(html)).toContain('Slack did not answer, so it may be there already Look Send again Leave out');
    expect(html).toMatch(/data-variant="default"[^>]*>Look</);
    expect(html).toMatch(/data-variant="ghost"[^>]*>Send again</);
  });

  it('puts several steps one under the other, each with its question and its own buttons, and fills only the first', () => {
    const next = waitingStep({ id: 'comment', state: 'FAILED', detail: 'Jira sign-in ended', question: 'Comment on DEMO-7?', words: 'Merged.', button: 'Try again',
      action: { kind: 'TICKET_COMMENT', connectionId: 'c', cloudId: 'cloud', issueId: '10042', key: 'DEMO-7', text: 'Merged.' } });
    const html = body(card(waitingSteps(waitingStep(), next)));
    expect(words(html)).toMatch(/Merged 3 days ago Send Leave out Comment on DEMO-7\? Merged\. Jira sign-in ended Try again Leave out$/);
    expect(html.match(/data-variant="default"/g)).toHaveLength(1);
    expect(html).toMatch(/data-variant="outline"[^>]*>Try again</);
  });

  it('opens the task of a step that has no pull request yet, and nothing once that is gone', () => {
    const early = { ...waitingSteps(waitingStep({ moment: 'NOW' })), repository: null, number: null, taskId: 'task-1', title: 'Stream uploads' };
    const html = card(early);
    expect(html).toContain('aria-label="Open the task"');
    expect(words(body(html))).toContain('Planned 3 days ago');
    expect(card({ ...early, taskId: null })).not.toContain('aria-label="Open the');
  });
});

describe('parseWaitingSteps', () => {
  const step = (action: unknown, state = 'FAILED') => ({
    step: { id: 's1', workspaceId: 'ws1', pullRequest: 'PULL:8:40', taskId: null, turnId: null, moment: 'MERGED', action, author: 'USER', said: null, shownFirst: false, agreed: null, state,
      released: null, attempt: 1, detail: 'Google sign-in ended', result: null, revision: 4, createdAt: '2026-12-10T08:00:00Z', updatedAt: '2026-12-10T09:00:00Z' },
    question: 'Email cleo@demo.example that it merged?', words: 'Subject: Upload limits', button: 'Try again', doing: 'Sending email', done: 'Email sent',
    since: '2026-12-10T08:30:00Z',
  });
  const waiting = (...steps: unknown[]) => ({ key: 'PULL:8:40', workspaceId: 'ws1', repository: 'owner/repo', number: 40, taskId: null, title: 'Read the upload limit', steps });

  it('takes from a step what its card needs', () => {
    const jira = { connectionId: 'c', cloudId: 'cloud' };
    const read = parseWaitingSteps(waiting(
      step({ kind: 'EMAIL', from: 'ana@demo.example', to: ['cleo@demo.example'], cc: [], subject: 'Upload limits', body: 'Done.' }),
      step({ kind: 'SLACK', team: 'T1', channel: 'C1', thread: null, to: '#uploads', text: 'Done.' }),
      step({ kind: 'TICKET_COMMENT', ...jira, issueId: '10042', key: 'DEMO-7', text: 'Done.' }),
      step({ kind: 'NEW_TICKET', ...jira, project: 'DEMO', type: '1', title: 'Docs', body: '', relates: null }),
      step({ kind: 'TASK', title: 'Limit by plan', text: 'Go on', agent: null, model: null, effort: null })));
    expect(read.steps[0]).toEqual({ id: 's1', workspaceId: 'ws1', turnId: null, revision: 4, state: 'FAILED', moment: 'MERGED', waitsFor: null, agent: null, pull: null, asked: false,
      action: { kind: 'EMAIL', from: 'ana@demo.example', to: ['cleo@demo.example'], cc: [], subject: 'Upload limits', body: 'Done.' },
      detail: 'Google sign-in ended', result: null, updatedAt: '2026-12-10T09:00:00Z', since: '2026-12-10T08:30:00Z', question: 'Email cleo@demo.example that it merged?',
      words: 'Subject: Upload limits', button: 'Try again', doing: 'Sending email', done: 'Email sent' });
    expect(read.steps.slice(1).map(each => each.action.kind)).toEqual(['SLACK', 'TICKET_COMMENT', 'NEW_TICKET', 'TASK']);
  });

  it('knows what the user wants, by their words or because they want to see it first', () => {
    const { step: saved } = step({ kind: 'TASK', title: 'Limit by plan', text: 'Go on' }, 'IDEA');
    expect([{}, { said: 'then start on it' }, { shownFirst: true }].map(more => parsePullStep({ step: { ...saved, ...more } }).asked)).toEqual([false, true, true]);
  });

  it('refuses a step that does not wait or that it does not know', () => {
    expect(() => parseWaitingSteps(waiting(step({ kind: 'TASK', title: 'Limit by plan', text: 'Go on' }, 'PLANNED')))).toThrow('Malformed step state');
    expect(() => parseWaitingSteps(waiting(step({ kind: 'CALL' })))).toThrow('Malformed step kind');
  });
});
