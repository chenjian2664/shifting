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
import { useEffect, useState } from 'react';
import { getCached, setCached } from '../dataCache';
import type { PullRequestViewer } from '../types';
import { readPullRequestViewer, useHostingPresentation, usePullRequestBridge } from './PullRequestWorkspace';

/** The signed-in account, for review composers, local pending comments, and editing your own comments. */
export function useViewer(enabled: boolean, at?: { workspaceId: string; repository: string }): PullRequestViewer | null {
  return useViewerRead(enabled, at) ?? null;
}

/** The signed-in account as far as it was read: undefined until the first read answers, null where there is none. */
export function useViewerRead(enabled: boolean, at?: { workspaceId: string; repository: string }): PullRequestViewer | null | undefined {
  const bridge = usePullRequestBridge();
  const presented = useHostingPresentation();
  const { workspaceId, accountId, repository } = { ...presented, ...at };
  // Every page asks, and the answer hardly ever changes, so the next page starts with the last one.
  const seed = `viewer:${JSON.stringify([workspaceId, accountId, repository])}`;
  const [viewer, setViewer] = useState(() => getCached<PullRequestViewer | null>(seed));
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    readPullRequestViewer(bridge, { workspaceId, accountId, repository })
      .then(profile => { setCached(seed, profile); if (live) setViewer(profile); })
      // The composer just falls back to an initial.
      .catch(() => { if (live) setViewer(current => current ?? null); });
    return () => { live = false; };
  }, [accountId, bridge, enabled, repository, seed, workspaceId]);
  return viewer;
}
