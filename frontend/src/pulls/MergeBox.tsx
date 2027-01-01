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
import { Button, Failure, Loading, Spinner, useWaiting } from '@shifting/ui/slate';
import { Check, ChevronDown, CircleAlert, CircleCheck, CircleDashed, CircleSlash, CircleX, Clock3, ExternalLink, FileText, GitMerge,
  ListOrdered, RotateCw } from 'lucide-react';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { clock, plural } from '@shifting/ui/displayText';
import { useListMotion, useStillRows } from '@shifting/ui/lists';
import { relativeTime } from '@shifting/ui/relativeTime';
import { pullRequestAttentionKey } from '../home/attention';
import { recordAttentionAction } from '../home/useAttentionVisit';
import { errorMessage } from '../errorMessage';
import { HostMark } from '../RepoAvatar';
import { say } from '../said';
import type { LocalMergeDto, MergeResultDto, PullRequestDetailDto, PullRequestDto } from '../types';
import { LayerCovered } from '../Zoom';
import type { MergeVerdictDto } from './agent-review/contracts';
import MergeVerdict from './agent-review/MergeVerdict';
import { DetailSection, DetailTool, Verdict } from './DetailSection';
import { likelyWritable } from './keptDetails';
import { sendMerge, useMerges } from './merges';
import { displayActor } from './model';
import type { PullDetailUpdater } from './pullDetail';
import { useProviderName, usePullRequestBridge } from './PullRequestWorkspace';
import CheckLog from './CheckLog';
import MergeQueueRemoval from './MergeQueueRemoval';
import { ConflictFixRow, type ConflictFixTarget } from './ConflictFix';
import '../css/merge-box.css';
import { MAXIMUM_EXCERPT, pullRef, usePointTarget } from '../assistant/pointTargets';

type Activity = PullRequestDetailDto['recentActivity'][number];
type CheckRun = PullRequestDetailDto['checkRuns'][number];

export function isQueued(activity: Activity[]) {
  return activity.reduce((queued, item) => item.eventType === 'added_to_merge_queue'
    ? true
    : item.eventType === 'removed_from_merge_queue'
      ? false
      : queued, false);
}

export function isAutoMergeEnabled(activity: Activity[]) {
  return activity.reduce((enabled, item) => {
    if (['auto_merge_enabled', 'auto_rebase_enabled', 'auto_squash_enabled'].includes(item.eventType)) return true;
    if (['auto_merge_disabled', 'added_to_merge_queue', 'removed_from_merge_queue', 'closed', 'merged', 'convert_to_draft'].includes(item.eventType)) return false;
    return enabled;
  }, false);
}

export function hasMergeConflicts(detail: PullRequestDetailDto | null) {
  return ['dirty', 'conflicting', 'conflicts'].includes(detail?.mergeableState?.toLowerCase() ?? '');
}

export function unresolvedReviewCount(detail: PullRequestDetailDto) {
  return detail.recentActivity.filter(activity =>
    activity.eventType === 'review_thread' && !activity.payload.resolved).length;
}

export function mergeStatus(detail: PullRequestDetailDto) {
  const { failed: failing, cancelled, pending } = checkTotals(detail.checkRuns);
  const checksReported = detail.checkRuns.length > 0;
  return { pending, failing, cancelled, unresolved: unresolvedReviewCount(detail), checksReported,
    checksUnread: !checksReported && detail.unavailableSections.includes('checks') };
}

/** Whether a user can request the direct or queued merge, from the merge box or an Assistant card. */
export function mergeReady(detail: PullRequestDetailDto, mergeQueue: boolean | null | undefined): boolean {
  const action = mergeAction(detail, mergeQueue);
  return !!detail.headSha && (action?.kind === 'merge' || action?.kind === 'when-ready' && action.queue);
}

export function checkJobId(check: CheckRun): number | null {
  return check.source === 'job' && Number.isSafeInteger(check.remoteId) && (check.remoteId ?? 0) > 0 ? check.remoteId : null;
}

type Action =
  | { kind: 'merged' } | { kind: 'queued'; at: string | null } | { kind: 'auto' } | { kind: 'draft' }
  | { kind: 'local'; entry: LocalMergeDto }
  | { kind: 'blocked'; reason: string } | { kind: 'comments'; count: number }
  | { kind: 'loading' } | { kind: 'unavailable' } | { kind: 'when-ready'; queue: boolean } | { kind: 'merge' };

/** The one action the box offers for where the pull request stands; null draws no action row. */
export function mergeAction(detail: PullRequestDetailDto, mergeQueue: boolean | null | undefined, local?: LocalMergeDto | null): Action | null {
  const state = detail.state?.toLowerCase();
  if (state === 'merged') return { kind: 'merged' };
  if (state !== 'open') return null;
  if (isQueued(detail.recentActivity)) {
    return { kind: 'queued', at: detail.recentActivity.filter(item => item.eventType === 'added_to_merge_queue').at(-1)?.timestamp ?? null };
  }
  if (isAutoMergeEnabled(detail.recentActivity)) return { kind: 'auto' };
  if (local && local.state !== 'STOPPED') return { kind: 'local', entry: local };
  if (detail.draft) return { kind: 'draft' };
  if (!detail.viewerCanWrite) return null;
  const { pending, failing, cancelled, unresolved, checksUnread } = mergeStatus(detail);
  if (hasMergeConflicts(detail)) return { kind: 'blocked', reason: 'Resolve conflicts first' };
  if (failing > 0) return { kind: 'blocked', reason: `${failing} check${failing === 1 ? '' : 's'} failing` };
  if (cancelled > 0) return { kind: 'blocked', reason: `${plural(cancelled, 'check')} cancelled` };
  if (unresolved > 0) return { kind: 'comments', count: unresolved };
  if (mergeQueue === undefined) return { kind: 'loading' };
  if (mergeQueue === null) return { kind: 'unavailable' };
  // A merge queue waits for the checks and for GitHub's rules itself; a merge right away does not.
  if (mergeQueue || pending > 0) return { kind: 'when-ready', queue: mergeQueue };
  if (checksUnread) return { kind: 'blocked', reason: CHECKS_UNREAD };
  return detail.mergeableState?.toLowerCase() === 'blocked' ? { kind: 'blocked', reason: 'GitHub blocks merging for now' } : { kind: 'merge' };
}

/** The reviewers whose last word on it is `state`, by name. */
function reviewersWho(detail: PullRequestDetailDto, state: 'APPROVED' | 'CHANGES_REQUESTED'): string {
  return detail.reviewers.filter(reviewer => reviewer.state.toUpperCase() === state).map(reviewer => displayActor(reviewer.login)).join(', ');
}

/** Why it cannot merge now, null while nothing holds it up. Open comments alone wait for an answer; whatever else holds it up is bad news. */
export function mergeHold(detail: PullRequestDetailDto, action: Action | null): { why: string; failed: boolean } | null {
  if (action?.kind === 'blocked') return { why: action.reason, failed: true };
  if (action?.kind !== 'comments') return null;
  const open = plural(action.count, 'unresolved comment'), refused = reviewersWho(detail, 'CHANGES_REQUESTED');
  return refused === '' ? { why: open, failed: false } : { why: `${refused} asked for changes, ${open}`, failed: true };
}

/** The merge button's place while the pull request is read: what the list says it will be, and off. */
export function MergePlace({ pr, quiet = false }: { pr: PullRequestDto; quiet?: boolean }): React.JSX.Element | null {
  if (pr.state?.toLowerCase() !== 'open' || !likelyWritable(pr.repo) && !(pr.draft && pr.origin === 'AUTHORED')) return null;
  if (quiet) return <span className="merge-button is-quiet"><Button variant="ghost" size="icon-sm" type="button" disabled aria-label="Merge"><GitMerge aria-hidden="true" /></Button></span>;
  return <span className="merge-button">{pr.draft ? <>
    <Button variant="outline" size="sm" type="button" disabled>Ready for review</Button>
    <Button variant="outline" size="icon-sm" type="button" disabled aria-label="What merging waits on"><ChevronDown aria-hidden="true" /></Button>
  </> : <Button variant="outline" size="sm" type="button" disabled><GitMerge aria-hidden="true" />Merge<ChevronDown aria-hidden="true" /></Button>}</span>;
}

const CHECKS_UNREAD = 'Checks not loaded yet';
const CHECK_ORDER = ['failing', 'cancelled', 'pending', 'successful', 'skipped', 'neutral'];
/** How long the box says that it merged. */
const MERGED_MS = 1_200;
const stateOf = (detail: PullRequestDetailDto) => detail.state?.toLowerCase();

/**
 * Merging a pull request, wherever it's offered: what its state allows now, the wait for its checks at the host or in Shifting, and each change
 * sent once. The merge box on its page and a chat that mentions it share this.
 */
export function useMerge(current: PullRequestDetailDto, { detail = current, over = false, onRefresh, onQueued, inSight }: {
  /** What still shows once it merged, and that it did, while the box says so. */
  detail?: PullRequestDetailDto;
  over?: boolean;
  onRefresh: () => Promise<unknown>;
  onQueued?: () => void;
  /** Whether the user can see this place: it was not left, and nothing covers it. */
  inSight: RefObject<boolean>;
}) {
  const bridge = usePullRequestBridge();
  const [busy, setBusy] = useState(false);
  // A merge asked for on another page of it, or on this one before it was left and opened again.
  const elsewhere = useMerges().running(current) && !busy;
  const running = busy || elsewhere;
  const [mergeQueue, setMergeQueue] = useState<boolean | null | undefined>(undefined);
  const [local, setLocal] = useState<LocalMergeDto | null>();
  const [localUnavailable, setLocalUnavailable] = useState(false);
  const [modeAttempt, setModeAttempt] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // GitHub's timeline can lag the write, so the button keeps its sent state until the refresh shows the PR queued.
  const [scheduling, setScheduling] = useState<'sending' | 'queued' | 'auto' | null>(null);
  const inFlight = useRef(false);
  const latestRefresh = useRef(onRefresh);
  /** On its way or done, so there is nothing to take back and nothing more to ask Shifting's own queue. */
  const sent = running || over;
  const live = stateOf(detail) === 'open';
  const conflicts = live && hasMergeConflicts(detail);
  const queued = isQueued(detail.recentActivity);
  const autoMerge = !queued && isAutoMergeEnabled(detail.recentActivity);
  const checkLocal = live && !queued && !autoMerge;
  const following = !elsewhere && local != null && local.state !== 'STOPPED';
  const needsMode = checkLocal && !detail.draft && detail.viewerCanWrite && !conflicts && !following;
  const mode = !needsMode || localUnavailable ? null : local === undefined && !elsewhere ? undefined : mergeQueue;
  const action = mergeAction(detail, mode, elsewhere ? null : local);

  useEffect(() => { latestRefresh.current = onRefresh; }, [onRefresh]);
  /** For what shows only once the page was read again. A read that fails is no failure of the change, and the next one brings it. */
  const readAgain = useCallback(() => latestRefresh.current().catch(() => {}), []);

  // Shifting's queue is local to this session. Reopening the PR must also find it once checks pass.
  useEffect(() => {
    if (!checkLocal) { setLocal(undefined); return; }
    if (sent) return;
    let cancelled = false;
    let timer: number;
    const read = async () => {
      try {
        const entry = await bridge.fetchLocalMerge(detail.id);
        if (cancelled) return;
        setLocalUnavailable(false);
        const over = following && (entry === null || entry.state === 'STOPPED');
        const refreshed = over ? readAgain() : null;
        // Shifting has sent it. Until the page has read how that went it still counts as waiting, or the merge would be offered once more.
        if (entry === null) await refreshed;
        if (cancelled) return;
        setLocal(entry);
        if (over || !following) return;
      }
      catch {
        if (cancelled) return;
        setLocalUnavailable(true);
        if (!following) return;
      }
      timer = window.setTimeout(read, 5_000);
    };
    if (following) timer = window.setTimeout(read, 5_000);
    else void read();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [bridge, checkLocal, detail.id, detail.headSha, following, modeAttempt, readAgain, sent]);

  useEffect(() => {
    setMergeQueue(undefined);
    if (!needsMode || !detail.baseRef) return;
    let cancelled = false;
    const baseRef = detail.baseRef;
    // A bridge that throws instead of rejecting reads as unavailable settings, not a broken page.
    void Promise.resolve().then(() => bridge.fetchMergeMode(detail.repo, baseRef))
      .then(mode => { if (!cancelled) setMergeQueue(mode.mergeQueue); })
      .catch(() => { if (!cancelled) setMergeQueue(null); });
    return () => { cancelled = true; };
  }, [bridge, needsMode, detail.repo, detail.number, detail.baseRef, modeAttempt]);
  useEffect(() => { setConfirming(false); setError(null); setScheduling(null); }, [detail.number, detail.headSha]);
  useEffect(() => { if (queued || autoMerge) setScheduling(null); }, [queued, autoMerge]);

  /** Changes the pull request, one change at a time. What went wrong shows in the box, or at the foot of the window where nobody would see it there. */
  const act = async (work: () => Promise<void>, verb = 'change', inBox = true) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
      recordAttentionAction(pullRequestAttentionKey(detail), 'update');
    }
    catch (failure) {
      const why = errorMessage(failure);
      if (inBox) setError(why);
      if (!inBox || !inSight.current) say(`Couldn’t ${verb} #${detail.number}. ${why}`);
    }
    finally { inFlight.current = false; setBusy(false); }
  };
  const merge = (strategy: 'when-ready' | 'default') => act(async () => {
    const { headSha } = detail;
    if (!headSha) throw new Error('Refresh the pull request before merging.');
    if (strategy === 'when-ready') setScheduling('sending');
    let result: MergeResultDto;
    try { result = await sendMerge(detail, () => bridge.mergePr(detail.id, detail.repo, detail.number, strategy, headSha)); }
    catch (failure) { setScheduling(null); throw failure; }
    setLocal(result.localQueued ? { headSha, state: 'WAITING', message: result.message } : null);
    setScheduling(result.queued ? 'queued' : result.autoMergeEnabled ? 'auto' : null);
    if (result.merged) {
      // The host's answer is enough for every page to say so. This one is read again behind it, and nothing waits for that.
      if (!inSight.current) say(`Merged #${detail.number}`);
      void readAgain();
      return;
    }
    if (!result.localQueued && !result.queued && !result.autoMergeEnabled) throw new Error(result.message);
    setConfirming(false);
    if (result.queued) onQueued?.();
    // A local wait makes no remote change. Leave Cancel available without waiting for a GitHub refresh.
    if (!result.localQueued) await readAgain();
  }, 'merge');
  const cancelLocal = (entry: LocalMergeDto) => act(async () => {
    await bridge.cancelLocalMerge(detail.id, entry.headSha);
    setLocal(null);
  });
  const remove = () => act(async () => {
    await bridge.removePrFromMergeQueue(detail.repo, detail.number, autoMerge);
    await readAgain();
  });

  return { action, hold: mergeHold(detail, action), mergeQueue, live, conflicts, queued, autoMerge, checkLocal, busy, running, elsewhere, sent, local, localUnavailable, confirming, setConfirming, error, setError, scheduling,
    readAgain, act, merge, cancelLocal, remove, retryMode: () => setModeAttempt(value => value + 1) };
}

/**
 * The header's button for merging: what it waits on, the conflict files and the merge action, which follows the state, are behind it. It
 * stays mounted while closed, so a merge Shifting waits for is still followed. Null once there is nothing to merge.
 */
export default function MergeButton({ pr, detail: current, quiet = false, onRefresh, onDetailUpdate, conflictFix, mergeVerdict }: {
  pr: PullRequestDto;
  detail: PullRequestDetailDto;
  /** The user's review comes before the merge, so its button is an icon that still tells how it stands. */
  quiet?: boolean;
  onRefresh: () => Promise<unknown>;
  onDetailUpdate: PullDetailUpdater;
  /** Where a request to fix the conflicts goes; without it none is offered. */
  conflictFix?: ConflictFixTarget;
  /** What the agent review says about merging. */
  mergeVerdict?: MergeVerdictDto | null;
}) {
  const bridge = usePullRequestBridge();
  const [open, setOpen] = useState(false);
  // Merged, the box keeps what it showed before and says so over its action, for a moment or until the user goes on. Then it leaves with its button.
  const [merged, setMerged] = useState<{ before: PullRequestDetailDto; leaving: boolean } | null>(null);
  const [seen, setSeen] = useState(current);
  const detail = merged?.before ?? current;
  const root = useRef<HTMLSpanElement>(null);
  const covered = useContext(LayerCovered);
  /** Whether the user can see this page: it was not left, and nothing covers it. */
  const inSight = useRef(false);
  useEffect(() => {
    inSight.current = !covered;
    return () => { inSight.current = false; };
  }, [covered]);
  const { action, hold, mergeQueue, live, conflicts, queued, autoMerge, checkLocal, busy, running, elsewhere, sent, local, localUnavailable, confirming, setConfirming, error, setError, scheduling, readAgain, act,
    merge, cancelLocal, remove, retryMode } = useMerge(current, { detail, over: merged !== null, onRefresh, onQueued: () => setOpen(false), inSight });
  if (seen !== current) {
    setSeen(current);
    if (seen.id !== current.id) setMerged(null);
    // Put away, only the button that was pressed here says so. The queue, auto-merge, another page or somebody else may have done it.
    else if (merged === null && stateOf(seen) === 'open' && stateOf(current) === 'merged') setMerged({ before: seen, leaving: !open && !busy });
  }
  const close = useCallback(() => { setOpen(false); setMerged(now => now && { ...now, leaving: true }); }, []);
  const dismiss = usePopoverDismiss<HTMLElement>(close, true);
  useEffect(() => {
    if (merged === null) return undefined;
    if (!merged.leaving) {
      const timer = window.setTimeout(close, MERGED_MS);
      return () => window.clearTimeout(timer);
    }
    let live = true;
    const going = root.current?.getAnimations({ subtree: true }).filter(each => each instanceof CSSTransition) ?? [];
    void Promise.allSettled(going.map(each => each.finished)).then(() => { if (live) { setMerged(null); setConfirming(false); } });
    return () => { live = false; };
  }, [close, merged, setConfirming]);
  const lastRemoval = live && !queued && !autoMerge ? detail.recentActivity.filter(item => item.eventType === 'removed_from_merge_queue').at(-1) : undefined;

  // Its reason was read once the box is put away.
  useEffect(() => open ? () => setError(null) : undefined, [open, setError]);
  const slow = useWaiting(running && !open);
  /** Takes the question back. The keyboard stays in the box, on the button that asked it. */
  const takeBack = () => { flushSync(() => setConfirming(false)); root.current?.querySelector<HTMLElement>('.merge-box__go')?.focus(); };

  // Its button stands outside the box.
  const markReady = () => act(async () => {
    await bridge.markPrReadyForReview(detail.repo, detail.number);
    onDetailUpdate(detail.repo, detail.number, value => ({ ...value, draft: false }));
    void readAgain();
  }, 'change', false);
  if (action === null || action.kind === 'merged') return null;

  const canMark = detail.viewerCanWrite || pr.origin === 'AUTHORED';
  if (action.kind === 'draft' && !canMark) return null;
  const { pending, failing, cancelled, checksReported, checksUnread } = mergeStatus(detail);
  const [approved, refused] = [reviewersWho(detail, 'APPROVED'), reviewersWho(detail, 'CHANGES_REQUESTED')];
  const base = detail.baseRef ?? 'the base branch';
  // Put away while it is on its way, the box leaves it to its button to say how that goes. What went wrong there comes before comments that wait.
  const news = error !== null && !open && !hold?.failed ? { why: error, failed: true } : hold;
  const toggle = { type: 'button' as const, 'aria-haspopup': 'dialog' as const, 'aria-expanded': open, onClick: () => setOpen(value => !value) };
  const [word, Icon] = action.kind === 'queued' || action.kind === 'local' || scheduling === 'queued' ? ['Queued', ListOrdered] as const
    : action.kind === 'auto' ? ['Auto-merge on', Clock3] as const : ['Merge', GitMerge] as const;
  const sign = slow ? <Spinner size={16} /> : <Icon aria-hidden="true" />;
  const stands = news !== null ? `Merge: ${news.why}` : action.kind === 'draft' ? 'Merge: still a draft' : word;
  const makeReady = <Button variant="outline" size="sm" type="button" pending={busy} title="Mark this draft ready for review on GitHub" onClick={() => { void markReady(); }}>Ready for review</Button>;
  return <span ref={root} className={`merge-button${quiet ? ' is-quiet' : ''}${merged === null ? '' : ' is-merged'}${merged?.leaving === true ? ' is-leaving' : ''}`}>
    {quiet ? <Button {...toggle} variant="ghost" size="icon-sm" done={merged !== null} aria-label={stands} title={stands}>
      {sign}{news !== null && <i className={`task-buttons__mark is-${news.failed ? 'failed' : 'needs-you'}`} aria-hidden="true" />}
    </Button> : action.kind === 'draft' ? <>
      {makeReady}
      <Button {...toggle} variant="outline" size="icon-sm" aria-label="What merging waits on" title="What merging waits on"><ChevronDown aria-hidden="true" /></Button>
    </> : <Button {...toggle} variant="outline" size="sm" done={merged !== null} className={news === null ? undefined : news.failed ? 'is-stuck' : 'is-waiting'} title={news?.why}>
      {news === null ? sign : <CircleAlert aria-hidden="true" />}{word}<ChevronDown aria-hidden="true" />
    </Button>}
  <section ref={open ? dismiss : undefined} className="merge-box slate-menu" data-soft="popover" role="dialog" aria-label="Merge" hidden={!open}>
    <div className="merge-box__row is-static">
      {failing + cancelled > 0 ? <CircleX className="merge-box__mark is-failed" aria-hidden="true" /> : pending > 0 ? <PendingRing className="merge-box__mark" running={detail.checkRuns.some(isRunning)} />
        : checksReported ? <CircleCheck className="merge-box__mark is-passed" aria-hidden="true" /> : checksUnread ? <CircleDashed className="merge-box__mark" aria-hidden="true" />
          : <CircleSlash className="merge-box__mark" aria-hidden="true" />}
      <span>{checksUnread ? CHECKS_UNREAD : !checksReported ? 'No checks reported' : failing > 0 ? `${failing} of ${detail.checkRuns.length} checks failed`
        : cancelled > 0 ? `${cancelled} of ${detail.checkRuns.length} checks cancelled` : pending > 0 ? `${pending} of ${detail.checkRuns.length} checks still running`
        : `${detail.checkRuns.length} check${detail.checkRuns.length === 1 ? '' : 's'} passed`}</span>
    </div>
    <div className="merge-box__row is-static">
      {refused ? <CircleX className="merge-box__mark is-failed" aria-hidden="true" /> : approved ? <CircleCheck className="merge-box__mark is-passed" aria-hidden="true" /> : <CircleDashed className="merge-box__mark" aria-hidden="true" />}
      <span>{refused ? `${refused} asked for changes` : approved ? `Approved by ${approved}` : 'Not approved yet'}</span>
    </div>
    {conflicts
      ? <ConflictFiles key={`${detail.repo}#${detail.number}:${detail.baseRef}:${detail.updatedAt}`} repo={detail.repo} number={detail.number} base={base}
        fix={conflictFix} />
      : <div className="merge-box__row is-static">
        {detail.mergeable === true ? <><CircleCheck className="merge-box__mark is-passed" aria-hidden="true" /><span>No conflicts with {base}</span></>
          : <><CircleDashed className="merge-box__mark" aria-hidden="true" /><span>Not known yet if it conflicts with {base}</span></>}
      </div>}
    {lastRemoval !== undefined && <div className="merge-box__removed">
      <ListOrdered className="merge-box__mark" aria-hidden="true" />
      <div>
        <span>Removed from queue</span>
        <span className="merge-box__quiet">{removalReason(lastRemoval)}{lastRemoval.timestamp === null ? '' : ` · ${clock(lastRemoval.timestamp)}`}</span>
        <MergeQueueRemoval activity={lastRemoval} repo={detail.repo} number={detail.number} />
      </div>
    </div>}
    {mergeVerdict != null && <MergeVerdict verdict={mergeVerdict} />}
    <div className="merge-box__action" onKeyDown={event => {
      if (confirming && !sent && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); takeBack(); }
    }}>
      {action.kind === 'queued' && <>
        <ListOrdered className="merge-box__mark is-link" aria-hidden="true" />
        <span className="merge-box__grow" title={action.at === null ? undefined : `Joined the merge queue at ${clock(action.at)}`}>
          Queued{action.at === null ? '' : ` · ${clock(action.at)}`}</span>
        {detail.viewerCanWrite && <Button variant="outline" size="sm" type="button" className="sh-btn" pending={busy} title="Remove from the merge queue" onClick={() => { void remove(); }}>Remove</Button>}
      </>}
      {action.kind === 'auto' && <>
        <Clock3 className="merge-box__mark is-link" aria-hidden="true" />
        <span className="merge-box__grow" title="Auto-merge is on. GitHub merges when the required checks pass.">Merges when checks pass</span>
        {detail.viewerCanWrite && <Button variant="outline" size="sm" type="button" className="sh-btn" pending={busy} title="Turn off auto-merge" onClick={() => { void remove(); }}>Cancel</Button>}
      </>}
      {action.kind === 'local' && <>
        <Clock3 className="merge-box__mark is-link" aria-hidden="true" />
        <div className="merge-box__local" role="status">
          <span>Queued in Shifting{action.entry.headSha !== detail.headSha && ` for ${action.entry.headSha.slice(0, 8)}`}</span>
          <span className="merge-box__quiet">{localUnavailable ? 'Checking queue status…' : action.entry.message}</span>
        </div>
        <Button variant="outline" size="sm" type="button" className="sh-btn" pending={busy} disabled={action.entry.state === 'SENDING'}
          title="Cancel the merge in Shifting" onClick={() => { void cancelLocal(action.entry); }}>Cancel</Button>
      </>}
      {action.kind === 'draft' && <><span className="merge-box__grow merge-box__quiet">Drafts can't merge</span>{quiet && makeReady}</>}
      {action.kind === 'blocked' && <>
        <Button variant="outline" size="sm" type="button" className="sh-btn" disabled title={action.reason}>{mergeQueueLabel(mergeQueue)}</Button>
        <span className="merge-box__grow merge-box__note">{action.reason}</span>
      </>}
      {action.kind === 'comments' && <>
        <Button variant="outline" size="sm" type="button" className="sh-btn" disabled title="Resolve the review comments first">{mergeQueueLabel(mergeQueue)}</Button>
        <span className="merge-box__grow merge-box__note">{plural(action.count, 'unresolved comment')}</span>
      </>}
      {action.kind === 'loading' && <Loading className="p-0">Checking merge settings…</Loading>}
      {action.kind === 'unavailable' && <Failure line className="flex-1 p-0" title="Couldn’t load merge settings" onRetry={retryMode} />}
      {(action.kind === 'when-ready' || action.kind === 'merge') && (scheduling === 'queued' || scheduling === 'auto'
        ? <Button size="sm" type="button" className="merge-box__go" disabled><Check aria-hidden="true" />{scheduling === 'queued' ? 'Queued' : 'Auto-merge on'}</Button>
        : action.kind === 'when-ready' ? <Button size="sm" type="button" className="merge-box__go" aria-disabled={running || undefined} aria-busy={running || undefined}
          title="Use GitHub auto-merge if available. Otherwise Shifting waits for checks to pass before queuing or rebasing and merging this commit."
          onClick={() => { void merge('when-ready'); }}>
          {scheduling === 'sending' || elsewhere ? <><Spinner size={12} />{action.queue ? 'Enqueuing…' : 'Turning on auto-merge…'}</> : 'Merge when ready'}
        </Button>
          : confirming ? <>
            <div className="merge-box__confirm">Merge #{detail.number} into {base}?</div>
            <Button size="sm" type="button" pending={running} onClick={() => { void merge('default'); }}>Merge</Button>
            {/* Focus starts on Cancel, so a second Enter never merges by accident. */}
            <Button variant="outline" size="sm" type="button" className="sh-btn" autoFocus disabled={sent} onClick={takeBack}>Cancel</Button>
          </> : <Button size="sm" type="button" className="merge-box__go" pending={running} title={`Merge #${detail.number} into ${base}`} onClick={() => setConfirming(true)}><GitMerge aria-hidden="true" />Merge</Button>)}
      {merged !== null && <div className="merge-box__merged" role="status"><GitMerge className="merge-box__mark is-merged" aria-hidden="true" />Merged into {base}</div>}
      {checkLocal && local?.state === 'STOPPED' && local.headSha === detail.headSha && <div role="status" className="merge-box__error">{local.message}</div>}
      {error !== null && <div role="alert" className="merge-box__error">{error}</div>}
    </div>
  </section></span>;
}

/** How many checks show before the rest are asked for. */
const CHECKS_SHOWN = 5;
/** The same from its start to its end. A status has no id, and one name on a commit. */
const checkKey = (check: CheckRun) => `${check.source}:${check.remoteId ?? check.name}`;
const isQuiet = (check: CheckRun) => ['successful', 'skipped', 'neutral'].includes(check.category);

/**
 * The checks beside a pull request: failed and running ones first, each with its log, and a way to run the failed ones again. One that ends goes to
 * its new place once no log is open and the pointer has left.
 */
export function PullChecks({ pr, detail, onRefresh, brief = false, tools, children }: {
  pr: PullRequestDto;
  detail: PullRequestDetailDto;
  onRefresh: () => Promise<unknown>;
  /** Lists only the checks that failed, stopped or still run, with the others counted in one line that opens them. */
  brief?: boolean;
  /** What else can be done about them, after the way to run them again. */
  tools?: ReactNode;
  children?: ReactNode;
}) {
  const bridge = usePullRequestBridge();
  const [all, setAll] = useState(false);
  const [rerun, setRerun] = useState<'sending' | 'requested' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openLogs, setOpenLogs] = useState(0);
  const logOpened = useCallback(() => { setOpenLogs(count => count + 1); return () => setOpenLogs(count => count - 1); }, []);
  const checks = detail.checkRuns;
  const ordered = [...checks].sort((left, right) => CHECK_ORDER.indexOf(left.category) - CHECK_ORDER.indexOf(right.category));
  const list = useRef<HTMLDivElement>(null), view = `${pr.repo}#${pr.number} ${detail.headSha} ${all}`;
  const [{ items }] = useStillRows(list, [{ id: 'checks', items: all ? ordered : ordered.filter(check => !brief || !isQuiet(check)).slice(0, CHECKS_SHOWN) }],
    { keyOf: checkKey, view, hold: openLogs > 0 || (rerun === null ? undefined : false) });
  useListMotion(list, view);
  // A rerun gives its jobs new ids, so it is offered again once the failed jobs it was asked for are gone.
  const failedJobs = checks.flatMap(check => check.category === 'failing' ? checkJobId(check) ?? [] : []).join();
  useEffect(() => { setRerun(null); }, [failedJobs]);
  useEffect(() => { setError(null); }, [detail.number, detail.headSha]);
  if (checks.length === 0) return <DetailSection title="Checks" none={detail.unavailableSections.includes('checks') ? 'Not loaded yet' : 'None reported'} />;
  const { passed, failed, cancelled, pending, skipped } = checkTotals(checks);
  const canRerun = detail.state?.toLowerCase() === 'open' && detail.viewerCanWrite && failedJobs !== '';
  const runAgain = async () => {
    setRerun('sending');
    setError(null);
    try {
      await bridge.rerunFailedPrChecks(pr.repo, pr.number);
      recordAttentionAction(pullRequestAttentionKey(detail), 'update');
      setRerun('requested');
      await onRefresh();
    }
    catch (failure) { setRerun(null); setError(errorMessage(failure)); }
  };
  // One that keeps its place says how it stands now, also when it no longer belongs among the first. Another run of it is another check: the one before
  // stays as it ended for as long as it is held, so a log that is read does not go.
  const shown = items.map(item => checks.find(check => checkKey(check) === checkKey(item)) ?? item);
  const rest = checks.filter(check => !shown.includes(check));
  const quiet = checkTotals(rest);
  // One line says it all once nothing else is left to say.
  const settled = brief && checks.every(isQuiet) && (all || shown.length === 0);
  return <DetailSection title="Checks" count={settled ? undefined : `${passed + skipped}/${checks.length}`}
    tools={(canRerun || tools) && <>{canRerun && <DetailTool label={rerun === 'requested' ? 'Rerun requested' : 'Run the failed checks again'} icon={RotateCw}
      pending={rerun === 'sending'} done={rerun === 'requested'} onClick={() => { void runAgain(); }} />}{tools}</>}>
    {!settled && <div className="pull-details__track" aria-hidden="true">
      {failed + cancelled > 0 && <i className="is-failed" style={{ flex: failed + cancelled }} />}{pending > 0 && <i className="is-pending" style={{ flex: pending }} />}{passed + skipped > 0 && <i style={{ flex: passed + skipped }} />}
    </div>}
    <div ref={list} className="pull-details__checks">{shown.map(check => <CheckRow key={`${pr.repo}#${pr.number}:${checkKey(check)}`} pr={pr} check={check} replaced={!checks.includes(check)} onLogOpen={logOpened} />)}</div>
    {brief && !all && rest.length > 0 && rest.every(isQuiet) ? <button type="button" className="pull-details__row" aria-expanded={false} onClick={() => setAll(true)}>
      {quiet.passed > 0 ? <Verdict passed label="Passed" /> : <CircleSlash className="merge-check__icon" aria-hidden="true" />}
      <span className="pull-details__name">{[quiet.passed > 0 && `${quiet.passed} passed`, quiet.skipped > 0 && `${quiet.skipped} skipped`].filter(Boolean).join(', ')}</span></button>
      : (all ? brief || checks.length > CHECKS_SHOWN : rest.length > 0) && <button type="button" className="pull-details__more" aria-expanded={all} onClick={() => setAll(value => !value)}>{all ? 'Show fewer' : `${rest.length} more`}</button>}
    {children}
    {error !== null && <div role="alert" className="pull-details__error">{error}</div>}
  </DetailSection>;
}

function mergeQueueLabel(mergeQueue: boolean | null | undefined): string {
  return mergeQueue === false ? 'Merge' : 'Merge when ready';
}

export function checkTotals(checks: CheckRun[]) {
  return checks.reduce((totals, check) => {
    if (check.category === 'successful') totals.passed++;
    else if (check.category === 'failing') totals.failed++;
    else if (check.category === 'cancelled') totals.cancelled++;
    else if (check.category === 'pending') totals.pending++;
    else totals.skipped++;
    return totals;
  }, { passed: 0, failed: 0, cancelled: 0, pending: 0, skipped: 0 });
}

function removalReason(activity: Activity): string {
  const reason = activity.payload.mergeQueueRemoval?.reason;
  return reason === 'failed_checks' ? 'Checks failed on the queue branch'
    : reason === 'merge_conflict' ? 'Conflicted with the target branch or another queued change'
      : reason ? `GitHub reason: ${reason.replaceAll('_', ' ')}` : 'Reason unavailable';
}

/** Files that conflict with the base, read from the repository's local clone; null while they load or when they could not be read. */
export function useConflictFiles(repo: string, number: number): { files: string[] | null; error: string | null; retry: () => Promise<void> } {
  const bridge = usePullRequestBridge();
  const [files, setFiles] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reads = useRef(0);
  const read = useCallback(async () => {
    const request = ++reads.current;
    const [value, failure] = await bridge.fetchPrConflicts(repo, number).then(answer => [answer.files, null] as const, reason => [null, errorMessage(reason)] as const);
    if (request !== reads.current) return;
    setFiles(value);
    setError(failure);
  }, [bridge, repo, number]);
  useEffect(() => {
    setFiles(null);
    setError(null);
    void read();
  }, [read]);
  return { files, error, retry: read };
}

/** The files by name, each with its folder; GitHub has no conflict location to jump to. */
export function ConflictFileList({ files, error, retry }: ReturnType<typeof useConflictFiles>) {
  return <div className="merge-box__files">
    {error !== null && <Failure line title="Couldn’t load the files" why={error} onRetry={retry} />}
    {files?.map(path => {
      const cut = path.lastIndexOf('/');
      return <div key={path} className="merge-box__file" title={path}>
        <span className="merge-box__file-name">{path.slice(cut + 1)}</span>
        <span className="merge-box__file-dir"><bdi>{path.slice(0, cut + 1)}</bdi></span>
      </div>;
    })}
  </div>;
}

/** The conflicts as a row of the merge box, listed open as the design asks. */
function ConflictFiles({ repo, number, base, fix }: { repo: string; number: number; base: string; fix?: ConflictFixTarget }) {
  const conflicts = useConflictFiles(repo, number);
  const { files, error } = conflicts;
  const [open, setOpen] = useState(true);
  return <div className="merge-box__conflicts">
    <button type="button" className="merge-box__row" aria-expanded={open} title={files === null ? undefined : `${files.length} files conflict with ${base}`}
      onClick={() => setOpen(value => !value)}>
      <CircleAlert className="merge-box__mark is-failed" aria-hidden="true" /><span className="merge-box__label">Conflicts</span>
      <span className="merge-box__quiet">{files === null ? error === null ? 'Checking…' : '' : `${files.length} file${files.length === 1 ? '' : 's'}`}</span>
      <ChevronDown className="merge-box__chevron" aria-hidden="true" />
    </button>
    {open && <ConflictFileList {...conflicts} />}
    {fix !== undefined && <ConflictFixRow target={fix} repo={repo} number={number} base={base} files={files} />}
  </div>;
}

const WORDS: Record<string, string> = { failing: 'Failed', skipped: 'Skipped', cancelled: 'Cancelled', neutral: 'Neutral' };

function CheckRow({ pr, check, replaced, onLogOpen }: {
  pr: PullRequestDto;
  check: CheckRun;
  /** Another run of it has its place by now. */
  replaced: boolean;
  /** Hears that a log is read here; what it answers says that it no longer is. */
  onLogOpen: () => () => void;
}) {
  const bridge = usePullRequestBridge();
  const provider = useProviderName();
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [log, setLog] = useState<string | null>(null);
  /** Why there is no log, and how the check had ended when it was asked for. */
  const [unread, setUnread] = useState<{ why: string; end: string | null } | null>(null);
  const error = unread?.why ?? null;
  const logId = useId();
  const jobId = checkJobId(check);
  const browserUrl = check.detailsUrl && /^https?:\/\//i.test(check.detailsUrl) ? check.detailsUrl : null;
  const running = isRunning(check);
  /** How and when it ended; null while it runs. */
  const end = check.category === 'pending' ? null : `${check.category} ${check.completedAt}`;
  const [began] = useState(end);
  const word = check.category === 'pending' ? running ? 'Running' : 'Queued' : WORDS[check.category];
  // GitHub stamps started_at when a run is created, so only in_progress has really started.
  const since = running ? check.startedAt : null;
  const took = check.completedAt && check.startedAt ? duration(check.startedAt, check.completedAt) : null;
  const time = took ?? (since && `started ${relativeTime(since)}`);
  const name = check.name ?? 'Check';
  const logLabel = error ? 'Retry log' : expanded && !loading ? 'Hide log' : 'Show log';
  const slow = useWaiting(loading);
  const reads = useRef(0);
  const read = async (at = end) => {
    if (jobId === null) return;
    const request = ++reads.current;
    setLoading(true);
    setUnread(null);
    const answer = await bridge.getPrCheckLog(pr.repo, pr.number, jobId).catch((failure): { text: string; unavailableReason: string | null } => ({ text: '', unavailableReason: errorMessage(failure) }));
    if (request !== reads.current) return;
    setLog(previous => answer.unavailableReason === null ? answer.text : answer.text || previous);
    setUnread(answer.unavailableReason === null ? null : { why: answer.unavailableReason, end: at });
    setLoading(false);
  };
  const toggleLog = () => {
    if (loading) return;
    if (expanded && error === null) { setExpanded(false); return; }
    setExpanded(true);
    if (log === null || error !== null) void read();
  };
  // Without a log there is something to wait for only until the check ends, which one that was run again never does.
  const reading = expanded && (unread === null || !replaced && (unread.end === null || unread.end !== end));
  useEffect(() => reading ? onLogOpen() : undefined, [reading, onLogOpen]);
  // What the log said before is not how the check ended: an open one is read once more at that moment, a closed one when it is opened.
  const latest = useRef({ expanded, read, end });
  useEffect(() => {
    const { expanded, read, end: before } = latest.current;
    if (end === null || end === before) return;
    if (expanded) void read(end);
    else { setLog(null); setUnread(null); }
  }, [end]);
  useEffect(() => { latest.current = { expanded, read, end }; });
  const openBrowser = async () => {
    if (browserUrl === null) return;
    try { await bridge.openInAppBrowser(browserUrl); }
    catch (failure) { setUnread({ why: errorMessage(failure), end }); setExpanded(true); }
  };
  // The bar can point at a failing check, with the end of its log once it is shown.
  const row = useRef<HTMLDivElement>(null);
  usePointTarget(row, check.category !== 'failing' ? null : { kind: 'check', ref: pullRef(pr.repo, pr.number), label: `${name} · failing`,
    excerpt: log === null ? undefined : log.slice(-MAXIMUM_EXCERPT) });
  return <div ref={row} className={`merge-check is-${check.category}${expanded ? ' is-open' : ''}${end !== null && began === null ? ' has-ended' : ''}`} data-row={checkKey(check)}>
    <div className="merge-check__row" title={[name, word ?? 'Passed', time].filter(Boolean).join(' · ')}>
      <CheckIcon category={check.category} running={running} />
      <HostMark gitlab={provider === 'GitLab'} size={18} />
      <span className="merge-check__name">{name}</span>
      {/* The ring says that it runs, so the row adds only how long. Its title has the whole sentence. */}
      {time && <span className="merge-check__time">{took ?? relativeTime(since, { suffix: false })}</span>}
      <span className="merge-check__actions">
        <button type="button" aria-expanded={expanded} aria-controls={logId} disabled={jobId === null} aria-disabled={loading || undefined} aria-busy={loading || undefined}
          title={jobId === null ? 'Inline logs are available for jobs' : logLabel} aria-label={logLabel} onClick={toggleLog}>
          {slow ? <Spinner /> : error ? <RotateCw aria-hidden="true" /> : <FileText aria-hidden="true" />}
        </button>
        <button type="button" disabled={browserUrl === null} title="Open in browser" aria-label="Open in browser" onClick={() => { void openBrowser(); }}>
          <ExternalLink aria-hidden="true" />
        </button>
      </span>
    </div>
    {expanded && <CheckLog id={logId} name={name} how={word ?? 'Passed'} failed={check.category === 'failing'} time={time} loading={loading} error={error} log={log}
      onBrowser={browserUrl === null ? undefined : () => { void openBrowser(); }} onClose={() => setExpanded(false)} />}
  </div>;
}

function CheckIcon({ category, running }: { category: string; running: boolean }): ReactNode {
  if (category === 'failing') return <Verdict passed={false} label="Failed" />;
  if (category === 'pending') return <PendingRing className="merge-check__icon" running={running} />;
  if (category === 'successful') return <Verdict passed label="Passed" />;
  return <CircleSlash className="merge-check__icon" aria-hidden="true" />;
}

function isRunning(check: CheckRun): boolean {
  return check.category === 'pending' && check.status === 'in_progress';
}

/** The ring turns while a check runs and stays still while it is queued, so the row needs no "Running" word. */
function PendingRing({ className, running }: { className: string; running: boolean }): ReactNode {
  const ring = <CircleDashed className={className} aria-hidden="true" />;
  return running ? <span className="merge-box__turn">{ring}</span> : ring;
}

function duration(start: string, end: string): string | null {
  const seconds = Math.round((Date.parse(end) - Date.parse(start)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}
