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
import { Button } from '@shifting/ui/slate';
import { plural } from '@shifting/ui/displayText';
import { zoomReference } from '../githubReference';
import type { BackportChainViewDto } from '../types';
import { repoName } from './BackportChains';
import { renderMarkdown } from './markdown';

/** How a backport's commits came to its pull request, above the chat of the task that has it now: what the agent that copied them said. */
export function BackportStart({ view: { chain, progress }, index }: { view: BackportChainViewDto; index: number }) {
  const { sourceHop, route, executionId, report } = chain.hops[index];
  const { commits, conflicts } = progress[index];
  const from = sourceHop < 0 ? chain.source : chain.hops[sourceHop].route;
  const pull = sourceHop < 0 ? chain.sourcePullRequest : chain.hops[sourceHop].pullRequest;
  return <section className="agt-backport-start" aria-label="How the commits came here">
    <div className="agt-backport-start__head">
      <span>Copied {plural(commits, 'commit')} from {from.repository.repo}{pull !== null && ` #${pull.number}`} · {conflicts === 0 ? 'no conflicts' : `${plural(conflicts, 'conflict')} fixed`}</span>
      {conflicts > 0 && executionId !== null && <Button variant="ghost" size="sm" type="button"
        onClick={() => zoomReference({ kind: 'cherry-pick', workspaceId: route.workspaceId, executionId })}>See how</Button>}
    </div>
    {report !== null && <div className="agt-answer">{renderMarkdown(report, repoName(route))}</div>}
  </section>;
}
