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
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createFixtureRoot } from './reactFixture';
import { workspaceFixture } from '../workspaces/fixtures/workspace';
import AddRepoModal from '../AddRepoModal';
import '../index.css';
import AgentReviewTab from '../pulls/agent-review/AgentReviewTab';
import type { PullRequestDetailDto, RepositorySearchResultDto, WatchRepositoryCommand, WatchRepositoryPreviewDto, WatchRepositoryTopology, WorkspaceDto } from '../types';
import { assert, settle, until, element as requiredElement } from './harness';
import { PREVIEW_CATALOG } from '../agents/fixtures/previewBridge';

const repository = { owner: 'octocat', repo: 'project' };
const result: RepositorySearchResultDto = {
  id: 1, repository, fullName: 'octocat/project', description: null, visibility: 'public',
  fork: false, defaultBranch: 'main', upstream: null, existingWorkspaceId: null,
};
const preview: WatchRepositoryPreviewDto = {
  selectedRepositoryId: 1, selectedRepository: repository, visibility: 'public', topology: 'DIRECT',
  recommendedTopology: 'DIRECT', forkModeAvailable: false,
  upstreamRepositoryId: null, upstreamRepository: null, monitoredRepositoryId: 1, monitoredRepository: repository,
  defaultBranch: 'main', developmentBase: 'origin/main', pushRemote: 'origin', pushRepository: repository,
  pushWritable: true, forkRequired: false, pullRequestBase: repository, fingerprint: 'routing', existingWorkspaceId: null,
};
const workspace = workspaceFixture({
  id: 'workspace', name: 'project', selectedRepositoryId: 1, selectedOwner: 'octocat',
  monitoredRepositoryId: 1, monitoredOwner: 'octocat', hostingServer: { provider: 'GITHUB', webBaseUrl: 'https://github.com', apiBaseUrl: 'https://api.github.com' }, localRepositoryPath: '/managed/project',
});

export async function run(): Promise<string[]> {
  const otherRepository = { owner: 'octocat', repo: 'other' };
  const otherResult = { ...result, id: 2, repository: otherRepository, fullName: 'octocat/other' };
  const otherPreview = { ...preview, selectedRepositoryId: 2, selectedRepository: otherRepository,
    monitoredRepositoryId: 2, monitoredRepository: otherRepository, pushRepository: otherRepository,
    pullRequestBase: otherRepository, fingerprint: 'other-routing' };
  const search = Promise.withResolvers<RepositorySearchResultDto[]>();
  let pendingPreview = Promise.withResolvers<WatchRepositoryPreviewDto>();
  const pendingWatch = Promise.withResolvers<WorkspaceDto>();
  const commands: WatchRepositoryCommand[] = [];
  const added: WorkspaceDto[] = [];
  let previews = 0;
  let closes = 0;
  Object.defineProperty(window, 'bridge', { configurable: true, value: {
    searchRepositories: () => search.promise,
    previewWatch: (id: number) => { previews++; return id === 2 ? Promise.resolve(otherPreview) : pendingPreview.promise; },
    watchRepository: (command: WatchRepositoryCommand) => { commands.push(command); return pendingWatch.promise; },
    listWorkspaces: async () => [],
  } satisfies Partial<Window['bridge']> });
  const { host, root, dispose: disposeRoot } = createFixtureRoot();
  const render = () => flushSync(() => root.render(<AddRepoModal
    onAdded={value => added.push(value)}
    onOpenWorkspace={() => { throw new Error('New watches must not open an existing workspace'); }}
    onClose={() => { closes++; root.render(null); }}
  />));
  const click = async (selector: string) => {
    const element = requiredElement<HTMLElement>(selector, host, `Missing ${selector}`);
    element.click();
    await settle();
  };
  const escape = async () => {
    host.querySelector('dialog')?.dispatchEvent(new Event('cancel', { bubbles: false, cancelable: true }));
    await settle();
  };
  try {
    render();
    await click('dialog.modal');
    assert(closes === 0 && host.textContent?.includes('Searching…'), 'Background clicks must preserve a pending search');
    assert(document.activeElement === host.querySelector('.modal__search'), 'The caret starts in the search, past the choice of provider');
    assert(host.querySelector('[aria-label="Repository provider"] [aria-checked="true"]')?.textContent === 'GitHub',
      'The repository search must show its active provider');
    search.resolve([result, otherResult]);
    for (let i = 0; i < 30 && !host.querySelector('.modal-repo-row'); i++) await settle();
    await click('.modal-repo-row');
    await click('dialog.modal');
    assert(closes === 0 && previews === 1, 'Background clicks must not close or restart the selected preview');
    assert(host.querySelector('[role="status"]')?.textContent?.includes('octocat/project'), 'Pending preview must name the selected repository');
    pendingPreview.resolve(preview);
    await settle();
    await click('dialog.modal');
    assert(host.querySelector('.modal-preview__confirm') !== null && commands.length === 0, 'Background clicks must preserve confirmation without starting Watch');
    const returnActions = Array.from(host.querySelectorAll('dialog button')).filter(button => /Back|Search/.test(button.textContent ?? ''));
    assert(returnActions.length === 1 && returnActions[0].textContent === 'Back', 'The preview must have a single route back to search');
    requiredElement('.modal-preview__confirm', host).focus();
    await click('.modal-preview__confirm');
    await click('.modal-preview__confirm');
    await click('dialog.modal');
    await click('.modal__close');
    await escape();
    assert(closes === 0 && Number(commands.length) === 1, 'An active Watch must stay open without duplicate commands');
    assert(requiredElement<HTMLButtonElement>('.modal-preview__confirm', host).ariaBusy === 'true' && document.activeElement === host.querySelector('.modal-preview__confirm'),
      'An active Watch must show its progress on the button, which keeps the keyboard');
    pendingWatch.resolve(workspace);
    await settle();
    assert(added.length === 1 && added[0] === workspace && Number(closes) === 1, 'Success must publish the saved workspace and close once');

    pendingPreview = Promise.withResolvers<WatchRepositoryPreviewDto>();
    render();
    for (let i = 0; i < 30 && !host.querySelector('.modal-repo-row'); i++) await settle();
    await click('.modal-repo-row');
    assert(Number(previews) === 2, 'Reopening the dialog must start with fresh routing');
    await escape();
    pendingPreview.resolve(preview);
    await settle();
    assert(host.querySelector('.modal__search') !== null && host.querySelector('.modal-preview') === null, 'Escape must return to search and ignore the late preview');
    await click('.modal-repo-row');
    assert(Number(previews) === 2 && host.querySelector('.modal-preview__name')?.textContent === result.fullName,
      'Reselecting a repository must reuse its completed preview');
    await escape();
    await click('.modal-repo-row:nth-child(2)');
    assert(Number(previews) === 3 && host.querySelector('.modal-preview__name')?.textContent === otherResult.fullName,
      'Each repository must have its own cached routing');
    await escape();
    await click('.modal-repo-row');
    assert(Number(previews) === 3 && host.querySelector('.modal-preview__name')?.textContent === result.fullName,
      'Returning to the first repository must restore its own cached routing');
    await click('.modal__close');
    assert(Number(closes) === 2 && host.childElementCount === 0, 'Explicit Close must still dismiss the modal');
    let failLookup = true;
    let watched = 0;
    Object.defineProperty(window, 'bridge', { configurable: true, value: {
      searchRepositories: async (query: string) => {
        assert(query === result.fullName, 'Watch must look up the current PR repository');
        if (failLookup) throw new Error('Repository access unavailable');
        return [result];
      },
      previewWatch: async (id: number) => {
        assert(id === result.id, 'Watch must preview the exact repository');
        return preview;
      },
      watchRepository: async (command: WatchRepositoryCommand) => {
        assert(command.selectedRepositoryId === result.id && command.previewFingerprint === preview.fingerprint,
          'Watch must use the confirmed routing');
        watched++;
        return workspace;
      },
      listWorkspaces: async () => [],
      // Start review offers the PR's commits.
      fetchPrDiffCommits: async () => [],
      getModelSettings: async () => PREVIEW_CATALOG,
    } satisfies Partial<Window['bridge']> });
    const detail: PullRequestDetailDto = {
      id: 1, repo: result.fullName, number: 2, title: 'Update project', htmlUrl: null, state: 'open', draft: false,
      mergeable: null, mergeableState: null, author: 'octocat', authorAvatarUrl: null, createdAt: null, updatedAt: null,
      mergedAt: null, baseRef: 'main', headRef: 'feature', headSha: 'head', body: null, labels: [], assignees: [], milestone: null,
      reviewers: [], additions: 1, deletions: 0, changedFiles: 1, approvalCount: 0, ciStatus: 'NONE',
      recentActivity: [], checkRuns: [], unavailableSections: [], viewerCanWrite: true,
    };
    const Review = () => {
      const [workspaceId, setWorkspaceId] = useState<string>();
      return <AgentReviewTab detail={detail} workspaceId={workspaceId} viewer={null} review={null}
        onReviewChange={() => {}} onNavigateToChanges={() => {}} focusFindingId={null}
        onRepositoryWatched={() => setWorkspaceId(workspace.id)} />;
    };
    flushSync(() => root.render(<Review />));
    assert(host.querySelector('.sm-unwatched')?.textContent?.includes(`Watch ${result.fullName} to learn from this pull request, write briefs and run reviews here.`) === true,
      'An unwatched repository must say what watching it gives');
    await click('.sm-unwatched .sm-btn');
    assert(host.querySelector('[role="alert"]')?.textContent === 'Repository access unavailable', 'Lookup failures must be visible');
    failLookup = false;
    const openPreview = async () => {
      await click('.sm-unwatched .sm-btn');
      await until(() => host.querySelector('.modal-preview__confirm') !== null, 'Watch must show the routing after looking up the repository');
      assert(watched === 0, 'Watch must require confirmation before writing');
    };
    await openPreview();
    await click('.modal__close');
    assert(watched === 0 && host.querySelector('.modal') === null, 'Cancelling must not watch the repository');
    await openPreview();
    await click('.modal-preview__confirm');
    assert(Number(watched) === 1 && host.querySelector('[title="Ask an agent to review"]') !== null && host.querySelector('.modal') === null,
      'Watching must refresh the review context and close confirmation');

    let offline = true;
    Object.defineProperty(window, 'bridge', { configurable: true, value: {
      searchRepositories: async () => { if (offline) throw new Error('GitHub is offline'); return [result]; },
      previewWatch: async () => { if (offline) throw new Error('GitHub is offline'); return preview; },
      listWorkspaces: async () => [],
    } satisfies Partial<Window['bridge']> });
    render();
    await until(() => host.querySelector('.slate-state') !== null, 'A failed search says so');
    assert(host.querySelector('.slate-state')?.textContent === 'Couldn’t search your repositoriesGitHub is offlineTry again' && !host.textContent?.includes('No matching repositories'),
      `A failed search never says there are none: ${host.querySelector('.modal__list')?.textContent}`);
    offline = false;
    await click('.slate-state button');
    await until(() => host.querySelector('.modal-repo-row') !== null, 'Try again finds the repositories');
    offline = true;
    await click('.modal-repo-row');
    assert(host.querySelector('.slate-state')?.textContent === 'Couldn’t check the repository routingGitHub is offlineTry again' && host.querySelector('.modal__loading') === null,
      'Routing that could not be read says so');
    offline = false;
    await click('.slate-state button');
    assert(host.querySelector('.modal-preview__confirm') !== null && host.querySelector('.slate-state') === null, 'Try again reads the routing');
    return ['background clicks preserve progress', 'explicit cancellation discards a late preview', 'preview caches belong to each repository and dialog',
      'watch from review confirms and refreshes', 'a failed search or routing says why and tries again'];
  }
  finally { disposeRoot(); }
}


/** What each repository says about itself, and where one that is watched leads. */
export async function runWatched(): Promise<string[]> {
  const found = (id: number, name: string, more: Partial<RepositorySearchResultDto> = {}): RepositorySearchResultDto =>
    ({ ...result, id, repository: { owner: 'octocat', repo: name }, fullName: `octocat/${name}`, ...more });
  const gitlab = { provider: 'GITLAB' as const, webBaseUrl: 'https://gitlab.com', apiBaseUrl: 'https://gitlab.com/api/v4' };
  const project = (id: number, name: string, defaultBranch: string) =>
    ({ id, instanceId: 1, remoteId: `${id + 100}`, fullPath: `group/${name}`, webUrl: `https://gitlab.com/group/${name}`, httpCloneUrl: '', sshCloneUrl: null as string | null, defaultBranch });
  const opened: string[] = [];
  Object.defineProperty(window, 'bridge', { configurable: true, value: {
    searchRepositories: async () => [found(1, 'own', { existingWorkspaceId: 'own', description: 'Reads tables' }), found(2, 'followed'),
      found(3, 'other', { description: 'Writes tables', defaultBranch: 'develop', visibility: 'private' }), found(4, 'bare', { defaultBranch: 'master' })],
    // A personal fork of it is what the workspace was made from.
    listWorkspaces: async () => [{ ...workspace, id: 'forked', selectedRepositoryId: 9, monitoredRepositoryId: 2 }, { ...workspace, id: 'gitlab', hostingServer: gitlab, selectedRepositoryId: 105, monitoredRepositoryId: 105 }],
    listHostingAccounts: async () => [{ account: { id: 1, instanceId: 1, remoteId: '7', login: 'octocat' }, instance: { ...gitlab, id: 1 }, connected: true, permissions: null as null }],
    searchHostingRepositories: async () => [project(5, 'watched', 'main'), project(6, 'new', 'trunk')],
    createHostingWorkspace: async () => { throw new Error('What is watched is not made again'); },
  } satisfies Partial<Window['bridge']> });
  const { host, root, dispose: disposeRoot } = createFixtureRoot();
  const rows = () => [...host.querySelectorAll<HTMLElement>('.modal-repo-row')];
  const says = () => rows().map(row => [...row.querySelectorAll('.modal-repo-row__name, svg[aria-label], .modal-repo-row__meta, .modal-repo-row__pill, .modal-repo-row__watching')]
    .map(part => part.ariaLabel ?? part.textContent).join(', ')).join(' | ');
  const press = async (row: HTMLElement) => { row.click(); await settle(); };
  const show = (provider: 'GITHUB' | 'GITLAB') => flushSync(() => root.render(<AddRepoModal key={provider} defaultProvider={provider} onAdded={() => {}}
    onOpenWorkspace={id => { opened.push(id); }} onClose={() => { root.render(null); }} />));
  try {
    show('GITHUB');
    await until(() => rows().length === 4 && host.querySelectorAll('.modal-repo-row__watching').length === 2, 'The repositories are found');
    assert(says() === 'octocat/other, Private, Writes tables · branch develop | octocat/bare | octocat/own, Reads tables, Watching | octocat/followed, Watching',
      `What is watched goes last, and each says only what tells it apart: ${says()}`);
    await press(rows()[3]);
    assert(opened.join() === 'forked' && host.childElementCount === 0, `A watched one opens its workspace, and the dialog is gone: ${opened.join()}`);
    show('GITLAB');
    await until(() => rows().length === 2 && host.querySelector('.modal-repo-row__watching') !== null, 'The projects are found');
    assert(says() === 'group/new, branch trunk, Watch | group/watched, Watching', `A project of GitLab does the same: ${says()}`);
    await press(rows()[1]);
    assert(opened.join() === 'forked,gitlab' && host.childElementCount === 0, `and opens too: ${opened.join()}`);
    return ['a watched repository goes last, says so and opens its workspace'];
  }
  finally { disposeRoot(); }
}

export async function runStrategies(): Promise<string[]> {
  const upstream = { owner: 'company', repo: 'private-project' };
  const direct: WatchRepositoryPreviewDto = { ...preview, selectedRepository: upstream, monitoredRepository: upstream,
    pushRepository: upstream, pullRequestBase: upstream, visibility: 'private', forkModeAvailable: true,
    pushWritable: false, fingerprint: 'direct-routing' };
  const fork: WatchRepositoryPreviewDto = { ...direct, topology: 'FORK', pushRepository: { owner: 'octocat', repo: 'private-project' },
    upstreamRepository: upstream, upstreamRepositoryId: 1, developmentBase: 'upstream/main', forkRequired: true, fingerprint: 'fork-routing' };
  const pending: ReturnType<typeof Promise.withResolvers<WatchRepositoryPreviewDto>>[] = [];
  const commands: WatchRepositoryCommand[] = [];
  const requests: (WatchRepositoryTopology | undefined)[] = [];
  let failWatch = true;
  Object.defineProperty(window, 'bridge', { configurable: true, value: {
    previewWatch: async (_id: number, topology?: WatchRepositoryTopology) => {
      requests.push(topology);
      if (topology !== 'FORK') return direct;
      const request = Promise.withResolvers<WatchRepositoryPreviewDto>();
      pending.push(request);
      return request.promise;
    },
    listWorkspaces: async () => [],
    watchRepository: async (command: WatchRepositoryCommand) => {
      commands.push(command);
      if (failWatch) throw new Error('Forking is disabled');
      return workspace;
    },
  } satisfies Partial<Window['bridge']> });
  const { host, root, dispose: disposeRoot } = createFixtureRoot();
  const click = async (selector: string) => {
    const element = requiredElement<HTMLElement>(selector, host, `Missing ${selector}`);
    element.click();
    await settle();
  };
  const confirm = () => host.querySelector<HTMLButtonElement>('.modal-preview__confirm');
  try {
    flushSync(() => root.render(<AddRepoModal initialRepositoryId={1} onAdded={() => {}} onOpenWorkspace={() => {}} onClose={() => {}} />));
    await settle();
    assert(host.querySelector<HTMLInputElement>('input[value="DIRECT"]')?.checked, 'A private repository must display the recommended direct workflow');
    assert(host.textContent?.includes('do not have write access') && host.textContent.includes('still clone and follow'), 'Direct mode must explain missing write access');
    assert(!confirm()?.disabled && commands.length === 0, 'Read-only repositories can be followed after confirmation');

    await click('input[value="FORK"]');
    assert(confirm()?.disabled && host.querySelector('.modal-routing') === null, 'Stale routing cannot be confirmed while switching');
    await click('input[value="DIRECT"]');
    assert(!confirm()?.disabled && requests.join(',') === ',FORK', 'The initial recommendation must also cache its explicit mode');
    await click('input[value="FORK"]');
    assert(pending.length === 1 && requests.join(',') === ',FORK', 'Switching back to a pending mode must reuse its request');
    pending[0].reject(new Error('Preview unavailable'));
    await settle();
    assert(host.textContent?.includes('Preview unavailable') && confirm()?.disabled, 'A failed mode preview must not allow confirming the old routing');
    await click('input[value="DIRECT"]');
    assert(!confirm()?.disabled && !host.textContent?.includes('Preview unavailable'), 'Switching back must recover from a preview failure');

    await click('input[value="FORK"]');
    assert(requests.join(',') === ',FORK,FORK', 'A failed preview must be retried');
    await click('input[value="DIRECT"]');
    pending[1].resolve(fork);
    await settle();
    assert(host.querySelector<HTMLInputElement>('input[value="DIRECT"]')?.checked && host.textContent?.includes('origin/main'), 'Late fork responses must not replace direct mode');
    for (let i = 0; i < 3; i++) {
      await click('input[value="FORK"]');
      assert(!confirm()?.disabled && host.textContent?.includes('upstream/main'), 'A completed fork preview must be reusable after switching away');
      assert(!host.textContent?.includes('Checking repository routing'), 'Cached routing must not wait on another lookup');
      await click('input[value="DIRECT"]');
    }
    await click('input[value="FORK"]');
    assert(requests.join(',') === ',FORK,FORK', 'Repeated switches must not recompute successful previews');
    assert(confirm()?.textContent === 'Create fork and watch' && commands.length === 0, 'Choosing fork mode must not create a fork');
    await click('.modal-preview__confirm');
    assert(commands[0].topology === 'FORK' && commands[0].previewFingerprint === 'fork-routing' && commands[0].allowForkCreation,
      'Fork creation must use explicit consent for the chosen routing');
    assert(requests.join(',') === ',FORK,FORK,FORK', 'Watch failures must refresh the chosen workflow rather than reuse its cached preview');
    pending[2].resolve({ ...fork, forkRequired: false, pushWritable: true, fingerprint: 'refreshed-fork-routing' });
    await settle();
    await click('input[value="DIRECT"]');
    assert(requests.at(-1) === 'DIRECT', 'A watch failure must invalidate the other cached mode too');
    await click('input[value="FORK"]');
    assert(confirm()?.textContent === 'Watch repository' && requests.at(-1) === 'DIRECT', 'Switching back must reuse refreshed routing and fork consent');
    failWatch = false;
    await click('.modal-preview__confirm');
    assert(commands[1].previewFingerprint === 'refreshed-fork-routing' && !commands[1].allowForkCreation,
      'A refreshed fork preview must submit its new fingerprint and consent');
    await click('input[value="DIRECT"]');
    await click('.modal-preview__confirm');
    assert(commands[2].topology === 'DIRECT' && commands[2].previewFingerprint === 'direct-routing' && !commands[2].allowForkCreation,
      'Direct clone must never consent to creating a fork');
    return ['workflow switching reuses pending and completed previews', 'workflow switching ignores stale previews', 'workflow errors recover without changing consent'];
  }
  finally { disposeRoot(); }
}
