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
import { commentFixInstructions, commentsFixPrompt, requestTaskFix, type FixableComment } from '../agents/taskFix';
import type { TaskLaunch } from '../agents/AgentTasksView';
import type { PullRequestTaskLink } from '../types';

/**
 * Hands review comments to the pull request's development task, as Fix does wherever it stands: 'choose-agent' while it has none and nobody
 * chose who takes it. `keys` keeps a request from running twice where its answer was lost.
 */
export async function fixComments({ workspaceId, repo, number }: { workspaceId: string; repo: string; number: number }, comments: readonly FixableComment[], keys: Map<string, string>, launch?: TaskLaunch,
  onStarted: () => void = () => {}): Promise<PullRequestTaskLink | 'choose-agent'> {
  // Read again on each click: an earlier comment may have started the task, and a completed one takes no more turns.
  const found = await window.bridge.findPullRequestTask(workspaceId, repo, number);
  let target = found !== null && (await window.bridge.getAgentTask(found.taskId, found.workspaceId)).state !== 'COMPLETED' ? found : null;
  if (target === null) {
    if (launch === undefined) return 'choose-agent';
    target = await window.bridge.assignPullRequestAgent(workspaceId, repo, number, false, launch);
    onStarted();
  }
  const message = commentsFixPrompt(comments, `https://github.com/${repo}/pull/${number}`);
  await requestTaskFix(window.bridge, keys, message, target.taskId, target.workspaceId, message, commentFixInstructions.trim());
  return target;
}
