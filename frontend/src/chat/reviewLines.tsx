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
import { CircleCheck, CircleX, FileDiff, GitCommitHorizontal, GitMerge, GitPullRequestArrow, GitPullRequestClosed } from 'lucide-react';
import type { ChatMessage } from '@shifting/remote/contracts';
import { clock, plural } from '@shifting/ui/displayText';
import { SystemMessage } from '@shifting/ui/slate';
import type { GitHubReference, GitHubReferencePreview } from '../githubReference';
import { ReferenceLink } from '../pulls/MarkdownBody';
import { PullRequestStateIcon } from '../pulls/PullRequestStateIcon';
import { pullState } from './LinkCards';
import { itemKey, linksOf, topicAbout } from './links';
import { checksSeen } from './previews';
import { showsWork, stepOf, workPull, type WorkMessage } from './work';

/**
 * What happened on GitHub to a pull request the chat mentions: someone approved it, asked for changes, merged it, and so on. Each app adds these
 * itself from what it reads there, so the server never learns of them, and nobody sees one of a pull request they can't open.
 */
export type ReviewLine = { id: string; who: string; did: keyof typeof DID; at: number; reference: GitHubReference; pull: { state: string; draft: boolean };
  /** An approval that doesn't count toward merging, from someone who can't push. */ uncounted: boolean;
  /** How many commits it stands for. */ count?: number;
  /** Which checks failed. */ checks?: string[] };

const DID = {
  APPROVED: { words: 'approved', Icon: CircleCheck, tone: 'success' },
  CHANGES_REQUESTED: { words: 'asked for changes on', Icon: FileDiff, tone: 'destructive' },
  MERGED: { words: 'merged', Icon: GitMerge, tone: 'merged' },
  CLOSED: { words: 'closed', Icon: GitPullRequestClosed, tone: 'destructive' },
  READY: { words: 'marked', Icon: GitPullRequestArrow, tone: '' },
  PUSHED: { words: 'pushed', Icon: GitCommitHorizontal, tone: '' },
  FAILED: { words: 'Checks failed on', Icon: CircleX, tone: 'destructive' },
  PASSED: { words: 'Checks pass again on', Icon: CircleCheck, tone: 'success' },
} as const;
const HAPPENED: Record<string, keyof typeof DID> = { merged: 'MERGED', closed: 'CLOSED', ready_for_review: 'READY', committed: 'PUSHED', APPROVED: 'APPROVED', CHANGES_REQUESTED: 'CHANGES_REQUESTED' };

/** What these messages mention on GitHub, and since when; what a topic is about counts from its first message. */
export function mentions(messages: readonly ChatMessage[], topic?: string): Map<string, { reference: GitHubReference; since: number }> {
  const found = new Map<string, { reference: GitHubReference; since: number }>();
  const about = topic === undefined ? null : topicAbout(topic);
  if (about !== null && messages.length > 0) found.set(itemKey(about.reference), { reference: about.reference, since: messages[0].sentAt });
  for (const message of messages) {
    for (const link of linksOf(message)) if (link.kind !== 'page' && !found.has(itemKey(link.reference))) found.set(itemKey(link.reference), { reference: link.reference, since: message.sentAt });
  }
  return found;
}

/** That a pull request's checks failed since this Mac saw it, and that they pass again. */
function checkLines(key: string): Pick<ReviewLine, 'did' | 'at' | 'checks'>[] {
  const seen = checksSeen.get(key);
  return seen === undefined ? [] : [{ did: 'FAILED', at: seen.at, checks: seen.checks }, ...seen.passedAt === undefined ? [] : [{ did: 'PASSED' as const, at: seen.passedAt }]];
}

/** What happened to them after that and up to `until`, in order, as far as they were read. Pushes in a row are one line, where the last one was. */
export function reviewLines(mentioned: ReturnType<typeof mentions>, previewOf: (reference: GitHubReference) => GitHubReferencePreview | null | undefined, until = Infinity): ReviewLine[] {
  return [...mentioned].flatMap(([key, { reference: { owner, repo, number }, since }]) => {
    const preview = previewOf({ kind: 'pull', owner, repo, number, href: '' });
    if (preview?.kind !== 'pull') return [];
    const { detail } = preview;
    const line = (did: ReviewLine['did'], who: string, at: number, more: Partial<ReviewLine> = {}): ReviewLine => ({ id: `${key}:${did}:${who}:${at}`, who, did, at,
      reference: { kind: 'pull', owner, repo, number, href: `https://github.com/${owner}/${repo}/pull/${number}` }, pull: { state: pullState(detail), draft: detail.draft }, uncounted: false, ...more });
    const merged = detail.recentActivity.find(({ eventType }) => eventType === 'merged')?.timestamp;
    // A commit has its writer's name and not who they are on GitHub: whoever wrote the first ones opened it.
    const first = detail.recentActivity.find(({ eventType }) => eventType === 'committed')?.actor;
    const happened = detail.recentActivity.flatMap(({ actor, eventType, timestamp, payload }): ReviewLine[] => {
      const did = HAPPENED[eventType === 'reviewed' ? payload.state?.toUpperCase() ?? '' : eventType];
      // GitHub closes what it merges.
      return did === undefined || did === 'CLOSED' && timestamp === merged ? [] : [line(did, did !== 'PUSHED' ? actor : actor === first ? detail.author ?? '' : '', Date.parse(timestamp ?? ''), { uncounted: payload.authorCanPush === false, ...did === 'PUSHED' ? { count: 1 } : {} })];
    });
    return [...happened, ...checkLines(key).map(({ did, at, checks }) => line(did, '', at, { checks }))].filter(({ at }) => at > since && at <= until).sort((one, next) => one.at - next.at)
      .reduce<ReviewLine[]>((lines, next) => {
        const last = lines.at(-1);
        if (next.did !== 'PUSHED' || last?.did !== 'PUSHED') return [...lines, next];
        return [...lines.slice(0, -1), { ...next, count: (last.count ?? 0) + 1, who: last.who === next.who ? next.who : '' }];
      }, []);
  }).sort((one, next) => one.at - next.at);
}

/** The card that already says this, if one does: whose review ended so, or which agent pushed. */
export function saidBy(line: ReviewLine, cards: readonly WorkMessage[]): WorkMessage | undefined {
  return cards.find(({ from, work }) => {
    if (itemKey(workPull(work)) !== itemKey(line.reference)) return false;
    const post = stepOf(work, 'post'), push = stepOf(work, 'push');
    if (line.did === 'APPROVED' || line.did === 'CHANGES_REQUESTED') return post !== undefined && from.login.toLowerCase() === line.who.toLowerCase() && Math.abs(post.at - line.at) < 60_000;
    return line.did === 'PUSHED' && push !== undefined && line.at >= work.steps[0].at && line.at <= push.at + 60_000;
  });
}

export const cardsIn = (messages: readonly ChatMessage[]): WorkMessage[] => messages.filter(showsWork);

/** The approvals under which the next step of a pull request stands: its last one that counts, unless somebody asked for changes since, or it was merged or closed. */
export function nextSteps(lines: readonly ReviewLine[]): Set<string> {
  const under = new Map<string, string>();
  for (const { id, did, reference, uncounted } of lines) {
    if (did === 'CHANGES_REQUESTED' || did === 'MERGED' || did === 'CLOSED') under.delete(itemKey(reference));
    else if (did === 'APPROVED' && !uncounted) under.set(itemKey(reference), id);
  }
  return new Set(under.values());
}

export function ReviewRow({ line: { who, did, at, reference, pull, uncounted, count, checks }, you }: { line: ReviewLine; you: string }) {
  const { words, Icon, tone } = DID[did];
  const by = who.toLowerCase() === you.toLowerCase() ? 'You' : who;
  const lead = did === 'FAILED' || did === 'PASSED' ? words : did !== 'PUSHED' ? `${by} ${words}` : by === '' ? `${plural(count ?? 1, 'commit')} pushed to` : `${by} pushed ${plural(count ?? 1, 'commit')} to`;
  const after = did === 'READY' ? ' as ready for review' : checks === undefined || checks.length === 0 ? '' : `: ${checks[0]}${checks.length > 1 ? ` and ${checks.length - 1} more` : ''}`;
  return <SystemMessage icon={<Icon className={uncounted || tone === '' ? undefined : `chat-did is-${tone}`} />} time={clock(at)} dateTime={new Date(at).toISOString()}>
    <span title={did === 'APPROVED' && uncounted ? 'Approved without write access' : undefined}>{lead} </span>
    <ReferenceLink reference={reference} icon={false}><PullRequestStateIcon size={14} pullRequest={pull} />#{reference.number}</ReferenceLink>
    {after !== '' && <span title={checks?.join(', ')}>{after}</span>}
  </SystemMessage>;
}
