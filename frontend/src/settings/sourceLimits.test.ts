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
import { expect, it } from 'vitest';
import { parseClosedRepositories, parseSourceLimits, parseSourceTasks } from './sourceLimits';

it('reads who may use a source, and never takes a broken answer for no limits', () => {
  const limit = { kind: 'JIRA', id: 'cloud', host: 'demo.atlassian.net', allRepositories: false, workspaceIds: ['ws1'] };
  expect(parseSourceLimits([limit])).toEqual([limit]);
  for (const broken of [null, {}, [{ ...limit, allRepositories: undefined }], [{ ...limit, workspaceIds: null }], [{ ...limit, kind: 'SLACK' }]]) {
    expect(() => parseSourceLimits(broken)).toThrow();
  }
  expect(parseSourceTasks([{ taskId: 't1', workspaceId: 'ws1', title: 'Raise the limit' }])).toHaveLength(1);
  expect(parseClosedRepositories(['ws1'])).toEqual(['ws1']);
  expect(() => parseClosedRepositories(undefined)).toThrow();
});
