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
import { Failure } from '@shifting/ui/slate';
import { useRef } from 'react';
import DetailSkeleton, { DetailsSkeleton } from '../pulls/DetailSkeleton';
import MergeButton, { MergePlace } from '../pulls/MergeBox';
import { remotePullRequest } from '../pulls/model';
import PullDetails, { PullColumns, usePullDetails, type PullWork } from '../pulls/PullDetails';
import PullOverview from '../pulls/PullOverview';
import PullRequestHeader from '../pulls/PullRequestHeader';
import { useHostingPresentation, usePullRequestRoute, usePullRequestWorkspace } from '../pulls/PullRequestWorkspace';
import { knownRows } from '../pulls/PullsScreen';
import { useLanding } from '../pulls/useLanding';
import { usePullRequestDetail } from '../pulls/usePullRequestDetail';
import { DetailsButton, useScrolled } from '../WorkHeader';

/** Another pull request, whole, in a tab beside the task: its header, its conversation and, when asked for, its details. */
export default function RelatedPrView({ repo, number, work }: {
  repo: string;
  number: number;
  work: PullWork;
}): React.JSX.Element {
  const workspaceId = usePullRequestWorkspace();
  const route = usePullRequestRoute(), { server } = useHostingPresentation();
  const { detail, error, loading, refresh, update, replace } = usePullRequestDetail({ repo, number });
  const [pr = null] = detail === null ? knownRows({ repo, number }, route, undefined, server?.webBaseUrl) : [remotePullRequest(detail)];
  const details = usePullDetails('overview', `${repo}#${number}`);
  const { scrolled, onScrollCapture } = useScrolled('overview');
  const view = useRef<HTMLDivElement>(null);
  const lines = useLanding(view, `${repo.toLowerCase()}#${number}`, detail !== null, error !== null);
  return <div className="rel-view" ref={view} onScrollCapture={onScrollCapture}>
    {pr !== null && <PullRequestHeader pr={pr} detail={detail} workspaceId={workspaceId} beside compact={scrolled} details={details} actions={<DetailsButton shown={details.shown} onToggle={details.onToggle} />} refreshing={loading} onRefresh={refresh} onDetailUpdate={update}
      act={detail === null ? <MergePlace pr={pr} /> : <MergeButton pr={pr} detail={detail} onRefresh={refresh} onDetailUpdate={update} />} />}
    <PullColumns details={details} aside={pr === null || detail === null ? <DetailsSkeleton lines={lines} /> : <PullDetails pr={pr} detail={detail} work={work} contributorsWorkspaceId={workspaceId} workspaceId={workspaceId}
      onRefresh={refresh} onDetailUpdate={update} />}>
      {pr === null || detail === null ? <DetailSkeleton pr={pr} lines={lines} onRetry={refresh}>
        {error !== null && <Failure title={`Couldn’t load #${number}`} why={error} onRetry={refresh} />}
      </DetailSkeleton> : <div className="pull-detail__body"><PullOverview pr={pr} detail={detail} contributorsWorkspaceId={workspaceId} onRefresh={refresh}
        onDetailUpdate={update} onDetailChange={replace} /></div>}
    </PullColumns>
  </div>;
}
