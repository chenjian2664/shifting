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
import { RowLink, WaitButton, WorkStatus } from '@shifting/ui/slate';
import { pressedAway } from '@shifting/ui/usePopoverDismiss';
import { plural, shortSha } from '@shifting/ui/displayText';
import { Check, ChevronDown, CircleAlert, CircleSlash, Clock, GitCommitHorizontal, Plus, Wrench } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { hopState, useBackportActions, useBackportChains, type Status } from '../agents/BackportChains';
import { zoomReference } from '../githubReference';
import type { BackportChainPrDto, BackportChainRouteDto, BackportChainViewDto, PullRequestDetailDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { DetailSection, DetailTool } from './DetailSection';
import { BackportForm, copyOf, short, sourceLine, targetLine, useEarlyBackports, type Line } from './EarlyBackport';
import type { EarlyBackportDto, EarlyBackportPage } from './earlyBackports';
import { leftOnTab, pullName } from './leftOnTab';
import { PullRequestStateIcon } from './PullRequestStateIcon';

type Named = Pick<PullRequestDetailDto, 'repo' | 'number'>;

const names = (pull: BackportChainPrDto | null, { repo, number }: Named): boolean =>
  pull !== null && pull.number === number && `${pull.owner}/${pull.repo}`.toLowerCase() === repo.toLowerCase();

const pullsOf = ({ chain }: BackportChainViewDto): (BackportChainPrDto | null)[] => [chain.sourcePullRequest, ...chain.hops.map(hop => hop.pullRequest)];

/** Whether a backport takes the pull request somewhere, or brought it here. */
export const inBackport = (view: BackportChainViewDto, pull: Named): boolean => pullsOf(view).some(each => names(each, pull));

export type PullCommit = { sha: string; title: string; kind: 'copied' | 'fix' | 'own' };

/** The commits a pull request has now, oldest first, from the timeline read with its details. A copied one names the commit it came from. */
export function pullCommits({ recentActivity }: Pick<PullRequestDetailDto, 'recentActivity'>): PullCommit[] {
  return recentActivity.flatMap(({ eventType, timestamp, payload: { commitSha, commitMessage } }) => {
    if (eventType !== 'committed' || commitSha === null) return [];
    const title = (commitMessage ?? '').split('\n', 1)[0] || shortSha(commitSha);
    const kind: PullCommit['kind'] = title.startsWith('fixup! ') ? 'fix' : /^\(cherry picked from commit [0-9a-f]{7,64}\)$/m.test(commitMessage ?? '') ? 'copied' : 'own';
    return [{ sha: commitSha, title, kind, at: timestamp ?? '' }];
  }).sort((left, right) => left.at.localeCompare(right.at)).map(({ sha, title, kind }) => ({ sha, title, kind }));
}

const KINDS: Record<PullCommit['kind'], string> = { copied: 'copied', fix: 'fix', own: 'added here' };

/**
 * Every backport the pull request is part of, before its merge or after it, and the way to a new one. Only the user sees them, and the pull request
 * whose page this is has no row of its own. `onOpenList` shows on the page itself what a copied pull request breaks here; without it the pull
 * request opens on its own page there.
 */
export function PullBackport({ detail, workspaceId, onOpenList }: { detail: PullRequestDetailDto; workspaceId: string; onOpenList?: () => void }) {
  const { value, error, changed } = useEarlyBackports(workspaceId, detail.number);
  // One kind that can't be read keeps the other in sight.
  const early = value ?? (error === null ? null : NONE);
  const { chains: all, again } = useBackportChains(workspaceId, view => inBackport(view, detail));
  const [starting, setStarting] = useState(false);
  if (early === null) return null;
  const chains = all.filter(view => inBackport(view, detail));
  // One that is on its way there needs no second copy.
  const taken = new Set([...early.backports.filter(each => each.source && each.state === 'ACTIVE').map(each => each.targetWorkspaceId),
    ...chains.filter(({ chain }) => names(chain.sourcePullRequest, detail) && chain.state !== 'STOPPED').flatMap(({ chain }) => chain.hops.map(hop => hop.route.workspaceId))]);
  const free = detail.state?.toLowerCase() === 'open' && copyOf(early) === null ? early.destinations.filter(each => !taken.has(each.workspaceId)) : [];
  const none = early.backports.length === 0 && chains.length === 0;
  if (none && free.length === 0) return null;
  const plus = free.length > 0 && <DetailTool label="Backport this pull request" icon={Plus} aria-expanded={starting} onClick={() => setStarting(value => !value)} />;
  const form = starting && free.length > 0 && <BackportForm workspaceId={workspaceId} number={detail.number} destinations={free} onClose={() => { pressedAway(); setStarting(false); }}
    onStarted={() => Promise.all([changed(), again()])} />;
  const parts = [
    ...early.backports.map(each => (last: Last) => <EarlyPart key={each.id} backport={each} detail={detail} workspaceId={workspaceId} onChanged={changed} onOpenList={onOpenList} {...last} />),
    ...chains.map(view => (last: Last) => <ChainPart key={view.chain.id} view={view} detail={detail} {...last} />),
  ];
  // A new one starts from the last of them, so what is under way stays where it was.
  return none ? <DetailSection title="Backport" onlyYou none={!starting && 'None'} tools={plus}>{form}</DetailSection>
    : <>{parts.map((part, index) => part({ named: parts.length > 1, ...index === parts.length - 1 ? { plus, form } : {} }))}</>;
}

const NONE: EarlyBackportPage = { backports: [], destinations: [] };

/** `named` beside others, by where each goes; `plus` and its form only on the last. */
type Last = { named: boolean; plus?: ReactNode; form?: ReactNode };
const titled = (named: boolean, into: string) => named ? `Backport to ${short(into)}` : 'Backport';

/** One that runs before the merge. */
function EarlyPart({ backport, detail, workspaceId, onChanged, onOpenList, named, plus, form }: Last & {
  backport: EarlyBackportDto; detail: Named; workspaceId: string; onChanged: () => Promise<unknown>; onOpenList?: () => void;
}) {
  const { error, run } = useAsyncAction();
  const { source, state, sourceRepository, number, targetRepository, targetWorkspaceId, targetTaskId, pullRequest } = backport;
  const task = () => zoomReference({ kind: 'task', workspaceId: targetWorkspaceId, taskId: targetTaskId });
  const list = () => {
    if (onOpenList !== undefined) return onOpenList();
    leftOnTab.set(pullName(detail.repo, detail.number), 'backport');
    zoomReference({ kind: 'pull', repo: detail.repo, number: detail.number, workspaceId });
  };
  return <DetailSection title={titled(named, targetRepository)} onlyYou tools={<>
    {state === 'ACTIVE' && <WaitButton variant="ghost" size="sm" className="pull-backport__tool" title="Stop following. The branch and its pull request stay."
      onClick={() => run(async () => { await window.bridge.stopEarlyBackport(workspaceId, backport.id); await onChanged(); })}>Stop</WaitButton>}{plus}</>}>
    {source ? <LineRow {...sourceLine(backport)} name={`${short(targetRepository)}${pullRequest === null ? '' : ` #${pullRequest}`}`} onOpen={() => {
      if (pullRequest === null) return task();
      if (backport.open > 0) leftOnTab.set(pullName(targetRepository, pullRequest), 'backport');
      zoomReference({ kind: 'pull', repo: targetRepository, number: pullRequest, workspaceId: targetWorkspaceId });
    }} /> : <><LineRow icon={<PullRequestStateIcon pullRequest={{ state: backport.merged ? 'merged' : 'open', draft: false }} size={16} />} name={`${short(sourceRepository)} #${number}`}
      says={backport.merged ? 'Merged' : state === 'STOPPED' ? backport.reason ?? 'Not followed any more' : 'Open · this stays a draft until it merges'}
      onOpen={() => zoomReference({ kind: 'pull', repo: sourceRepository, number, workspaceId: backport.sourceWorkspaceId })} />
      <LineRow {...targetLine(backport)} onOpen={backport.work === 'NEEDS_YOU' ? task : list} /></>}
    {form}
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
  </DetailSection>;
}

/** One that waits for each merge: where its commits came from, where they go next, and what is happening there. */
function ChainPart({ view, detail, named, plus, form }: Last & { view: BackportChainViewDto; detail: PullRequestDetailDto }) {
  const { current, busy, error, choices, dialog } = useBackportActions(view);
  const { chain } = current;
  const here = chain.hops.findIndex(hop => names(hop.pullRequest, detail));
  const own = here < 0 ? null : hopState(current, here);
  return <DetailSection title={titled(named, chain.hops[chain.hops.length - 1].route.repository.repo)} onlyYou tools={<>{choices.map(choice => <WaitButton key={choice.label} variant="ghost" size="sm" className="pull-backport__tool" busy={busy}
    title={choice.label === 'Stop' ? 'Stop the backport here. Pull requests and branches stay.' : undefined} onClick={choice.run}>{choice.label}</WaitButton>)}{plus}</>}>
    {dialog}
    <ol className="pull-backport" aria-label="Repositories on the way">
      {!names(chain.sourcePullRequest, detail) && <Place route={chain.source} pull={chain.sourcePullRequest} icon={pullIcon(chain.sourcePullRequest, chain.sourceMerged)}
        note={chain.sourceMerged ? 'Merged' : chain.sourcePullRequest === null ? 'No pull request yet' : 'Open'}
        onOpen={chain.sourceTaskId === null ? undefined : () => zoomReference({ kind: 'task', workspaceId: chain.source.workspaceId, taskId: chain.sourceTaskId as string })} />}
      {chain.hops.map((hop, index) => {
        if (index === here) return null;
        const { status, note } = hopState(current, index);
        const { executionId, route: { workspaceId } } = hop;
        // Until it has a pull request, the row opens the agent that is copying the commits.
        return <Place key={workspaceId} route={hop.route} pull={hop.pullRequest} note={note} needsYou={status === 'blocked'}
          icon={status === 'blocked' || hop.pullRequest === null ? <StateMark status={status} /> : pullIcon(hop.pullRequest, hop.completed)}
          onOpen={executionId === null ? undefined : () => zoomReference({ kind: 'cherry-pick', workspaceId, executionId })} />;
      })}
    </ol>
    {/* What this pull request itself waits for has no row, and the page does not say it elsewhere. */}
    {own?.status === 'blocked' && <p className="pull-backport__own is-needed">{own.note}</p>}
    {here >= 0 && <Commits detail={detail} conflicts={current.progress[here].conflicts} />}
    {form}
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
  </DetailSection>;
}

/** Another repository on the way, and what happens there. */
function Place({ route, pull, icon, note, needsYou = false, onOpen }: {
  route: BackportChainRouteDto; pull: BackportChainPrDto | null; icon: ReactNode; note: string; needsYou?: boolean; onOpen?: () => void;
}) {
  const open = pull === null ? onOpen : () => zoomReference({ kind: 'pull', repo: `${pull.owner}/${pull.repo}`, number: pull.number, workspaceId: route.workspaceId });
  return <li><LineRow icon={icon} name={`${route.repository.repo}${pull === null ? '' : ` #${pull.number}`}`} says={note} needs={needsYou} onOpen={open} /></li>;
}

function LineRow({ icon, name, says, needs, onOpen }: Line & { name: string; onOpen?: () => void }) {
  return <RowLink onSelect={onOpen} className="pull-details__row is-tall" title={says}><span className="pull-details__state">{icon}</span>
    <span className="pull-details__name">{name}<small className={needs ? 'is-needed' : undefined}>{says}</small></span></RowLink>;
}

const pullIcon = (pull: BackportChainPrDto | null, merged: boolean) => pull === null ? <Clock aria-hidden="true" />
  : <PullRequestStateIcon pullRequest={{ state: merged ? 'merged' : 'open', draft: false }} size={16} />;

function StateMark({ status }: { status: Status }) {
  if (status === 'running') return <WorkStatus status="running" />;
  const Icon = { waiting: Clock, stopped: CircleSlash, blocked: CircleAlert, done: Check }[status];
  return <Icon className={status === 'blocked' ? 'is-needed' : undefined} aria-hidden="true" />;
}

function Commits({ detail, conflicts }: { detail: PullRequestDetailDto; conflicts: number }) {
  const [open, setOpen] = useState(false);
  const commits = pullCommits(detail);
  if (commits.length === 0) return null;
  return <>
    <button type="button" className="pull-details__row pull-backport__commits" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span className="pull-details__state"><GitCommitHorizontal aria-hidden="true" /></span>
      <span className="pull-details__name">{plural(commits.length, 'commit')} in #{detail.number}{conflicts > 0 && `, ${plural(conflicts, 'conflict')} fixed`}</span>
      <ChevronDown className="pull-backport__fold" aria-hidden="true" />
    </button>
    {open && <ol className="pull-backport__list" aria-label={`Commits in #${detail.number}`}>{commits.map(commit => <li key={commit.sha} className="pull-details__row is-tall">
      <span className="pull-details__state">{commit.kind === 'fix' ? <Wrench aria-hidden="true" /> : commit.kind === 'copied' ? <Check aria-hidden="true" /> : <GitCommitHorizontal aria-hidden="true" />}</span>
      <span className="pull-details__name" title={commit.title}>{commit.title}<small>{shortSha(commit.sha)} · {KINDS[commit.kind]}</small></span>
    </li>)}</ol>}
  </>;
}
