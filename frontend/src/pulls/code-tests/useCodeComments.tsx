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
import { NOTHING_PASTED } from '../../agents/usePasted';
import { usePullRequestBridge } from '../PullRequestWorkspace';
import { findingInResults } from '../agent-review/model';
import { useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { useReviewDraft, type PendingReviewCommentChange } from '../ReviewDrafts';
import type { InlineReviewCommentDto, PullRequestDetailDto, PullRequestViewer } from '../../types';
import type { AgentReviewDto, ReviewFindingDto } from '../agent-review/contracts';
import ReviewFindingCard, { type FindingActions } from '../agent-review/ReviewFindingCard';
import { useFindingActions } from '../agent-review/useFindingActions';
import {
  PendingReviewCard,
  PLACEHOLDER_REVIEW,
  ReviewLineComposer,
  sendLineComment,
  type DiffAgentComment,
  type ReviewThreads,
} from '../PullChanges';
import { ReviewThread, writeBehind } from '../PullOverview';
import { threadKey } from '../diffComments';
import { useOutgoingThreads } from '../outgoing';
import { captureReviewCodeLines } from '../reviewCommentDiff';
import { errorMessage } from '../../errorMessage';
import { inlineReviewComment, NO_RANGE_SELECTION, rangeHeading, rangeSelectionReducer } from '../lineRangeSelection';
import LocalReviewThreadCard, { localReviewMatchesRevision } from '../local-review/LocalReviewThreadCard';
import type { LocalReviewThreads } from '../local-review/types';
import { findingOnLines, githubCommentBlocker } from './codeModel';

export type LineCard = { key: string; line: number };
export type CommentGesture =
  | { type: 'start'; line: number; extend: boolean }
  | { type: 'drag'; line: number }
  | { type: 'finish' }
  | { type: 'cancel' };

/** What the pull-request screen shares with Tears of time so comments land in the same review as on Changes. */
export type CodeCommentsOptions = {
  repo: string;
  number: number;
  workspaceId?: string;
  accountId?: number;
  canReview: boolean;
  viewer: PullRequestViewer | null;
  pending: InlineReviewCommentDto[];
  onPendingChange: PendingReviewCommentChange;
  threads: ReviewThreads;
  onDetailChange: (detail: PullRequestDetailDto) => void;
  localReview: LocalReviewThreads;
  /** Present only while the Agent review is open. */
  onAskAgent?: (comment: DiffAgentComment) => Promise<void>;
  /** Shows a finding in Summary, as its card's link does on Changes. */
  onOpenFindingInReview?: (findingId: string) => void;
};

/** The Agent review whose findings the file shows, with how a finding action reports the updated review. */
export type CodeFindings = {
  review: AgentReviewDto;
  onReviewChange: (review: AgentReviewDto) => void;
};

export type CommentContext = {
  path: string;
  /** The text on screen, draft or saved. */
  text: string;
  prPatch: string | null;
  draft: boolean;
  uncommitted: boolean;
  /** The displayed file's committed revision, independent of the last agent review. */
  sourceHead: string | null;
  /** The pull request head, where the provider places threads and publishes comments. */
  observedHead: string | null;
  /** Why the agent cannot take a question now (a run or recovery holds the working copy), or null. */
  askBlocked: string | null;
};

type FindingCardProps = {
  review: AgentReviewDto;
  finding: ReviewFindingDto;
  viewer: PullRequestViewer | null;
  actions: FindingActions;
  busy: boolean;
  error: string | null;
};

function FindingCard({ review, finding, viewer, actions, busy, error }: FindingCardProps) {
  return (
    <>
      <ReviewFindingCard review={review} finding={finding} viewerLogin={viewer?.login ?? ''} viewerAvatarUrl={viewer?.avatarUrl ?? null}
        place="inline" actions={actions} busy={busy} />
      {error !== null && <div className="agr-error" role="alert">{error}</div>}
    </>
  );
}

/**
 * Review comments in the whole-file view, sharing Changes' composer, pending list and discussion cards. A posted
 * comment anchors only to the current pull request's diff lines; Send to agent takes any line.
 */
export function useCodeComments(options: CodeCommentsOptions | undefined, context: CommentContext | null, findings?: CodeFindings, findingOverride?: ReturnType<typeof useFindingActions>) {
  const bridge = usePullRequestBridge();
  const [range, setRange] = useReviewDraft('codeComment:range', NO_RANGE_SELECTION);
  const dispatchRange = (action: Parameters<typeof rangeSelectionReducer>[1]) => setRange(current => rangeSelectionReducer(current, action));
  const [rangePath, setRangePath] = useReviewDraft<string | null>('codeComment:path', null);
  const [body, setBody] = useReviewDraft('codeComment:body', '');
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // Words that come back to the box keep their key, so sent again they are never a second comment.
  const [commentKey, setCommentKey] = useReviewDraft<string | null>('codeComment:key', null);
  // The box keeps what was pasted into it beside its words, and it goes with them.
  const [, setPasted] = useReviewDraft('codeComment:pasted', NOTHING_PASTED);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  // One action state for every finding card, as on Changes, so two cards cannot race the same review draft version.
  const defaultFindingActions = useFindingActions({
    review: findings?.review ?? PLACEHOLDER_REVIEW,
    onReviewChange: findings?.onReviewChange ?? (() => {}),
    onNavigate: finding => options?.onOpenFindingInReview?.(finding.id),
  });

  const findingActions = findingOverride ?? defaultFindingActions;
  const threads = useOutgoingThreads(options?.threads, path => path === context?.path ? context.prPatch : null);

  if (options === undefined || context === null) return { onComment: undefined, commentRange: null, cards: [] as LineCard[], renderCard: undefined, unplaced: null };
  const { path, text } = context;
  const lines = text.split('\n');
  const clean = !context.draft && !context.uncommitted && context.sourceHead !== null;
  const atHead = context.sourceHead !== null && context.sourceHead === context.observedHead;
  const lastRun = findings?.review.runs.at(-1);
  const committedPatch = atHead && !(lastRun !== undefined && lastRun.headSha === context.sourceHead && lastRun.worktreeTreeSha !== null);
  const active = rangePath === path ? range.selection : null;
  const selecting = range.anchor !== null;

  /** Puts the box away. Once its words were `sent`, what was written since stays, at its lines. */
  const close = (sent?: string) => {
    let later = false;
    setBody(current => {
      later = sent !== undefined && current !== sent;
      return later ? current : '';
    });
    if (later) return;
    dispatchRange({ type: 'clear' });
    setPreview(false);
    setError(null);
    setCommentKey(null);
    setPasted(NOTHING_PASTED);
  };

  const onComment = options.canReview || options.onAskAgent !== undefined
    ? (gesture: CommentGesture) => {
      if (gesture.type === 'finish') dispatchRange({ type: 'finish' });
      else if (gesture.type === 'cancel') dispatchRange({ type: 'clear' });
      else if (gesture.type === 'drag') dispatchRange({ type: 'drag', oldLine: null, newLine: gesture.line });
      else if (!sending) {
        setError(null);
        setRangePath(path);
        // A range only extends within the file it was started in.
        dispatchRange({ type: 'start', side: 'RIGHT', line: gesture.line, extend: gesture.extend && rangePath === path,
          oldLine: null, newLine: gesture.line });
      }
    }
    : undefined;

  const matchingPatchLines = (item: InlineReviewCommentDto) =>
    item.replyToCommentId == null && item.side === 'RIGHT' && item.commitId === context.sourceHead && committedPatch
      ? captureReviewCodeLines(context.prPatch, item) : [];

  const comment = (commitId: string | null, captureCode = false, words = body): InlineReviewCommentDto | null => {
    if (active === null) return null;
    const value = inlineReviewComment(path, words, active, commitId);
    if (value === null || !captureCode || !clean) return value;
    const codeLines = matchingPatchLines(value);
    return codeLines.length > 0 && codeLines.every(line => lines[line.lineNumber - 1]?.replace(/\r$/, '') === line.text)
      ? { ...value, codeLines } : value;
  };

  const blocker = active === null ? null : githubCommentBlocker({
    prPatch: context.prPatch,
    start: active.start,
    end: active.end,
    draft: context.draft,
    uncommitted: context.uncommitted,
    atPrHead: atHead,
  });
  const askReason = context.askBlocked ?? (context.draft ? 'Save or revert your edits to send them to the agent' : null);

  const threadsHere = (threads?.activities ?? []).filter(activity => activity.eventType === 'review_thread' && activity.payload.path === path);
  const threadRoots = new Set(threadsHere.map(activity => (
    activity.payload.comments.find(comment => comment.inReplyToId === null) ?? activity.payload.comments[0]
  )?.remoteId));
  const sentKeys = new Set(threadsHere.flatMap(({ outgoing }) => outgoing?.to.kind === 'line' ? [outgoing.to.key] : []));
  const pendingHere = options.pending.filter(item => item.path === path && (item.replyToCommentId == null || !threadRoots.has(item.replyToCommentId))
    && (item.draftItemId === undefined || !sentKeys.has(item.draftItemId)));
  const placedPending = clean ? pendingHere.filter(item =>
    item.replyToCommentId == null && item.side === 'RIGHT' && item.commitId === context.sourceHead && item.line <= lines.length) : [];
  const placedThreads = clean && atHead
    ? threadsHere.filter(activity => !activity.payload.outdated && activity.payload.side === 'RIGHT' && activity.payload.line !== null)
    : [];
  const localHere = options.localReview.threads.filter(thread => thread.path === path);
  const placedLocal = clean
    ? localHere.filter(thread => localReviewMatchesRevision(thread, undefined, context.sourceHead ?? undefined)
      && lines.slice((thread.startLine ?? thread.line) - 1, thread.line).join('\n') === thread.code)
    : [];

  // A mapped line still needs semantic reassessment before an outdated finding returns to file views.
  const findingsHere = findings?.review.findings.filter(finding => findingInResults(findings.review, finding) && finding.path === path && finding.state !== 'WITHDRAWN' && !finding.outdated) ?? [];
  const placedFindings = findingsHere.filter(finding => findingOnLines(finding, clean, context.sourceHead, lines));
  const findingCard = (finding: ReviewFindingDto) => findings === undefined ? null : (
    <FindingCard review={findings.review} finding={finding} viewer={options.viewer} busy={findingActions.busy} error={findingActions.error}
      actions={options.onOpenFindingInReview === undefined ? { ...findingActions.actions, onNavigate: undefined } : findingActions.actions} />
  );
  const pendingCard = (item: InlineReviewCommentDto, inline: boolean) => {
    const start = item.startLine ?? item.line;
    // Older drafts without a quote can still use a matching committed patch.
    const codeLines = inline ? undefined : item.codeLines?.length ? item.codeLines : matchingPatchLines(item);
    return <PendingReviewCard comment={item} viewer={options.viewer} repository={options.repo} showLocation={!inline}
      codeLines={codeLines} suggestion={inline ? { startLine: start, lines: lines.slice(start - 1, item.line) } : undefined}
      onChange={options.onPendingChange} />;
  };

  const cards: LineCard[] = [
    ...placedFindings.map(finding => ({ key: `finding:${finding.id}`, line: finding.endLine })),
    ...placedThreads.map(activity => ({ key: threadKey(activity), line: activity.payload.line ?? 0 })),
    ...placedLocal.map(thread => ({ key: `local:${thread.id}`, line: thread.line })),
    ...placedPending.map((item, index) => ({ key: `pending:${index}`, line: item.line })),
    ...(active === null || selecting ? [] : [{ key: `composer:${active.start}-${active.end}`, line: active.end }]),
  ];

  const takeBack: ComponentProps<typeof ReviewThread>['takeBack'] = {
    take: (words, to) => {
      if (to.kind !== 'line') return;
      const { line, startLine } = to.comment;
      setRangePath(path);
      setRange({ selection: { side: 'RIGHT', start: startLine ?? line, end: line }, anchor: null });
      setBody(words);
      setPreview(false);
      setCommentKey(to.key);
      writeBehind(bodyRef, words);
    },
    blocked: body.trim() === '' ? null : 'Send or cancel the comment you are writing first.',
  };

  const renderCard = (key: string): ReactNode => {
    if (key.startsWith('finding:')) {
      const finding = placedFindings.find(item => `finding:${item.id}` === key);
      return finding === undefined ? null : findingCard(finding);
    }
    const activity = placedThreads.find(item => threadKey(item) === key);
    if (activity !== undefined) {
      return <ReviewThread pendingReview={{ target: options, comments: options.pending, onChange: options.onPendingChange }} {...options.threads} activity={activity} viewerLogin={options.viewer?.login} showCode={false}
        takeBack={takeBack} />;
    }
    if (key.startsWith('local:')) {
      const thread = placedLocal.find(item => `local:${item.id}` === key);
      return thread === undefined ? null : <LocalReviewThreadCard {...options.localReview} thread={thread} showCode={false} />;
    }
    if (key.startsWith('pending:')) {
      const item = placedPending[Number(key.slice('pending:'.length))];
      return item === undefined ? null : pendingCard(item, true);
    }
    // The editor still asks for the card of a comment that has just become a thread of its own. The box is never drawn in its place.
    if (active === null || !key.startsWith('composer:')) return null;
    return (
      <ReviewLineComposer
        heading={rangeHeading(active)}
        place="codeComment"
        viewer={options.viewer}
        review={{ repo: options.repo, workspaceId: options.workspaceId }}
        canReview={options.canReview}
        reviewDisabledReason={blocker}
        body={body}
        onBodyChange={setBody}
        preview={preview}
        onPreviewChange={setPreview}
        error={error}
        onError={setError}
        bodyRef={bodyRef}
        suggestion={blocker === null ? { startLine: active.start, lines: lines.slice(active.start - 1, active.end) } : undefined}
        askAgent={options.onAskAgent === undefined ? undefined : {
          sending,
          disabledReason: askReason,
          onSend: words => {
            // Local edits have no committed anchor, so they are never placed on the wrong lines.
            const value = comment(clean ? context.sourceHead : null, false, words);
            if (value === null || options.onAskAgent === undefined || askReason !== null) return;
            setSending(true);
            setError(null);
            void options.onAskAgent({ comment: value, baseSha: null, code: lines.slice(active.start - 1, active.end).join('\n') })
              .then(() => close(body))
              .catch(failure => setError(errorMessage(failure)))
              .finally(() => setSending(false));
          },
        }}
        onCancel={() => close()}
        onAddPending={async () => {
          if (blocker !== null) return;
          const value = comment(context.sourceHead, true);
          if (value === null) return;
          await options.onPendingChange({ kind: 'add', comment: value });
          close(body);
        }}
        onPostNow={() => {
          const value = comment(context.sourceHead);
          if (value === null || blocker !== null) return;
          void sendLineComment(bridge, options, value, { patch: context.prPatch, key: commentKey ?? undefined, viewer: options.viewer, threads });
          setError(null);
          setBody('');
          setCommentKey(null);
        }} />
    );
  };

  const unplacedThreads = threadsHere.filter(activity => !placedThreads.includes(activity));
  const unplacedLocal = localHere.filter(thread => !placedLocal.includes(thread));
  const unplacedPending = pendingHere.filter(item => !placedPending.includes(item));
  const unplacedFindings = findingsHere.filter(finding => !placedFindings.some(placed => placed === finding));
  const unplacedCount = unplacedThreads.length + unplacedLocal.length + unplacedPending.length + unplacedFindings.length;
  const unplaced = unplacedCount === 0 ? null : (
    <details className="ct-unplaced">
      <summary>
        <ChevronRight className="ct-unplaced__chevron" size={12} aria-hidden="true" />
        {unplacedCount} {unplacedCount === 1 ? 'comment is' : 'comments are'} not placed on these lines
      </summary>
      {unplacedFindings.map(finding => <div key={finding.id} className="ct-unplaced__card">{findingCard(finding)}</div>)}
      {unplacedPending.map((item, index) => (
        <div key={`pending:${item.draftItemId ?? index}`} className="ct-unplaced__card">
          {pendingCard(item, false)}
        </div>
      ))}
      {unplacedThreads.map(activity => (
        <div key={threadKey(activity)} className="ct-unplaced__card">
          <ReviewThread pendingReview={{ target: options, comments: options.pending, onChange: options.onPendingChange }} {...options.threads} activity={activity} viewerLogin={options.viewer?.login} takeBack={takeBack} />
        </div>
      ))}
      {unplacedLocal.map(thread => (
        <div key={thread.id} className="ct-unplaced__card">
          <LocalReviewThreadCard {...options.localReview} thread={thread} outdated={thread.headSha !== context.sourceHead} />
        </div>
      ))}
    </details>
  );

  return { onComment, commentRange: active, cards, renderCard, unplaced };
}
