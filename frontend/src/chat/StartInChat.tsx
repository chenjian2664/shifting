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
import { useMemo, useState, useSyncExternalStore } from 'react';
import { CodeXml, Eye } from 'lucide-react';
import { plural } from '@shifting/ui/displayText';
import { Button } from '@shifting/ui/slate';
import type { TaskLaunch } from '../agents/AgentTasksView';
import { useAgentAvailability } from '../agents/availability';
import { itemStartProviders, LaunchFields, launchReady, useLaunchChoice } from '../agents/StartDevelopmentDialog';
import type { FixableComment } from '../agents/taskFix';
import { ConfirmDialog } from '../ConfirmDialog';
import { errorMessage } from '../errorMessage';
import { findRepositoryWorkspace, zoomReference, type GitHubReference } from '../githubReference';
import { keptMap } from '../home/keptMap';
import type { AgentReviewDto } from '../pulls/agent-review/contracts';
import { reviewRunning } from '../pulls/agent-review/model';
import { fixComments } from '../pulls/fixComments';
import StartFixDialog from '../pulls/StartFixDialog';
import { sinceReview } from '../reviews/model';
import { say } from '../said';
import type { PullRequestDetailDto, PullRequestTaskLink, PullTimelineCommentDto, PullTimelinePayloadDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { useChat } from './chatStore';
import { pullName, useShares } from './shares';
import { useShareStart } from './ShareProgress';
import '../css/start-item.css';

type Started = { kind: 'task' | 'review'; id: string; workspaceId: string; at: number };
/** What was started from a chat, by the comments it fixes or the pull request it reviews, so that it's opened from there instead of started twice. */
const started = keptMap('shifting.chat-started', 200, (value): value is Started => {
  const { id, workspaceId, at } = (value ?? {}) as Partial<Started>;
  return typeof id === 'string' && typeof workspaceId === 'string' && typeof at === 'number';
});
const useStarted = (key: string): Started | undefined => useSyncExternalStore(started.subscribe, () => started.get(key), () => undefined);
const keys = new Map<string, string>();

export const same = (one: string | null | undefined, next: string | null | undefined): boolean => one != null && one.toLowerCase() === next?.toLowerCase();
export const isOpen = ({ state }: PullRequestDetailDto): boolean => state?.toLowerCase() === 'open';
export const useYou = (conversation: string | undefined): string | undefined => useChat(({ conversations }) => conversations[conversation ?? '']?.members[0]?.github.login);

const fixable = ({ path, line, originalLine }: PullTimelinePayloadDto, { actor, body, htmlUrl, remoteId }: PullTimelineCommentDto, { href }: GitHubReference): FixableComment =>
  ({ author: actor ?? 'GitHub', body: body ?? '', url: htmlUrl ?? `${href}#discussion_r${remoteId}`, location: path === null ? null : `${path}${(line ?? originalLine) === null ? '' : `:${line ?? originalLine}`}` });

/**
 * Has an agent fix what a reviewer said, right from the chat, for whoever opened the pull request; from then on it leads to the task. `conversation` is
 * the chat it's asked in, where its progress can show.
 */
export function FixInChat({ reference, detail, comments, conversation, label = 'Fix', className }: {
  reference: GitHubReference;
  detail: PullRequestDetailDto;
  comments: { payload: PullTimelinePayloadDto; comment: PullTimelineCommentDto }[];
  conversation: string;
  label?: string;
  /** As the links beside it, where it isn't a button of its own. */
  className?: string;
}) {
  const app = useAgentAvailability();
  const you = useYou(conversation);
  const [asking, setAsking] = useState<{ workspaceId: string; running?: { laneId: string } } | null>(null);
  const { busy, run } = useAsyncAction();
  const key = comments.map(({ comment }) => comment.remoteId).join();
  const here = useStarted(key);
  // One an iPhone asked for has a card, too, whose task runs here.
  const shown = useShares().find(({ source, about }) => source.kind === 'task' && about.kind === 'fix' && comments.every(({ comment }) => about.comments.includes(comment.remoteId ?? 0)));
  const task = here ?? (shown?.source.kind === 'task' ? { id: shown.source.taskId, workspaceId: shown.source.workspaceId } : undefined);
  if (!same(you, detail.author) || task === undefined && !(app.any && isOpen(detail) && comments.some(({ payload }) => !payload.resolved))) return null;
  const { repo, number, headRef } = detail;
  const ask = () => run(async () => {
    try {
      const workspaceId = await findRepositoryWorkspace(repo);
      if (workspaceId === null) throw new Error(`Watch ${repo} to start a task on it.`);
      const found = await window.bridge.findPullRequestTask(workspaceId, repo, number);
      const known = found === null ? null : await window.bridge.getAgentTask(found.taskId, found.workspaceId);
      setAsking({ workspaceId, ...known === null || known.state === 'COMPLETED' ? {} : { running: { laneId: known.laneId } } });
    }
    catch (failure) { say(errorMessage(failure)); }
  });
  const asked = comments.map(({ payload, comment }) => fixable(payload, comment, reference));
  const start = async (workspaceId: string, launch: TaskLaunch): Promise<PullRequestTaskLink | null> => {
    const at = Date.now();
    const target = await fixComments({ workspaceId, repo, number }, asked, keys, launch);
    if (target === 'choose-agent') return null;
    started.set(key, { kind: 'task', id: target.taskId, workspaceId: target.workspaceId, at });
    setAsking(null);
    return target;
  };
  const words = <><CodeXml size={16} aria-hidden="true" />{task === undefined ? label : 'Open task'}</>;
  const press = task === undefined ? () => void ask() : () => zoomReference({ kind: 'task', taskId: task.id, workspaceId: task.workspaceId });
  return <>
    {className === undefined ? <Button type="button" variant="outline" size="sm" pending={busy} onClick={press}>{words}</Button> : <button type="button" className={className} disabled={busy} onClick={press}>{words}</button>}
    {asking !== null && <StartFixDialog workspaceId={asking.workspaceId} running={asking.running} branch={headRef} here={conversation} comments={asked} onStart={launch => start(asking.workspaceId, launch)} onCancel={() => setAsking(null)} />}
  </>;
}

/** What there is to review in a pull request for whoever reads this: all of it, or the commits since they last did. */
export type Reviewable = { again: boolean; commits: number; /** Their agent's review of it, which goes on. */ going?: Started };

/** Null where there's nothing: it's their own, or closed, or they have seen all of it, or read it just now. */
export function useReviewable(reference: GitHubReference, detail: PullRequestDetailDto | null, conversation: string | undefined): Reviewable | null {
  const you = useYou(conversation);
  const pull = pullName(reference).toLowerCase();
  const last = useStarted(pull);
  const reads = useShares().some(({ over, source, about }) => !over && source.kind === 'person' && about.pull.toLowerCase() === pull);
  if (detail === null || you === undefined || same(you, detail.author) || !isOpen(detail) || reads) return null;
  const since = sinceReview(detail.recentActivity, you);
  if (last !== undefined && (since === null || last.at > Date.parse(since.at))) return { again: since !== null, commits: 0, going: last };
  return since !== null && since.commits.length === 0 ? null : { again: since !== null, commits: since?.commits.length ?? 0 };
}

/**
 * Reviews somebody else's pull request from the chat, or what changed in it since your last review: an agent reads it first where one can, and the
 * others can see how far it is. From then on it leads to that review.
 */
export function ReviewInChat({ reference, detail, conversation, again, commits, going, className }: Reviewable & { reference: GitHubReference; detail: PullRequestDetailDto; conversation: string; className: string }) {
  const app = useAgentAvailability();
  const [asking, setAsking] = useState<{ workspaceId: string | null; review: AgentReviewDto | null } | null>(null);
  const { busy, run } = useAsyncAction();
  const { repo, number } = detail;
  const key = pullName(reference).toLowerCase();
  const show = (review: AgentReviewDto) => {
    started.set(key, { kind: 'review', id: review.id, workspaceId: review.workspaceId, at: Date.now() });
    zoomReference({ kind: 'review', workspaceId: review.workspaceId, reviewId: review.id });
  };
  const ask = () => run(async () => {
    try {
      const workspaceId = app.any ? await findRepositoryWorkspace(repo) : null;
      const review = workspaceId === null ? null : await window.bridge.findAgentReview(workspaceId, repo, number);
      if (review !== null && reviewRunning(review)) show(review);
      else setAsking({ workspaceId, review });
    }
    catch (failure) { say(errorMessage(failure)); }
  });
  return <>
    <button type="button" className={className} disabled={busy} onClick={going === undefined ? () => void ask() : () => zoomReference({ kind: 'review', workspaceId: going.workspaceId, reviewId: going.id })}>
      <Eye size={16} aria-hidden="true" />{going !== undefined ? 'Open review' : again ? 'Review again' : 'Review'}</button>
    {asking !== null && <ReviewDialog {...asking} pull={pullName(reference)} detail={detail} commits={commits} again={again} conversation={conversation}
      onStarted={review => started.set(key, { kind: 'review', id: review.id, workspaceId: review.workspaceId, at: Date.now() })} onClose={() => setAsking(null)} />}
  </>;
}

/** Without a workspace there's no agent for it: it opens for the person alone. */
function ReviewDialog({ workspaceId, review: found, pull, detail: { repo, number, author }, commits, again, conversation, onStarted, onClose }: {
  workspaceId: string | null; review: AgentReviewDto | null; pull: string; detail: PullRequestDetailDto; commits: number; again: boolean; conversation: string; onStarted: (review: AgentReviewDto) => void; onClose: () => void;
}) {
  const { settings } = useAgentAvailability();
  // The review it already has keeps its agent, unless another one is picked here.
  const preferred = useMemo(() => {
    if (found !== null) return { laneId: found.task.selectionLaneId ?? found.task.laneId, model: found.task.model ?? '', effort: found.task.effort ?? null };
    const agent = settings?.agents.find(({ type }) => type === 'REVIEW');
    return agent && { laneId: agent.configId, model: agent.model, effort: agent.effort || null };
  }, [found, settings]);
  const choice = useLaunchChoice(workspaceId ?? '', preferred);
  const providers = choice.providers && itemStartProviders(choice.providers, workspaceId ?? '');
  const alone = workspaceId === null;
  const { control, share } = useShareStart({ kind: 'review', pull, again, whom: [author] }, { here: conversation, alone });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    const since = Date.now();
    setPending(true);
    setError(null);
    try {
      if (workspaceId === null) {
        await share({ kind: 'person' }, since);
        zoomReference({ kind: 'pull', repo, number });
      }
      else {
        const { laneId, model, effort } = choice.launch;
        if (found !== null && preferred !== undefined && (preferred.laneId !== laneId || preferred.model !== model || preferred.effort !== effort)) await window.bridge.configureAgentReview(found.id, found.task.version, laneId, model, effort, null);
        // An open review reads what was pushed since it last ran.
        const review = found === null ? await window.bridge.startAgentReview(workspaceId, repo, number, undefined, { laneId, model, effort, serviceTier: null }) : await window.bridge.updateAgentReview(found.id);
        onStarted(review);
        await share({ kind: 'review', reviewId: review.id, workspaceId: review.workspaceId }, since);
      }
      onClose();
    }
    catch (failure) { setError(errorMessage(failure)); setPending(false); }
  };
  return <ConfirmDialog title={again ? `Review what changed in #${number}?` : `Review #${number}?`} confirmLabel="Start review" pending={pending} error={error}
    confirmDisabled={!alone && !launchReady(providers, choice.laneId, choice.model)} onConfirm={() => { void start(); }} onCancel={onClose}>
    <div className="start-item">
      <p>{again && `${plural(commits, 'commit')} since your last review. `}{alone ? 'It opens for you to read. Nothing is posted until you send it.' : 'The agent reads it first, then you decide what to post.'}</p>
      {!alone && <LaunchFields {...choice} providers={providers} fieldClassName="sh-confirm-dialog__choice" />}
    </div>
    {control}
  </ConfirmDialog>;
}
