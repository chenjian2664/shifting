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
import type { GuideSubject } from './contracts';

export type LessonPull = { number: number; url?: string; repo?: string };

/** Only an explicit pull reference in a free topic may select a source. Never interpret the conversation as a command. */
export function lessonPull(goal: string): LessonPull | undefined {
  const link = /https?:\/\/[^\s/?#]+\/[^\s?#]*?\/(?:pull|merge_requests)\/([1-9]\d{0,8})\b/i.exec(goal);
  if (link) return { number: Number(link[1]), url: link[0] };
  const named = /(?:^|\s)([\w.-]+(?:\/[\w.-]+)+)#([1-9]\d{0,8})\b/.exec(goal);
  if (named) return { repo: named[1], number: Number(named[2]) };
  const local = /\b(?:pr|pull request|merge request)\s*#?\s*([1-9]\d{0,8})\b/i.exec(goal);
  if (local) return { number: Number(local[1]) };
  return undefined;
}

export async function resolveLessonPull(workspaceId: string, reference: LessonPull, lessonId?: string) {
  const workspace = await window.bridge.getWorkspace(workspaceId);
  const repo = workspace.monitoredOwner + '/' + workspace.monitoredRepo;
  const { webBaseUrl, provider } = workspace.hostingServer;
  const path = provider === 'GITLAB' ? '/-/merge_requests/' : '/pull/';
  const url = webBaseUrl.replace(/\/$/, '') + '/' + repo + path + reference.number;
  if ((reference.repo && reference.repo.toLowerCase() !== repo.toLowerCase()) || (reference.url && reference.url.toLowerCase() !== url.toLowerCase())) {
    throw new Error('Open the workspace that watches this repository to learn from this change.');
  }
  const detail = await window.bridge.fetchPullRequestDetailByRef(repo, reference.number, workspaceId, true);
  if (!detail.headSha || detail.repo.toLowerCase() !== repo.toLowerCase() || detail.number !== reference.number) {
    throw new Error('Refresh the pull request to get its revision and try again.');
  }
  const subject: GuideSubject = { workspaceId, repo, number: reference.number, head: detail.headSha, lessonId };
  return { subject, title: detail.title };
}
