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
import BotFace from '../BotFace';
import { usePullRequestBridge, useHostingPresentation } from './PullRequestWorkspace';
import { Button, Prose, Spinner, Timeline as EventRail, TimelineCode, TimelineCommits, TimelineItem as EventItem, TimelineQuote, TimelineRefs, type TimelineTone } from '@shifting/ui/slate';
import { MessageSquare, Check, CircleCheck, CircleDot, Copy, Ellipsis, Eye, FileDiff, GitBranch, GitCommitHorizontal, GitMerge, GitPullRequest, GitPullRequestClosed,
  Link, ListTree, MessageSquareShare, Milestone, Pencil, Quote, Tag, UserRound, type LucideIcon } from 'lucide-react';
import { useShareToChat } from '../chat/ShareToChat';
import { errorMessage } from '../errorMessage';
import { useAsyncAction } from '../useAsyncAction';
import { type ComponentProps, createContext, Fragment, useContext, useEffect, useImperativeHandle, useRef, useState, type ReactElement, type ReactNode, type Ref, type RefObject } from 'react';
import type { TaskDiscussionDto } from '../agents/discussions/contracts';
import { PullSplitMarks } from '../agents/LinkedWorkspaceWork';
import { NoticesOnPage } from './NoticesOnPage';
import { parseUnifiedDiff, type DiffRow } from '../diffParse';
import { openWebLink } from '../githubReference';
import { pullRequestAttentionKey } from '../home/attention';
import { recordAttentionAction } from '../home/useAttentionVisit';
import { plural } from '@shifting/ui/displayText';
import { relativeTime } from '@shifting/ui/relativeTime';
import type {
  Bridge,
  PullCommentTarget,
  PullRequestDetailDto,
  PullRequestDto,
  PullRequestViewer,
  PullTimelineCommentDto,
  PullTimelinePayloadDto,
} from '../types';
import { useMenu } from '@shifting/ui/useMenu';
import UserAvatar, { PersonLogin } from '../UserAvatar';
import BetterWordsButton from './BetterWordsButton';
import CodeExcerpt, { type ReviewCommentLine } from './CodeExcerpt';
import LocalReviewThreadCard from './local-review/LocalReviewThreadCard';
import type { LocalReviewThreadDto, LocalReviewThreads } from './local-review/types';
import MergeQueueRemoval from './MergeQueueRemoval';
import MarkdownBody, { GitHubReferenceLink, type SuggestionBase } from './MarkdownBody';
import MarkdownEditor, { CommentHeading, keepWriting, MarkdownComposer, useStillBox, writesElsewhere } from './MarkdownEditor';
import { displayActor } from './model';
import { LabelBadge } from './PullMetadata';
import { ReactionPicker, Reactions, useReactionAction, type ReactionAction } from './PullReactions';
import { useOpened } from './useOpened';
import { mergePullRequestWriteDetail, updatePullReactionDetail, type PullDetailUpdater } from './pullDetail';
import { type Activity, failedIn, type Outgoing, outgoingActivity, OutgoingMark, reviewsOf, send, unconfirmedComments, useOutgoing } from './outgoing';
import PullHistory from './PullHistory';
import { hiddenThreadCount, PrivateThreadControls, PrivateThreadForward, privateThreadKey, PrivateThreadTab, withMention, type PrivateThreads } from './PrivateThread';
import type { PrivateThreadsChoice } from './PullRequestHeader';
import ReviewCommentIndex, { codePlace, commentIndexTarget } from './ReviewCommentIndex';
import { changeSavedComment } from './pendingReviewComment';
import { type DraftStorage, PendingReviewComments, ReviewDraftStorage, useReviewDraft, wordsOf } from './ReviewDrafts';
import { PendingBadge, ResolveButton, ReviewThreadCard, ReviewThreadCodeTitle, ReviewThreadMessage, threadLocation, useUnfolded } from './ReviewThreadCard';
import { mentionCandidates, useMentions, type MentionCandidate } from './useMentions';
import { usePrCommentCommand } from './usePrCommentCommand';
import { usePullDescription } from './usePullDescription';
import { useViewer } from './useViewer';
import { copied } from '../said';
import { comeBack } from '../assistant/model';
import { pullRef, usePointTarget } from '../assistant/pointTargets';

/**
 * Home's cards: long comments are cut until asked for, and Reply and Ask privately on a thread open its desk, which takes the place of the
 * thread's buttons and posts with Undo, as Resolve does. A thread the card's own answer is for needs no Reply, so it has no `onOpen`.
 */
export const HomeCardActions = createContext<{
  desk?: (thread: Activity) => { onOpen?: (how: 'reply' | 'ask') => void; slot: ReactNode; resolve: ReactNode };
} | null>(null);

/** How many lines of a comment a card shows until the rest is asked for. */
const CARD_LINES = 6;

/** A comment's words: whole on the page, and cut on a card. */
function Words({ children }: { children: ReactNode }) {
  return useContext(HomeCardActions) === null ? <Prose>{children}</Prose>
    : <TimelineQuote boxed={false} lines={CARD_LINES} more="Show the whole comment"><Prose>{children}</Prose></TimelineQuote>;
}
const LABEL_EVENT_TYPES = new Set(['labeled', 'unlabeled']);
/** Events that say the same of several people or issues when they come together. */
const LISTED_EVENT_TYPES = new Set(['review_requested', 'sub_issue_added', 'sub_issue_removed']);
const TIMELINE_EVENT_GROUP_WINDOW_MS = 60 * 60 * 1000;
const HIDDEN_TIMELINE_EVENTS = new Set([
  'convert_to_draft',
  'description_reactions',
  'mentioned',
  'ready_for_review',
  'review_request_removed',
  'subscribed',
  'unsubscribed',
]);

export function isViewerComment(actor: string | null | undefined, viewerLogin: string | null | undefined) {
  return Boolean(actor && viewerLogin && actor.toLowerCase() === viewerLogin.toLowerCase());
}

export default function PullOverview({ pr, detail, contributorsWorkspaceId, workspaceId, localReview, privateThreads, onPrivateThreads, onHeading, lead, onRefresh, onDetailUpdate = () => {}, onDetailChange = () => { void onRefresh(); } }: {
  pr: PullRequestDto;
  detail: PullRequestDetailDto;
  contributorsWorkspaceId?: string;
  /** The workspace watching the pull request's repository, whose work may name it. */
  workspaceId?: string;
  localReview?: LocalReviewThreads;
  /** The host task's private threads on this pull request's comments, when available. */
  privateThreads?: PrivateThreads;
  /** Tells the header's menu whether private threads show, while this view is open. */
  onPrivateThreads?: (choice: PrivateThreadsChoice | null) => void;
  /** Where the header puts the title, on a page of the pull request's own. */
  onHeading?: (heading: HTMLElement | null) => void;
  /** Over the description, such as what a run of reviews has to check here. */
  lead?: ReactNode;
  onRefresh: () => Promise<unknown>;
  onDetailUpdate?: PullDetailUpdater;
  onDetailChange?: (detail: PullRequestDetailDto) => void;
}) {
  const bridge = usePullRequestBridge();
  const composer = useRef<ComposerHandle>(null);
  const viewer = useViewer(true);
  const viewerLogin = viewer?.login;
  const state = detail.state ?? pr.state;
  const said = commentsOf(detail);
  const comments = useOutgoing(pr, to => to.kind === 'comment', said);
  const reviews = useOutgoing(pr, to => to.kind === 'review', reviewsOf(detail));
  const timeline: ({ kind: 'remote'; activities: Activity[]; key: string; at: string }
    | { kind: 'local'; thread: LocalReviewThreadDto; key: string; at: string })[] = [
    ...groupTimelineActivities([...detail.recentActivity, ...[...reviews, ...comments].map(outgoingActivity)]).map((activities, index) => ({
      kind: 'remote' as const, activities, key: `remote-${activities[0].remoteId ?? `${activities[0].eventType}-${activities[0].outgoing?.id ?? index}`}`,
      // What is on its way comes after everything that has a time.
      at: activities[0].timestamp ?? (activities[0].outgoing === undefined ? '' : 'Z'),
    })),
    ...(localReview?.threads ?? []).filter(thread => thread.repo.toLowerCase() === pr.repo.toLowerCase() && thread.number === pr.number)
      .map(thread => ({ kind: 'local' as const, thread, key: `local-${thread.id}`, at: thread.createdAt })),
  ];
  timeline.sort((left, right) => left.at.localeCompare(right.at));

  const showThreads = privateThreads?.show;
  const hiddenThreads = privateThreads === undefined ? 0 : hiddenThreadCount(privateThreads);
  const latestThreads = useRef(privateThreads);
  latestThreads.current = privateThreads;
  const threads = privateThreads && { ...privateThreads, workspaceId: privateThreads.workspaceId ?? workspaceId ?? contributorsWorkspaceId, pull: detail };
  useEffect(() => {
    if (onPrivateThreads === undefined || showThreads === undefined) return;
    onPrivateThreads({ show: showThreads, hidden: hiddenThreads, toggle: () => latestThreads.current?.setShow(!showThreads) });
    return () => onPrivateThreads(null);
  }, [hiddenThreads, onPrivateThreads, showThreads]);
  const quote = (body: string) => composer.current?.quote(body);
  return <ReviewDraftStorage value={wordsOf(pr)}>
    <ReviewCommentIndex className="pr-overview pull-request-overview" mine="Only you">
      {onHeading !== undefined && <div className="work-heading" ref={onHeading} />}
      {workspaceId !== undefined && <PullHistory workspaceId={workspaceId} pr={pr} detail={detail} viewerLogin={viewerLogin} />}
      <PullSplitMarks workspaceId={workspaceId} repo={detail.repo} number={detail.number} />
      {detail.unavailableSections.length > 0 && (
        <div className="pr-unavailable" role="status">
          Some sections are temporarily unavailable: {detail.unavailableSections.join(', ')}.
        </div>
      )}
      <NoticesOnPage repo={detail.repo} number={detail.number} updatedAt={detail.updatedAt} workspaceId={workspaceId} />
      {lead}

      <section className="pr-timeline" aria-label="Pull request activity">
        <DescriptionCard pr={pr} detail={detail}
          onDetailUpdate={onDetailUpdate}
          onQuote={quote} />
        {onRails(timeline.flatMap(item => {
          if (item.kind === 'local') {
            return localReview === undefined ? [] : [{ line: false, node: <div className="pr-timeline__slot" key={item.key}>
              <LocalReviewThreadCard {...localReview} thread={item.thread} />
            </div> }];
          }
          const anchor = item.activities[0].remoteId === null ? undefined : `pr-activity-${item.activities[0].remoteId}`;
          const line = hasLine(item.activities);
          return [
            ...line ? [{ line: true, node: <ActivityLine key={item.key} id={anchor} activities={item.activities} headRef={detail.headRef ?? pr.headRef} pr={pr} /> }] : [],
            ...hasCards(item.activities) ? [{ line: false, node: <div className="pr-timeline__slot" key={`${item.key}:cards`} id={line ? undefined : anchor}>
              <TimelineItem activities={item.activities} viewerLogin={viewerLogin} privateThreads={threads}
                pr={pr} workspaceId={contributorsWorkspaceId} onDetailUpdate={onDetailUpdate} onQuote={quote} onTakeBack={words => composer.current?.takeBack(words)} />
            </div> }] : [],
          ];
        }))}
      </section>
      <DiscussionComposer
        ref={composer}
        betterWords
        viewer={viewer}
        workspaceId={contributorsWorkspaceId}
        candidates={mentionCandidates(detail)}
        repository={pr.repo}
        page={pr.htmlUrl}
        pullRequestNumber={pr.number}
        onDraftChange={() => { void saveDraft(pr); }}
        onClose={state?.toLowerCase() === 'open' && (detail.viewerCanWrite || pr.origin === 'AUTHORED')
          ? async () => {
              await bridge.closePr(pr.repo, pr.number);
              recordAttentionAction(pullRequestAttentionKey(pr), 'update');
              await onRefresh();
            }
          : undefined}
        onSend={body => send(pr, { to: { kind: 'comment' }, body, viewer, there: said }, {
          post: () => submitPullRequestComment(bridge, pr.repo, pr.number, body, onDetailChange),
          look: async () => commentsOf(await readAgain(bridge, pr, onDetailUpdate)),
          after: () => { void saveDraft(pr); },
        })}
      />
    </ReviewCommentIndex>
  </ReviewDraftStorage>;
}

const commentsOf = (detail: PullRequestDetailDto) => detail.recentActivity.filter(each => each.eventType === 'commented');

/** Reads the whole pull request from its host, for whether it has words that seemed not to arrive. */
async function readAgain(bridge: Pick<Bridge, 'refreshAllPullRequestDetailByRef'>, { repo, number }: PullRequestDto, onDetailUpdate: PullDetailUpdater) {
  const detail = await bridge.refreshAllPullRequestDetailByRef(repo, number);
  onDetailUpdate(repo, number, () => detail);
  return detail;
}

function DescriptionCard({ pr, detail, onDetailUpdate, onQuote }: {
  pr: PullRequestDto;
  detail: PullRequestDetailDto;
  onDetailUpdate: PullDetailUpdater;
  onQuote: (body: string) => void;
}) {
  const actor = detail.author ?? pr.author ?? 'Unknown author';
  const { body, text, editor, edit, error } = usePullDescription(pr, detail, onDetailUpdate);
  const serverReactions = detail.recentActivity
    .find(activity => activity.eventType === 'description_reactions')?.payload.reactions ?? [];
  const reaction = useReactionAction(
    detail.repo,
    detail.number,
    'pull_request',
    null,
    serverReactions,
    true,
    (reactions, onlyIf) => onDetailUpdate(detail.repo, detail.number, current =>
      updatePullReactionDetail(current, 'pull_request', null, reactions, onlyIf)),
  );

  return (
    <article className="pr-card pr-description">
      <CardHeader actor={actor} avatarUrl={detail.authorAvatarUrl} timestamp={detail.createdAt}
        reaction={reaction}
        actions={{
          link: detail.htmlUrl ?? pr.htmlUrl,
          markdown: body,
          onQuote: () => onQuote(body),
          editLabel: 'Edit description',
          onEdit: edit,
        }} />
      {editor || <Prose className="px-4 py-(--card-pad-y)">{text}</Prose>}
      {error}
      <Reactions reactions={reaction?.reactions ?? serverReactions} reaction={reaction} />
    </article>
  );
}

/** A group's cards: a comment, a review's words and inline threads, or a review thread. Whatever else it holds is its ActivityLine. */
export function TimelineItem({ activities, viewerLogin, privateThreads, pr, workspaceId, onDetailUpdate, onQuote, onTakeBack }: {
  activities: Activity[];
  viewerLogin?: string;
  privateThreads?: PrivateThreads;
  pr: PullRequestDto;
  workspaceId?: string;
  onDetailUpdate: PullDetailUpdater;
  onQuote?: (body: string) => void;
  /** Puts a comment that was not sent back into the conversation's box. */
  onTakeBack?: (words: string) => void;
}) {
  const activity = activities[0];
  if (hasThreads(activities)) {
    return <ReviewGroup activities={activities} viewerLogin={viewerLogin} privateThreads={privateThreads} pr={pr} workspaceId={workspaceId}
      onDetailUpdate={onDetailUpdate} onQuote={onQuote} />;
  }
  if (activity.eventType === 'review_thread') {
    return <ReviewThread activity={activity} viewerLogin={viewerLogin} privateThreads={privateThreads} pr={pr} workspaceId={workspaceId}
      onDetailUpdate={onDetailUpdate} />;
  }
  if (activity.eventType === 'commented' || activity.eventType === 'reviewed') {
    return <CommentCard activity={activity} viewerLogin={viewerLogin} privateThreads={privateThreads} pr={pr}
      onDetailUpdate={onDetailUpdate} onQuote={onQuote} onTakeBack={onTakeBack} />;
  }
  return null;
}

const hasThreads = (activities: Activity[]) => activities[0].eventType === 'reviewed' && activities.some(item => item.eventType === 'review_thread');

/** Words stay cards, whose head says a review's verdict. A review without words is its verdict, a line on the rail like every other event. */
export function hasLine(activities: Activity[]) {
  const [first] = activities;
  return first.eventType === 'reviewed' ? !first.body?.trim() : first.eventType !== 'commented' && first.eventType !== 'review_thread';
}

export function hasCards(activities: Activity[]) {
  const [first] = activities;
  return first.eventType === 'commented' || first.eventType === 'review_thread' || (first.eventType === 'reviewed' && (hasThreads(activities) || Boolean(first.body?.trim())));
}

/** Lays each run of lines on one Slate rail between the cards. */
export function onRails(entries: { line: boolean; node: ReactElement }[]): ReactNode[] {
  const laid: ReactNode[] = [];
  let run: ReactElement[] = [];
  const close = () => {
    if (run.length > 0) laid.push(<EventRail className="pr-events" key={`rail:${run[0].key}`}>{run}</EventRail>);
    run = [];
  };
  for (const entry of entries) {
    if (entry.line) run.push(entry.node);
    else {
      close();
      laid.push(entry.node);
    }
  }
  close();
  return laid;
}

export function groupTimelineActivities(activities: Activity[]) {
  // An issue names its parent in its own text, which the host also reports as a mention; being tied to it already says so.
  const tied = new Set(activities.filter(({ eventType }) => eventType === 'sub_issue_added' || eventType === 'parent_issue_added').flatMap(({ payload }) => payload.sourceUrl ?? []));
  const candidates = activities.filter(activity => !HIDDEN_TIMELINE_EVENTS.has(activity.eventType)
    && !(activity.eventType === 'cross-referenced' && activity.payload.sourceUrl !== null && tied.has(activity.payload.sourceUrl)));
  const reviewIds = new Set(candidates
    .filter(activity => activity.eventType === 'reviewed' && activity.remoteId !== null)
    .map(activity => activity.remoteId));
  const threadsByReview = new Map<number, Activity[]>();
  candidates.forEach((activity) => {
    const reviewId = reviewIdForThread(activity);
    if (reviewId === null || !reviewIds.has(reviewId)) return;
    const threads = threadsByReview.get(reviewId) ?? [];
    threads.push(activity);
    threadsByReview.set(reviewId, threads);
  });

  return candidates.filter(activity => isVisibleTimelineActivity(activity, threadsByReview)).reduce<Activity[][]>((groups, activity) => {
    const reviewId = reviewIdForThread(activity);
    if (reviewId !== null && threadsByReview.has(reviewId)) return groups;
    if (activity.eventType === 'reviewed' && activity.remoteId !== null) {
      groups.push([activity, ...(threadsByReview.get(activity.remoteId) ?? [])]);
      return groups;
    }
    const previous = groups.at(-1);
    const previousActivity = previous?.at(-1);
    if (previous && previousActivity && canGroupTimelineEvents(previousActivity, activity)) {
      previous.push(activity);
    }
    else {
      groups.push([activity]);
    }
    return groups;
  }, []);
}

function reviewIdForThread(activity: Activity) {
  if (activity.eventType !== 'review_thread') return null;
  return activity.payload.comments.find(comment => comment.inReplyToId === null)?.reviewId
    ?? activity.payload.comments[0]?.reviewId
    ?? null;
}

function canGroupTimelineEvents(previous: Activity, activity: Activity) {
  // Labels added and removed together read as one change.
  const labels = LABEL_EVENT_TYPES.has(activity.eventType) && LABEL_EVENT_TYPES.has(previous.eventType);
  if (activity.actor !== previous.actor || activity.eventType !== previous.eventType && !labels) return false;
  // A run of one author's commits is one line with its commit list.
  if (activity.eventType === 'head_ref_force_pushed' || activity.eventType === 'committed') return true;
  if (!LISTED_EVENT_TYPES.has(activity.eventType) && !labels) return false;
  const previousTime = Date.parse(previous.timestamp ?? '');
  const activityTime = Date.parse(activity.timestamp ?? '');
  return Number.isFinite(previousTime)
    && Number.isFinite(activityTime)
    && activityTime - previousTime >= 0
    && activityTime - previousTime <= TIMELINE_EVENT_GROUP_WINDOW_MS;
}

function isVisibleTimelineActivity(activity: Activity, threadsByReview: Map<number, Activity[]>) {
  return !(activity.eventType === 'reviewed'
    && activity.payload.state?.toUpperCase() === 'COMMENTED'
    && !activity.body?.trim()
    && (activity.remoteId === null || !threadsByReview.has(activity.remoteId)));
}

/** What an event's line says: its icon on the rail, who did what to which, and at most one attachment. */
export function activityLine(activities: Activity[], pr: Pick<PullRequestDto, 'repo' | 'number'>, headRef: string | null, webBaseUrl = 'https://github.com'):
  { icon: ReactNode; tone: TimelineTone; actor: ReactNode; action: ReactNode; attachment: ReactNode } {
  const activity = activities[0];
  const { payload } = activity;
  const commits = activity.eventType === 'committed';
  const login = commits ? activity.actor : displayActor(activity.actor || 'github');
  const actor = login ? <>
    {/* Without a GitHub user a commit's actor is the git author's name, which has no profile to open. */}
    {!commits || payload.actorAvatarUrl ? <UserAvatar login={login} avatarUrl={payload.actorAvatarUrl} inline leads /> : login}
    {payload.actorBot && <> <span className="pr-bot">bot</span></>}
  </> : undefined;
  let action: ReactNode;
  let attachment: ReactNode = null;
  if (commits) {
    const verb = activities.length === 1 ? 'committed' : `added ${activities.length} commits`;
    action = login ? verb : verb.charAt(0).toUpperCase() + verb.slice(1);
    attachment = <TimelineCommits commits={activities.map(commit => ({ sha: commit.payload.commitSha ?? '',
      message: commit.payload.commitMessage?.split('\n')[0] ?? 'Committed' }))} />;
  }
  else if (activity.eventType === 'reviewed') {
    const verdict = reviewVerdict(payload);
    action = verdict === null ? 'reviewed' : <span title={verdict.title}>{verdict.words}</span>;
  }
  else {
    action = eventText(activity, activities, headRef, webBaseUrl);
    if (activity.eventType.startsWith('sub_issue_') && activities.length > 1 && activities.every(each => each.payload.sourceNumber !== null)) {
      attachment = <TimelineRefs refs={activities.map(each => ({ id: `#${each.payload.sourceNumber}`, title: <SourceLink payload={each.payload} /> }))} />;
    }
    if (activity.eventType === 'removed_from_merge_queue') attachment = <MergeQueueRemoval activity={activity} repo={pr.repo} number={pr.number} />;
  }
  const [icon, tone] = eventIcon(activity);
  return { icon, tone, actor, action, attachment };
}

/** An issue's own outcomes, where a pull request's icon would be wrong. */
const ISSUE_ICONS: Partial<Record<string, [ReactNode, TimelineTone]>> = { closed: [<CircleCheck key="closed" />, 'merged'], reopened: [<CircleDot key="reopened" />, 'success'] };

/** One of the small events as Slate's timeline draws it, with its time; with `issue`, of the issue `pr` names. */
export function ActivityLine({ id, activities, headRef, pr, issue = false }: {
  id?: string; activities: Activity[]; headRef: string | null; pr: Pick<PullRequestDto, 'repo' | 'number'>; issue?: boolean;
}) {
  const { server } = useHostingPresentation();
  const activity = activities[0];
  const { icon: usual, tone: usualTone, actor, action, attachment } = activityLine(activities, pr, headRef, server?.webBaseUrl);
  const [icon, tone] = (issue ? ISSUE_ICONS[activity.eventType] : undefined) ?? [usual, usualTone];
  return (
    <EventItem id={id} icon={icon} tone={tone} actor={actor} action={action}
      time={activity.timestamp ? relativeTime(activity.timestamp) : undefined} dateTime={activity.timestamp ?? undefined}
      link={activity.outgoing && <OutgoingMark outgoing={activity.outgoing} />}>
      {attachment}
    </EventItem>
  );
}

/** The node of an event's line; tone only for outcomes, as Slate's timeline uses it. */
function eventIcon({ eventType, payload }: Activity): [ReactNode, TimelineTone] {
  switch (eventType) {
    case 'committed': return [<GitCommitHorizontal />, 'neutral'];
    case 'reviewed': {
      const verdict = reviewVerdict(payload);
      return verdict === null ? [<Eye />, 'neutral'] : [<verdict.Icon />, verdict.tone];
    }
    case 'review_requested':
    case 'review_request_removed': return [<Eye />, 'neutral'];
    case 'labeled':
    case 'unlabeled': return [<Tag />, 'neutral'];
    case 'renamed': return [<Pencil />, 'neutral'];
    case 'cross-referenced': return [<Link />, 'neutral'];
    case 'sub_issue_added':
    case 'sub_issue_removed':
    case 'parent_issue_added':
    case 'parent_issue_removed': return [<ListTree />, 'neutral'];
    case 'assigned':
    case 'unassigned': return [<UserRound />, 'neutral'];
    case 'commented':
    case 'review_thread': return [<MessageSquare />, 'neutral'];
    case 'milestoned':
    case 'demilestoned': return [<Milestone />, 'neutral'];
    case 'head_ref_force_pushed':
    case 'head_ref_deleted': return [<GitBranch />, 'neutral'];
    case 'added_to_merge_queue':
    case 'removed_from_merge_queue':
    case 'auto_merge_enabled':
    case 'auto_rebase_enabled':
    case 'auto_squash_enabled':
    case 'auto_merge_disabled': return [<GitMerge />, 'neutral'];
    case 'merged': return [<GitMerge />, 'merged'];
    case 'closed': return [<GitPullRequestClosed />, 'destructive'];
    case 'reopened': return [<GitPullRequest />, 'success'];
    case 'ci_autofix': return [<BotFace who="automation" size={16} />, 'neutral'];
    default: return [<CircleDot />, 'neutral'];
  }
}

function CommentCard({ activity, viewerLogin, privateThreads, pr, onDetailUpdate, onQuote, onTakeBack }: {
  activity: Activity;
  viewerLogin?: string;
  privateThreads?: PrivateThreads;
  pr: PullRequestDto;
  onDetailUpdate: PullDetailUpdater;
  onQuote?: (body: string) => void;
  onTakeBack?: (words: string) => void;
}) {
  const actor = displayActor(activity.actor || 'github');
  const commentId = activity.remoteId;
  const target = activity.eventType === 'reviewed' ? 'review' : 'issue_comment';
  const edit = useCommentEdit(pr, target, activity);
  const outgoing = activity.outgoing ?? edit.outgoing;
  const body = edit.outgoing?.body ?? (activity.body?.trim() ? activity.body : null);
  const canEdit = body !== null && commentId !== null && isViewerComment(activity.actor, viewerLogin);
  const reaction = useReactionAction(
    pr.repo,
    pr.number,
    'issue_comment',
    activity.remoteId,
    activity.payload.reactions,
    activity.eventType === 'commented' && activity.remoteId !== null,
    (reactions, onlyIf) => onDetailUpdate(pr.repo, pr.number, current =>
      updatePullReactionDetail(current, 'issue_comment', activity.remoteId, reactions, onlyIf)),
  );
  // The backend resolves review: keys from the same reviewed event this card renders.
  const threadKey = privateThreads === undefined || body === null || commentId === null ? null
    : privateThreadKey(activity.eventType === 'reviewed' ? 'review' : 'issue_comment', commentId);
  const verdict = reviewVerdict(activity.payload);
  // The bar can point at a comment; the Assistant reads its words from the pull request's discussion, never from the bar.
  const card = useRef<HTMLElement>(null);
  usePointTarget(card, body === null ? null : { kind: 'comment', ref: pullRef(pr.repo, pr.number), label: `${actor}’s comment` });
  if (!body) {
    return <article className="pr-card pr-review-event">
      <CardHeader actor={actor} avatarUrl={activity.payload.actorAvatarUrl} bot={activity.payload.actorBot}
        timestamp={activity.timestamp} verdict={verdict} reaction={reaction} />
    </article>;
  }
  const takeBack = edit.outgoing === undefined ? onTakeBack : edit.open;
  const indexTarget = commentIndexTarget({ group: 'On GitHub', lead: { login: actor, avatarUrl: activity.payload.actorAvatarUrl, bot: activity.payload.actorBot },
    place: activity.eventType === 'reviewed' ? 'Review' : 'Comment', code: false, notes: [] }, body);
  if (privateThreads !== undefined && threadKey !== null && privateThreads.forward === threadKey) {
    return (
      <div className="pr-card pr-private-card" {...indexTarget}>
        <PrivateThreadForward threads={privateThreads} threadKey={threadKey} author={actor} avatarUrl={activity.payload.actorAvatarUrl}
          timestamp={activity.timestamp} body={body} repository={pr.repo} viewerLogin={viewerLogin} />
      </div>
    );
  }
  return (
    <article ref={card} className="pr-card pr-comment-card" {...indexTarget}>
      <CardHeader actor={actor} avatarUrl={activity.payload.actorAvatarUrl} bot={activity.payload.actorBot} timestamp={activity.timestamp} verdict={verdict}
        reaction={reaction}
        mark={outgoing && <OutgoingMark outgoing={outgoing} edit={takeBack && { take: takeBack }} />}
        tools={privateThreads !== undefined && threadKey !== null && <PrivateThreadControls threads={privateThreads} threadKey={threadKey}
          own={isViewerComment(activity.actor, viewerLogin)} bot={activity.payload.actorBot} comment={{ author: actor, body, url: activity.payload.htmlUrl ?? pr.htmlUrl, location: null }} />}
        actions={{ link: activity.payload.htmlUrl ?? pr.htmlUrl, markdown: body,
          onQuote: onQuote && (() => onQuote(body)), onEdit: canEdit ? () => edit.open(body) : undefined }} />
      <div className="pr-comment-card__body">
        {edit.draft !== null && commentId !== null
          ? <CommentEditor pr={pr} target={target} commentId={commentId}
            body={body} draft={edit.draft} autoFocus={edit.opened} onDraftChange={edit.write} onDetailUpdate={onDetailUpdate} onClose={edit.close} />
          : <Words><MarkdownBody posted={activity.outgoing === undefined && (edit.outgoing === undefined || (activity.body ?? false))} body={body} repository={pr.repo} /></Words>}
        {privateThreads !== undefined && threadKey !== null && <PrivateThreadTab threads={privateThreads} threadKey={threadKey} />}
      </div>
      <Reactions reactions={reaction?.reactions ?? activity.payload.reactions} reaction={reaction} />
    </article>
  );
}

function ReviewGroup({ activities, viewerLogin, privateThreads, pr, workspaceId, onDetailUpdate, onQuote }: {
  activities: Activity[];
  viewerLogin?: string;
  privateThreads?: PrivateThreads;
  pr: PullRequestDto;
  workspaceId?: string;
  onDetailUpdate: PullDetailUpdater;
  onQuote?: (body: string) => void;
}) {
  const review = activities[0];
  return (
    <section className="pr-review-group">
      {review.body?.trim() && (
        <CommentCard activity={review} viewerLogin={viewerLogin} privateThreads={privateThreads} pr={pr} onDetailUpdate={onDetailUpdate} onQuote={onQuote} />
      )}
      {activities.slice(1).map(thread => (
        <ReviewThread key={thread.remoteId ?? `${thread.timestamp}-${thread.payload.path}`} activity={thread} privateThreads={privateThreads}
          viewerLogin={viewerLogin} pr={pr} workspaceId={workspaceId} onDetailUpdate={onDetailUpdate} />
      ))}
    </section>
  );
}

export function updateReviewThreadResolution(
  detail: PullRequestDetailDto,
  activityId: number | null,
  rootCommentId: number,
  resolved: boolean,
  onlyIfResolved?: boolean,
) {
  return {
    ...detail,
    recentActivity: detail.recentActivity.map(candidate => {
      const matches = candidate.eventType === 'review_thread'
        && (activityId !== null
          ? candidate.remoteId === activityId
          : candidate.payload.comments.some(comment => comment.remoteId === rootCommentId));
      if (!matches || (onlyIfResolved !== undefined && candidate.payload.resolved !== onlyIfResolved)) {
        return candidate;
      }
      return { ...candidate, payload: { ...candidate.payload, resolved } };
    }),
  };
}

const replyKey = (thread: Pick<Activity, 'remoteId'>) => `remote:${thread.remoteId}:body`;
const editKey = (target: PullCommentTarget, comment: Pick<PullTimelineCommentDto, 'remoteId'>) => `${target}:${comment.remoteId}:edit`;

/** Whether a reply to a thread, or an edit of one of its comments, is being written or was not taken: then resolving it does not take the words away. */
export function isWrittenIn(drafts: DraftStorage | null, { remoteId, payload: { comments } }: Activity): boolean {
  if (drafts === null) return false;
  const has = (key: string) => { const words = drafts.read(key); return typeof words === 'string' && words.trim() !== ''; };
  const isOf = (id: number) => comments.some(comment => comment.remoteId === id);
  return has(replyKey({ remoteId })) || comments.some(comment => has(editKey('review_comment', comment)))
    || failedIn(drafts, to => to.kind === 'reply' ? isOf(to.thread) : to.kind === 'edit' && to.target === 'review_comment' && isOf(to.commentId));
}

/** Why threads were not resolved. On a diff a thread leaves the page as it is resolved, so the card that comes back is another one, which still has to say it. */
const refusals = new Map<number | null, string>();

export function ReviewThread({ activity, viewerLogin, privateThreads, pr, workspaceId, onDetailUpdate, showCode = true, pendingReview, open, reply = false, origin, notes, takeBack }: {
  activity: Activity;
  /** Starts the thread open or folded; by default a resolved thread starts folded. */
  open?: boolean;
  /** Starts with the reply's box open. */
  reply?: boolean;
  /** Where the thread came from, such as the viewer's own review finding. */
  origin?: ReactNode;
  /** What only the viewer sees about this thread, after its comments. */
  notes?: ReactNode;
  viewerLogin?: string;
  privateThreads?: PrivateThreads;
  pr: PullRequestDto;
  workspaceId?: string;
  onDetailUpdate: PullDetailUpdater;
  showCode?: boolean;
  pendingReview?: React.ContextType<typeof PendingReviewComments>;
  /** Puts the comment that opens the thread back at its lines, when it was not sent. */
  takeBack?: ComponentProps<typeof OutgoingMark>['edit'];
}) {
  const bridge = usePullRequestBridge();
  const desk = useContext(HomeCardActions)?.desk?.(activity);
  const { payload } = activity;
  const hostPending = useContext(PendingReviewComments);
  const draft = pendingReview ?? hostPending;
  const pending = draft?.target?.repo.toLowerCase() === pr.repo.toLowerCase() && draft.target.number === pr.number ? draft : null;
  const [body, setBody] = useReviewDraft(replyKey(activity), '');
  // Opened here, the box takes the keyboard and may stand empty. One that comes back from where its words were kept does neither.
  const [opened, setReplying] = useState(reply);
  const replying = opened || body.trim() !== '';
  const [preview, setPreview] = useState(false);
  const staging = useAsyncAction();
  /** Which pending reply is being removed. */
  const [removing, setRemoving] = useState(-1);
  const [changingResolution, setChangingResolution] = useState(false);
  const [optimisticResolved, setOptimisticResolved] = useState<boolean | null>(null);
  const [error, setError] = useState(() => refusals.get(activity.remoteId) ?? '');
  useEffect(() => { refusals.delete(activity.remoteId); }, [activity.remoteId]);
  const [drafting, setDrafting] = useState(false);
  // The editor holds the agent's draft until the user chooses to post it or add it to a review.
  const [drafted, setDrafted] = useReviewDraft(`remote:${activity.remoteId}:drafted`, false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const resolutionInFlight = useRef(false);
  const targetLine = payload.line ?? payload.originalLine;
  // The bar can point at a thread by where it is; the Assistant reads its words from the pull request's discussion.
  const thread = useRef<HTMLElement>(null);
  const opener = payload.comments.find(comment => comment.inReplyToId === null) ?? payload.comments[0];
  usePointTarget(thread, opener === undefined ? null : { kind: 'comment', ref: pullRef(pr.repo, pr.number),
    label: `${displayActor(opener.actor || 'github')}’s comment on ${threadLocation(payload.path, targetLine, payload.side,
      payload.line === null ? payload.originalStartLine : payload.startLine)}` });
  const commentedLines = showCode ? threadCodeLines(payload) : [];
  const suggestion = reviewThreadSuggestion(payload);
  const rootCommentId = payload.comments.find(comment => comment.inReplyToId === null)?.remoteId
    ?? payload.comments[0]?.remoteId;
  const replies = useOutgoing(pr, to => to.kind === 'reply' && to.thread === rootCommentId, payload.comments);
  const pendingReplies = pending?.comments.filter(comment => comment.replyToCommentId === rootCommentId) ?? [];
  const resolved = optimisticResolved ?? payload.resolved;
  const drafts = useContext(ReviewDraftStorage);
  const asking = privateThreads?.forward ?? null;
  const asked = asking !== null && (privateThreads?.drafts.get(asking) ?? '').trim() !== ''
    && payload.comments.some(({ remoteId }) => remoteId !== null && privateThreadKey('review_comment', remoteId) === asking);
  const unfolded = useUnfolded(!resolved, opened || asked || desk?.slot != null || isWrittenIn(drafts, activity));
  const startLine = payload.line === null ? payload.originalStartLine : payload.startLine;
  const sidePrefix = payload.side === 'LEFT' ? 'L' : payload.side === 'RIGHT' ? 'R' : '';
  const isRange = startLine !== null && startLine !== targetLine;
  const location = showCode
    ? <ReviewThreadCodeTitle path={payload.path} line={targetLine} startLine={startLine} />
    : <span className="lrc__title">{targetLine === null
      ? <span>Comment on file</span>
      : <span>Comment on {isRange ? 'lines' : 'line'} <strong>{isRange ? `${sidePrefix}${startLine}–` : ''}{sidePrefix}{targetLine}</strong></span>}</span>;
  const submit = () => {
    const words = body.trim();
    if (!rootCommentId || words === '') return;
    keepWriting(textareaRef, preview, setPreview);
    void send(pr, { to: { kind: 'reply', thread: rootCommentId }, body: words, viewer: viewerLogin === undefined ? null : { login: viewerLogin, avatarUrl: null }, there: payload.comments }, {
      post: async () => {
        const detail = await bridge.replyToReviewComment(pr.repo, pr.number, rootCommentId, words);
        // The answer already holds the reply in its thread, so the page shows it without reading the pull request again. What was done here meanwhile stays.
        onDetailUpdate(pr.repo, pr.number, current => mergePullRequestWriteDetail(current, detail));
        recordAttentionAction(pullRequestAttentionKey(pr), 'comment');
      },
      look: async () => (await readAgain(bridge, pr, onDetailUpdate)).recentActivity
        .find(each => each.payload.comments.some(comment => comment.remoteId === rootCommentId))?.payload.comments ?? [],
    });
    setBody('');
    setError('');
    setDrafted(false);
    // The box stays for the next one.
    setReplying(true);
  };
  const changeResolution = async () => {
    if (!rootCommentId || resolutionInFlight.current) return;
    const previous = resolved;
    const desired = !previous;
    resolutionInFlight.current = true;
    setChangingResolution(true);
    setOptimisticResolved(desired);
    setError('');
    onDetailUpdate(pr.repo, pr.number, current => updateReviewThreadResolution(
      current, activity.remoteId, rootCommentId, desired));
    try {
      await bridge.setReviewThreadResolved(pr.repo, pr.number, rootCommentId, desired);
      recordAttentionAction(pullRequestAttentionKey(pr), 'update');
      onDetailUpdate(pr.repo, pr.number, current => updateReviewThreadResolution(
        current, activity.remoteId, rootCommentId, desired));
    }
    catch (cause) {
      onDetailUpdate(pr.repo, pr.number, current => updateReviewThreadResolution(
        current, activity.remoteId, rootCommentId, previous, desired));
      const reason = `${previous ? 'Still resolved' : 'Not resolved'}. ${errorMessage(cause)}`;
      if (thread.current === null) refusals.set(activity.remoteId, reason);
      setError(reason);
    }
    setOptimisticResolved(null);
    resolutionInFlight.current = false;
    setChangingResolution(false);
  };
  const takeBackReply = (words: string) => {
    setBody(current => comeBack(words, current));
    setPreview(false);
    setReplying(true);
    writeBehind(textareaRef, words);
  };
  const quoteReply = (quotedBody: string) => {
    setBody(current => appendQuotedReply(current, quotedBody));
    setPreview(false);
    setError('');
    setReplying(true);
    focusComposer(textareaRef);
  };
  const draftWithAgent = async (thread: TaskDiscussionDto, author: string) => {
    if (privateThreads === undefined || drafting) return;
    privateThreads.setForward(null);
    setDrafting(true);
    setError('');
    try {
      const text = thread.replyDraft ?? await privateThreads.draftReply(thread);
      // The draft can take many seconds.
      const elsewhere = writesElsewhere(textareaRef.current);
      setBody(current => withMention(current, text, author));
      setReplying(true);
      setPreview(false);
      setDrafted(true);
      if (!elsewhere) focusComposer(textareaRef);
    }
    catch (failure) {
      setError(errorMessage(failure));
    }
    finally {
      setDrafting(false);
    }
  };
  const addToReview = async () => {
    if (!pending || !rootCommentId || !body.trim()) return;
    await pending.onChange({ kind: 'add', comment: {
      replyToCommentId: rootCommentId, body: body.trim(), path: payload.path ?? '',
      line: targetLine ?? 1, side: payload.side === 'LEFT' ? 'LEFT' : 'RIGHT',
      startLine: null, startSide: null, commitId: null,
    } });
    discard();
  };
  /** Lets these words go, but none that were written since they went to the review. */
  const discard = () => { setReplying(false); setBody(now => now === body ? '' : now); setPreview(false); setError(''); setDrafted(false); };
  const openDesk = desk?.onOpen;
  const controls = desk !== undefined ? desk.slot ?? (
    <footer className="lrc__foot">
      {openDesk !== undefined && <>
        <button className="lrc__action" type="button" disabled={!rootCommentId} onClick={() => openDesk('reply')}>Reply</button>
        <button className="lrc__action" type="button" disabled={!rootCommentId} onClick={() => openDesk('ask')}>Ask privately</button>
      </>}
      {desk.resolve}
    </footer>
  ) : drafting ? (
    <footer className="lrc__foot pr-thread-draft" role="status">
      <Spinner /> Agent is drafting a reply from your private thread…
    </footer>
  ) : replying ? (
    <footer className="lrc__foot is-composing">
      <MarkdownEditor value={body} onChange={next => { setReplying(true); setBody(next); }} repository={pr.repo} suggestion={suggestion}
        textareaRef={textareaRef} autoFocus={opened && !drafted} preview={preview} onPreviewChange={setPreview}
        pictures={{ page: pr.htmlUrl, until: drafted ? 'you comment' : 'you reply' }} ariaLabel="Reply to review thread" placeholder="Reply to this thread…" busy={staging.busy} error={error || staging.error}
        // Agent drafts require an explicit button click, never the private composer's send key.
        onSubmit={drafted ? undefined : submit}
        onCancel={() => { if (body.trim() === '') discard(); }}
        header={drafted && <div className="pr-thread-draft__head">
          <span className="pr-thread-draft__badge">Draft · not posted</span>
          <span>Written by the agent from your private thread. Edit it before you post.</span>
        </div>}
        destination={drafted ? 'Posts as you' : undefined}
        betterWords={<BetterWordsButton text={body} textareaRef={textareaRef} repository={pr.repo} workspaceId={workspaceId} disabled={preview || staging.busy}
          onError={failure => setError(failure === null ? '' : errorMessage(failure))} />}>
        <Button variant="ghost" type="button" disabled={staging.busy} onClick={discard}>{drafted ? 'Discard' : 'Cancel'}</Button>
        {pending && pr.state?.toLowerCase() === 'open' && <Button variant="outline" type="button" pending={staging.busy} disabled={!body.trim()}
          onClick={() => { void staging.run(addToReview); }}>Add to review</Button>}
        <Button type="button" disabled={staging.busy || !body.trim()} onClick={submit}>{drafted ? 'Comment' : 'Reply'}</Button>
      </MarkdownEditor>
    </footer>
  ) : (
    <footer className="lrc__foot">
      <button className="lrc__ask" type="button" disabled={!rootCommentId}
        onClick={() => { setError(''); setPreview(false); setReplying(true); }}>Reply</button>
      {(error || staging.error) && <span className="pr-thread-reply__error" role="alert">{error || staging.error}</span>}
      {pendingReplies.map((comment, index) => <Button key={index} variant="ghost" size="sm" type="button" className="font-normal"
        title={comment.body} aria-label={`Remove pending reply${pendingReplies.length > 1 ? ` ${index + 1}` : ''}`}
        pending={staging.busy && removing === index} disabled={staging.busy && removing !== index}
        onClick={() => { setRemoving(index); void staging.run(async () => { await pending?.onChange(changeSavedComment(comment, null)); }); }}>
        {pendingReplies.length > 1 ? `Remove reply ${index + 1}` : 'Remove'}
      </Button>)}
      <ResolveButton resolved={resolved} pending={changingResolution} disabled={!rootCommentId} onClick={() => { void changeResolution(); }} />
    </footer>
  );
  const commentLocation = threadLocation(payload.path, targetLine, payload.side, startLine);
  const answers = payload.comments.length - 1;
  return (
    <ReviewThreadCard ref={thread} title={location} defaultOpen={open ?? unfolded} attributes={opener === undefined ? undefined : commentIndexTarget({
      group: 'On GitHub', lead: { login: displayActor(opener.actor || 'github'), avatarUrl: opener.actorAvatarUrl, bot: opener.actorBot }, ...codePlace(payload.path, targetLine),
      notes: [payload.outdated ? 'Outdated' : '', answers > 0 ? plural(answers, 'reply', 'replies') : ''],
    }, opener.body ?? '')}
      resolved={resolved} outdated={payload.outdated}
      badges={<>{origin}{pendingReplies.length > 0 && <PendingBadge />}</>}
      code={commentedLines.length > 0 && <CodeExcerpt path={payload.path} lines={commentedLines} />} controls={activity.outgoing === undefined && controls}>
      {payload.comments.map(comment => <ThreadComment comment={comment} fallbackUrl={payload.htmlUrl ?? pr.htmlUrl} suggestion={suggestion}
        location={commentLocation} mark={activity.outgoing && <OutgoingMark outgoing={activity.outgoing} edit={takeBack} />}
        viewerLogin={viewerLogin} pr={pr} onDetailUpdate={onDetailUpdate} onQuote={desk === undefined ? quoteReply : undefined}
        privateThreads={privateThreads}
        onDraftReply={rootCommentId === undefined || rootCommentId === null ? undefined
          : thread => { void draftWithAgent(thread, displayActor(comment.actor ?? '')); }}
        key={comment.remoteId ?? comment.timestamp} />)}
      {replies.map(each => <ReviewThreadMessage key={`outgoing:${each.id}`} timestamp={null} mark={<OutgoingMark outgoing={each} edit={desk === undefined ? { take: takeBackReply } : undefined} />}
        author={viewerLogin ? <UserAvatar login={viewerLogin} size={20} showLogin /> : <strong>You</strong>}>
        <Words><MarkdownBody body={each.body} repository={pr.repo} suggestion={suggestion} /></Words>
      </ReviewThreadMessage>)}
      {pendingReplies.map((comment, index) => (
        <ReviewThreadMessage key={index} timestamp={null}
          author={viewerLogin ? <UserAvatar login={viewerLogin} size={20} showLogin /> : <strong>You</strong>}>
          <Prose><MarkdownBody body={comment.body} repository={pr.repo} /></Prose>
        </ReviewThreadMessage>
      ))}
      {notes}
    </ReviewThreadCard>
  );
}

function ThreadComment({ comment, mark, fallbackUrl, suggestion, viewerLogin, pr, onDetailUpdate, onQuote, privateThreads, onDraftReply, location }: {
  comment: PullTimelineCommentDto;
  mark?: ReactNode;
  location: string;
  privateThreads?: PrivateThreads;
  onDraftReply?: (thread: TaskDiscussionDto) => void;
  fallbackUrl: string;
  suggestion?: SuggestionBase;
  viewerLogin?: string;
  pr: PullRequestDto;
  onDetailUpdate: PullDetailUpdater;
  onQuote?: (body: string) => void;
}) {
  const commentId = comment.remoteId;
  const canEdit = Boolean(comment.body) && commentId !== null && isViewerComment(comment.actor, viewerLogin);
  const edit = useCommentEdit(pr, 'review_comment', comment);
  const body = edit.outgoing?.body ?? comment.body;
  const reaction = useReactionAction(
    pr.repo,
    pr.number,
    'review_comment',
    comment.remoteId,
    comment.reactions,
    comment.remoteId !== null,
    (reactions, onlyIf) => onDetailUpdate(pr.repo, pr.number, current =>
      updatePullReactionDetail(current, 'review_comment', comment.remoteId, reactions, onlyIf)),
  );
  const threadKey = privateThreads === undefined || commentId === null || !comment.body ? null : privateThreadKey('review_comment', commentId);
  if (privateThreads !== undefined && threadKey !== null && privateThreads.forward === threadKey) {
    return <PrivateThreadForward threads={privateThreads} threadKey={threadKey} location={location} author={displayActor(comment.actor ?? 'github')}
      avatarUrl={comment.actorAvatarUrl} timestamp={comment.timestamp} body={comment.body ?? ''} repository={pr.repo}
      viewerLogin={viewerLogin} onDraftReply={onDraftReply} />;
  }
  return (
    <ReviewThreadMessage timestamp={comment.timestamp} mark={edit.outgoing === undefined ? mark : <OutgoingMark outgoing={edit.outgoing} edit={{ take: edit.open }} />}
      author={<>
        <UserAvatar login={comment.actor ?? 'github'} avatarUrl={comment.actorAvatarUrl} size={20} showLogin />
        {comment.actorBot && <span className="pr-bot">bot</span>}
      </>}
      menu={<>{reaction && <ReactionPicker action={reaction} />}
        {privateThreads !== undefined && threadKey !== null && <PrivateThreadControls threads={privateThreads} threadKey={threadKey}
          own={isViewerComment(comment.actor, viewerLogin)} bot={comment.actorBot}
          comment={{ author: displayActor(comment.actor ?? 'github'), body: comment.body ?? '', url: comment.htmlUrl ?? fallbackUrl, location }} />}
        {comment.body && <CardActionsMenu actions={{
          link: comment.htmlUrl ?? fallbackUrl,
          markdown: comment.body,
          onQuote: onQuote && (() => onQuote(comment.body ?? '')),
          onEdit: canEdit ? () => edit.open(comment.body ?? '') : undefined,
        }} />}</>}
      reactions={<Reactions reactions={reaction?.reactions ?? comment.reactions} reaction={reaction} />}>
      {body && (edit.draft !== null && commentId !== null
        ? <CommentEditor pr={pr} target="review_comment" commentId={commentId} body={body} suggestion={suggestion}
          draft={edit.draft} autoFocus={edit.opened} onDraftChange={edit.write} onDetailUpdate={onDetailUpdate} onClose={edit.close} />
        : <Words><MarkdownBody posted={mark === undefined && (edit.outgoing === undefined || (comment.body ?? false))} body={body} repository={pr.repo} suggestion={suggestion} /></Words>)}
      {privateThreads !== undefined && threadKey !== null && <PrivateThreadTab threads={privateThreads} threadKey={threadKey} />}
    </ReviewThreadMessage>
  );
}

/**
 * An edit of a posted comment, kept with the pull request's other unsent words until it is saved or cancelled. The words of the comment go in
 * once, when Edit is chosen, so a refresh that changes them never writes over the draft. Only where it was opened it takes the keyboard. Saved, it
 * is `outgoing` until the host shows it.
 */
function useCommentEdit(pr: PullRequestDto, target: PullCommentTarget, comment: Pick<PullTimelineCommentDto, 'remoteId' | 'actor' | 'body'>) {
  const [draft, write] = useReviewDraft<string | null>(editKey(target, comment), null);
  const [opened, setOpened] = useState(false);
  const outgoing: Outgoing | undefined = useOutgoing(pr, to => to.kind === 'edit' && to.target === target && to.commentId === comment.remoteId, [comment]).at(-1);
  return { draft, opened, outgoing, write, open: (words: string) => { setOpened(true); write(words); }, close: () => write(null) };
}

/** GitHub stores web-typed comments with CRLF, but a textarea only ever yields LF. */
export function canUpdateComment(draft: string, body: string) {
  return draft.trim() !== '' && draft.replaceAll('\r\n', '\n') !== body.replaceAll('\r\n', '\n');
}

/** Edits a posted comment in place. */
export function CommentEditor({ pr, target, commentId, body, draft, suggestion, autoFocus, onDraftChange, onDetailUpdate, onClose }: {
  pr: PullRequestDto;
  target: PullCommentTarget;
  commentId: number;
  body: string;
  draft: string;
  suggestion?: SuggestionBase;
  autoFocus: boolean;
  onDraftChange: (draft: string) => void;
  onDetailUpdate: PullDetailUpdater;
  onClose: () => void;
}) {
  const bridge = usePullRequestBridge();
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const canSave = canUpdateComment(draft, body);
  const save = () => {
    if (!canSave) return;
    // Sent twice, an edit says the same, so nothing has to be looked up first.
    void send(pr, { to: { kind: 'edit', target, commentId }, body: draft, viewer: null, there: [] }, { post: async () => {
      const response = await bridge.editPrComment(pr.repo, pr.number, target, commentId, draft);
      recordAttentionAction(pullRequestAttentionKey(pr), 'update');
      onDetailUpdate(pr.repo, pr.number, current => mergePullRequestWriteDetail(current, response));
    } });
    onClose();
  };
  return (
    <MarkdownEditor value={draft} onChange={onDraftChange} repository={pr.repo} suggestion={suggestion}
      textareaRef={textareaRef} autoFocus={autoFocus} ariaLabel="Edit comment" pictures={{ page: pr.htmlUrl, until: 'you save it' }} preview={preview} onPreviewChange={setPreview}
      error={error} onSubmit={save}
      betterWords={<BetterWordsButton text={draft} textareaRef={textareaRef} repository={pr.repo} disabled={preview}
        onError={failure => setError(failure === null ? '' : errorMessage(failure))} />}>
      <Button variant="ghost" type="button" onClick={onClose}>Cancel</Button>
      <Button type="button" disabled={!canSave} onClick={save}>Update comment</Button>
    </MarkdownEditor>
  );
}

const codeLine = (row: DiffRow, left: boolean): ReviewCommentLine => ({
  lineNumber: left ? row.oldLine : row.newLine,
  prefix: row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' ',
  text: row.content,
});

/** The commented lines of a range, read from a thread's diff_hunk or from a whole-file patch of several hunks. */
export function commentedCodeLines(patch: string | null, side: string | null, startLine: number | null, endLine: number | null): ReviewCommentLine[] {
  if (endLine === null) return [];
  const left = side?.toUpperCase() === 'LEFT';
  const first = startLine ?? endLine;
  return parseUnifiedDiff(patch).flatMap(hunk => hunk.rows)
    .map(row => codeLine(row, left))
    .filter(line => line.lineNumber !== null && line.lineNumber >= first && line.lineNumber <= endLine);
}

/** A one-line thread's card shows this many rows above its line, where its diff_hunk has them. */
const ROWS_ABOVE = 5;

/** The code a thread's card shows, as GitHub shows a thread: a range just its lines, one line marked under the rows above it. */
export function threadCodeLines(payload: PullTimelinePayloadDto): ReviewCommentLine[] {
  const range = threadHunkRange(payload);
  if (range === null || range.start !== range.end) return threadCommentedLines(payload);
  const left = payload.side?.toUpperCase() === 'LEFT';
  const rows = parseUnifiedDiff(payload.diffHunk).flatMap(hunk => hunk.rows);
  const at = rows.findIndex(row => (left ? row.oldLine : row.newLine) === range.end);
  const first = Math.max(0, at - ROWS_ABOVE);
  return at === -1 ? [] : rows.slice(first, at + 1).map((row, index) => ({ ...codeLine(row, false), oldLine: row.oldLine, covered: first + index === at }));
}

/** A thread's range in its own diff_hunk, which GitHub records as the diff at the comment's original commit. */
function threadHunkRange(payload: PullTimelinePayloadDto): { start: number; end: number } | null {
  const end = payload.originalLine ?? payload.line;
  if (end === null) return null;
  return { start: (payload.originalLine !== null ? payload.originalStartLine : payload.startLine) ?? end, end };
}

/** The code a review thread comments on, as its diff_hunk recorded it. */
export function threadCommentedLines(payload: PullTimelinePayloadDto): ReviewCommentLine[] {
  const range = threadHunkRange(payload);
  return range === null ? [] : commentedCodeLines(payload.diffHunk, payload.side, range.start, range.end);
}

/** The head-side lines a RIGHT review thread's suggestion replaces. */
export function reviewThreadSuggestion(payload: PullTimelinePayloadDto): SuggestionBase | undefined {
  const range = threadHunkRange(payload);
  if (payload.side?.toUpperCase() !== 'RIGHT' || !payload.diffHunk || range === null) return undefined;
  const lines = threadCommentedLines(payload);
  return {
    startLine: payload.line !== null ? payload.startLine ?? payload.line : range.start,
    lines: lines.length > 0 && lines.length === range.end - range.start + 1 ? lines.map(line => line.text) : null,
  };
}

/** The other issue or pull request an event names. */
function SourceLink({ payload }: { payload: PullTimelinePayloadDto }) {
  return <GitHubReferenceLink href={payload.sourceUrl}>{payload.sourceTitle ?? `#${payload.sourceNumber ?? ''}`}</GitHubReferenceLink>;
}

function eventText(activity: Activity, activities: Activity[], headRef: string | null, webBaseUrl: string) {
  const p = activity.payload;
  switch (activity.eventType) {
    case 'labeled':
    case 'unlabeled': {
      const changes = ([['added', 'labeled'], ['removed', 'unlabeled']] as const)
        .map(([verb, type]) => ({ verb, labels: activities.filter(each => each.eventType === type) })).filter(({ labels }) => labels.length > 0);
      return changes.map(({ verb, labels }, index) => <Fragment key={verb}>{index > 0 && ' and '}{verb}{labels.map(label =>
        <Fragment key={label.remoteId ?? label.payload.label}>{' '}<LabelBadge name={label.payload.label ?? 'label'} color={label.payload.labelColor} /></Fragment>)}</Fragment>);
    }
    case 'renamed': return <>changed the title from <del>{p.renameFrom}</del> to <strong>{p.renameTo}</strong></>;
    case 'cross-referenced': return <>mentioned this in <SourceLink payload={p} /></>;
    case 'sub_issue_added':
    case 'sub_issue_removed': {
      const verb = activity.eventType === 'sub_issue_added' ? 'added' : 'removed';
      return activities.length > 1 ? <>{verb} {activities.length} sub-issues</> : p.sourceNumber === null ? <>{verb} a sub-issue</> : <>{verb} the sub-issue <SourceLink payload={p} /></>;
    }
    case 'parent_issue_added': return p.sourceNumber === null ? <>added a parent issue</> : <>added this to <SourceLink payload={p} /></>;
    case 'parent_issue_removed': return p.sourceNumber === null ? <>removed the parent issue</> : <>removed this from <SourceLink payload={p} /></>;
    case 'review_requested': {
      const reviewers = [...new Set(activities
        .map(item => item.payload.requestedReviewer)
        .filter((reviewer): reviewer is string => typeof reviewer === 'string' && reviewer.length > 0))]
        .sort((left, right) => left.localeCompare(right));
      if (reviewers.length === 0) return <>requested a review</>;
      return <>requested a review from {reviewers.slice(0, 3).map((reviewer, index) => {
        const [owner, team] = reviewer.split('/');
        const href = team ? `${webBaseUrl}/orgs/${encodeURIComponent(owner)}/teams/${encodeURIComponent(team)}`
          : `${webBaseUrl}/${encodeURIComponent(reviewer)}`;
        return <span key={reviewer}>{index === 0 ? '' : index === reviewers.length - 1 ? ' and ' : ', '}
          <a href={href} onClick={event => { event.preventDefault(); void openWebLink(href); }}><PersonLogin login={reviewer} within /></a>
        </span>;
      })}{reviewers.length > 3 && ` and ${reviewers.length - 3} other ${reviewers.length === 4 ? 'reviewer' : 'reviewers'}`}</>;
    }
    case 'review_request_removed': return <>removed a review request</>;
    case 'assigned': return <>assigned{p.assignee ? <> <strong>{p.assignee}</strong></> : null}</>;
    case 'unassigned': return <>unassigned{p.assignee ? <> <strong>{p.assignee}</strong></> : null}</>;
    case 'milestoned': return <>added this to the <strong>{p.milestoneTitle}</strong> milestone</>;
    case 'demilestoned': return <>removed this from the <strong>{p.milestoneTitle}</strong> milestone</>;
    case 'added_to_merge_queue': return <>added this to the merge queue</>;
    case 'removed_from_merge_queue': return <>removed this from the merge queue</>;
    case 'auto_merge_enabled':
    case 'auto_rebase_enabled':
    case 'auto_squash_enabled': return <>enabled merge when ready</>;
    case 'auto_merge_disabled': return <>cancelled merge when ready</>;
    case 'head_ref_force_pushed': return <>force-pushed the branch{activities.length > 1 ? ` ${activities.length} times` : ''}</>;
    case 'head_ref_deleted': return <>deleted the {headRef ? <TimelineCode>{headRef}</TimelineCode> : 'head'} branch</>;
    case 'convert_to_draft': return <>converted this pull request to draft</>;
    case 'ready_for_review': return <>marked this pull request ready for review</>;
    case 'closed': return <>closed this</>;
    case 'merged': return <>merged</>;
    case 'reopened': return <>reopened this</>;
    case 'review_thread': return <>commented</>;
    case 'system':
    case 'system_note':
    case 'ci_autofix': return <>{activity.body ?? 'updated this pull request'}</>;
    default: return <>{activity.eventType.replaceAll('_', ' ')}</>;
  }
}

type CardActions = {
  link: string;
  markdown: string;
  onQuote?: () => void;
  editLabel?: string;
  onEdit?: () => void;
};

export function CardHeader({ actor, avatarUrl, bot = false, timestamp, mark, verdict = null, reaction, tools, actions }: {
  actor: string;
  avatarUrl?: string | null;
  bot?: boolean;
  timestamp: string | null;
  /** What became of words that are on their way, in the place of their time and of everything that can be done with them once they are there. */
  mark?: ReactNode;
  verdict?: ReviewVerdict | null;
  reaction?: ReactionAction;
  /** Between the reactions and the menu. */
  tools?: ReactNode;
  actions?: CardActions;
}) {
  return (
    <header className="pr-card__header">
      <UserAvatar login={actor} avatarUrl={avatarUrl} size={20} showLogin />
      {bot && <span className="pr-bot">bot</span>}
      {verdict !== null && <span className="pr-verdict" data-tone={verdict.tone} title={verdict.title}><verdict.Icon size={14} aria-hidden="true" />{verdict.words}</span>}
      {mark ?? (timestamp && <time>{relativeTime(timestamp)}</time>)}
      {!mark && (reaction || tools || actions) && <div className="pr-card__menu">
        {reaction && <ReactionPicker action={reaction} />}
        {tools}
        {actions && <CardActionsMenu actions={actions} />}
      </div>}
    </header>
  );
}

function CardActionsMenu({ actions }: { actions: CardActions }) {
  const [open, setOpen] = useState(false);
  const opened = useOpened(open);
  const { share, asking } = useShareToChat();

  const close = () => setOpen(false);
  const menu = useMenu(close, true);

  const copy = (value: string, what?: string) => {
    close();
    void copied(value, what);
  };

  return (
    <div className={`pr-card-actions${open ? ' is-open' : ''}`}>
      <button type="button" className="pr-card-actions__trigger" aria-label="More actions"
        aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}><Ellipsis size={16} aria-hidden="true" /></button>
      {opened && <div ref={open ? menu : undefined} className="pr-card-actions__menu slate-menu" data-soft="menu" role="menu" aria-label="Comment actions" hidden={!open}>
        {actions.onEdit && <button type="button" role="menuitem" className="slate-menu__item" onClick={() => {
          actions.onEdit?.();
          close();
        }}><Pencil aria-hidden="true" />{actions.editLabel ?? 'Edit'}</button>}
        <button type="button" role="menuitem" className="slate-menu__item" onClick={() => copy(actions.link)}><Link aria-hidden="true" />Copy link</button>
        <button type="button" role="menuitem" className="slate-menu__item" onClick={() => copy(actions.markdown, 'Markdown copied')}><Copy aria-hidden="true" />Copy Markdown</button>
        {/* A chat draws a review comment with its lines; any other comment would show only its pull request. */}
        {share !== null && /#discussion_r\d+$/.test(actions.link) && <button type="button" role="menuitem" className="slate-menu__item" onClick={() => { close(); share(actions.link, actions.markdown); }}>
          <MessageSquareShare aria-hidden="true" />Share to chat</button>}
        {actions.onQuote && <button type="button" role="menuitem" className="slate-menu__item" onClick={() => { actions.onQuote?.(); close(); }}>
          <Quote aria-hidden="true" />Quote reply</button>}
      </div>}
      {asking}
    </div>
  );
}

// ponytail: one pending request at a time; asking to comment on another pull request first replaces it.
let commentRequest: string | null = null;

/** Has the next comment box drawn for this pull request take focus, as the Assistant's Comment opens it to write in. */
export function requestPullComment(repo: string, number: number): void {
  commentRequest = `${repo.toLowerCase()}#${number}`;
}
export type ComposerHandle = {
  quote: (body: string) => void;
  /** Puts words that were not sent back into the box, to be changed. */
  takeBack: (words: string) => void;
};

export function DiscussionComposer({
  ref,
  betterWords = false,
  viewer,
  workspaceId,
  candidates,
  repository,
  page,
  pullRequestNumber,
  closeLabel = 'Close pull request',
  onClose,
  onDraftChange,
  onSend,
}: {
  ref?: Ref<ComposerHandle>;
  betterWords?: boolean;
  viewer?: PullRequestViewer | null;
  workspaceId?: string;
  candidates: MentionCandidate[];
  repository: string;
  /** Where the host shows the pull request or issue. */
  page?: string | null;
  pullRequestNumber?: number;
  closeLabel?: string;
  onClose?: () => Promise<void>;
  /** Called as the composer settles, so a reply never posted stays findable. */
  onDraftChange?: () => void;
  /** Takes the words over at once and shows itself how sending them goes. Answers whether they were taken. */
  onSend: (body: string) => Promise<boolean>;
}) {
  const [body, setBody] = useReviewDraft('comment', '');
  const [preview, setPreview] = useState(false);
  /** What the button that closes said when it was pressed, while it works. */
  const [closing, setClosing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draftRevision, setDraftRevision] = useState(0);
  const hadDraft = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const command = usePrCommentCommand({ repository, number: pullRequestNumber, value: body, onChange: setBody, textareaRef });
  const mentions = useMentions({ repository, workspaceId, participants: candidates, value: body, onChange: setBody, textareaRef });
  useEffect(() => {
    if (pullRequestNumber === undefined || commentRequest !== `${repository.toLowerCase()}#${pullRequestNumber}`) return;
    commentRequest = null;
    focusComposer(textareaRef);
  }, [repository, pullRequestNumber]);
  useImperativeHandle(ref, () => ({
    quote: quoted => {
      setBody(current => appendQuotedReply(current, quoted));
      setPreview(false);
      mentions.dismiss();
      setError(null);
      focusComposer(textareaRef);
    },
    takeBack: words => {
      setBody(current => comeBack(words, current));
      setPreview(false);
      writeBehind(textareaRef, words);
    },
  }));
  useStillBox(textareaRef, rise);
  useEffect(() => {
    if (!onDraftChange || (!body && !hadDraft.current)) return;
    // An untouched composer must not clear the saved text from an earlier visit.
    hadDraft.current = true;
    const timer = window.setTimeout(onDraftChange, 1200);
    return () => window.clearTimeout(timer);
  }, [body, onDraftChange]);
  const post = (): Promise<boolean> => {
    command.dismiss();
    mentions.dismiss();
    setError(null);
    // The next comment starts where this one was written, also after a press on the button.
    keepWriting(textareaRef, preview, setPreview);
    setBody('');
    setDraftRevision(revision => revision + 1);
    return onSend(body.trim());
  };
  const closeWords = closing ?? (body.trim() ? 'Close with comment' : closeLabel);
  const close = async () => {
    if (!onClose) return;
    setClosing(closeWords);
    setError(null);
    // A draft goes out first, as GitHub's "Close with comment" does. One that was not taken says so itself, and leaves it open.
    try { if (body.trim() === '' || await post()) await onClose(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setClosing(null); }
  };
  const canPost = body.trim() !== '' && closing === null && !command.loading;
  return (
    <section className="pr-composer" data-main-composer="">
      <CommentHeading viewer={viewer}>Add a comment</CommentHeading>
      <MarkdownComposer value={body} repository={repository} pictures={{ page: page ?? null, until: 'you comment' }} preview={preview} textareaRef={textareaRef} onChange={setBody} busy={closing !== null}
        onPreviewChange={next => {
          setPreview(next);
          if (next) { mentions.dismiss(); command.dismiss(); }
        }}
        field={<>
          <textarea ref={textareaRef} className="agt-compose__input" value={body} aria-label="Add a comment" placeholder="Add your comment here…" rows={1} hidden={preview}
            readOnly={closing !== null}
            {...command.inputProps}
            {...(mentions.open ? mentions.inputProps : {})}
            onBlur={() => { mentions.dismiss(); command.dismiss(); }}
            onChange={event => {
              command.change(event);
              setError(null);
              mentions.change(event.target);
            }}
            onKeyDown={event => {
              // Ahead of the mention list, whose plain Enter would otherwise take Cmd+Enter as a pick.
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault();
                if (canPost) void post();
                return;
              }
              if (command.keyDown(event)) return;
              mentions.keyDown(event);
            }} />
          {command.suggestion}
          {mentions.list}
        </>}
        notice={error && <span className="pr-composer__error" role="alert">{error}</span>}
        betterWords={betterWords && <BetterWordsButton key={draftRevision} text={body} textareaRef={textareaRef}
          repository={repository} workspaceId={workspaceId}
          disabled={preview || closing !== null || command.loading}
          onError={failure => setError(failure === null ? null : errorMessage(failure))} />}>
        {onClose && <Button variant="outline" type="button" className={`pr-composer__close${pullRequestNumber === undefined ? ' is-issue' : ''}`}
          pending={closing !== null} disabled={command.loading} onClick={() => { void close(); }}>
          {pullRequestNumber === undefined ? <CircleCheck aria-hidden="true" /> : <GitPullRequestClosed aria-hidden="true" />}
          {closeWords}</Button>}
        <Button type="button" title="Comment (⌘Enter)" disabled={!canPost} onClick={() => { void post(); }}>Comment</Button>
      </MarkdownComposer>
    </section>
  );
}

export function appendQuotedReply(draft: string, body: string) {
  const normalized = body.replaceAll('\r\n', '\n').replace(/^\n+|\n+$/g, '');
  const quote = normalized.split('\n').map(line => `> ${line}`).join('\n');
  const existing = draft.trimEnd();
  return `${existing}${existing ? '\n\n' : ''}${quote}\n\n`;
}

const RISE: KeyframeAnimationOptions = { duration: 180, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };

/** What came into the conversation over the box that stayed rises from behind it. */
function rise(box: HTMLElement, by: number): void {
  if (by <= 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  box.closest('.pr-composer')?.previousElementSibling?.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], RISE);
}

/** Puts the keyboard behind the words that came back to a box, once they are drawn. */
export function writeBehind(textarea: RefObject<HTMLTextAreaElement | null>, words: string): void {
  requestAnimationFrame(() => {
    textarea.current?.focus({ preventScroll: true });
    textarea.current?.setSelectionRange(words.length, words.length);
  });
}

/**
 * Keeps what the user wrote into the conversation and the host has not taken in Recent, tagged "Never posted" in Words
 * mode. Posting clears it, because the reply is no longer the one that got away.
 */
function saveDraft(pr: PullRequestDto) {
  const body = [...unconfirmedComments(pr), wordsOf(pr).read('comment')].filter(Boolean).join('\n\n');
  return window.bridge.saveRecentDraft({ type: 'PULL_REQUEST', repo: pr.repo, number: pr.number, body })
    .catch(() => {
      // Losing a draft record is never worth interrupting the composer.
    });
}

export async function submitPullRequestComment(
  bridge: Pick<Bridge, 'commentPr'>,
  repo: string,
  number: number,
  body: string,
  onDetailChange: (detail: PullRequestDetailDto) => void,
) {
  const detail = await bridge.commentPr(repo, number, body);
  onDetailChange(detail);
  recordAttentionAction(pullRequestAttentionKey(detail), 'comment');
}

type ReviewVerdict = { words: string; Icon: LucideIcon; tone: TimelineTone; title?: string };

/** What a review decided, after its author's name; null for one that only comments. */
function reviewVerdict({ state, authorCanPush }: PullTimelinePayloadDto): ReviewVerdict | null {
  switch (state?.toUpperCase()) {
    // Like GitHub, an approval from someone who cannot push stays grey: it does not count toward merging.
    case 'APPROVED': return authorCanPush === false ? { words: 'approved these changes', Icon: Check, tone: 'neutral', title: 'Approved without write access' }
      : { words: 'approved these changes', Icon: Check, tone: 'success' };
    case 'CHANGES_REQUESTED': return { words: 'requested changes', Icon: FileDiff, tone: 'destructive' };
    case 'DISMISSED': return { words: 'left a review, now dismissed', Icon: Eye, tone: 'neutral' };
    default: return null;
  }
}

/** Puts the cursor in a composer once it is drawn, behind what is written there, and brings it into view. */
function focusComposer(textarea: RefObject<HTMLTextAreaElement | null>): void {
  requestAnimationFrame(() => {
    const box = textarea.current;
    if (box === null) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}
