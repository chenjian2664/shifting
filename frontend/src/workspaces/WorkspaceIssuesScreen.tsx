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
import { Button, Failure, Loading, Prose, Spinner } from '@shifting/ui/slate';
import { useAgentAvailability } from '../agents/availability';
import { CodeXml, ExternalLink, Flag, Link, ListChecks, Maximize2, Pin, PinOff } from 'lucide-react';
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { PageInTab, useKeyboardIn, useZoom, ZoomActions, ZoomAsPage, ZoomScrim } from '../Zoom';
import { StartItemDialog } from '../agents/StartItemDialog';
import TaskEnd from '../agents/TaskEnd';
import '../css/issues.css';
import { bringIssue } from '../agents/useOpenPages';
import { issueAttentionItem, issueAttentionKey, loadHandled } from '../home/attention';
import { setPinned, usePinnedItems } from '../home/pinned';
import { completeAttentionVisit, recordAttentionAction, useAttentionVisit } from '../home/useAttentionVisit';
import { SkeletonTimeline } from '../pulls/DetailSkeleton';
import MarkdownBody, { linkIssueNumbers } from '../pulls/MarkdownBody';
import { PullColumns, usePullDetails } from '../pulls/PullDetails';
import { ActivityLine, CardHeader, DiscussionComposer, groupTimelineActivities, onRails, type ComposerHandle } from '../pulls/PullOverview';
import { type Activity, outgoingActivity, OutgoingMark, send, useOutgoing } from '../pulls/outgoing';
import { useProviderName } from '../pulls/PullRequestWorkspace';
import { useKeptKeyboard } from '../pulls/useKeptKeyboard';
import { useUsedName } from '../lastUsed';
import { useViewer } from '../pulls/useViewer';
import { reactionEmoji } from '../pulls/PullReactions';
import { ReviewDraftStorage, wordsOf } from '../pulls/ReviewDrafts';
import { useDevelopmentTask } from '../pulls/usePullWork';
import type { MentionCandidate } from '../pulls/useMentions';
import { zoomReference } from '../githubReference';
import { errorMessage } from '../errorMessage';
import RepoCrumb from '../RepoCrumb';
import { useRecentTouch } from '../recent/useRecentTouch';
import { relativeTime } from '@shifting/ui/relativeTime';
import { issueCard } from '../starred/StarButton';
import type {
  Bridge,
  GitHubIssuePreviewDto,
  IssueDevelopmentTaskDto,
  IssueStandingDto,
  PullReactionDto,
  RepositoryIssueSnapshotDto,
  RepositoryMetadataDto,
  WorkspaceIssueDetailDto,
  WorkspaceIssueTimelineEventDto,
  WorkspaceIssueTypeDto,
} from '../types';
import UserAvatar from '../UserAvatar';
import { openInPlace } from '../workListOpening';
import WorkHeader, { DetailsButton, useHeading, useScrolled, type WorkChoice } from '../WorkHeader';
import { EpicTabs, workProgress } from './EpicTabs';
import { EpicWork } from './EpicView';
import { epicIdentity, startEpicWork, useWorkItems } from './epics';
import { notifyIssueDevelopmentChanged } from './issueDevelopment';
import IssueDetails, { IssueChips, openLinkedIssue, type IssuePerson } from './IssueDetails';
import { EpicBadge, type Issue } from './IssueRow';
import { CLOSED_STATUS, IssueMark, IssueStatus, statusCloses, storedStatus } from './IssueStatus';
import { useUnmarkEpic } from './useUnmarkEpic';
import { copied } from '../said';

const PAGE_SIZE = 50;

type IssueDetailBridge = Pick<Bridge, 'fetchWorkspaceIssueDetail' | 'refreshWorkspaceIssueDetail'>;

export async function loadWorkspaceIssueDetail(
  bridge: IssueDetailBridge,
  workspaceId: string,
  issueNumber: number,
  refresh = false,
): Promise<WorkspaceIssueDetailDto> {
  const detail = refresh
    ? await bridge.refreshWorkspaceIssueDetail(workspaceId, issueNumber)
    : await bridge.fetchWorkspaceIssueDetail(workspaceId, issueNumber);
  return !refresh && detail.refreshedAt === null
    ? bridge.refreshWorkspaceIssueDetail(workspaceId, issueNumber)
    : detail;
}

/** Whether a stored detail is older than its issue, or was stored before it held where the issue stands. */
export function detailIsBehind(detail: Pick<WorkspaceIssueDetailDto, 'refreshedAt' | 'standing'>, updatedAt: string | undefined): boolean {
  return detail.standing === null || (updatedAt !== undefined && detail.refreshedAt !== null && Date.parse(detail.refreshedAt) < Date.parse(updatedAt));
}

/** An issue read from its server alone: nothing stores it, so it has no row of its own and its key is negative. */
export function previewedIssue(preview: GitHubIssuePreviewDto, number: number, commentCount = 0): Issue & { state: string } {
  if (preview.pullRequest) throw new Error('This reference is a pull request, not an issue.');
  return { ...preview, id: -number, number, epicId: '', assignees: [], commentCount, createdAt: '' };
}

export default function WorkspaceIssuesScreen({ workspaceId, repository, initialIssueNumber, onViewTask, onChanged, synced = 0, onClose, openOnWork = false }: {
  workspaceId: string;
  repository: string;
  initialIssueNumber: number | null;
  onViewTask?: (link: IssueDevelopmentTaskDto) => void;
  /** After the issue is closed or changed, so a list beside it can reread. */
  onChanged?: () => void;
  /** Counts the page's Syncs; each new one rereads the issue from its provider, as the zoom's own Refresh does. */
  synced?: number;
  /** Shows the issue over the current page rather than in another page's detail pane. */
  onClose?: () => void;
  /** Opened from the Epic drawer: an Epic shows its Work tab first. */
  openOnWork?: boolean;
}) {
  const availability = useAgentAvailability(workspaceId);
  const overlay = onClose !== undefined;
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => {
    if (initialIssueNumber !== null) void completeAttentionVisit(issueAttentionKey(repository, initialIssueNumber, workspaceId));
    onClose?.();
  }, [initialIssueNumber, onClose, repository, workspaceId]);
  const zoom = useZoom(close, overlay);
  const [snapshot, setSnapshot] = useState<RepositoryIssueSnapshotDto | null>(null);
  const [previewIssue, setPreviewIssue] = useState<(Issue & { state: string }) | null>(null);
  const [metadata, setMetadata] = useState<RepositoryMetadataDto | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [timeline, setTimeline] = useState<WorkspaceIssueTimelineEventDto[]>([]);
  const [issueType, setIssueType] = useState<WorkspaceIssueTypeDto | null>(null);
  const [standing, setStanding] = useState<IssueStandingDto | null>(null);
  const [changingStatus, setChangingStatus] = useState(false);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [changingEpic, setChangingEpic] = useState<number | null>(null);
  const [closedIssueId, setClosedIssueId] = useState<number | null>(null);
  const [startingIssue, setStartingIssue] = useState<Issue | null>(null);
  // The issue whose Work tab is showing; another issue picked from the list opens on its own tab.
  const [workFor, setWorkFor] = useState<number | null>(openOnWork ? initialIssueNumber : null);
  const detailRequest = useRef(0);
  const openedInitialIssue = useRef<number | null>(null);
  const live = useRef({ snapshot, selectedId });
  live.current = { snapshot, selectedId };

  const readPreview = useCallback(async (number: number): Promise<Issue & { state: string }> => {
    const preview = await window.bridge.fetchWorkspaceIssuePreview(workspaceId, number);
    return previewedIssue(preview, number, loadHandled()[issueAttentionKey(repository, number, workspaceId)]?.snoozedItem?.commentCount);
  }, [repository, workspaceId]);

  const refreshPreview = async (number: number, onFailed: (why: string) => void) => {
    setDetailLoading(true);
    try {
      const issue = await readPreview(number);
      setPreviewIssue(current => current?.number === number ? issue : current);
      setClosedIssueId(issue.state.toLowerCase() === 'closed' ? issue.id : null);
    }
    catch (failure) { onFailed(errorMessage(failure)); }
    finally { setDetailLoading(false); }
  };

  const refreshIssueRow = useCallback(async (issueNumber: number) => {
    const issue = await window.bridge.fetchWorkspaceIssue(workspaceId, issueNumber).catch((): null => null);
    if (issue !== null) setSnapshot(current => current === null || `${current.repository.owner}/${current.repository.repo}` !== repository ? current : {
      ...current, issues: current.issues.map(candidate => candidate.number === issueNumber ? issue : candidate),
    });
  }, [workspaceId, repository]);

  const apply = useCallback((value: RepositoryIssueSnapshotDto) => {
    setSnapshot(value);
    setSelectedId(current => value.issues.some(issue => issue.id === current)
      ? current
      // Only the issue asked for is shown; the page's first row never stands in for it.
      : null);
  }, []);

  const loadDetail = useCallback(async (issueNumber: number, refresh = false, onFailed: (why: string) => void = setDetailError): Promise<WorkspaceIssueDetailDto | null> => {
    const request = ++detailRequest.current;
    setDetailLoading(true);
    try {
      const detail = await loadWorkspaceIssueDetail(window.bridge, workspaceId, issueNumber, refresh);
      if (request === detailRequest.current) {
        setDetailError(null);
        setTimeline(detail.timeline);
        setIssueType({ current: detail.currentType, available: detail.availableTypes });
        setStanding(detail.standing);
        await refreshIssueRow(issueNumber);
        return request === detailRequest.current ? detail : null;
      }
    }
    catch (failure) {
      if (request === detailRequest.current) {
        onFailed(errorMessage(failure));
      }
    }
    finally {
      if (request === detailRequest.current) setDetailLoading(false);
    }
    return null;
  }, [workspaceId, refreshIssueRow]);

  const updateIssueType = async (issueNumber: number, type: string | null) => {
    const request = ++detailRequest.current;
    setMutationError(null);
    try {
      const nextType = await window.bridge.updateWorkspaceIssueType(workspaceId, issueNumber, type);
      recordAttentionAction(issueAttentionKey(repository, issueNumber, workspaceId), 'update');
      if (request !== detailRequest.current) return;
      setIssueType(nextType);
      await refreshIssueRow(issueNumber);
    }
    catch (failure) {
      if (request === detailRequest.current) {
        setMutationError(errorMessage(failure));
        throw failure;
      }
    }
  };

  const updateIssueMetadata = async (
    issueNumber: number,
    assignees: string[],
    labels: string[],
  ) => {
    setMutationError(null);
    try {
      const updated = await window.bridge.updateWorkspaceIssueMetadata(
        workspaceId,
        issueNumber,
        assignees,
        labels,
      );
      recordAttentionAction(issueAttentionKey(repository, issueNumber, workspaceId), 'update');
      setSnapshot(current => current ? {
        ...current,
        issues: current.issues.map(issue => issue.number === issueNumber
          ? { ...issue, assignees: updated.assignees, labels: updated.labels }
          : issue),
      } : current);
      await refreshIssueRow(issueNumber);
    }
    catch (failure) {
      setMutationError(errorMessage(failure));
      throw failure;
    }
  };

  const unmarkEpic = useUnmarkEpic();
  const toggleEpic = async (issue: Issue) => {
    const change = async () => {
      const development = await window.bridge.setWorkspaceIssueEpic(workspaceId, issue.number, !issue.isEpic);
      recordAttentionAction(issueAttentionKey(repository, issue.number, workspaceId), 'update');
      setSnapshot(current => current === null ? null : {
        ...current,
        issues: current.issues.map(candidate => candidate.id === issue.id ? { ...candidate, ...development } : candidate),
      });
      notifyIssueDevelopmentChanged(issue.id);
      onChanged?.();
    };
    setChangingEpic(issue.id);
    setMutationError(null);
    // Unmarking also removes the Epic's view, so an Epic with work asks first.
    try { await (issue.isEpic ? unmarkEpic.request(workspaceId, issue.epicId, change) : change()); }
    catch (failure) { setMutationError(errorMessage(failure)); }
    finally { setChangingEpic(null); }
  };

  /** `write` answers with the issue's new standing, or with nothing when it only closes it. */
  const changeStatus = async (issue: Issue, write: () => Promise<IssueStandingDto | void>) => {
    setMutationError(null);
    setChangingStatus(true);
    try {
      const next = await write();
      recordAttentionAction(issueAttentionKey(repository, issue.number, workspaceId), 'update');
      notifyIssueDevelopmentChanged();
      onChanged?.();
      if (live.current.selectedId !== issue.id) return;
      setStanding(current => next ?? (current && { ...current, status: CLOSED_STATUS }));
      // The store drops a closed issue, so reloading the list here would swap the issue being read.
      if (!next || statusCloses(next.status)) setClosedIssueId(issue.id);
      else {
        setClosedIssueId(null);
        const stored = await window.bridge.fetchWorkspaceIssue(workspaceId, issue.number).catch((): null => null);
        // One read from its server alone is stored again once it is open.
        if (stored !== null && live.current.selectedId === issue.id) {
          setPreviewIssue(null);
          setSnapshot(current => current && { ...current, issues: [stored, ...current.issues.filter(candidate => candidate.number !== stored.number)] });
          setSelectedId(stored.id);
        }
      }
      await loadDetail(issue.number, true);
    }
    catch (failure) {
      setMutationError(errorMessage(failure));
    }
    finally { setChangingStatus(false); }
  };

  useKeyboardIn(overlayRef, overlay);

  /** Shows the issue that was asked for: from the stored page, else read alone, else from its server. */
  const openIssue = useCallback(async (number: number, stored: RepositoryIssueSnapshotDto | null): Promise<void> => {
    openedInitialIssue.current = number;
    const local = stored?.issues.find(issue => issue.number === number);
    if (local) {
      setSelectedId(local.id);
      return;
    }
    // Only another issue makes this read stale: a newer page re-runs the effect without reading again.
    const cancelled = () => openedInitialIssue.current !== number;
    try {
      const issue = await window.bridge.fetchWorkspaceIssue(workspaceId, number).catch((): null => null);
      const preview = issue === null ? await readPreview(number) : null;
      if (cancelled()) return;
      if (preview !== null) {
        setPreviewIssue(preview);
        setClosedIssueId(preview.state.toLowerCase() === 'closed' ? preview.id : null);
      }
      if (issue !== null) setSnapshot(current => current && { ...current, issues: [issue, ...current.issues.filter(candidate => candidate.id !== issue.id)] });
      setSelectedId((issue ?? preview)?.id ?? null);
    }
    catch (failure) { if (!cancelled()) setError(errorMessage(failure)); }
  }, [workspaceId, readPreview]);

  const loadedWorkspace = useRef<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    // A page kept while another was on screen still has its issue, whose own read below brings it up to date.
    if (loadedWorkspace.current !== workspaceId) {
      setLoading(true);
      setSnapshot(null);
      setPreviewIssue(null);
      // ponytail: the issue is looked up in the first stored page, then read alone if it is not there;
      // give it a single-issue load if that page ever stops being a local read.
      window.bridge.fetchWorkspaceIssues(workspaceId, 0, PAGE_SIZE)
        .then(value => {
          if (cancelled) return;
          apply(value);
          loadedWorkspace.current = workspaceId;
        })
        .catch(failure => {
          if (!cancelled) setError(errorMessage(failure));
        })
        .finally(() => { if (!cancelled) setLoading(false); });
    }
    void window.bridge.getWorkspaceMetadata(workspaceId)
      .then(value => { if (!cancelled) setMetadata(value); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [apply, workspaceId]);

  useEffect(() => {
    if (initialIssueNumber === null || loading || openedInitialIssue.current === initialIssueNumber) return;
    // Why another issue could not be read says nothing of this one, unless it was the page that holds them.
    if (snapshot !== null) setError(null);
    void openIssue(initialIssueNumber, snapshot);
  }, [initialIssueNumber, loading, snapshot, openIssue]);

  /** Reads the issue that could not be opened once more, and first the page it may be on where that failed too. */
  const tryAgain = async () => {
    if (initialIssueNumber === null) return;
    const stored = snapshot ?? await window.bridge.fetchWorkspaceIssues(workspaceId, 0, PAGE_SIZE).catch((): null => null);
    if (stored !== null && snapshot === null) { apply(stored); loadedWorkspace.current = workspaceId; }
    await openIssue(initialIssueNumber, stored);
  };

  const selected = snapshot?.issues.find(issue => issue.id === selectedId) ?? (previewIssue?.id === selectedId ? previewIssue : null);
  // An Epic's issue has its Work tab wherever it opens.
  const epic = selected !== null && selected !== previewIssue && selected.isEpic ? issueAttentionItem(selected, repository, workspaceId) : null;
  const work = useWorkItems(epic === null ? null : workspaceId);
  const workShown = epic !== null && workFor === selected?.number;
  const selectedNumber = selected?.number ?? null;

  useEffect(() => {
    if (closedIssueId === null || closedIssueId === selectedId) return;
    setClosedIssueId(null);
    setSnapshot(current => current?.issues.some(issue => issue.id === closedIssueId) ? {
      ...current,
      issues: current.issues.filter(issue => issue.id !== closedIssueId),
      totalIssues: current.totalIssues - 1,
    } : current);
  }, [closedIssueId, selectedId]);

  const shownDetail = useRef<string | null>(null);
  useEffect(() => {
    const detailKey = `${workspaceId}#${selectedNumber}`;
    if (shownDetail.current !== detailKey) {
      setTimeline([]);
      setIssueType(null);
      setStanding(null);
      setDetailError(null);
      setMutationError(null);
    }
    shownDetail.current = detailKey;
    if (selectedNumber !== null) {
      // What is stored shows at once; a read that fell behind its issue is then made again.
      void loadDetail(selectedNumber).then(detail => {
        const row = live.current.snapshot?.issues.find(issue => issue.number === selectedNumber);
        if (detail !== null && detailIsBehind(detail, row?.updatedAt)) void loadDetail(selectedNumber, true);
      });
    }
    else {
      detailRequest.current += 1;
      setDetailLoading(false);
    }
  }, [loadDetail, selectedNumber, workspaceId]);

  // A reread row that changed on the provider brings its timeline up to date.
  const selectedVersion = selected !== null && selected !== previewIssue ? `${selected.id}:${selected.updatedAt}` : null;
  const seenVersion = useRef(selectedVersion);
  useEffect(() => {
    const previous = seenVersion.current;
    seenVersion.current = selectedVersion;
    if (selectedVersion === null || previous === null || previous === selectedVersion) return;
    if (previous.split(':')[0] === selectedVersion.split(':')[0] && selectedNumber !== null) void loadDetail(selectedNumber, true);
  }, [loadDetail, selectedNumber, selectedVersion]);

  // Reading an issue closely and doing nothing is exactly the case the other
  // surfaces miss, so the dwell timer records it.
  useRecentTouch(selected === null ? null : {
    type: 'ISSUE',
    repo: repository,
    number: selected.number,
    workspaceId,
  });

  /** Answers null or why it could not be read, which the header says. An issue whose details were never read goes on saying so itself. */
  const refreshSelected = async (): Promise<string | null> => {
    if (selected === null) return null;
    let failed: string | null = null;
    const onFailed = (why: string) => { failed = why; if (detailError !== null) setDetailError(why); };
    await Promise.all([selected === previewIssue ? refreshPreview(selected.number, onFailed) : null, loadDetail(selected.number, true, onFailed)]);
    return failed;
  };
  const seenSync = useRef(synced);
  useEffect(() => {
    if (seenSync.current === synced) return;
    seenSync.current = synced;
    void refreshSelected();
  });
  const visit = useAttentionVisit(selected === null ? null : {
    ...issueAttentionItem(selected, repository, workspaceId),
    issueState: selected === previewIssue ? previewIssue.state : closedIssueId === selected.id ? 'closed' : 'open',
  }, selected !== null);
  useUsedName(selected === null ? null : issueAttentionKey(repository, selected.number, workspaceId),
    { type: 'ISSUE', title: selected?.title ?? '', repo: repository, number: selected?.number ?? null });
  const provider = useProviderName();
  const inTab = useContext(PageInTab);
  const asPage = useContext(ZoomAsPage);
  // In a list's pane and in a tab beside a task the header holds the title; on a page of its own the page does.
  const beside = !overlay || inTab;
  const [heading, setHeading] = useHeading();
  const details = usePullDetails('overview', `${repository}#${selectedNumber ?? ''}`);
  const { scrolled, onScrollCapture } = useScrolled(`${selectedNumber ?? ''}`);
  const openTask = onViewTask ?? ((link: IssueDevelopmentTaskDto) => openInPlace({ kind: 'task', workspaceId: link.workspaceId, taskId: link.taskId }, asPage));
  const link = selected?.developmentTask ?? null;
  const { task, row: taskRow } = useDevelopmentTask(link);
  const closed = selected !== null && (standing === null ? selected.id === closedIssueId : statusCloses(standing.status));
  const readOnly = selected === previewIssue;
  const canStart = selected !== null && (link === null || link.ended === true) && !closed && !readOnly && !selected.isEpic && availability.any;
  const pinKey = `${repository}#${selectedNumber ?? ''}`;
  const pinned = usePinnedItems().some(item => item.key === pinKey);

  const header = (issue: Issue) => {
    const status = standing?.status ?? (closed ? CLOSED_STATUS : storedStatus(issue.status));
    const showTask = () => { if (link !== null) { bringIssue(repository, issue.number); openTask(link); } };
    const menu: WorkChoice[] = [
      { id: 'open', label: `Open on ${provider}`, icon: <ExternalLink aria-hidden="true" />, hint: '', run: () => { void window.bridge.openInAppBrowser(issue.htmlUrl, undefined, true); } },
      { id: 'copy', label: 'Copy link', icon: <Link aria-hidden="true" />, hint: '', run: () => { void copied(issue.htmlUrl); } },
      { id: 'pin', label: pinned ? 'Unpin' : 'Pin to the work list', icon: pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />, hint: '',
        run: () => setPinned({ key: pinKey, title: issue.title, reference: `${repository} #${issue.number}`, target: { kind: 'issue', repo: repository, number: issue.number, workspaceId } }, !pinned) },
      // Start took its button, and the details that list it are put away.
      ...link !== null && canStart && !details.shown && !inTab ? [{ id: 'task', label: 'Open the last task', icon: <ListChecks aria-hidden="true" />, hint: '', run: showTask }] : [],
      ...readOnly ? [] : [{ id: 'epic', label: issue.isEpic ? 'Unmark as Epic' : 'Mark as Epic', icon: <Flag aria-hidden="true" />, hint: '', disabled: changingEpic !== null, run: () => { void toggleEpic(issue); } }],
    ].map(choice => ({ ...choice, section: 'Issue' as const }));
    const mark = <IssueMark status={status} />;
    const parent = standing?.parent ?? null;
    return <WorkHeader key={issue.number} beside={beside} compact={scrolled || workShown} heading={workShown ? null : heading} mark={mark}
      star={issueCard(repository, issue, workspaceId)} menu={menu} onRefresh={refreshSelected} refreshing={detailLoading}
      title={<h1 className="work-head__title"><span title={issue.title}>{linkIssueNumbers(issue.title, repository, true)}</span><span className="work-head__number">{` #${issue.number}`}</span></h1>}
      lead={beside ? <span className="work-head__lead">
        <UserAvatar login={issue.author} avatarUrl={issue.authorAvatarUrl} size={20} />
        <RepoCrumb repo={repository} size={16} radius={4} className="work-fact work-fact--repo" workspaceId={workspaceId} />
        {issue.createdAt !== '' && <time dateTime={issue.createdAt} title={issue.createdAt}>{relativeTime(issue.createdAt)}</time>}
      </span> : <span className="work-head__where">
        {mark}<span className="work-head__at"><RepoCrumb repo={repository} label={repository.slice(repository.lastIndexOf('/') + 1)} size={16} className="work-head__repo" workspaceId={workspaceId} />
          <span className="work-head__number">#{issue.number}</span></span>
        <span className="work-head__here" title={issue.title}>{issue.title}</span>
      </span>}
      facts={<>
        <IssueStatus key={issue.number} status={status} standing={standing} workspaceId={workspaceId} number={issue.number} busy={changingStatus}
          onChange={(next, duplicateOf) => { void changeStatus(issue, () => window.bridge.updateWorkspaceIssueStatus(workspaceId, issue.number, next, duplicateOf)); }} />
        {issue.isEpic && <EpicBadge />}
        {parent !== null && <span className="work-fact">Parent <button type="button" className="work-sum issue-parent" title={parent.title} onClick={() => openLinkedIssue(parent, workspaceId, repository)}>
          <IssueMark status={parent.status} size={14} /><span>{parent.title}</span></button></span>}
        {!details.shown && <IssueChips issue={issue} metadata={metadata} issueType={issueType} standing={standing} workspaceId={workspaceId} repository={repository} onDetails={details.onToggle} />}
      </>}
      // Beside its task the conversation is already open.
      act={inTab ? null : canStart ? <Button variant="outline" size="sm" type="button" onClick={() => setStartingIssue(issue)}><CodeXml aria-hidden="true" />Start task</Button>
        : link !== null && <Button variant="outline" size="sm" type="button" onClick={showTask}>
          {taskRow?.status === 'running' ? <i className="task-buttons__mark is-running issue-task-mark" aria-hidden="true" /> : <CodeXml aria-hidden="true" />}{taskRow?.status === 'running' ? 'Working' : 'Open task'}</Button>}
      details={workShown ? undefined : details}
      views={epic !== null && <div className="pull-detail__views"><EpicTabs source="Overview" progress={workProgress(work.value, epicIdentity(epic))} work={workShown}
        onWork={shown => setWorkFor(shown ? issue.number : null)} /></div>}
      actions={<>
        {beside && !workShown && <DetailsButton shown={details.shown} onToggle={details.onToggle} />}
        {!overlay && <Button variant="ghost" size="icon-sm" type="button" title="Open on its own page" aria-label="Open on its own page"
          onClick={() => zoomReference({ kind: 'issue', repo: repository, number: issue.number, workspaceId })}><Maximize2 aria-hidden="true" /></Button>}
        {overlay && !asPage && <ZoomActions {...zoom} label="issue details" className="work-head__action" />}
      </>} />;
  };
  const participants = selected === null ? [] : issueParticipants(selected, timeline);

  return (
    <div className={`pulls-page issues-page${overlay ? ' pulls-page--overlay' : ' issues-page--pane'}`}
      ref={overlayRef}
      role={overlay ? 'dialog' : undefined}
      data-navigation-layer={overlay ? true : undefined}
      aria-label={overlay ? `Issue ${repository} #${initialIssueNumber}` : undefined}
      tabIndex={overlay ? -1 : undefined}>
      {overlay && <ZoomScrim onClose={zoom.close} />}

      {selected === null && (
        <section key="detail" className={`pull-detail issues-detail${overlay ? ` ${zoom.cardClass}` : ''}`}>
          <div className="pull-detail__body">
            {error !== null ? <Failure title="Couldn’t load this issue" why={error} onRetry={tryAgain} /> : <Loading>Loading…</Loading>}
          </div>
        </section>
      )}

      {selected && (
        <section key="detail" className={`pull-detail issues-detail${overlay ? ` ${zoom.cardClass}` : ''}`} onScrollCapture={onScrollCapture}>
          {header(selected)}
          {/* A later read that fails leaves what is there alone. */}
          {detailError !== null && issueType === null && !workShown && <Failure line title="Couldn’t load the issue’s details" why={detailError} onRetry={refreshSelected} />}
          {mutationError && !workShown && <div className="pull-detail__error" role="alert">Could not update issue. {mutationError}</div>}
          {workShown && <div className="pull-detail__body">
            <EpicWork epic={epic} workspaceId={workspaceId} repository={repository} work={work} onShowSource={() => setWorkFor(null)} />
          </div>}
          <PullColumns details={details} hidden={workShown} aside={<IssueDetails key={selected.id} issue={selected} repository={repository} workspaceId={workspaceId} readOnly={readOnly} standing={standing}
            participants={participants} metadata={metadata} issueType={issueType}
            work={{ tasks: taskRow === null || link === null ? [] : [{ ...taskRow, end: link.ended && task !== null ? <TaskEnd task={task} /> : undefined, open: false,
              onOpen: () => { bringIssue(repository, selected.number); openTask(link); } }],
              start: canStart ? [{ id: 'development', label: 'Start development', icon: <CodeXml aria-hidden="true" />, hint: '', run: () => setStartingIssue(selected) }] : [] }}
            onMetadataChange={(assignees, labels) => updateIssueMetadata(selected.number, assignees, labels)} onTypeChange={type => updateIssueType(selected.number, type)}
            onLinked={() => { void loadDetail(selected.number, true); }} />}>
            <div className="pull-detail__body">
            <IssueOverview key={selected.id} issue={selected} readOnly={readOnly} metadata={metadata} timeline={timeline} participants={participants}
              repository={repository} workspaceId={workspaceId} heading={beside ? null : <div className="work-heading" ref={setHeading} />}
              timelineLoading={detailLoading} onClose={closed ? undefined : () => changeStatus(selected, () => window.bridge.closeWorkspaceIssue(workspaceId, selected.number))}
              onComment={async body => {
                const created = await window.bridge.commentWorkspaceIssue(workspaceId, selected.number, body);
                visit.onAction('comment');
                if (live.current.selectedId !== selected.id) return;
                if (created.remoteId === null) {
                  await loadDetail(selected.number);
                  return;
                }
                setTimeline(current => current.some(event => event.event === created.event && event.remoteId === created.remoteId)
                  ? current : [...current, created]);
                // Reconcile the stored history without keeping an accepted comment in "Sending…".
                void loadDetail(selected.number);
              }}
              onLook={async () => {
                const { timeline } = await loadWorkspaceIssueDetail(window.bridge, workspaceId, selected.number, true);
                if (live.current.selectedId === selected.id) setTimeline(timeline);
                return timeline;
              }} />
            </div>
          </PullColumns>
        </section>
      )}

      {startingIssue && <IssueStartDialog workspaceId={workspaceId} repository={repository} number={startingIssue.number} title={startingIssue.title}
        onCancel={() => setStartingIssue(null)} />}
      {unmarkEpic.dialog}
    </div>
  );
}

export function IssueStartDialog({ workspaceId, repository, number, title, onCancel }: {
  workspaceId: string; repository: string; number: number; title: string; onCancel: () => void;
}) {
  return <StartItemDialog itemRef={issueAttentionKey(repository, number, workspaceId)} title={title} allowEdit onCancel={onCancel}
    onStart={(launch, send) => {
      onCancel();
      bringIssue(repository, number);
      startEpicWork({ workspaceId, issue: number, launch, send });
    }} />;
}

/** What happened to an issue, as a pull request's activity holds it: without comments since deleted, each label in its color. */
export function issueActivities(timeline: readonly WorkspaceIssueTimelineEventDto[], metadata: RepositoryMetadataDto | null) {
  const colors = Object.fromEntries((metadata?.labels ?? []).map(label => [label.name, label.color]));
  return timeline.filter(({ event }) => event !== 'comment_deleted').map(({ event, actor, payload, ...rest }) => (
    { ...rest, actor: actor ?? 'github', eventType: event, payload: { ...payload, labelColor: payload.labelColor ?? colors[payload.label ?? ''] ?? null } }));
}

/** An issue's events, oldest first: its comments as cards, the rest as lines on a rail. */
export function IssueEvents({ groups, issue, repository, onQuote, onTakeBack }: {
  groups: ReturnType<typeof groupTimelineActivities>;
  issue: Pick<Issue, 'number' | 'htmlUrl'>;
  repository: string;
  onQuote?: (body: string) => void;
  onTakeBack?: (words: string) => void;
}) {
  return onRails(groups.map((group, index) => {
    const [event] = group;
    const key = event.remoteId ?? `${event.eventType}-${event.outgoing?.id ?? index}`;
    return event.eventType === 'commented'
      ? { line: false, node: <IssueComment key={key} event={event} fallbackUrl={issue.htmlUrl} repository={repository} onQuote={onQuote} onTakeBack={onTakeBack} /> }
      : { line: true, node: <ActivityLine key={key} issue activities={group} headRef={null} pr={{ repo: repository, number: issue.number }} /> };
  }));
}

/** An issue's page: its description, what happened to it, and the box that answers. */
export function IssueOverview({ issue, readOnly = false, metadata, timeline, participants, repository, workspaceId, heading = null, timelineLoading, onClose, onComment, onLook }: {
  issue: Issue;
  readOnly?: boolean;
  metadata: RepositoryMetadataDto | null;
  timeline: WorkspaceIssueTimelineEventDto[];
  participants: IssuePerson[];
  repository: string;
  workspaceId: string;
  /** Where the title shows, on a page that keeps it above the description. */
  heading?: ReactNode;
  timelineLoading: boolean;
  onClose?: () => Promise<void>;
  onComment: (body: string) => Promise<void>;
  /** Reads what happened to the issue anew, before a comment that seemed not to arrive is sent again. */
  onLook: () => Promise<WorkspaceIssueTimelineEventDto[]>;
}) {
  const composer = useRef<ComposerHandle>(null);
  const overview = useRef<HTMLDivElement>(null);
  useKeptKeyboard(overview);
  const viewer = useViewer(!readOnly, { workspaceId, repository });
  const candidates: MentionCandidate[] = participants.map(({ login, avatarUrl }) => ({ login, avatarUrl }));
  const description = issue.body || 'No description provided.';
  const quote = (body: string) => composer.current?.quote(body);
  // By its workspace, since another server can have the same repository, and as an issue, since GitLab counts its merge requests apart.
  const page = { id: `${workspaceId}/issues`, number: issue.number };
  const activities = issueActivities(timeline, metadata), said = commentsOf(timeline);
  const outgoing = useOutgoing(page, to => to.kind === 'comment', said);

  return (
    <div className="pr-overview issue-overview" ref={overview}>
      {heading}
      <main className="issue-conversation">
        <section className="pr-timeline" aria-label="Issue conversation and activity">
          <article className="pr-card pr-description">
            <CardHeader actor={issue.author} avatarUrl={issue.authorAvatarUrl} timestamp={issue.createdAt}
              actions={{ link: issue.htmlUrl, markdown: description, onQuote: () => quote(description) }} />
            <Prose className="px-4 py-(--card-pad-y)"><MarkdownBody posted body={description} repository={repository} /></Prose>
          </article>
          <IssueEvents groups={groupTimelineActivities([...activities, ...outgoing.map(outgoingActivity)])} issue={issue} repository={repository} onQuote={quote}
            onTakeBack={readOnly ? undefined : words => composer.current?.takeBack(words)} />
          {timelineLoading && (timeline.length === 0
            // A first read has no activity to append to, so the pane shows the shape it is about to fill.
            ? <SkeletonTimeline label="Loading activity…" />
            : <div className="pr-event issues-activity-loading"><span className="issues-event-marker"><Spinner /></span><span>Loading activity…</span></div>)}
        </section>
        {!readOnly && <ReviewDraftStorage value={wordsOf(page)}><DiscussionComposer ref={composer} betterWords viewer={viewer} workspaceId={workspaceId}
          candidates={candidates} repository={repository} closeLabel="Close issue"
          onClose={onClose} onSend={body => send(page, { to: { kind: 'comment' }, body, viewer, there: said },
            { post: () => onComment(body), look: async () => commentsOf(await onLook()) })} /></ReviewDraftStorage>}
      </main>
    </div>
  );
}

const commentsOf = (timeline: readonly WorkspaceIssueTimelineEventDto[]) => timeline.filter(each => each.event === 'commented');

function IssueComment({ event, fallbackUrl, repository, onQuote, onTakeBack }: {
  event: Pick<Activity, 'actor' | 'timestamp' | 'body' | 'payload' | 'outgoing'>;
  fallbackUrl: string;
  repository: string;
  onQuote?: (body: string) => void;
  onTakeBack?: (words: string) => void;
}) {
  const actor = event.actor ?? 'github';
  const body = event.body || 'No comment provided.';
  return (
    <article className="pr-card issue-comment">
      <CardHeader actor={actor} avatarUrl={event.payload.actorAvatarUrl} bot={event.payload.actorBot}
        timestamp={event.timestamp} mark={event.outgoing && <OutgoingMark outgoing={event.outgoing} edit={onTakeBack && { take: onTakeBack }} />} actions={{
          link: event.payload.htmlUrl ?? fallbackUrl,
          markdown: body,
          onQuote: onQuote && (() => onQuote(body)),
        }} />
      <Prose className="px-4 py-(--card-pad-y)"><MarkdownBody posted={event.outgoing === undefined} body={body} repository={repository} /></Prose>
      <ReactionCounts reactions={event.payload.reactions} />
    </article>
  );
}

function ReactionCounts({ reactions }: { reactions: PullReactionDto[] }) {
  if (reactions.length === 0) return null;
  return <div className="pr-reactions">{reactions.map(reaction => (
    <span key={reaction.content}>{reactionEmoji(reaction.content)} {reaction.count}</span>
  ))}</div>;
}

export function issueParticipants(issue: Issue, timeline: WorkspaceIssueTimelineEventDto[]): IssuePerson[] {
  const participants = new Map<string, IssuePerson>();
  const add = (login: string | null | undefined, avatarUrl: string | null = null) => {
    if (!login?.trim()) return;
    const key = login.toLowerCase();
    const current = participants.get(key);
    if (!current) participants.set(key, { login, avatarUrl });
    else if (!current.avatarUrl && avatarUrl) participants.set(key, { login: current.login, avatarUrl });
  };
  add(issue.author, issue.authorAvatarUrl);
  issue.assignees.forEach(login => add(login));
  timeline.forEach(event => add(event.actor, event.payload.actorAvatarUrl));
  return [...participants.values()];
}
