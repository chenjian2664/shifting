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
import { Button, Failure, Loading, Spinner } from '@shifting/ui/slate';
import { ChevronLeft, ChevronRight, LockKeyhole, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import GitLabWorkspaceSetup from './hosting/GitLabWorkspaceSetup';
import { Segmented } from './settings/primitives';
import { useLoaded } from './settings/saves';
import RepoAvatar from './RepoAvatar';
import { Clickable } from './cards/Card';
import type {
  RepoRefDto,
  WatchRepositoryCommand,
  WatchRepositoryPreviewDto,
  WatchRepositoryTopology,
  WorkspaceDto,
} from './types';
import { useAsyncAction } from './useAsyncAction';
import { useModalDialog } from './useModalDialog';
import { useSearch } from './useSearch';
import { errorMessage } from './errorMessage';
import { unusualBranch } from './workspaces/model';

type Props = {
  defaultProvider?: 'GITHUB' | 'GITLAB';
  initialRepositoryId?: number;
  initialWorkspace?: WorkspaceDto;
  onAdded: (workspace: WorkspaceDto) => void;
  onOpenWorkspace: (workspaceId: string) => void;
  onClose: () => void;
};

function fullName(repo: RepoRefDto): string {
  return `${repo.owner}/${repo.repo}`;
}

type RoutingRow = { key: string; value: string };

function routingRows(preview: WatchRepositoryPreviewDto): RoutingRow[] {
  const base = `${fullName(preview.pullRequestBase)} · ${preview.defaultBranch}`;
  return [
    { key: 'Followed for updates', value: fullName(preview.monitoredRepository) },
    { key: 'New branches start from', value: preview.developmentBase },
    { key: 'Work branches push to', value: fullName(preview.pushRepository) },
    { key: 'Pull requests open against', value: base },
  ];
}

function summaryFor(preview: WatchRepositoryPreviewDto): string {
  const upstream = fullName(preview.monitoredRepository);
  const push = fullName(preview.pushRepository);
  if (preview.forkRequired) {
    return `Allow Shifting to create ${push} as your personal fork of ${upstream}?`
      + ` Shifting will follow ${upstream} for commits, issues and pull requests,`
      + ` and publish your work branches to ${push}.`;
  }
  if (preview.topology === 'FORK') {
    return `Shifting will reuse your existing personal fork ${push} for work branches`
      + ` and follow ${upstream} for commits, issues and pull requests.`;
  }
  return `Shifting will clone ${upstream} directly, follow its commits, issues and pull requests, and publish work branches to this repository.`;
}

export function WatchRepositoryConfirmation({ preview, topology, ready, adding, error, onTopologyChange, onBack, onWatch, onOpenWorkspace }: {
  preview: WatchRepositoryPreviewDto;
  topology: WatchRepositoryTopology;
  ready: boolean;
  onTopologyChange: (topology: WatchRepositoryTopology) => void;
  adding: boolean;
  /** Why it could not be watched. */
  error: string | null;
  onBack: () => void;
  onWatch: (command: WatchRepositoryCommand) => void;
  onOpenWorkspace: (workspaceId: string) => void;
}) {
  return (
    <div className="modal-preview">
      <div className="modal-preview__title-row">
        <RepoAvatar owner={preview.monitoredRepository.owner} repo={preview.monitoredRepository.repo} size={32} />
        <div>
          <span className="modal-preview__name">{fullName(preview.monitoredRepository)}</span>
          <div className="modal-preview__sub">
            {preview.visibility} · default branch {preview.defaultBranch}
          </div>
        </div>
      </div>

      {preview.forkModeAvailable && <fieldset className="modal-strategy" disabled={adding}>
        <legend>Repository workflow</legend>
        {(['DIRECT', 'FORK'] as const).map(mode => (
          <label className="modal-strategy__option" key={mode}>
            <input type="radio" name="repository-workflow" value={mode} checked={topology === mode}
              onChange={() => onTopologyChange(mode)} />
            <span>
              <strong>{mode === 'DIRECT' ? 'Direct clone' : 'Personal fork'}</strong>
              {preview.recommendedTopology === mode && <span className="modal-chip">Recommended</span>}
              <small>{mode === 'DIRECT' ? 'Follow and publish to the selected repository.' : 'Publish work branches to your personal fork.'}</small>
            </span>
          </label>
        ))}
      </fieldset>}

      {ready && preview.topology === 'DIRECT' && (
        <p className={preview.pushWritable ? 'modal-preview__permission' : 'modal-preview__warning'}>
          Direct clone requires write permission to {fullName(preview.pushRepository)} to push development branches and publish changes.
          {!preview.pushWritable && ' Your current GitHub credentials do not have write access. You can still clone and follow this repository.'}
        </p>
      )}
      {ready && preview.topology === 'FORK' && !preview.pushWritable && !preview.forkRequired && (
        <div className="modal-preview__warning" role="status">
          You can’t push to {fullName(preview.pushRepository)}. Check your GitHub permissions
          before publishing work branches.
        </div>
      )}

      {ready && <div className="modal-routing">
        <div className="modal-routing__grid">
          {routingRows(preview).map(row => (
            <div className="modal-routing__row" key={row.key}>
              <span>{row.key}</span>
              <b>{row.value}</b>
            </div>
          ))}
        </div>
        <p className="modal-routing__summary">{summaryFor(preview)}</p>
      </div>}

      {error !== null && <p className="dialog-error" role="alert">{error}</p>}
      <div className="modal-preview__actions">
        {adding && preview.forkRequired && <span className="modal-preview__creating" role="status">Creating {fullName(preview.pushRepository)}…</span>}
        <Button variant="ghost" size="sm" type="button" disabled={adding} onClick={onBack}>Back</Button>
        <Button
          size="sm"
          className="modal-preview__confirm"
          type="button"
          pending={adding}
          disabled={!ready}
          onClick={() => {
            if (preview.existingWorkspaceId !== null) {
              onOpenWorkspace(preview.existingWorkspaceId);
              return;
            }
            onWatch({
              selectedRepositoryId: preview.selectedRepositoryId,
              topology: preview.topology,
              previewFingerprint: preview.fingerprint,
              allowForkCreation: preview.forkRequired,
            });
          }}
        >
          {preview.existingWorkspaceId !== null ? 'Open workspace' : preview.forkRequired ? 'Create fork and watch' : 'Watch repository'}
        </Button>
      </div>
    </div>
  );
}

// Stable, so the same words are looked for once.
const searchRepositories = (words: string) => window.bridge.searchRepositories(words.trim(), 30);

export default function AddRepoModal({ defaultProvider = 'GITHUB', initialRepositoryId, initialWorkspace, onAdded, onOpenWorkspace, onClose }: Props) {
  const [provider, setProvider] = useState<'GITHUB' | 'GITLAB'>(initialWorkspace?.hostingServer.provider ?? defaultProvider);
  const [selectedRepositoryId, setSelectedRepositoryId] = useState<number | null>(initialRepositoryId ?? null);
  const search = useSearch(searchRepositories, provider === 'GITHUB' && selectedRepositoryId === null);
  const { query } = search;
  const { value: workspaces } = useLoaded(() => window.bridge.listWorkspaces());
  // The search knows a workspace by the repository it was made from; one that is followed through a personal fork is watched just as well.
  const watchedIn = (id: number) => workspaces?.find(each => each.hostingServer.provider === 'GITHUB' && each.monitoredRepositoryId === id)?.id ?? null;
  // What is watched already goes last, and leads to its workspace.
  const repos = (search.found ?? []).map(repo => ({ ...repo, workspaceId: repo.existingWorkspaceId ?? watchedIn(repo.id),
    about: [repo.description, unusualBranch(repo.defaultBranch)].filter(Boolean).join(' · ') }))
    .toSorted((left, right) => Number(left.workspaceId !== null) - Number(right.workspaceId !== null));
  const [topology, setTopology] = useState<WatchRepositoryTopology>();
  const [preview, setPreview] = useState<WatchRepositoryPreviewDto | null>(null);
  const [previewLoading, setPreviewLoading] = useState(initialRepositoryId !== undefined);
  /** Why the routing could not be checked. */
  const [unread, setUnread] = useState<string | null>(null);
  const { busy: adding, error, setError, run } = useAsyncAction();
  const inputRef = useRef<HTMLInputElement>(null);
  const previewCache = useRef(new Map<string, Promise<WatchRepositoryPreviewDto>>());
  const selectedRepositoryName = repos.find(repo => repo.id === selectedRepositoryId)?.fullName;

  const loadPreview = useCallback((repositoryId: number, mode?: WatchRepositoryTopology) => {
    const cache = previewCache.current;
    const key = `${repositoryId}:${mode ?? 'recommended'}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const request = window.bridge.previewWatch(repositoryId, mode)
      .then(result => {
        if (cache.get(key) === request) cache.set(`${repositoryId}:${result.topology}`, request);
        return result;
      })
      .catch(error => {
        if (cache.get(key) === request) cache.delete(key);
        throw error;
      });
    cache.set(key, request);
    return request;
  }, []);

  // Each choice of a repository or a workflow asks anew; answers to an older one are dropped.
  const newest = useRef(0);
  const readPreview = useCallback(async () => {
    if (selectedRepositoryId === null) return;
    const mine = ++newest.current;
    setPreviewLoading(true);
    try {
      const result = await loadPreview(selectedRepositoryId, topology);
      if (mine === newest.current) { setPreview(result); setUnread(null); }
    }
    catch (failure) { if (mine === newest.current) setUnread(errorMessage(failure)); }
    finally { if (mine === newest.current) setPreviewLoading(false); }
  }, [selectedRepositoryId, topology, loadPreview]);
  useEffect(() => {
    void readPreview();
    return () => { newest.current += 1; };
  }, [readPreview]);

  const dialog = useModalDialog();

  const choose = (repositoryId: number | null) => {
    setSelectedRepositoryId(repositoryId);
    setTopology(undefined);
    setPreviewLoading(repositoryId !== null);
    setPreview(null);
    setUnread(null);
    setError(null);
  };

  const add = (command: WatchRepositoryCommand) => run(async () => {
    try {
      const workspace = await window.bridge.watchRepository(command);
      onAdded(workspace);
      onClose();
    }
    catch (failure) {
      setError(errorMessage(failure));
      // It may have failed because the routing is another by now.
      previewCache.current.clear();
      try { setPreview(await loadPreview(command.selectedRepositoryId, command.topology)); }
      catch { /* Why it could not be watched says more. */ }
    }
  });

  const open = (workspaceId: string) => { onClose(); onOpenWorkspace(workspaceId); };

  const back = () => {
    // Opened for this one, there is no search behind it.
    if (initialRepositoryId !== undefined) { onClose(); return; }
    choose(null);
    window.setTimeout(() => inputRef.current?.focus());
  };

  return (
    <dialog ref={dialog} data-soft="dialog" className="modal" onCancel={event => { event.preventDefault(); if (!adding) { if (selectedRepositoryId !== null) back(); else onClose(); } }} role="dialog" aria-modal="true" aria-label="Watch a repository">
        <div className="modal__header">
          <h2 className="modal__title">Watch a repository</h2>
          {selectedRepositoryId !== null && initialRepositoryId === undefined && preview === null &&
            <Button variant="ghost" size="sm" disabled={adding} onClick={back} type="button"><ChevronLeft aria-hidden="true" />Search</Button>}
          {selectedRepositoryId === null && <Segmented label="Repository provider" value={provider} onChange={setProvider}
            options={[{ value: 'GITHUB', label: 'GitHub' }, { value: 'GITLAB', label: 'GitLab' }]} />}
          <Button variant="ghost" size="icon-sm" className="modal__close" aria-label="Close" disabled={adding} onClick={onClose} type="button">
            <X aria-hidden="true" />
          </Button>
        </div>
        {provider === 'GITLAB' && <GitLabWorkspaceSetup initialWorkspace={initialWorkspace} workspaces={workspaces} onOpenWorkspace={open} onAdded={workspace => { onAdded(workspace); onClose(); }} />}
        {provider === 'GITHUB' && selectedRepositoryId === null && (
          <>
            <div className="modal__search-row">
              <input
                ref={inputRef}
                className="modal__search"
                value={query}
                aria-label="Search GitHub repositories"
                placeholder="Search your GitHub repositories…"
                onChange={event => search.setQuery(event.target.value)}
              />
            </div>
            <div className="modal__list">
              {search.error !== null ? <Failure title="Couldn’t search your repositories" why={search.error} onRetry={search.again} />
                : search.searching ? <Loading className="px-5 py-6 text-center">Searching…</Loading> : repos.map(repo => (
                <Clickable className="modal-repo-row" key={repo.id} onOpen={() => { if (repo.workspaceId === null) choose(repo.id); else open(repo.workspaceId); }}>
                  <RepoAvatar owner={repo.repository.owner} repo={repo.repository.repo} size={28} />
                  <div className="modal-repo-row__text">
                    <div className="modal-repo-row__head">
                      <span className="modal-repo-row__name">{repo.fullName}</span>
                      {repo.visibility !== 'public' && <LockKeyhole size={12} role="img" aria-label="Private" />}
                      {repo.fork && repo.upstream ? (
                        <span className="modal-chip is-fork">⑂ fork of {fullName(repo.upstream)}</span>
                      ) : null}
                    </div>
                    {repo.about !== '' && <div className="modal-repo-row__meta">{repo.about}</div>}
                  </div>
                  {repo.workspaceId === null ? <ChevronRight size={16} aria-hidden="true" /> : <span className="modal-repo-row__watching">Watching</span>}
                </Clickable>
              ))}
              {!search.searching && search.error === null && repos.length === 0 && (
                <div className="modal__empty">
                  {query.trim() === ''
                    ? 'No matching repositories.'
                    : `No repository matches “${query.trim()}”.`}
                </div>
              )}
            </div>
          </>
        )}

        {selectedRepositoryId !== null && (
          <>
            {unread !== null ? <Failure title="Couldn’t check the repository routing" why={unread} line={preview !== null} className="mx-2" onRetry={readPreview} /> : previewLoading && (
              <div className="modal__loading" role="status">
                {selectedRepositoryName && <div className="modal__loading-repo">{selectedRepositoryName}</div>}
                <div className="modal__progress">
                  <Spinner size={16} />
                  <span>Checking repository routing…</span>
                </div>
              </div>
            )}
            {preview && (
              <WatchRepositoryConfirmation
                preview={preview}
                topology={topology ?? preview.topology}
                ready={!previewLoading && (topology === undefined || topology === preview.topology)}
                onTopologyChange={mode => {
                  setTopology(mode);
                  setPreviewLoading(true);
                  setUnread(null);
                  setError(null);
                }}
                adding={adding}
                error={error}
                onBack={back}
                onWatch={command => { void add(command); }}
                onOpenWorkspace={open}
              />
            )}
          </>
        )}
    </dialog>
  );
}
