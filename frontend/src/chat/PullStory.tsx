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
import type { ChatMessage } from '@shifting/remote/contracts';
import { plural } from '@shifting/ui/displayText';
import { Timeline, TimelineItem } from '@shifting/ui/slate';
import type { GitHubReference } from '../githubReference';
import type { PullRequestDetailDto } from '../types';
import { itemKey, mentions } from './links';
import { listTime } from './model';
import { cardsIn, reviewLines, saidBy, type ReviewLine } from './reviewLines';
import { lasted, stepOf, workPull } from './work';
import { AgentFace, PersonFace } from './WorkCard';

/** One thing that happened: someone, or their agent, did something; `login` is empty where GitHub itself says it. */
export type StoryLine = { id: string; at: number; login: string; agent?: 'dev' | 'review'; did: string };

const LINES: Record<Exclude<ReviewLine['did'], 'PUSHED' | 'MERGED'>, string> = { APPROVED: 'approved', CHANGES_REQUESTED: 'asked for changes', CLOSED: 'closed it', READY: 'marked it as ready for review', FAILED: 'Checks failed', PASSED: 'Checks pass again' };

/** What happened with a pull request since it was first mentioned here, from the chat, from GitHub and from the work shown here; and how long it took until the merge. */
export function storyOf(messages: readonly ChatMessage[], reference: GitHubReference, detail: PullRequestDetailDto): { lines: StoryLine[]; took?: number } {
  const key = itemKey(reference);
  const first = messages.find(message => mentions([message]).has(key));
  const since = first?.sentAt ?? messages[0]?.sentAt;
  if (since === undefined) return { lines: [] };
  const cards = cardsIn(messages).filter(({ work }) => itemKey(workPull(work)) === key);
  const lines: StoryLine[] = first === undefined ? [] : [{ id: first.id, at: since, login: first.from.login, did: 'shared it here' }];
  for (const { id, from: { login }, work } of cards) {
    const agent = !work.agent ? undefined : work.kind === 'review' ? 'review' as const : 'dev' as const;
    const read = stepOf(work, 'read'), push = stepOf(work, 'push');
    if (agent !== 'review') lines.push({ id: `${id} start`, at: work.steps[0].at, login, agent, did: work.kind === 'review' ? 'started to review it' : 'started on it' });
    else if (read !== undefined) lines.push({ id: `${id} read`, at: read.at, login, agent, did: work.again ? 'read what changed' : 'read it' });
    if (push !== undefined) lines.push({ id: `${id} push`, at: push.at, login, agent, did: `pushed ${plural(push.count ?? 1, 'commit')}` });
  }
  const said = new Map<number, { at: number; login: string; where: string; count: number }>();
  for (const { eventType, payload: { comments: [comment], path, line, originalLine } } of detail.recentActivity) {
    const at = Date.parse(comment?.timestamp ?? '');
    if (eventType !== 'review_thread' || comment === undefined || !(at >= since - 60_000)) continue;
    const review = comment.reviewId ?? comment.remoteId ?? at;
    const known = said.get(review);
    said.set(review, known !== undefined ? { ...known, count: known.count + 1 } : { at, login: comment.actor ?? 'Someone', count: 1, where: path === null ? 'it' : `${path.split('/').at(-1)}${(line ?? originalLine) === null ? '' : `:${line ?? originalLine}`}` });
  }
  for (const [review, { at, login, where, count }] of said) lines.push({ id: `comments ${review}`, at, login, did: count === 1 ? `commented on ${where}` : `left ${count} comments` });
  const happened = reviewLines(new Map([[key, { reference, since }]]), () => ({ kind: 'pull', detail }));
  for (const line of happened) {
    // Its review and what an agent pushed are on its card, but how the review ended is part of the story.
    if (line.did === 'PUSHED' && saidBy(line, cards) !== undefined) continue;
    lines.push({ id: line.id, at: line.at, login: line.who, did: line.did === 'PUSHED' ? `pushed ${plural(line.count ?? 1, 'commit')}` : line.did === 'MERGED' ? `merged it into ${detail.baseRef ?? 'its base'}` : `${LINES[line.did]}${line.checks === undefined || line.checks.length === 0 ? '' : `: ${line.checks[0]}`}` });
  }
  const merged = happened.find(({ did }) => did === 'MERGED');
  return { lines: lines.sort((one, next) => one.at - next.at), ...merged === undefined ? {} : { took: merged.at - since } };
}

/** The whole way of a pull request through this chat, under its row beside it. */
export default function PullStory({ messages, reference, detail }: { messages: readonly ChatMessage[]; reference: GitHubReference; detail: PullRequestDetailDto }) {
  const { lines, took } = storyOf(messages, reference, detail);
  const now = Date.now();
  return <div className="chat-story">
    <Timeline>{lines.map(({ id, at, login, agent, did }) => <TimelineItem key={id} icon={agent !== undefined ? <AgentFace review={agent === 'review'} size={20} /> : login === '' ? undefined : <PersonFace login={login} size={20} />}
      actor={login === '' ? undefined : agent === undefined ? login : `${login}’s agent`} action={did} aside={<time dateTime={new Date(at).toISOString()}>{listTime(at, now)}</time>} />)}</Timeline>
    {took !== undefined && <p>From sharing it to the merge: {lasted(took) || '1m'}</p>}
  </div>;
}
