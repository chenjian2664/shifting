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
import { useContext, useEffect, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { CircleAlert, CircleCheck, GitMerge } from 'lucide-react';
import { plural } from '@shifting/ui/displayText';
import { Button, ChecksRing } from '@shifting/ui/slate';
import { pressedAway } from '@shifting/ui/usePopoverDismiss';
import { openGitHubReference, type GitHubReference } from '../githubReference';
import { pollVisible } from '../ide/pollVisible';
import { checkTotals, mergeStatus, useMerge } from '../pulls/MergeBox';
import { useMerges } from '../pulls/merges';
import { displayActor } from '../pulls/model';
import { codePlace } from '../pulls/ReviewCommentIndex';
import { CHECK_REFRESH_INTERVAL, DETAIL_REFRESH_INTERVAL } from '../pulls/usePullRequestDetail';
import { sinceReview } from '../reviews/model';
import type { PullRequestDetailDto, PullTimelinePayloadDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { LayerCovered } from '../Zoom';
import { readNow, useReads } from './previews';
import { useResolveThread } from './ResolveInChat';
import type { ReviewLine } from './reviewLines';

type Step = { mark: ReactNode; title: string; under?: ReactNode; /** Another way on, before `end`. */ side?: ReactNode; end?: ReactNode };

const NONE: GitHubReference[] = [];

const PASSED = <CircleCheck className="chat-did is-success" />;
const STOPPED = <CircleAlert />;

/** What was pushed after an approval, as nobody approved that. A commit's own date says nothing: whoever writes it picks it. */
function pushedSince({ recentActivity }: PullRequestDetailDto, { who, at }: ReviewLine): string | null {
  const commits = sinceReview(recentActivity.filter(({ eventType, payload }) => eventType !== 'reviewed' || payload.state?.toUpperCase() === 'APPROVED'), who)?.commits.length ?? 0;
  if (commits > 0) return `${plural(commits, 'commit')} since the approval`;
  return recentActivity.some(({ eventType, timestamp }) => eventType === 'head_ref_force_pushed' && Date.parse(timestamp ?? '') > at) ? 'force-pushed since the approval' : null;
}

/**
 * What comes after an approval: how far CI is, and the merge, which can wait for it. Whoever may merge gets the button; everyone else sees how it goes.
 * It leaves once the chat says who merged.
 */
export function MergeNext({ approval, detail: read }: { approval: ReviewLine; detail: PullRequestDetailDto }) {
  const { reference } = approval;
  const detail = useMerges().of(read);
  const root = useRef<HTMLDivElement>(null);
  const inSight = useRef(false);
  const covered = useContext(LayerCovered);
  useEffect(() => {
    inSight.current = !covered;
    return () => { inSight.current = false; };
  }, [covered]);
  const { action, hold, queued, autoMerge, busy, running, local, confirming, setConfirming, error, scheduling, merge, cancelLocal, remove } =
    useMerge(detail, { onRefresh: () => readNow(reference), inSight });
  const { passed, failed, cancelled, pending } = checkTotals(detail.checkRuns);
  const total = passed + failed + cancelled + pending;
  const checking = pending > 0;
  const commented = action?.kind === 'comments';
  /** The one comment it waits for, where that's all that holds it up. */
  const left = commented && action.count === 1 && hold?.failed === false ? detail.recentActivity.find(({ eventType, payload }) => eventType === 'review_thread' && !payload.resolved)?.payload : undefined;
  const resolveThread = useResolveThread();
  const { busy: resolving, error: unresolved, setError: setUnresolved, run } = useAsyncAction();
  // The next step stands on what GitHub says about the merge after it, so this one waits for that, too.
  const resolve = (thread: PullTimelinePayloadDto) => run(async () => {
    await resolveThread(detail, thread, true);
    await readNow(reference).catch(() => undefined);
  });
  const leftId = left?.comments[0]?.remoteId;
  useEffect(() => { setUnresolved(null); }, [leftId, setUnresolved]);
  // Someone else can resolve it, which GitHub doesn't count as news of the pull request.
  useReads(commented ? [reference] : NONE, root, true);
  const open = detail.state?.toLowerCase() === 'open';
  /** The merge was asked for, here or by someone else, and waits for the checks. GitHub's timeline can say so a moment later. */
  const waits = open && (queued || autoMerge || action?.kind === 'local' || scheduling === 'queued' || scheduling === 'auto');

  // Read as often as on its own page, and only while it shows: how far the checks are, and all of it once they are done, as that is when it merges.
  const { owner, repo, number } = reference;
  useEffect(() => {
    if (root.current === null || !open || !checking && !waits) return undefined;
    let whole = 0;
    return pollVisible(async () => {
      const due = Date.now() - whole >= DETAIL_REFRESH_INTERVAL;
      if (!due && !checking) return;
      if (due) whole = Date.now();
      await readNow({ kind: 'pull', owner, repo, number, href: '' }, !due).catch(() => undefined);
    }, CHECK_REFRESH_INTERVAL, root.current);
  }, [owner, repo, number, open, checking, waits]);

  if (!open && action?.kind !== 'merged' || detail.draft || mergeStatus(detail).checksUnread) return null;
  const base = detail.baseRef ?? 'the base branch';
  const checks = plural(total, 'check');
  const far = [total === 0 ? 'No checks reported' : failed > 0 ? `${failed} of ${checks} failed` : cancelled > 0 ? `${cancelled} of ${checks} cancelled` : `${passed} of ${checks}`,
    pushedSince(detail, approval)].filter(Boolean).join(' · ');
  const way = (variant: 'outline' | 'ghost') => <Button type="button" variant={variant} size="sm" onClick={() => void openGitHubReference(reference, { kind: 'pull', detail })}>Open</Button>;
  const show = way('outline');
  // Its buttons stand in one place, one after the other: the second press of a double click is no answer to the next one.
  const press = (work: () => void) => () => { pressedAway(); work(); };
  /** Takes the question back. The keyboard stays here, on the button that asked it. */
  const takeBack = () => { flushSync(() => setConfirming(false)); root.current?.querySelector('button')?.focus(); };
  const step = (): Step => {
    const mark = checking ? <ChecksRing passed={passed} total={total} /> : PASSED;
    if (action?.kind === 'merged') return { mark: <GitMerge className="chat-did is-merged" />, title: `Merged into ${base}` };
    if (failed > 0) return { mark: <CircleAlert className="chat-did is-destructive" />, title: 'CI failed', under: far, end: show };
    if (cancelled > 0) return { mark: STOPPED, title: 'CI was stopped', under: far, end: show };
    if (waits) {
      const stop = action?.kind === 'local' ? () => cancelLocal(action.entry) : detail.viewerCanWrite && (queued || autoMerge) ? remove : null;
      return { mark, title: queued || scheduling === 'queued' ? 'In the merge queue' : checking ? 'Merges when CI passes' : 'CI passed',
        // Then Shifting waits and merges itself, which it can't do once it's closed.
        under: action?.kind === 'local' ? `${far} · Keep Shifting open` : far,
        end: stop && <Button type="button" variant="outline" size="sm" pending={busy} disabled={action?.kind === 'local' && action.entry.state === 'SENDING'} onClick={press(() => void stop())}>Cancel</Button> };
    }
    if (confirming && action?.kind === 'merge') return { mark, title: `Merge #${number} into ${base}?`, under: `${owner}/${repo} · ${far}`, end: <>
      {/* Focus starts on Cancel, so a second Enter never merges by accident. */}
      <Button type="button" variant="outline" size="sm" autoFocus disabled={running} onClick={press(takeBack)}>Cancel</Button>
      <Button type="button" size="sm" pending={running} onClick={press(() => void merge('default'))}>Merge</Button></> };
    if (hold !== null && left !== undefined) return { mark: STOPPED, title: hold.why,
      under: unresolved === null && <>{displayActor(left.comments[0]?.actor ?? 'github')} on <code>{codePlace(left.path, left.line ?? left.originalLine).place}</code></>, side: way('ghost'),
      end: <Button type="button" variant="outline" size="sm" pending={resolving} onClick={press(() => void resolve(left))}><CircleCheck aria-hidden="true" />Resolve</Button> };
    if (hold !== null) return { mark: STOPPED, title: hold.why, under: action?.kind === 'comments' ? `Resolve ${action.count === 1 ? 'it' : 'them'} to merge` : far, end: show };
    return { mark, title: checking ? 'CI is running' : total > 0 ? 'CI passed' : 'Ready to merge', under: far,
      end: action?.kind === 'when-ready' ? <Button type="button" size="sm" pending={running} onClick={press(() => void merge('when-ready'))}
        title="Use GitHub auto-merge if available. Otherwise Shifting waits for the checks to pass and merges then.">Merge when ready</Button>
        : action?.kind === 'merge' && <Button type="button" size="sm" pending={running} title={`Merge #${number} into ${base}`} onClick={press(() => setConfirming(true))}>Merge</Button> };
  };
  const { mark, title, under, side, end } = step();
  // Shifting's own wait can end without a merge, as when a check failed or something was pushed meanwhile.
  const trouble = left !== undefined && unresolved !== null ? `Not resolved. ${unresolved}` : error ?? (local?.state === 'STOPPED' && local.headSha === detail.headSha ? local.message : null);
  return <div ref={root} className="chat-next" role="group" aria-label={`Merging #${number}`} onKeyDown={event => {
    if (!confirming || running || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    takeBack();
  }}>
    <span className="chat-next__mark" aria-hidden="true">{mark}</span>
    <span className="chat-two" role="status"><span>{title}</span>{under && <span className="chat-muted chat-small">{under}</span>}
      {trouble !== null && <span className="chat-error chat-small" role="alert">{trouble}</span>}</span>
    {side}{end}
  </div>;
}
