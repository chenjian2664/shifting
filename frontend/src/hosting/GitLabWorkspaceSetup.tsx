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
import { Failure, Loading, Spinner, useWaiting } from '@shifting/ui/slate';
import { useCallback, useEffect, useRef, useState } from 'react';
import RepoAvatar from '../RepoAvatar';
import ErrorDetails from '../ErrorDetails';
import { Clickable } from '../cards/Card';
import { errorMessage } from '../errorMessage';
import type { HostingConnectionDto, HostingRepositoryDto, WorkspaceDto } from '../types';
import { unusualBranch } from '../workspaces/model';
import GitLabAccounts from './GitLabAccounts';

export default function GitLabWorkspaceSetup({ initialWorkspace, workspaces, onAdded, onOpenWorkspace }: {
  initialWorkspace?: WorkspaceDto;
  /** What is watched already, null until that is known. */
  workspaces: WorkspaceDto[] | null;
  onAdded: (workspace: WorkspaceDto) => void;
  onOpenWorkspace: (workspaceId: string) => void;
}) {
  const [account, setAccount] = useState<HostingConnectionDto | null>(null);
  const [query, setQuery] = useState(initialWorkspace ? `${initialWorkspace.selectedOwner}/${initialWorkspace.selectedRepo}` : '');
  const [repositories, setRepositories] = useState<HostingRepositoryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [unread, setUnread] = useState<string | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const waits = useWaiting(adding !== null);
  const [error, setError] = useState<string | null>(null);
  const selectAccount = useCallback((value: HostingConnectionDto) => {
    setAccount(value); setRepositories([]); setLoading(true); setUnread(null); setError(null);
  }, []);

  const searches = useRef(0);
  const search = useCallback(async () => {
    if (account === null) return;
    const mine = ++searches.current;
    const end = (rows: HostingRepositoryDto[], why: string | null) => { if (mine === searches.current) { setRepositories(rows); setUnread(why); setLoading(false); } };
    await window.bridge.searchHostingRepositories(account.account.id, query.trim(), 30).then(rows => end(rows, null), (failure: unknown) => end([], errorMessage(failure)));
  }, [account, query]);
  useEffect(() => {
    if (account === null) return;
    const timer = window.setTimeout(() => { setLoading(true); setError(null); void search(); }, 250);
    return () => { searches.current += 1; window.clearTimeout(timer); };
  }, [account, search]);

  const watch = async (repository: HostingRepositoryDto) => {
    if (account === null || adding !== null) return;
    if (repository.defaultBranch === null) { setError('This project has no default branch yet.'); return; }
    setAdding(repository.id); setError(null);
    try { onAdded(await window.bridge.createHostingWorkspace(account.account.id, repository.id)); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setAdding(null); }
  };

  const watchedIn = ({ remoteId }: HostingRepositoryDto) => workspaces?.find(each => each.hostingServer.webBaseUrl === account?.instance.webBaseUrl
    && [each.selectedRepositoryId, each.monitoredRepositoryId].some(id => String(id) === remoteId))?.id ?? null;
  const rows = repositories.map(repository => ({ ...repository, workspaceId: watchedIn(repository) }))
    .toSorted((left, right) => Number(left.workspaceId !== null) - Number(right.workspaceId !== null));

  return <>
    <div className="hosting-watch-accounts">
      <GitLabAccounts selected={account?.account.id} server={initialWorkspace?.hostingServer} onSelect={selectAccount} autoSelectFirst disabled={adding !== null} />
    </div>
    {account !== null && <>
      <div className="modal__search-row">
        <input className="modal__search" aria-label="Search GitLab projects" placeholder="Search GitLab projects…" autoFocus
          value={query} disabled={adding !== null} onChange={event => setQuery(event.target.value)} />
      </div>
      {error !== null && <ErrorDetails message={error} className="modal__empty" />}
      <div className="modal__list">
        {loading ? <Loading className="px-5 py-6 text-center">Searching…</Loading>
          : unread !== null ? <Failure className="py-6" title="Couldn’t search your projects" why={unread} onRetry={search} /> : rows.map(repository => {
          const slash = repository.fullPath.lastIndexOf('/'), { workspaceId } = repository;
          const about = repository.defaultBranch === null ? 'No default branch' : unusualBranch(repository.defaultBranch);
          return <Clickable className="modal-repo-row" key={repository.id} label={workspaceId === null ? `Watch ${repository.fullPath}` : `${repository.fullPath}, watching`}
            onOpen={() => { if (workspaceId === null) void watch(repository); else onOpenWorkspace(workspaceId); }}>
            <RepoAvatar owner={repository.fullPath.slice(0, slash)} repo={repository.fullPath.slice(slash + 1)} size={28} github={false} />
            <div className="modal-repo-row__text">
              <div className="modal-repo-row__head"><span className="modal-repo-row__name">{repository.fullPath}</span></div>
              {about !== null && <div className="modal-repo-row__meta">{about}</div>}
            </div>
            {workspaceId !== null ? <span className="modal-repo-row__watching">Watching</span> : <span className="modal-repo-row__pill">{waits && adding === repository.id ? <Spinner label="Watching" /> : 'Watch'}</span>}
          </Clickable>;
        })}
        {!loading && repositories.length === 0 && unread === null && <div className="modal__empty">
          {query.trim() === '' ? 'No matching repositories.' : `No repository matches “${query.trim()}”.`}
        </div>}
      </div>
    </>}
  </>;
}
