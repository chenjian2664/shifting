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
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, GitCommitHorizontal } from 'lucide-react';
import { RefreshMark } from '@shifting/ui/slate';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { DiffViewer } from '../PullChanges';
import { errorMessage } from '../../errorMessage';
import type { ReviewNavigationTarget } from '../agent-review/AgentReviewTab';
import type { AgentReviewDto } from '../agent-review/contracts';
import { findingInResults } from '../agent-review/model';
import { codeHostKey, type CodeHostRef, type WorktreeChangesDto, type WorktreeChangesRequest } from './contracts';
import '../../css/workbench-changes.css';

export default function WorktreeChanges({ host, active = true, reviewNavigation, review, onReviewChange, onOpenInReview, toolbarTarget, defaultTreeOpen = false }: {
  host: CodeHostRef;
  active?: boolean;
  toolbarTarget?: HTMLElement | null;
  defaultTreeOpen?: boolean;
  reviewNavigation?: ReviewNavigationTarget | null;
  review?: AgentReviewDto | null;
  onReviewChange?: (review: AgentReviewDto) => void;
  onOpenInReview?: (findingId: string) => void;
}) {
  const [request, setRequest] = useState<WorktreeChangesRequest>({ scope: host.kind === 'review' ? 'COMMITTED' : 'ALL' });
  const [result, setResult] = useState<{ key: string; value: WorktreeChangesDto } | null>(null);
  const [failed, setFailed] = useState<{ key: string; why: string; asked: boolean } | null>(null);
  /** Counts the reads; `asked` marks one the reader pressed for. */
  const [reload, setReload] = useState({ times: 0, asked: false });
  const again = (asked: boolean) => setReload(({ times }) => ({ times: times + 1, asked }));
  const [loading, setLoading] = useState(false);
  const asking = loading && reload.asked;
  const retried = useRef<() => void>(undefined);
  const currentHost = useRef(host);
  currentHost.current = host;
  const currentRequest = useRef(request);
  currentRequest.current = request;
  const finding = review?.findings.find(item => item.id === reviewNavigation?.findingId && findingInResults(review, item));
  const findingRun = finding === undefined ? undefined : review?.runs.filter(run => run.headSha === finding.validatedHeadSha
    && (run.id === finding.runId || run.steps.some(step => step.validation?.candidates.some(candidate => candidate.outcome === 'SUPPORTED'
      && candidate.findingId === finding.id && candidate.findingRevision === finding.revision))))
    .sort((left, right) => right.ordinal - left.ordinal)[0];
  const reviewedHead = findingRun?.headSha;
  const reviewedBase = findingRun?.mergeBaseSha;
  const navigationToken = reviewNavigation?.token;
  useEffect(() => {
    if (reviewedHead && reviewedBase) setRequest({ scope: 'COMMITTED', head: reviewedHead, base: reviewedBase });
  }, [reviewedHead, reviewedBase, navigationToken]);
  const key = [codeHostKey(host), request.scope, request.commit, request.base, request.head].join(':');
  /** The revision whose details are open. */
  const [details, setDetails] = useState<string | null>(null);
  const dismiss = usePopoverDismiss(() => setDetails(null), true);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setLoading(true);
    void window.bridge.readWorktreeChanges(currentHost.current, currentRequest.current)
      // The working copy is re-read every few seconds; an unchanged read keeps the diff view as it is.
      .then(value => {
        if (!live) return;
        setFailed(null);
        setResult(shown => shown?.key === key && JSON.stringify(shown.value) === JSON.stringify(value) ? shown : { key, value });
      })
      .catch(cause => { if (live) setFailed(last => ({ key, why: errorMessage(cause), asked: reload.asked || (last?.key === key && last.asked) })); })
      .finally(() => { if (live) { setLoading(false); retried.current?.(); } });
    return () => { live = false; };
  }, [active, key, reload]);
  useEffect(() => {
    if (!active || asking || request.scope === 'COMMIT' || request.head !== undefined) return;
    const timer = window.setInterval(() => { if (!document.hidden) again(false); }, 5000);
    return () => window.clearInterval(timer);
  }, [active, asking, request.head, request.scope]);
  const data = result?.key === key ? result.value : null;
  // What was read before stays without a word when a later read fails, unless the reader asked for one. Then they see why until one works.
  const error = failed?.key === key && (data === null || failed.asked) ? failed.why : null;
  const retry = () => new Promise<void>(done => { retried.current = done; again(true); });
  const commits = data?.commits ?? result?.value.commits ?? [];
  const selected = request.scope === 'COMMIT' ? `commit:${request.commit}` : request.scope;
  const commit = commits.find(item => item.sha === request.commit);
  const frozen = host.kind === 'review' && request.scope === 'COMMITTED';
  const showFindings = frozen && review != null && onReviewChange !== undefined && onOpenInReview !== undefined;
  const sourceLabel = frozen ? 'Reviewed revision' : request.scope === 'COMMIT' || request.scope === 'COMMITTED' ? 'Committed revision' : 'Working copy';
  const revisionLabel = data === null ? 'Revision details' : request.scope === 'COMMIT'
    ? `${commit?.parentSha?.slice(0, 7) ?? ''} → ${data.selectedCommit?.slice(0, 7) ?? ''}`
    : request.scope === 'UNCOMMITTED' ? `${data.headSha.slice(0, 7)} + local`
      : `${data.baseSha.slice(0, 7)} → ${data.headSha.slice(0, 7)}${request.scope === 'ALL' ? ' + local' : ''}`;
  const toolbar = <>
    <label className="wb-changes__selection">
      <select aria-label="Change scope or commit" value={selected} onChange={event => {
        const value = event.target.value;
        setRequest(value.startsWith('commit:') ? { ...request, scope: 'COMMIT', commit: value.slice(7) }
          : { scope: value as WorktreeChangesRequest['scope'] });
      }}>
        <option value="ALL">All changes</option>
        <option value="UNCOMMITTED">Uncommitted changes</option>
        <option value="COMMITTED">{host.kind === 'review' ? 'Reviewed changes' : 'Committed changes'}</option>
        {commits.length > 0 && <optgroup label={`Commits (${commits.length})`}>
          {commits.map(item => <option key={item.sha} value={`commit:${item.sha}`}>
            {item.sha.slice(0, 7)} · {item.message?.split('\n')[0] ?? 'Commit'}
          </option>)}
        </optgroup>}
      </select>
    </label>
    {data !== null && <div className="wb-changes__details">
      <button type="button" aria-expanded={details === key} aria-label="Revision and commit details" title={`${sourceLabel} · ${data.branch} · ${revisionLabel}`}
        onClick={() => setDetails(details === key ? null : key)}><GitCommitHorizontal className="wb-changes__revision" size={14} aria-hidden="true" /><code>{revisionLabel}</code><ChevronDown size={12} aria-hidden="true" /></button>
      <div ref={details === key ? dismiss : undefined} className="wb-changes__details-body slate-menu" data-soft="popover" hidden={details !== key}>
        <div className="wb-changes__source">
          <strong>{sourceLabel}</strong><code>{data.branch}</code>
          <span>{request.scope === 'COMMIT' ? `Parent ${revisionLabel}` : `${data.baseLabel} · ${revisionLabel}`}</span>
          {(request.scope === 'ALL' || request.scope === 'UNCOMMITTED') && <span>
            {data.staged.length} staged · {data.unstaged.length} unstaged · {data.untracked.length} new files
          </span>}
        </div>
        {commit && <div className="wb-changes__commit">
          <strong>{commit.message?.split('\n')[0] ?? commit.sha}</strong>
          <span>{commit.author} · <code>{commit.sha.slice(0, 7)}</code></span>
          {commit.message?.includes('\n') && <pre>{commit.message.slice(commit.message.indexOf('\n')).trim()}</pre>}
        </div>}
      </div>
    </div>}
    <button type="button" className="ct-icon-button" aria-label="Refresh changes" title="Refresh changes" aria-busy={asking} aria-disabled={asking || undefined}
      onClick={() => { if (!asking) again(true); }}><RefreshMark reading={asking} failed={error} rests size={14} /></button>
  </>;
  return <div className="wb-changes">
    {data?.truncated && <div className="ct-banner" role="status">This comparison reached the display limit. Some changes are omitted.</div>}
    <DiffViewer files={data?.files ?? []} view={key} loading={data === null && error === null && loading} error={error} onRetry={retry}
      toolbarTarget={toolbarTarget} toolbarStart={toolbar} toolbarVisible={active} defaultTreeOpen={defaultTreeOpen}
      agentReview={showFindings ? { review, viewer: null, headSha: data?.headSha, navigation: reviewNavigation ?? null, onReviewChange, onOpenInReview } : undefined} />
  </div>;
}
