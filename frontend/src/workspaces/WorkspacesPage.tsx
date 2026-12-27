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
import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button, Failure, Loading } from '@shifting/ui/slate';
import AddRepoModal from '../AddRepoModal';
import { getCached, getCachedFresh, setCached } from '../dataCache';
import { pullRequestNeedsReview } from '../pulls/model';
import { say } from '../said';
import type { CherryPickExecution, PullRequestDto, WorkspaceDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import DeleteWorkspaceDialog from './DeleteWorkspaceDialog';
import UnwatchWorkspaceDialog from './UnwatchWorkspaceDialog';
import { commitsPerDay, workspaceIsUpdating } from './model';
import { errorMessage } from '../errorMessage';
import WorkspaceRows, { RetiredRows, type WorkspaceActivity, type WorkspaceFailure } from './WorkspaceRows';
import '../css/workspaces.css';

const SPARK_DAYS = 12;
const SPARK_MAX_AGE_MS = 300_000;
/** How long a clone may sit unfinished before its line offers a retry. */
const SLOW_CLONE_MS = 60_000;

// This page unmounts on every tab switch. These hold the last lists purely to
// paint the first frame; every mount still fetches and overwrites them.
const SEED = {
  watched: 'workspaces:watched',
  retired: 'workspaces:retired',
};

function sparkKey(workspace: WorkspaceDto): string {
  return `workspace-spark:${workspace.id}:${workspace.monitoredRepositoryId}:${workspace.upstreamDefaultBranch ?? workspace.defaultBranch}`;
}

export default function WorkspacesPage({ onOpen, defaultProvider = 'GITHUB' }: { onOpen: (workspaceId: string) => void; defaultProvider?: 'GITHUB' | 'GITLAB' }) {
  const [workspaces, setWorkspaces] = useState<WorkspaceDto[]>(() => getCached<WorkspaceDto[]>(SEED.watched) ?? []);
  const [retired, setRetired] = useState<WorkspaceDto[]>(() => getCached<WorkspaceDto[]>(SEED.retired) ?? []);
  const [tab, setTab] = useState<'watched' | 'retired'>('watched');
  /** Whether both lists are known, from this visit or the last one. */
  const [read, setRead] = useState(() => getCached(SEED.watched) !== undefined);
  /** Why they could not be read; it counts only until they are. */
  const [unread, setUnread] = useState<string | null>(null);
  const [prs, setPrs] = useState<Record<string, PullRequestDto[]>>({});
  const [executions, setExecutions] = useState<CherryPickExecution[]>([]);
  const [sparks, setSparks] = useState<Record<string, number[]>>({});
  const [failures, setFailures] = useState<Record<string, WorkspaceFailure>>({});
  const [retrying, setRetrying] = useState<string[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [watchTarget, setWatchTarget] = useState<WorkspaceDto>();
  const [watchRepositoryId, setWatchRepositoryId] = useState<number | undefined>();
  const [deleting, setDeleting] = useState<WorkspaceDto | null>(null);
  const [unwatchTarget, setUnwatchTarget] = useState<WorkspaceDto | null>(null);
  const unwatching = useAsyncAction();
  const firstSeen = useRef<Record<string, number>>({});

  const loads = useRef(0);
  const load = useCallback(async () => {
    const mine = ++loads.current;
    try {
      const [watchedRows, retiredRows] = await Promise.all([window.bridge.listWorkspaces(), window.bridge.listRetiredWorkspaces()]);
      if (mine !== loads.current) return;
      setWorkspaces(watchedRows);
      setRetired(retiredRows);
      setRead(true);
    }
    catch (failure) { if (mine === loads.current) setUnread(errorMessage(failure)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // Lists that could not be read are empty, which must not seed the next visit.
  useEffect(() => {
    if (!read) return;
    setCached(SEED.watched, workspaces);
    setCached(SEED.retired, retired);
  }, [read, retired, workspaces]);

  useEffect(() => {
    let cancelled = false;
    window.bridge.listCherryPickExecutions(30)
      .then(rows => { if (!cancelled) setExecutions(rows); })
      .catch(() => { /* The lines name no running task then. */ });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (tab === 'retired' || !workspaces.some(workspaceIsUpdating) || unwatchTarget !== null || deleting !== null) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void window.bridge.listWorkspaces()
        .then(rows => { if (!cancelled) setWorkspaces(rows); })
        .catch(() => {});
    }, 1500);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [deleting, tab, unwatchTarget, workspaces]);

  const workspaceIds = workspaces.map(workspace => workspace.id).join(',');
  useEffect(() => {
    let cancelled = false;
    const reload = () => {
      if (workspaceIds === '') return;
      for (const id of workspaceIds.split(',')) {
        void window.bridge.fetchWorkspaceHostingAttention(id).then(snapshot => {
          if (!cancelled) setPrs(previous => ({ ...previous, [id]: snapshot.pullRequests }));
        }).catch(() => {});
      }
    };
    reload();
    const stop = window.bridge.onPullRequestsSynced(reload);
    return () => { cancelled = true; stop(); };
  }, [workspaceIds]);

  // Commit history is a local read, so it only runs once the clone exists.
  useEffect(() => {
    let cancelled = false;
    for (const workspace of workspaces) {
      if (firstSeen.current[workspace.id] === undefined) {
        firstSeen.current[workspace.id] = Date.now();
      }
      const key = sparkKey(workspace);
      if (workspace.lastCodeSyncAt === null || sparks[key] !== undefined) continue;
      const source = workspace.upstreamRepositoryId === null ? 'WORKSPACE' : 'UPSTREAM';
      const branch = workspace.upstreamDefaultBranch ?? workspace.defaultBranch;
      const cached = getCachedFresh<number[]>(key, SPARK_MAX_AGE_MS);
      if (cached) {
        setSparks(previous => ({ ...previous, [key]: cached }));
        continue;
      }
      window.bridge.gitLog(workspace.id, source, branch, 200)
        .then(snapshot => {
          const bars = commitsPerDay(
            snapshot.commits.map(commit => commit.committedAt),
            SPARK_DAYS,
          );
          setCached(key, bars);
          if (!cancelled) setSparks(previous => ({ ...previous, [key]: bars }));
        })
        .catch(() => { /* Its line shows no commits then. */ });
    }
    return () => { cancelled = true; };
    // sparks is deliberately omitted: the `!== undefined` guard already stops
    // the loop from refiring, and depending on it would restart it per arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaces]);

  function openWatch(repositoryId?: number, target?: WorkspaceDto) {
    setWatchTarget(target);
    setWatchRepositoryId(repositoryId);
    setShowModal(true);
  }

  const unwatch = (workspace: WorkspaceDto) => unwatching.run(async () => {
    await window.bridge.removeWorkspace(workspace.id);
    setUnwatchTarget(null);
    setWorkspaces(previous => previous.filter(row => row.id !== workspace.id));
    setRetired(previous => [workspace, ...previous.filter(row => row.id !== workspace.id)]);
    void load();
    say(`Moved ${workspace.monitoredOwner}/${workspace.monitoredRepo} to Retired. Local data kept.`);
  });

  async function retrySync(workspace: WorkspaceDto) {
    setRetrying(previous => [...previous, workspace.id]);
    try {
      const updated = await window.bridge.syncWorkspace(workspace.id);
      setWorkspaces(previous => previous.map(row => row.id === workspace.id ? updated : row));
      setFailures(previous => {
        const next = { ...previous };
        delete next[workspace.id];
        return next;
      });
    }
    catch (failure) {
      setFailures(previous => ({ ...previous, [workspace.id]: { at: Date.now(), why: errorMessage(failure) } }));
    }
    finally {
      setRetrying(previous => previous.filter(id => id !== workspace.id));
    }
  }

  const activity: Record<string, WorkspaceActivity> = {};
  for (const workspace of workspaces) {
    const monitored = `${workspace.monitoredOwner}/${workspace.monitoredRepo}`;
    const running = executions.find(execution =>
      execution.workspaceId === workspace.id && execution.status !== 'FINISHED');
    activity[workspace.id] = {
      openPrs: prs[workspace.id]?.filter(pr => pr.repo === monitored && pr.state === 'open').length ?? null,
      needsYou: (prs[workspace.id] ?? []).filter(pr => pr.repo === monitored && pr.state === 'open' && pullRequestNeedsReview(pr)).length,
      tasks: executions.filter(execution =>
        execution.workspaceId === workspace.id && execution.status !== 'FINISHED').length,
      spark: sparks[sparkKey(workspace)] ?? null,
      runningTask: running?.workBranch ?? null,
    };
  }

  const slow: Record<string, boolean> = {};
  for (const workspace of workspaces) {
    slow[workspace.id] = workspace.lastCodeSyncAt === null
      && Date.now() - (firstSeen.current[workspace.id] ?? Date.now()) > SLOW_CLONE_MS;
  }

  return (
    <div className="ws-page">
      <div className="ws-head">
        <h1>Workspaces</h1>
        <div className="ws-tabs" data-tabs="page" role="group" aria-label="Workspace views">
          <button type="button" aria-pressed={tab === 'watched'} onClick={() => setTab('watched')}>
            Watched {read && workspaces.length > 0 && <span className="ws-tabs__count">{workspaces.length}</span>}
          </button>
          <button type="button" aria-pressed={tab === 'retired'} onClick={() => setTab('retired')}>
            Retired {read && retired.length > 0 && <span className="ws-tabs__count">{retired.length}</span>}
          </button>
        </div>
        {tab === 'watched' && read &&
          <Button size="sm" type="button" className="ws-watch" onClick={() => openWatch()}>
            <Plus aria-hidden="true" />Watch a repository
          </Button>}
      </div>
      <div className="ws-page__body">
      {read && tab === 'watched' && workspaces.length === 0 && (
        <p className="ws-lede">No watched repositories.</p>
      )}
      {!read && (unread === null ? <Loading className="my-6 p-0 text-center">Loading workspaces…</Loading>
        : <Failure title="Couldn’t load your workspaces" why={unread} onRetry={load} />)}

      {read && (tab === 'watched' ? <WorkspaceRows
        workspaces={workspaces}
        onOpen={onOpen}
        activity={activity}
        failures={failures}
        retrying={retrying}
        slow={slow}
        onRetry={workspace => { void retrySync(workspace); }}
        onUnwatch={workspace => { unwatching.setError(null); setUnwatchTarget(workspace); }}
        onDelete={setDeleting}
      /> : <RetiredRows
        workspaces={retired}
        onOpen={onOpen}
        onWatch={workspace => openWatch(workspace.hostingServer.provider === 'GITLAB' ? undefined : workspace.selectedRepositoryId, workspace)}
        onDelete={setDeleting}
      />)}
      </div>

      {showModal && (
        <AddRepoModal
          defaultProvider={defaultProvider}
          initialRepositoryId={watchRepositoryId}
          initialWorkspace={watchTarget}
          onAdded={dto => {
            setWorkspaces(previous => [dto, ...previous.filter(row => row.id !== dto.id)]
              .sort((left, right) => left.displayOrder - right.displayOrder));
            setRetired(previous => previous.filter(row => row.id !== dto.id));
            void load();
            setTab('watched');
            say(`Watching ${dto.monitoredOwner}/${dto.monitoredRepo} — syncing in the background`);
          }}
          onOpenWorkspace={onOpen}
          onClose={() => setShowModal(false)}
        />
      )}

      {unwatchTarget && <UnwatchWorkspaceDialog
        workspace={unwatchTarget}
        pending={unwatching.busy}
        error={unwatching.error}
        onConfirm={() => { void unwatch(unwatchTarget); }}
        onCancel={() => setUnwatchTarget(null)}
      />}

      {deleting && <DeleteWorkspaceDialog
        workspace={deleting}
        onDeleted={() => {
          setWorkspaces(previous => previous.filter(row => row.id !== deleting.id));
          setRetired(previous => previous.filter(row => row.id !== deleting.id));
          void load();
          say(`Deleted local data for ${deleting.selectedOwner}/${deleting.selectedRepo}.`);
          setDeleting(null);
        }}
        onCancel={() => setDeleting(null)}
      />}

    </div>
  );
}
