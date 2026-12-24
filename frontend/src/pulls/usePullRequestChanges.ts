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

import { usePullRequestBridge } from './PullRequestWorkspace';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DiffCommitDto, DiffFileDto, PullRequestDetailDto } from '../types';
import type { CommitRange } from './PullChanges';
import { errorMessage } from '../errorMessage';

const NO_FILES: DiffFileDto[] = [];
const NO_COMMITS: DiffCommitDto[] = [];
/** Opening a pull request shows what was stored of it, and its newest files right after. Those come in by themselves while nobody has touched the page. */
const OPENING_MS = 10_000;
const DIFF_EVENTS = new Set(['committed', 'head_ref_force_pushed', 'base_ref_force_pushed', 'base_ref_changed']);
const GONE = 'This commit is not available in the published pull request. It may be unpublished or removed by a force push.';

/** Discussion activity changes updatedAt too; only code changes make the files on the page old. */
export function pullRequestDiffRevision(
  detail: Pick<PullRequestDetailDto, 'baseRef' | 'headRef' | 'additions' | 'deletions' | 'changedFiles' | 'recentActivity'> | null,
  fallbackHeadPushedAt?: string | null,
): string | null {
  if (detail === null) return fallbackHeadPushedAt ?? null;
  const events = detail.recentActivity
    .filter(activity => DIFF_EVENTS.has(activity.eventType))
    .map(activity => JSON.stringify([activity.eventType, activity.remoteId, activity.timestamp, activity.payload.commitSha]))
    .sort();
  return JSON.stringify([detail.baseRef, detail.headRef, detail.additions, detail.deletions, detail.changedFiles,
    events.length > 0 ? events : fallbackHeadPushedAt ?? null]);
}

/** What one read gave: the pull request's files, and the commits they are made of. */
interface Snapshot {
  pull: string;
  revision: string | null;
  /** How often the reader had asked for the newest files when it was read. */
  asked: number;
  files: DiffFileDto[];
  commits: DiffCommitDto[];
}

/** Commits by name, so they are the same ones after the history has grown. */
interface Choice {
  pull: string;
  first: string;
  last: string;
  /** Asked for by name, so it is worth saying when the pull request has no such commit. */
  named: boolean;
}

export interface NewerChanges {
  /** How many commits came since the ones on the page. */
  commits: number;
  show: () => void;
}

export interface PullRequestChangesSource {
  files: DiffFileDto[];
  commits: DiffCommitDto[];
  loading: boolean;
  error: string | null;
  /** Names what the files show. Newer files of the same pull request keep the name; other commits that the reader picks get another. */
  view: string;
  commitRange: CommitRange;
  changeCommitRange: (range: CommitRange) => void;
  /** Selects a published commit, or those from it to a later one, including before the PR history has loaded. */
  selectCommit: (sha: string, last?: string) => void;
  /** Told when the reader starts to use the files on the page, from when on newer ones wait. */
  onUse: () => void;
  /** The code has moved on since these files were read. */
  behind: boolean;
  /** Newer files that came by themselves, which wait until the reader asks for them. */
  newer: NewerChanges | null;
  /** Reads the files again and puts them on the page. Answers once they are there, with the reason when they could not be read. */
  refresh: () => Promise<string | null>;
  /** Tries again to read what `error` says could not be read, for the same choice of commits. */
  retry: () => unknown;
  /** A completed detail refresh may have rebuilt a missing default diff without changing its revision. */
  retryFailedRead: () => void;
}

const same = <T,>(left: readonly T[], right: readonly T[], fields: readonly (keyof T)[]) => left.length === right.length
  && left.every((each, index) => fields.every(field => each[field] === right[index][field]));
const sameFiles = (left: readonly DiffFileDto[], right: readonly DiffFileDto[]) => same(left, right, ['filename', 'status', 'patch', 'additions', 'deletions']);
const sameCommits = (left: readonly DiffCommitDto[], right: readonly DiffCommitDto[]) => same(left, right, ['sha', 'parentSha']);

/**
 * Both PR surfaces own the same selection, snapshot reads, and remote comparisons. What is on the page stays there until something takes
 * its place: files the reader asked for do so when they come, and files that changed by themselves wait in `newer`.
 */
export function usePullRequestChanges(
  target: { repo: string; number: number } | null,
  { active = true, revision = null }: { active?: boolean; revision?: string | null } = {},
): PullRequestChangesSource {
  const bridge = usePullRequestBridge();
  const repo = target?.repo ?? null;
  const number = target?.number ?? null;
  const pull = JSON.stringify([repo?.toLowerCase(), number]);
  const [asked, setAsked] = useState(0);
  const [held, setHeld] = useState<Snapshot | null>(null);
  const [newest, setNewest] = useState<Snapshot | null>(null);
  /** Without a stamp the read is tried again, while its reason stays on the page. */
  const [failed, setFailed] = useState<{ pull: string; stamp: string | null; text: string } | null>(null);

  const shown = held?.pull === pull ? held : null;
  const behind = shown !== null && shown.revision !== revision;
  const offered = behind && newest?.pull === pull ? newest : null;
  const stamp = JSON.stringify([pull, revision, asked]);
  const failure = failed?.pull === pull ? failed : null;
  const isCurrent = (read: Snapshot | null) => read !== null && read.revision === revision && read.asked === asked;
  const reading = repo !== null && !isCurrent(shown) && !isCurrent(offered) && failure?.stamp !== stamp;
  // An answer for what was wanted a moment ago is dropped, also before the effect that asked for it is cleaned up.
  const wanted = useRef(stamp);
  wanted.current = stamp;
  const opening = useRef({ pull: '', until: 0 });
  const onUse = useCallback(() => { opening.current.until = 0; }, []);

  useEffect(() => {
    // Showing the tab again draws what is already held; only a new pull request, new code or a refresh is worth another read.
    if (!active || !reading || repo === null || number === null) return;
    let live = true;
    void Promise.all([bridge.fetchPrDiffFiles(repo, number), bridge.fetchPrDiffCommits(repo, number)]).then(([files, commits]) => {
      if (!live || wanted.current !== stamp) return;
      const next: Snapshot = { pull, revision, asked, files, commits };
      setFailed(null);
      const unchanged = shown !== null && sameFiles(shown.files, files);
      if (shown !== null && !unchanged && shown.asked === asked && performance.now() > opening.current.until) {
        setNewest(next);
        return;
      }
      if (opening.current.pull !== pull) opening.current = { pull, until: performance.now() + OPENING_MS };
      // The same files stay the very ones on the page, so nothing there is drawn again.
      setHeld(unchanged ? { ...next, files: shown.files, commits: sameCommits(shown.commits, commits) ? shown.commits : commits } : next);
      setNewest(null);
    }).catch((reason: unknown) => {
      if (!live || wanted.current !== stamp) return;
      setFailed({ pull, stamp, text: errorMessage(reason) });
      // Asked for and not read: whatever comes later came by itself, and waits like the rest.
      if (shown !== null) setHeld({ ...shown, asked });
    });
    return () => { live = false; };
  }, [active, asked, bridge, number, pull, reading, repo, revision, shown, stamp]);

  // Each choice of commits is a view of its own, which the newest files that take its place keep.
  const [choice, setChoice] = useState<Choice | null>(null);
  const [choices, setChoices] = useState(0);
  const commits = shown?.commits ?? NO_COMMITS;
  const chosen = choice?.pull === pull ? choice : null;
  const commitRange = useMemo<CommitRange>(() => {
    if (chosen === null) return null;
    const start = commits.findIndex(commit => commit.sha === chosen.first), end = commits.findIndex(commit => commit.sha === chosen.last);
    return start < 0 || end < start ? null : { start, end };
  }, [chosen, commits]);
  const missing = chosen !== null && chosen.named && shown !== null && commitRange === null;
  const base = commitRange === null ? null : commits[commitRange.start].parentSha;
  const head = commitRange === null ? null : commits[commitRange.end].sha;
  const comparison = commitRange === null ? null : JSON.stringify([pull, base, head]);
  const [compared, setCompared] = useState<{ key: string; files: DiffFileDto[]; error: string | null } | null>(null);
  const comparing = comparison !== null && compared?.key !== comparison;
  useEffect(() => {
    if (!active || !comparing || comparison === null || repo === null || number === null) return;
    if (!base || !head) {
      setCompared({ key: comparison, files: NO_FILES, error: 'This commit range does not have enough Git history to compare.' });
      return;
    }
    let live = true;
    bridge.refreshPrDiffFiles(repo, number, base, head)
      .then(files => { if (live) setCompared({ key: comparison, files, error: null }); })
      .catch((reason: unknown) => { if (live) setCompared({ key: comparison, files: NO_FILES, error: errorMessage(reason) }); });
    return () => { live = false; };
  }, [active, base, bridge, comparing, comparison, head, number, repo]);

  const latest = useRef({ chosen, commits, pull, broken: false, behind });
  latest.current = { chosen, commits, pull, broken: missing || (!comparing && comparison !== null && compared?.error !== null), behind };
  const choose = useCallback((next: Omit<Choice, 'pull'> | null) => {
    const { chosen, pull } = latest.current;
    if (chosen?.first === next?.first && chosen?.last === next?.last) return;
    setChoice(next === null ? null : { ...next, pull });
    setChoices(count => count + 1);
  }, []);
  const changeCommitRange = useCallback((range: CommitRange) => {
    const first = range === null ? undefined : latest.current.commits[range.start], last = range === null ? undefined : latest.current.commits[range.end];
    choose(first === undefined || last === undefined ? null : { first: first.sha, last: last.sha, named: false });
  }, [choose]);
  const selectCommit = useCallback((first: string, last = first) => {
    choose({ first, last, named: true });
    // The commit may be one of the newer ones, so asking for it asks for those as well.
    if (latest.current.behind) setAsked(times => times + 1);
  }, [choose]);

  const answers = useRef<((reason: string | null) => void)[]>([]);
  const refresh = useCallback(() => {
    if (latest.current.broken) choose(null);
    setAsked(times => times + 1);
    return new Promise<string | null>(answer => { answers.current.push(answer); });
  }, [choose]);
  useEffect(() => {
    // A hidden tab reads once it shows, so there is nothing to wait for.
    if (active && reading) return;
    answers.current.splice(0).forEach(answer => answer(failure?.stamp === stamp ? failure.text : null));
  });
  const retry = comparison === null ? refresh : () => setCompared(null);
  const retryFailedRead = useCallback(() => setFailed(now => now === null || now.stamp === null ? now : { ...now, stamp: null }), []);

  const newer = useMemo<NewerChanges | null>(() => offered === null || shown === null ? null : {
    commits: offered.commits.filter(commit => !shown.commits.some(old => old.sha === commit.sha)).length,
    show: () => { setHeld(offered); setNewest(null); setChoice(null); },
  }, [offered, shown]);

  return {
    files: comparison === null ? shown?.files ?? NO_FILES : comparing ? NO_FILES : compared?.files ?? NO_FILES,
    commits,
    loading: active && target !== null && (comparison === null ? shown === null && failure === null : comparing),
    error: comparison !== null ? comparing ? null : compared?.error ?? null : shown === null ? failure?.text ?? null : missing ? GONE : null,
    view: `${pull}:${choices}`,
    commitRange,
    changeCommitRange,
    selectCommit,
    onUse,
    behind,
    newer,
    refresh,
    retry,
    retryFailedRead,
  };
}
