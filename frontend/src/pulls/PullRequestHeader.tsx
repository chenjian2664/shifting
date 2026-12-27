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
import { exactTime, lineCount } from '@shifting/ui/displayText';
import { relativeTime } from '@shifting/ui/relativeTime';
import { Button } from '@shifting/ui/slate';
import { ArrowLeft, Check, ExternalLink, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, Link, MessageSquareShare, MessagesSquare, Pencil, Pin, PinOff, Users } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { pullRef } from '../assistant/pointTargets';
import { errorMessage } from '../errorMessage';
import { pullRequestAttentionKey } from '../home/attention';
import { useShareToChat } from '../chat/ShareToChat';
import type { MoreChoice } from '../home/MoreMenu';
import { setPinned, usePinnedItems } from '../home/pinned';
import { recordAttentionAction } from '../home/useAttentionVisit';
import { useUsedName } from '../lastUsed';
import { useLearnFromPull } from '../memory/useLearnFromPull';
import { useReplayReview } from '../memory/useReplayReview';
import RepoCrumb from '../RepoCrumb';
import { pullCard } from '../starred/StarButton';
import StatusMenu, { type StatusChoice } from '../StatusMenu';
import { copied, say } from '../said';
import type { PullRequestDetailDto, PullRequestDto } from '../types';
import UserAvatar from '../UserAvatar';
import WorkHeader, { type WorkChoice } from '../WorkHeader';
import { likelyWritable } from './keptDetails';
import { linkIssueNumbers } from './MarkdownBody';
import { checkTotals, isQueued } from './MergeBox';
import { CheckCounts, CheckState } from './PrChips';
import type { PullDetailUpdater } from './pullDetail';
import { useProviderName, usePullRequestBridge } from './PullRequestWorkspace';
import { PullRequestStateIcon } from './PullRequestStateIcon';
import { useReviewDraft, wordsOf } from './ReviewDrafts';
import { useViewer } from './useViewer';

export const STATUSES: Record<DisplayState, StatusChoice> = {
  Draft: { id: 'draft', label: 'Draft', icon: <GitPullRequestDraft aria-hidden="true" />, tone: 'draft' },
  Open: { id: 'open', label: 'Open', icon: <GitPullRequest aria-hidden="true" />, tone: 'open' },
  Queued: { id: 'open', label: 'Queued', icon: <GitPullRequest aria-hidden="true" />, tone: 'queued' },
  Closed: { id: 'closed', label: 'Closed', icon: <GitPullRequestClosed aria-hidden="true" />, tone: 'closed' },
  Merged: { id: 'merged', label: 'Merged', icon: <GitMerge aria-hidden="true" />, tone: 'merged' },
};
/** What a pull request can be made; a merge cannot be undone. */
export const SETTABLE = [STATUSES.Draft, STATUSES.Open, STATUSES.Closed];

/** The pull request's name, across the header, with its number after it. */
function PullHeading({ title, repo, number }: { title: string; repo: string; number: number }) {
  return <h1 className="work-head__title"><span title={title}>{linkIssueNumbers(title, repo, true)}</span><span className="work-head__number">{` #${number}`}</span></h1>;
}

/** Whether the conversation shows its private threads, which the menu turns on and off while that view is open. */
export type PrivateThreadsChoice = { show: boolean; hidden: number; toggle: () => void };

/** What the page the header is on adds to it: the controls and the row of views, which belong to the page. */
export type PullHeaderHost = Pick<ComponentProps<typeof WorkHeader>, 'beside' | 'compact' | 'heading' | 'act' | 'details' | 'views' | 'actions'> & {
  /** More about the pull request, such as a review to submit. */
  choices?: MoreChoice[];
  /** About the task, on a page that has no bar of its own for it. */
  taskChoices?: (MoreChoice & { title?: string })[];
};

type Props = PullHeaderHost & Pick<ComponentProps<typeof WorkHeader>, 'refreshing' | 'onRefresh'> & {
  pr: PullRequestDto;
  detail: PullRequestDetailDto | null;
  workspaceId?: string;
  threads?: PrivateThreadsChoice | null;
  onDetailUpdate: PullDetailUpdater;
};

/**
 * A pull request's header, over its page and beside its task alike. The caller keys it by the pull request. Until its detail is read it says
 * what the list knows, and changes nothing, so that what the detail brings finds everything in its place.
 */
export default function PullRequestHeader({ pr, detail, workspaceId, threads, choices, taskChoices, onDetailUpdate, ...host }: Props): React.JSX.Element {
  const provider = useProviderName();
  const bridge = usePullRequestBridge();
  const viewerLogin = useViewer(true)?.login;
  const name = detail?.title ?? pr.title;
  const url = detail?.htmlUrl ?? pr.htmlUrl;
  const author = detail?.author ?? pr.author;
  const created = detail?.createdAt ?? pr.createdAt;
  const base = detail?.baseRef ?? pr.baseRef;
  const branch = detail?.headRef ?? pr.headRef;
  const checks = detail?.checkRuns ?? [];
  const listed = detail === null && pr.ciStatus !== 'NONE' ? pr.ciStatus : null;
  const reviewers = detail?.reviewers ?? [];
  const state = displayState(pr, detail);
  const authored = pr.origin === 'AUTHORED' || (viewerLogin !== undefined && author?.toLowerCase() === viewerLogin.toLowerCase());
  const settable = state !== 'Merged' && (authored || (detail?.viewerCanWrite ?? likelyWritable(pr.repo)));
  const title = usePullTitle(pr, detail, onDetailUpdate);
  const status = usePullStatus(detail ?? pr, onDetailUpdate, host.onRefresh);
  const key = pullRequestAttentionKey(pr);
  const pinned = usePinnedItems().some(item => item.key === key);
  const { share, asking } = useShareToChat();
  const actions: Record<OverviewAction, MoreChoice | null> = { learn: useLearnFromPull(workspaceId, pr.repo, pr.number), replay: useReplayReview(workspaceId, pr.repo, pr.number) };
  const shown = { state: state === 'Merged' || state === 'Closed' ? state.toLowerCase() : 'open', draft: state === 'Draft', queued: state === 'Queued' };
  useUsedName(pullRef(pr.repo, pr.number), { type: 'PULL_REQUEST', title: name, repo: pr.repo, number: pr.number, pullRequest: shown });
  const menu: WorkChoice[] = [
    { id: 'open', label: `Open on ${provider}`, icon: <ExternalLink aria-hidden="true" />, hint: '', run: () => { void bridge.openInAppBrowser(url, undefined, true); } },
    { id: 'copy', label: 'Copy link', icon: <Link aria-hidden="true" />, hint: '', run: () => { void copied(url); } },
    ...share === null || provider !== 'GitHub' ? [] : [{ id: 'share', label: 'Share to chat', icon: <MessageSquareShare aria-hidden="true" />, hint: '', run: () => share(url, `#${pr.number} ${name}`) }],
    { id: 'pin', label: pinned ? 'Unpin' : 'Pin to the work list', icon: pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />, hint: '',
      run: () => setPinned({ key, title: name, reference: `${pr.repo} #${pr.number}`, target: { kind: 'pull', repo: pr.repo, number: pr.number, workspaceId } }, !pinned) },
    // The title is changed where it shows, which a page's header does not while another view is open.
    ...(host.beside || host.heading != null) && title.choice !== null ? [title.choice] : [],
    ...overviewActions(state, workspaceId !== undefined).flatMap(id => actions[id] ?? []),
    ...threads == null ? [] : [{ id: 'threads', label: threads.show ? 'Hide private threads' : 'Show private threads', icon: <MessagesSquare aria-hidden="true" />,
      hint: !threads.show && threads.hidden > 0 ? `${threads.hidden} hidden` : '', run: threads.toggle }],
    ...choices ?? [],
  ].map(choice => ({ ...choice, section: 'Pull request' as const }));
  // Put away, the details leave their two counts in this line.
  const folded = host.details?.shown !== true;
  const mark = <PullRequestStateIcon pullRequest={shown} size={16} />;
  return <>{asking}<WorkHeader {...host} compact={host.compact && !title.editing} star={pullCard(pr, name, workspaceId)}
    point={{ kind: 'pull', ref: pullRef(pr.repo, pr.number), label: `#${pr.number} ${name}` }}
    title={title.node}
    menu={[...menu, ...(taskChoices ?? []).map(choice => ({ ...choice, section: 'Task' as const }))]}
    lead={host.beside ? <span className="work-head__lead">
      {author && <UserAvatar login={author} avatarUrl={detail?.authorAvatarUrl ?? pr.authorAvatarUrl} size={20} />}
      <RepoCrumb repo={pr.repo} size={16} className="work-fact work-fact--repo" workspaceId={workspaceId} />
      {created !== null && <time dateTime={created} title={exactTime(created)}>{relativeTime(created)}</time>}
    </span> : <span className="work-head__where">
      {mark}<span className="work-head__at"><RepoCrumb repo={pr.repo} label={pr.repo.slice(pr.repo.lastIndexOf('/') + 1)} size={16} className="work-head__repo" workspaceId={workspaceId} />
        <span className="work-head__number">#{pr.number}</span></span>
      <span className="work-head__here" title={name}>{name}</span>
    </span>}
    mark={mark}
    facts={<>
      <StatusMenu current={STATUSES[state]} choices={!settable ? [] : detail === null ? null : SETTABLE} busy={status.busy} onPick={status.set} />
      {branch !== null && (base !== null || detail !== null) && <span className="work-fact work-fact--branches">{base !== null && <><BranchName name={base} /><ArrowLeft aria-hidden="true" /></>}<BranchName name={branch} /></span>}
      {folded && (listed !== null || checks.length > 0) && <button type="button" className="work-sum" title="Checks" onClick={host.details?.onToggle}>
        {listed === null ? <CheckCounts checks={checkTotals(checks)} failedFirst /> : <CheckState status={listed} />}</button>}
      {folded && reviewers.length > 0 && <button type="button" className="work-sum" title="Reviewers who approved" onClick={host.details?.onToggle}>
        <Users aria-hidden="true" />{reviewers.filter(reviewer => reviewer.state.toUpperCase() === 'APPROVED').length}/{reviewers.length}</button>}
    </>} /></>;
}

/** How many lines the pull request adds and removes, at the end of its views. */
export function LineDelta({ additions, deletions }: { additions: number; deletions: number }) {
  return <span className="work-delta" title={`${additions} lines added, ${deletions} removed`}><span>+{lineCount(additions)}</span><span>−{lineCount(deletions)}</span></span>;
}

/** The head branch, which a press copies. A long name is cut at its start, so its distinctive end stays in view. */
export function BranchName({ name }: { name: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1_500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return <button type="button" className="work-fact__copy" aria-label={copied ? 'Copied' : `Copy branch name ${name}`} title={copied ? 'Copied' : `Copy ${name}`}
    onClick={() => { void navigator.clipboard.writeText(name).then(() => setCopied(true), () => {}); }}>
    <code><bdi>{name}</bdi></code>{copied && <Check aria-hidden="true" />}
  </button>;
}

type DisplayState = 'Open' | 'Draft' | 'Queued' | 'Merged' | 'Closed';

export function displayState(pr: PullRequestDto, detail: PullRequestDetailDto | null): DisplayState {
  // A task's list hears what its agent changed before the page reads it again, and a folded page reads nothing. A merge is final, whatever is newer.
  const { state, draft } = detail === null || detail.state !== 'merged' && Date.parse(pr.updatedAt) > Date.parse(detail.updatedAt ?? '') ? pr : detail;
  return state === 'merged' ? 'Merged' : state === 'closed' ? 'Closed' : draft ? 'Draft' : detail !== null && isQueued(detail.recentActivity) ? 'Queued' : 'Open';
}

export type OverviewAction = 'learn' | 'replay';

/** What the menu can do to the pull request itself, in order. */
export function overviewActions(displayState: string, contributors: boolean): OverviewAction[] {
  return [
    ...contributors && (displayState === 'Merged' || displayState === 'Closed') ? ['learn' as const] : [],
    ...contributors && displayState === 'Merged' ? ['replay' as const] : [],
  ];
}

/** Makes the pull request a draft, open or closed on its host. A closed one opens again as it was, then takes the state asked for. */
export function usePullStatus(detail: Pick<PullRequestDetailDto, 'id' | 'repo' | 'number' | 'state' | 'draft'>, onDetailUpdate: PullDetailUpdater, onRefresh: () => Promise<unknown>): { set: (choice: Pick<StatusChoice, 'id'>) => void; busy: boolean } {
  const bridge = usePullRequestBridge();
  const [busy, setBusy] = useState(false);
  const { repo, number } = detail;
  const set = async (id: string) => {
    const closed = detail.state?.toLowerCase() === 'closed';
    const draft = id === 'draft';
    const write = async (act: (repo: string, number: number) => Promise<void>, change: Partial<PullRequestDetailDto>) => {
      await act(repo, number);
      onDetailUpdate(repo, number, current => ({ ...current, ...change }));
    };
    setBusy(true);
    try {
      if (id === 'closed') await write(bridge.closePr, { state: 'closed' });
      else {
        if (closed) await write(bridge.reopenPr, { state: 'open' });
        if (detail.draft !== draft) await write(draft ? bridge.convertPrToDraft : bridge.markPrReadyForReview, { draft });
      }
      recordAttentionAction(pullRequestAttentionKey(detail), 'update');
      await onRefresh();
    }
    catch (failure) {
      say(errorMessage(failure));
    }
    finally {
      setBusy(false);
    }
  };
  return { set: choice => { void set(choice.id); }, busy };
}

/** The pull request's title and, for whoever may change it, the menu's choice that turns it into an editor. */
export function usePullTitle(pr: PullRequestDto, detail: PullRequestDetailDto | null, onDetailUpdate: PullDetailUpdater): { node: ReactNode; editing: boolean; choice: MoreChoice | null } {
  const bridge = usePullRequestBridge();
  const { id, repo, number } = detail ?? pr;
  const title = detail?.title ?? pr.title;
  const canEdit = detail !== null && (detail.viewerCanWrite || pr.origin === 'AUTHORED');
  const [edit, setEdit] = useReviewDraft<{ base: string; draft: string } | null>('title', null, wordsOf({ id, number }));
  const [opened, setOpened] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const writeInFlight = useRef(false);
  const nextTitle = edit?.draft.trim() ?? '';

  const cancel = () => {
    if (writeInFlight.current) return;
    setEdit(null);
    setError(null);
  };
  const save = async () => {
    if (!canEdit || edit === null || !nextTitle || nextTitle === title || writeInFlight.current) return;
    if (title !== edit.base) {
      setError('The title changed while you were editing. Reopen the editor to use the latest version.');
      return;
    }
    writeInFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      await bridge.updatePrTitle(repo, number, nextTitle);
      onDetailUpdate(repo, number, current => ({ ...current, title: nextTitle }));
      recordAttentionAction(pullRequestAttentionKey({ id }), 'update');
      // What was written since goes on from the title there is now.
      setEdit(current => current === null || current.draft === edit.draft ? null : { ...current, base: nextTitle });
    }
    catch (failure) {
      setError(`Could not update title. ${errorMessage(failure)}`);
    }
    finally {
      writeInFlight.current = false;
      setSaving(false);
    }
  };

  return {
    editing: edit !== null,
    choice: canEdit ? { id: 'title', label: 'Edit title', icon: <Pencil aria-hidden="true" />, hint: '', disabled: edit !== null, run: () => {
      setOpened(true);
      setEdit({ base: title, draft: title });
      setError(null);
    } } : null,
    node: edit === null ? <PullHeading title={title} repo={repo} number={number} /> : <form className="pr-title-editor" onSubmit={event => { event.preventDefault(); void save(); }}>
      <textarea aria-label="Pull request title" value={edit.draft} readOnly={saving} autoFocus={opened} required rows={3}
        onChange={event => setEdit({ ...edit, draft: event.target.value.replace(/[\r\n]+/g, ' ') })}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); cancel(); }
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void save(); }
        }} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" type="button" disabled={saving} onClick={cancel}>Cancel</Button>
        <Button type="submit" pending={saving} disabled={!canEdit || !nextTitle || nextTitle === title}>Save</Button>
      </div>
      {error && <div className="pr-title-editor__error" role="alert">{error}</div>}
    </form>,
  };
}
