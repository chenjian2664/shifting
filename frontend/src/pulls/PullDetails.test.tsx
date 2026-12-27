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
import { previewTask } from '../agents/fixtures/previewBridge';
import type { AgentTaskDto, PullTicketDto } from '../types';
import { prDetail } from './fixtures/pullRequest';
import { LinkedIssues, taskName } from './PullDetails';

const ticket = (issueId: string, count: number, extra: Partial<PullTicketDto> = {}): PullTicketDto => ({
  key: `DEMO-${issueId}`, title: `Uploads fail over ${issueId} MB`, status: 'In progress', count, connectionId: 'account', cloudId: 'cloud', issueId, ...extra });

const rows = (task: AgentTaskDto | null, tickets: PullTicketDto[]) => {
  const html = renderToStaticMarkup(<LinkedIssues detail={prDetail({ repo: 'owner/repo', body: 'Fixes #31' })} url="https://github.com/owner/repo/pull/40" task={task} tickets={tickets}
    canEdit={false} onDetailUpdate={() => {}} />);
  return [...html.matchAll(/<button.*?<\/button>/gs)].map(([row]) => row.replace(/<small[^>]*>/, ' / ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' '));
};

it('names a task by its agent where the page has the same title already', () => {
  const task = { title: 'Raise the upload limit', agent: 'Codex' };
  expect(taskName(task, 'Raise the upload limit')).toBe('Codex');
  expect(taskName(task, 'Raise the limit')).toBe('Raise the upload limit');
  expect(taskName({ ...task, agent: undefined }, 'Raise the upload limit')).toBe('Raise the upload limit');
});

it('shows each ticket behind a pull request once, with where it stands and how many comments are new', () => {
  const task: AgentTaskDto = { ...previewTask('workspace', 'task'), issueSource: null, jiraSource: { connectionId: 'account', cloudId: 'cloud', issueId: '7', key: 'DEMO-7',
    title: 'Uploads fail over 10 MB', body: '', updatedAt: '2026-12-23T09:00:00Z', url: 'https://demo.atlassian.net/browse/DEMO-7', initialTurnId: null, instructions: 'Fix it' } };
  const saved = [ticket('7', 2), ticket('3', 0, { status: 'Done' }), ticket('7', 1, { cloudId: 'elsewhere', title: 'The same key on another site' })];

  expect(rows(task, saved)).toEqual(['#31 / repo #31', 'Uploads fail over 7 MB / DEMO-7 · In progress · 2 new comments', 'Uploads fail over 3 MB / DEMO-3 · Done',
    'The same key on another site / DEMO-7 · In progress · 1 new comment']);
  // Before the tickets are known, what the task was started from stands there as it is.
  expect(rows(task, [])).toEqual(['#31 / repo #31', 'Uploads fail over 10 MB / DEMO-7']);
  expect(rows(null, [ticket('3', 0)])).toEqual(['#31 / repo #31', 'Uploads fail over 3 MB / DEMO-3 · In progress']);
});
