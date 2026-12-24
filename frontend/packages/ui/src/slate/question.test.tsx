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
import { expect, it } from 'vitest';
import { TimelineMore, TimelineRefs } from './activity';
import { QuestionContext, type ContextLogLine } from './question';
import { WorkNav, type WorkItemData } from './work';

const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const line = (time: string, text: string): ContextLogLine => ({ time, dateTime: `2026-12-18T${time}:00Z`, kind: 'tool', text });
const log = [...['a', 'b', 'c', 'd', 'e'].map(text => line('09:00', text)), ...['f', 'g'].map(text => line('10:08', text)), line('10:10', 'h'), line('10:15', 'i'), line('10:19', 'j'), line('10:21', 'k')];

it('shows the five latest steps before the question, its earlier ones behind a pill above them, each time once', () => {
  const html = words(renderToStaticMarkup(<QuestionContext log={log} />));
  expect(html).toBe('Latest steps 6 earlier steps 10:08 g 10:10 h 10:15 i 10:19 j 10:21 k');
});

it('starts as one closed line on a page that shows the same just above', () => {
  const html = renderToStaticMarkup(<QuestionContext folded log={log} last={{ text: 'Publishing was refused.' }} />);
  expect(words(html)).toBe('Latest steps');
  expect(html).toContain('aria-expanded="false"');
  expect(renderToStaticMarkup(<QuestionContext folded log={[]} />)).toBe('');
});

it('ends in the agent’s last message, then what others did while it waited, with what they wrote under each', () => {
  const html = words(renderToStaticMarkup(<QuestionContext log={log.slice(-2)}
    last={{ text: 'Publishing was refused.', time: '10:20', dateTime: '2026-12-18T10:20:00Z' }}
    since={{ title: 'On #12 while it waited', meta: 'others, not Dev agent', events: [
      { time: '11:05', dateTime: '2026-12-18T11:05:00Z', icon: null, actor: 'sam', action: 'commented', body: <p>Wait for my test fix.</p> },
    ] }} />));
  expect(html).toBe('Latest steps 10:19 j 10:21 k Its last message 10:20 Publishing was refused. '
    + 'On #12 while it waited others, not Dev agent 11:05 sam commented Wait for my test fix.');
});

it('opens with the user’s own message when that is what led to the question', () => {
  const asked = { text: 'How do I stop it?', time: '10:18', dateTime: '2026-12-18T10:18:00Z' };
  expect(words(renderToStaticMarkup(<QuestionContext asked={asked} log={log.slice(-2)} last={{ text: 'You stop it in the app.' }} />)))
    .toBe('Your last message 10:18 How do I stop it? Latest steps 10:19 j 10:21 k Its last message You stop it in the app.');
  expect(words(renderToStaticMarkup(<QuestionContext asked={asked} />))).toBe('Your last message 10:18 How do I stop it?');
});

it('draws no box when nothing led to the question', () => {
  expect(renderToStaticMarkup(<QuestionContext since={{ title: 'While it waited', events: [] }} />)).toBe('');
  expect(words(renderToStaticMarkup(<QuestionContext empty="No steps yet" />))).toBe('No steps yet');
});

it('counts what a timeline leaves out, and offers to hide it once it shows', () => {
  const more = (props: Parameters<typeof TimelineMore>[0]) => renderToStaticMarkup(<TimelineMore {...props} />);
  expect(words(more({ count: 1 }))).toBe('1 earlier event');
  expect(words(more({ count: 12, children: '12 more events' }))).toBe('12 more events');
  expect(more({ count: 12 })).toContain('aria-expanded="false"');
  expect(words(more({ count: 12, open: true }))).toBe('Hide 12 events');
  expect(more({ count: 12, open: true })).toContain('aria-expanded="true"');
  const refs = [1, 2, 3, 4, 5].map(id => ({ id: `#${id}`, title: 'Fix' }));
  expect(words(renderToStaticMarkup(<TimelineRefs refs={refs} />))).toBe('#1 Fix #2 Fix #3 Fix 2 more');
});

it('groups work by what needs attention, counting a sub-task’s status', () => {
  const items: WorkItemData[] = [
    { id: '1', kind: 'pr', title: 'Quiet', number: 1 },
    { id: '2', kind: 'pr', title: 'Asks', number: 2, tasks: [{ kind: 'code', title: 'Fix' }], children: [{ id: '2a', kind: 'task', title: 'Check', status: 'needs-you' }] },
    { id: '3', kind: 'task', title: 'Busy', status: 'running' },
    { id: '4', kind: 'pr', title: 'Pushed', number: 4, tasks: [{ kind: 'code', title: 'Port', status: 'waiting', checks: { passed: 5, total: 15 } }] },
  ];
  const html = words(renderToStaticMarkup(<WorkNav items={items} mode="attention" />));
  expect(html.indexOf('Needs you 1')).toBeLessThan(html.indexOf('Running 1'));
  expect(html.indexOf('Running 1')).toBeLessThan(html.indexOf('Waiting for CI 1'));
  expect(html.indexOf('Waiting for CI 1')).toBeLessThan(html.indexOf('Everything else 1 Quiet'));
  expect(words(renderToStaticMarkup(<WorkNav items={items} mode="attention" filter="nothing" />))).toContain('Quiet');
});
