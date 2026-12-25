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
import { CLOSED_TICKET, ISSUE, OLDER_TICKET, PAGE, TICKET, workRef } from '../../fixtures/workRefs';
import type { PullRequestDetailDto, TimelineEntry } from '../../types';
import { prDetail, timelineActivity } from './pullRequest';

/** When a test looks at the history below. */
export const STORY_NOW = '2026-12-24T14:00:00Z';

export const STORY_TASK = workRef('task', 'task:dev', 'Read the upload limit from the settings', { facts: '4 turns · ended 23 Dec', workspaceId: 'ws' });
export const REPAIR_TASK = workRef('task', 'task:fix', 'Fix the upload test', { facts: '1 turn', workspaceId: 'ws' });
export const NEXT_TASK = workRef('task', 'task:next', 'Limit by plan', { facts: '1 turn', workspaceId: 'ws' });

export const entry = (id: string, at: string, label: string, text: string, fields: Partial<TimelineEntry> = {}): TimelineEntry => ({ id, at: `2026-12-${at}:00Z`, label, text, taskId: 'dev', reviewId: null, ...fields });

/** The history of owner/repo#40 as the backend answers it, newest first: what the page shows, then what it leaves out. */
export const STORY: TimelineEntry[] = [
  entry('went:TASK:next', '24T12:00', 'Went on in', 'Limit by plan', { taskId: 'next', links: [NEXT_TASK] }),
  entry('result:PULL:8:40', '23T12:00', 'Merged', 'after 2 days', { taskId: null, facts: { turns: 5, reviews: 1, repairs: 1 } }),
  entry('repair:run', '22T09:00', 'Repaired', '1 failed check', { taskId: 'fix', links: [REPAIR_TASK] }),
  entry('finished:review-turn', '21T10:00', 'Review finished', 'The limit is read once at startup', { taskId: 'review-task', reviewId: 'review' }),
  entry('finished:turn-4', '21T08:50', 'Dev agent', 'The limit is read from the settings now, and an upload over it says why it failed.'),
  entry('resolved:second', '21T08:11', 'Denied', 'rm -rf build'),
  entry('approval:second', '21T08:10', 'Approval requested', 'rm -rf build'),
  entry('request:turn-4:1', '21T08:00', 'You asked the dev agent', 'Yes, the same limit'),
  entry('question:turn-3', '20T15:00', 'Question', 'Should the API use the same limit?\n• Yes\n• No'),
  entry('finished:turn-2', '20T11:30', 'Dev agent', 'The error names the limit now.'),
  entry('resolved:first', '20T11:06', 'Allowed once', 'mvn -pl :app-base verify'),
  entry('approval:first', '20T11:05', 'Approval requested', 'mvn -pl :app-base verify'),
  entry('request:turn-2:1', '20T11:00', 'You asked the dev agent', 'Say how large a file may be, too'),
  entry('finished:turn-1', '20T10:30', 'Dev agent', 'The limit stands in two places. I read it from the settings in both.'),
  entry('unread:dev', '20T10:06', 'Could not read', 'DEMO-9: Jira sign-in ended', { links: [CLOSED_TICKET] }),
  entry('read:dev', '20T10:05', 'Read', 'DEMO-7, DEMO-3 and owner/repo#31', { links: [TICKET, OLDER_TICKET, ISSUE] }),
  entry('request:turn-1:1', '20T10:01', 'You asked the dev agent', 'Fix the upload limit this page describes\n\n> Text of “Upload limits” from https://wiki.demo.example/upload-limits.\n> The largest upload is 10 MB.'),
  entry('agent:dev', '20T10:00', 'Worked on', 'codex', { links: [STORY_TASK] }),
  entry('started:TASK:dev', '20T10:00', 'Started from', 'Page “Upload limits”', { links: [PAGE] }),
  // The page has these at the comment, under Summary and in the host's own events, and the review above twice.
  entry('discussion:talk:one', '21T09:00', 'You asked privately', 'Is this safe?'),
  entry('review-message:one', '21T11:00', 'You asked privately', 'Why here?', { taskId: 'review-task' }),
  entry('review-result:run:4:5f1c', '21T10:01', 'Review finished', '1 comment for you to look at', { taskId: 'review-task', reviewId: 'review' }),
  entry('agenda:pr:owner/repo#40:CHECKS:1', '21T18:00', 'Checks failed', '1 failed check'),
  entry('decision:pr:1', '23T12:01', 'Merged', 'Merged'),
];

/** The same once its steps were done, one of them already before the merge by the agent, with the user's yes. */
export const STORY_WITH_STEPS: TimelineEntry[] = [
  entry('went:TASK:next', '23T12:04', 'Started', 'Limit by plan', { taskId: 'next', links: [NEXT_TASK] }),
  entry('step:closed', '23T12:03', 'Set DEMO-7 to Done', '', { taskId: null, links: [TICKET] }),
  entry('step:mail', '23T12:02', 'Emailed cleo and 2 more', 'Upload limits\n\n20 MB works now.', { links: [workRef('link', 'cleo and 2 more')] }),
  entry('step:slack', '23T12:01', 'Told ana in #uploads', 'An upload over the limit says why now.', { links: [workRef('slack', 'ana in #uploads', '', { address: 'https://demo.slack.com/archives/C1/p1' })] }),
  entry('resolved:comment', '21T08:40', 'You let the dev agent comment on DEMO-7', 'Ready to test.', { links: [TICKET] }),
  entry('approval:comment', '21T08:39', 'Wants to comment on DEMO-7', '', { links: [TICKET] }),
  ...STORY.filter(({ id }) => !id.startsWith('went:')),
];

export const STORY_PULL: PullRequestDetailDto = prDetail({
  repo: 'owner/repo', number: 40, title: 'Read the upload limit from the settings', htmlUrl: 'https://github.com/owner/repo/pull/40', state: 'merged', author: 'ana', additions: 214, deletions: 106, changedFiles: 9,
  createdAt: '2026-12-21T12:00:00Z', updatedAt: '2026-12-23T12:00:00Z', mergedAt: '2026-12-23T12:00:00Z', headRef: 'ana/upload-limit', viewerCanWrite: false,
  body: 'Uploads over the limit fail with a blank page. The limit now comes from the settings, and the page says what went wrong.\n\nFixes #31',
  recentActivity: [
    timelineActivity({ actor: 'ben', eventType: 'commented', timestamp: '2026-12-23T11:00:00Z', body: 'Works for me with a 20 MB file.', remoteId: 1 }),
    timelineActivity({ actor: 'ben', eventType: 'reviewed', timestamp: '2026-12-23T11:30:00Z', remoteId: 2 }, { state: 'APPROVED' }),
    timelineActivity({ actor: 'ben', eventType: 'merged', timestamp: '2026-12-23T12:00:00Z', remoteId: 3 }),
    timelineActivity({ actor: 'ben', eventType: 'closed', timestamp: '2026-12-23T12:00:00Z', remoteId: 4 }),
  ],
});
