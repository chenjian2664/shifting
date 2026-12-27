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
import { Failure, Loading } from '@shifting/ui/slate';
import { relativeTime } from '@shifting/ui/relativeTime';
import { Lock, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import AddRepoModal from '../AddRepoModal';
import { keptOn } from '../clientWindow';
import { errorMessage } from '../errorMessage';
import RepoAvatar from '../RepoAvatar';
import { SaveButton, SettingsCard, SettingsRow, Toggle } from '../settings/primitives';
import { useInOrder, useLoaded } from '../settings/saves';
import { Unread } from '../settings/Unread';
import type { HostingConnectionDto, HostingRepositoryDto, RepositorySearchResultDto, WorkspaceDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { useSearch } from '../useSearch';
import UnwatchWorkspaceDialog from '../workspaces/UnwatchWorkspaceDialog';

/** How many a host asks for, and how many of them show before anything is typed. */
const ASKED = 30, SHOWN = 10;
const POLL_MS = 1500;
/** How long a copy may take before the row offers another try. */
const SLOW_COPY_MS = 60_000;

type Repository = {
  key: string; owner: string; repo: string; about: string; secret: boolean; github: boolean;
  /** Whether the workspace follows it, or works in it as a fork of what it follows. */
  follows: (workspace: WorkspaceDto) => boolean;
  /** Turns it on; one the user has a choice about answers with its id, to be asked. */
  watch: () => Promise<WorkspaceDto | number>;
};
/** What one host answered, or why it could not. */
type Answer = { host: string; found: Repository[]; error: string | null };

const nameOf = ({ owner, repo }: Repository) => `${owner}/${repo}`;
const says = (...parts: (string | null | false)[]) => parts.filter(part => part !== null && part !== false && part !== '').join(' · ');

function onGitHub({ id, repository: { owner, repo }, visibility, fork, description, pushedAt }: RepositorySearchResultDto): Repository {
  return {
    key: `github/${id}`, owner, repo, secret: visibility !== 'public', github: true, about: says(fork && 'Fork', description, relativeTime(pushedAt)),
    follows: ({ hostingServer, selectedRepositoryId, monitoredRepositoryId }) => hostingServer.webBaseUrl === 'https://github.com'
      && [selectedRepositoryId, monitoredRepositoryId].includes(id),
    watch: async () => {
      // A fork can follow itself or what it was made from, and one that is still to be made is written to GitHub.
      if (fork) return id;
      const preview = await window.bridge.previewWatch(id);
      return preview.forkRequired ? id
        : window.bridge.watchRepository({ selectedRepositoryId: id, topology: preview.topology, previewFingerprint: preview.fingerprint, allowForkCreation: false });
    },
  };
}

function onGitLab({ account, instance }: HostingConnectionDto, { id, remoteId, fullPath, defaultBranch }: HostingRepositoryDto): Repository {
  const slash = fullPath.lastIndexOf('/');
  return {
    key: `gitlab/${instance.id}/${remoteId}`, owner: fullPath.slice(0, slash), repo: fullPath.slice(slash + 1), secret: false, github: false, about: 'GitLab',
    follows: ({ hostingServer, selectedRepositoryId }) => hostingServer.webBaseUrl === instance.webBaseUrl && String(selectedRepositoryId) === remoteId,
    watch: async () => {
      if (defaultBranch === null) throw new Error('It has no default branch yet.');
      return window.bridge.createHostingWorkspace(account.id, id);
    },
  };
}

/** One that is watched already, which no search has to find; what one found of it says more. */
function ofWorkspace(workspace: WorkspaceDto, found: Repository | undefined): Repository {
  const github = workspace.hostingServer.provider === 'GITHUB';
  return {
    key: workspace.id, owner: workspace.monitoredOwner, repo: workspace.monitoredRepo, github, secret: found?.secret ?? false, about: found?.about ?? (github ? '' : 'GitLab'),
    follows: ({ id }) => id === workspace.id,
    watch: async () => {
      if (github) {
        const { selectedRepositoryId, topology } = workspace;
        const { fingerprint } = await window.bridge.previewWatch(selectedRepositoryId, topology);
        return window.bridge.watchRepository({ selectedRepositoryId, topology, previewFingerprint: fingerprint, allowForkCreation: false });
      }
      const binding = await window.bridge.getWorkspaceHosting(workspace.id);
      if (binding === null) throw new Error('Its GitLab account is gone.');
      return window.bridge.createHostingWorkspace(binding.accountId, binding.selectedRepositoryId);
    },
  };
}

/** Which repositories Shifting follows. Each switch acts at once, and what it starts goes on after the page. */
export default function RepositoriesStep({ shown, signIns, onAny, onBusy }: {
  shown: boolean;
  /** Counts the sign-ins, as each one brings repositories. */
  signIns: number;
  /** Whether any is on. */
  onAny: (any: boolean) => void;
  /** A switch is on its way, as opposed to a copy. */
  onBusy: (busy: boolean) => void;
}) {
  const hosts = useLoaded(async () => {
    const [github, accounts] = await Promise.all([window.bridge.hasPat(), window.bridge.listHostingAccounts()]);
    return { github, gitlab: accounts.filter(({ connected, instance }) => connected && instance.provider === 'GITLAB') };
  }, signIns);
  const { value: watched, receive, error: unread, read } = useLoaded(() => window.bridge.listWorkspaces());
  const now = useRef(watched);
  now.current = watched;
  /** The ones from before this page, which ask before they go. */
  const before = useRef<ReadonlySet<string> | null>(null);
  if (watched !== null) before.current ??= new Set(watched.map(({ id }) => id));
  const gone = useRef<WorkspaceDto[]>([]);
  /** When a copy was first seen on its way. */
  const since = useRef(new Map<string, number>());
  const changes = useRef(0);
  const keep = (next: WorkspaceDto[]) => { changes.current++; now.current = next; receive(next); };
  const put = (workspace: WorkspaceDto) => keep([...(now.current ?? []).filter(({ id }) => id !== workspace.id), workspace]);

  // The newest ones stay at hand: they are asked for once in each setup, and matched at once while a host still looks.
  const newest = useRef<Repository[]>([]);
  const { github = false, gitlab } = hosts.value ?? {};
  const find = useMemo(() => {
    let first: Promise<Answer[]> | null = null;
    const answer = (host: string, asked: Promise<Repository[]>) => asked.then((found): Answer => ({ host, found, error: null }), (failure: unknown): Answer => ({ host, found: [], error: errorMessage(failure) }));
    const ask = (words: string) => Promise.all([
      ...github ? [answer('GitHub', window.bridge.searchRepositories(words, ASKED).then(rows => rows.map(onGitHub)))] : [],
      ...(gitlab ?? []).map(account => answer(gitlab?.length === 1 ? 'GitLab' : account.instance.webBaseUrl,
        window.bridge.searchHostingRepositories(account.account.id, words, ASKED).then(rows => rows.map(row => onGitLab(account, row))))),
    ]);
    return (typed: string): Promise<Answer[]> => {
      const words = typed.trim();
      if (words !== '') return ask(words);
      return first ??= ask('').then(answers => {
        newest.current = answers.flatMap(({ found }) => found);
        if (answers.some(({ error }) => error !== null)) first = null;
        return answers;
      });
    };
  }, [github, gitlab]);
  const search = useSearch(find, shown && hosts.value !== null);
  const words = search.query.trim().toLowerCase();

  // What is on when the page or its words change stands on top; one switched since keeps its place under the hand.
  const [top, setTop] = useState<WorkspaceDto[]>([]);
  const known = watched !== null;
  useEffect(() => { if (known) setTop(now.current ?? []); }, [known, shown, signIns]);
  const type = (query: string) => { search.setQuery(query); setTop(now.current ?? []); };

  const any = watched !== null && watched.length > 0;
  useEffect(() => { onAny(any); }, [any, onAny]);

  const copying = watched?.filter(({ lastCodeSyncAt }) => lastCodeSyncAt === null) ?? [];
  for (const { id } of copying) if (!since.current.has(id)) since.current.set(id, Date.now());
  useEffect(() => {
    if (!shown || copying.length === 0) return;
    const at = changes.current;
    const timer = window.setTimeout(() => {
      // One switched meanwhile is known better here. A read that fails is asked again, as the same list draws again.
      void window.bridge.listWorkspaces().catch(() => now.current).then(rows => { if (at === changes.current && rows) receive([...rows]); });
    }, POLL_MS);
    return () => window.clearTimeout(timer);
  }, [shown, watched]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each answer

  const [moving, setMoving] = useState(0);
  useEffect(() => { onBusy(moving > 0); }, [moving, onBusy]);
  const move = async <T,>(work: () => Promise<T>) => { setMoving(count => count + 1); try { return await work(); } finally { setMoving(count => count - 1); } };
  const [asking, setAsking] = useState<number | null>(null);
  const [leaving, setLeaving] = useState<WorkspaceDto | null>(null);
  const unwatching = useAsyncAction();
  const unwatch = async (workspace: WorkspaceDto) => {
    await window.bridge.removeWorkspace(workspace.id);
    gone.current.push(workspace);
    keep((now.current ?? []).filter(({ id }) => id !== workspace.id));
  };
  const change = (repository: Repository, on: boolean) => move(async () => {
    const workspace = now.current?.find(repository.follows);
    if (on === (workspace !== undefined)) return null;
    if (workspace !== undefined) return unwatch(workspace);
    const watching = await repository.watch();
    if (typeof watching !== 'number') return put(watching);
    setAsking(watching);
    return null;
  });

  const found = (search.found ?? []).flatMap(answer => words === '' ? answer.found.slice(0, SHOWN) : answer.found);
  const matches = (repository: Repository) => nameOf(repository).toLowerCase().includes(words);
  // Until there is an answer, what it will not bring back is left out; the answer itself may know a repository by other words.
  const candidates = [...words === '' ? [] : newest.current.filter(matches), ...search.searching ? found.filter(matches) : found];
  const rows = [
    ...top.filter(workspace => words === '' || before.current?.has(workspace.id) !== true || `${workspace.monitoredOwner}/${workspace.monitoredRepo}`.toLowerCase().includes(words))
      .map(workspace => ofWorkspace(workspace, candidates.find(({ follows }) => follows(workspace)))),
    ...candidates.filter(({ key, follows }, at) => !top.some(follows) && candidates.findIndex(other => other.key === key) === at),
  ];
  const failed = (search.found ?? []).filter(({ error }) => error !== null);
  if (hosts.value === null || watched === null) {
    return <SettingsCard><Unread what="your repositories" error={hosts.error ?? unread} read={() => Promise.all([hosts.read(), read()])} /></SettingsCard>;
  }
  return <>
    <label className="setw-search-field"><Search size={16} aria-hidden="true" />
      <input type="search" placeholder="Name, or owner/name" aria-label="Search repositories" autoComplete="off" spellCheck={false} value={search.query} onChange={event => type(event.target.value)} /></label>
    <SettingsCard>
      {failed.map(({ host, error }) => <Failure key={host} line title={`Couldn’t read your ${host} repositories`} why={error} onRetry={search.again} />)}
      {rows.map(repository => {
        const workspace = watched.find(repository.follows);
        return <RepositoryRow key={repository.key} repository={repository} workspace={workspace} left={gone.current.some(repository.follows)}
          slow={workspace !== undefined && Date.now() - (since.current.get(workspace.id) ?? Date.now()) > SLOW_COPY_MS} onChange={on => change(repository, on)}
          onAsk={workspace !== undefined && before.current?.has(workspace.id) ? () => { unwatching.setError(null); setLeaving(workspace); } : undefined}
          onRetry={() => workspace === undefined ? Promise.resolve() : window.bridge.syncWorkspace(workspace.id).then(next => { since.current.set(next.id, Date.now()); put(next); })} />;
      })}
      {search.searching ? search.found === null || rows.length === 0 ? <Loading>{words === '' ? 'Loading your repositories…' : 'Searching…'}</Loading> : null
        : rows.length === 0 && failed.length === 0 && <div className="setw-row-empty" role="status">{words === '' ? 'No repositories yet. Search for one.' : `No repository matches “${search.query.trim()}”.`}</div>}
    </SettingsCard>
    <p className="setup-hint">Newest pushes first. Search finds more.{github && ' Until you turn a private GitHub repository on, Shifting reads only its line in this list.'}</p>
    {asking !== null && <AddRepoModal initialRepositoryId={asking} onAdded={put} onOpenWorkspace={() => { /* it is on already */ }} onClose={() => setAsking(null)} />}
    {leaving !== null && <UnwatchWorkspaceDialog workspace={leaving} pending={unwatching.busy} error={unwatching.error} onCancel={() => setLeaving(null)}
      onConfirm={() => { void unwatching.run(async () => { await move(() => unwatch(leaving)); setLeaving(null); }); }} />}
  </>;
}

function RepositoryRow({ repository, workspace, left, slow, onChange, onAsk, onRetry }: {
  repository: Repository;
  /** What follows it, while it is on. */
  workspace: WorkspaceDto | undefined;
  /** It was on until now, and its copy is still here. */
  left: boolean;
  /** Its copy should have been here by now. */
  slow: boolean;
  onChange: (on: boolean) => Promise<unknown>;
  /** Asks before it goes, where it was there before this setup. */
  onAsk?: () => void;
  onRetry: () => Promise<unknown>;
}) {
  // One switched off right after it was switched on goes once it is there.
  const inOrder = useInOrder();
  const { owner, repo, secret, github, about } = repository;
  const copying = workspace !== undefined && workspace.lastCodeSyncAt === null;
  return <SettingsRow icon={<RepoAvatar owner={owner} repo={repo} size={24} radius={6} github={github} />}
    title={<>{owner}/{repo}{secret && <Lock size={12} role="img" aria-label="Private" className="text-muted-foreground" />}</>}
    subtitle={copying ? slow ? 'Not copied yet' : `Copying to ${keptOn()}…` : workspace === undefined && left ? `Its copy stays on ${keptOn()}.` : about === '' ? undefined : about}>
    {copying && slow && <SaveButton variant="outline" className="setw-btn" unsaved="Not started." onClick={onRetry}>Try again</SaveButton>}
    <Toggle label={`${owner}/${repo}`} on={workspace !== undefined} onChange={on => {
      if (on || onAsk === undefined) return inOrder(() => onChange(on));
      onAsk();
      return undefined;
    }} />
  </SettingsRow>;
}
