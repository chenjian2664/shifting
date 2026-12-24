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
import { useState } from 'react';
import { Zap } from 'lucide-react';
import { errorMessage } from '../errorMessage';
import type { MoreChoice } from '../home/MoreMenu';
import { say } from '../said';
import { plural } from '../repository-context/model';
import { MEMORY_CHANGED } from './model';

/** Learn from this PR: one harvest run over a closed pull request's maintainer threads, saving rules to the workspace's Memory. */
export function useLearnFromPull(workspaceId: string | undefined, repo: string, number: number): MoreChoice | null {
  const [busy, setBusy] = useState(false);
  const learn = async (id: string): Promise<void> => {
    setBusy(true);
    try {
      const build = await window.bridge.getRepositoryContextBuild(id);
      const started = await window.bridge.startMemoryHarvest(id, { requestKey: crypto.randomUUID(), expectedBuildSequence: build.buildRequestSequence,
        pull: number, repo });
      window.dispatchEvent(new CustomEvent(MEMORY_CHANGED, { detail: id }));
      say(started.started ? `Learning from #${number} · ${plural(started.threads, 'maintainer thread')} · follow it in Memory`
        : `#${number} has no new maintainer threads to learn from`);
    }
    catch (cause) {
      say(errorMessage(cause));
    }
    finally {
      setBusy(false);
    }
  };
  return workspaceId === undefined ? null : { id: 'learn', label: 'Learn from this PR', icon: <Zap aria-hidden="true" />, disabled: busy,
    hint: '', run: () => { void learn(workspaceId); } };
}
