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
import { flushSync } from 'react-dom';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { Bridge, CherryPickPreview, CherryPickPullRequestPreviewRequest, CommitRefreshStatusDto, GitCommitDto, GitDiffFileDto, GitWorktreeStatusDto, ModelSettingsDto, PullRequestDto, WorkspaceDto } from '../../types';
import { assert, changeInput, controlTimers, element, press, runScenarios, settle, textButton, until } from '../../fixtures/harness';
import { workspaceFixture } from '../../workspaces/fixtures/workspace';
import { AgentAvailabilityProvider } from '../../agents/availability';
import CommitsTab, { CommitsBrowser } from '../CommitsTab';
import { lineRepos } from '../model';
import '../../css/tokens.css';
import '../../css/commits.css';

const here = workspaceFixture({ id: 'here', name: 'acme/product', monitoredOwner: 'acme', monitoredRepo: 'product', selectedOwner: 'acme',
  selectedRepo: 'product', lastCodeSyncAt: '2026-01-01T00:00:00Z' });
const repo = (id: string, owner: string, name: string): WorkspaceDto => workspaceFixture({ id, name, monitoredOwner: owner, monitoredRepo: id,
  defaultBranch: id === 'oss' ? 'master' : 'main' });
const line = lineRepos(here, {
  links: [],
  related: [
    { workspaceId: 'internal', position: 'UPSTREAM', remote: 'backport-2', unavailableReason: null },
    { workspaceId: 'oss', position: 'UPSTREAM', remote: 'backport-1', unavailableReason: null },
    { workspaceId: 'downstream', position: 'DOWNSTREAM', remote: null, unavailableReason: null },
  ],
  line: [
    { workspaceId: 'oss', parentWorkspaceId: null },
    { workspaceId: 'internal', parentWorkspaceId: 'oss' },
    { workspaceId: 'here', parentWorkspaceId: 'internal' },
    { workspaceId: 'downstream', parentWorkspaceId: 'here' },
  ],
}, [repo('oss', 'upstream', 'oss'), repo('internal', 'acme', 'internal'), repo('downstream', 'acme', 'downstream')]);

const commit = (sha: string, title: string): GitCommitDto => ({
  sha: sha.repeat(40), title, body: '', author: 'Dev', committer: 'Dev', authoredAt: '2026-01-02T00:00:00Z', committedAt: '2026-01-02T00:00:00Z',
});
const pull = (number: number, title: string): PullRequestDto => ({
  id: number, repo: 'upstream/oss', number, title, author: 'alice', htmlUrl: `https://github.com/upstream/oss/pull/${number}`, createdAt: null,
  updatedAt: '2026-01-02T00:00:00Z', mergedAt: '2026-01-02T00:00:00Z', origin: 'OTHER', labels: [], labelColors: null, draft: false, viewedAt: null,
  reviewedAt: null, handledAction: null, requestedReviewers: [], ciStatus: null, additions: 0, deletions: 0, commentCount: 0, state: 'merged',
  mergeable: null, mergeableState: null, headPushedAt: null, headRef: null, baseRef: null, changedFiles: null,
});

const agents = { agents: [{ type: 'DEVELOPMENT', configId: 'codex', model: 'one', effort: null }],
  providers: [{ id: 'codex', label: 'Codex', readiness: 'READY', models: [{ id: 'one', name: 'One' }], capabilities: { permissionPolicies: ['AUTO'] } }] } as unknown as ModelSettingsDto;

function mount(own: Partial<Bridge> = {}, workspace = here, repos = line) {
  const calls = { logs: [] as string[], merged: [] as string[], previews: [] as CherryPickPullRequestPreviewRequest[], backports: [] as unknown[][] };
  Object.defineProperty(window, 'bridge', { configurable: true, value: {
    gitOverview: async () => ({ currentBranch: 'main', branches: ['main'], remotes: [
      { name: 'backport-1', url: 'https://github.com/upstream/oss.git', headBranch: 'master' },
      { name: 'backport-2', url: 'https://github.com/acme/internal.git', headBranch: 'main' }] }),
    gitRemoteBranches: async (_: string, remote: string) => (remote === 'backport-1' ? ['master'] : ['main', 'release-1']),
    gitStatus: async (): Promise<GitWorktreeStatusDto> => ({ branch: 'main', files: [] }),
    gitDiff: async (): Promise<GitDiffFileDto[]> => [],
    gitLog: async (workspaceId: string, source: string, branch: string, _limit: number, remote?: string) => {
      calls.logs.push(`${workspaceId}:${source}:${remote ?? ''}:${branch}`);
      return { commits: [commit(remote === 'backport-1' ? 'a' : 'b', `${remote ?? 'here'} commit`)], refresh: { workspaceId, state: 'IDLE' } };
    },
    getCommitRefreshStatus: async (workspaceId: string) => ({ workspaceId, state: 'IDLE' }),
    listMergedPullRequests: async (workspaceId: string, search: string) => {
      calls.merged.push(`${workspaceId}:${search}`);
      return [pull(28411, 'Fix NPE when a Parquet column is missing'), pull(28398, 'Retry S3 reads')]
        .filter(pr => search === '' || pr.title.toLowerCase().includes(search.toLowerCase()) || String(pr.number) === search);
    },
    previewCherryPickPullRequest: async (request: CherryPickPullRequestPreviewRequest) => {
      calls.previews.push(request);
      throw new Error('Preview stopped by the fixture');
    },
    startBackportChain: async (workspaceId: string, request: unknown) => {
      calls.backports.push([workspaceId, request]);
      return {};
    },
    getModelSettings: async () => agents,
    refreshModelSettings: async () => agents,
    getBackportChains: async (): Promise<[]> => [],
    listCherryPickExecutions: async (): Promise<[]> => [],
    ...own,
  } });
  const { host, root, dispose } = createFixtureRoot();
  flushSync(() => root.render(<AgentAvailabilityProvider><CommitsBrowser workspace={workspace} settings={{ commitsTarget: { remote: 'origin', branch: 'main', overridden: false } }}
    repos={repos} onSourceSelectionChange={() => {}} onOpenPullRequest={() => {}} onOpenSettings={() => {}} /></AgentAvailabilityProvider>));
  /** A repository of the line: beside the cherry-picks it shows, elsewhere the menu of branches has it. */
  const lineRepo = (name: string) => {
    if (host.querySelector('.cmt-line-repos, .cmt-menu-repos') === null) flushSync(() => host.querySelector<HTMLButtonElement>('.cmt-pill')?.click());
    return [...host.querySelectorAll<HTMLButtonElement>('.cmt-line-repo, .cmt-menu-repos > button')].find(item => (item.querySelector('.slate-menu__label') ?? item).textContent === name);
  };
  return { host, calls, lineRepo, dispose };
}

async function cherryPickAPullRequestFromTheLine() {
  const view = mount();
  try {
    await until(() => view.calls.logs.includes('here:WORKSPACE::main'), 'This workspace history loads first');
    assert(view.lineRepo('product')?.getAttribute('aria-current') === 'true', 'This workspace starts selected');
    assert(view.host.querySelector('[aria-label="List"]') !== null, 'A workspace something takes changes from offers its pull requests');
    view.lineRepo('oss')?.click();
    await until(() => view.calls.logs.includes('here:REMOTE:backport-1:master'), 'oss history is read through its line remote on its default branch');
    textButton('Pull requests', view.host).click();
    await until(() => view.calls.merged.includes('oss:') && view.host.textContent?.includes('Retry S3 reads') === true, 'Merged pull requests of oss are listed');
    changeInput(element<HTMLInputElement>('input[aria-label="Search merged pull requests by title, number, or link"]', view.host), 'https://github.com/upstream/oss/pull/28411');
    await until(() => view.calls.merged.includes('oss:28411'), 'A pasted link searches by its number');
    await until(() => !view.host.textContent?.includes('Retry S3 reads'), 'Only the matching pull request stays');
    element<HTMLButtonElement>('.cmt-merged-row', view.host).click();
    await settle();
    assert(view.host.textContent?.includes('#28411 selected') === true, 'The strip names the picked pull request');
    textButton('Cherry-pick', view.host).click();
    await until(() => view.calls.previews.length === 1, 'Cherry-pick previews the pull request');
    const [request] = view.calls.previews;
    assert(JSON.stringify(request) === JSON.stringify({ workspaceId: 'here', sourceRemote: 'backport-1', owner: 'upstream', repo: 'oss', number: 28411, targetBranch: 'main' }),
      `Preview names the source remote, repository and target: ${JSON.stringify(request)}`);
    await until(() => view.host.querySelector('[role="alert"]')?.textContent === 'Preview stopped by the fixture', 'A failed preview is reported in place');
  } finally { view.dispose(); }
}

async function saysWhyADryRunDidNotStart() {
  const view = mount();
  let start = Promise.withResolvers<never>();
  Object.assign(window.bridge, {
    previewCherryPickPullRequest: async (): Promise<CherryPickPreview> => ({ previewId: 'preview', repository: 'acme/product', sourceRemote: 'backport-1', targetRemote: 'origin', targetBranch: 'main',
      localTargetBranch: 'main', sourceBaseSha: 'a'.repeat(40), sourceTipSha: 'b'.repeat(40), targetSha: 'c'.repeat(40), warnings: [], expiresAt: '2026-08-20T10:00:00Z',
      commits: [{ sourceSha: 'b'.repeat(40), title: 'Fix a null column', position: 1, author: 'Dev', committedAt: '2026-01-02T00:00:00Z', conflictFiles: [] } as unknown as CherryPickPreview['commits'][number]] }),
    startCherryPickExecution: () => start.promise,
  });
  try {
    view.lineRepo('oss')?.click();
    await settle();
    textButton('Pull requests', view.host).click();
    await until(() => view.host.querySelector('.cmt-merged-row') !== null, 'Merged pull requests are listed');
    element<HTMLButtonElement>('.cmt-merged-row', view.host).click();
    await settle();
    textButton('Cherry-pick', view.host).click();
    await until(() => view.host.textContent?.includes('Fix a null column') === true, 'What would be picked shows');
    await settle();
    textButton('Dry run', view.host).click();
    await settle();
    const dialog = element<HTMLDialogElement>('dialog[open]', view.host), go = textButton('Start cherry-pick (1)', dialog);
    go.click();
    await settle();
    assert(go.getAttribute('aria-busy') === 'true', 'Start waits in its place');
    start.reject(new Error('The target branch has moved'));
    await until(() => dialog.querySelector('[role="alert"]')?.textContent === 'The target branch has moved', 'The dialog that was asked says why it did not start');
    start = Promise.withResolvers<never>();
    go.click();
    await settle();
    assert(dialog.querySelector('[role="alert"]') === null, 'And no longer while it tries again');
  } finally { view.dispose(); }
}

async function pickAnOlderPullRequestByNumber() {
  const view = mount();
  try {
    view.lineRepo('oss')?.click();
    await settle();
    textButton('Pull requests', view.host).click();
    await settle();
    changeInput(element<HTMLInputElement>('input[aria-label="Search merged pull requests by title, number, or link"]', view.host), '#99');
    await until(() => view.host.textContent?.includes('Not in the recent list') === true, 'An unlisted number is still offered');
    element<HTMLButtonElement>('.cmt-merged-row', view.host).click();
    await settle();
    textButton('Cherry-pick', view.host).click();
    await until(() => view.calls.previews[0]?.number === 99, 'The typed number is previewed');
  } finally { view.dispose(); }
}

async function backportAlongTheLine() {
  const view = mount();
  const routeText = () => [...view.host.querySelectorAll('.cmt-backport-route li')].map(item => item.textContent).join(' | ');
  try {
    view.lineRepo('oss')?.click();
    await settle();
    textButton('Pull requests', view.host).click();
    await until(() => view.host.querySelector('.cmt-merged-row') !== null, 'Merged pull requests are listed');
    element<HTMLButtonElement>('.cmt-merged-row', view.host).click();
    await settle();
    textButton('Backport', view.host).click();
    await settle();
    const dialog = element<HTMLDialogElement>('dialog', view.host, 'Backport asks before starting');
    assert(dialog.textContent?.includes('Backport upstream/oss #28411') === true, 'The dialog names the pull request');
    assert(routeText() === 'internalfrom oss | acme/productfrom internal | downstreamfrom acme/product', `The line below oss is the route: ${routeText()}`);
    assert(view.calls.backports.length === 0, 'Opening the dialog starts nothing');
    const boxes = [...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    boxes[1].click();
    await settle();
    assert(boxes[2].disabled && !boxes[2].checked, 'A repository whose source is left out is left out too');
    textButton('Start backport', dialog).click();
    await until(() => view.calls.backports.length === 1, 'Start backport sends the route');
    assert(JSON.stringify(view.calls.backports[0]) === JSON.stringify(['here', { sourceWorkspaceId: 'oss', number: 28411, destinations: ['internal'], sourceHops: [-1] }]),
      `Only the kept hops are sent: ${JSON.stringify(view.calls.backports[0])}`);
    await until(() => view.host.textContent?.includes('Cherry-pick tasks') === true, 'The chain shows with cherry-picks once started');

    view.lineRepo('product')?.click();
    await settle();
    textButton('Pull requests', view.host).click();
    await until(() => view.calls.merged.includes('here:') && view.host.querySelector('.cmt-merged-row') !== null,
      'This workspace lists its own merged pull requests because something takes changes from it');
    element<HTMLButtonElement>('.cmt-merged-row', view.host).click();
    await settle();
    assert(!view.host.textContent?.includes('Cherry-pick'), 'A pull request of this workspace is only carried downstream');
    textButton('Backport', view.host).click();
    await settle();
    textButton('Start backport', element('dialog', view.host)).click();
    await until(() => view.calls.backports.length === 2, 'A backport from this workspace starts');
    assert(JSON.stringify(view.calls.backports[1]) === JSON.stringify(['here', { sourceWorkspaceId: 'here', number: 28411, destinations: ['downstream'], sourceHops: [-1] }]),
      `Downstream of this workspace is the route: ${JSON.stringify(view.calls.backports[1])}`);
  } finally { view.dispose(); }
}

async function findABranchWithTheKeys() {
  const view = mount();
  const key = async (name: string) => { document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); await settle(); };
  try {
    view.lineRepo('internal')?.click();
    await until(() => view.calls.logs.includes('here:REMOTE:backport-2:main'), 'internal is read on its default branch');
    const pill = element<HTMLButtonElement>('.cmt-pill', view.host);
    press(pill, 'keys');
    await until(() => view.host.querySelectorAll('.cmt-menu [role="option"]').length === 2, 'Its branches are listed');
    const find = element<HTMLInputElement>('[aria-label="Find a source branch"]', view.host);
    assert(document.activeElement === find, 'The caret is in the search');
    changeInput(find, 'rel');
    await settle();
    await key('ArrowDown');
    assert(view.host.querySelector('.cmt-menu [data-lit]')?.textContent === 'release-1' && document.activeElement === find, 'An arrow lights the branch found and leaves the caret');
    await key('Enter');
    await until(() => view.calls.logs.includes('here:REMOTE:backport-2:release-1'), 'Enter reads it');
    assert(view.host.querySelector('.cmt-menu') === null && document.activeElement === pill, 'The list is put away, with the keyboard back on its button');
  } finally { view.dispose(); }
}

async function saysWhyTheBranchesAreMissing() {
  const answer = Promise.withResolvers<string[]>(), view = mount({ gitRemoteBranches: () => answer.promise });
  const menu = () => view.host.querySelector('.cmt-menu')?.textContent ?? '';
  try {
    const pill = () => element<HTMLButtonElement>('.cmt-pill', view.host);
    pill().click(); await settle();
    assert(menu().includes('Loading branches…') && !menu().includes('No fetched'), `No branch is called missing before they were read: ${menu()}`);
    view.lineRepo('oss')?.click();
    await until(() => view.calls.logs.includes('here:REMOTE:backport-1:master'), 'oss is read');
    if (view.host.querySelector('.cmt-menu') === null) pill().click();
    await settle();
    answer.reject(new Error('The backend is busy'));
    await until(() => menu().includes('Couldn’t load the branchesThe backend is busy'), `The list says what could not be read: ${menu()}`);
    window.bridge.gitRemoteBranches = async () => ['master'];
    textButton('Try again', element('.cmt-menu', view.host)).click();
    await until(() => view.host.querySelector('.cmt-menu [role="option"]')?.textContent?.includes('master') === true, `Try again reads them: ${menu()}`);
  } finally { view.dispose(); }
}

async function saysWhyTheRepoLineIsMissing() {
  const view = mount({
    getWorkspaceSettings: (async () => ({ commitsTarget: { remote: 'origin', branch: 'main', overridden: false } })) as unknown as Bridge['getWorkspaceSettings'],
    getWorkspaceRelationships: async () => { throw new Error('The backend is busy'); },
    listWorkspaces: async () => [],
  });
  const page = createFixtureRoot(), says = () => page.host.textContent ?? '';
  try {
    flushSync(() => page.root.render(<AgentAvailabilityProvider><CommitsTab workspace={here} onSourceSelectionChange={() => {}} onOpenPullRequest={() => {}} onOpenSettings={() => {}} /></AgentAvailabilityProvider>));
    await until(() => says().includes('here commit'), 'The history of this repository shows all the same');
    assert(says().includes('Couldn’t load the repo lineThe backend is busy') && !says().includes('No upstream repository'), `It never says that nothing is upstream: ${says().slice(0, 300)}`);
    window.bridge.getWorkspaceRelationships = async () => ({ links: [], related: [], line: [] });
    textButton('Try again', page.host).click();
    await until(() => says().includes('No upstream repository'), 'Once that is known, it does');
  } finally { page.dispose(); view.dispose(); }
}

async function returnsFromTheForksUpstream() {
  const view = mount({}, { ...here, upstreamRepositoryId: 7, upstreamOwner: 'upstream', upstreamRepo: 'product', upstreamDefaultBranch: 'main' }, line.filter(item => item.place === 'here'));
  try {
    await until(() => view.calls.logs.includes('here:WORKSPACE::main'), 'The fork’s own history loads first');
    assert(view.lineRepo('product') === undefined, 'A repository on its own is not a choice');
    textButton('Pick commits from another branch', view.host).click();
    await until(() => view.calls.logs.includes('here:UPSTREAM::main'), 'Its upstream is read');
    view.calls.logs.length = 0;
    view.lineRepo('product')?.click();
    await until(() => view.calls.logs.includes('here:WORKSPACE::main'), 'The button that says where one is leads back');
  } finally { view.dispose(); }
}

async function downstreamOpensItsOwnCommits() {
  const view = mount();
  try {
    await settle();
    assert(view.lineRepo('downstream')?.title === 'downstream takes changes from acme/product · open its Commits', 'Downstream repositories say where they take changes from');
    view.lineRepo('downstream')?.click();
    await settle();
    assert(window.location.hash === '#/workspaces/downstream/commits', `Downstream opens its own Commits: ${window.location.hash}`);
  } finally { view.dispose(); window.location.hash = ''; }
}

async function readsABranchAgainThatCouldNotBeRead() {
  const view = mount();
  const { gitLog, listMergedPullRequests, listCherryPickExecutions } = window.bridge;
  const failing = async (): Promise<never> => { throw new Error('The backend is busy'); };
  const alert = () => view.host.querySelector('[role="alert"]')?.textContent;
  let fetched = Promise.withResolvers<void>();
  Object.assign(window.bridge, { gitLog: failing, listMergedPullRequests: failing, listCherryPickExecutions: failing,
    refreshCommitHistory: async () => { await fetched.promise; return { workspaceId: 'here', state: 'IDLE' }; } });
  try {
    await until(() => view.lineRepo('oss') !== undefined, 'The repo line shows');
    view.lineRepo('oss')?.click();
    await until(() => view.host.textContent?.includes('Syncing commit history') === true || view.host.querySelector('[aria-label="Syncing commit history"]') !== null,
      'A branch that was never fetched is fetched first');
    assert(alert() === undefined && !view.host.textContent?.includes('No commits on this ref'), 'Meanwhile it neither fails nor claims to be empty');
    fetched.resolve();
    await until(() => alert() === 'Couldn’t read the history of backport-1/masterThe backend is busyTry again', 'After that it says what could not be read');
    assert(!view.host.textContent?.includes('No commits on this ref'), 'It never calls that empty');
    fetched = Promise.withResolvers<void>();
    Object.assign(window.bridge, { gitLog });
    textButton('Try again', view.host).click();
    await until(() => view.host.textContent?.includes('backport-1 commit') === true && alert() === undefined, 'Try again reads it');
    textButton('Pull requests', view.host).click();
    await until(() => alert() === 'Couldn’t load the merged pull requestsThe backend is busyTry again', 'So do its pull requests');
    Object.assign(window.bridge, { listMergedPullRequests });
    textButton('Try again', view.host).click();
    await until(() => view.host.querySelector('.cmt-merged-row') !== null && alert() === undefined, 'And they are read again');
    textButton('Cherry pick', view.host).click();
    await until(() => alert() === 'Couldn’t load the cherry-picksThe backend is busyTry again', 'And the cherry-picks');
    assert(!/No cherry-pick tasks yet|0 running/.test(view.host.textContent ?? ''), 'They are not called none');
    Object.assign(window.bridge, { listCherryPickExecutions });
    textButton('Try again', view.host).click();
    await until(() => view.host.textContent?.includes('No cherry-pick tasks yet') === true, 'Now there really are none');
  } finally { view.dispose(); }
}

async function aSyncThatFailedLeavesWhatShows() {
  const polls = controlTimers(5_000), view = mount(), { gitLog } = window.bridge;
  const alert = () => view.host.querySelector('[role="alert"]')?.textContent, day = () => view.host.querySelector('.cmt-day')?.getBoundingClientRect().top;
  window.bridge.gitDiff = async () => [{ path: 'src/App.java', status: 'MODIFIED', additions: 1, deletions: 0, patch: '@@ -1 +1,2 @@\n class App {}\n+// new' }] as unknown as GitDiffFileDto[];
  const changes = () => view.host.querySelector('.cmt-history-right')?.textContent?.includes('App.java') === true;
  const answers = (refresh: Partial<CommitRefreshStatusDto>) => {
    const status = { workspaceId: 'here', ...refresh } as CommitRefreshStatusDto;
    Object.assign(window.bridge, { refreshCommitHistory: async () => status, getCommitRefreshStatus: async () => status, gitLog: async (...of: Parameters<typeof gitLog>) => ({ ...await gitLog(...of), refresh: status }) });
  };
  try {
    await until(() => day() !== undefined, 'The history shows');
    await until(changes, 'And the changes of its newest commit');
    window.bridge.gitDiff = () => new Promise(() => {});
    const top = day(), sync = element<HTMLButtonElement>('.cmt-refresh', view.host);
    answers({ state: 'FAILED', error: 'No network', lastAttemptAt: '2026-01-03T00:00:00Z' });
    sync.click();
    await until(() => sync.querySelector('.is-failed, .is-done') !== null, 'The mark ends its turn');
    assert(sync.querySelector('.is-failed') !== null && alert() === 'No network', `A sync that failed ends in a warning, and its reason stays: ${alert()}`);

    // A refresh of the backend's own has worked meanwhile. Nobody asked for that, so its history comes in silence or not at all.
    answers({ state: 'IDLE', lastAttemptAt: '2026-01-04T00:00:00Z', lastSucceededAt: '2026-01-04T00:00:00Z' });
    const news = window.bridge.gitLog, wait = Promise.withResolvers<void>();
    let asked = 0;
    window.bridge.gitLog = async () => { asked++; await wait.promise; throw new Error('The backend is busy'); };
    const shown = day();
    polls.tick();
    await until(() => asked === 1, 'The history is read again');
    await new Promise(resolve => setTimeout(resolve, 300));
    assert(day() === shown && view.host.querySelector('.slate-loading') === null, 'Nothing moves for it');
    wait.resolve();
    await settle();
    assert(day() === shown && alert() === 'No network', `What shows stays when that fails: ${alert()}`);
    window.bridge.gitLog = news;
    polls.tick();
    await until(() => alert() === undefined && day() === top, 'The next look tries once more, and then the sync’s reason goes');
    await settle();
    assert(changes(), 'The changes someone reads stay through all of that, as they belong to the same commit');
  } finally { polls.restore(); view.dispose(); }
}

export function run() {
  return runScenarios([
    ['keeps the history and the reason when a sync failed', aSyncThatFailedLeavesWhatShows],
    ['reads a branch, its pull requests and the cherry-picks again after a failure', readsABranchAgainThatCouldNotBeRead],
    ['cherry-picks a merged pull request found in an upstream repository of the line', cherryPickAPullRequestFromTheLine],
    ['says in the dry run why a cherry-pick did not start', saysWhyADryRunDidNotStart],
    ['picks an older pull request by its number', pickAnOlderPullRequestByNumber],
    ['backports a pull request down the repo line after confirming the route', backportAlongTheLine],
    ['finds a branch with the keys', findABranchWithTheKeys],
    ['says why the branches of a repository are missing', saysWhyTheBranchesAreMissing],
    ['says why the repo line is missing', saysWhyTheRepoLineIsMissing],
    ['opens a downstream repository in its own Commits', downstreamOpensItsOwnCommits],
    ['returns from the upstream of a fork that has no line', returnsFromTheForksUpstream],
  ]);
}
