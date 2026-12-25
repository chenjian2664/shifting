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
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CircleAlert, Pencil } from 'lucide-react';
import { DiffStat, Failure, Loading, Skeleton, Timeline, TimelineMore, TimelineQuote, useWaiting } from '@shifting/ui/slate';
import { plural } from '@shifting/ui/displayText';
import { relativeTime } from '@shifting/ui/relativeTime';
import { CHECKS_FIX_PROMPT } from '../agents/taskFix';
import { errorMessage } from '../errorMessage';
import { useConflictFix, useTaskFix, type ConflictFixTarget } from '../pulls/ConflictFix';
import { DetailNone, DetailSection, DetailTool } from '../pulls/DetailSection';
import { ConflictFileList, hasMergeConflicts, PullChecks, useConflictFiles } from '../pulls/MergeBox';
import { useMerges } from '../pulls/merges';
import { remotePullRequest } from '../pulls/model';
import { LinkedIssues } from '../pulls/PullDetails';
import { usePullPeople } from '../pulls/PullMetadata';
import { displayState, SETTABLE, STATUSES, usePullStatus, usePullTitle } from '../pulls/PullRequestHeader';
import { useHostingPresentation } from '../pulls/PullRequestWorkspace';
import { ReviewDraftStorage, wordsOf } from '../pulls/ReviewDrafts';
import { usePullDescription } from '../pulls/usePullDescription';
import { mergePullRequestDetailStatus } from '../pulls/usePullRequestDetail';
import type { PullDetailUpdater } from '../pulls/pullDetail';
import StatusMenu from '../StatusMenu';
import type { PullRequestDetailDto, PullRequestDto, PullRequestTaskLink } from '../types';
import { Fold, Folds } from './Folds';
import { keepShown, useLastShown } from './lastShown';
import { pullEvents } from './pullTimeline';
import { PullEventItem, PullParts } from './PullActivity';
import { Files, Scoped } from './pullFiles';
import { openTarget } from './TodayList';
import { pullRouteOf, pullTarget, type RowStep } from './workSteps';
import { Step } from './WorkStep';
import { repoName, type WorkPr } from './work';
import '../css/pulls.css';
import '../css/home-cards.css';
import '../css/decision-timeline.css';

/** Whether the list has heard of something the stored details have not. */
const behind = (detail: PullRequestDetailDto, row: PullRequestDto | null): boolean => row !== null
  && (Date.parse(row.updatedAt) > Date.parse(detail.updatedAt ?? '') || row.ciStatus !== detail.ciStatus || (row.mergeableState === 'dirty') !== hasMergeConflicts(detail));

/** The pull request's details as they are stored, read again from the host once when the list is ahead of them. Looking here is not reading it, so it stays unviewed. */
function useDetail(pr: WorkPr) {
  const { repo, number, workspaceId, accountId } = pr;
  const name = `${workspaceId ?? accountId ?? ''} ${repo}#${number}`;
  const [detail, setDetail] = useLastShown<PullRequestDetailDto>(name);
  const [error, setError] = useState<string | null>(null);
  // A read that left before a change here, or before a newer read, would take that back, so it is dropped.
  const changes = useRef(0);
  const read = useRef(async () => {});
  const version = pr.row?.updatedAt;
  useEffect(() => {
    let current = true;
    read.current = async () => {
      const before = ++changes.current;
      const show = (found: PullRequestDetailDto) => {
        if (changes.current !== before) return;
        if (current) { setDetail(found); setError(null); }
        else keepShown(name, found);
      };
      const route = pullRouteOf(pr);
      let stored: PullRequestDetailDto;
      try { stored = await window.bridge.fetchPullRequestDetailByRef(repo, number, route, true); }
      catch (cause) { if (current) setError(errorMessage(cause)); return; }
      show(stored);
      if (!current || !behind(stored, pr.row)) return;
      try {
        const latest = await window.bridge.refreshPullRequestDetailByRef(repo, number, undefined, undefined, route);
        show(latest.full ? latest.detail : mergePullRequestDetailStatus(stored, latest.status));
      }
      catch { /* What is stored stays, and the whole page says why the host cannot be read. */ }
    };
    void read.current();
    return () => { current = false; };
    // The pull request is rebuilt with every read of the list; these name it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, number, workspaceId, accountId, version]);
  const change = (next: (now: PullRequestDetailDto) => PullRequestDetailDto) => {
    changes.current++;
    setDetail(now => now === null ? now : next(now));
    window.dispatchEvent(new Event('shifting:pr-attention-updated'));
  };
  const merges = useMerges();
  return {
    detail: useMemo(() => detail && merges.of(detail), [detail, merges]), error,
    retry: () => read.current(),
    replace: (next: PullRequestDetailDto) => change(() => next),
    update: ((_repo, _number, next) => change(next)) satisfies PullDetailUpdater,
    refresh: async () => {
      const fresh = await window.bridge.refreshAllPullRequestDetailByRef(repo, number, pullRouteOf(pr));
      change(() => fresh);
    },
  };
}

type Props = {
  pr: WorkPr;
  /** The row's own title when the pull request names it: then this shows all of it, not only where it stands and what stops it. */
  title: string | null;
  viewer: string | null;
  /** The row's step while the pull request is stuck, for when nothing here shows why. */
  step: RowStep | null;
  /** The agent's fix as Home offers it, or null when it goes straight to the pull request's task. */
  fix: RowStep | null;
  /** What runs on it now. */
  running: ReactNode;
  /** What an agent asks about it. */
  agentAsks: ReactNode;
  /** What people asked, with the box that answers. */
  asked: (detail: PullRequestDetailDto, onSent: (detail: PullRequestDetailDto) => void, reread: () => Promise<void>) => ReactNode;
  /** What else the work is made of, without the issues its description closes. */
  links: (body: string | null) => ReactNode;
};

/** A pull request beside the list: what stops it with its fix, what was asked, and the parts of its page that read and change it. */
export default function WorkPull(props: Props) {
  const { workspaceId, accountId } = props.pr;
  return <Scoped where={{ workspaceId: workspaceId ?? undefined, accountId: accountId ?? undefined }}><Pull {...props} /></Scoped>;
}

function Pull(props: Props) {
  const { pr, title, viewer, step, running, agentAsks } = props;
  const { detail, error, retry, ...changes } = useDetail(pr);
  const reading = useWaiting(detail === null && error === null);
  const loaded = detail === null ? null : { ...props, ...changes, retry, detail, ...standing(pr, detail, viewer) };
  // An agent's question keeps its place while the rest loads, so words being typed there stay.
  return <>
    {loaded !== null ? <Head {...loaded} /> : title !== null && <Known pr={pr} title={title} />}
    {running}
    {step !== null && loaded?.conflicts !== true && loaded?.failing !== true && <div className="mw-panel__step"><Step step={step} /></div>}
    {loaded === null && (error !== null ? <Failure line title="Couldn’t load the details" why={error} onRetry={retry} /> : reading && <DetailsGhost />)}
    {agentAsks}
    {loaded !== null && <ReviewDraftStorage value={wordsOf(loaded.detail)}><Parts {...loaded} /></ReviewDraftStorage>}
  </>;
}

/** What the list knows of a pull request already, in the place its own facts take once its details are read. */
function Known({ pr: { row }, title }: { pr: WorkPr; title: string }) {
  if (row === null) return <div className="mw-title"><h2>{title}</h2></div>;
  const state = displayState(row, null);
  return <>
    {/* With the room of its pencil, so the title breaks where it will. */}
    <div className="mw-title"><h2>{title}</h2><DetailTool label="Edit title" icon={Pencil} inert /></div>
    <div className="mw-facts is-known">
      <StatusMenu current={STATUSES[state]} choices={state === 'Merged' ? [] : SETTABLE} busy onPick={() => {}} />
      <span>{state === 'Merged' ? `Merged ${relativeTime(row.mergedAt ?? row.updatedAt, { style: 'long' })}` : `Opened ${relativeTime(row.createdAt, { style: 'long' })}`}</span>
      <DiffStat additions={row.additions} deletions={row.deletions} bar={false} />
    </div>
  </>;
}

/** The shape of what the details will say, while a first read takes a moment. */
export const DetailsGhost = () => <div className="mw-ghost" role="status" aria-label="Loading the details">
  {[[92, 64], [44, 36], [30]].map((lines, part) => <div key={part}><Skeleton style={{ width: 56 }} />{lines.map(width => <Skeleton key={width} style={{ width: `${width}%` }} />)}</div>)}
</div>;

/** Where a pull request stands, whose it is, and what stops it. */
function standing(pr: WorkPr, detail: PullRequestDetailDto, viewer: string | null) {
  const pull = pr.row ?? remotePullRequest(detail, viewer ?? undefined);
  const authored = pull.origin === 'AUTHORED' || viewer !== null && detail.author?.toLowerCase() === viewer.toLowerCase();
  const state = displayState(pull, detail);
  const live = state !== 'Merged' && state !== 'Closed';
  return {
    pull, authored, state, live,
    canChange: detail.viewerCanWrite || authored,
    conflicts: live && (hasMergeConflicts(detail) || pr.row?.mergeableState === 'dirty' && behind(detail, pr.row)),
    failing: live && detail.checkRuns.some(run => run.category === 'failing' || run.category === 'cancelled'),
  };
}

type LoadedProps = Props & { detail: PullRequestDetailDto } & Pick<ReturnType<typeof useDetail>, 'retry' | 'replace' | 'update' | 'refresh'> & ReturnType<typeof standing>;

/** What it is called and where it stands, both changed where they show. */
function Head({ pr, title, pull, detail, state, canChange, update, refresh }: LoadedProps) {
  const status = usePullStatus(detail, update, refresh);
  const heading = usePullTitle(pull, detail, update);
  const whole = title !== null;
  return <>
    {whole && (heading.editing ? heading.node : <div className="mw-title"><h2>{detail.title ?? title}</h2>
      {heading.choice !== null && <DetailTool label="Edit title" icon={Pencil} onClick={() => heading.choice?.run()} />}</div>)}
    <div className="mw-facts">
      {!whole && <button type="button" className="mw-link" onClick={() => openTarget(pullTarget(pr))}>{repoName(pr.repo)} #{pr.number}</button>}
      <StatusMenu current={STATUSES[state]} choices={whole && canChange && state !== 'Merged' ? SETTABLE : []} busy={status.busy} onPick={status.set} />
      <span>{state === 'Merged' ? `Merged ${relativeTime(detail.mergedAt ?? detail.updatedAt, { style: 'long' })}` : `Opened ${relativeTime(detail.createdAt, { style: 'long' })}`}</span>
      <DiffStat additions={detail.additions} deletions={detail.deletions} bar={false} />
      {detail.changedFiles > 0 && <span>{plural(detail.changedFiles, 'file')}</span>}
    </div>
  </>;
}

function Parts({ pr, title, viewer, fix, asked, links, pull, detail, authored, canChange, live, conflicts, failing, retry, replace, update, refresh }: LoadedProps) {
  const whole = title !== null;
  const { repo, number } = pr;
  const where = { workspaceId: pr.workspaceId ?? undefined, accountId: pr.accountId ?? undefined };
  const target = useFixTarget(pr, authored, fix === null && (conflicts || failing));
  const people = usePullPeople({ detail, contributorsWorkspaceId: where.workspaceId, onDetailUpdate: update, says: reviewer => reviewSays(reviewer, detail.recentActivity) });
  const checks = detail.checkRuns.length > 0 && <Checks pull={pull} detail={detail} fixes={failing && !conflicts} fix={fix} target={target} onRefresh={refresh} />;
  const item = `pr:${repo}#${number}`;
  return <>
    {live && asked(detail, replace, retry)}
    {conflicts && <Conflicts key={`${detail.baseRef}:${detail.headSha}`} pr={pr} base={detail.baseRef ?? 'its base branch'} fix={fix} target={target} />}
    <div className="pull-details is-inline">
      {failing && checks}
      {whole && <About pull={pull} detail={detail} onDetailUpdate={update} />}
      {(whole || detail.reviewers.length > 0) && people.reviewers}
      {!failing && checks}
      {whole && <>
        <LinkedIssues title="Linked" detail={detail} url={detail.htmlUrl ?? pull.htmlUrl} task={null} workspaceId={where.workspaceId} canEdit={canChange} onDetailUpdate={update}>{links(detail.body)}</LinkedIssues>
        {people.labels}
        <DetailSection title="Assignees">{people.assignees}</DetailSection>
      </>}
      {people.error}
    </div>
    {whole && <Folds>
      <Fold item={item} name="files" label="Files" count={detail.changedFiles}>{() => <Files item={item} where={{ repo, number, ...where }} />}</Fold>
      <Fold item={item} name="activity" label="Activity">{() => <Activity pr={pr} pull={pull} detail={detail} viewer={viewer} onUpdate={update} />}</Fold>
    </Folds>}
  </>;
}

/** Where a fix that Home does not offer goes: the pull request's own task, or a new one. Null until that is known. */
function useFixTarget({ repo, number, workspaceId }: WorkPr, authored: boolean, needed: boolean): ConflictFixTarget | null {
  const [developerTask, setDeveloperTask] = useState<PullRequestTaskLink | null | undefined>();
  useEffect(() => {
    if (!needed || workspaceId === null) return;
    let current = true;
    void Promise.resolve().then(() => window.bridge.findPullRequestTask(workspaceId, repo, number))
      .then(found => { if (current) setDeveloperTask(found); }, () => { /* Without it a request could start a second task, so none is offered. */ });
    return () => { current = false; };
  }, [needed, workspaceId, repo, number]);
  return !needed || workspaceId === null || developerTask === undefined ? null : { workspaceId, developerTask, authored };
}

type FixProps = { fix: RowStep | null; target: ConflictFixTarget | null };

/** The files that conflict, and the button that has an agent resolve them. */
function Conflicts({ pr, base, fix, target }: { pr: WorkPr; base: string } & FixProps) {
  const conflicts = useConflictFiles(pr.repo, pr.number);
  const { files, error } = conflicts;
  const request = useConflictFix(fix === null ? target : null, pr.repo, pr.number, base, files);
  // The clone knows better than the host's last word on it.
  if (files?.length === 0) return null;
  return <section className="mw-stuck" aria-label="Conflicts">
    <div className="mw-stuck__head"><span className="mw-mark is-red"><CircleAlert size={16} aria-hidden="true" /></span><span>Conflicts with {base}</span>
      {fix === null ? request.button : <Step step={fix} />}</div>
    {files === null && error === null ? <Loading className="py-0 pr-0 pl-6 text-xs">Checking which files…</Loading> : <ConflictFileList {...conflicts} />}
    {request.said && <p className="mw-stuck__note">{request.said}</p>}
    {request.choice}
    {request.error}
  </section>;
}

function Checks({ pull, detail, fixes, fix, target, onRefresh }: { pull: PullRequestDto; detail: PullRequestDetailDto; fixes: boolean; onRefresh: () => Promise<void> } & FixProps) {
  const request = useTaskFix({ target: fixes && fix === null ? target : null, repo: pull.repo, number: pull.number, label: 'Fix', message: () => CHECKS_FIX_PROMPT, asks: CHECKS_FIX_PROMPT, keyPrefix: 'checks-fix:' });
  return <PullChecks brief pr={pull} detail={detail} onRefresh={onRefresh} tools={fixes && (fix === null ? request.button : <Step step={fix} />)}>
    {request.said && <p className="mw-quiet">{request.said}</p>}
    {request.choice}
    {request.error}
  </PullChecks>;
}

const ABOUT_LINES = 4;

/** What it is about in its first lines, with the rest behind a pill. */
export function AboutText({ children }: { children: ReactNode }) {
  return <TimelineQuote className="mw-about" lines={ABOUT_LINES} boxed={false} more="Show all">{children}</TimelineQuote>;
}

function About({ pull, detail, onDetailUpdate }: { pull: PullRequestDto; detail: PullRequestDetailDto; onDetailUpdate: PullDetailUpdater }) {
  const { body, text, editor, edit, error } = usePullDescription(pull, detail, onDetailUpdate);
  return <DetailSection title="About" tools={edit !== undefined && !editor && <DetailTool label="Edit description" icon={Pencil} onClick={edit} />}>
    {editor || (body.trim() === '' ? <DetailNone>No description</DetailNone>
      : <AboutText>{text}</AboutText>)}
    {error}
  </DetailSection>;
}

const REVIEWS: Record<string, string> = { APPROVED: 'Approved', CHANGES_REQUESTED: 'Asked for changes', COMMENTED: 'Commented', DISMISSED: 'Review dismissed' };

/** What a reviewer said, or for how long they have not. */
function reviewSays({ login, state }: PullRequestDetailDto['reviewers'][number], activity: PullRequestDetailDto['recentActivity']): string {
  const said = REVIEWS[state.toUpperCase()];
  if (said !== undefined) return said;
  const asked = activity.findLast(each => each.eventType === 'review_requested' && each.payload.requestedReviewer?.toLowerCase() === login.toLowerCase())?.timestamp ?? null;
  const days = asked === null ? 0 : Math.floor((Date.now() - Date.parse(asked)) / 86_400_000);
  return days === 0 ? 'No answer yet' : `No answer for ${plural(days, 'day')}`;
}

/** How many events show before the earlier ones are asked for. */
export const EVENTS_SHOWN = 8;

/** What happened on it, as its page draws it; its opening and its description are above. */
function Activity({ pr, pull, detail, viewer, onUpdate }: { pr: WorkPr; pull: PullRequestDto; detail: PullRequestDetailDto; viewer: string | null; onUpdate: PullDetailUpdater }) {
  const { server } = useHostingPresentation();
  const [limit, setLimit] = useState(EVENTS_SHOWN);
  const events = pullEvents({ pull: null, activity: detail.recentActivity });
  const shown = events.slice(-limit);
  const earlier = events.length - shown.length;
  if (events.length === 0) return <p className="home-fold__note">Nothing happened yet.</p>;
  return <PullParts target={pullTarget(pr)} viewer={viewer}>
    <Timeline className="decision-timeline" aria-label="Activity, oldest first">
      {events.length > EVENTS_SHOWN && <TimelineMore count={earlier || events.length - EVENTS_SHOWN} open={earlier === 0}
        onClick={() => setLimit(earlier === 0 ? EVENTS_SHOWN : limit + 24)} />}
      {shown.map(event => <PullEventItem key={event.id} event={event} pull={pull} viewer={viewer ?? undefined} webBaseUrl={server?.webBaseUrl} onUpdate={onUpdate} />)}
    </Timeline>
  </PullParts>;
}
