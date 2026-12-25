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
import { plural } from '@shifting/ui/displayText';
import { Button } from '@shifting/ui/slate';
import { CodeXml } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { joinPages, noteBlock, pullLine, splitPages } from '../agents/pageBlocks';
import { openNextTask } from '../agents/preparedInput';
import { errorMessage } from '../errorMessage';
import type { MoreChoice } from '../home/MoreMenu';
import Toast from '../Toast';
import type { PullRequestDetailDto, PullRequestDto, PullRequestTaskLink } from '../types';
import { findingLines, type AgentReviewDto, type ReviewFindingDto } from './agent-review/contracts';
import { findingReviewText, openFindings } from './agent-review/model';
import { displayActor } from './model';
import { commentExcerpt } from './PrivateThread';
import { displayState } from './PullRequestHeader';
import { usePullRequestBridge } from './PullRequestWorkspace';
import { threadLocation } from './ReviewThreadCard';

/** How much of one finding goes along, and how much a chip holds in all. */
const ONE = 1_200;
const ALL = 12_000;

/** The chip that says how much of `what` is still open, and holds as many of the entries as fit; none without any. */
function openChip(what: string, entries: string[], gap: string): string[] {
  if (entries.length === 0) return [];
  for (let shown = entries.length; ; shown--) {
    const left = entries.length - shown;
    const text = [...entries.slice(0, shown), ...left === 0 ? [] : [`${left} more ${left === 1 ? 'is' : 'are'} open, but not listed here.`]].join(gap);
    // A cut can leave half a character, which no saved message may hold.
    if (text.length <= ALL) return [noteBlock(plural(entries.length, `open ${what}`), text.toWellFormed())];
  }
}

/** A finding in full, as far as it fits: the next task's agent has no tool that opens one. */
function findingEntry(finding: ReviewFindingDto): string {
  const lines = findingLines(finding);
  const head = [lines === null ? 'Whole change' : `${lines.path} ${lines.range}`, finding.severity, finding.title.replace(/\s+/g, ' ').trim()].filter(Boolean).join(' · ');
  const entry = `${head}\n${findingReviewText(finding)}`;
  return entry.length <= ONE ? entry : `${entry.slice(0, ONE - 1).trimEnd()}…`;
}

/** Where an open thread is, and how it begins. The agent reads the rest on the pull request. */
function threadEntry({ payload }: PullRequestDetailDto['recentActivity'][number], placeOnly: boolean): string {
  const place = threadLocation(payload.path, payload.line ?? payload.originalLine, payload.side, payload.line === null ? payload.originalStartLine : payload.startLine);
  const opener = payload.comments.find(comment => comment.inReplyToId === null) ?? payload.comments[0];
  return placeOnly || opener === undefined ? place : `${place} · ${displayActor(opener.actor || 'github')}: ${commentExcerpt(opener.body ?? '')}`;
}

/** What the next task's box opens with: the pull request it goes on from, the open findings of the newest review that has some, and the open threads. */
export function nextTaskText(pr: PullRequestDto, detail: PullRequestDetailDto, reviews: AgentReviewDto[]): string {
  const url = detail.htmlUrl ?? pr.htmlUrl;
  // The address says so also where the page was not told its server.
  const gitLab = url.includes('/-/merge_requests/');
  const findings = [...reviews].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
    .map(review => openFindings(review).filter(finding => finding.state === 'OPEN')).find(open => open.length > 0) ?? [];
  const threads = detail.recentActivity.filter(item => item.eventType === 'review_thread' && !item.payload.resolved);
  const text = [
    pullLine(detail.title ?? pr.title, `${detail.repo}${gitLab ? '!' : '#'}${detail.number}`, displayState(pr, detail) === 'Merged' ? 'merged' : 'closed', url),
    ...openChip('finding', findings.map(findingEntry), '\n\n'),
    // On GitLab a note can be for members only, which the page does not say.
    ...openChip('thread', threads.map(thread => threadEntry(thread, gitLab)), '\n'),
  ].join('\n\n');
  // Others wrote all of this, and a line that does not read as a chip would count as the user's words.
  return joinPages('', splitPages(text).pages);
}

/**
 * Starting the next task from a pull request that is merged or closed. The button stands where Merge stood, on the pull requests the user had
 * a part in; the header's menu offers the same on every one that a workspace watches. Either only opens the new-task box.
 */
export function useNextTask({ pr, detail, workspaceId, mine, developerTask, leave }: {
  pr: PullRequestDto | null;
  detail: PullRequestDetailDto | null;
  workspaceId: string | undefined;
  /** They opened it, or the page knows a task or a review of theirs on it. */
  mine: boolean;
  developerTask: PullRequestTaskLink | null;
  /** Asks before unsaved work on the page is lost. */
  leave: (act: () => void) => void;
}): { button: ReactNode; choices: MoreChoice[]; shown: boolean; toast: ReactNode } {
  const bridge = usePullRequestBridge();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState<string | null>(null);
  const generation = useRef(0);
  const state = pr === null ? null : displayState(pr, detail);
  const repo = (detail ?? pr)?.repo;
  const number = pr?.number;
  const key = workspaceId === undefined || state !== 'Merged' && state !== 'Closed' ? null : `${workspaceId}:${repo}#${number}`;
  // Before the button that `key` draws can be pressed.
  useLayoutEffect(() => {
    const current = ++generation.current;
    setBusy(false);
    setError(null);
    return () => { generation.current = current + 1; };
  }, [key]);
  // The merge ended their review, and the page itself only looks for an open one. Not knowing leaves the menu's choice.
  useEffect(() => {
    if (key === null || mine || workspaceId === undefined || repo === undefined || number === undefined) return;
    let live = true;
    void Promise.resolve().then(() => bridge.listAgentReviews(workspaceId, repo, number)).then(found => { if (live && found.length > 0) setReviewed(key); }, () => {});
    return () => { live = false; };
  }, [bridge, key, mine, number, repo, workspaceId]);

  const start = async () => {
    if (pr === null || detail === null || workspaceId === undefined) return;
    const current = generation.current;
    setBusy(true);
    setError(null);
    try {
      const [ofPull, ofTask] = await Promise.all([bridge.listAgentReviews(workspaceId, detail.repo, detail.number),
        developerTask === null ? null : bridge.findTaskAgentReview(developerTask.workspaceId, developerTask.taskId)]);
      // Another page came up meanwhile, which this must not take away.
      if (current !== generation.current) return;
      openNextTask(workspaceId, nextTaskText(pr, detail, ofTask === null ? ofPull : [...ofPull, ofTask]));
    }
    // Without the findings the box would look as if there were none.
    catch (failure) { if (current === generation.current) setError(errorMessage(failure)); }
    finally { if (current === generation.current) setBusy(false); }
  };
  const label = 'Start the next task';
  const icon = <CodeXml aria-hidden="true" />;
  const run = () => leave(() => { void start(); });
  const shown = key !== null && (mine || reviewed === key);
  return {
    button: shown && <span className="next-task"><Button variant="outline" size="sm" type="button" title="Opens the new-task box with this pull request, its open findings and its open threads"
      pending={busy} disabled={detail === null} onClick={run}>{icon}{label}</Button></span>,
    choices: key === null ? [] : [{ id: 'next', label, icon, hint: '', disabled: busy || detail === null, run }],
    shown,
    toast: error !== null && <Toast text={error} onDismiss={() => setError(null)} />,
  };
}
