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
import type { WorkspaceDto } from '../types';

/** A repository among others: its path, with the name you gave it before that and its host after it when either is needed. */
export function workspaceName(space: WorkspaceDto, spaces: WorkspaceDto[]): string {
  const repo = `${space.monitoredOwner}/${space.monitoredRepo}`;
  const name = space.name === repo ? repo : `${space.name} · ${repo}`;
  const ambiguous = spaces.some(other => other.id !== space.id && other.monitoredOwner === space.monitoredOwner && other.monitoredRepo === space.monitoredRepo);
  return ambiguous ? `${name} · ${new URL(space.hostingServer.webBaseUrl).host}` : name;
}
