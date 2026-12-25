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

import { usePullRequestBridge, usePullRequestRoute } from './PullRequestWorkspace';
import { useCallback, useContext, useEffect, useReducer, useRef, useState } from 'react';
import { ZOOM_REFERENCE, type ZoomedReference } from '../githubReference';
import { LayerCovered } from '../Zoom';
import { keepDetail, keptDetail } from './keptDetails';
import { tellMerged, useMerges, withMerge } from './merges';
import { mergePullRequestWriteDetail, type PullDetailUpdater } from './pullDetail';
import { reviewDraftKey } from './reviewDraftUpdates';
import { errorMessage } from '../errorMessage';
import type {
  PullRequestDetailDto,
  PullRequestDto,
  PullRequestDetailRefreshDto,
  PullRequestStatusRefreshDto,
} from '../types';

export const DETAIL_REFRESH_INTERVAL = 60_000;
export const CHECK_REFRESH_INTERVAL = 30_000;
/** How long the window must stay hidden before showing it again re-reads the whole discussion, as opening the pull request does. */
export const REOPEN_AFTER_HIDDEN = 10 * 60_000;
/** How long after the last discussion read a window focus asks again, so switching apps back and forth reads at most this often. */
export const FOCUS_REFRESH_GAP = 10_000;

/**
 * Whether showing the window again counts as opening the pull request. An open re-reads every discussion source
 * and its GraphQL thread state, so a quick switch away and back only asks for what changed.
 */
export function reopensAfterHidden(hiddenAt: number | null, now = Date.now()): boolean {
  return hiddenAt === null || now - hiddenAt >= REOPEN_AFTER_HIDDEN;
}

export function mergePullRequestDetailStatus<T>(
  current: T,
  status: PullRequestStatusRefreshDto,
): T & PullRequestStatusRefreshDto {
  return { ...current, ...status };
}

/**
 * How long to wait before the next detail refresh.
 *
 * GitHub answers a spent rate limit with the reset instant, so a refused poll waits for the
 * window to reopen instead of repeating rejected requests.
 */
export function pullRequestDetailRefreshDelay(failure: unknown, now = Date.now()): number {
  const resetAt = gitHubRetryAt(failure);
  return resetAt === null
    ? DETAIL_REFRESH_INTERVAL
    : Math.max(DETAIL_REFRESH_INTERVAL, resetAt - now + 1_000);
}

/** When GitHub accepts requests again after refusing this one for its rate limit; null for any other failure. */
export function gitHubRetryAt(failure: unknown): number | null {
  const match = errorMessage(failure).match(/GitHub \S+ API rate limit reached; retry after (\S+)/);
  const resetAt = match ? Date.parse(match[1]) : Number.NaN;
  return Number.isNaN(resetAt) ? null : resetAt;
}

/** Addresses one pull request the way the provider does, so a late response can be matched to its row. */
interface PullRequestTarget {
  repo: string;
  number: number;
}

function pullRequestKey(target: PullRequestTarget | null): string | null {
  return target === null ? null : `${target.repo.toLowerCase()}#${target.number}`;
}

function reviewerKey(logins: string[]): string {
  return JSON.stringify(logins.map(login => login.toLowerCase()).sort());
}

export interface PullRequestDetailSource {
  /** The detail for the requested pull request, or null while it is unread. */
  detail: PullRequestDetailDto | null;
  loading: boolean;
  /** Why there is nothing to show. A refresh answers for itself. */
  error: string | null;
  /** Rebuilds the whole snapshot from the provider — what a refresh control calls. Answers null, or why it could not be read. */
  refresh: () => Promise<string | null>;
  update: PullDetailUpdater;
  replace: (detail: PullRequestDetailDto) => void;
}

interface PullRequestDetailOptions {
  /** Skips the read entirely while the surface showing it is hidden. */
  active?: boolean;
  /** Told when a whole new detail lands, so a list row or an open diff can follow it. */
  onDetail?: (detail: PullRequestDetailDto) => void;
  /** Told when only the check/merge status moved, which a status refresh reports without a timeline. */
  onStatus?: (status: PullRequestStatusRefreshDto) => void;
}

/** What memory has of it at once, then the stored detail, with independent discussion and pending-CI refresh cadences. */
export function usePullRequestDetail(
  target: PullRequestTarget | null,
  { active = true, onDetail, onStatus }: PullRequestDetailOptions = {},
): PullRequestDetailSource {
  const bridge = usePullRequestBridge();
  // The larger PR can edit the same request while this pane stays mounted underneath it.
  const covered = useContext(LayerCovered);
  const repo = target?.repo ?? null;
  const number = target?.number ?? null;
  const key = pullRequestKey(target);
  // The same number can be another pull request on another server.
  const route = usePullRequestRoute(), place = reviewDraftKey(route, repo, number);
  const currentPlace = useRef(place);
  currentPlace.current = place;
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<{ place: string; why: string } | null>(null);
  const [, redraw] = useReducer((times: number) => times + 1, 0);
  // Memory lets go of a pull request after a while, and a page that shows it does not. It is never drawn under another one.
  const own = useRef<{ place: string; detail: PullRequestDetailDto } | null>(null);
  /** The detail as last read or changed, here or on another page of it, so every merge builds on current data without waiting for a render. */
  const latest = useCallback(() => {
    const kept = keptDetail(place);
    if (kept !== null && currentPlace.current === place) own.current = { place, detail: kept.detail };
    if (kept !== null || own.current?.place !== place) return kept?.detail ?? null;
    return own.current.detail = withMerge(own.current.detail);
  }, [place]);
  useMerges();
  /** The pull request the backend was last told is open here. */
  const opened = useRef<string | null>(null);
  const refreshInFlight = useRef<Promise<unknown> | null>(null);
  // Effects read the callbacks through a ref so a caller passing inline arrows cannot restart the
  // poll on every render.
  const listeners = useRef({ onDetail, onStatus });
  listeners.current = { onDetail, onStatus };

  const show = useCallback((value: PullRequestDetailDto, edited = false) => {
    keepDetail(place, value, edited);
    // The list can still have the name of its repository from before that moved. Once it has the new one, the page finds itself under it and stays.
    if (value.repo.toLowerCase() !== repo?.toLowerCase()) keepDetail(reviewDraftKey(route, value.repo, value.number), value, edited);
    redraw();
  }, [place, repo, route]);
  // A response that left before a local edit is dropped rather than allowed to revert it. One that comes after the reader has moved on is there
  // when they return. The number alone says that it is the one asked for: a repository that moved answers under its new name, and its numbers stay.
  const edits = useCallback(() => keptDetail(place)?.edits ?? 0, [place]);
  const apply = useCallback((value: PullRequestDetailDto, editsBefore = edits()) => {
    if (value.number !== number || editsBefore !== edits()) return;
    // A merge is final, so an answer that does not know of it yet is an old one.
    if (latest()?.state === 'merged' && value.state !== 'merged') return;
    if (value.state === 'merged') tellMerged(value, value.mergedAt);
    show(value);
    if (currentPlace.current !== place) return;
    setFailed(null);
    setLoading(false);
    listeners.current.onDetail?.(value);
  }, [edits, latest, number, place, show]);

  useEffect(() => {
    if (repo === null || number === null || !active || covered) return;
    // Hiding the surface stops the polling but keeps the last read, so coming back to it asks only for news.
    const again = opened.current === place && latest() !== null;
    opened.current = place;
    let cancelled = false;
    let refreshTimer: number | undefined;
    let polling = false;
    let ready = false;
    let refreshRequested = true;
    let refreshOnOpen = true;
    let hiddenAt: number | null = null;
    let lastDetailRefresh = 0;
    let detailAskedAt = 0;
    let retryAt = 0;
    let observedActivity: string | undefined;
    let observedReviewers: string | undefined;
    setFailed(null);
    setLoading(latest() === null);

    const clearTimer = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = undefined;
    };
    const schedule = (delay: number) => {
      if (cancelled || !ready || document.hidden || polling || refreshTimer !== undefined) return;
      refreshTimer = window.setTimeout((): void => {
        refreshTimer = undefined;
        void poll();
      }, Math.max(delay, retryAt - Date.now()));
    };

    const poll = async (): Promise<void> => {
      polling = true;
      let request: Promise<PullRequestDetailRefreshDto> | null = null;
      let opening = false;
      try {
        while (refreshInFlight.current !== null) {
          await refreshInFlight.current.then((): undefined => undefined, (): undefined => undefined);
        }
        if (cancelled || document.hidden) return;
        opening = refreshOnOpen;
        refreshOnOpen = false;
        const checksOnly = !opening && !refreshRequested && Date.now() - lastDetailRefresh < DETAIL_REFRESH_INTERVAL;
        if (!checksOnly) {
          refreshRequested = false;
          detailAskedAt = Date.now();
        }
        const editsBefore = edits();
        request = bridge.refreshPullRequestDetailByRef(repo, number, checksOnly, opening);
        refreshInFlight.current = request;
        const value = await request;
        if (cancelled) return;
        if (!checksOnly) lastDetailRefresh = Date.now();
        const current = latest();
        if (value.full) {
          apply(value.detail, editsBefore);
        }
        else if (current !== null && editsBefore === edits()) {
          show(mergePullRequestDetailStatus(current, value.status));
          listeners.current.onStatus?.(value.status);
        }
        retryAt = 0;
      }
      catch (failure) {
        refreshOnOpen ||= opening;
        retryAt = Date.now() + pullRequestDetailRefreshDelay(failure);
        // Nobody asked for this poll and the next one retries, so a failure is only worth showing
        // when there is no detail on screen. A refresh the reader asks for still answers with it.
        if (!cancelled && latest() === null) {
          setFailed({ place, why: errorMessage(failure) });
          setLoading(false);
        }
      }
      finally {
        if (refreshInFlight.current === request) refreshInFlight.current = null;
        polling = false;
        schedule(refreshRequested ? 0 : latest()?.ciStatus === 'PENDING' ? CHECK_REFRESH_INTERVAL : DETAIL_REFRESH_INTERVAL);
      }
    };

    const resume = () => {
      clearTimer();
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      refreshRequested = true;
      refreshOnOpen ||= reopensAfterHidden(hiddenAt);
      hiddenAt = null;
      schedule(0);
    };
    // Switching back from an app that covered only part of the window never hides the page, so without this a merge
    // made there would wait for the next timer. Only a full read carries the pull request's state.
    const focused = () => {
      if (document.hidden || Date.now() - detailAskedAt < FOCUS_REFRESH_GAP) return;
      refreshRequested = true;
      clearTimer();
      schedule(0);
    };
    const changed = (event: Event) => {
      const current = latest();
      if (current === null) return;
      const row = (event as CustomEvent<PullRequestDto[] | undefined>).detail?.find(value => value.id === current.id);
      if (row === undefined) return;
      const version = JSON.stringify([row.updatedAt, row.activityAt, row.ciStatus, row.headPushedAt, row.reviewDecision, row.commentCount]);
      const newer = observedActivity !== undefined ? observedActivity !== version
        : Date.parse(row.updatedAt) > Date.parse(current.updatedAt ?? '') || row.ciStatus !== current.ciStatus;
      const reviewers = reviewerKey(row.requestedReviewers);
      const previousReviewers = observedReviewers ?? reviewerKey(current.reviewers
        .filter(reviewer => reviewer.state.toUpperCase() === 'PENDING')
        .map(reviewer => reviewer.login));
      const reviewersChanged = reviewers !== previousReviewers;
      observedActivity = version;
      observedReviewers = reviewers;
      if (!newer && !reviewersChanged) return;
      // A normal poll can return only checks when another view has already fetched the new reviewers.
      refreshOnOpen ||= reviewersChanged;
      refreshRequested = true;
      clearTimer();
      schedule(0);
    };
    const reopened = (event: Event) => {
      const reference = (event as CustomEvent<ZoomedReference>).detail;
      if (reference.kind !== 'pull' || pullRequestKey(reference) !== key) return;
      // Zooming to the pull request again opens it, however recently it was read.
      refreshOnOpen = true;
      resume();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', focused);
    window.addEventListener('shifting:pr-attention-updated', changed);
    window.addEventListener(ZOOM_REFERENCE, reopened);

    // Backend group freshness makes the initial conditional refresh cheap when the cache is current.
    (again
      ? Promise.resolve()
      : bridge.fetchPullRequestDetailByRef(repo, number)
        // What memory shows stays until the poll below brings the news. This read then only told the backend that it was opened.
        .then(value => { if (latest() === null) apply(value); })
        // The poll below asks once more at once, and says why when that fails too.
        .catch(() => {}))
      .finally(() => {
        if (cancelled) return;
        ready = true;
        schedule(0);
      });

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', focused);
      window.removeEventListener('shifting:pr-attention-updated', changed);
      window.removeEventListener(ZOOM_REFERENCE, reopened);
      clearTimer();
    };
  }, [active, apply, bridge, covered, edits, key, latest, number, place, repo, show]);

  const refresh = useCallback(async (): Promise<string | null> => {
    if (repo === null || number === null || place !== currentPlace.current) return null;
    while (refreshInFlight.current !== null) {
      await refreshInFlight.current.then((): undefined => undefined, (): undefined => undefined);
    }
    if (place !== currentPlace.current) return null;
    setLoading(true);
    const editsBefore = edits();
    const request = bridge.refreshAllPullRequestDetailByRef(repo, number);
    refreshInFlight.current = request;
    try {
      apply(await request, editsBefore);
      return null;
    }
    catch (failure) {
      const why = errorMessage(failure);
      setFailed({ place, why });
      return why;
    }
    finally {
      if (refreshInFlight.current === request) refreshInFlight.current = null;
      if (place === currentPlace.current) setLoading(false);
    }
  }, [apply, bridge, edits, number, place, repo]);

  const update = useCallback<PullDetailUpdater>((updatedRepo, updatedNumber, change) => {
    const current = latest();
    // Its row may still name the repository as it was before that moved.
    if (current === null || current.number !== updatedNumber
      || ![current.repo, repo].some(name => name?.toLowerCase() === updatedRepo.toLowerCase())) return;
    show(change(current), true);
  }, [latest, repo, show]);

  // A write returns the pull request as the provider now has it, which does not carry the reactions,
  // label edits and thread resolutions this session applied locally. Merging keeps them.
  const replace = useCallback((value: PullRequestDetailDto) => {
    const current = latest();
    // The row's id stays when its repository moves.
    if (current === null ? pullRequestKey(value) !== key : current.id !== value.id) return;
    show(current === null ? value : mergePullRequestWriteDetail(current, value), true);
  }, [key, latest, show]);

  const detail = latest();
  return { detail, loading, error: detail === null && failed?.place === place ? failed.why : null, refresh, update, replace };
}
