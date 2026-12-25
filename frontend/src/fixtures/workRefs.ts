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
import type { TurnStartDto, WorkRefDto } from '../types';

/** A thing that work touches, at rest; a test sets only the fields its case turns on. */
export const workRef = (kind: string, name: string, title = '', fields: Partial<WorkRefDto> = {}): WorkRefDto =>
  ({ kind, name, title, facts: '', state: '', address: null, workspaceId: null, ...fields });

const ticket = (key: string, title: string, facts = ''): WorkRefDto => workRef('jira', key, title, { facts, address: `https://demo.atlassian.net/browse/${key}` });
const page = workRef('page', 'https://wiki.demo.example/upload-limits', 'Upload limits', { facts: 'read 14:02 · 84 links', address: 'https://wiki.demo.example/upload-limits' });

export const PAGE = page;
export const TICKET = ticket('DEMO-7', 'Uploads fail over 10 MB', 'In progress · 6 comments');
export const OLDER_TICKET = ticket('DEMO-3', 'Uploads are slow');
export const CLOSED_TICKET = ticket('DEMO-9', '', 'Jira sign-in ended');
export const ISSUE = workRef('issue', 'owner/repo#31', 'Blank error on a large upload', { facts: 'open · 14 comments', state: 'open', address: 'https://github.com/owner/repo/issues/31' });
export const PULL = workRef('pull', 'owner/repo#12', 'Stream uploads to disk', { facts: 'merged 2 Dec', state: 'merged', address: 'https://github.com/owner/repo/pull/12' });
export const MAIL = workRef('mail', 'mail:p1:t1', 'Uploads fail over 10 MB', { facts: '2 answers', address: 'https://mail.google.com/mail/?authuser=ana%40demo.example#all/t1' });
export const EARLIER = workRef('task', 'task:why', 'Why do uploads fail?', { facts: 'answered 3 Dec', workspaceId: 'ws' });

/** What a task got that began on a wiki page. */
export const TURN_START: TurnStartDto = { from: [PAGE], links: [TICKET, ISSUE, PULL], more: 81, earlier: [EARLIER], unread: [CLOSED_TICKET], again: false };

/** The same as real work has it: long names and titles, and several of everything. */
export const LONG_START: TurnStartDto = {
  from: [workRef('page', 'https://wiki.demo.example/a', 'How large an upload may be on each plan, who decides it and what every service has to say when it is over', { facts: 'read 14:02 · 412 links', address: 'https://wiki.demo.example/a' })],
  links: [ISSUE, workRef('pull', 'organization-name/very-long-repository-name#12345', 'Read the upload limit from the settings of the organization in place of the constant in the proxy', { facts: 'merged 2 Dec · 64 comments', state: 'merged',
    address: 'https://github.com/organization-name/very-long-repository-name/pull/12345' }), TICKET, OLDER_TICKET, workRef('epic', 'epic:LOCAL:uploads', 'Uploads that never surprise anybody', { workspaceId: 'ws' }),
    workRef('work', 'work:limit', 'Say how large a file may be', { workspaceId: 'ws' }), workRef('slack', 'slack:card', '#support', { address: 'https://demo.slack.example/archives/C1/p1' })],
  more: 409, earlier: [EARLIER, workRef('task', 'task:slow', 'Why are uploads slow on a train, in a tunnel and on the phone network of a hotel in the mountains?', { facts: 'answered 1 Dec, no pull request', workspaceId: 'ws' })],
  unread: [CLOSED_TICKET, ticket('DEMO-11', '', 'Jira sign-in ended'), workRef('page', 'https://intranet.demo.example/limits', '', { facts: 'private, ask the user to name it', address: 'https://intranet.demo.example/limits' })],
  again: false,
};
