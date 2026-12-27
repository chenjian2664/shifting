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
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CodeXml, ExternalLink, Maximize2, X } from 'lucide-react';
import { JiraTypeIcon } from '@shifting/jira/renderer';
import { refText } from '@shifting/ui/displayText';
import { Button, Spinner } from '@shifting/ui/slate';
import { relativeTime } from '@shifting/ui/relativeTime';
import { ApprovalCard, NoticeCard } from '../assistant/Cards';
import { SmallCard, focusAnswer, useShownBeside } from '../assistant/SmallCard';
import { useDigests } from '../assistant/useDigests';
import { zoomReference } from '../githubReference';
import { APPROVAL_NOTICE, type AppNotice } from '../notices/contracts';
import { closedIssues } from '../pulls/PullDetails';
import { routedPullRequestBridge } from '../pulls/PullRequestWorkspace';
import type { AgendaTargetDto, PullRequestDetailDto } from '../types';
import { LayerCovered } from '../Zoom';
import { usePageHolds } from './hold';
import { pullAsks, withAnswered, type PullAsk } from './pullAsks';
import { repoKey } from './RefChips';
import { caretAtEnd } from './ReplyBox';
import { requireThreadSeen, threadSeen } from './storedThreads';
import { openTarget } from './TodayList';
import type { TodayAgenda } from './useTodayAgenda';
import WorkIssue from './WorkIssue';
import { PullMark, RowMark } from './WorkRows';
import WorkPull from './WorkPull';
import { ReplySent, Said, WorkReply, replyHold } from './WorkReply';
import { pullRouteOf, pullTarget, type RowStep } from './workSteps';
import { Step } from './WorkStep';
import { pullPlace, repoName, type WorkPr, type WorkRow } from './work';

export const rowTarget = (row: WorkRow): AgendaTargetDto => row.byPull && row.pr !== null ? pullTarget(row.pr) : row.item.target;

/** What is selected, whole enough to act on without leaving the list. `answering` changes with each Reply or Answer clicked in a row. */
export default function WorkPanel({ row, step, fix, today, viewer, answering, ticket, onClose }: {
  row: WorkRow;
  step: RowStep | null;
  /** The agent's fix for a stuck pull request, as Home offers it. */
  fix: RowStep | null;
  today: TodayAgenda;
  viewer: string | null;
  answering: number;
  /** Draws a ticket with its own step and its work inside; null on a row that is not one. */
  ticket: ((own: { action: ReactNode; answering: number; children: ReactNode }) => ReactNode) | null;
  onClose: () => void;
}) {
  const { item, pr, byPull } = row;
  // The press alone takes the keyboard, never a question that comes or is read again while the user is somewhere else.
  useEffect(() => { if (answering > 0) focusAnswer(); }, [answering]);
  const ownTicket = byPull ? null : ticket;
  // A ticket lists its pull requests as lines, and opens the one people ask something on or that is stuck.
  const shown = pr !== null && (ownTicket === null || row.action === 'fix' || row.action === 'reply' && pullPlace(pr).action === 'reply') ? pr : null;
  const others = item.prs.filter(each => each !== shown);
  // A pull request shows what stops it beside the button that fixes it, so its own part places that step.
  const stuck = shown !== null && row.action === 'fix';
  const doing = step === null || row.action === 'reply' || row.action === 'answer' || stuck ? null : <Step step={step} />;
  // A pull request that names its row heads the details itself, with all of it under the title.
  const named = shown !== null && byPull;
  const { task } = item;
  const openTask = ownTicket !== null && doing === null && task !== null && task.workspaceId !== null
    ? <Button variant="outline" size="sm" type="button" onClick={() => { if (task.workspaceId !== null) zoomReference({ kind: 'task', workspaceId: task.workspaceId, taskId: task.id }); }}><CodeXml aria-hidden="true" />Open task</Button> : null;
  const issue = !byPull && item.source === 'issue' ? item.target : null;
  const asks = item.decision !== null && <AgentAsks notice={item.decision} />;
  const running = item.running !== null && item.decision === null && (
    <Section title={<><Spinner size={16} />{item.running.agent}</>}><div className="slate-shimmer">{item.running.text}</div></Section>
  );
  const next = doing !== null && <div className="mw-panel__step">{doing}</div>;
  const work = <>
    {step?.error != null && <p className="mw-error" role="alert">{step.error}</p>}
    {shown !== null && <WorkPull key={`${shown.repo}#${shown.number}`} pr={shown} title={named ? row.title : null} viewer={viewer} step={stuck && step?.reads !== true ? step : null} fix={fix}
      running={named && <>{running}{next}</>} agentAsks={ownTicket === null && asks} links={body => linkLines(row, others, closedIssues(body))}
      asked={(detail, onSent, reread) => <Asked pr={shown} detail={detail} viewer={viewer} today={today} answering={row.action === 'reply' ? answering : 0} onSent={onSent} reread={reread} />} />}
    {ownTicket !== null ? <div className="mw-panel__links">{linkLines(openTask === null ? row : { ...row, item: { ...item, task: null } }, others, [])}</div> : !named && issue === null && <Linked row={row} others={others} />}
  </>;
  return (
    <aside className="mw-panel" aria-label="Details">
      <div className="mw-panel__bar">
        {ownTicket !== null && item.ticket !== null && <JiraTypeIcon type={item.ticket.type} size={16} />}
        <span className="mw-cut">{refText(row.ref)}</span>
        <Button variant="ghost" size="icon-sm" type="button" aria-label="Open the whole page" title="Open the whole page" onClick={() => openTarget(rowTarget(row))}><Maximize2 aria-hidden="true" /></Button>
        {ownTicket !== null && item.ticket !== null
          && <Button variant="ghost" size="icon-sm" type="button" aria-label="Open in Jira" title="Open in Jira" onClick={() => { if (item.ticket !== null) void window.bridge.openInAppBrowser(item.ticket.url); }}><ExternalLink aria-hidden="true" /></Button>}
        <Button variant="ghost" size="icon-sm" type="button" aria-label="Close the details" title="Close (Esc)" onClick={onClose}><X aria-hidden="true" /></Button>
      </div>
      <div key={row.key} className="mw-panel__body">
        {!named && <h2>{row.title}</h2>}
        {(ownTicket !== null || shown === null) && asks}
        {!named && running}
        {ownTicket !== null ? ownTicket({ action: doing ?? openTask, answering: shown === null ? answering : 0, children: work })
          : issue !== null && issue.repo !== null && issue.number !== null ? <WorkIssue repo={issue.repo} number={issue.number} workspaceId={issue.workspaceId} version={item.updatedAt} viewer={viewer}
            start={row.action === 'start' && doing} links={linkLines(row, others, [])} listed={item.prs.map(each => `${each.repo}#${each.number}`)} onSent={today.reload}>{row.action !== 'start' && next}{work}</WorkIssue>
            : <>{!named && next}{work}</>}
      </div>
    </aside>
  );
}

function Section({ title, count, children }: { title: ReactNode; count?: number; children: ReactNode }) {
  return <section className="mw-part"><h3>{title}{count !== undefined && <small>{count}</small>}</h3>{children}</section>;
}

/** What an agent waits on, with the answers it takes, as Decide holds it. */
function AgentAsks({ notice }: { notice: AppNotice }) {
  const { digests } = useDigests(useMemo(() => [notice], [notice]));
  useShownBeside(useContext(LayerCovered) ? null : notice.id);
  const { workspaceId, taskId, reviewId } = notice;
  const open = () => zoomReference(reviewId === null ? { kind: 'task', workspaceId, taskId } : { kind: 'review', workspaceId, reviewId });
  return (
    <div className="mw-agent">
      <SmallCard notice={notice} place="panel">
        {notice.id.startsWith(APPROVAL_NOTICE) ? <ApprovalCard notice={notice} conversation={null} onAnswered={() => {}} onOpen={open} />
          : <NoticeCard notice={notice} digest={digests.get(notice.id)} onOpen={open} onClear={() => window.bridge.removeAppNotice(notice.id)} />}
      </SmallCard>
    </div>
  );
}

const SHOWN_ASKS = 3;

/** The line a comment is about, by its file's own name. */
const lineOf = ({ path, line }: PullAsk): string | null => path === null ? null : `${path.slice(path.lastIndexOf('/') + 1)}${line === null ? '' : `:${line}`}`;
/** Whom an answer goes to and where, as the box says it and a screen reader does. */
const answerTo = (ask: PullAsk): string => [`Reply to ${ask.who}`, lineOf(ask)].filter(Boolean).join(' · ');

/**
 * What people asked, newest first, and one box that answers the comment picked. Of several, a press on one picks it, and the box says which it
 * answers. One answered here stays, and says that the reply was sent.
 */
function Asked({ pr, detail, viewer, today, answering, onSent, reread }: {
  pr: WorkPr;
  detail: PullRequestDetailDto;
  viewer: string | null;
  today: TodayAgenda;
  answering: number;
  onSent: (detail: PullRequestDetailDto) => void;
  reread: () => Promise<void>;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [whole, setWhole] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const holds = usePageHolds('work');
  const idOf = ({ comment }: PullAsk) => `reply:my-work:${pr.repo}#${pr.number}:${comment ?? 'pull'}`;
  // With its time: someone can ask again in a thread that was answered here.
  const toOf = ({ key, at }: PullAsk) => `${key}:${at}`;
  const phaseOf = (each: PullAsk) => holds.find(({ key }) => key === replyHold(idOf(each), toOf(each)))?.phase;
  const before = useRef<PullAsk[]>([]);
  const asks = withAnswered(pullAsks(detail.recentActivity, viewer), before.current, detail.recentActivity, each => phaseOf(each) !== undefined);
  useEffect(() => { before.current = asks; });
  const open = asks.filter(each => phaseOf(each) !== 'done');
  const ask = open.find(each => each.key === picked) ?? open.at(0);
  const target = pullTarget(pr);
  // Asked for in the row, the reply is to the one that names the row, which is the newest.
  useEffect(() => {
    // The details can come long after the press, or an agent's question gives way to this one: by then the user may be somewhere else.
    const at = document.activeElement;
    if (answering === 0 || at !== document.body && at?.closest('[data-row], [data-ticket]') == null) return;
    setPicked(null);
    caretAtEnd(box);
  }, [answering]);
  if (asks.length === 0) return null;
  const waits = today.agenda?.waiting?.find(({ item }) => item.target.number === pr.number && item.target.repo?.toLowerCase() === pr.repo.toLowerCase());
  const prepared = waits === undefined ? undefined : today.agenda?.reads[waits.item.ref]?.actions.find(action => action.kind === 'REPLY' && action.text !== null && (action.thread ?? null) === ask?.comment);
  const post = ({ thread, comment }: PullAsk) => async (text: string) => {
    const bridge = routedPullRequestBridge(window.bridge, pullRouteOf(pr));
    if (thread !== null && comment !== null) {
      // What changed shows over the box, so the reply can be sent over it.
      await requireThreadSeen(target, comment, threadSeen(thread, detail.headSha)).catch((cause: unknown) => { void reread(); throw cause; });
    }
    onSent(comment === null ? await bridge.commentPr(pr.repo, pr.number, text) : await bridge.replyToReviewComment(pr.repo, pr.number, comment, text));
    window.dispatchEvent(new Event('shifting:pr-attention-updated'));
    today.reload();
  };
  const several = asks.length > 1;
  const shown = whole ? asks : asks.slice(0, SHOWN_ASKS);
  return (
    <Section title="Asked of you" count={open.length > 1 ? open.length : undefined}>
      {shown.map(each => (
        <Said key={each.key} who={each.who} avatarUrl={each.avatarUrl} at={each.at} text={each.text} repo={pr.repo} on={several && each.key === ask?.key} answer={answerTo(each)}
          onPick={several && phaseOf(each) !== 'done' ? () => { setPicked(each.key); caretAtEnd(box); } : undefined}>
          {each.path !== null && <code title={each.path}>{lineOf(each)}</code>}
          {phaseOf(each) === 'done' ? <ReplySent /> : each.thread?.payload.resolved === true && <span>Resolved</span>}
        </Said>
      ))}
      {shown.length < asks.length && <Button variant="ghost" size="sm" type="button" onClick={() => setWhole(true)}>Show {asks.length - shown.length} more</Button>}
      {/* Whom the user writes to keeps the box, also when someone else asks meanwhile. */}
      {ask !== undefined && <div onFocus={() => setPicked(ask.key)}>
        <WorkReply key={idOf(ask)} id={idOf(ask)} to={toOf(ask)} what="reply" label={answerTo(ask)} placeholder={several ? answerTo(ask) : 'Reply'} submit="Reply"
          subject={{ verdict: pr.title, itemKey: repoKey(pr.repo, pr.number) }} target={target} place={pr.row?.htmlUrl?.includes('github.com') === false ? 'the pull request' : 'GitHub'} viewer={viewer}
          draft={prepared?.text ?? null} inputRef={box} post={post(ask)} />
      </div>}
    </Section>
  );
}

/** What else the work is made of: the ticket or issue it came from, its other pull requests and its task. Null when there is nothing else. */
function linkLines({ item, byPull, group }: WorkRow, others: WorkPr[], closes: number[]): ReactNode {
  const { task, target } = item;
  // An issue the pull request says it closes is listed with the others it closes.
  const source = byPull && item.source !== 'pr' && !(target.kind === 'ISSUE' && target.number !== null && closes.includes(target.number));
  if (!source && others.length === 0 && task === null) return null;
  return <>
    {source && <LinkLine mark={<RowMark row={{ item, pr: null, byPull: false, group }} />} title={item.title} about={[item.label, item.ticket?.status.name].filter(Boolean).join(' · ')} onOpen={() => openTarget(target)} />}
    {others.map(pr => <LinkLine key={`${pr.repo}#${pr.number}`} mark={<PullMark state={pr.state} />} title={pr.title} about={`${repoName(pr.repo)} #${pr.number} · ${pullPlace(pr).state.text}`} onOpen={() => openTarget(pullTarget(pr))} />)}
    {task !== null && task.workspaceId !== null && <LinkLine mark={<RowMark row={{ item: { ...item, source: 'local' }, pr: null, byPull: false, group }} />} title={task.title}
      about={['Task', item.running === null ? relativeTime(task.updatedAt) : 'running'].filter(Boolean).join(' · ')} onOpen={() => { if (task.workspaceId !== null) zoomReference({ kind: 'task', workspaceId: task.workspaceId, taskId: task.id }); }} />}
  </>;
}

function Linked({ row, others }: { row: WorkRow; others: WorkPr[] }) {
  const lines = linkLines(row, others, []);
  return lines !== null && <Section title="Linked">{lines}</Section>;
}

function LinkLine({ mark, title, about, onOpen }: { mark: ReactNode; title: string; about: string; onOpen: () => void }) {
  return <button type="button" className="mw-line is-link" title={title} onClick={onOpen}>{mark}<span className="mw-cut">{title}</span><span className="mw-line__end">{about}</span></button>;
}
