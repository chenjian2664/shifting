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
import { flag, list, object, oneOf, text } from '../pulls/wireParse';
import type { SourceLimitDto, SourceTaskDto } from '../types';

export function parseRepositoryIds(value: unknown): string[] {
  return list(value, 'repositories').map(item => text(item, 'repository'));
}

export function parseSourceLimits(value: unknown): SourceLimitDto[] {
  return list(value, 'repository limits').map(entry => {
    const row = object(entry, 'repository limit');
    return { kind: oneOf(row.kind, ['JIRA', 'WEB'] as const, 'source'), id: text(row.id, 'source'), host: text(row.host, 'source address'),
      allRepositories: flag(row.allRepositories, 'all repositories'), workspaceIds: parseRepositoryIds(row.workspaceIds) };
  });
}

export function parseSourceTasks(value: unknown): SourceTaskDto[] {
  return list(value, 'tasks').map(entry => {
    const row = object(entry, 'task');
    return { taskId: text(row.taskId, 'task'), workspaceId: text(row.workspaceId, 'repository'), title: text(row.title, 'title') };
  });
}
