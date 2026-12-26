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
import type { WorkRefDto } from '../types';
import { DeleteTasksDialog, GoesAndStays } from './DeleteTasksDialog';
import { previewTask } from './fixtures/previewBridge';

const task = (id: string, title: string, generatedBranch: string | null) => ({ ...previewTask('ws', id), title, generatedBranch, laneId: 'codex' });
const limit = task('1', 'Read the upload limit from the settings', 'ana/upload-limit');
const pull = (number: number, name = `owner/repo#${number}`): WorkRefDto =>
  ({ kind: 'pull', name, title: 'Read the upload limit', facts: '', state: 'merged', address: `https://github.com/owner/repo/pull/${number}`, workspaceId: null });
/** The words of each group, a line each. */
const lines = (html: string) => html.split('<h3>').slice(1).map(group => [...group.matchAll(/<li>(.*?)<\/li>/g)].map(([, line]) => line.replace(/<[^>]+>/g, '')));

describe('the question before tasks are deleted', () => {
  it('says what goes for good and what stays with the pull request', () => {
    const html = renderToStaticMarkup(<GoesAndStays tasks={[limit]} pulls={[pull(40)]} />);
    expect(html).toContain('Read the upload limit from the settings</p>');
    expect(lines(html)).toEqual([
      ['The conversation with its private talks, approvals, waiting messages and CI repairs', 'Pictures and logs', 'ana/upload-limit and its folder on this Mac'],
      ['#40 and its branch on GitHub', 'What you asked and the last answer, in the history of #40. You can’t remove them later.', 'Codex’s own copy of the conversation, for 30 days'],
    ]);
    expect(html).toContain('<a href="https://github.com/owner/repo/pull/40"');
  });

  it('promises a history only to a task that has a pull request', () => {
    expect(lines(renderToStaticMarkup(<GoesAndStays tasks={[{ ...limit, generatedBranch: null }]} pulls={[]} />)))
      .toEqual([['The conversation with its private talks, approvals, waiting messages and CI repairs', 'Pictures and logs'], ['Anything it pushed', 'Codex’s own copy of the conversation, for 30 days']]);
    // Without an answer from the backend it says when something would stay.
    expect(lines(renderToStaticMarkup(<GoesAndStays tasks={[limit]} pulls={undefined} />))[1]).toEqual(['Anything it pushed',
      'If it worked on a pull request: what you asked and the last answer, in that pull request’s history. You can’t remove them later.', 'Codex’s own copy of the conversation, for 30 days']);
  });

  it('says it once for several tasks', () => {
    const tasks = [limit, task('2', 'Limit by plan', 'ana/plan-limit'), task('3', 'Why do uploads fail?', null)];
    expect(lines(renderToStaticMarkup(<GoesAndStays tasks={tasks} pulls={[pull(7, 'group/project!7'), pull(9, 'group/project!9')]} />))).toEqual([
      ['The conversations with their private talks, approvals, waiting messages and CI repairs', 'Pictures and logs', '2 branches and their folders on this Mac'],
      ['!7, !9 and their branches on GitLab', 'What you asked and the last answers, in the history of !7 and !9. You can’t remove them later.', 'Codex’s own copy of the conversations, for 30 days'],
    ]);
    expect(lines(renderToStaticMarkup(<GoesAndStays tasks={tasks} pulls={[1, 2, 3, 4].map(number => pull(number))} />))[1]).toEqual([
      '4 pull requests and their branches on GitHub', 'What you asked and the last answers, in the history of 4 pull requests. You can’t remove them later.', 'Codex’s own copy of the conversations, for 30 days']);
  });

  it('names an agent’s own copy only where one stays', () => {
    const stays = (...lanes: string[]) => lines(renderToStaticMarkup(<GoesAndStays tasks={lanes.map(laneId => ({ ...limit, laneId }))} pulls={[]} />))[1];
    expect(stays('claude')).toEqual(['Anything it pushed']);
    expect(stays('claude-account-1')).toEqual(['Anything it pushed']);
    expect(stays('antigravity')).toEqual(['Anything it pushed', 'Antigravity’s own copy of the conversation']);
    expect(stays('claude', 'codex-account-1', 'antigravity-account-1')).toEqual(['Anything they pushed', 'Codex’s own copy of the conversations, for 30 days',
      'Antigravity’s own copy of the conversations']);
  });

  it('waits for what stays before it can be confirmed', () => {
    const html = renderToStaticMarkup(<DeleteTasksDialog tasks={[limit]} busy={false} onConfirm={() => {}} onCancel={() => {}} />);
    expect(html).toContain('>Delete this task?</h2>');
    expect(html).not.toContain('<h3>Stays</h3>');
    expect(html).toMatch(/<button [^>]*disabled=""[^>]*>Delete task<\/button>/);
    expect(html).toMatch(/<button (?![^>]*disabled="")[^>]*>Cancel<\/button>/);
  });
});
