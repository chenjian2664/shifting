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
import { createPreviewBridge } from '../../agents/fixtures/previewBridge';
import AddRepoModal from '../../AddRepoModal';
import ErrorDetails from '../../ErrorDetails';
import { assert, button, changeInput, element, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import SettingsWindow from '../../settings/SettingsWindow';
import type { AppPreferencesDto, Bridge, HostingConnectionDto, HostingPermissionsDto, HostingRepositoryDto, HostingServerDto, WorkspaceDto } from '../../types';
import { workspaceFixture } from '../../workspaces/fixtures/workspace';
import WorkspaceShell from '../../workspaces/WorkspaceShell';
import GitLabAccounts, { GitLabConnectionForm } from '../GitLabAccounts';
import GitLabSettings from '../GitLabSettings';
import HostingOnboarding from '../HostingOnboarding';
import '../../index.css';

const readyCli = async () => ({ ready: true, homebrewAvailable: true });
const SERVER: HostingServerDto = { provider: 'GITLAB', webBaseUrl: 'https://gitlab.example.com:8443/tools', apiBaseUrl: 'https://gitlab.example.com:8443/tools/api/v4' };
const account = (id: number, server = SERVER): HostingConnectionDto => ({
  account: { id, instanceId: id === 3 ? 2 : 1, remoteId: String(id), login: `developer-${id}` },
  instance: { ...server, id: id === 3 ? 2 : 1 }, connected: true, permissions: null,
});
const WORKSPACE = workspaceFixture({ hostingServer: SERVER, name: 'group/subgroup/project', selectedOwner: 'group/subgroup',
  monitoredOwner: 'group/subgroup', lastCodeSyncAt: '2026-10-01T00:00:00Z' });
const repository = (id = 8, server = SERVER, fullPath = 'group/subgroup/project'): HostingRepositoryDto => ({
  id, instanceId: 1, remoteId: '42', fullPath, webUrl: `${server.webBaseUrl}/${fullPath}`,
  httpCloneUrl: `${server.webBaseUrl}/${fullPath}.git`, sshCloneUrl: null, defaultBranch: 'main',
});
const preferences: AppPreferencesDto = { theme: 'SYSTEM', taskRetentionDays: 7, recentRetentionDays: 14, prWarmCount: 30, autoMergeDelayMinutes: 60, focusWindowDays: 2 };

function select(host: HTMLElement, id: number) {
  const field = element<HTMLSelectElement>('[aria-label="GitLab account"]', host);
  field.value = String(id); field.dispatchEvent(new Event('change', { bubbles: true }));
}

function accountRow(host: HTMLElement, login: string): HTMLElement {
  const row = [...host.querySelectorAll<HTMLElement>('.setw-row')].find(value => value.querySelector('.setw-row-title')?.textContent === login);
  assert(row !== undefined, `Missing account row for ${login}`);
  return row;
}

/** What is wrong with an account, as its row says in amber. */
const wrong = (host: HTMLElement, login: string) => accountRow(host, login).querySelector('.setw-warns')?.textContent ?? null;

/** Picks what an account's … can do. */
async function pick(host: HTMLElement, login: string, item: string) {
  button(`More for ${login}`, host).click(); await settle();
  button(item, host).click(); await settle();
}

/** What a menu's button names, beside the picture. */
const shown = (picker: Element) => picker.querySelector('.setw-pill-label')?.textContent;
const dialogOf = (host: HTMLElement) => host.querySelector<HTMLDialogElement>('dialog[open]');
/** A field of the open dialog, by the words over it. */
function field(host: HTMLElement, label: string): HTMLInputElement {
  const words = [...dialogOf(host)?.querySelectorAll('label') ?? []].find(each => each.textContent === label);
  assert(words?.control instanceof HTMLInputElement, `Missing field: ${label}`);
  return words.control;
}

export async function run() {
  return runScenarios([
    ['Copy readable error diagnostics with app version and report clipboard failures', async () => {
      const view = createFixtureRoot();
      const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      const copied: string[] = [];
      let versionFails = false;
      let clipboardFails = true;
      let versionReads = 0;
      const message = 'GitLab project access failed (HTTP 404).\n\nRequest: GET /api/v4/projects/:project/merge_requests/:request\n'
        + 'Time (UTC): 2026-01-01T12:00:00Z\nGitLab request ID: request-123';
      window.bridge = { getAppVersion: async () => { versionReads++; if (versionFails) throw new Error('Version unavailable'); return { version: '0.5.3' }; } } as Bridge;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => {
        if (clipboardFails) throw new Error('Clipboard unavailable');
        copied.push(value);
      } } });
      try {
        flushSync(() => view.root.render(<ErrorDetails message={message} />));
        assert(element('.error-details__message', view.host).textContent === message && versionReads === 0, 'Diagnostics must remain readable without requesting app details on display');
        assert(getComputedStyle(element('.error-details__message', view.host)).whiteSpace === 'pre-wrap', 'Diagnostic newlines must remain visible');
        button('Copy error details', view.host).click();
        await until(() => view.host.textContent?.includes('Could not copy. Try again.') === true, 'Clipboard failure must be visible');
        assert(copied.length === 0 && view.host.querySelector('.is-copied') === null, 'Failed clipboard write must not claim success');
        clipboardFails = false;
        button('Copy error details', view.host).click();
        await until(() => copied.length === 1, 'Copy retry did not finish');
        assert(copied[0] === `Shifting 0.5.3\n\n${message}`, 'Copied diagnostics lost version, status, endpoint, time or request ID');
        assert(!view.host.textContent?.includes('Could not copy. Try again.'), 'Successful copy retained its failure');
        versionFails = true;
        element<HTMLButtonElement>('.pr-copy-button', view.host).click();
        await until(() => copied.length === 2, 'Version failure must not prevent copying');
        assert(copied[1] === message, 'Failed version lookup changed the error details');
      } finally {
        view.dispose();
        if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
        else Reflect.deleteProperty(navigator, 'clipboard');
      }
    }],
    ['Install GitLab CLI on click before browser sign-in and stop on installation failure', async () => {
      const view = createFixtureRoot();
      const installation = Promise.withResolvers<{ ready: boolean; homebrewAvailable: boolean }>();
      let installs = 0;
      let logins = 0;
      let connected = false;
      const bridge: Partial<Bridge> = {
        getGitLabCliStatus: async () => ({ ready: false, homebrewAvailable: true }),
        installGitLabCli: async () => { installs++; if (installs === 1) throw new Error('Installation failed'); return installation.promise; },
        connectHostingCliAccount: async request => { logins++; assert(request.webBaseUrl === SERVER.webBaseUrl, 'Sign-in lost its selected server'); return account(1, request); },
      };
      window.bridge = bridge as Bridge;
      try {
        flushSync(() => view.root.render(<GitLabConnectionForm server={SERVER} onConnected={() => { connected = true; }} />));
        await until(() => view.host.textContent?.includes('Install and sign in') === true, 'Missing install guidance');
        assert(installs === 0 && logins === 0, 'Opening setup must not install or authenticate');
        button('Install and sign in', view.host).click();
        await until(() => view.host.querySelector('[role="alert"]')?.textContent === 'Installation failed', 'Install failure was not shown');
        assert(logins === 0 && !connected, 'Failed installation must not start sign-in');
        button('Install and sign in', view.host).click();
        await until(() => installs === 2, 'Installation was not retryable');
        await until(() => view.host.textContent?.includes('Installing GitLab CLI…') === true, 'The page must say what takes so long');
        assert(button('Install and sign in', view.host).ariaBusy === 'true' && button('Create access token', view.host).disabled, 'Installation waits in its button and disables the other connection controls');
        installation.resolve({ ready: true, homebrewAvailable: true });
        await until(() => connected, 'Successful installation did not continue to browser sign-in');
        assert(Number(logins) === 1 && element<HTMLInputElement>('[aria-label="GitLab personal access token"]', view.host).value === '', 'Guided sign-in must not require a token');
      } finally { view.dispose(); }
    }],
    ['Retry CLI checks and guide Homebrew setup without installing or authenticating automatically', async () => {
      const view = createFixtureRoot();
      const opened: string[] = [];
      let checks = 0;
      let installs = 0;
      let logins = 0;
      const bridge: Partial<Bridge> = {
        getGitLabCliStatus: async () => { checks++; if (checks === 1) throw new Error('CLI check failed'); return { ready: checks > 2, homebrewAvailable: checks > 2 }; },
        installGitLabCli: async () => { installs++; return readyCli(); },
        openInAppBrowser: async url => { opened.push(url); },
        connectHostingCliAccount: async request => { logins++; return account(1, request); },
      };
      window.bridge = bridge as Bridge;
      try {
        flushSync(() => view.root.render(<GitLabConnectionForm onConnected={() => {}} />));
        await until(() => view.host.querySelector('[role="alert"]')?.textContent === 'Couldn’t look for the GitLab CLICLI check failedTry again', 'Check failure was not shown');
        button('Try again', view.host).click();
        await until(() => view.host.textContent?.includes('Open Homebrew setup') === true, 'Missing Homebrew guidance');
        button('Open Homebrew setup', view.host).click(); await settle();
        assert(opened[0] === 'https://brew.sh' && !element<HTMLInputElement>('[aria-label="GitLab personal access token"]', view.host).disabled, 'Homebrew guidance must retain token fallback');
        button('Check again', view.host).click();
        await until(() => view.host.textContent?.includes('Sign in with GitLab') === true, 'Recheck did not find installed CLI');
        assert(checks === 3 && installs === 0 && logins === 0, 'Status checks must not install or sign in');
        button('Sign in with GitLab', view.host).click(); await until(() => logins === 1, 'Ready CLI did not start sign-in');
        assert(installs === 0, 'Ready CLI must skip installation');
      } finally { view.dispose(); }
    }],
    ['Sign in through GitLab CLI without a token and retry a failed browser login', async () => {
      const view = createFixtureRoot();
      const requests: HostingServerDto[] = [];
      let connected: HostingConnectionDto | undefined;
      const login = Promise.withResolvers<void>();
      let tokenConnections = 0;
      const bridge: Partial<Bridge> = {
        getGitLabCliStatus: readyCli,
        connectHostingCliAccount: async request => {
          requests.push(request);
          if (requests.length === 1) throw new Error('Install or update GitLab CLI to sign in');
          await login.promise;
          return account(1, request);
        },
        connectHostingAccount: async request => { tokenConnections++; return account(1, request); },
      };
      window.bridge = bridge as Bridge;
      try {
        flushSync(() => view.root.render(<GitLabConnectionForm onConnected={value => { connected = value; }} />));
        await until(() => view.host.textContent?.includes('Sign in with GitLab') === true, 'GitLab CLI check did not finish');
        button('Sign in with GitLab', view.host).click();
        await until(() => view.host.querySelector('[role="alert"]')?.textContent?.includes('Install or update') === true, 'CLI login error was not shown');
        assert(requests[0].webBaseUrl === 'https://gitlab.com' && connected === undefined, 'Failed GitLab.com login connected an account');
        changeInput(element<HTMLInputElement>('[aria-label="GitLab server"]', view.host), `${SERVER.webBaseUrl}/`);
        await settle(); button('Sign in with GitLab', view.host).click();
        await until(() => requests.length === 2, 'CLI login did not start');
        await until(() => view.host.textContent?.includes('Waiting for GitLab…') === true, 'The page must say what it waits for');
        assert(button('Sign in with GitLab', view.host).ariaBusy === 'true' && button('Create access token', view.host).disabled, 'Login waits in its button and disables the other connection controls');
        assert(element<HTMLInputElement>('[aria-label="GitLab personal access token"]', view.host).value === '', 'CLI login must not require a token');
        login.resolve(); await until(() => connected !== undefined, 'CLI login did not select its account');
        assert(requests[1].webBaseUrl === SERVER.webBaseUrl && requests[1].apiBaseUrl === SERVER.apiBaseUrl, 'CLI login lost the private port or prefix');
        assert(!('token' in requests[1]) && tokenConnections === 0, 'CLI login must not send a token or submit the token form');
        assert(view.host.querySelector('[role="alert"]') === null, 'Successful retry retained the login error');
      } finally { view.dispose(); }
    }],
    ['Open token creation for the selected GitLab server without connecting', async () => {
      const view = createFixtureRoot();
      const opened: string[] = [];
      let connections = 0;
      let openingFails = false;
      const bridge: Partial<Bridge> = {
        getGitLabCliStatus: readyCli,
        openInAppBrowser: async url => { if (openingFails) throw new Error('Browser could not open'); opened.push(url); },
        connectHostingAccount: async request => { connections++; return account(1, request); },
      };
      window.bridge = bridge as Bridge;
      try {
        flushSync(() => view.root.render(<GitLabConnectionForm onConnected={() => {}} />));
        const server = element<HTMLInputElement>('[aria-label="GitLab server"]', view.host);
        const token = element<HTMLInputElement>('[aria-label="GitLab personal access token"]', view.host);
        for (const webBaseUrl of ['https://gitlab.com', `${SERVER.webBaseUrl}/`]) {
          changeInput(server, webBaseUrl); await settle(); button('Create access token', view.host).click(); await settle();
          const target = new URL(opened.at(-1) ?? '');
          assert(`${target.origin}${target.pathname}` === `${webBaseUrl.replace(/\/+$/, '')}/-/user_settings/personal_access_tokens`, 'Token page lost the selected server');
          assert(target.searchParams.get('name') === 'Shifting' && target.searchParams.get('scopes') === 'api', 'Token name or scopes differ');
        }
        button('Page not found? Open the older token page', view.host).click(); await settle();
        assert(new URL(opened.at(-1) ?? '').pathname === '/tools/-/profile/personal_access_tokens', 'Older token page lost the selected server');
        changeInput(server, 'https://gitlab.com/'); await settle();
        assert(!view.host.textContent?.includes('older token page'), 'GitLab.com has no older token page');
        assert(opened.length === 3 && connections === 0 && token.value === '', 'Token shortcut must work without a token or a connection');
        for (const invalid of ['', 'not a URL', 'ftp://gitlab.example.com', 'https://user:password@gitlab.example.com', 'https://gitlab.example.com?query=yes', 'https://gitlab.example.com#fragment']) {
          changeInput(server, invalid); await settle(); button('Create access token', view.host).click(); await settle();
          assert(opened.length === 3 && view.host.querySelector('[role="alert"]')?.textContent, `Invalid server must show an error without opening: ${invalid}`);
        }
        openingFails = true;
        changeInput(server, 'https://gitlab.com'); await settle(); button('Create access token', view.host).click();
        await until(() => view.host.querySelector('[role="alert"]')?.textContent?.includes('Browser could not open') === true, 'Browser failure was not shown');
        assert(connections === 0, 'Token shortcut must not submit the connection form');
      } finally { view.dispose(); }
    }],
    ['Keep a GitLab sign-in that is waiting for the browser while its row is folded', async () => {
      const view = createFixtureRoot();
      const login = Promise.withResolvers<HostingConnectionDto>();
      let rows: HostingConnectionDto[] = [];
      window.bridge = {
        hasPat: async () => true,
        getGitLabCliStatus: readyCli,
        listHostingAccounts: async () => rows,
        connectHostingCliAccount: async () => login.promise,
      } as Partial<Bridge> as Bridge;
      try {
        flushSync(() => view.root.render(<HostingOnboarding onSaved={() => {}} />));
        await until(() => view.host.textContent?.includes('Sign in with GitLab') === true, 'GitLab did not look for its CLI');
        button('Connect', view.host).click(); await settle();
        button('Sign in with GitLab', view.host).click();
        await until(() => view.host.textContent?.includes('Waiting for GitLab…') === true, 'Sign-in did not start');
        button('Connect', view.host).click(); await settle(); button('Connect', view.host).click(); await settle();
        assert(view.host.textContent?.includes('Waiting for GitLab…'), 'Folding its row dropped the waiting sign-in');
        rows = [account(1)]; login.resolve(account(1));
        await until(() => view.host.textContent?.includes('Signed in as') === true && view.host.querySelector('[aria-label="GitLab account"]') !== null,
          'Connected account did not appear');
        assert(view.host.querySelector('[aria-label="GitLab personal access token"]') === null, 'Connected setup still shows the sign-in form');
      } finally { view.dispose(); }
    }],
    ['Know GitHub without the accounts, and say why those could not be read', async () => {
      const view = createFixtureRoot();
      let fails = true;
      window.bridge = { hasPat: async () => true, getGitLabCliStatus: readyCli,
        listHostingAccounts: async () => { if (fails) throw new Error('The database is busy'); return []; } } as Partial<Bridge> as Bridge;
      try {
        flushSync(() => view.root.render(<HostingOnboarding onSaved={() => {}} />));
        button('Connect', view.host).click();
        await until(() => view.host.querySelector('[role="alert"]')?.textContent === 'Couldn’t load GitLab accountsThe database is busyTry again', 'The accounts must say why they could not be read');
        assert(view.host.textContent?.includes('GitHubConnected') === true, 'GitHub is connected all the same');
        fails = false; button('Try again', view.host).click();
        await until(() => view.host.textContent?.includes('Sign in with GitLab') === true, 'Read, there is none, so one can be added');
      } finally { view.dispose(); }
    }],
    ['Connect GitLab.com with its API URL and clear the token', async () => {
      const view = createFixtureRoot();
      const requests: (HostingServerDto & { token: string })[] = [];
      let connected = false;
      window.bridge = { getGitLabCliStatus: readyCli, connectHostingAccount: async request => {
        requests.push(request);
        if (requests.length === 1) throw new Error("Missing api permission. Create a token with api scope.");
        return account(1, request);
      } } as Bridge;
      try {
        flushSync(() => view.root.render(<GitLabConnectionForm onConnected={() => { connected = true; }} />));
        const token = element<HTMLInputElement>('[aria-label="GitLab personal access token"]', view.host);
        changeInput(token, 'test-token'); await settle(); button('Connect GitLab', view.host).click();
        await until(() => view.host.querySelector('[role="alert"]')?.textContent === 'Missing api permission. Create a token with api scope.', 'Permission rejection lost its repair guidance');
        assert(!connected && token.value === 'test-token', 'Missing permission must keep the connection form open for correction');
        changeInput(token, 'replacement-token'); await settle(); button('Connect GitLab', view.host).click();
        await until(() => connected, 'GitLab.com connection did not finish');
        assert(requests[0].webBaseUrl === 'https://gitlab.com' && requests[0].apiBaseUrl === 'https://gitlab.com/api/v4', 'GitLab.com URLs differ');
        assert(element<HTMLInputElement>('[aria-label="GitLab personal access token"]', view.host).value === '', 'Submitted token remains visible');
      } finally { view.dispose(); }
    }],
    ['Connect a private GitLab server, search a nested project, and watch it without GitHub calls', async () => {
      const view = createFixtureRoot();
      const requests: (HostingServerDto & { token: string })[] = [];
      const searches: { accountId: number; query: string }[] = [];
      const created: { accountId: number; repositoryId: number }[] = [];
      const bridge: Partial<Bridge> = {
        ...createPreviewBridge(WORKSPACE.id),
        getWorkspaceHostingViewer: async () => (await window.bridge.getUserProfile?.().catch(() => null))?.login ?? null,
    fetchWorkspaceHostingAttention: async () => ({ login: null, pullRequests: [] }),
        onPullRequestsSynced: () => () => {},
        listJiraConnections: async () => [], listJiraAttention: async () => [],
        getGitLabCliStatus: readyCli,
        listHostingAccounts: async () => [],
        connectHostingAccount: async request => {
          requests.push(request);
          return { ...account(1, request), permissions: { status: 'VERIFIED', scopes: ['api'], detail: 'API scope verified; project membership still applies.' } };
        },
        searchHostingRepositories: async (accountId, query) => { searches.push({ accountId, query }); return query === '' ? [] : [repository()]; },
        createHostingWorkspace: async (accountId, repositoryId) => { created.push({ accountId, repositoryId }); return WORKSPACE; },
      };
      window.bridge = bridge as Bridge;
      function Flow() {
        const [workspace, setWorkspace] = useState<WorkspaceDto | null>(null);
        return workspace === null ? <AddRepoModal onAdded={setWorkspace} onClose={() => {}} onOpenWorkspace={() => {}} />
          : <WorkspaceShell workspace={workspace} onWorkspaceChanged={setWorkspace} tab="home"
            taskAttention={{ items: [], tasks: [], readStartedAt: {}, activity: {}, refresh: () => {} }}
            onSelectTab={() => {}} initialPullRequestNumber={null} initialIssueNumber={null} initialAgentTaskId={null}
            onSelectAgentTask={() => {}} onSelectPullRequest={() => {}} onSelectIssue={() => {}} />;
      }
      try {
        flushSync(() => view.root.render(<Flow />)); button('GitLab', view.host).click();
        await until(() => view.host.querySelector('[aria-label="GitLab server"]') !== null, 'GitLab form did not load');
        changeInput(element<HTMLInputElement>('[aria-label="GitLab server"]', view.host), `${SERVER.webBaseUrl}/`);
        changeInput(element<HTMLInputElement>('[aria-label="GitLab personal access token"]', view.host), 'private-token');
        await settle(); button('Connect GitLab', view.host).click();
        await until(() => view.host.querySelector('[aria-label="Search GitLab projects"]') !== null, 'Connected account was not selected');
        assert(view.host.textContent?.includes('Permissions verified') && view.host.textContent.includes('Granted scopes: api'),
          'Workspace setup must show the permissions returned by sign-in');
        assert(requests[0].webBaseUrl === SERVER.webBaseUrl && requests[0].apiBaseUrl === SERVER.apiBaseUrl, 'Private port or prefix was lost');
        changeInput(element<HTMLInputElement>('[aria-label="Search GitLab projects"]', view.host), 'group/subgroup/project');
        await until(() => view.host.querySelector('.modal-repo-row') !== null, 'Project search did not return a row');
        element<HTMLElement>('.modal-repo-row', view.host).click();
        await until(() => view.host.querySelector('.agt-home') !== null, 'Created workspace did not open');
        assert(searches.some(value => value.accountId === 1 && value.query === 'group/subgroup/project'), 'Search lost the selected account or full project path');
        assert(created[0].accountId === 1 && created[0].repositoryId === 8, 'Create did not use the resolved project');
        assert(view.host.textContent?.includes('Needs attention') === true && view.host.textContent?.includes('Open tasks') === true, 'GitLab must render the existing Home');
      } finally { view.dispose(); }
    }],
    ['Select the first connected account automatically and watch a project by name', async () => {
      for (const count of [1, 2]) {
        const view = createFixtureRoot();
        const searches: { accountId: number; query: string }[] = [];
        const created: number[] = [];
        const publicServer: HostingServerDto = { provider: 'GITLAB', webBaseUrl: 'https://gitlab.com', apiBaseUrl: 'https://gitlab.com/api/v4' };
        const rows = [account(1, publicServer), ...(count === 2 ? [account(2)] : [])];
        window.bridge = {
          listHostingAccounts: async () => [{ ...account(9), connected: false }, ...rows],
          searchHostingRepositories: async (accountId, query, limit) => {
            assert(limit === 30, 'Search limit differs from GitHub'); searches.push({ accountId, query });
            return query === '' ? [] : [repository(8, publicServer)];
          },
          createHostingWorkspace: async (accountId, repositoryId) => { created.push(accountId, repositoryId); return WORKSPACE; },
        } as Partial<Bridge> as Bridge;
        let added = false;
        try {
          flushSync(() => view.root.render(<AddRepoModal defaultProvider="GITLAB" onAdded={() => { added = true; }} onClose={() => {}} onOpenWorkspace={() => {}} />));
          await until(() => searches.length === 1, 'First connected account was not selected');
          assert(element<HTMLSelectElement>('[aria-label="GitLab account"]', view.host).value === '1', 'Selected account was not filled in');
          assert(searches[0].accountId === 1 && searches[0].query === '', 'Opening search must list the selected account projects');
          assert(view.host.querySelector('h2')?.textContent === 'Watch a repository', 'Watch header should match GitHub');
          assert(!view.host.textContent?.includes('Create GitLab workspace') && !view.host.textContent?.includes('Find project'), 'Extra creation step is still present');
          changeInput(element<HTMLInputElement>('[aria-label="Search GitLab projects"]', view.host), 'project');
          await until(() => view.host.querySelector('.modal-repo-row') !== null, 'Typing a project name did not search');
          assert(searches.length === 2 && searches[1].query === 'project' && created.length === 0, 'Typing must search without creating a workspace');
          element<HTMLElement>('.modal-repo-row', view.host).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          await until(() => added, 'Watching a result did not create the workspace');
          assert(created.join(',') === '1,8', 'Watching lost its account or repository identity');
        } finally { view.dispose(); }
      }
    }],
    ['Switch accounts for project search and recover from empty results or errors', async () => {
      const view = createFixtureRoot();
      const searches: { accountId: number; query: string }[] = [];
      window.bridge = {
        listHostingAccounts: async () => [account(1), account(2)],
        searchHostingRepositories: async (accountId, query) => {
          searches.push({ accountId, query });
          if (query === 'failure') throw new Error("Project search failed");
          return query === 'project' ? [repository()] : [];
        },
      } as Partial<Bridge> as Bridge;
      try {
        flushSync(() => view.root.render(<AddRepoModal initialWorkspace={WORKSPACE} onAdded={() => {}} onClose={() => {}} onOpenWorkspace={() => {}} />));
        await until(() => searches.length === 1, 'Default account did not load');
        assert(searches[0].query === 'group/subgroup/project', 'Watching an existing workspace lost its nested project path');
        select(view.host, 2);
        await until(() => searches.length === 2, 'Changing the account did not refresh projects');
        assert(searches[1].accountId === 2, 'Search reused the first account');
        const field = element<HTMLInputElement>('[aria-label="Search GitLab projects"]', view.host);
        changeInput(field, 'missing');
        await until(() => view.host.textContent?.includes('No repository matches “missing”.') === true, 'Empty search was not shown');
        changeInput(field, 'failure');
        await until(() => view.host.querySelector('[role="alert"]')?.textContent === 'Couldn’t search your projectsProject search failedTry again', 'Search failure was not shown');
        assert(!view.host.textContent?.includes('No repository matches'), 'A search that failed has not found nothing');
        const failed = searches.length;
        button('Try again', view.host).click();
        await until(() => searches.length === failed + 1 && searches.at(-1)?.query === 'failure', 'Another try must search for the same');
        changeInput(field, 'project');
        await until(() => view.host.querySelector('.modal-repo-row') !== null, 'Search did not recover');
        assert(view.host.querySelector('[role="alert"]') === null && searches.at(-1)?.accountId === 2, 'Recovery lost the selected account');
      } finally { view.dispose(); }
    }],
    ['Show all GitLab accounts in one list, and of each only what is wrong with it', async () => {
      const view = createFixtureRoot();
      const publicServer: HostingServerDto = { provider: 'GITLAB', webBaseUrl: 'https://gitlab.com', apiBaseUrl: 'https://gitlab.com/api/v4' };
      let writes = 0;
      window.bridge = {
        listHostingAccounts: async () => [account(1, publicServer), { ...account(2), connected: false }],
        disconnectHostingAccount: async () => { writes++; },
        connectHostingAccount: async request => { writes++; return account(1, request); },
        connectHostingCliAccount: async request => { writes++; return account(1, request); },
      } as Partial<Bridge> as Bridge;
      try {
        flushSync(() => view.root.render(<GitLabSettings />));
        await until(() => view.host.textContent?.includes('developer-2') === true, 'Saved accounts did not appear');
        assert(element('.setw-row-sub', accountRow(view.host, 'developer-1')).textContent === 'gitlab.com', `One that works says whose it is and no more: ${accountRow(view.host, 'developer-1').textContent}`);
        assert(wrong(view.host, 'developer-1') === null && wrong(view.host, 'developer-2') === 'Signed out', 'One that does not says so first');
        assert(accountRow(view.host, 'developer-2').textContent?.includes('Signed out · gitlab.example.com:8443'), 'and stays with its server');
        button('Sign in', accountRow(view.host, 'developer-2'));
        assert(view.host.querySelectorAll('.setw-card').length === 1 && view.host.querySelector('select') === null && writes === 0, 'Opening settings must not select or change an account');
      } finally { view.dispose(); }
    }],
    ['Disconnect only the chosen GitLab account and retain it after a failure', async () => {
      const view = createFixtureRoot();
      const disconnected: number[] = [];
      let rows = [account(1), account(2)];
      window.bridge = {
        listHostingAccounts: async () => rows,
        disconnectHostingAccount: async id => {
          disconnected.push(id);
          if (disconnected.length === 1) throw new Error('Disconnect failed');
          rows = rows.map(value => value.account.id === id ? { ...value, connected: false } : value);
        },
      } as Partial<Bridge> as Bridge;
      try {
        flushSync(() => view.root.render(<GitLabSettings />));
        await until(() => view.host.textContent?.includes('developer-2') === true, 'Accounts did not load');
        const dialog = () => dialogOf(view.host);
        await pick(view.host, 'developer-2', 'Disconnect…');
        assert(dialog()?.textContent?.startsWith('Disconnect developer-2?') === true && disconnected.length === 0, 'Disconnect must ask first and name the account');
        button('Disconnect', dialog() ?? view.host).click();
        await until(() => dialog()?.querySelector('[role="alert"]')?.textContent === 'Disconnect failed', 'Disconnect failure was not shown');
        assert(wrong(view.host, 'developer-2') === null, 'Failed disconnect removed the account');
        button('Disconnect', dialog() ?? view.host).click();
        await until(() => dialog() === null && wrong(view.host, 'developer-2') === 'Signed out', 'Successful disconnect did not update the row');
        assert(disconnected.join(',') === '2,2' && wrong(view.host, 'developer-1') === null, 'Disconnect changed the wrong account');
        assert(view.host.querySelector('[role="alert"]') === null, 'Successful retry retained the error');
      } finally { view.dispose(); }
    }],
    ['Check permissions for one saved account and distinguish missing scopes from unavailable inspection', async () => {
      const view = createFixtureRoot();
      const checked: number[] = [];
      let failure = false;
      let permissions: HostingPermissionsDto = { status: 'MISSING', scopes: ['read_user'], detail: 'Reconnect with the api permission to load projects.' };
      window.bridge = {
        listHostingAccounts: async () => [account(1), account(2)],
        checkHostingPermissions: async id => {
          checked.push(id);
          if (failure) throw new Error("Reconnect this account");
          return permissions;
        },
      } as Partial<Bridge> as Bridge;
      try {
        flushSync(() => view.root.render(<GitLabSettings />));
        await until(() => view.host.textContent?.includes('developer-2') === true, 'Accounts did not load');
        assert(checked.length === 0 && wrong(view.host, 'developer-1') === null, 'Opening settings must not inspect credentials automatically');
        const chosen = () => accountRow(view.host, 'developer-2');
        await pick(view.host, 'developer-2', 'Check permissions');
        await until(() => wrong(view.host, 'developer-2') === permissions.detail, 'Missing permission report did not appear');
        assert(wrong(view.host, 'developer-1') === null, 'Checking changed the wrong account');

        permissions = { status: 'UNAVAILABLE', scopes: [], detail: 'This server cannot inspect the token; permissions remain unverified.' };
        button('Check again', chosen()).click();
        await until(() => wrong(view.host, 'developer-2') === permissions.detail, 'Unavailable inspection was not distinguished');
        failure = true;
        await pick(view.host, 'developer-2', 'Check permissions');
        await until(() => chosen().querySelector('[role="alert"] > span')?.textContent === 'Not checked. Reconnect this account', 'Check failure did not show its actionable reason');
        assert(wrong(view.host, 'developer-2') === null, 'A failed recheck must clear what an earlier one found');
        failure = false;
        permissions = { status: 'VERIFIED', scopes: ['api'], detail: 'API scope verified; project membership still applies.' };
        await pick(view.host, 'developer-2', 'Check permissions');
        await until(() => chosen().querySelector('.setw-save')?.textContent === 'Checked', 'One that is fine says that it was checked');
        assert(wrong(view.host, 'developer-2') === null && !chosen().textContent?.includes(permissions.detail) && checked.join(',') === '2,2,2,2', 'and nothing else, and only the chosen one was');
      } finally { view.dispose(); }
    }],
    ['Starting a rejected reconnect clears only permission reports on that server', async () => {
      for (const surface of ['settings', 'selector']) {
        const view = createFixtureRoot();
        const login = Promise.withResolvers<HostingConnectionDto>();
        let logins = 0;
        const publicServer: HostingServerDto = { provider: 'GITLAB', webBaseUrl: 'https://gitlab.com', apiBaseUrl: 'https://gitlab.com/api/v4' };
        // Settings says only what is wrong with an account, the list of a dialog also that all is well.
        const permissions: HostingPermissionsDto = surface === 'settings' ? { status: 'MISSING', scopes: [], detail: 'It lacks the api permission' } : { status: 'VERIFIED', scopes: ['api'], detail: 'API permission verified.' };
        const rows = [account(1), account(2), account(3, publicServer)].map(row => ({ ...row, permissions }));
        window.bridge = {
          getGitLabCliStatus: readyCli,
          listHostingAccounts: async () => rows,
          connectHostingCliAccount: async request => { logins++; assert(request.webBaseUrl === SERVER.webBaseUrl, 'Wrong reconnect server'); return login.promise; },
        } as Partial<Bridge> as Bridge;
        const Selector = () => {
          const [selected, setSelected] = useState(1);
          return <GitLabAccounts selected={selected} onSelect={value => setSelected(value.account.id)} />;
        };
        const cleared = () => surface === 'settings'
          ? wrong(view.host, 'developer-1') === null && wrong(view.host, 'developer-2') === null
          : !view.host.textContent?.includes('Permissions verified');
        try {
          flushSync(() => view.root.render(surface === 'settings' ? <GitLabSettings /> : <Selector />));
          await until(() => view.host.textContent?.includes(surface === 'settings' ? permissions.detail : 'Permissions verified') === true, 'Account report did not load');
          if (surface === 'settings') await pick(view.host, 'developer-1', 'Sign in again…');
          else button('Add or reconnect a GitLab account', view.host).click();
          await until(() => view.host.textContent?.includes('Sign in with GitLab') === true, 'Reconnect form did not load');
          if (surface === 'selector') changeInput(element<HTMLInputElement>('[aria-label="GitLab server"]', view.host), SERVER.webBaseUrl);
          await settle(); button('Sign in with GitLab', view.host).click();
          await until(() => logins === 1 && cleared(), 'Starting reconnect retained a stale report');
          login.reject(new Error("Missing api permission"));
          await until(() => view.host.querySelector('[role="alert"]')?.textContent === 'Missing api permission', 'Reconnect rejection did not appear');
          assert(cleared(), 'Rejected reconnect restored a stale report');
          if (surface === 'settings') assert(wrong(view.host, 'developer-3') === permissions.detail, 'Reconnect cleared another server permissions');
          else {
            select(view.host, 2); await settle();
            assert(cleared(), 'Reconnect did not clear the other account on its server');
            select(view.host, 3); await settle();
            assert(view.host.textContent?.includes('Permissions verified'), 'Reconnect cleared another server permissions');
          }
        } finally { view.dispose(); }
      }
    }],
    ['Update and reconnect GitLab accounts on their saved servers', async () => {
      const view = createFixtureRoot();
      const publicServer: HostingServerDto = { provider: 'GITLAB', webBaseUrl: 'https://gitlab.com', apiBaseUrl: 'https://gitlab.com/api/v4' };
      const requests: HostingServerDto[] = [];
      window.bridge = {
        getGitLabCliStatus: readyCli,
        listHostingAccounts: async () => [account(1, publicServer), { ...account(2), connected: false }],
        connectHostingAccount: async request => { requests.push(request); return { ...account(1, request), account: { ...account(1, request).account, login: 'updated-developer' } }; },
        connectHostingCliAccount: async request => { requests.push(request); return account(2, request); },
      } as Partial<Bridge> as Bridge;
      try {
        flushSync(() => view.root.render(<GitLabSettings />));
        await until(() => view.host.textContent?.includes('developer-2') === true, 'Accounts did not load');
        await pick(view.host, 'developer-1', 'Sign in again…');
        assert(field(view.host, 'Server').disabled && field(view.host, 'Server').value === publicServer.webBaseUrl, 'Signing in again lost its saved public server');
        button('Access token', view.host).click(); await settle();
        changeInput(field(view.host, 'Access token'), 'updated-token');
        await settle(); button('Connect', view.host).click();
        await until(() => dialogOf(view.host) === null && view.host.textContent?.includes('updated-developer') === true, 'Updated account was not shown');
        assert(!view.host.textContent?.includes('developer-1'), 'Updating duplicated the previous identity');
        button('Sign in', accountRow(view.host, 'developer-2')).click();
        await until(() => view.host.textContent?.includes('GitLab’s own page opens in your browser') === true, 'Sign in did not open the question');
        assert(field(view.host, 'Server').disabled && field(view.host, 'Server').value === SERVER.webBaseUrl, 'Signing in again lost its saved private server');
        button('Sign in with GitLab', view.host).click();
        await until(() => wrong(view.host, 'developer-2') === null && dialogOf(view.host) === null, 'Reconnected account did not update');
        assert(requests.length === 2 && requests[0].apiBaseUrl === publicServer.apiBaseUrl && requests[1].apiBaseUrl === SERVER.apiBaseUrl, 'Sign-in used the wrong API server');
      } finally { view.dispose(); }
    }],
    ['Keep what is typed for one account when the browser sign-in of another finishes', async () => {
      const view = createFixtureRoot(), login = Promise.withResolvers<HostingConnectionDto>();
      window.bridge = {
        getGitLabCliStatus: readyCli,
        listHostingAccounts: async () => [account(1), { ...account(2), connected: false }],
        connectHostingCliAccount: () => login.promise,
      } as Partial<Bridge> as Bridge;
      try {
        flushSync(() => view.root.render(<GitLabSettings />));
        await until(() => view.host.textContent?.includes('developer-2') === true, 'Accounts did not load');
        button('Sign in', accountRow(view.host, 'developer-2')).click();
        await until(() => view.host.textContent?.includes('GitLab’s own page opens in your browser') === true, 'Sign in did not open the question');
        button('Sign in with GitLab', view.host).click();
        await until(() => dialogOf(view.host)?.textContent?.includes('Waiting for GitLab in your browser') === true, 'It says that it waits for the browser');
        button('Cancel', view.host).click(); await settle();
        await pick(view.host, 'developer-1', 'Sign in again…');
        button('Access token', view.host).click(); await settle();
        const token = field(view.host, 'Access token');
        changeInput(token, 'typed-token');
        login.resolve(account(2));
        await until(() => wrong(view.host, 'developer-2') === null, 'The other account is signed in after all');
        assert(token.isConnected && token.value === 'typed-token', 'What is typed for this one stays');
      } finally { view.dispose(); }
    }],
    ['Add a GitLab account from empty settings and retain existing accounts when adding another', async () => {
      for (const rows of [[], [account(1)]]) {
        const view = createFixtureRoot();
        let connections = 0;
        window.bridge = {
          getGitLabCliStatus: readyCli,
          listHostingAccounts: async () => rows,
          connectHostingCliAccount: async request => {
            connections++;
            return { ...account(2, request), permissions: { status: 'UNAVAILABLE', scopes: [], detail: 'This server cannot inspect the credential scopes.' } };
          },
        } as Partial<Bridge> as Bridge;
        try {
          flushSync(() => view.root.render(<GitLabSettings />));
          const add = rows.length > 0 ? 'Add an account' : 'Add account';
          await until(() => view.host.textContent?.includes(add) === true, 'Add account action did not appear');
          button(add, view.host).click();
          await until(() => view.host.textContent?.includes('GitLab’s own page opens in your browser') === true, 'New account sign-in did not appear');
          assert(connections === 0, 'Opening settings must not sign in');
          assert(!field(view.host, 'Server').disabled && field(view.host, 'Server').value === 'https://gitlab.com', 'New account must allow choosing a server');
          button('Sign in with GitLab', view.host).click();
          await until(() => dialogOf(view.host) === null && view.host.textContent?.includes('developer-2') === true, 'Added account did not appear');
          assert(Number(connections) === 1 && wrong(view.host, 'developer-2') === 'This server cannot inspect the credential scopes.', 'Unverified sign-in must retain its permission report');
          if (rows.length > 0) accountRow(view.host, 'developer-1');
        } finally { view.dispose(); }
      }
    }],
    ['Workspace settings switch only between accounts on the same GitLab server', async () => {
      const view = createFixtureRoot();
      const writes: number[] = [];
      let accountId = 1;
      const binding = () => ({ workspaceId: WORKSPACE.id, accountId, selectedRepositoryId: 8, upstreamRepositoryId: null });
      const bridge: Partial<Bridge> = {
        getGitLabCliStatus: readyCli,
        getAppVersion: async () => ({ version: '1.0.0' }), getAppPreferences: async () => preferences,
        getWorkspaceSettings: async () => { throw new Error('No repository settings needed by this account picker'); },
        listHostingAccounts: async () => [account(1), account(2), account(3, { provider: 'GITLAB', webBaseUrl: 'https://gitlab.com', apiBaseUrl: 'https://gitlab.com/api/v4' })],
        getWorkspaceHosting: async () => binding(),
        setWorkspaceHosting: async (_id: string, selected: number) => { accountId = selected; writes.push(selected); return binding(); },
      };
      window.bridge = bridge as Bridge;
      try {
        flushSync(() => view.root.render(<SettingsWindow section="ws-account" workspace={WORKSPACE} onWorkspacesChanged={() => {}} />));
        await until(() => view.host.querySelector('[aria-label="GitLab account"]') !== null, 'Account picker did not load');
        const picker = element('[aria-label="GitLab account"]', view.host);
        picker.click(); await settle();
        const offered = [...view.host.querySelectorAll('[role="listbox"] [role="option"]')].map(option => option.querySelector('.slate-menu__label')?.textContent);
        assert(shown(picker) === 'developer-1' && offered.join() === 'developer-1,developer-2', `Binding or same-server filter is incorrect: ${shown(picker)}, ${offered.join()}`);
        view.host.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')[1].click();
        await until(() => writes.length === 1 && shown(picker) === 'developer-2', 'New binding was not displayed');
        assert(writes.length === 1 && writes[0] === 2, 'Account change must update the workspace binding');
      } finally { view.dispose(); }
    }],
    ['GitHub workspace settings offer github.com accounts and bind a token-connected one', async () => {
      const view = createFixtureRoot();
      const github: HostingServerDto = { provider: 'GITHUB', webBaseUrl: 'https://github.com', apiBaseUrl: 'https://api.github.com' };
      const workspace = workspaceFixture({ hostingServer: github });
      const writes: number[] = [];
      const tokens: string[] = [];
      let accountId = 4;
      const binding = () => ({ workspaceId: workspace.id, accountId, selectedRepositoryId: 8, upstreamRepositoryId: null });
      const bridge: Partial<Bridge> = {
        getAppVersion: async () => ({ version: '1.0.0' }), getAppPreferences: async () => preferences,
        getWorkspaceSettings: async () => { throw new Error('No repository settings needed by this account picker'); },
        listHostingAccounts: async () => [account(4, github), account(1)],
        connectHostingAccount: async request => { tokens.push(request.token); return account(5, github); },
        getWorkspaceHosting: async () => binding(),
        setWorkspaceHosting: async (_id: string, selected: number) => { accountId = selected; writes.push(selected); return binding(); },
      };
      window.bridge = bridge as Bridge;
      try {
        flushSync(() => view.root.render(<SettingsWindow section="ws-account" workspace={workspace} onWorkspacesChanged={() => {}} />));
        await until(() => view.host.querySelector('[aria-label="GitHub account"]') !== null, 'Account picker did not load');
        const picker = element('[aria-label="GitHub account"]', view.host);
        picker.click(); await settle();
        assert(shown(picker) === 'developer-4' && view.host.querySelectorAll('[role="listbox"] [role="option"]').length === 1, 'Only the workspace server\'s GitHub accounts may be offered');
        picker.click(); await settle();
        button('Add a GitHub account', view.host).click(); await settle();
        changeInput(field(view.host, 'Personal access token'), 'fake-token');
        await settle();
        button('Connect', view.host).click();
        await until(() => writes.length === 1 && dialogOf(view.host) === null, 'The connected account was not bound');
        assert(tokens[0] === 'fake-token' && writes[0] === 5, 'The token must connect an account that the workspace then uses');
      } finally { view.dispose(); }
    }],
  ]);
}
