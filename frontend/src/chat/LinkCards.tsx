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
import { useMemo, useRef } from 'react';
import { CircleDot, UsersRound } from 'lucide-react';
import { plural } from '@shifting/ui/displayText';
import { ago } from '@shifting/ui/relativeTime';
import { PullRequestSummary } from '@shifting/ui/slate';
import { openGitHubReference, type GitHubReferencePreview } from '../githubReference';
import CodeExcerpt from '../pulls/CodeExcerpt';
import MarkdownBody from '../pulls/MarkdownBody';
import { checkTotals } from '../pulls/MergeBox';
import { reviewThreadSuggestion, threadCodeLines } from '../pulls/PullOverview';
import { PullRequestStateIcon, pullRequestState } from '../pulls/PullRequestStateIcon';
import { ReviewThreadCard, ReviewThreadCodeTitle, ReviewThreadMessage } from '../pulls/ReviewThreadCard';
import type { PullRequestDetailDto, PullTimelineCommentDto, PullTimelinePayloadDto } from '../types';
import UserAvatar from '../UserAvatar';
import { chatLinks, MOST_CARDS, type ChatLink } from './links';
import { joinCode, joinRoute } from './model';
import { usePreview } from './previews';
import { ResolveInChat, useResolve } from './ResolveInChat';
import { FixInChat, ReviewInChat, useReviewable } from './StartInChat';

type ItemLink = Exclude<ChatLink, { kind: 'page' }>;

/** A card for each pull request, issue and review comment a message links, or of those only what `keys` names, as GitHub has it now. What you can't see stays a link. */
export default function LinkCards({ text, keys, conversation }: { text: string; /** A key a line. */ keys?: string; /** Where it's said, for what can be started from there. */ conversation?: string }) {
  const links = useMemo(() => chatLinks(text).filter((link): link is ItemLink => link.kind !== 'page' && (keys === undefined || keys.split('\n').includes(link.key))).slice(0, MOST_CARDS), [text, keys]);
  const code = joinCode(text);
  return <>{links.map(link => <LinkCard key={link.key} link={link} conversation={conversation} />)}
    {code !== null && <div className="chat-embed"><a className="chat-pick" href={joinRoute(code)}><UsersRound size={16} aria-hidden="true" /><span className="chat-two"><span>Invite to a group</span>
      <span className="chat-muted chat-small">See who is in it before you join</span></span></a></div>}</>;
}

function LinkCard({ link, conversation }: { link: ItemLink; conversation: string | undefined }) {
  const place = useRef<HTMLDivElement>(null);
  const preview = usePreview(link.reference, place, link.kind === 'comment');
  // Always there, so it's known when the message comes on screen; it takes no room until it holds a card.
  return <div ref={place} className="chat-embed">{preview != null && <Card link={link} preview={preview} conversation={conversation} />}</div>;
}

function Card({ link, preview, conversation }: { link: ItemLink; preview: GitHubReferencePreview; conversation: string | undefined }) {
  const { reference } = link;
  const review = useReviewable(reference, preview.kind === 'pull' ? preview.detail : null, link.kind === 'comment' ? undefined : conversation);
  const repo = `${reference.owner}/${reference.repo}`;
  const open = () => void openGitHubReference(reference, preview);
  if (preview.kind === 'issue') {
    const { title, state, author, updatedAt } = preview.issue;
    return <div className="chat-embed__box slate-prs">
      <div className="slate-prs-head"><IssueIcon state={state} /><button type="button" className="slate-prs-title" onClick={open}>{title} <span className="slate-prs-num">#{reference.number}</span></button></div>
      <p className="slate-prs-meta">{repo} · {stateWord(preview)} · <span className="slate-prs-author">{author}</span> · updated {ago(updatedAt)}</p>
    </div>;
  }
  const { detail } = preview;
  const found = link.kind === 'comment' ? linkedComment(detail, link.comment) : null;
  if (found !== null) return <CommentCard link={link} detail={detail} {...found} conversation={conversation} onOpen={open} />;
  const checks = checkTotals(detail.checkRuns);
  const total = checks.passed + checks.failed + checks.pending;
  const state = pullState(detail);
  const summary = <PullRequestSummary className={review === null ? 'chat-embed__box' : undefined} state={state} title={detail.title ?? repo} number={reference.number} repo={repo}
    author={detail.author ?? undefined} base={detail.baseRef ?? ''} head={detail.headRef ?? ''} additions={detail.additions} deletions={detail.deletions} files={detail.changedFiles}
    checks={total === 0 ? undefined : { passed: checks.passed, total, running: checks.pending }}
    reviews={detail.reviewers.some(reviewer => reviewer.state.toUpperCase() === 'CHANGES_REQUESTED') ? 'Changes requested'
      : detail.approvalCount > 0 ? plural(detail.approvalCount, 'approval') : undefined} onOpen={open} />;
  return review === null || conversation === undefined ? summary : <div className="chat-embed__box chat-embed__pull">{summary}<footer>
    <ReviewInChat {...review} reference={reference} detail={detail} conversation={conversation} className="lrc__action" />
    <button type="button" className="lrc__action" onClick={() => void window.bridge.openInAppBrowser(`https://github.com/${repo}/pull/${reference.number}`, undefined, true)}>Open on GitHub</button>
  </footer></div>;
}

/** A review comment with the lines it's about, drawn as the pull request page draws its thread. */
function CommentCard({ link, detail, payload, comment, conversation, onOpen }: { link: ItemLink; detail: PullRequestDetailDto; payload: PullTimelinePayloadDto; comment: PullTimelineCommentDto; conversation: string | undefined; onOpen: () => void }) {
  const lines = threadCodeLines(payload);
  const resolve = useResolve(link.reference, detail, payload);
  const { resolved } = resolve;
  return <ReviewThreadCard defaultOpen resolved={resolved} outdated={payload.outdated}
    title={<ReviewThreadCodeTitle path={payload.path} line={payload.line ?? payload.originalLine} startLine={payload.line === null ? payload.originalStartLine : payload.startLine} />}
    badges={<span className="lrc__note" title={detail.title ?? undefined}>#{link.reference.number}</span>}
    code={lines.length > 0 && <div className="chat-embed__code"><CodeExcerpt path={payload.path} lines={lines} /></div>}
    controls={<footer className="lrc__foot">
      {conversation !== undefined && comment.actor?.toLowerCase() !== detail.author?.toLowerCase() && <FixInChat reference={link.reference} detail={detail} comments={[{ payload: { ...payload, resolved }, comment }]} conversation={conversation} className="lrc__action chat-start" />}
      <button type="button" className="lrc__action" onClick={onOpen}>Open pull request</button>
      <button type="button" className="lrc__action chat-out" onClick={() => void window.bridge.openInAppBrowser(link.href, undefined, true)}>Open on GitHub</button>
      {conversation !== undefined && <ResolveInChat {...resolve} detail={detail} conversation={conversation} />}
    </footer>}>
    <ReviewThreadMessage timestamp={comment.timestamp} author={<UserAvatar login={comment.actor ?? 'github'} avatarUrl={comment.actorAvatarUrl} size={20} showLogin />}>
      <MarkdownBody posted body={comment.body ?? ''} repository={`${link.reference.owner}/${link.reference.repo}`} suggestion={reviewThreadSuggestion(payload)} />
    </ReviewThreadMessage>
  </ReviewThreadCard>;
}

export function IssueIcon({ state, size = 16 }: { state: string; size?: number }) {
  return <CircleDot size={size} className={`chat-issue is-${state.toLowerCase()}`} aria-hidden="true" />;
}

/** How what is linked stands, as an icon that stays neutral until it is read. */
export function ItemIcon({ preview, size = 16 }: { preview: GitHubReferencePreview | null | undefined; size?: number }) {
  return preview?.kind === 'issue' ? <IssueIcon size={size} state={preview.issue.state} />
    : <PullRequestStateIcon size={size} pullRequest={preview == null ? null : { state: pullState(preview.detail), draft: preview.detail.draft }} />;
}

/** The review comment a link names, in its thread; null when the pull request no longer has it. */
export function linkedComment(detail: PullRequestDetailDto, id: number): { payload: PullTimelinePayloadDto; comment: PullTimelineCommentDto } | null {
  for (const { payload } of detail.recentActivity) {
    const comment = payload.comments.find(each => each.remoteId === id);
    if (comment !== undefined) return { payload, comment };
  }
  return null;
}

export function pullState(detail: PullRequestDetailDto): 'open' | 'draft' | 'merged' | 'closed' {
  const state = detail.mergedAt !== null ? 'merged' : pullRequestState({ state: detail.state?.toLowerCase() ?? 'open', draft: detail.draft });
  return state === null || state === 'queued' ? 'open' : state;
}

export const stateWord = (preview: GitHubReferencePreview): string => {
  const state = preview.kind === 'pull' ? pullState(preview.detail) : preview.issue.state.toLowerCase();
  return state.slice(0, 1).toUpperCase() + state.slice(1);
};
