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
import { useState, type ReactNode } from 'react';
import { Cherry, Clock3, Ellipsis, EyeOff, GitPullRequest, Trash2 } from 'lucide-react';
import { relativeTime } from '@shifting/ui/relativeTime';
import { Button, Spinner } from '@shifting/ui/slate';
import { ChoiceMenu } from '../home/AttentionList';
import RepoAvatar from '../RepoAvatar';
import StarButton, { workspaceCard } from '../starred/StarButton';
import type { WorkspaceDto } from '../types';
import { metadataAgeDays, workspaceCodeState, workspaceMetadataState, workspaceRoute } from './model';

export type WorkspaceActivity = {
  openPrs: number | null;
  needsYou: number;
  tasks: number;
  /** Commits per day, oldest first; null until the first sync finishes. */
  spark: number[] | null;
  /** Work branch of a cherry-pick still in flight. */
  runningTask: string | null;
};

export type WorkspaceFailure = { at: number; why: string };

type WorkspaceRowsProps = {
  workspaces: WorkspaceDto[];
  onOpen: (workspaceId: string) => void;
  activity?: Record<string, WorkspaceActivity>;
  /** Why the last sync of a workspace failed. */
  failures?: Record<string, WorkspaceFailure>;
  retrying?: string[];
  /** Clones that take long. */
  slow?: Record<string, boolean>;
  onRetry?: (workspace: WorkspaceDto) => void;
  onUnwatch?: (workspace: WorkspaceDto) => void;
  onDelete?: (workspace: WorkspaceDto) => void;
};

const watchedOf = (workspace: WorkspaceDto) => `${workspace.monitoredOwner}/${workspace.monitoredRepo}`;

/** Watched repositories, one line each: what waits, what is open and what moved. That all is in order is not said; what is not, is. */
export default function WorkspaceRows({ workspaces, onOpen, activity = {}, failures = {}, retrying = [], slow = {}, onRetry, onUnwatch, onDelete }: WorkspaceRowsProps) {
  return <div className="ws-lines">
    {workspaces.map(workspace => {
      const watched = watchedOf(workspace), branch = workspace.upstreamDefaultBranch ?? workspace.defaultBranch;
      const { needsYou = 0, openPrs = 0, tasks = 0, runningTask = null, spark = null } = activity[workspace.id] ?? {};
      const failed = failures[workspace.id] !== undefined, synced = syncWords(workspace, failures[workspace.id]);
      const week = spark?.slice(-7).reduce((total, commits) => total + commits, 0) ?? 0;
      // A name of its own still says which repository it is, and a branch other than the usual one is said too.
      const beside = [workspace.topology === 'FORK' ? `follows ${watched}` : workspace.name === watched ? null : watched,
        branch === 'main' || branch === 'master' ? null : branch].filter(Boolean).join(' · ');
      return <article key={workspace.id} className="ws-line" data-workspace-id={workspace.id}>
        {hit(workspace, onOpen)}
        <span className="ws-line__title">
          <Mark workspace={workspace} />
          <Name name={workspace.name} title={`${watched} · ${branch}`} />
          <StarButton card={workspaceCard(workspace)} visits={false} />
          {beside !== '' && <span className="ws-line__note" title={beside}>{beside}</span>}
          <SyncNote workspace={workspace} failed={failed} synced={synced} />
          {runningTask !== null && <span className="ws-line__note has-icon" title={runningTask}><Cherry size={14} aria-hidden="true" />{tasks > 1 ? `${tasks} cherry-picks` : 'Cherry-picking'}</span>}
          {onRetry !== undefined && (failed || slow[workspace.id] === true) && <Button variant="outline" size="sm" type="button" className="ws-line__retry" pending={retrying.includes(workspace.id)}
            onClick={() => onRetry(workspace)}>{workspace.lastCodeSyncAt === null ? 'Retry clone' : 'Retry sync'}</Button>}
        </span>
        <span className="ws-line__asks">{needsYou > 0 && `${needsYou} to review`}</span>
        <span className="ws-line__open">{(openPrs ?? 0) > 0 && <><GitPullRequest size={14} aria-hidden="true" />{openPrs} open</>}</span>
        <span className="ws-line__commits">{spark !== null && <><Bars days={spark} /><span>{week > 0 && `${week} ${week === 1 ? 'commit' : 'commits'} in 7 days`}</span></>}</span>
        <More name={watched} about={synced} options={[
          ...onUnwatch === undefined ? [] : [{ id: 'unwatch', label: 'Unwatch, keep its data', icon: <EyeOff aria-hidden="true" />, run: () => onUnwatch(workspace) }],
          ...onDelete === undefined ? [] : [deleteOption(() => onDelete(workspace))],
        ]} />
      </article>;
    })}
  </div>;
}

/** Repositories nobody watches any more. What stays is said once, over them. */
export function RetiredRows({ workspaces, onOpen, onWatch, onDelete }: {
  workspaces: WorkspaceDto[];
  onOpen: (workspaceId: string) => void;
  onWatch: (workspace: WorkspaceDto) => void;
  onDelete: (workspace: WorkspaceDto) => void;
}) {
  if (workspaces.length === 0) return <div className="ws-empty">No retired workspaces. Unwatching keeps your local data.</div>;
  return <div className="ws-lines">
    <p className="ws-lines__note">Their tasks and files are still on this Mac.</p>
    {workspaces.map(workspace => <article key={workspace.id} className="ws-line is-retired" data-workspace-id={workspace.id}>
      {hit(workspace, onOpen)}
      <span className="ws-line__title"><Mark workspace={workspace} /><Name name={workspace.name} title={watchedOf(workspace)} /></span>
      <Button variant="ghost" size="sm" type="button" className="ws-line__again" aria-label={`Watch ${watchedOf(workspace)} again`} onClick={() => onWatch(workspace)}>Watch again</Button>
      <More name={watchedOf(workspace)} about="Retired" options={[deleteOption(() => onDelete(workspace))]} />
    </article>)}
  </div>;
}

/** The whole line opens the workspace; what else can be pressed lies above it. */
const hit = (workspace: WorkspaceDto, onOpen: (workspaceId: string) => void) =>
  <a className="ws-line__hit" href={workspaceRoute(workspace.id)} aria-label={`Open ${watchedOf(workspace)}`} onClick={event => { event.preventDefault(); onOpen(workspace.id); }} />;

function Mark({ workspace }: { workspace: WorkspaceDto }) {
  return <RepoAvatar github={workspace.hostingServer.provider !== 'GITLAB'} owner={workspace.monitoredOwner} repo={workspace.monitoredRepo} size={20} />;
}

/** A repository's name, its owner in gray. */
function Name({ name, title }: { name: string; title: string }) {
  const slash = name.lastIndexOf('/') + 1;
  return <span className="ws-line__name" title={title}><span>{name.slice(0, slash)}</span>{name.slice(slash)}</span>;
}

/** How its sync stands, in a full sentence. */
function syncWords(workspace: WorkspaceDto, failure: WorkspaceFailure | undefined): string {
  if (failure !== undefined) {
    const when = relativeTime(failure.at);
    return `Sync failed ${when === 'now' ? 'just now' : when}: ${failure.why}`;
  }
  const code = workspaceCodeState(workspace), metadata = workspaceMetadataState(workspace);
  if (code === 'queued') return 'Queued for sync';
  if (code === 'syncing') return 'Cloning repository…';
  if (metadata === 'syncing') return 'Syncing labels and people…';
  return metadata === 'stale' ? `Contributor data is ${metadataAgeDays(workspace)} days old` : `Synced ${relativeTime(workspace.lastCodeSyncAt)}`;
}

/** What is not as it should be with its sync; nothing while it is. */
function SyncNote({ workspace, failed, synced }: { workspace: WorkspaceDto; failed: boolean; synced: string }) {
  if (failed) return <span className="ws-line__note is-failed" title={synced}>Sync failed</span>;
  const code = workspaceCodeState(workspace);
  if (code === 'queued' || code === 'syncing') return <span className="ws-line__note has-icon"><Spinner size={12} />{code === 'queued' ? 'Waits for its sync' : 'Cloning…'}</span>;
  if (workspaceMetadataState(workspace) !== 'stale') return null;
  return <span className="ws-line__note has-icon is-old" title={synced}><Clock3 size={14} aria-hidden="true" /><span><span className="ws-line__what">People and labels </span>{metadataAgeDays(workspace)} days old</span></span>;
}

/** The commits of the last days, a bar each; the last seven, which the number beside them counts, are darker. */
function Bars({ days }: { days: number[] }) {
  const most = Math.max(1, ...days);
  return <span className="ws-line__bars" aria-hidden="true">{days.map((commits, index) => <i key={index} className={index >= days.length - 7 ? 'is-week' : undefined} style={{ height: Math.max(2, Math.round(commits / most * 16)) }} />)}</span>;
}

type Option = { id: string; label: string; icon: ReactNode; run: () => void };

const deleteOption = (run: () => void): Option => ({ id: 'delete', label: 'Delete its data on this Mac…', icon: <Trash2 aria-hidden="true" />, run });

/** What is done to a repository once a year, under how its sync stands. */
function More({ name, about, options }: { name: string; about: string; options: Option[] }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  return <>
    <Button variant="ghost" size="icon-sm" type="button" className="ws-line__more" aria-label={`More for ${name}`} title={about} aria-haspopup="menu" aria-expanded={anchor !== null}
      onClick={event => setAnchor(anchor === null ? event.currentTarget.getBoundingClientRect() : null)}><Ellipsis aria-hidden="true" /></Button>
    {anchor !== null && <ChoiceMenu anchor={anchor} label={`More for ${name}`} options={options.map(option => ({ ...option, section: about }))} onClose={() => setAnchor(null)} onPick={option => { setAnchor(null); option.run(); }} />}
  </>;
}
