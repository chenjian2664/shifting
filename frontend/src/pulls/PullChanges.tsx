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
import { Button, Failure, Loading } from '@shifting/ui/slate';
import { useHostingPresentation, usePullRequestBridge } from './PullRequestWorkspace';
import { exactTime, lineCount, plural, shortSha } from '@shifting/ui/displayText';
import { BookOpen, Bot, Check, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, ChevronUp, CircleCheck, FileDiff, Folder, GitCommitHorizontal, Lock, MessageSquare, PanelLeft } from 'lucide-react';
import { Fragment, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { NOTHING_PASTED, usePasted } from '../agents/usePasted';
import Avatar from '../Avatar';
import CopyLinkButton from '@shifting/ui/CopyLinkButton';
import { FIND_TEXT } from '../FindBar';
import { hunkScope, lineCommentBlocker, parseUnifiedDiff, type DiffRow } from '../diffParse';
import { pullRequestAttentionKey } from '../home/attention';
import { recordAttentionAction } from '../home/useAttentionVisit';
import { relativeTime } from '@shifting/ui/relativeTime';
import type {
  Bridge,
  DiffCommitDto,
  DiffFileContentDto,
  DiffFileDto,
  InlineReviewCommentDto,
  PullRequestDetailDto,
  PullRequestDto,
  PullRequestRoute,
  PullRequestViewer,
} from '../types';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { useResizablePane } from '../useResizablePane';
import { useAsyncAction } from '../useAsyncAction';
import type { ReviewNavigationTarget } from './agent-review/AgentReviewTab';
import { findingLines, type AgentReviewDto, type ReviewDraftDto, type ReviewDraftItemDto, type ReviewFindingDto, type ReviewSide } from './agent-review/contracts';
import { draftItemFor, findingInResults, messagesFor } from './agent-review/model';
import ReviewFindingCard, { type FindingPlace } from './agent-review/ReviewFindingCard';
import FindingConversation from './agent-review/ReviewThread';
import { commentLines, diffComments, filterComments, findingKey, findingsOnThreads, localKey, postedFindings, stepComment, threadKey, threadRootId,
  type CommentFilter, type DiffComment } from './diffComments';
import { useFindingActions } from './agent-review/useFindingActions';
import BetterWordsButton from './BetterWordsButton';
import CommentRow, { commentStepOf } from './CommentRow';
import CodeExcerpt, { codeLanguage, SourceCode, type ReviewCommentLine } from './CodeExcerpt';
import { buildFileTree, type FileTreeItem } from './fileTree';
import { inlineReviewComment, rangeHeading } from './lineRangeSelection';
import { useLineKeys, useLineWords, writtenFiles } from './lineWords';
import LocalReviewThreadCard, { localReviewMatchesRevision } from './local-review/LocalReviewThreadCard';
import type { LocalReviewThreadDto, LocalReviewThreads } from './local-review/types';
import MarkdownBody, { type SuggestionBase } from './MarkdownBody';
import MarkdownEditor, { CommentHeading, keepWriting } from './MarkdownEditor';
import { type Activity, send, useOutgoingThreads } from './outgoing';
import { picturesIn } from './wordsPictures';
import { commentedCodeLines, isWrittenIn, ReviewThread, threadCommentedLines, writeBehind } from './PullOverview';
import { lineButton, useKeptKeyboard } from './useKeptKeyboard';
import { useNearView } from './useNearView';
import { useViewer } from './useViewer';
import type { PullDetailUpdater } from './pullDetail';
import { errorMessage } from '../errorMessage';
import { PendingBadge, PendingFoot, ReviewThreadCard, ReviewThreadCodeTitle, ReviewThreadMessage } from './ReviewThreadCard';
import { ReviewDraftStorage, usePendingCommentEdit, useReviewDraft, wordsOf, type PendingReviewCommentChange } from './ReviewDrafts';
import type { NewerChanges, PullRequestChangesSource } from './usePullRequestChanges';
import { captureReviewCodeLines, reviewCommentDiffLines, useReviewCommentDiff, type ReviewCommentDiff } from './reviewCommentDiff';
import { MAXIMUM_EXCERPT, pullRef, usePointTarget } from '../assistant/pointTargets';
import { useComposerLesson, type ComposerLesson } from './guide/useComposerLesson';
import { learnIntent } from './guide/learnIntent';
import { pullLesson, reviewLesson } from './agent-review/reviewLesson';
import { scrollAway, usePlaceBehind } from '../scrollAway';

export type CommitRange = { start: number; end: number } | null;

export type DiffAgentComment = {
  comment: InlineReviewCommentDto;
  baseSha: string | null;
  code: string;
};

/**
 * The Agent review findings projected onto this diff.
 *
 * <p>A finding renders beside matching code, or below its file with its saved excerpt when the code
 * changed: one finding ID and one discussion, shown in two places. Placement does not reassess it.
 */
export type AgentReviewProjection = {
  review: AgentReviewDto;
  viewer: PullRequestViewer | null;
  headSha?: string;
  /** The range Agent review asked to show; a new token re-scrolls even to the same lines. */
  navigation: ReviewNavigationTarget | null;
  onReviewChange: (review: AgentReviewDto) => void;
  onOpenInReview: (findingId: string) => void;
};

/** Jumps already made. The request outlives this view, so a reloaded diff or a way back here must not make one again. */
const jumped = new WeakSet<ReviewNavigationTarget>();

const SINGLE_FILE_MODE_THRESHOLD = 20;
const MULTI_FILE_LINE_LIMIT = 1000;
const MULTI_FILE_CHARACTER_LIMIT = 128_000;

/** How wide the list of files is by itself: as its longest name, but for names that are too long and for the least a line of code needs beside it. */
const FILES_WIDTH = { least: 260, most: 380, besideCode: 240 };
/** The width the user dragged it to, for every pull request until the app ends. */
let draggedWidth: number | null = null;

/** Whether these files are too many to show together; `room` stretches the limits. */
function usesSingleFileMode(files: DiffFileDto[], room = 1): boolean {
  if (files.length > SINGLE_FILE_MODE_THRESHOLD * room) return true;
  let lines = 0;
  let characters = 0;
  for (const file of files) {
    const patch = file.patch ?? '';
    characters += patch.length;
    if (characters > MULTI_FILE_CHARACTER_LIMIT * room) return true;
    // Count without parsing closed files or allocating a second copy of every patch line.
    for (let index = 0; index < patch.length; index++) {
      if (patch.charCodeAt(index) === 10 && ++lines > MULTI_FILE_LINE_LIMIT * room) return true;
    }
  }
  return false;
}

/**
 * Brings `target` to `gap` below the top of `view`. A `long` diff draws the files around a far target only once it is reached, and they can
 * push it on, so it is put back until they are drawn.
 */
function bring(view: HTMLElement | null, target: Element | null | undefined, gap: number, behavior: ScrollBehavior, long: boolean): void {
  if (!view || !target) return;
  const distance = () => target.getBoundingClientRect().top - view.getBoundingClientRect().top - gap;
  const scroll = (how: ScrollBehavior) => view.scrollTo({ top: Math.max(0, view.scrollTop + distance()), behavior: how });
  if (!long || Math.abs(distance()) <= view.clientHeight) {
    scroll(behavior);
    return;
  }
  let frames = 6;
  const settle = () => {
    if (!target.isConnected) return;
    scroll('instant');
    if (--frames > 0) requestAnimationFrame(settle);
  };
  settle();
}

export type ReviewThreads = {
  activities: Activity[];
  pr: PullRequestDto;
  workspaceId?: string;
  unavailable: boolean;
  onRefresh: () => Promise<unknown>;
  onDetailUpdate: PullDetailUpdater;
};

type PullChangesProps = Pick<DiffViewerProps, 'toolbarTarget' | 'toolbarInViews' | 'defaultTreeOpen' | 'counts' | 'reviewThreads' | 'agentReview' | 'localReview' | 'onAskAgent' | 'onAskAgentDisabled'>
  & ReviewOptions & { id: number; changes: Omit<PullRequestChangesSource, 'selectCommit' | 'retryFailedRead'> };

type ReviewOptions = {
  repo: string;
  number: number;
  workspaceId?: string;
  canReview: boolean;
  reviewDraft?: ReviewDraftDto | null;
  pendingComments: InlineReviewCommentDto[];
  onPendingCommentsChange: PendingReviewCommentChange;
  onDetailChange: (detail: PullRequestDetailDto) => void;
};

/** Changes and Tears of time share the same remote thread source and refresh actions. */
export function pullReviewThreads(pr: PullRequestDto, detail: PullRequestDetailDto, workspaceId: string | undefined,
  onRefresh: ReviewThreads['onRefresh'], onDetailUpdate: PullDetailUpdater): ReviewThreads {
  return { activities: detail.recentActivity, pr, workspaceId,
    unavailable: detail.unavailableSections.includes('reviewThreads'), onRefresh, onDetailUpdate };
}

export type DiffViewerProps = {
  files: DiffFileDto[];
  commits?: DiffCommitDto[];
  commitRange?: CommitRange;
  loading?: boolean;
  /** Names what the files show. Newer files under the same name take the place of these around the reader; without one, each new list starts afresh. */
  view?: string;
  /** What the pull request says it changes, for the toolbar until its files are read. */
  counts?: { files: number; additions: number; deletions: number };
  /** Why the files could not be read, or not all that was asked for. */
  error?: string | null;
  onRetry?: () => unknown;
  /** The code has moved on since these files were read. */
  behind?: boolean;
  /** The newer files, which wait to be asked for. */
  newer?: NewerChanges | null;
  /** Told when the reader starts to use the files. */
  onUse?: () => void;
  toolbarTarget?: HTMLElement | null;
  /** The tools stand in the row of the page's views, whose tab and end say already how many files and lines changed. */
  toolbarInViews?: boolean;
  toolbarStart?: ReactNode;
  toolbarVisible?: boolean;
  defaultTreeOpen?: boolean;
  onCommitRangeChange?: (range: CommitRange) => void;
  review?: ReviewOptions;
  reviewThreads?: ReviewThreads;
  agentReview?: AgentReviewProjection;
  localReview?: LocalReviewThreads;
  onAskAgent?: (comment: DiffAgentComment) => Promise<void>;
  onAskAgentDisabled?: string | null;
  loadFileContent?: (
    path: string,
    baseSha?: string,
    headSha?: string,
  ) => Promise<DiffFileContentDto>;
};

/** The files a pull request changes, with what is written on them until it is sent. */
export default function PullChanges({
  changes,
  id,
  repo,
  number,
  workspaceId,
  canReview,
  reviewDraft,
  pendingComments,
  onPendingCommentsChange,
  onDetailChange,
  ...diff
}: PullChangesProps) {
  const bridge = usePullRequestBridge();
  const { behind, commits, commitRange } = changes;
  const loadFileContent = async (path: string, baseSha?: string, headSha?: string) => {
    if (baseSha !== undefined || !behind) return bridge.refreshPrDiffFileContent(repo, number, path, baseSha, headSha);
    // Without refs the host answers from its newest files. These are older, so it reads them first, by their own.
    const base = commits.at(0)?.parentSha, head = commits.at(-1)?.sha;
    if (!base || !head) throw new Error('Show the new changes to read more of this file.');
    await bridge.refreshPrDiffFiles(repo, number, base, head);
    return bridge.refreshPrDiffFileContent(repo, number, path, base, head);
  };
  return (
    <ReviewDraftStorage value={wordsOf({ id, number })}>
      <DiffViewer
        {...diff}
        files={changes.files} commits={commits} commitRange={commitRange} onCommitRangeChange={changes.changeCommitRange}
        view={changes.view} behind={behind} newer={changes.newer} onUse={changes.onUse}
        loading={changes.loading} error={changes.error} onRetry={changes.retry}
        review={{
          repo,
          number,
          workspaceId,
          canReview,
          reviewDraft,
          pendingComments,
          onPendingCommentsChange,
          onDetailChange,
        }}
        loadFileContent={loadFileContent}
      />
    </ReviewDraftStorage>
  );
}

/** What the reader has open, for as long as the page shows the same thing; newer files take the place of the ones it began with. */
type Reading = {
  of: unknown;
  /** The file they are at, which is the open one while files show one at a time. */
  file: string | null;
  closed: ReadonlySet<string>;
  all: boolean;
  /** Too many to show together. */
  single: boolean;
};
const NOTHING_READ: Reading = { of: null, file: null, closed: new Set(), all: false, single: false };

export function DiffViewer({
  files,
  commits = [],
  commitRange = null,
  loading = false,
  view,
  counts,
  error = null,
  onRetry,
  behind = false,
  newer = null,
  onUse,
  toolbarTarget,
  toolbarInViews = false,
  toolbarStart,
  toolbarVisible = true,
  defaultTreeOpen = false,
  onCommitRangeChange,
  review: hostReview,
  reviewThreads: remoteThreads,
  agentReview,
  localReview,
  onAskAgent,
  onAskAgentDisabled,
  loadFileContent,
}: DiffViewerProps) {
  const drafts = useContext(ReviewDraftStorage);
  const reviewThreads = useOutgoingThreads(placedThreads(remoteThreads, commits, behind), path => files.find(file => file.filename === path)?.patch);
  const review = withoutSent(hostReview, reviewThreads);
  const viewer = useViewer(Boolean(review?.canReview || review?.pendingComments.length || reviewThreads));
  const [treeOpenByMode, setTreeOpenByMode] = useState<{ compact?: boolean; expanded?: boolean }>({});
  const treeMode = defaultTreeOpen ? 'expanded' : 'compact';
  const treeOpen = treeOpenByMode[treeMode] ?? defaultTreeOpen;
  const scrollRef = useRef<HTMLDivElement>(null);
  const start = view ?? files;
  const [reading, setReading] = useState(NOTHING_READ);
  const tooMany = useMemo(() => usesSingleFileMode(files, 2), [files]);
  if (files.length > 0 && reading.of !== start) {
    setReading({ ...NOTHING_READ, of: start, file: files.some(file => file.filename === reading.file) ? reading.file : files[0].filename, single: usesSingleFileMode(files) });
  }
  // Newer files show the way these do, so nothing folds by itself. Once there are far too many, only the file in view stays open.
  else if (tooMany && !reading.single && reading.of === start) setReading({ ...reading, single: true, file: fileInView(scrollRef.current) ?? reading.file });
  const { file: selected, closed, all: allFilesOpen, single: singleFileMode } = reading;
  const openFile = useCallback((filename: string) => setReading(now => ({ ...now, file: filename, closed: reopened(now.closed, filename) })), []);
  const unread = files.length === 0 && (loading || error !== null);
  const ghosts = useGhostFiles(unread || commitRange !== null ? null : files);
  useSwappedInPlace(scrollRef, files, view, newer !== null);
  useKeptKeyboard(scrollRef);
  usePlaceBehind(scrollRef, readerAt);
  const fileTreeId = useId();
  const treeItems = useMemo(() => buildFileTree(files, file => file.filename), [files]);
  const totals = useMemo(() => files.reduce((sum, file) => ({
    additions: sum.additions + file.additions,
    deletions: sum.deletions + file.deletions,
  }), { additions: 0, deletions: 0 }), [files]);
  const baseSha = commitRange === null ? undefined : commits[commitRange.start]?.parentSha ?? undefined;
  const headSha = commitRange === null
    ? commits[commits.length - 1]?.sha
    : commits[commitRange.end]?.sha;
  const head = commits.at(-1)?.sha ?? reviewThreads?.pr.headSha ?? agentReview?.review.observedHeadSha;
  const workspaceId = review?.workspaceId ?? reviewThreads?.workspaceId ?? agentReview?.review.workspaceId;
  const learn = useComposerLesson({
    ...review ? pullLesson(workspaceId, { repo: review.repo, number: review.number, headSha: head ?? null }) : reviewLesson(agentReview?.review ?? null),
    title: reviewThreads?.pr.title ?? review?.repo ?? null,
  });
  const selectedCommit = commitRange !== null && commitRange.start === commitRange.end
    ? commits[commitRange.start] : undefined;
  const selectedMessage = selectedCommit ? splitCommitMessage(selectedCommit.message) : null;
  const isFileOpen = (filename: string) =>
    !closed.has(filename) && (allFilesOpen || !singleFileMode || selected === filename);
  const everyFileOpen = files.length > 0 && files.every(file => isFileOpen(file.filename));
  // Drawing thousands of open files at once freezes the window, so a long diff draws those near the view.
  const nearView = singleFileMode && allFilesOpen ? scrollRef : null;
  const long = useRef(false);
  long.current = nearView !== null;
  const [sought, setSought] = useState('');
  const visibleFiles = new Set(files.filter(file => isFileOpen(file.filename)).map(file => file.filename));
  const filePaths = new Set(files.map(file => file.filename));
  const visibleReplyTargets = new Set(reviewThreads?.activities.flatMap(activity => {
    if (activity.eventType !== 'review_thread') return [];
    const { path, comments } = activity.payload;
    if (path !== null && filePaths.has(path) && !visibleFiles.has(path)) return [];
    const root = comments.find(comment => comment.inReplyToId === null) ?? comments[0];
    return root?.remoteId == null ? [] : [root.remoteId];
  }));
  const pendingOutsideFiles = review?.reviewDraft?.items.filter(item => item.replyToCommentId != null
    ? item.publication !== null || !visibleReplyTargets.has(item.replyToCommentId)
    : !visibleFiles.has(item.path)) ?? [];

  // Another choice of commits starts at its top. A view that shows again is not another one.
  const place = view ?? `${baseSha}:${headSha}`;
  const placed = useRef(place);
  useEffect(() => {
    if (placed.current === place) return;
    placed.current = place;
    scrollRef.current?.scrollTo({ top: 0 });
  }, [place]);

  useEffect(() => {
    if (nearView === null) return;
    const draw = (event: Event) => {
      const words = (event as CustomEvent<string>).detail;
      // Behind another tab Find sees no file; here it looks right after this, so the files that hold the words are drawn at once.
      if (words === '' || nearView.current?.offsetParent == null) setSought('');
      else flushSync(() => setSought(words));
    };
    window.addEventListener(FIND_TEXT, draw);
    return () => {
      window.removeEventListener(FIND_TEXT, draw);
      setSought('');
    };
  }, [nearView]);

  const requestedNavigation = agentReview?.navigation ?? null;
  const findings = agentReview?.review.findings.filter(finding =>
    findingInResults(agentReview.review, finding) && finding.state !== 'WITHDRAWN' && finding.path !== null) ?? [];
  const navigationFinding = findings.find(finding => finding.id === requestedNavigation?.findingId);
  const navigationPath = navigationFinding?.path ?? null;
  const navigation = navigationPath !== null && commitRange === null && !loading ? requestedNavigation : null;
  const displayedAgentReview = agentReview === undefined ? undefined : { ...agentReview, navigation };
  // Open the file first, so a single-file view mounts the inline card or its file-end fallback.
  useEffect(() => {
    if (navigation === null || navigationPath === null || jumped.has(navigation)) return;
    if (files.some(file => file.filename === navigationPath)) openFile(navigationPath);
    const scroll = () => {
      const target = scrollRef.current?.querySelector(`[data-finding-id="${CSS.escape(navigation.findingId)}"]`);
      if (!target) return;
      const disclosure = target.querySelector('details');
      if (disclosure) disclosure.open = true;
      bring(scrollRef.current, target, 96, 'smooth', long.current);
      // Without files yet, the finding only waits where it will not stay.
      if (files.length > 0) jumped.add(navigation);
    };
    // Two frames: the first mounts the file the click may just have opened, the second measures it.
    requestAnimationFrame(() => requestAnimationFrame(scroll));
  }, [files, navigation, navigationPath, openFile]);

  const [commentFilter, setCommentFilter] = useState<CommentFilter>('open');
  /** The comment picked in the list or by a step. */
  const [focus, setFocus] = useState<string | null>(null);
  const reviewResult = agentReview?.review;
  const posted = useMemo(() => postedFindings(reviewResult), [reviewResult]);
  const threadActivities = reviewThreads?.activities;
  const localThreads = localReview?.threads;
  const comments = useMemo(() => diffComments({ activities: threadActivities ?? [], review: reviewResult, localThreads: localThreads ?? [],
    paths: files.map(file => file.filename) }), [threadActivities, reviewResult, localThreads, files]);
  const [sidePane, setSidePane] = useState<'files' | 'comments'>('files');
  const dragged = useResizablePane(draggedWidth, 160, 480);
  const [namesWidth, setNamesWidth] = useState(FILES_WIDTH.least);
  const tree = useRef<HTMLElement>(null);
  useEffect(() => { if (dragged.width !== null) draggedWidth = dragged.width; }, [dragged.width]);
  const listsFiles = treeOpen && (sidePane === 'files' || comments.length === 0);
  useLayoutEffect(() => {
    if (!listsFiles || tree.current === null) return;
    const cut = Math.max(0, ...[...tree.current.querySelectorAll('.pull-file-tree__label')].map(label => label.scrollWidth - label.clientWidth));
    if (cut > 0) setNamesWidth(Math.min(FILES_WIDTH.most, tree.current.offsetWidth + cut + 1));
  }, [listsFiles, treeItems]);
  const listedComments = filterComments(comments, commentFilter);
  const commentAt = listedComments.findIndex(comment => comment.key === focus);
  const commentCounts = useMemo(() => {
    const counts = new Map<string, { open: number; resolved: number }>();
    for (const comment of comments) {
      const count = counts.get(comment.path) ?? { open: 0, resolved: 0 };
      if (comment.resolved) count.resolved++;
      else count.open++;
      counts.set(comment.path, count);
    }
    return counts;
  }, [comments]);
  const openCounts = useMemo(() => new Map([...commentCounts].map(([path, count]) => [path, count.open])), [commentCounts]);
  const findingsShownAsThreads = useMemo(() => findingsOnThreads(threadActivities ?? [], posted), [threadActivities, posted]);
  const goToComment = (comment: DiffComment) => {
    if (files.some(file => file.filename === comment.path)) openFile(comment.path);
    setFocus(comment.key);
    // Two frames, as for findings: a resolved comment shows and its file opens before it is measured.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      bring(scrollRef.current, scrollRef.current?.querySelector(`[data-comment-key="${CSS.escape(comment.key)}"]`), 96,
        window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', long.current);
    }));
  };
  const stepThroughComments = (step: 1 | -1) => {
    const next = stepComment(listedComments, focus, step);
    if (next !== null) goToComment(next);
  };
  const openSidePane = (pane: 'files' | 'comments') => {
    const closing = treeOpen && sidePane === pane;
    setSidePane(pane);
    setTreeOpenByMode(previous => ({ ...previous, [treeMode]: !closing }));
  };

  useEffect(() => {
    if (comments.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const step = commentStepOf(event);
      // A page kept mounted behind another tab has no box, and must not step.
      if (step === null || scrollRef.current?.offsetParent == null) return;
      event.preventDefault();
      stepThroughComments(step);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const pick = (filename: string) => {
    openFile(filename);
    const scrollToFile = () => bring(scrollRef.current,
      scrollRef.current?.querySelector(`[data-file-card="${CSS.escape(filename)}"]`), 12, 'instant', long.current);
    if (singleFileMode) requestAnimationFrame(scrollToFile);
    else scrollToFile();
  };

  const toggle = (filename: string) => {
    const page = scrollRef.current, card = page?.querySelector(`[data-file-card="${CSS.escape(filename)}"]`), header = card?.firstElementChild;
    const top = (element: Element | null | undefined) => (element?.getBoundingClientRect().top ?? 0) - (page?.getBoundingClientRect().top ?? 0);
    const opens = !isFileOpen(filename), pressed = top(header);
    flushSync(() => { if (opens) openFile(filename); else setReading(now => ({ ...now, file: filename, closed: new Set([...now.closed, filename]) })); });
    if (page == null || card == null) return;
    // The header stays where it was pressed, whatever folded above it, and at the top where it was stuck. Only a file with no room below it goes up there to show from its first line.
    const place = opens && pressed + card.clientHeight > page.clientHeight ? 0 : pressed;
    scrollAway(page, () => top(card) + card.clientTop - place);
  };
  // Until the files are read the pull request says how many there are. How many the chosen commits change is not known then.
  const total = !unread ? { files: files.length, ...totals } : commitRange === null ? counts : undefined;
  const news = newer === null ? '' : newer.commits === 0 ? 'New changes' : plural(newer.commits, 'new commit');

  const treeTitle = `${treeOpen ? 'Hide' : 'Show'} changed files`, foldTitle = `${everyFileOpen ? 'Collapse' : 'Expand'} all file diffs`;
  const treeToggle = { type: 'button' as const, 'aria-expanded': treeOpen, 'aria-controls': fileTreeId, title: treeTitle,
    onClick: () => setTreeOpenByMode(previous => ({ ...previous, [treeMode]: !treeOpen })) };
  const foldToggle = { type: 'button' as const, className: 'pull-changes__bulk-toggle', 'aria-label': foldTitle, title: foldTitle,
    onClick: () => setReading(now => ({ ...now, all: !everyFileOpen, closed: new Set(everyFileOpen ? files.map(file => file.filename) : []) })) };
  const toolbar = toolbarVisible ? (
    <div className="pull-changes__toolbar">
      {toolbarInViews ? <span className="pull-changes__actions">
        <Button variant="ghost" size="icon-sm" className="pull-changes__files-toggle" aria-label={treeTitle} {...treeToggle}><PanelLeft aria-hidden="true" /></Button>
        {files.length > 0 && <Button variant="ghost" size="icon-sm" {...foldToggle}>{everyFileOpen ? <ChevronsDownUp aria-hidden="true" /> : <ChevronsUpDown aria-hidden="true" />}</Button>}
      </span> : <>
        <button className={`pull-changes__files-toggle${treeOpen ? ' is-active' : ''}`} {...treeToggle}>
          <PanelLeft size={14} aria-hidden="true" />
          <span>{total === undefined ? 'Changed files' : plural(total.files, 'changed file')}</span>
        </button>
        {files.length > 0 && <button {...foldToggle}>
          {everyFileOpen ? <ChevronsDownUp size={14} aria-hidden="true" /> : <ChevronsUpDown size={14} aria-hidden="true" />}<span>{everyFileOpen ? 'Collapse all' : 'Expand all'}</span>
        </button>}
      </>}
      {toolbarStart}
      {onCommitRangeChange && (
        <CommitPicker commits={commits} range={commitRange} onChange={onCommitRangeChange} />
      )}
      {newer !== null && <span className="pull-changes__newer" role="status">
        <GitCommitHorizontal size={14} aria-hidden="true" />
        <span className="pull-changes__newer-what">{news}</span>
        {/* The press leaves the keyboard where it is, so a comment can be written on. */}
        <Button variant="outline" size="xs" type="button" aria-label={`Show ${news.toLowerCase()}`} title="Show the newest files. You stay at the same line."
          onMouseDown={event => event.preventDefault()} onClick={newer.show}>Show<span className="pull-changes__newer-few"> {newer.commits || ''} new</span></Button>
      </span>}
      {toolbarInViews ? commitRange !== null && !unread && <span className="pull-changes__picked">{plural(files.length, 'file')}</span>
        : total !== undefined && <span className="pull-changes__totals">
          <span>+{lineCount(total.additions)}</span>
          <span>−{lineCount(total.deletions)}</span>
        </span>}
      {comments.length > 0 && <div className="pull-changes__comment-step" role="group" aria-label="Step through review comments">
        <button type="button" className="pull-changes__comment-count" aria-pressed={treeOpen && sidePane === 'comments'}
          title={treeOpen && sidePane === 'comments' ? 'Hide the comment list' : 'Show the comment list'} onClick={() => openSidePane('comments')}>
          <MessageSquare size={14} aria-hidden="true" />
          <span aria-live="polite">{commentAt < 0 ? listedComments.length : `${commentAt + 1} of ${listedComments.length}`}{' '}
            <span className="pull-changes__comment-filter">{commentFilter === 'all' ? 'comments' : commentFilter}</span></span>
        </button>
        <button type="button" aria-label="Previous comment" title="Previous comment (Shift N)" aria-keyshortcuts="Shift+N"
          disabled={listedComments.length === 0} onClick={() => stepThroughComments(-1)}><ChevronUp size={16} aria-hidden="true" /></button>
        <button type="button" aria-label="Next comment" title="Next comment (N)" aria-keyshortcuts="N"
          disabled={listedComments.length === 0} onClick={() => stepThroughComments(1)}><ChevronDown size={16} aria-hidden="true" /></button>
      </div>}
    </div>
  ) : null;

  return (
    <div className="pull-changes" onPointerDownCapture={onUse} onKeyDownCapture={onUse} onScrollCapture={onUse}>
      {learn.reader}
      {toolbarTarget && toolbar ? createPortal(toolbar, toolbarTarget) : toolbar}
      <div className="pull-changes__panes">
        {treeOpen && <>
          <nav
            ref={tree}
            id={fileTreeId}
            className="pull-file-tree"
            aria-label={sidePane === 'comments' && comments.length > 0 ? 'Review comments' : 'Changed files'}
            style={{ flexBasis: dragged.width ?? `max(${FILES_WIDTH.least}px, min(${namesWidth}px, 100% - ${FILES_WIDTH.besideCode}px))` }}
          >
            {comments.length > 0 && <div className="pull-side-switch" data-tabs="choice" role="group" aria-label="Show in this pane">
              <button type="button" aria-pressed={sidePane === 'files'} onClick={() => setSidePane('files')}>
                Files <span>{files.length}</span></button>
              <button type="button" aria-pressed={sidePane === 'comments'} onClick={() => setSidePane('comments')}>
                Comments <span>{comments.length - comments.filter(comment => comment.resolved).length} open</span></button>
            </div>}
            {sidePane === 'comments' && comments.length > 0
              ? <CommentList comments={comments} filter={commentFilter} onFilter={setCommentFilter} current={focus} onPick={goToComment} />
              : <FileTreeItems items={treeItems} selected={selected} onPick={pick} openCounts={openCounts} />}
          </nav>
          <div
            className={`pull-file-tree__resize${dragged.resizing ? ' is-resizing' : ''}`}
            role="separator"
            aria-label="Resize changed files"
            aria-orientation="vertical"
            title="Drag to resize"
            onMouseDown={event => dragged.startResize(event, tree.current?.offsetWidth)}
          />
        </>}
        <div className="pull-changes__scroll" ref={scrollRef}>
          {selectedCommit && selectedMessage && <article className="pull-commit-message" aria-label="Selected commit message">
            <div className="pull-commit-message__body">
              <h3>{selectedMessage.subject}</h3>
              {selectedMessage.body !== '' && <pre>{selectedMessage.body}</pre>}
            </div>
            <footer>
              <Avatar login={selectedCommit.author ?? ''} size={20} />
              <span><strong>{selectedCommit.author || 'Unknown author'}</strong> authored
                {selectedCommit.authoredAt && <> <time dateTime={selectedCommit.authoredAt} title={exactTime(selectedCommit.authoredAt)}>
                  {relativeTime(selectedCommit.authoredAt)}
                </time></>}
              </span>
            </footer>
          </article>}
          {loading && <Loading>{commitRange === null ? 'Loading files…' : 'Loading the chosen commits…'}</Loading>}
          {error !== null && files.length > 0 && <p className="pull-diff-file__content-error" role="alert">{error}</p>}
          {reviewThreads?.unavailable && <Failure line title="Couldn’t load the review comments" onRetry={reviewThreads.onRefresh} />}
          {!loading && files.length === 0 && (error !== null && onRetry !== undefined
            ? <Failure title="Couldn’t load the changed files" why={error} onRetry={onRetry} />
            : <div className="hp-empty">No changed files reported.</div>)}
          {[...files, ...ghosts].map(file => (
            <DiffFileCard
              key={`${place}:${file.filename}`}
              file={file}
              ghost={ghosts.includes(file)}
              baseSha={baseSha}
              headSha={headSha}
              review={review}
              reviewThreads={reviewThreads}
              agentReview={displayedAgentReview}
              localReview={localReview}
              learn={learn}
              onAskAgent={onAskAgent}
              onAskAgentDisabled={onAskAgentDisabled}
              fullDiff={commitRange === null}
              viewer={viewer}
              loadFileContent={loadFileContent}
              open={isFileOpen(file.filename) || ghosts.includes(file)}
              nearView={nearView}
              chosen={selected === file.filename}
              sought={sought}
              onToggle={() => toggle(file.filename)}
              focusKey={focus}
              posted={posted}
              commentCount={commentCounts.get(file.filename)}
            />
          ))}
          {/* Off the diff there is no line to keep a check on, so a resolved comment shows only when picked. */}
          {displayedAgentReview && !unread && <UnplacedAgentFindings agentReview={displayedAgentReview} focusKey={focus}
            findings={findings.filter(finding => !files.some(file => file.filename === finding.path) && !findingsShownAsThreads.has(finding.id)
              && (finding.state !== 'RESOLVED' || focus === findingKey(finding) || finding.id === navigation?.findingId))}
            place="outside" label="Review findings on files outside this diff" />}
          {reviewThreads && !unread && <UnplacedReviewThreads focusKey={focus}
            draw={activity => <DiffReviewThread reviewThreads={reviewThreads} activity={activity} viewer={viewer} review={review}
              agentReview={displayedAgentReview} finding={posted.get(threadRootId(activity) ?? -1)} open={activity.payload.resolved || undefined} />}
            activities={reviewThreads.activities.filter(activity => activity.eventType === 'review_thread'
              && !files.some(file => file.filename === activity.payload.path) && (!activity.payload.resolved || focus === threadKey(activity) || isWrittenIn(drafts, activity)))}
            label="Review comments on files outside this diff"
          />}
          {localReview && !unread && <UnplacedLocalReviewThreads localReview={localReview} focusKey={focus}
            threads={localReview.threads.filter(thread => thread.learningAnchor == null && !files.some(file => file.filename === thread.path)
              && (!thread.resolved || focus === localKey(thread)))}
            baseSha={baseSha} headSha={headSha} />}
          {review !== undefined && <PendingReviewCards items={pendingOutsideFiles} repository={review.repo} viewer={viewer}
            diff={{ files, headSha: headSha ?? null }} onChange={review.onPendingCommentsChange} />}
        </div>
      </div>
    </div>
  );
}

/** A comment that is sent waits in the review's draft under its key until it is known to be there. It shows as the thread it opens, so not once more as a pending one. */
function withoutSent(review: ReviewOptions | undefined, threads: ReviewThreads | undefined): ReviewOptions | undefined {
  const keys = new Set(threads?.activities.flatMap(({ outgoing }) => outgoing?.to.kind === 'line' ? [outgoing.to.key] : []));
  if (review === undefined || keys.size === 0) return review;
  return { ...review, pendingComments: review.pendingComments.filter(({ draftItemId }) => draftItemId === undefined || !keys.has(draftItemId)),
    reviewDraft: review.reviewDraft && { ...review.reviewDraft, items: review.reviewDraft.items.filter(({ id }) => !keys.has(id)) } };
}

type ThreadPlace = Pick<ReviewThreads['activities'][number]['payload'], 'line' | 'startLine' | 'outdated'>;
/** Where threads were in the files of these commits, which a panel that is closed and opened again still shows. */
const threadPlaces = new WeakMap<readonly DiffCommitDto[], ReadonlyMap<number | null, ThreadPlace>>();

/** The host counts a thread's lines in its newest files. While older ones are on the page, each thread stays where it was in them. */
function placedThreads(threads: ReviewThreads | undefined, commits: readonly DiffCommitDto[], behind: boolean): ReviewThreads | undefined {
  if (threads === undefined) return undefined;
  const isThread = (activity: ReviewThreads['activities'][number]) => activity.eventType === 'review_thread';
  if (!behind) {
    threadPlaces.set(commits, new Map(threads.activities.filter(isThread).map(({ remoteId, payload: { line, startLine, outdated } }) => [remoteId, { line, startLine, outdated }])));
    return threads;
  }
  const places = threadPlaces.get(commits);
  return { ...threads, activities: threads.activities.map(activity => !isThread(activity) ? activity : { ...activity, payload: { ...activity.payload,
    // One written since then counts in the files it was written on, which are these.
    ...places?.get(activity.remoteId) ?? { line: activity.payload.originalLine, startLine: activity.payload.originalStartLine, outdated: false } } }) };
}

/** Files that the pull request no longer changes, which stay on the page while a comment is being written on them. `files` are all that it changes. */
function useGhostFiles(files: DiffFileDto[] | null): DiffFileDto[] {
  const drafts = useContext(ReviewDraftStorage);
  // One that shows stays while its box does, also when its words are erased for others.
  const shown = useRef<readonly string[]>([]);
  const written = () => drafts === null || files === null ? '' : writtenFiles(drafts).filter(([path, body]) => !files.some(file => file.filename === path)
    && (body.trim() !== '' || shown.current.includes(path))).map(([path]) => path).join('\n');
  const paths = useSyncExternalStore(drafts?.listen ?? HEAR_NOTHING, written, written);
  shown.current = paths === '' ? [] : paths.split('\n');
  return useMemo(() => paths === '' ? [] : paths.split('\n').map(filename => ({ filename, status: 'no longer changed', additions: 0, deletions: 0, patch: null })), [paths]);
}
const HEAR_NOTHING = () => () => {};

/** A file's own header stays at the top of the view, over the lines behind it. */
const HEADER_ROOM = 40;

const inView = (element: Element, view: DOMRect) => {
  const { top, bottom, height } = element.getBoundingClientRect();
  return height > 0 && bottom > view.top + HEADER_ROOM && top < view.bottom;
};

const fieldsOf = (card: Element) => [...card.querySelectorAll('textarea')].filter(field => field.checkVisibility());

/** What is in view, first what the reader is at: the words they are writing, words they left, then the lines from the top. */
function readerAt(host: HTMLElement): HTMLElement[] {
  const box = host.getBoundingClientRect(), cards = [...host.querySelectorAll<HTMLElement>('[data-comment-key]')];
  const written = (isIt: (field: HTMLTextAreaElement) => boolean) => cards.filter(card => fieldsOf(card).some(isIt));
  return [...written(field => field === document.activeElement), ...written(field => field.value.trim() !== ''), ...host.querySelectorAll<HTMLElement>('[data-diff-row]'),
    ...cards, ...host.querySelectorAll<HTMLElement>('[data-file-card]')].filter(element => inView(element, box));
}
const fileInView = (host: HTMLElement | null) => host === null ? undefined
  : readerAt(host).map(element => element.closest<HTMLElement>('[data-file-card]')).find(card => card !== null)?.dataset.fileCard;

/** Where a line or a card is: one that is being written in, where its words are, whatever stands around them. */
const topOf = (element: HTMLElement) => (element.dataset.commentKey === undefined ? element : fieldsOf(element)[0] ?? element).getBoundingClientRect().top;

/**
 * Newer files take the place of the ones on the page in one step. What the reader is writing stays at the same height, else the first line in
 * view that is still there does, and the keyboard stays in the words. So it does while they still `wait`, as a narrow bar grows a line to say so.
 */
function useSwappedInPlace(scroller: RefObject<HTMLElement | null>, files: DiffFileDto[], view: string | undefined, wait: boolean): void {
  const page = useRef({ files, view, wait });
  const before = useRef<{ tops: [HTMLElement, number][]; typing: { card: string; field: string | null; from: number; to: number } | null; asked: boolean } | null>(null);
  if (page.current.files !== files || page.current.wait !== wait) {
    const { files: last, view: of } = page.current;
    page.current = { files, view, wait };
    const host = scroller.current;
    // Measured while the old files are still drawn, which a function component can do only here.
    if (host !== null && view !== undefined && of === view && last.length > 0 && files.length > 0) {
      const active = document.activeElement;
      const field = active instanceof HTMLTextAreaElement && host.contains(active) ? active : null;
      const holder = field?.closest<HTMLElement>('[data-comment-key]') ?? null;
      before.current = {
        tops: readerAt(host).map(element => [element, topOf(element)]),
        typing: field === null || holder === null ? null : { card: holder.dataset.commentKey ?? '', field: field.ariaLabel, from: field.selectionStart, to: field.selectionEnd },
        asked: active?.closest('.pull-changes__newer') != null,
      };
    }
  }
  useLayoutEffect(() => {
    const host = scroller.current, was = before.current;
    before.current = null;
    if (host === null || was === null) return;
    const card = (key: string) => host.querySelector<HTMLElement>(`[data-comment-key="${CSS.escape(key)}"]`);
    for (const [element, top] of was.tops) {
      const now = element.isConnected ? element : element.dataset.commentKey === undefined ? null : card(element.dataset.commentKey);
      if (now === null) continue;
      scrollAway(host, () => topOf(now) - top);
      // The button that a key pressed goes, and the keyboard is where the reader is.
      if (was.asked) (fieldsOf(now)[0] ?? lineButton(now) ?? now.querySelector('button'))?.focus({ preventScroll: true });
      break;
    }
    // A card drawn in another place is another element, which the keyboard does not follow by itself.
    if (was.typing === null || document.activeElement instanceof HTMLTextAreaElement) return;
    const { card: key, field: name, from, to } = was.typing;
    const fields = fieldsOf(card(key) ?? host);
    const field = fields.find(each => each.ariaLabel === name) ?? fields[0];
    field?.focus({ preventScroll: true });
    field?.setSelectionRange(from, to);
  }, [files, scroller, wait]);
}

/** How far each level of folders stands in, in pixels. */
const TREE_STEP = 12;

function FileTreeItems({ items, selected, onPick, openCounts, depth = 0 }: {
  items: FileTreeItem<DiffFileDto>[];
  selected: string | null;
  onPick: (filename: string) => void;
  /** Open review comments by file. */
  openCounts: ReadonlyMap<string, number>;
  depth?: number;
}) {
  const branchStyle = depth === 0
    ? undefined
    : { '--tree-line-left': `${13 + (depth - 1) * TREE_STEP}px` } as CSSProperties;
  const rowStyle = { paddingLeft: 7 + depth * TREE_STEP };

  return (
    <ul className={`pull-file-tree__list${depth > 0 ? ' is-branch' : ''}`} style={branchStyle}>
      {items.map(item => item.kind === 'directory' ? (
        <li className="pull-file-tree__folder" key={`directory:${item.path}`}>
          <details open>
            <summary title={item.path} aria-label={item.path} style={rowStyle}>
              <ChevronRight className="pull-file-tree__chevron" size={12} aria-hidden="true" />
              <Folder className="pull-file-tree__folder-icon" size={16} aria-hidden="true" />
              <span className="pull-file-tree__label">{item.name}</span>
            </summary>
            <FileTreeItems items={item.children} selected={selected} onPick={onPick} openCounts={openCounts} depth={depth + 1} />
          </details>
        </li>
      ) : (
        <li key={`file:${item.path}`}>
          <button
            type="button"
            className={`pull-file-tree__file${selected === item.path ? ' is-active' : ''}`}
            aria-current={selected === item.path ? 'true' : undefined}
            aria-label={`${item.path}, ${fileStatusBadge(item.entry.status).title}`}
            onClick={() => onPick(item.path)}
            onMouseEnter={event => {
              const label = event.currentTarget.querySelector<HTMLElement>('.pull-file-tree__label');
              const title = filenameTooltip(item.name, label?.scrollWidth ?? 0, label?.clientWidth ?? 0);
              if (title === undefined) event.currentTarget.removeAttribute('title');
              else event.currentTarget.title = title;
            }}
            onMouseLeave={event => event.currentTarget.removeAttribute('title')}
            style={rowStyle}
          >
            <span className="pull-file-tree__spacer" aria-hidden="true" />
            <FileDiff className={`pull-file-tree__file-icon is-${fileStatusBadge(item.entry.status).kind}`} size={16} aria-hidden="true" />
            <span className="pull-file-tree__label">{item.name}</span>
            {(openCounts.get(item.path) ?? 0) > 0 && <span className="pull-file-tree__comments" aria-label={`${openCounts.get(item.path)} open comments`}>
              <MessageSquare size={12} aria-hidden="true" />{openCounts.get(item.path)}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

const FILTER_LABELS: Record<CommentFilter, string> = { open: 'Open', resolved: 'Resolved', all: 'All' };

/** Every review comment on the page by file, to pick one and go to it. */
function CommentList({ comments, filter, onFilter, current, onPick }: {
  comments: readonly DiffComment[];
  filter: CommentFilter;
  onFilter: (filter: CommentFilter) => void;
  current: string | null;
  onPick: (comment: DiffComment) => void;
}) {
  const resolved = comments.filter(comment => comment.resolved).length;
  const counts: Record<CommentFilter, number> = { open: comments.length - resolved, resolved, all: comments.length };
  const listed = filterComments(comments, filter);
  const files = Map.groupBy(listed, comment => comment.path);
  return <div className="pull-comment-list">
    <div className="pull-comment-list__filters" data-tabs="page" data-size="sm" role="group" aria-label="Show comments">
      {(['open', 'resolved', 'all'] as const).map(value => <button type="button" key={value} aria-pressed={filter === value}
        onClick={() => onFilter(value)}>{FILTER_LABELS[value]} <span>{counts[value]}</span></button>)}
    </div>
    {listed.length === 0 && <p className="pull-comment-list__empty">{filter === 'resolved' ? 'No resolved comments.' : 'No open comments.'}</p>}
    {[...files].map(([path, fileComments]) => <section key={path} aria-label={path}>
      <h3 title={path}><FileDiff size={14} aria-hidden="true" /><span>{path.slice(path.lastIndexOf('/') + 1)}</span></h3>
      <ul>{fileComments.map(comment => <li key={comment.key}>
        <CommentRow className={comment.resolved ? 'is-resolved' : undefined} aria-current={comment.key === current || undefined} onClick={() => onPick(comment)}
          lead={comment.resolved ? <CircleCheck className="pull-comment-list__done" size={16} aria-label="Resolved" />
            : comment.private ? <Lock size={16} aria-label="Only you" /> : <MessageSquare size={16} aria-label="Open" />}
          meta={<>{commentLines(comment)} · {comment.private ? `Only you · ${comment.author}` : comment.author}
            {comment.from !== null && ` · from your review ${comment.from}`}</>}
          text={comment.text} />
      </li>)}</ul>
    </section>)}
    <p className="pull-comment-list__keys"><kbd>N</kbd> next · <kbd>Shift N</kbd> previous</p>
  </div>;
}

export function filenameTooltip(filename: string, contentWidth: number, visibleWidth: number): string | undefined {
  return contentWidth > visibleWidth ? filename : undefined;
}

function reopened(closed: ReadonlySet<string>, filename: string): ReadonlySet<string> {
  if (!closed.has(filename)) return closed;
  const next = new Set(closed);
  next.delete(filename);
  return next;
}

function splitCommitMessage(message: string | null): { subject: string; body: string } {
  const [firstLine = '', ...rest] = (message ?? '').split(/\r?\n/);
  // Drop Git's subject separator while preserving the body's indentation and blank lines.
  return { subject: firstLine.trim() || 'Untitled commit', body: rest.join('\n').replace(/^\s*\n/, '').trimEnd() };
}

export function CommitPicker({ commits, range, onChange }: {
  commits: DiffCommitDto[];
  range: CommitRange;
  onChange: (range: CommitRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draftRange, setDraftRange] = useState<CommitRange>(range);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => setDraftRange(range), [commits, range]);

  const close = () => setOpen(false);
  const dismiss = usePopoverDismiss(close, true);

  if (commits.length === 0) return null;
  const selectedCount = range === null ? commits.length : range.end - range.start + 1;

  return (
    <div className="pull-commit-picker">
      <button type="button" aria-expanded={open} aria-label={`Choose commits, ${selectedCount} selected`} aria-description={range === null ? undefined : `${commits.length} commits in total`}
        onClick={() => {
          setOpen(!open);
          if (open) return;
          setDraftRange(range);
          setExpanded(new Set());
        }}>
        <GitCommitHorizontal size={16} aria-hidden="true" />
        <span>Commits</span>
        <span>{range === null ? selectedCount : `${selectedCount} of ${commits.length}`}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div ref={open ? dismiss : undefined} className="pull-commit-picker__menu slate-menu" data-soft="popover" hidden={!open}>
        <button
          type="button"
          className="pull-commit-picker__all"
          aria-pressed={draftRange === null}
          onClick={() => setDraftRange(null)}
        >
          <span className="pull-commit-picker__check" aria-hidden="true">
            {draftRange === null && <Check size={16} aria-hidden="true" />}
          </span>
          <span>All commits</span>
          <span>{commits.length} {commits.length === 1 ? 'commit' : 'commits'}</span>
        </button>
        <div className="pull-commit-picker__divider" />
        <div className="pull-commit-picker__list" role="group"
          aria-label="Select a consecutive commit range; commits between selected endpoints are included">
          {commits.map((commit, index) => {
            const selected = draftRange !== null && index >= draftRange.start && index <= draftRange.end;
            const { subject, body } = splitCommitMessage(commit.message);
            const unfolded = body !== '' && expanded.has(commit.sha);
            const age = relativeTime(commit.authoredAt);
            return (
              <Fragment key={commit.sha}>
                <label className={`pull-commit-picker__row${selected ? ' is-selected' : ''}${unfolded ? ' is-expanded' : ''}`}
                  title={subject}>
                  <input
                    type="checkbox"
                    checked={selected}
                    aria-label={`${selected ? 'Deselect' : 'Select'} ${shortSha(commit.sha)}: ${subject}`}
                    onChange={() => setDraftRange(current => nextCommitRange(current, index, commits.length))}
                  />
                  {/* A nested button is the click target, so the label never forwards its click to the checkbox. */}
                  {body === '' ? <span aria-hidden="true" /> : (
                    <button
                      type="button"
                      className="pull-commit-picker__disclosure"
                      aria-expanded={unfolded}
                      aria-label={unfolded ? 'Hide message' : 'Show message'}
                      onClick={() => setExpanded(current => {
                        const next = new Set(current);
                        if (!next.delete(commit.sha)) next.add(commit.sha);
                        return next;
                      })}
                    >
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  )}
                  <code>{shortSha(commit.sha)}</code>
                  <span>{subject}</span>
                  {commit.authoredAt && <time dateTime={commit.authoredAt}>{age}</time>}
                </label>
                {unfolded && <pre className="pull-commit-picker__body">{body}</pre>}
              </Fragment>
            );
          })}
        </div>
        <div className="pull-commit-picker__actions">
          <button type="button" onClick={close}>Cancel</button>
          <button type="button" className="is-primary" onClick={() => {
            if (draftRange?.start !== range?.start || draftRange?.end !== range?.end) onChange(draftRange);
            close();
          }}>Save</button>
        </div>
      </div>
    </div>
  );
}

export function nextCommitRange(range: CommitRange, index: number, commitCount: number): CommitRange {
  if (!Number.isInteger(index) || index < 0 || index >= commitCount) return range;
  if (range === null) return { start: index, end: index };
  if (index < range.start) return { start: index, end: range.end };
  if (index > range.end) return { start: range.start, end: index };
  if (range.start === range.end) return null;
  if (index === range.start) return { start: range.start + 1, end: range.end };
  if (index === range.end) return { start: range.start, end: range.end - 1 };
  // Clearing an interior commit trims the nearer side because the diff API cannot represent a gap.
  return index - range.start <= range.end - index
    ? { start: index + 1, end: range.end }
    : { start: range.start, end: index - 1 };
}

/** Read excerpts from the patch first, then from the loaded file on the same side. */
export function patchLineReader(hunks: Array<{ rows: DiffRow[] }>, oldLines: string[], newLines: string[]) {
  const bySide: Partial<Record<ReviewSide, Map<number, string>>> = {};
  return (side: ReviewSide, start: number, end: number): string[] | null => {
    let rows = bySide[side];
    if (!rows) {
      // Most files have no quoted ranges, so only index a side once someone reads it.
      rows = new Map<number, string>();
      for (const hunk of hunks) {
        for (const row of hunk.rows) {
          const line = side === 'LEFT' ? row.oldLine : row.newLine;
          if (line !== null) rows.set(line, row.content);
        }
      }
      bySide[side] = rows;
    }
    const source = side === 'LEFT' ? oldLines : newLines;
    const lines: string[] = [];
    for (let line = start; line <= end; line++) {
      const text = rows.get(line) ?? source[line - 1];
      if (text === undefined) return null;
      lines.push(text);
    }
    return lines.length > 0 ? lines : null;
  };
}

/** A context row can carry cards from both sides. Keep their original order even when its line numbers differ. */
function indexReviewLines<T>(items: readonly T[], anchor: (item: T) => { side: string | null; line: number | null } | null) {
  if (items.length === 0) return () => NO_CARDS;
  const bySide = { LEFT: new Map<number, number[]>(), RIGHT: new Map<number, number[]>() };
  items.forEach((item, index) => {
    const target = anchor(item);
    if (target === null || target.line === null || (target.side !== 'LEFT' && target.side !== 'RIGHT')) return;
    const rows = bySide[target.side];
    const matches = rows.get(target.line);
    if (matches) matches.push(index);
    else rows.set(target.line, [index]);
  });
  return (oldLine: number | null, newLine: number | null): readonly T[] => {
    const left = oldLine === null ? undefined : bySide.LEFT.get(oldLine);
    const right = newLine === null ? undefined : bySide.RIGHT.get(newLine);
    const indices = left && right ? [...left, ...right].sort((a, b) => a - b) : left ?? right;
    return indices?.map(index => items[index]) ?? NO_CARDS;
  };
}

const NO_CARDS: readonly never[] = [];

/** Both sides advance in line order as the hunks and revealed context render. */
function rangeCursor(ranges: readonly { start: number; end: number }[]) {
  let next = 0;
  let end = -1;
  let previous = -1;
  return (line: number | null) => {
    if (line === null) return false;
    if (line < previous) { next = 0; end = -1; }
    previous = line;
    while (next < ranges.length && ranges[next].start <= line) {
      end = Math.max(end, ranges[next].end);
      next++;
    }
    return line <= end;
  };
}

const CONTEXT_LINES_PER_EXPAND = 30;

/**
 * Lines shown at the top and bottom of a hidden gap. Each expansion reveals at most 30 more beside the
 * neighboring hunks, so the expander stays over the lines that are still hidden.
 */
function revealedGap(hidden: number, expansions: number, edge: 'leading' | 'between' | 'trailing'): { top: number; bottom: number } {
  const shown = Math.min(hidden, expansions * CONTEXT_LINES_PER_EXPAND);
  const top = edge === 'leading' ? 0 : edge === 'trailing' ? shown : Math.ceil(shown / 2);
  return { top, bottom: shown - top };
}

export type ReviewLineComposerProps = {
  heading: string;
  /** Names the box among those whose words are kept, so that what was pasted into it is kept with them. */
  place: string;
  viewer?: PullRequestViewer | null;
  review?: { repo: string; workspaceId?: string };
  /** Where the host shows the pull request. */
  page?: string | null;
  canReview: boolean;
  /** Why Add to review and Comment now are unavailable on this range, given instead of letting the provider refuse it. */
  reviewDisabledReason?: string | null;
  body: string;
  onBodyChange: (body: string) => void;
  preview: boolean;
  onPreviewChange: (preview: boolean) => void;
  error: string | null;
  onError: (error: string | null) => void;
  bodyRef: RefObject<HTMLTextAreaElement | null>;
  suggestion?: SuggestionBase;
  /** Gets the words for the agent, which are not those for people where some of them were pasted. */
  askAgent?: { sending: boolean; learn?: ComposerLesson; disabledReason?: string | null; onSend: (words: string) => void };
  /** Whether it takes the keyboard as it opens; words that come back from where they were kept do not. */
  autoFocus?: boolean;
  onCancel: () => void;
  onAddPending: () => void | Promise<void>;
  onPostNow: () => void;
};

/** The line review-comment card; its state is owned by the caller so a host can keep a half-written comment. */
export function ReviewLineComposer({
  heading,
  place,
  viewer,
  review,
  page,
  canReview,
  reviewDisabledReason = null,
  body,
  onBodyChange,
  preview,
  onPreviewChange,
  error: parentError,
  onError,
  bodyRef,
  suggestion,
  askAgent,
  autoFocus = true,
  onCancel,
  onAddPending,
  onPostNow,
}: ReviewLineComposerProps) {
  const staging = useAsyncAction();
  const error = parentError ?? staging.error;
  const [kept, keep] = useReviewDraft(`${place}:pasted`, NOTHING_PASTED);
  const isPrivate = askAgent !== undefined && !canReview;
  const pasted = usePasted(body, kept, keep, isPrivate);
  const command = body.trimStart().startsWith('/') && learnIntent(body) !== null;
  const ask = () => askAgent?.onSend(command ? body : pasted.quoted);
  const pictured = picturesIn(body).length > 0;
  const learning = command || askAgent?.learn?.matches(pasted.quoted);
  const agentReason = learning ? null : askAgent?.disabledReason;
  const agentLabel = learning ? <><BookOpen aria-hidden="true" />Start lesson</> : <><Bot aria-hidden="true" />Send to agent</>;
  if (askAgent?.sending) return <p className="pr-local-review__note" role="status">Sending…</p>;
  const postNow = () => {
    keepWriting(bodyRef, preview, onPreviewChange);
    pasted.sends();
    onPostNow();
  };

  return (
    <MarkdownEditor
      value={body}
      onChange={next => { pasted.change(next); onBodyChange(next); }}
      ariaLabel={heading}
      placeholder={canReview ? 'Leave a review comment…' : 'Ask about this implementation…'}
      repository={review?.repo}
      suggestion={suggestion}
      canSuggest
      preview={preview}
      onPreviewChange={onPreviewChange}
      textareaRef={bodyRef}
      header={<CommentHeading viewer={viewer}>{heading}</CommentHeading>}
      isPrivate={isPrivate}
      box={pasted.box}
      pictures={review && { page: page ?? null, until: 'you add it' }}
      statusMessage={[agentReason, canReview ? reviewDisabledReason : null].filter(Boolean).join(' ')}
      error={error}
      busy={staging.busy}
      autoFocus={autoFocus}
      onSubmit={() => {
        if (!body.trim()) return;
        if (learning) {
          if (!pictured) ask();
        }
        else if (canReview) {
          if (reviewDisabledReason === null) postNow();
        }
        else if (askAgent && !agentReason) ask();
      }}
      // Escape must not throw away a half-written comment.
      onCancel={() => { if (!body.trim()) onCancel(); }}
      betterWords={review && <BetterWordsButton text={body} textareaRef={bodyRef} repository={review.repo}
        workspaceId={review.workspaceId}
        disabled={preview || staging.busy} replace={pasted.replace}
        onError={failure => onError(failure === null ? null : errorMessage(failure))} />}>
      {canReview ? <>
        <Button variant="outline" type="button" disabled={staging.busy} onClick={onCancel}>Cancel</Button>
        {askAgent && <Button variant={learning ? 'default' : 'outline'} type="button" disabled={!body.trim() || staging.busy || Boolean(agentReason) || pictured}
          aria-keyshortcuts={learning ? 'Meta+Enter Control+Enter' : undefined}
          title={agentReason ?? (pictured ? 'The agent does not get the pictures of a comment. Take them out to ask it.' : learning ? 'Start lesson (⌘Enter)' : 'Ask the agent privately')} onClick={ask}>{agentLabel}</Button>}
        <Button variant="outline" type="button" pending={staging.busy} disabled={!body.trim() || reviewDisabledReason !== null} title={reviewDisabledReason ?? undefined}
          onClick={() => { void staging.run(async () => { await onAddPending(); }); }}>Add to review</Button>
        <Button variant={learning ? 'outline' : 'default'} type="button" disabled={!body.trim() || staging.busy || reviewDisabledReason !== null} aria-keyshortcuts={learning ? undefined : 'Meta+Enter Control+Enter'}
          title={reviewDisabledReason ?? (learning ? 'Publish this comment immediately' : 'Publish this comment immediately (⌘Enter)')} onClick={postNow}>Comment now</Button>
      </> : <>
        {askAgent && <Button size="sm" type="button" disabled={!body.trim() || Boolean(agentReason)} aria-keyshortcuts="Meta+Enter Control+Enter"
          title={agentReason ?? (learning ? 'Start lesson (⌘Enter)' : 'Ask the agent privately (⌘Enter)')} onClick={ask}>{agentLabel}</Button>}
        <Button variant="ghost" size="sm" type="button" onClick={onCancel}>Cancel</Button>
      </>}
    </MarkdownEditor>
  );
}

/** What sits under a line: the gutter goes on beside it, and it stays in view while the code scrolls sideways. */
function CommentCells({ children }: { children: ReactNode }) {
  return <><td colSpan={2} className="is-line" /><td className="is-comment-cell">{children}</td></>;
}

function DiffFileCard({
  file: listed,
  learn,
  ghost,
  baseSha,
  headSha,
  review,
  reviewThreads,
  agentReview,
  localReview,
  onAskAgent,
  onAskAgentDisabled,
  fullDiff,
  viewer,
  loadFileContent,
  open,
  nearView,
  chosen,
  sought,
  onToggle,
  focusKey,
  posted,
  commentCount,
}: {
  file: DiffFileDto;
  learn: ComposerLesson;
  /** The pull request no longer changes this file, which shows only for the words still being written on it. */
  ghost: boolean;
  baseSha?: string;
  headSha?: string;
  review?: ReviewOptions;
  reviewThreads?: ReviewThreads;
  agentReview?: AgentReviewProjection;
  localReview?: LocalReviewThreads;
  onAskAgent?: DiffViewerProps['onAskAgent'];
  onAskAgentDisabled?: string | null;
  fullDiff: boolean;
  viewer?: PullRequestViewer | null;
  loadFileContent?: DiffViewerProps['loadFileContent'];
  open: boolean;
  /** In a long diff, what scrolls it: the file's rows are drawn only near there. */
  nearView: RefObject<HTMLElement | null> | null;
  /** The file the user is at or on the way to, which is always drawn. */
  chosen: boolean;
  /** The words Find looks for. */
  sought: string;
  onToggle: () => void;
  /** The comment picked in the list or the stepper. */
  focusKey: string | null;
  /** The finding each posted GitHub comment came from. */
  posted: ReadonlyMap<number, ReviewFindingDto>;
  commentCount?: { open: number; resolved: number };
}) {
  const bridge = usePullRequestBridge();
  // A provider without multi-line review comments selects one line at a time.
  const multiLine = useHostingPresentation().capabilities?.multiLineComments !== false;
  const [content, setContent] = useState<DiffFileContentDto | null>(null);
  // GitHub counts the changes of a very large file but leaves its diff out of the list, so it comes with the file's text, on a click.
  const file = useMemo(() => ({ ...listed, patch: listed.patch ?? content?.patch ?? null }), [listed, content]);
  const leftOut = file.patch === null && file.additions + file.deletions > 0 && loadFileContent !== undefined && content === null;
  const changed = fileStatusBadge(file.status).kind;
  const filenameStart = file.filename.lastIndexOf('/') + 1;
  const directory = file.filename.slice(0, filenameStart);
  const filename = file.filename.slice(filenameStart);
  const language = codeLanguage(file.filename);
  /** The button that waits for the whole file: a gap's key, or `diff`. */
  const [contentLoading, setContentLoading] = useState<string | null>(null);
  const [contentError, setContentError] = useState<string | null>(null);
  const [expansions, setExpansions] = useState<ReadonlyMap<string, number>>(new Map());
  // Newer files bring other lines around the change, so what was unfolded there is read again when asked for.
  const drawnFrom = listed.patch ?? `${baseSha}:${headSha}`;
  const [unfoldedIn, setUnfoldedIn] = useState(drawnFrom);
  const latestDrawnFrom = useRef(drawnFrom);
  latestDrawnFrom.current = drawnFrom;
  if (unfoldedIn !== drawnFrom) {
    setUnfoldedIn(drawnFrom);
    setExpansions(new Map());
    setContent(null);
    setContentLoading(null);
    setContentError(null);
  }
  const words = useLineWords(file.filename, file.patch, headSha ?? null, open);
  const { selection, selecting: selectingRange, adrift, dispatch: dispatchRange, body: reviewBody } = words;
  /** The lines the comment is about: some of these files', or of the older one it was written on. */
  const about = selection ?? adrift?.selection ?? null;
  const card = useRef<HTMLElement>(null);
  const hasCards = commentCount !== undefined || review?.reviewDraft?.items.some(item => item.path === file.filename) === true
    || review?.pendingComments.some(comment => comment.path === file.filename) === true;
  // Off the page, a file would lose what the user typed in a card or a comment box, and the text they selected.
  const place = useNearView(card, open && file.patch ? nearView : null, () => {
    const text = document.getSelection();
    return about !== null || hasCards || (text !== null && !text.isCollapsed && card.current !== null && text.containsNode(card.current, true));
  });
  // Cards and opened folds hold more text than the patch.
  const found = useMemo(() => sought !== '' && nearView !== null && (hasCards || content !== null || plainText(file.patch ?? '').includes(plainText(sought))),
    [sought, nearView, hasCards, content, file.patch]);
  const drawn = open && (nearView === null || !file.patch || place.near || chosen || found);
  const away = open && !drawn;
  const room = useMemo(() => away ? roomFor(file.patch ?? '') : undefined, [file.patch, away]);
  const hunks = useMemo(() => drawn ? parseUnifiedDiff(file.patch) : [], [file.patch, drawn]);
  const lineKeys = useLineKeys(useMemo(() => hunks.flatMap(hunk => hunk.rows), [hunks]));
  // The press can collapse the composer above it, moving rows under a still pointer; only real movement drags.
  const pressPoint = useRef<{ x: number; y: number } | null>(null);
  const dragOverRow = (oldLine: number | null, newLine: number | null) => (event: ReactMouseEvent) => {
    if (!multiLine) return;
    const press = pressPoint.current;
    if (press !== null && Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 3) return;
    pressPoint.current = null;
    dispatchRange({ type: 'drag', oldLine, newLine });
  };
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [sendingToAgent, setSendingToAgent] = useState(false);
  const submissionInFlight = useRef(false);
  const oldLines = useMemo(() => sourceLines(content?.oldContent), [content?.oldContent]);
  const newLines = useMemo(() => sourceLines(content?.newContent), [content?.newContent]);
  const sideLines = useMemo(() => patchLineReader(hunks, oldLines, newLines), [hunks, oldLines, newLines]);
  // The bar can point at the file, and at lines picked in it; both belong to the pull request, and carry the code as the page shows it.
  const head = useRef<HTMLDivElement>(null);
  const picked = useRef<HTMLTableRowElement>(null);
  const pull = review === undefined ? null : pullRef(review.repo, review.number);
  usePointTarget(head, pull === null ? null : { kind: 'file', ref: pull, label: filename, excerpt: file.patch?.slice(0, MAXIMUM_EXCERPT) });
  const pickedLines = pull === null || selection === null || selectingRange ? null : sideLines(selection.side, selection.start, selection.end);
  usePointTarget(picked, pull === null || selection === null || selectingRange ? null : { kind: 'lines', ref: pull,
    label: `${filename} · ${selection.start === selection.end ? `line ${selection.start}` : `lines ${selection.start}–${selection.end}`}`,
    excerpt: pickedLines?.map((line, index) => `${selection.start + index} ${line}`).join('\n').slice(0, MAXIMUM_EXCERPT) });
  const canReview = review?.canReview ?? false;
  const canComment = canReview || onAskAgent !== undefined;
  // Build the lookups once per render: a saved draft can update an existing thread list in place.
  const commentsAt = indexReviewLines(drawn ? review?.pendingComments ?? [] : [], comment => {
    if (comment.replyToCommentId != null || comment.path !== file.filename
      || (headSha !== undefined && comment.commitId !== null && comment.commitId !== headSha)) return null;
    // A different comparison can keep the head but change the old side of the diff.
    if (comment.side === 'LEFT' && comment.codeLines?.length) {
      const old = sideLines('LEFT', comment.startLine ?? comment.line, comment.line);
      if (!comment.codeLines.every((line, index) => line.text === old?.[index])) return null;
    }
    return comment;
  });
  const reviewResult = agentReview?.review;
  const findingHeadSha = agentReview?.headSha ?? headSha;
  const fileThreads = drawn ? reviewThreads?.activities.filter(activity =>
    activity.eventType === 'review_thread' && activity.payload.path === file.filename) ?? [] : [];
  // A selected commit range can use a remote thread only while the quoted lines still match.
  const anchoredThreads = fullDiff ? fileThreads : fileThreads.filter(activity => {
    const { line, side, startLine } = activity.payload;
    const quoted = threadCommentedLines(activity.payload).map(value => value.text).join('\n');
    return line !== null && quoted !== ''
      && sideLines(side === 'LEFT' ? 'LEFT' : 'RIGHT', startLine ?? line, line)?.join('\n') === quoted;
  });
  const fileLocalThreads = drawn ? localReview?.threads.filter(thread => thread.path === file.filename) ?? [] : [];
  const anchoredLocalThreads = fileLocalThreads.filter(thread => localReviewMatchesRevision(thread, baseSha, headSha)
    && sideLines(thread.side, thread.startLine ?? thread.line, thread.line)?.join('\n') === thread.code);
  const findingOf = (activity: PullRequestDetailDto['recentActivity'][number]) => posted.get(threadRootId(activity) ?? -1);
  // A finding posted on GitHub is drawn once, as the thread it became.
  const shownAsThreads = findingsOnThreads(fileThreads, posted);
  const fileFindings = drawn && reviewResult ? reviewResult.findings.filter(finding => findingInResults(reviewResult, finding)
    && finding.path === file.filename && finding.state !== 'WITHDRAWN' && !shownAsThreads.has(finding.id)) : [];
  const anchoredFindings = fileFindings.filter(finding => {
    const lines = findingLines(finding);
    if (lines === null) return false;
    if (fullDiff && finding.validatedHeadSha === findingHeadSha) return true;
    return finding.excerpt.length === lines.endLine - lines.startLine + 1
      && sideLines(lines.side, lines.startLine, lines.endLine)?.join('\n') === finding.excerpt.join('\n');
  });

  /** The lines each comment is about; one whose line has changed since is about none that is here. */
  const places = [
    ...anchoredThreads.filter(({ payload }) => !payload.outdated).map(activity => {
      const { side, startLine, line, resolved } = activity.payload;
      return { key: threadKey(activity), side, start: startLine ?? line, end: line, open: !resolved };
    }),
    ...anchoredLocalThreads.map(thread => ({ key: localKey(thread), side: thread.side, start: thread.startLine ?? thread.line, end: thread.line, open: !thread.resolved })),
    ...anchoredFindings.map(finding => ({ key: findingKey(finding), side: finding.side, start: finding.startLine ?? finding.endLine, end: finding.endLine, open: finding.state === 'OPEN' })),
  ];
  const ranges: Record<ReviewSide, Array<{ start: number; end: number }>> = { LEFT: [], RIGHT: [] };
  for (const { side, start, end, open } of places) if (open && start !== null && end !== null) ranges[side === 'LEFT' ? 'LEFT' : 'RIGHT'].push({ start, end });
  ranges.LEFT.sort((a, b) => a.start - b.start);
  ranges.RIGHT.sort((a, b) => a.start - b.start);
  const threadsAt = indexReviewLines(anchoredThreads, ({ payload }) => payload.outdated ? null : payload);
  const localThreadsAt = indexReviewLines(anchoredLocalThreads, thread => thread);
  const findingsAt = indexReviewLines(anchoredFindings, finding => ({ side: finding.side, line: finding.endLine }));
  /** The comment that is stepped to. */
  const stepped = places.find(({ key }) => key === focusKey);
  const isStepped = (oldLine: number | null, newLine: number | null) => {
    if (stepped === undefined) return false;
    const line = stepped.side === 'LEFT' ? oldLine : newLine;
    return line !== null && stepped.start !== null && stepped.end !== null && line >= stepped.start && line <= stepped.end;
  };
  const commentedLeft = rangeCursor(ranges.LEFT);
  const commentedRight = rangeCursor(ranges.RIGHT);
  const placedThreads = new Set<PullRequestDetailDto['recentActivity'][number]>();
  const placedPending = new Set<InlineReviewCommentDto['draftItemId']>();
  const placedLocalThreads = new Set<string>();
  const placedFindings = new Set<string>();
  const navigationFinding = anchoredFindings.find(finding => finding.id === agentReview?.navigation?.findingId);
  const navigation = navigationFinding === undefined ? null : findingLines(navigationFinding);
  // A resolved comment takes no row: a check on its line number opens it, as do Show resolved, the list and Agent review's View in Changes.
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());
  const [showResolved, setShowResolved] = useState(false);
  const drafts = useContext(ReviewDraftStorage);
  const navigatedFinding = agentReview?.navigation?.findingId ?? null;
  const shown = (key: string, resolved: boolean, findingId?: string) => !resolved || showResolved || revealed.has(key) || key === focusKey
    || (findingId !== undefined && findingId === navigatedFinding);
  const threadShown = (activity: PullRequestDetailDto['recentActivity'][number]) =>
    shown(threadKey(activity), activity.payload.resolved, findingOf(activity)?.id) || isWrittenIn(drafts, activity);
  const findingShown = (finding: ReviewFindingDto) => shown(findingKey(finding), finding.state === 'RESOLVED', finding.id);
  const localShown = (thread: LocalReviewThreadDto) => shown(localKey(thread), thread.resolved);
  const resolvedKeys = [...fileThreads.filter(activity => activity.payload.resolved).map(threadKey),
    ...fileFindings.filter(finding => finding.state === 'RESOLVED').map(findingKey), ...fileLocalThreads.filter(thread => thread.resolved).map(localKey)];
  const resolvedKeyList = resolvedKeys.join('\n');
  // Reopening ends a reveal, so resolving again takes the comment off the diff.
  useEffect(() => {
    const stillResolved = new Set(resolvedKeyList.split('\n'));
    setRevealed(previous => [...previous].every(key => stillResolved.has(key)) ? previous : new Set([...previous].filter(key => stillResolved.has(key))));
  }, [resolvedKeyList]);
  const reveal = (keys: readonly string[], visible: boolean) => {
    if (!visible && showResolved) {
      // Hiding one line's comments while all show leaves the file's other resolved comments open.
      setShowResolved(false);
      setRevealed(new Set(resolvedKeys.filter(key => !keys.includes(key))));
      return;
    }
    setRevealed(previous => {
      const next = new Set(previous);
      for (const key of keys) {
        if (visible) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };
  const current = (key: string) => key === focusKey ? ' is-current-comment' : '';
  const isPrivateFinding = (finding: ReviewFindingDto) => reviewResult !== undefined && draftItemFor(reviewResult.draft, finding.id)?.published !== true;

  const unsent = useRef(false);
  unsent.current = reviewBody.trim() !== '';
  useEffect(() => {
    if (!selectingRange) return;
    const finishSelection = () => dispatchRange({ type: 'finish' });
    const cancelSelection = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Captured and handled first, so the screen's own Escape does not also exit zoom or close the pull request.
      event.preventDefault();
      // Words already written stay where they are.
      dispatchRange({ type: unsent.current ? 'finish' : 'clear' });
    };
    window.addEventListener('mouseup', finishSelection);
    window.addEventListener('blur', finishSelection);
    window.addEventListener('keydown', cancelSelection, true);
    return () => {
      // Another view that comes in the middle of it ends it too.
      finishSelection();
      window.removeEventListener('mouseup', finishSelection);
      window.removeEventListener('blur', finishSelection);
      window.removeEventListener('keydown', cancelSelection, true);
    };
  }, [dispatchRange, selectingRange]);

  const loadContent = async (pressed: string) => {
    if (content !== null) return content;
    if (loadFileContent === undefined) return null;
    setContentLoading(pressed);
    setContentError(null);
    // Newer files may have come by the time it answers, and it is the text of these.
    const current = () => latestDrawnFrom.current === drawnFrom;
    try {
      const value = await loadFileContent(file.filename, fullDiff ? undefined : baseSha, fullDiff ? undefined : headSha);
      if (!current()) return null;
      setContent(value);
      return value;
    }
    catch (error) {
      if (current()) setContentError(errorMessage(error));
      return null;
    }
    finally {
      if (current()) setContentLoading(null);
    }
  };

  const expand = async (key: string) => {
    const loaded = await loadContent(key);
    if (loaded === null) return;
    setExpansions(previous => new Map(previous).set(key, (previous.get(key) ?? 0) + 1));
  };
  const gapButton = (key: string, label: string) => <Button variant="link" type="button" className="h-auto justify-start p-0 font-sans font-normal text-foreground" pending={contentLoading === key}
    disabled={contentLoading !== null && contentLoading !== key} onClick={() => { void expand(key); }}>{label}</Button>;

  const selectLine = (side: ReviewSide, line: number, extend: boolean) => {
    if (sendingToAgent) return;
    setReviewError(null);
    dispatchRange({ type: 'select', side, line, extend: extend && multiLine });
  };

  const startLineSelection = (
    side: ReviewSide,
    line: number,
    press: Pick<MouseEvent, 'shiftKey' | 'clientX' | 'clientY'>,
    oldLine: number | null,
    newLine: number | null,
  ) => {
    if (sendingToAgent) return;
    setReviewError(null);
    pressPoint.current = { x: press.clientX, y: press.clientY };
    dispatchRange({ type: 'start', side, line, extend: press.shiftKey && multiLine, oldLine, newLine });
  };

  const comment = (text = reviewBody) => about === null ? null : inlineReviewComment(file.filename, text, about, adrift === null ? headSha ?? null : adrift.headSha);
  const writtenOn = adrift === null ? file.patch : adrift.patch;
  // Revealed unchanged lines can still go to the agent, but the host would refuse them as review comments.
  const reviewBlocker = about === null ? null : lineCommentBlocker(adrift === null ? hunks : parseUnifiedDiff(writtenOn), about.side, about.start, about.end);

  // Suggestions change the head file, so deleted (LEFT) lines cannot be suggested.
  const suggestionLines = selection?.side === 'RIGHT' ? sideLines('RIGHT', selection.start, selection.end) : null;

  const closeComposer = (sent?: string) => {
    words.close(sent);
    setPreview(false);
  };

  const addPending = async () => {
    const value = comment();
    if (value === null || !review?.canReview || reviewBlocker !== null || submissionInFlight.current) return;
    const codeLines = value.commitId === null ? [] : captureReviewCodeLines(writtenOn, value);
    await review.onPendingCommentsChange({ kind: 'add', comment: codeLines.length > 0 ? { ...value, codeLines } : value });
    closeComposer(reviewBody);
  };

  const postNow = () => {
    const value = comment();
    if (value === null || !review?.canReview || reviewBlocker !== null) return;
    // Words that come back to the box keep their key, so sent again they are never a second comment.
    void sendLineComment(bridge, review, value, { patch: writtenOn, key: words.key, viewer, threads: reviewThreads });
    setReviewError(null);
    if (adrift === null) words.empty();
    else closeComposer();
  };
  const takeBack: ComponentProps<typeof ReviewThread>['takeBack'] = {
    take: (body, to) => {
      if (to.kind !== 'line') return;
      const { side, line, startLine, commitId } = to.comment;
      words.restore({ patch: to.patch, headSha: commitId, selection: { side, start: startLine ?? line, end: line }, body, key: to.key });
      setPreview(false);
      writeBehind(bodyRef, body);
    },
    blocked: reviewBody.trim() === '' ? null : 'Send or cancel the comment you are writing in this file first.',
  };

  const askAgent = async (text: string) => {
    const value = comment(text);
    if (value === null || submissionInFlight.current) return;
    const lines = adrift === null ? sideLines(value.side, value.startLine ?? value.line, value.line)
      : commentedCodeLines(writtenOn, value.side, value.startLine, value.line).map(line => line.text);
    if (learn.start(text, () => closeComposer(reviewBody), undefined, {
      context: `${value.path} ${value.side} ${value.startLine ?? value.line}–${value.line} ${value.commitId ?? ''}\n${lines?.join('\n').slice(0, 2000) ?? ''}`,
    })) return;
    if (onAskAgent === undefined || onAskAgentDisabled) return;
    submissionInFlight.current = true;
    const gutter = bodyRef.current?.closest('.pull-diff-file')?.querySelector<HTMLButtonElement>(
      `[aria-label="Select ${value.side === 'LEFT' ? 'old' : 'new'} line ${value.line}"]`);
    setSendingToAgent(true);
    setReviewError(null);
    try {
      await onAskAgent({ comment: value, baseSha: baseSha ?? null, code: lines?.join('\n') ?? '' });
      closeComposer(reviewBody);
      // The lines were off while it was sent. Whoever went on elsewhere meanwhile keeps the keyboard.
      requestAnimationFrame(() => { if (document.activeElement === document.body) gutter?.focus(); });
    }
    catch (error) {
      setReviewError(errorMessage(error));
    }
    finally {
      submissionInFlight.current = false;
      setSendingToAgent(false);
    }
  };

  const wordsKey = `words:${file.filename}`;
  const composer = about === null ? null : <ReviewLineComposer
    heading={rangeHeading(about)}
    place={wordsKey}
    viewer={viewer}
    review={review}
    page={reviewThreads?.pr.htmlUrl}
    canReview={canReview}
    reviewDisabledReason={reviewBlocker}
    body={reviewBody}
    onBodyChange={words.write}
    preview={preview}
    onPreviewChange={setPreview}
    error={reviewError}
    onError={setReviewError}
    bodyRef={bodyRef}
    suggestion={selection?.side === 'RIGHT' ? { startLine: selection.start, lines: suggestionLines } : undefined}
    askAgent={onAskAgent === undefined && !(reviewBody.trimStart().startsWith('/') && learn.matches(reviewBody)) ? undefined : {
      sending: sendingToAgent,
      learn,
      disabledReason: onAskAgentDisabled,
      onSend: text => { void askAgent(text); },
    }}
    autoFocus={words.opened && adrift === null}
    onCancel={() => closeComposer()}
    onAddPending={addPending}
    onPostNow={postNow} />;

  // The rows from the first chosen line to the last are chosen, also those of the other side between them.
  let choosing = false, composerPlaced = false;
  const codeRow = (displayRow: DisplayRow) => {
    const oldLine = displayRow.oldLine;
    const newLine = displayRow.newLine;
    const target = reviewTarget(oldLine, newLine);
    const chosenLine = selection === null ? null : selection.side === 'LEFT' ? oldLine : newLine;
    const composerAfter = chosenLine !== null && chosenLine === selection?.end;
    const rowSelected = choosing ||= chosenLine !== null && chosenLine === selection?.start;
    if (composerAfter) { choosing = false; composerPlaced = true; }
    const rowComments = commentsAt(oldLine, newLine);
    rowComments.forEach(comment => placedPending.add(comment.draftItemId));
    const rowSide: ReviewSide | null = newLine !== null ? 'RIGHT' : oldLine !== null ? 'LEFT' : null;
    const rowLine = rowSide === 'RIGHT' ? newLine : oldLine;
    const rowFindings = findingsAt(oldLine, newLine);
    rowFindings.forEach(finding => placedFindings.add(finding.id));
    const navigationLine = navigation?.side === 'LEFT' ? oldLine : newLine;
    const inNavigatedRange = navigation !== null
      && navigationLine !== null
      && navigation.path === file.filename
      && navigationLine >= navigation.startLine
      && navigationLine <= navigation.endLine;
    const commented = commentedLeft(oldLine) || commentedRight(newLine);
    const rowThreads = threadsAt(oldLine, newLine);
    rowThreads.forEach(activity => placedThreads.add(activity));
    const rowLocalThreads = localThreadsAt(oldLine, newLine);
    rowLocalThreads.forEach(thread => placedLocalThreads.add(thread.id));
    const resolvedHere = [...rowFindings.filter(finding => finding.state === 'RESOLVED').map(findingKey),
      ...rowThreads.filter(activity => activity.payload.resolved).map(threadKey), ...rowLocalThreads.filter(thread => thread.resolved).map(localKey)];
    const resolvedShown = resolvedHere.every(key => shown(key, true));
    /** The selection call takes both line numbers whichever side was clicked. */
    const lineSelection = (side: ReviewSide, line: number) => ({
      onMouseDown: (event: ReactMouseEvent) => {
        if (event.button !== 0) return;
        event.preventDefault();
        startLineSelection(side, line, event, oldLine, newLine);
      },
      onKeyDown: (event: ReactKeyboardEvent) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        selectLine(side, line, event.shiftKey);
      },
    });
    /** One gutter cell. */
    const lineCell = (side: ReviewSide, line: number | null) => (
      <td className="is-line">
        {side === rowSide && resolvedHere.length > 0 && <button type="button" className="pull-diff-code__resolved" aria-pressed={resolvedShown}
          aria-label={`${resolvedShown ? 'Hide' : 'Show'} ${resolvedHere.length} resolved ${resolvedHere.length === 1 ? 'comment' : 'comments'} on line ${line}`}
          title={`${resolvedHere.length} resolved ${resolvedHere.length === 1 ? 'comment' : 'comments'}`}
          onClick={() => reveal(resolvedHere, !resolvedShown)}><CircleCheck size={12} aria-hidden="true" /></button>}
        {line !== null && canComment && (
          <button type="button"
            disabled={sendingToAgent}
            aria-label={`Select ${side === 'LEFT' ? 'old' : 'new'} line ${line}`}
            {...lineSelection(side, line)}>{line}</button>
        )}
        {line !== null && !canComment && line}
      </td>
    );
    return (
      <Fragment key={displayRow.key}>
        <tr
          className={`is-${displayRow.kind}${rowSelected ? ' is-selected' : ''}${inNavigatedRange || isStepped(oldLine, newLine) ? ' is-review-target' : ''}${commented ? ' is-commented' : ''}`}
          data-diff-row={rowSide === null || rowLine === null ? undefined : `${file.filename}:${rowSide}:${rowLine}`}
          // Moves count too: an enter dropped inside the 3px press slop fires only once, so the row would otherwise stay unselected.
          onMouseEnter={selectingRange ? dragOverRow(oldLine, newLine) : undefined}
          onMouseMove={selectingRange ? dragOverRow(oldLine, newLine) : undefined}>
          {lineCell('LEFT', oldLine)}
          {lineCell('RIGHT', newLine)}
          <td className="is-source">
            {canComment && target !== null && (
              <button type="button" className="pull-diff-code__add-comment"
                disabled={sendingToAgent}
                aria-label={`Add a comment on ${target.side === 'RIGHT' ? 'new' : 'old'} line ${target.line}`}
                {...lineSelection(target.side, target.line)}
                onClick={event => {
                  if (event.detail === 0) selectLine(target.side, target.line, event.shiftKey);
                }}>+</button>
            )}
            <span>{displayRow.kind === 'add' ? '+' : displayRow.kind === 'del' ? '−' : ' '}</span><SourceCode text={displayRow.content} language={language} />
          </td>
        </tr>
        {agentReview !== undefined && rowFindings.filter(findingShown).map(finding => (
          <tr className={`is-review-thread is-review-finding${isPrivateFinding(finding) ? ' is-private-finding' : ''}${current(findingKey(finding))}`}
            key={`finding:${finding.id}`} data-comment-key={findingKey(finding)}><CommentCells>
            <DiffFindingCard agentReview={agentReview} finding={finding} open={finding.state === 'RESOLVED' || undefined} />
          </CommentCells></tr>
        ))}
        {reviewThreads && rowThreads.filter(threadShown).map(activity => (
          <tr className={`is-review-thread${current(threadKey(activity))}`} key={threadKey(activity)}
            data-comment-key={threadKey(activity)} data-finding-id={findingOf(activity)?.id}><CommentCells>
            <DiffReviewThread reviewThreads={reviewThreads} activity={activity} viewer={viewer} review={review} agentReview={agentReview}
              finding={findingOf(activity)} showCode={false} open={activity.payload.resolved || undefined} takeBack={takeBack} />
          </CommentCells></tr>
        ))}
        {localReview && rowLocalThreads.filter(localShown).map(thread => <tr className={`is-review-thread is-local-review-thread${current(localKey(thread))}`}
          key={`local:${thread.id}`} data-comment-key={localKey(thread)}>
          <CommentCells><LocalReviewThreadCard {...localReview} thread={thread} showCode={false} open={thread.resolved || undefined} /></CommentCells>
        </tr>)}
        {review && rowComments.map((comment, index) => (
          <PendingReviewCommentRow
            key={comment.draftItemId ?? `${comment.side}:${comment.startLine ?? comment.line}:${comment.line}:${index}`}
            comment={comment}
            viewer={viewer}
            repository={review.repo}
            suggestion={comment.side === 'RIGHT' ? {
              startLine: comment.startLine ?? comment.line,
              lines: sideLines('RIGHT', comment.startLine ?? comment.line, comment.line),
            } : undefined}
            onChange={review.onPendingCommentsChange}
          />
        ))}
        {composerAfter && !selectingRange && (
          <tr ref={picked} className="is-review-composer" data-comment-key={wordsKey}><CommentCells>
            {composer}
          </CommentCells></tr>
        )}
      </Fragment>
    );
  };

  const contextRows = (key: string, oldStart: number, newStart: number, start: number, end: number) =>
    Array.from({ length: end - start }, (_, offset) => {
      const index = start + offset;
      return codeRow({
        key: `${key}:${index}`,
        kind: 'context',
        oldLine: oldStart + index,
        newLine: newStart + index,
        content: newLines[newStart + index - 1] ?? oldLines[oldStart + index - 1] ?? '',
      });
    });

  let previousOld = 1;
  let previousNew = 1;
  let drawnLines = 0;
  // A fully opened gap joins a hunk to the rows above it, so the run a scope line may repeat starts at the last gap still folded.
  let visibleFrom = 1;
  const lastHunk = hunks[hunks.length - 1];
  const trailingOld = lastHunk ? lastHunk.oldStart + lastHunk.oldCount : 1;
  const trailingNew = lastHunk ? lastHunk.newStart + lastHunk.newCount : 1;
  // A renamed file's base copy sits at its old path, which the content read never finds, so a missing side must not cap the count at 0.
  const trailingOldCount = oldLines.length - trailingOld + 1;
  const trailingNewCount = newLines.length - trailingNew + 1;
  const trailingCount = content === null ? null : Math.max(0, Math.min(
    content.oldContent == null ? trailingNewCount : trailingOldCount,
    content.newContent == null ? trailingOldCount : trailingNewCount,
  ));
  const trailingShown = revealedGap(trailingCount ?? 0, expansions.get('trailing') ?? 0, 'trailing').top;

  return (
    <article ref={card} className={`pull-diff-file${selectingRange ? ' is-selecting' : ''}`} data-file-card={file.filename}
      style={away ? { height: place.height ?? room } : undefined}>
      <div ref={head} className="pull-diff-file__header">
        <button type="button" className="pull-diff-file__toggle" title={file.filename} onClick={onToggle} aria-expanded={open}>
          <ChevronRight className={`pull-diff-file__chevron${open ? ' is-open' : ''}`} size={16} aria-hidden="true" />
          <span className="pull-diff-file__path" aria-label={file.filename}>
            {directory && <span className="pull-diff-file__directory"><bdi dir="ltr">{directory}</bdi></span>}
            <span className="pull-diff-file__name">{filename}</span>
          </span>
        </button>
        <CopyLinkButton value={file.filename} label="file path" />
        {changed !== 'modified' && <span className="pull-diff-file__status">{file.status}</span>}
        {commentCount !== undefined && <span className="pull-diff-file__comments">
          {commentCount.open > 0 && <span aria-label={`${commentCount.open} open comments`}><MessageSquare size={14} aria-hidden="true" />{commentCount.open} open</span>}
          {open && commentCount.resolved > 0 && <button type="button" aria-pressed={showResolved} onClick={() => setShowResolved(value => !value)}>
            <CircleCheck size={14} aria-hidden="true" />{showResolved ? 'Hide resolved' : 'Show resolved'} {commentCount.resolved}</button>}
        </span>}
        <span className="pull-diff-file__stats">
          <span>+{lineCount(file.additions)}</span><span>−{lineCount(file.deletions)}</span>
        </span>
      </div>
      {drawn && file.patch === null && !ghost && (
        <div className="pull-diff-file__empty" role={contentError ? 'alert' : undefined}>
          {!leftOut ? 'Binary file or diff unavailable.' : <>
            {contentError ?? 'GitHub left this diff out because of its size.'}{' '}
            <Button variant="outline" size="sm" type="button" pending={contentLoading !== null} onClick={() => { void loadContent('diff'); }}>
              {contentError ? 'Try again' : 'Show diff'}</Button>
          </>}
        </div>
      )}
      {drawn && file.patch !== null && hunks.length === 0 && (
        <div className="pull-diff-file__empty">No textual diff was returned.</div>
      )}
      {hunks.length > 0 && (
        <div className="pull-diff-scroll">
          {contentError && <p className="pull-diff-file__content-error" role="alert">{contentError}</p>}
          <table className="pull-diff-code">
            <colgroup>
              <col className="pull-diff-code__line-column" />
              <col className="pull-diff-code__line-column" />
              <col />
            </colgroup>
            <tbody>
            {hunks.flatMap((hunk, hunkIndex) => {
              const oldStart = previousOld;
              const newStart = previousNew;
              const hiddenLines = Math.max(0, Math.min(hunk.oldStart - oldStart, hunk.newStart - newStart));
              previousOld = hunk.oldStart + hunk.oldCount;
              previousNew = hunk.newStart + hunk.newCount;
              const gapKey = `before-${hunkIndex}`;
              const gap = revealedGap(hiddenLines, expansions.get(gapKey) ?? 0, hunkIndex === 0 ? 'leading' : 'between');
              const remaining = hiddenLines - gap.top - gap.bottom;
              if (remaining > 0) visibleFrom = hunk.newStart - gap.bottom;
              // One flat list, so a line keeps its row also when newer files put it in another part of the diff.
              return [
                ...contextRows(gapKey, oldStart, newStart, 0, gap.top),
                remaining > 0 && (
                  <tr className="is-gap" key={gapKey}><td colSpan={3}>
                    {loadFileContent === undefined
                      ? `↕ ${remaining} unmodified lines`
                      : gapButton(gapKey, `↕ ${remaining} unmodified lines`)}
                  </td></tr>
                ),
                ...contextRows(gapKey, oldStart, newStart, hiddenLines - gap.bottom, hiddenLines),
                ...hunkScope(hunks, hunkIndex, newLines, visibleFrom).map(scope => (
                  <tr className="is-scope" key={`scope:${hunkIndex}:${scope.newLine ?? 'name'}`}>
                    <td className="is-line">{scope.oldLine}</td>
                    <td className="is-line">{scope.newLine}</td>
                    <td className="is-source"><span /><SourceCode text={scope.text} language={language} /></td>
                  </tr>
                )),
                ...hunk.rows.map(row => codeRow({ ...row, key: `line:${lineKeys[drawnLines++]}` })),
              ];
            })}
            {contextRows('trailing', trailingOld, trailingNew, 0, trailingShown)}
            {loadFileContent !== undefined && (trailingCount === null || trailingShown < trailingCount) && (
              <tr className="is-gap is-trailing"><td colSpan={3}>
                {gapButton('trailing', trailingCount === null ? '↕ Show unchanged lines below' : `↕ ${trailingCount - trailingShown} unmodified lines`)}
              </td></tr>
            )}
            </tbody>
          </table>
        </div>
      )}
      {drawn && about !== null && !selectingRange && !composerPlaced && <section className="pull-diff-threads" aria-label="Your comment on lines not shown above">
        {adrift !== null && <p>{ghost ? 'The new commits leave this file as it was before.'
          : `${about.start === about.end ? 'This line' : 'These lines'} ${fullDiff ? 'changed' : 'didn’t change in the chosen commits'}. Press + on another line to move your comment there.`}</p>}
        <div data-comment-key={wordsKey}>
          <ReviewThreadCard className="pull-diff-adrift" resolved={false} defaultOpen controls={null}
            title={<ReviewThreadCodeTitle path={file.filename} line={about.end} startLine={about.start} />}
            code={<CodeExcerpt path={file.filename} lines={commentedCodeLines(writtenOn, about.side, about.start, about.end)} />}>
            {composer}
          </ReviewThreadCard>
        </div>
      </section>}
      {drawn && reviewThreads && <UnplacedReviewThreads focusKey={focusKey}
        draw={activity => <DiffReviewThread reviewThreads={reviewThreads} activity={activity} viewer={viewer} review={review}
          agentReview={agentReview} finding={findingOf(activity)} open={activity.payload.resolved || undefined} takeBack={takeBack} />}
        activities={fileThreads.filter(activity => !placedThreads.has(activity) && threadShown(activity))}
        label={fullDiff ? 'Review comments outside the visible lines' : 'Review comments on the full pull request'}
      />}
      {drawn && localReview && <UnplacedLocalReviewThreads localReview={localReview} focusKey={focusKey}
        threads={fileLocalThreads.filter(thread => !placedLocalThreads.has(thread.id) && localShown(thread))} baseSha={baseSha} headSha={headSha} />}
      {drawn && agentReview && <UnplacedAgentFindings agentReview={agentReview} focusKey={focusKey}
        findings={fileFindings.filter(finding => !placedFindings.has(finding.id) && findingShown(finding))}
        place="file" label="Review findings outside the visible lines" />}
      {drawn && review !== undefined && <PendingReviewCards items={review.reviewDraft?.items.filter(item =>
        item.path === file.filename && item.replyToCommentId == null && !placedPending.has(item.id)) ?? []}
        repository={review.repo} viewer={viewer} diff={{ files: [file], headSha: headSha ?? null }} onChange={review.onPendingCommentsChange} />}
    </article>
  );
}

function DiffFindingCard({ agentReview, finding, place = 'inline', open }: {
  agentReview: AgentReviewProjection;
  finding: ReviewFindingDto;
  place?: FindingPlace;
  open?: boolean;
}) {
  const { actions, busy, error } = useFindingActions({
    review: agentReview.review,
    onReviewChange: agentReview.onReviewChange,
    onNavigate: finding => agentReview.onOpenInReview(finding.id),
  });
  return <>
    <ReviewFindingCard review={agentReview.review} finding={finding}
      viewerLogin={agentReview.viewer?.login ?? ''} viewerAvatarUrl={agentReview.viewer?.avatarUrl ?? null}
      place={place} actions={actions} busy={busy} defaultOpen={open} />
    {error !== null && <div className="agr-error" role="alert">{error}</div>}
  </>;
}

function UnplacedAgentFindings({ agentReview, findings, place, label, focusKey }: {
  agentReview: AgentReviewProjection;
  findings: ReviewFindingDto[];
  place: FindingPlace;
  label: string;
  focusKey: string | null;
}) {
  if (findings.length === 0) return null;
  const draft = agentReview.review.draft;
  return <section className="pull-diff-threads" aria-label={label}>
    <p>{label}</p>
    {findings.map(finding => <div key={finding.id} data-comment-key={findingKey(finding)}
      className={`${draftItemFor(draft, finding.id)?.published === true ? '' : 'is-private-finding'}${findingKey(finding) === focusKey ? ' is-current-comment' : ''}`}>
      <DiffFindingCard agentReview={agentReview} finding={finding} place={place} open={finding.state === 'RESOLVED' || undefined} />
    </div>)}
  </section>;
}

function UnplacedLocalReviewThreads({ localReview, threads, baseSha, headSha, focusKey }: {
  localReview: LocalReviewThreads;
  threads: LocalReviewThreadDto[];
  baseSha?: string;
  headSha?: string;
  focusKey: string | null;
}) {
  if (threads.length === 0) return null;
  return <section className="pull-diff-threads" aria-label="Local review comments outside the visible lines">
    <p>Local review comments outside the visible lines</p>
    {threads.map(thread => <div key={thread.id} data-comment-key={localKey(thread)} className={localKey(thread) === focusKey ? 'is-current-comment' : undefined}>
      <LocalReviewThreadCard {...localReview} thread={thread} open={thread.resolved || undefined}
        outdated={!localReviewMatchesRevision(thread, baseSha, headSha)} />
    </div>)}
  </section>;
}

function UnplacedReviewThreads({ activities, label, draw, focusKey }: {
  activities: Activity[];
  label: string;
  draw: (activity: Activity) => ReactNode;
  focusKey: string | null;
}) {
  if (activities.length === 0) return null;
  return <section className="pull-diff-threads" aria-label={label}>
    <p>{label}</p>
    {activities.map(activity => <div key={threadKey(activity)} data-comment-key={threadKey(activity)}
      className={threadKey(activity) === focusKey ? 'is-current-comment' : undefined}>{draw(activity)}</div>)}
  </section>;
}

/** A GitHub thread on the diff; one posted from the viewer's review carries its finding, whose private notes stay with the viewer. */
function DiffReviewThread({ reviewThreads, activity, viewer, review, agentReview, finding, showCode, open, takeBack }: {
  reviewThreads: ReviewThreads;
  activity: Activity;
  viewer?: PullRequestViewer | null;
  review?: ReviewOptions;
  agentReview?: AgentReviewProjection;
  finding?: ReviewFindingDto;
  showCode?: boolean;
  open?: boolean;
  takeBack?: ComponentProps<typeof ReviewThread>['takeBack'];
}) {
  const origin = finding !== undefined && agentReview !== undefined;
  return <ReviewThread {...reviewThreads} activity={activity} viewerLogin={viewer?.login} showCode={showCode} open={open} takeBack={takeBack}
    pendingReview={review === undefined ? undefined : { target: review, comments: review.pendingComments, onChange: review.onPendingCommentsChange }}
    origin={origin && <button type="button" className="pull-diff-origin" title="Your reviewer found this, and you posted it. Opens it in Agent review."
      // Inside the thread's summary; the click opens the finding without folding the thread.
      onClick={event => { event.preventDefault(); agentReview.onOpenInReview(finding.id); }}>
      <Lock size={12} aria-hidden="true" />From your review <span>{finding.label}</span></button>}
    notes={origin && <FindingNotes agentReview={agentReview} finding={finding} />} />;
}

/** The finding's walkthrough and the viewer's talk with the reviewer, which were never posted. */
function FindingNotes({ agentReview, finding }: { agentReview: AgentReviewProjection; finding: ReviewFindingDto }) {
  const messages = messagesFor(agentReview.review, finding.id);
  if (finding.walkthrough == null && messages.length === 0) return null;
  const parts = [finding.walkthrough != null ? 'walkthrough' : null,
    messages.length > 0 ? `${messages.length} ${messages.length === 1 ? 'message' : 'messages'} with the reviewer` : null].filter(part => part !== null);
  return <details className="pull-diff-notes">
    <summary>
      <ChevronRight className="pull-diff-notes__chevron" size={14} aria-hidden="true" /><Lock size={14} aria-hidden="true" />
      Private notes<span>{parts.join(' and ')} · never posted</span>
    </summary>
    <div className="pull-diff-notes__body">
      {finding.walkthrough != null && <MarkdownBody body={finding.walkthrough} repository={agentReview.review.repo} />}
      {messages.length > 0 && <FindingConversation review={agentReview.review} messages={messages}
        viewerLogin={agentReview.viewer?.login ?? ''} viewerAvatarUrl={agentReview.viewer?.avatarUrl ?? null} />}
    </div>
  </details>;
}

type PendingReviewCardProps = {
  comment: InlineReviewCommentDto;
  viewer?: PullRequestViewer | null;
  repository: string;
  suggestion?: SuggestionBase;
  showLocation?: boolean;
  codeLines?: ReviewCommentLine[];
  delivery?: 'RESERVED' | 'UNCERTAIN';
  onChange: PendingReviewCommentChange;
};

export function PendingReviewCommentRow(card: PendingReviewCardProps) {
  return (
    <tr className="is-pending-review">
      <CommentCells>
        <PendingReviewCard {...card} />
      </CommentCells>
    </tr>
  );
}

export function PendingReviewCard({ comment, viewer, repository, suggestion, showLocation, codeLines = [], delivery, onChange }: PendingReviewCardProps) {
  const { busy, error, run } = useAsyncAction();
  const edit = usePendingCommentEdit(comment, onChange);
  const save = () => { void run(edit.save); };
  const endLabel = `${comment.side === 'RIGHT' ? 'R' : 'L'}${comment.line}`;
  const isRange = comment.startLine !== null && comment.startLine !== comment.line;
  const startSide = comment.startSide ?? comment.side;
  const startLabel = `${startSide === 'RIGHT' ? 'R' : 'L'}${comment.startLine ?? comment.line}`;
  const hasCode = codeLines.length > 0;
  const title = showLocation && comment.replyToCommentId == null
    ? <ReviewThreadCodeTitle path={comment.path} line={comment.line} startLine={comment.startLine} />
    : <span className="lrc__title">{showLocation ? <>{comment.path && <code>{comment.path} · </code>}Reply to thread</>
      : <>Comment on {isRange ? 'lines' : 'line'} <strong>{isRange ? `${startLabel}–${endLabel}` : endLabel}</strong></>}</span>;
  const startLine = comment.startLine ?? comment.line;
  const suggestionBase = suggestion ?? (hasCode && comment.side === 'RIGHT' && codeLines.length === comment.line - startLine + 1
    ? { startLine, lines: codeLines.map(line => line.text) } : undefined);

  return (
    <ReviewThreadCard className="pull-diff-pending" resolved={false} title={title}
      code={hasCode && <CodeExcerpt path={comment.path} lines={codeLines} />}
      badges={<PendingBadge delivery={delivery} />}
      controls={edit.body === null && delivery === undefined && <PendingFoot removing={busy} error={error} onEdit={edit.open} onRemove={() => { void run(edit.discard); }} />}>
      <ReviewThreadMessage timestamp={null} author={<strong>{viewer?.login || 'You'}</strong>}
        avatar={<Avatar login={viewer?.login ?? ''} avatarUrl={viewer?.avatarUrl} size={22} />}>
        {edit.body === null || delivery !== undefined ? <MarkdownBody body={comment.body} repository={repository} suggestion={suggestionBase} />
          : <MarkdownEditor value={edit.body} onChange={edit.write} repository={repository} suggestion={suggestionBase}
            autoFocus={edit.opened} ariaLabel="Edit pending review comment" pictures={{ page: null, until: 'you save it' }} busy={busy} error={error}
            onSubmit={() => { if (edit.body?.trim()) save(); }}>
            <Button variant="ghost" type="button" disabled={busy} onClick={() => edit.write(null)}>Cancel</Button>
            <Button type="button" pending={busy} disabled={!edit.body.trim()} onClick={save}>Save</Button>
          </MarkdownEditor>}
      </ReviewThreadMessage>
    </ReviewThreadCard>
  );
}

/** The comments the user wrote themself that still wait in their review. */
export function pendingManualComments(items: readonly ReviewDraftItemDto[]): ReviewDraftItemDto[] {
  return items.filter(item => item.source === 'MANUAL' && !item.published && (item.included || item.publication !== null));
}

export function PendingReviewCards({ items, repository, number, route, diff, viewer, onChange }: {
  items: readonly ReviewDraftItemDto[];
  repository: string;
  number?: number;
  route?: PullRequestRoute;
  diff?: ReviewCommentDiff;
  viewer?: PullRequestViewer | null;
  onChange: PendingReviewCommentChange;
}) {
  const pending = pendingManualComments(items);
  const uncapturedHeads = diff === undefined ? pending.flatMap(item =>
    item.commitId !== null && item.replyToCommentId == null && item.side === 'RIGHT' && !item.codeLines?.length ? [item.commitId] : []) : [];
  const storedDiff = useReviewCommentDiff(repository, uncapturedHeads.length > 0 ? number : undefined, [...new Set(uncapturedHeads)].sort().join(','), route);
  if (pending.length === 0) return null;
  return <section className="pending-review-cards" aria-label="Pending review comments">
    {pending.map(item => {
      const comment = { ...item, draftItemId: item.id, startSide: item.startLine === null ? null : item.side };
      const state = item.publication?.state;
      const delivery = state === 'RESERVED' || state === 'UNCERTAIN' ? state : undefined;
      return <PendingReviewCard key={item.id} comment={comment} repository={repository} viewer={viewer} showLocation delivery={delivery}
        codeLines={reviewCommentDiffLines(diff ?? storedDiff, comment)} onChange={onChange} />;
    })}
  </section>;
}

/** Publishes a comment on lines at once, apart from a review being written. The host takes each `key` once, however often it is sent. */
export function sendLineComment(bridge: Pick<Bridge, 'postPrReviewComment'>, { repo, number, onDetailChange }: Pick<ReviewOptions, 'repo' | 'number' | 'onDetailChange'>, comment: InlineReviewCommentDto,
  { patch, key = crypto.randomUUID(), viewer = null, threads }: { patch: string | null; key?: string; viewer?: PullRequestViewer | null; threads: ReviewThreads | undefined }): Promise<boolean> {
  return send(threads?.pr ?? { id: repo, number }, { to: { kind: 'line', comment, patch, key }, body: comment.body, viewer, there: (threads?.activities ?? []).flatMap(each => each.payload.comments) }, { post: async () => {
    const detail = await bridge.postPrReviewComment(repo, number, comment, key);
    onDetailChange(detail);
    recordAttentionAction(pullRequestAttentionKey(detail), 'comment');
  } });
}

/** Stands in while a file card has no review; its actions are unreachable without one. */
export const PLACEHOLDER_REVIEW = { id: '', repo: '', number: 0, draft: null } as unknown as AgentReviewDto;
type ReviewTarget = { side: ReviewSide; line: number };
type DisplayRow = DiffRow & { key: string };

export function reviewTarget(oldLine: number | null, newLine: number | null): ReviewTarget | null {
  if (newLine !== null) return { side: 'RIGHT', line: newLine };
  if (oldLine !== null) return { side: 'LEFT', line: oldLine };
  return null;
}

/** The height a file will have once drawn: its header, a row for each line of its patch, and the folds before each part and after the last. */
function roomFor(patch: string): string {
  const lines = patch.split('\n');
  const rows = lines.length + 1.4 * (lines.filter(line => line.startsWith('@@')).length + 1);
  return `calc(42px + ${rows} * max(20px, 1.7 * var(--pr-code-font-size)))`;
}

/** Text as Find compares it: without its case or accents. */
function plainText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function sourceLines(content: string | null | undefined) {
  if (!content) return [];
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Normalizes both git letter statuses (M/A/D/R) and GitHub word statuses
 *  ("modified", "removed", …) to one status badge. First-letter alone would
 *  collide: "removed" and "renamed" both start with R. */
function fileStatusBadge(status: string): { kind: string; title: string } {
  const normalized = status.toLowerCase();
  if (normalized === 'a' || normalized === 'added') return { kind: 'added', title: 'added' };
  if (normalized === 'd' || normalized === 'removed' || normalized === 'deleted') return { kind: 'removed', title: 'removed' };
  if (normalized === 'r' || normalized === 'renamed') return { kind: 'renamed', title: 'renamed' };
  if (normalized === 'm' || normalized === 'modified' || normalized === 'changed') return { kind: 'modified', title: 'modified' };
  return { kind: 'other', title: status };
}
