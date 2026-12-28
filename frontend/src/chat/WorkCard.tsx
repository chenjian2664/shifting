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
import { useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, CircleCheck, CirclePlay, CircleStop, CircleX, EyeOff, FileDiff, FlaskConical, GitCommitHorizontal, Hand, ListChecks, MessageSquare, Moon, Pencil, Share2, SquareTerminal, UserRound, type LucideIcon } from 'lucide-react';
import type { ChatWork, ChatWorkStep } from '@shifting/remote/contracts';
import { clock, plural, shortSha } from '@shifting/ui/displayText';
import { AgentAvatar, Button, Spinner, Timeline, TimelineItem } from '@shifting/ui/slate';
import { ProviderIcon, providerBrand } from '../agents/ProviderIcon';
import Avatar from '../Avatar';
import { zoomReference } from '../githubReference';
import { sinceReview } from '../reviews/model';
import type { PullRequestDetailDto } from '../types';
import { useNow } from '../useNow';
import UserAvatar from '../UserAvatar';
import dev from './dev.svg';
import { linkedComment } from './LinkCards';
import { usePreview } from './previews';
import reviewer from './reviewer.svg';
import type { SharedWork } from './sharedWork';
import { FixInChat } from './StartInChat';
import { nowWords, restWords, stepOf, stepWords, workHead, workPull, workTime, type workLine, type Readers, type WorkMark, type WorkMessage } from './work';

const STEPS: Record<ChatWorkStep['what'], LucideIcon> = { start: CirclePlay, read: BookOpen, change: Pencil, test: FlaskConical, run: SquareTerminal, wait: Hand, check: ListChecks, person: UserRound, push: GitCommitHorizontal, post: MessageSquare };
const MARKS: Record<WorkMark, LucideIcon> = { done: CircleCheck, failed: CircleX, stopped: CircleStop, unshared: EyeOff, away: Moon, changes: FileDiff, commented: MessageSquare };
const TONES: Partial<Record<WorkMark, 'success' | 'destructive'>> = { done: 'success', failed: 'destructive', changes: 'destructive' };

/** Whose agent or review it is. An agent has the face it has in chats, with its provider's logo where it's your own; a reviewer's stands at its person's. */
function Face({ message: { from, work }, lane }: { message: WorkMessage; lane: string | undefined }) {
  if (work.kind !== 'review' && work.agent) return <AgentAvatar className="chat-work__face" size={32} icon={<img src={dev} alt="" />} providerMark={lane === undefined || providerBrand(lane) === null ? null : <ProviderIcon id={lane} />} />;
  return <span className="chat-work__by"><UserAvatar login={from.login} size={32} />{work.agent && <img src={reviewer} alt="" />}</span>;
}

/** The steps so far as small icons, up to what goes on now. */
function Trail({ work, needs }: { work: ChatWork; needs: boolean }) {
  const { steps, now } = work;
  const before = steps.filter((step, index) => index < steps.length - 1 || step.what !== now?.what);
  return <span className="chat-work__trail" role="img" aria-label={plural(before.length, 'step') + ' so far'}>
    {before.map(({ what }) => { const Icon = STEPS[what]; return <span key={what}><Icon aria-hidden="true" /></span>; })}
    <span className={needs ? 'is-needs' : 'is-now'}>{now?.what === 'wait' ? <Hand aria-hidden="true" /> : <Spinner size={14} />}</span>
  </span>;
}

const time = (at: number) => <time dateTime={new Date(at).toISOString()}>{clock(at)}</time>;

function Steps({ message, readers, now }: { message: WorkMessage; readers: Readers; now: number }) {
  const { work } = message;
  const { steps, end } = work;
  const rest = restWords(message, readers);
  const mine = message.from.id === readers.you.id;
  const said = steps.filter((step, index) => work.now === undefined || index < steps.length - 1 || step.what !== work.now.what);
  // What it ended with is a step of its own already where something came of it.
  const ends = rest !== null && !(end?.how === 'done' && (stepOf(work, 'push') ?? stepOf(work, 'post')) !== undefined);
  return <Timeline className="chat-work__steps">
    {said.map(step => { const Icon = STEPS[step.what]; return <TimelineItem key={step.what} icon={<Icon />} tone={step.passed === false ? 'destructive' : 'neutral'} aside={time(step.at)}
      action={<>{stepWords(step, message, readers)}{step.added !== undefined && <span className="chat-work__plus"> +{step.added}</span>}{step.removed !== undefined && <span className="chat-work__minus"> −{step.removed}</span>}</>} />; })}
    {ends && rest !== null ? <TimelineItem icon={<Icon mark={rest.mark} />} tone={TONES[rest.mark] ?? 'neutral'} action={rest.words} aside={time(end?.at ?? work.awaySince ?? now)} />
      : work.now !== undefined && rest === null && <TimelineItem icon={work.now.what === 'wait' ? <Hand /> : <Spinner size={14} />} tone={work.now.what !== 'wait' ? 'running' : mine ? 'needs' : 'neutral'} action={nowWords(message, readers, now, true)} aside="now" />}
  </Timeline>;
}

const Icon = ({ mark }: { mark: WorkMark }) => { const Mark = MARKS[mark]; return <Mark aria-hidden="true" />; };

/** The unresolved comments a review began, which its author can have fixed at once. */
export function commentsOf({ from, work }: WorkMessage, detail: PullRequestDetailDto): PullRequestDetailDto['recentActivity'] {
  return detail.recentActivity.filter(({ eventType, payload: { resolved, comments: [first] } }) => eventType === 'review_thread' && !resolved && first?.actor?.toLowerCase() === from.login.toLowerCase()
    && Date.parse(first.timestamp ?? '') >= work.steps[0].at);
}

/** Opens a pull request at what was pushed since this person reviewed it, or as it is where nobody can say. */
export function seeWhatChanged(detail: PullRequestDetailDto, login: string): void {
  const commits = sinceReview(detail.recentActivity, login)?.commits ?? [];
  zoomReference({ kind: 'pull', repo: detail.repo, number: detail.number, ...commits.length === 0 ? {} : { commits: { first: commits[0].sha, last: commits[commits.length - 1].sha } } });
}

/**
 * How far someone's work on a pull request is: whose it is and what it's about, then what goes on now, or unfolded each step with its time. It ends
 * with the next thing to do for whoever waited, and its own person finds here where it runs and who sees it.
 */
export default function WorkCard({ message, readers, share, conversation }: {
  message: WorkMessage;
  readers: Readers;
  /** Where it runs and that it's still shown, where that's this Mac. */
  share?: SharedWork;
  /** Where it's shown. */
  conversation: string;
}) {
  const { from, work } = message;
  const { now: doing, end } = work;
  const mine = from.id === readers.you.id;
  const rest = restWords(message, readers);
  const now = useNow(rest === null, 10_000);
  const [open, setOpen] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  const reference = workPull(work);
  const [comment] = work.comments;
  const preview = usePreview(reference, place, work.comments.length > 0);
  const detail = preview?.kind === 'pull' ? preview.detail : null;
  const found = work.comments.length === 1 && detail !== null ? linkedComment(detail, comment)?.payload : undefined;
  const { who, about } = workHead(message, readers);
  const line = found?.line ?? found?.originalLine;
  const where = found?.path === undefined || found.path === null ? null : `${found.path.split('/').at(-1)}${line == null ? '' : `:${line}`}`;
  const spent = workTime(work, now);
  const needs = mine && doing?.what === 'wait';
  const push = end?.how === 'done' ? stepOf(work, 'push') : undefined;
  const post = stepOf(work, 'post');
  const test = stepOf(work, 'test')?.passed;
  const source = share?.source;
  const show = source?.kind === 'task' ? () => zoomReference({ kind: 'task', taskId: source.taskId, workspaceId: source.workspaceId }) : null;
  const points = source?.kind === 'review' && doing?.what === 'person' ? () => zoomReference({ kind: 'review', reviewId: source.reviewId, workspaceId: source.workspaceId }) : null;
  const asked = detail !== null && !mine && post?.verdict === 'changes' && work.whom.includes(readers.you.id) ? commentsOf(message, detail) : [];
  const tail = needs && show !== null ? <Button type="button" size="sm" onClick={show}>Answer</Button>
    : points !== null ? <Button type="button" variant="outline" size="sm" onClick={points}>Open review</Button>
    : end !== undefined && show !== null ? <Button type="button" variant="ghost" size="sm" onClick={show}>Open task</Button>
      : push !== undefined && detail !== null && work.whom.includes(readers.you.id) ? <Button type="button" variant="outline" size="sm" onClick={() => seeWhatChanged(detail, readers.you.login)}>See what changed</Button>
        : asked.length > 0 && detail !== null ? <FixInChat reference={reference} detail={detail} comments={asked.map(({ payload }) => ({ payload, comment: payload.comments[0] }))} conversation={conversation}
          label={asked.length === 1 ? 'Fix' : asked.length === 2 ? 'Fix both' : `Fix all ${asked.length}`} /> : null;
  const live = share !== undefined && !share.over && end === undefined;
  return <div ref={place} className="chat-work" data-work={message.id}>
    <div className="chat-work__head">
      <Face message={message} lane={source?.kind === 'task' ? source.lane : undefined} />
      <span className="chat-two"><span className="chat-cut">{who}</span>
        {preview === null && !mine ? <span className="chat-muted chat-small chat-cut">Works on a pull request you can’t open</span>
          : <span className="chat-muted chat-small chat-cut" title={`${work.pull.replace('#', ' #')}${detail?.title == null ? '' : ` ${detail.title}`}`}>{about}{about.endsWith(' on ') && (where === null ? `#${reference.number}` : <code>{where}</code>)}</span>}</span>
      <button type="button" className="chat-work__fold" aria-expanded={open} aria-label={open ? 'Hide the steps' : 'Show the steps'} title={open ? 'Hide the steps' : 'Show the steps'} onClick={() => setOpen(!open)}>
        <span>{spent}</span>{open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}</button>
    </div>
    {open && <Steps message={message} readers={readers} now={now} />}
    {(!open || tail !== null) && <div className="chat-work__now" role="status">
      {rest === null ? <><Trail work={work} needs={needs} /><span className={`chat-work__words${doing?.what === 'wait' ? '' : ' slate-shimmer'}`}>{nowWords(message, readers, now)}</span></>
        : <><span className="chat-work__mark" data-tone={TONES[rest.mark]}><Icon mark={rest.mark} /></span>
          <span className="chat-work__words">{rest.words}{push?.commit !== undefined && <> <span className="chat-work__commit"><GitCommitHorizontal aria-hidden="true" /><code>{shortSha(push.commit)}</code></span>{test !== undefined && <span className="chat-muted"> {test ? 'Tests passed' : 'Tests failed'}</span>}</>}</span></>}
      {tail}
    </div>}
    {live && <div className="chat-work__seen"><Share2 aria-hidden="true" /><span>{readers.others.length > 1 ? `${plural(readers.others.filter(({ id }) => id !== readers.you.id).length, 'person', 'people')} see these steps` : `${readers.others[0]?.login ?? 'They'} sees these steps`}</span>
      <Button type="button" variant="ghost" size="xs" onClick={() => void window.bridge.stopSharingWork(message.id)}>Stop sharing</Button></div>}
  </div>;
}

/** How far work is in the list of chats: it moves while it goes on, and is amber only where it waits for you. */
export function WorkRow({ words, tone }: { words: string; tone: ReturnType<typeof workLine>['tone'] }) {
  return <span className={`chat-work-row is-${tone}`}>{tone === 'going' ? <Spinner size={12} /> : tone === 'needs' ? <Hand aria-hidden="true" /> : tone === 'done' && <CircleCheck aria-hidden="true" />}
    <span className={tone === 'going' ? 'slate-shimmer' : undefined}>{words}</span></span>;
}

/** An agent's face beside a line of its own, at that size. */
export const AgentFace = ({ review = false, size }: { review?: boolean; size: number }) => <img className="chat-face" src={review ? reviewer : dev} alt="" width={size} height={size} />;
export const PersonFace = ({ login, size }: { login: string; size: number }) => <Avatar login={login} size={size} />;
