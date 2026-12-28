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
import { Failure, Spinner, WaitButton } from '@shifting/ui/slate';
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Clock, GitMerge, GitPullRequest, Pause, Play, RotateCcw, Square, X } from 'lucide-react';
import { Pill, type CardTone } from '@shifting/ui/cards';
import { useAsyncAction } from '../useAsyncAction';
import { LayerCovered } from '../Zoom';
import type { BackportChainPrDto, BackportChainViewDto, BackportChainRouteDto, GitCommitDto } from '../types';
import { workspaceAgentTaskRoute, workspaceCherryPickRoute, workspacePullRequestRoute } from '../workspaces/model';
import SelectRangeDialog from '../commits/SelectRangeDialog';
import { ciActivity, ciRow } from './ciAutofix';
import '../css/linked-work.css';
import { errorMessage } from '../errorMessage';
import '../css/backport-chains.css';

/** Every backport a repository takes part in. A page that follows only some of them names those as `follows`, and is read seldom while it has none. */
export function useBackportChains(workspaceId?: string, follows?: (view: BackportChainViewDto) => boolean) {
  const [chains, setChains] = useState<BackportChainViewDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const covered = useContext(LayerCovered);
  const again = useRef(async () => {});
  const followed = useRef(follows);
  followed.current = follows;
  useEffect(() => {
    setChains([]); setError(null);
  }, [workspaceId]);
  useEffect(() => {
    if (!workspaceId || covered) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let wait = 5000;
    const read = again.current = async () => {
      try {
        const next = await window.bridge.getBackportChains(workspaceId);
        if (active) { setChains(next); setError(null); }
        wait = followed.current === undefined || next.some(followed.current) ? 5000 : 30_000;
      } catch (failure) { if (active) setError(errorMessage(failure)); }
      finally { if (active) { clearTimeout(timer); timer = setTimeout(poll, wait); } }
    };
    const poll = () => { if (!document.hidden) void read(); else timer = setTimeout(poll, 5000); };
    void read();
    return () => { active = false; clearTimeout(timer); };
  }, [covered, workspaceId]);
  return { chains, error, again: () => again.current() };
}

export type Status = 'waiting' | 'running' | 'stopped' | 'blocked' | 'done';
const TONE: Record<Status, CardTone> = { waiting: 'neutral', running: 'blue', stopped: 'amber', blocked: 'red', done: 'green' };

function StatusIcon({ status }: { status: Status }) {
  if (status === 'running') return <Spinner size={12} />;
  if (status === 'stopped') return <Pause fill="currentColor" stroke="none" aria-hidden="true" />;
  const Icon = { waiting: Clock, blocked: X, done: Check }[status];
  return <Icon aria-hidden="true" />;
}

export const repoName = (route: BackportChainRouteDto) => `${route.repository.owner}/${route.repository.repo}`;

/** What is happening at one destination, in words, for the backport's card and for its pull requests' details. */
export function hopState({ chain, progress }: BackportChainViewDto, index: number): { status: Status; note: string } {
  const hop = chain.hops[index];
  const { status: step, position, commits, ci } = progress[index];
  const previous = hop.sourceHop < 0 ? null : chain.hops[hop.sourceHop];
  const current = !hop.completed && (previous === null || previous.completed);
  if (hop.noOp) return { status: 'done', note: 'Already present — no PR needed' };
  if (hop.completed) return { status: 'done', note: 'Merged' };
  if (current && chain.state === 'BLOCKED') return { status: 'blocked', note: chain.reason ?? 'Needs your attention' };
  if (hop.pullRequest !== null) {
    const live = ciRow(ci);
    if (live !== null) return { status: live.status === 'needs-you' ? 'blocked' : live.status ?? 'done', note: live.says };
    return { status: 'done', note: ci?.finishReason === 'GREEN' ? ciActivity(ci) : 'Open' };
  }
  if (chain.state === 'STOPPED' || chain.state === 'STOPPING') return { status: 'stopped', note: 'Will not start' };
  if (step === 'RUNNING') return { status: 'running', note: position === null ? 'Copying the commits' : `Copying commit ${position} of ${commits}` };
  if (step === 'PAUSED') return { status: 'blocked', note: 'Needs your input' };
  if (step === 'FINISHED') return { status: 'running', note: 'Opening the pull request' };
  if (current && (hop.landedSource !== null || hop.selection !== null)) return { status: 'running', note: 'Preparing the commits' };
  if (previous !== null) return { status: 'waiting', note: `Starts when ${previous.pullRequest === null ? repoName(previous.route) : `#${previous.pullRequest.number}`} merges` };
  return { status: 'waiting', note: chain.sourcePullRequest === null ? 'Starts when the conversation’s pull request merges' : `Starts when #${chain.sourcePullRequest.number} merges` };
}

/** One repository on the route: its state is the dot, then its name, its PR or branch, and what is happening there. */
function RouteNode({ dot, route, href, pr, note, status }: {
  dot: ReactNode; route: BackportChainRouteDto; href?: string; pr: BackportChainPrDto | null; note: string; status?: Status;
}) {
  const name = repoName(route);
  return <li className="backport-node">
    {dot}
    <div className="backport-node__body">
      <div className="backport-node__line">
        {href ? <a className="backport-node__repo" href={href} title={name}>{name}</a> : <span className="backport-node__repo" title={name}>{name}</span>}
        {pr ? <a className="backport-node__pr" href={workspacePullRequestRoute(route.workspaceId, pr.number)}>#{pr.number}</a>
          : <code className="backport-node__branch">{route.branch}</code>}
      </div>
      <span className={`backport-node__note${status === undefined ? '' : ` is-${status}`}`}>{note}</span>
    </div>
  </li>;
}

/** What a backport's buttons do, and the commit picker one of them opens. `current` is the chain as the last button left it. */
export function useBackportActions(view: BackportChainViewDto) {
  const [picker, setPicker] = useState<{ source: BackportChainRouteDto; hopIndex: number; commits: GitCommitDto[]; version: number } | null>(null);
  const [updated, setUpdated] = useState<BackportChainViewDto | null>(null);
  const { busy, error, run } = useAsyncAction();
  const current = updated && updated.chain.id === view.chain.id && updated.chain.version > view.chain.version ? updated : view;
  const { chain } = current;
  const change = (action: 'stop' | 'resume') => run(async () => {
    setUpdated(await (action === 'stop' ? window.bridge.stopBackportChain : window.bridge.resumeBackportChain)(chain.workspaceId, chain.id));
  });
  const selectCommits = (sourceRoute: BackportChainRouteDto, hopIndex: number) => run(async () => {
    const result = await window.bridge.gitLog(sourceRoute.workspaceId, sourceRoute.remote === 'upstream' ? 'UPSTREAM' : 'WORKSPACE', sourceRoute.branch, 300);
    if (result.refresh.state === 'FAILED') throw new Error(result.refresh.error ?? 'Commit history is unavailable');
    setPicker({ source: sourceRoute, hopIndex, commits: result.commits, version: chain.version });
  });
  const saveSelection = async ([oldest, newest]: [string, string]) => {
    if (!picker || busy) return;
    return run(async () => {
      try { setUpdated(await window.bridge.selectBackportSource(chain.workspaceId, chain.id, { version: picker.version, hopIndex: picker.hopIndex, oldest, newest })); }
      finally { setPicker(null); }
    });
  };
  const blockedAt = chain.state !== 'BLOCKED' ? -1 : chain.hops.findIndex(hop => !hop.completed && (hop.sourceHop < 0 || chain.hops[hop.sourceHop].completed));
  const blocked = blockedAt < 0 ? undefined : chain.hops[blockedAt];
  const choices: { label: string; icon: ReactNode; run: () => Promise<unknown> }[] = [];
  if (chain.state === 'STOPPED') choices.push({ label: 'Continue', icon: <Play fill="currentColor" aria-hidden="true" />, run: () => change('resume') });
  if (blocked && !blocked.executionId && !blocked.landedSource && !blocked.selection) {
    choices.push({ label: 'Select commits', icon: null, run: () => selectCommits(blocked.sourceHop < 0 ? chain.source : chain.hops[blocked.sourceHop].route, blockedAt) });
  }
  else if (chain.state === 'BLOCKED') {
    choices.push(blocked?.selection ? { label: 'Continue', icon: <Play fill="currentColor" aria-hidden="true" />, run: () => change('resume') }
      : { label: 'Retry', icon: <RotateCcw aria-hidden="true" />, run: () => change('resume') });
  }
  // Stop stays on a queued or blocked chain too: it is the only way to end one.
  if (chain.state === 'ACTIVE' || chain.state === 'BLOCKED') choices.push({ label: 'Stop', icon: <Square fill="currentColor" aria-hidden="true" />, run: () => change('stop') });
  const dialog = picker && <SelectRangeDialog commits={picker.commits} scope={`${repoName(picker.source)} · ${picker.source.branch}`}
    pullRequestRepo={repoName(picker.source)}
    onOpenPullRequest={number => { window.location.hash = workspacePullRequestRoute(picker.source.workspaceId, number); }}
    pending={busy} onCancel={() => setPicker(null)} onApply={anchors => void saveSelection(anchors)} />;
  return { current, busy, error, choices, dialog };
}

export function BackportChainCard({ view, source = false }: { view: BackportChainViewDto; source?: boolean }) {
  const { current, busy, error, choices, dialog } = useBackportActions(view);
  const { chain } = current;
  const sequential = chain.hops.every((hop, index) => hop.sourceHop === index - 1);
  const stopped = chain.state === 'STOPPED' || chain.state === 'STOPPING';
  const hops = chain.hops.map((hop, index) => {
    const { status, note } = hopState(current, index);
    return { hop, status, note: sequential ? note : `From ${repoName(hop.sourceHop < 0 ? chain.source : chain.hops[hop.sourceHop].route)} · ${note}` };
  });
  const [status, label]: [Status, string] = chain.state === 'COMPLETED' ? ['done', 'Done']
    : stopped ? ['stopped', chain.state === 'STOPPING' ? 'Stopping' : 'Stopped']
    : chain.state === 'BLOCKED' ? ['blocked', 'Blocked']
    : hops.some(item => item.status === 'running') ? ['running', 'Running'] : ['waiting', 'Queued'];
  return <div className="linked-work-entry">
    {dialog}
    {source && (chain.requestingTaskId === null
      ? <div className="linked-work-source">Started from Commits in {current.requestingRepository}</div>
      : <div className="linked-work-source">Requested in <a href={workspaceAgentTaskRoute(chain.workspaceId, chain.requestingTaskId)}>“{current.title}”</a> in {current.requestingRepository}</div>)}
    <article className="backport-chain">
      <div className="backport-chain__head">
        <span className="backport-chain__title">Backport</span>
        <Pill tone={TONE[status]}><StatusIcon status={status} />{label}</Pill>
        <span className="backport-chain__actions">
          {choices.map(choice => <WaitButton key={choice.label} variant="outline" size="sm" className="sh-button backport-chain__action" busy={busy} onClick={choice.run}>{choice.icon}{choice.label}</WaitButton>)}
        </span>
      </div>
      <ol className={`backport-rail${status === 'waiting' || status === 'stopped' ? ' is-dashed' : ''}`}>
        <RouteNode route={chain.source} pr={chain.sourcePullRequest}
          href={chain.sourceTaskId ? workspaceAgentTaskRoute(chain.source.workspaceId, chain.sourceTaskId) : undefined}
          dot={<Pill className="is-dot" tone={chain.sourceMerged ? 'purple' : chain.sourcePullRequest ? 'green' : 'neutral'}>
            {chain.sourceMerged ? <GitMerge aria-hidden="true" /> : <GitPullRequest aria-hidden="true" />}</Pill>}
          note={chain.sourceMerged ? 'Merged' : chain.sourcePullRequest ? 'Open · waiting to merge' : 'Waiting for the conversation’s published PR'} />
        {hops.map(item => <RouteNode key={item.hop.route.workspaceId} route={item.hop.route} pr={item.hop.pullRequest}
          href={item.hop.taskId ? workspaceAgentTaskRoute(item.hop.route.workspaceId, item.hop.taskId)
            : item.hop.executionId ? workspaceCherryPickRoute(item.hop.route.workspaceId, item.hop.executionId) : undefined}
          dot={<Pill className="is-dot" tone={TONE[item.status]}><StatusIcon status={item.status} /></Pill>}
          note={item.note} status={item.status} />)}
      </ol>
      {error && <p role="alert" className="cmt-error">{error}</p>}
    </article>
  </div>;
}

export function BackportChainList({ chains, error, onRetry }: { chains: BackportChainViewDto[]; error: string | null; onRetry: () => Promise<void> }) {
  const groups = [
    ['Needs you', chains.filter(view => view.chain.state === 'BLOCKED')],
    ['Active', chains.filter(view => view.chain.state === 'ACTIVE' || view.chain.state === 'STOPPING')],
    ['Stopped', chains.filter(view => view.chain.state === 'STOPPED')],
    ['Completed', chains.filter(view => view.chain.state === 'COMPLETED')],
  ] as const;
  return <div className="linked-work-list">
    <div className="backport-intro"><strong>Backport chains</strong>
      <p>Pick a merged pull request in History and choose Backport to carry it down the repo line, or ask an agent with @backport. Each step waits for the one before it to merge.</p>
    </div>
    {/* They are read again every five seconds, so what shows stays and says nothing. */}
    {error !== null && chains.length === 0 && <Failure line title="Couldn’t load backport chains" why={error} onRetry={onRetry} />}
    {groups.map(([label, rows]) => rows.length > 0 && <section key={label}><h3>{label} <span>{rows.length}</span></h3>
      {rows.map(view => <BackportChainCard key={view.chain.id} view={view} source />)}</section>)}
  </div>;
}
