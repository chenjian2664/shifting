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
import { createRoot } from 'react-dom/client';
import App from '../../App';
import { createPreviewBridge } from '../../agents/fixtures/previewBridge';
import { NO_AGENT_CAPABILITIES } from '../../agents/capabilities';
import { assert, changeInput, runScenarios, settle, until } from '../../fixtures/harness';
import { BUILT_IN } from '../../rules/fixtures/builtInRules';
import type { AgentRuleDto, AppPreferencesDto, Bridge, DevelopmentAutomationDto, HostingConnectionDto, ModelSettingsDto, RepositorySearchResultDto, SetupPreferencesDto, SetupStep, WorkspaceDto } from '../../types';
import SetupFlow from '../SetupFlow';
import { OPEN_SETUP } from '../setup';
import '../../index.css';

const CATALOG: ModelSettingsDto = {
  agents: ['DEVELOPMENT', 'REVIEW'].map(type => ({ type: type as 'DEVELOPMENT' | 'REVIEW', explicit: false,
    configId: 'codex', model: 'sol', modelLabel: 'Sol', label: 'Codex', effort: 'high' })),
  providers: [{ id: 'codex', label: 'Codex', readiness: 'READY', diagnostic: '', selectedModel: 'sol', selectedEffort: 'high',
    capabilities: { ...NO_AGENT_CAPABILITIES, permissionPolicies: ['AUTO', 'CI_AUTOFIX'] },
    models: [{ id: 'sol', name: 'Sol', description: '', efforts: ['high'] }, { id: 'terra', name: 'Terra', description: '', efforts: ['high'] }] }],
  apiKeys: [], keyProviders: [{ name: 'DeepSeek', models: ['deepseek-chat'] }],
};
const PHRASES = { reviewers: 'Answer your reviewers', chores: 'Fix failing checks and conflicts', rerun: 'Rerun checks that failed by chance' };
const DAY = '2026-12-01T08:00:00Z';

const found = (id: number, fullName: string, more: Partial<RepositorySearchResultDto> = {}): RepositorySearchResultDto => {
  const [owner, repo] = fullName.split('/');
  return { id, repository: { owner, repo }, fullName, description: null, visibility: 'public', fork: false, defaultBranch: 'main', upstream: null, existingWorkspaceId: null, pushedAt: DAY, ...more };
};
const REPOSITORIES = [found(1, 'owner/engine', { visibility: 'private', description: 'Runs queries' }), found(2, 'owner/console'), found(3, 'me/engine', { fork: true })];
const workspaceOf = ({ id, repository: { owner, repo } }: RepositorySearchResultDto, lastCodeSyncAt: string | null = DAY): WorkspaceDto => ({
  hostingServer: { provider: 'GITHUB', webBaseUrl: 'https://github.com', apiBaseUrl: 'https://api.github.com' }, id: `workspace-${id}`, name: `${owner}/${repo}`,
  selectedRepositoryId: id, selectedOwner: owner, selectedRepo: repo, upstreamRepositoryId: null, upstreamOwner: null, upstreamRepo: null, monitoredRepositoryId: id, monitoredOwner: owner,
  monitoredRepo: repo, topology: 'DIRECT', defaultBranch: 'main', upstreamDefaultBranch: null, localRepositoryPath: '', lastCodeSyncAt, lastMetadataSyncAt: null, displayOrder: id });

function harness(step: SetupStep = 'GITHUB', available = true, connected = false, revisit = false) {
  let setup: SetupPreferencesDto = { step, assistantEnabled: false };
  let preferences: AppPreferencesDto = { theme: 'SYSTEM', taskRetentionDays: 7, recentRetentionDays: 14, prWarmCount: 30, autoMergeDelayMinutes: 60, focusWindowDays: 2 };
  let models: ModelSettingsDto = { ...CATALOG, providers: CATALOG.providers.map(provider => ({ ...provider, readiness: available ? 'READY' : 'CLI_MISSING' })) };
  let automation: DevelopmentAutomationDto = { level: 'DRAFT_PR', ciLaneId: null };
  let permissions = { startTasks: false, answerTasks: false, changeWork: false, changePullRequests: true, decideForMe: true,
    todayPicks: true, readAsks: true, quietFinishes: true };
  let finished = false;
  let rules: AgentRuleDto[] = Object.values(BUILT_IN);
  let failSave = false;
  let workspaces: WorkspaceDto[] = [];
  /** What was asked of the app and of GitHub, in order. */
  const did: string[] = [];
  const bridge: Partial<Bridge> = {
    ...createPreviewBridge('workspace'),
    getSetupPreferences: async () => setup,
    saveSetupPreferences: async value => { if (failSave) throw new Error('Unable to save setup'); setup = value; return value; },
    getAppPreferences: async () => preferences,
    saveAppPreferences: async value => { preferences = value; document.documentElement.style.colorScheme = value.theme.toLowerCase(); return value; },
    getModelSettings: async () => models,
    refreshModelSettings: async () => models,
    setAgentModel: async (type, configId, model, effort) => {
      did.push(`model ${model}`);
      models = { ...models, agents: models.agents.map(agent => agent.type === type ? { ...agent, configId, model, effort, explicit: true } : agent) };
      return models;
    },
    getDevelopmentAutomation: async () => automation,
    saveDevelopmentAutomation: async value => { automation = value; return value; },
    getAssistantPermissions: async () => permissions,
    saveAssistantPermissions: async value => { did.push('permissions'); permissions = value; return value; },
    getAgentRules: async () => rules,
    turnOnAgentRule: async (id, _step, version) => {
      rules = rules.map(rule => rule.id !== id ? rule : { ...rule, mode: rule.rule.action === 'RERUN' ? 'AUTO' : 'SUGGEST', version: version + 1, since: DAY });
      return rules;
    },
    watchAgentRule: async id => {
      rules = rules.map(rule => rule.id !== id ? rule : { ...rule, mode: 'OBSERVE', version: rule.version + 1, since: DAY });
      return rules;
    },
    getGitHubCliAvailable: async () => ({ available: true }),
    importGitHubCliToken: async () => { connected = true; return { login: 'example' }; },
    listHostingAccounts: async () => [],
    getGitLabCliStatus: async () => ({ ready: true, homebrewAvailable: true }),
    hasPat: async () => connected,
    controlWindow: async () => {},
    getInAppBrowserState: async () => ({ tabs: [], activeTabId: null, spaces: [{ id: 'default', name: 'Work' }], linksSpace: null }),
    onInAppBrowserGitHubLink: () => () => {},
    onInAppBrowserCopied: () => () => {},
    onInAppBrowserState: () => () => {},
    openInAppBrowser: async url => { did.push(`in the app ${url}`); }, openExternal: async url => { did.push(`outside ${url}`); },
    addBrowserGroup: async (name, pages) => { did.push(`group ${name} ${pages.map(({ url, type }) => `${type} ${url}`).join()}`); return 'group'; },
    getWindowState: async () => ({ fullScreen: false, focused: true }),
    onWindowState: () => () => {},
    onCompanionOpenTask: () => () => {},
    setPrAttentionHandled: async () => {}, onPrAttentionUpdated: () => () => {}, onPrNotificationOpen: () => () => {},
    onFindResult: () => () => {}, stopFindInPage: async () => {}, listJiraConnections: async () => [], listJiraAttention: async () => [], getJiraConfig: async () => ({ configured: true }),
    getGoogleStatus: async () => ({ connector: { state: 'MISSING', step: 0, failure: null }, accounts: [], signIn: null }) as unknown as Awaited<ReturnType<Bridge['getGoogleStatus']>>,
    readCompanion: async () => { throw new Error('No iCloud here'); }, getSlackGroupSettings: async () => [],
    listWorkspaces: async () => workspaces, fetchRecentChanges: async () => [],
    searchRepositories: async query => { did.push(`search “${query}”`); return REPOSITORIES.filter(({ fullName }) => fullName.includes(query)); },
    previewWatch: async id => ({ selectedRepositoryId: id, topology: 'DIRECT', forkRequired: false, fingerprint: `routing ${id}` }) as Awaited<ReturnType<Bridge['previewWatch']>>,
    watchRepository: async ({ selectedRepositoryId: id }) => {
      did.push(`watch ${id}`);
      const workspace = workspaceOf(REPOSITORIES.find(each => each.id === id) ?? REPOSITORIES[0], null);
      workspaces = [...workspaces, workspace];
      return workspace;
    },
    removeWorkspace: async id => { did.push(`unwatch ${id}`); workspaces = workspaces.filter(each => each.id !== id); },
    fetchRecent: async () => ({ day: null, rows: [], nextCursor: null, endOfWindow: true, activeDays: [], retentionDays: 14 }),
    fetchAttentionPrs: async () => ({ etag: null, prs: [] }), onPullRequestsSynced: () => () => {},
    getWorkspaceHostingViewer: async () => null,
    fetchWorkspaceHostingAttention: async () => ({ login: null, pullRequests: [] }),
    getUserProfile: async () => { throw new Error('No profile in fixture'); },
    fetchPrs: async () => ({ pullRequests: [], page: 0, pageSize: 50, totalPullRequests: 0, openPullRequests: 0, hasMore: false }),
  };
  window.bridge = bridge as Bridge;
  const host = document.createElement('div'); document.body.append(host);
  let root = createRoot(host);
  function Wizard() {
    const [value, setValue] = useState(setup);
    const [signedIn, setSignedIn] = useState(connected);
    return <SetupFlow initial={value} connected={signedIn} revisit={revisit} onSaved={setValue}
      onConnected={() => setSignedIn(true)} onFinish={() => { finished = true; }} />;
  }
  const render = (app = false) => { flushSync(() => root.render(app ? <App /> : <Wizard />)); };
  const reload = (app = false) => { flushSync(() => root.unmount()); root = createRoot(host); render(app); };
  const dispose = () => { flushSync(() => root.unmount()); host.remove(); document.documentElement.style.colorScheme = ''; };
  const state = () => ({ setup, preferences, automation, permissions, finished, rules, workspaces });
  return { host, render, reload, dispose, state, did, setFailure: (value: boolean) => { failSave = value; },
    setAutomation: (value: typeof automation) => { automation = value; },
    setRules: (value: AgentRuleDto[]) => { rules = value; },
    setWorkspaces: (value: WorkspaceDto[]) => { workspaces = value; },
    setAssistant: (assistantEnabled: boolean) => { setup = { ...setup, assistantEnabled }; },
    ready: () => { models = CATALOG; }, disconnect: () => { connected = false; } };
}
type View = ReturnType<typeof harness>;

/** A step that is passed stays on the page, hidden, so only what shows counts. */
const visible = <T extends Element>(host: HTMLElement, selector: string): T[] => [...host.querySelectorAll<T>(selector)].filter(each => each.checkVisibility());
const has = (host: HTMLElement, label: string) => visible<HTMLButtonElement>(host, 'button').find(each => each.textContent?.trim() === label || each.getAttribute('aria-label') === label);
const button = (host: HTMLElement, label: string): HTMLButtonElement => {
  const shown = has(host, label);
  assert(shown !== undefined, `Missing button: ${label}`);
  return shown;
};
const text = (host: HTMLElement) => host.innerText.replace(/\s+/g, ' ');
const title = (host: HTMLElement, words: string) => until(() => visible(host, 'h1')[0]?.textContent === words, `Missing step: ${words}`);
const click = async (host: HTMLElement, label: string) => { button(host, label).click(); await settle(); };
/** A double click whose second press lands on `then`, which is there by that time. */
const twice = async (host: HTMLElement, label: string, then: string, next: string) => {
  const press = (at: HTMLElement, detail: number) => { for (const type of ['mousedown', 'click']) at.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail })); };
  const clock = Date.now, now = clock(); Date.now = () => now;
  try { press(button(host, label), 1); await title(host, next); await until(() => !button(host, then).disabled, `${then} stayed off`); press(button(host, then), 2); await settle(); }
  finally { Date.now = clock; }
};
const says = (host: HTMLElement) => host.querySelector('.setup-footer > span')?.textContent;
const on = (host: HTMLElement, label: string) => button(host, label).getAttribute('aria-checked') === 'true';
/** The row's second line. */
const under = (host: HTMLElement, name: string) => visible<HTMLElement>(host, '.setw-row').find(row => row.querySelector('.setw-row-title')?.textContent?.startsWith(name))?.querySelector('.setw-row-sub')?.textContent;
/** Which steps have a check mark. */
const checked = (host: HTMLElement) => [...host.querySelectorAll('.setup-sidebar li')].filter(step => step.querySelector('svg') !== null).map(step => step.textContent).join();
const NAMES = { repositories: 'Choose your repositories', agent: 'Connect an agent', automation: 'What Shifting does for you', connections: 'Bring in the rest of your work' };

const with_ = async (view: View, work: () => Promise<void>) => { try { await work(); } finally { view.dispose(); } };

export const run = () => runScenarios([
  ['The code page says what is missing, keeps a typed token, and goes on once someone is signed in', () => {
    const view = harness('GITHUB', true), { host } = view;
    return with_(view, async () => {
      const readPreferences = window.bridge.getAppPreferences;
      window.bridge.getAppPreferences = async () => { throw new Error('Preferences unavailable'); };
      view.render(); await title(host, 'Connect GitHub or GitLab');
      await until(() => host.textContent?.includes('Couldn’t load your preferencesPreferences unavailable') === true, 'Failed preferences say why and offer a retry');
      window.bridge.getAppPreferences = readPreferences;
      await click(host, 'Try again');
      await until(() => has(host, 'Use GitHub CLI login') !== undefined, 'The way in did not show');
      assert(button(host, 'Continue').disabled && says(host) === 'Sign in to one of them to go on.', 'It says why there is no going on');
      const footer = host.querySelector('.setup-footer');
      assert(footer && Math.abs(footer.getBoundingClientRect().bottom - innerHeight) < 2, 'Setup actions stay at the bottom of a short step');
      const importLogin = window.bridge.importGitHubCliToken, reading = Promise.withResolvers<never>();
      window.bridge.importGitHubCliToken = () => reading.promise;
      await click(host, 'Use GitHub CLI login');
      assert(button(host, 'Use GitHub CLI login').ariaBusy === 'true' && !button(host, 'Use GitHub CLI login').disabled, 'The sign-in waits in its button, which keeps its words');
      reading.reject(new Error('The GitHub CLI is signed out'));
      await until(() => visible(host, '.setup-wrong')[0]?.textContent === 'The GitHub CLI is signed out' && text(host).includes('gh auth login'), 'It says why it failed, and what to run');
      window.bridge.importGitHubCliToken = importLogin;
      await click(host, 'Use a token');
      const token = visible<HTMLInputElement>(host, 'input[type="password"]')[0];
      changeInput(token, 'github_pat_short'); await settle();
      assert(text(host).includes('That’s a fine-grained token.'), 'It warns of one that reaches too little');
      await click(host, 'Create a token');
      assert(view.did.join() === 'outside https://github.com/settings/tokens/new?description=Shifting&scopes=repo,read:user', `A web page leaves the app, as the setup has no place for one: ${view.did.join()}`);
      await click(host, 'Use a token'); await click(host, 'Use a token');
      assert(visible<HTMLInputElement>(host, 'input[type="password"]')[0].value === 'github_pat_short', 'What was typed is there again');
      await click(host, 'Use GitHub CLI login');
      await until(() => under(host, 'GitHub') === 'Signed in as example', `Who is signed in: ${under(host, 'GitHub')}`);
      assert(!button(host, 'Continue').disabled && has(host, 'Use GitHub CLI login') === undefined, 'It goes on');
      await click(host, 'Use another account');
      assert(has(host, 'Use GitHub CLI login') !== undefined && !button(host, 'Continue').disabled, 'Another can take its place');
      await click(host, 'Cancel'); await click(host, 'Continue'); await title(host, NAMES.repositories);
    });
  }],
  ['Without the GitHub CLI a token is the way in, and it is looked for again', () => {
    const view = harness('GITHUB'), { host } = view;
    return with_(view, async () => {
      let available = false;
      window.bridge.getGitHubCliAvailable = async () => ({ available });
      view.render();
      await until(() => text(host).includes('brew install gh && gh auth login'), 'How to get it');
      assert(has(host, 'Use GitHub CLI login') === undefined && button(host, 'Use a token').dataset.variant === 'default', 'The token has the filled button');
      available = true; await click(host, 'Check again');
      await until(() => has(host, 'Use GitHub CLI login') !== undefined, 'Found');
    });
  }],
  ['Repositories act at once: a copy is told, a fork asks, one from before asks before it goes, and quick changes keep their order', () => {
    const view = harness('REPOSITORIES', true, true), { host } = view;
    view.setWorkspaces([workspaceOf(REPOSITORIES[1])]);
    return with_(view, async () => {
      view.render(); await title(host, NAMES.repositories);
      await until(() => has(host, 'owner/engine') !== undefined, 'The list did not load');
      const names = () => visible(host, '[role="switch"]').map(each => each.getAttribute('aria-label')).join();
      assert(names() === 'owner/console,owner/engine,me/engine', `The one that is on stands on top, once: ${names()}`);
      assert(on(host, 'owner/console') && !on(host, 'owner/engine') && under(host, 'owner/engine')?.startsWith('Runs queries · ') && under(host, 'me/engine')?.startsWith('Fork · '), 'Nothing is switched on beforehand');
      assert(text(host).includes('Until you turn a private GitHub repository on, Shifting reads only its line in this list.'), 'What is read of a private one');
      const watch = window.bridge.watchRepository, slow = Promise.withResolvers<void>();
      window.bridge.watchRepository = async command => { await slow.promise; return watch(command); };
      await click(host, 'owner/engine');
      assert(on(host, 'owner/engine') && button(host, 'Continue').disabled, 'A switch on its way holds Continue');
      await click(host, 'owner/engine');
      slow.resolve();
      await until(() => !button(host, 'Continue').disabled, 'Both changes ran');
      assert(view.did.slice(1).join() === 'watch 1,unwatch workspace-1' && !on(host, 'owner/engine'), `One after the other: ${view.did.join()}`);
      assert(under(host, 'owner/engine') === 'Its copy stays on this Mac.', 'What is left of it');
      await click(host, 'owner/engine');
      await until(() => under(host, 'owner/engine') === 'Copying to this Mac…', `Where its copy is: ${under(host, 'owner/engine')}`);
      assert(!button(host, 'Continue').disabled, 'Continue waits for no copy');
      assert(names() === 'owner/console,owner/engine,me/engine', 'It keeps its place under the hand');
      const clock = Date.now; Date.now = () => clock() + 61_000;
      try { await until(() => under(host, 'owner/engine') === 'Not copied yet' && has(host, 'Try again') !== undefined, 'A copy that takes long offers another try'); }
      finally { Date.now = clock; }
      view.setWorkspaces(view.state().workspaces.map(each => ({ ...each, lastCodeSyncAt: DAY })));
      await until(() => under(host, 'owner/engine')?.startsWith('Runs queries') === true, 'Copied');
      view.did.length = 0;
      await click(host, 'owner/console');
      const dialog = () => document.querySelector<HTMLElement>('dialog[open]');
      assert(dialog()?.textContent?.includes('Unwatch owner/console?') && on(host, 'owner/console') && view.did.length === 0, 'One from before the setup asks first');
      button(document.body, 'Unwatch').click(); await until(() => !on(host, 'owner/console'), 'Then it goes');
      assert(view.did.join() === 'unwatch workspace-2', view.did.join());
      window.bridge.previewWatch = async () => { throw new Error('GitHub is slow'); };
      await click(host, 'me/engine');
      await until(() => dialog()?.textContent?.includes('Couldn’t check the repository routing') === true, 'A fork has a choice to make');
      assert(!on(host, 'me/engine'), 'and is off until it is made');
      dialog()?.dispatchEvent(new Event('cancel', { cancelable: true })); await settle();
      assert(document.querySelector('dialog[open] .modal__search') === null, 'Escape leads back to the page, not to another search');
    });
  }],
  ['Repositories are searched, a host that fails says so beside the other, and the first list is asked for once', () => {
    const view = harness('REPOSITORIES', true, true), { host } = view;
    return with_(view, async () => {
      window.bridge.listHostingAccounts = async () => [{ account: { id: 7, instanceId: 1, remoteId: '1', login: 'me' }, instance: { id: 1, provider: 'GITLAB', webBaseUrl: 'https://gitlab.com', apiBaseUrl: '' }, connected: true, permissions: null }];
      let fails = true;
      window.bridge.searchHostingRepositories = async () => { if (fails) throw new Error('GitLab is away'); return [{ id: 70, instanceId: 1, remoteId: '7', fullPath: 'group/part/api', webUrl: '', httpCloneUrl: '', sshCloneUrl: null, defaultBranch: 'main' }]; };
      window.bridge.createHostingWorkspace = async (accountId, id) => { view.did.push(`gitlab ${accountId} ${id}`);
        return { ...workspaceOf(found(7, 'x/x')), id: 'gitlab', hostingServer: { provider: 'GITLAB', webBaseUrl: 'https://gitlab.com', apiBaseUrl: '' }, monitoredOwner: 'group/part', monitoredRepo: 'api' }; };
      view.render(); await until(() => has(host, 'owner/engine') !== undefined && text(host).includes('Couldn’t read your GitLab repositories GitLab is away'), 'GitHub’s rows stand beside what GitLab says');
      fails = false; await click(host, 'Try again');
      await until(() => has(host, 'group/part/api') !== undefined, 'Read again');
      await click(host, 'group/part/api'); await until(() => view.did.at(-1) === 'gitlab 7 70' && on(host, 'group/part/api'), 'GitLab has its own way in');
      view.did.length = 0;
      const search = visible<HTMLInputElement>(host, '[aria-label="Search repositories"]')[0];
      changeInput(search, 'cons'); await settle();
      assert(has(host, 'owner/console') !== undefined && has(host, 'owner/engine') === undefined && has(host, 'group/part/api') !== undefined, 'What is known already matches at once, and what was switched on stays');
      await until(() => view.did.join() === 'search “cons”', 'Then the host is asked');
      changeInput(search, ''); await until(() => has(host, 'owner/engine') !== undefined, 'All of them again');
      await click(host, 'Continue'); await title(host, NAMES.agent); await click(host, 'Back'); await title(host, NAMES.repositories);
      await new Promise(resolve => { setTimeout(resolve, 300); });
      assert(view.did.join() === 'search “cons”', `The first list is kept: ${view.did.join()}`);
    });
  }],
  ['An agent has to be ready; its key form keeps what was typed, and a model is saved as it is picked or where there was none', () => {
    const view = harness('AGENT', false, true), { host } = view;
    return with_(view, async () => {
      const refresh = window.bridge.refreshModelSettings, checking = Promise.withResolvers<void>();
      window.bridge.refreshModelSettings = async (...args) => { await checking.promise; return refresh(...args); };
      view.render(); await title(host, NAMES.agent);
      await until(() => says(host) === 'Looking for your agents…', 'It says what it waits for');
      assert(!button(host, 'Back').disabled && !button(host, 'Continue without an agent').disabled, 'The ways on stay open meanwhile');
      checking.resolve(); window.bridge.refreshModelSettings = refresh;
      await until(() => says(host) === 'One of them has to be ready to go on.' && button(host, 'Continue').disabled, 'Missing agents cannot unlock setup');
      await click(host, 'Add key');
      const fields = () => visible<HTMLInputElement>(host, '.setup-fold input');
      assert(document.activeElement === fields()[0] && text(host).includes('Your key is encrypted on this Mac.'), 'The form opens with the keyboard in it');
      const sent = Promise.withResolvers<ModelSettingsDto>(); let keys = 0;
      window.bridge.addModelApiKey = () => { keys += 1; return sent.promise; };
      changeInput(fields()[0], 'Personal'); changeInput(fields()[1], 'wrong-key'); await settle();
      await click(host, 'Validate and save key'); await click(host, 'Validate and save key');
      assert(keys === 1 && button(host, 'Validate and save key').ariaBusy === 'true' && button(host, 'Back').disabled, 'It is sent once, and its page stays');
      sent.reject(new Error('DeepSeek refused this key'));
      await until(() => visible(host, '.setup-fold [role="alert"]')[0]?.textContent === 'DeepSeek refused this key', 'A refused key says why in its form');
      await click(host, 'Back'); await title(host, NAMES.repositories); await click(host, 'Continue'); await title(host, NAMES.agent);
      assert(fields()[1].value === 'wrong-key', 'It is there again to be put right');
      view.ready(); await click(host, 'Check again');
      await until(() => !button(host, 'Continue').disabled, 'Found');
      await click(host, 'Continue'); await title(host, NAMES.automation);
      assert(view.did.filter(each => each.startsWith('model')).join() === 'model sol', 'Where nothing was chosen, what the page shows is saved');
      await click(host, 'Back'); await click(host, 'Development model'); (visible<HTMLElement>(host, '[role="option"]').find(each => each.textContent?.includes('Terra')))?.click();
      await until(() => view.did.at(-1) === 'model terra', 'A pick is saved at once');
      view.did.length = 0; await click(host, 'Continue'); await title(host, NAMES.automation);
      assert(view.did.length === 0, 'and Continue saves no other over it');
    });
  }],
  ['Automation is drawn on, only Continue turns it on, and the Assistant may then start tasks', () => {
    const view = harness('AUTOMATION', true, true), { host } = view;
    return with_(view, async () => {
      view.render(); await title(host, NAMES.automation);
      await until(() => has(host, PHRASES.reviewers) !== undefined, 'The rules did not load');
      assert(visible(host, '[role="switch"]').map(each => each.getAttribute('aria-label')).join() === [...Object.values(PHRASES), 'Assistant'].join(), 'In this order');
      assert([...Object.values(PHRASES), 'Assistant'].every(name => on(host, name)), 'Each of them is on unless the user switches it off');
      assert(says(host) === 'Continue turns on what is on here.' && has(host, 'Skip the rest') === undefined, 'Skipping would leave off what is drawn on');
      const slider = visible<HTMLInputElement>(host, '.agt-auto-inline input[type="range"]')[0];
      assert(slider.value === '0' && slider.max === '3', 'Automation must start at Auto-Draft PR, its lowest step');
      const labels = visible(host, '.setw-automation-labels span'), stops = visible(host, '.agt-auto-slider__knob, .agt-auto-slider__dot');
      const centers = stops.map(stop => stop.getBoundingClientRect()).map(rect => rect.left + rect.width / 2).sort((a, b) => a - b);
      assert(labels.map(label => label.textContent).join('|') === 'Draft PR|Fix CI|Fix reviews|Merge' && labels.every((label, index) => Math.abs(label.getBoundingClientRect().left - centers[index]) < 1), 'All four stops have names, under them');
      await click(host, PHRASES.rerun);
      assert(view.state().rules.every(rule => rule.mode === 'OBSERVE') && !view.state().setup.assistantEnabled, 'Nothing is on before Continue');
      await click(host, 'Continue'); await title(host, NAMES.connections);
      assert(view.state().rules.map(rule => rule.mode).join() === 'SUGGEST,SUGGEST,OBSERVE,OBSERVE,OBSERVE,OBSERVE,OBSERVE', 'What stayed on is turned on, and nothing else');
      assert(view.state().rules[2].version > BUILT_IN.rerun.version, 'The one switched off is answered too, so nothing asks about it again');
      assert(view.state().setup.assistantEnabled && view.state().permissions.startTasks && !view.state().permissions.answerTasks && view.state().permissions.decideForMe, 'The Assistant may start tasks when asked; the rest stays as it was');
      assert(checked(host) === 'Code,Agent,Automation', `Only what was done is checked: ${checked(host)}`);
      // Quit here, started again and gone back: what was answered shows, not what the first page offers.
      view.reload(); await title(host, NAMES.connections);
      assert(button(host, 'Back').disabled, 'Where Back leads is known once the agents are');
      await until(() => !button(host, 'Back').disabled, 'Setup did not load'); await click(host, 'Back'); await title(host, NAMES.automation);
      assert(Object.values(PHRASES).map(name => on(host, name)).join() === 'true,true,false' && on(host, 'Assistant'), 'What was switched off stays off');
      view.did.length = 0; await click(host, 'Assistant'); await click(host, 'Continue'); await title(host, NAMES.connections);
      assert(!view.state().setup.assistantEnabled && view.did.length === 0 && !text(host).includes('Ask the Assistant'), 'Off again, its key is not offered');
    });
  }],
  ['Connections open their pages here, links leave the app, and Slack waits for the end', () => {
    const view = harness('CONNECTIONS', true, true), { host } = view;
    return with_(view, async () => {
      view.render(); await title(host, NAMES.connections);
      const row = (name: string) => visible<HTMLElement>(host, '.setw-row').find(each => each.textContent?.startsWith(name)) as HTMLElement;
      await until(() => row('Jira') !== undefined, 'The list did not show');
      const jira = button(row('Jira'), 'Connect'); jira.click(); await title(host, 'Jira');
      assert(has(host, 'Continue') === undefined && has(host, 'Back') !== undefined, 'Only Back leads on');
      await until(() => has(host, 'Add account') !== undefined, 'Its own page');
      assert(visible(host, 'a[href^="#"]').length === 0, 'Links to other settings are left out');
      window.bridge.connectJira = async () => ({ id: 'j', authType: 'oauth', tokenEmail: null, state: 'pending', account: null, sites: [], authorizationUrl: 'https://auth.example.com', pairingCode: null, error: null, duplicateOf: null });
      window.bridge.listJiraConnections = async () => [await window.bridge.connectJira()];
      await click(host, 'Add account'); await click(document.body, 'Sign in with Jira');
      await until(() => view.did.includes('outside https://auth.example.com'), `The browser has it: ${view.did.join()}`);
      await click(host, 'Back'); await title(host, NAMES.connections);
      assert(document.activeElement === jira, 'The keyboard is back where it was');
      await until(() => under(host, 'Jira') === 'Waiting for your browser', `The row says where it stands: ${under(host, 'Jira')}`);
      button(row('Slack'), 'Connect').click(); await settle();
      assert(under(host, 'Slack') === 'Opens after the setup' && !view.state().finished && view.state().setup.step === 'CONNECTIONS', 'Slack ends nothing');
      await click(host, 'Don’t open'); assert(under(host, 'Slack')?.startsWith('Answer on Home.'), 'It is taken back');
      button(row('Slack'), 'Connect').click(); await settle();
      await click(host, 'Open Shifting');
      assert(view.state().finished && view.state().setup.step === 'COMPLETE' && view.did.at(-1) === 'group Slack slack https://app.slack.com', `At the end it opens: ${view.did.join()}`);
    });
  }],
  ['Opened again, every page shows what holds and changes only what the user changes', () => {
    const view = harness('COMPLETE', true, true, true), { host } = view;
    view.setAssistant(true);
    view.setRules([BUILT_IN.answer, { ...BUILT_IN.fix, mode: 'AUTO', version: 4 }, { ...BUILT_IN.rerun, removed: true }, BUILT_IN.merge]);
    view.setAutomation({ level: 'CI_FIX', ciLaneId: 'removed-lane' });
    view.setWorkspaces([workspaceOf(REPOSITORIES[1])]);
    return with_(view, async () => {
      view.render(); await title(host, 'Connect GitHub or GitLab');
      await until(() => checked(host) === 'Repositories,Agent,Automation', `What is set up already: ${checked(host)}`);
      assert(has(host, 'Close setup') !== undefined && has(host, 'Skip the rest') === undefined, 'It closes from the first page on');
      for (const name of [NAMES.repositories, NAMES.agent, NAMES.automation]) { await click(host, 'Continue'); await title(host, name); }
      assert(Object.values(PHRASES).map(name => on(host, name)).join() === 'false,true,false' && on(host, 'Assistant'), 'Each switch shows how it stands');
      assert(!button(host, 'Continue').disabled && says(host) === '', 'A repair agent that is gone is asked about in Settings, not here');
      view.did.length = 0; await click(host, PHRASES.reviewers); await click(host, 'Continue'); await title(host, NAMES.connections);
      assert(view.state().rules.map(rule => `${rule.mode} ${rule.version}`).join() === 'SUGGEST 2,AUTO 4,OBSERVE 1,OBSERVE 1', 'Only the one the user switched is saved');
      assert(view.did.length === 0 && !view.state().permissions.startTasks && view.state().automation.ciLaneId === 'removed-lane', 'What they took from the Assistant stays taken');
      assert(view.state().setup.step === 'COMPLETE', 'Explicit revisits must not erase completion');
      await click(host, 'Close setup'); assert(view.state().finished, 'It closes');
    });
  }],
  ['A resumed agent step keeps fresh readiness when initial preferences finish later', () => {
    const view = harness('AGENT', false, true), { host } = view;
    return with_(view, async () => {
      const staleCatalog = await window.bridge.getModelSettings();
      const preferences = Promise.withResolvers<AppPreferencesDto>(), catalog = Promise.withResolvers<ModelSettingsDto>();
      window.bridge.getAppPreferences = () => preferences.promise;
      window.bridge.getModelSettings = () => catalog.promise;
      const refresh = window.bridge.refreshModelSettings;
      let refreshed = false;
      window.bridge.refreshModelSettings = async (...args) => { const value = await refresh(...args); refreshed = true; return value; };
      view.ready(); view.render(); await title(host, NAMES.agent);
      await until(() => refreshed, 'The resumed step did not probe its agents'); await settle();
      assert(button(host, 'Continue').disabled, 'Pending initial preferences must keep Continue disabled');
      catalog.resolve(staleCatalog); preferences.resolve(view.state().preferences);
      await until(() => host.querySelector('.setup-body') !== null, 'Initial preferences did not finish');
      assert(!button(host, 'Continue').disabled, 'Delayed cached readiness must not overwrite the usable probe result');
    });
  }],
  ['Without an agent the setup goes on, Back leads to where it came from, and it stays completed on reopening the app', () => {
    const view = harness('AGENT', false, true), { host } = view;
    return with_(view, async () => {
      view.render(); await until(() => has(host, 'Continue without an agent')?.disabled === false, 'Setup did not load');
      await click(host, 'Continue without an agent'); await title(host, NAMES.connections);
      assert(checked(host) === 'Code', `A step that was passed keeps its number: ${checked(host)}`);
      await click(host, 'Back'); await title(host, NAMES.agent);
      await click(host, 'Continue without an agent'); await title(host, NAMES.connections); await click(host, 'Open Shifting');
      assert(view.state().setup.step === 'COMPLETE' && !view.state().setup.assistantEnabled && view.state().rules.every(rule => rule.mode === 'OBSERVE'), 'It completes without enabling features');
      window.location.hash = '#/recent'; view.render(true);
      await until(() => host.querySelector('.app-sidebar') !== null, 'App did not open');
      assert(host.querySelector('.setup-shell') === null && host.querySelector('[aria-label="Assistant"]') === null, 'Completed setup and unavailable Assistant remain hidden');
      view.disconnect(); view.reload(true); await title(host, 'Connect GitHub or GitLab');
      assert(host.querySelector('.setup-sidebar ol') === null && host.querySelector('.setup-footer') === null, 'Signed out of GitHub, only that is asked');
      window.dispatchEvent(new Event(OPEN_SETUP)); await until(() => host.querySelector('.setup-sidebar ol') !== null, 'The setup opens again');
      await until(() => has(host, 'Continue') !== undefined && host.querySelector('.setup-low button') !== null, 'It did not load');
      assert(checked(host) === '', `A page that was passed has no check mark later either: ${checked(host)}`);
      await click(host, 'Close setup');
      assert(host.querySelector('.setup-sidebar ol') === null, 'Explicitly opened setup closes');
    });
  }],
  ['The second press of a double one never answers the next page', () => {
    const view = harness('AGENT', false, true), { host } = view;
    // With chat to come, Connections is not the last page.
    Object.assign(window.bridge, { signInServer: 'chat.example.com' });
    return with_(view, async () => {
      view.render(); await until(() => has(host, 'Continue without an agent')?.disabled === false, 'Setup did not load');
      await twice(host, 'Continue without an agent', 'Skip the rest', NAMES.connections);
      assert(view.state().setup.step === 'CONNECTIONS' && !view.state().finished, 'Going on without an agent is not skipping the rest');
      const jira = () => visible<HTMLElement>(host, '.setw-row').find(row => row.textContent?.startsWith('Jira'))?.querySelector('button');
      jira()?.click(); await until(() => jira() === undefined, 'Jira’s page did not open');
      await twice(host, 'Back', 'Back', NAMES.connections);
      assert(jira() !== undefined && view.state().setup.step === 'CONNECTIONS', 'Back from it leads to the list, and no further');
      jira()?.click(); await until(() => jira() === undefined, 'It did not open again');
      const page = document.activeElement;
      assert(page?.classList.contains('setup-inner') === true && getComputedStyle(page).outlineStyle === 'none', 'The page has the keyboard, and no frame around it');
      const enter = () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const clock = Date.now, now = clock(); Date.now = () => now;
      try {
        button(host, 'Back').focus(); assert(enter() === true, 'The first Return counts');
        await click(host, 'Back');
        assert(document.activeElement === jira() && enter() === false, 'Return pressed twice does not open it again');
      }
      finally { Date.now = clock; }
      view.ready(); view.reload(); await until(() => has(host, 'Back')?.disabled === false, 'Setup did not load again'); await click(host, 'Back'); await title(host, NAMES.automation); await click(host, 'Back'); await title(host, NAMES.agent);
      await twice(host, 'Continue', 'Continue', NAMES.automation);
      assert(view.state().setup.step === 'AUTOMATION' && view.state().rules.every(rule => rule.mode === 'OBSERVE'), 'Nothing is turned on before its page was seen');
    });
  }],
  ['Skipping, the theme, and a save that failed', () => {
    const view = harness('REPOSITORIES', true, true), { host } = view;
    return with_(view, async () => {
      view.render(); await until(() => has(host, 'Skip the rest') !== undefined, 'Setup did not load');
      const savePreferences = window.bridge.saveAppPreferences;
      const look = (name: string) => visible<SVGElement>(host, `.setup-look [aria-label="${name}"]`)[0].closest('button') as HTMLButtonElement;
      window.bridge.saveAppPreferences = async () => { throw new Error('The disk is full'); };
      look('Dark').click();
      await until(() => host.querySelector('.setup-low .setw-unsaved > span')?.textContent === 'Not saved. The disk is full', 'A theme that was not saved says why under the choice');
      assert(look('System').ariaChecked === 'true', 'and the one that holds stays picked');
      window.bridge.saveAppPreferences = savePreferences; look('Dark').click(); await settle();
      assert(view.state().preferences.theme === 'DARK', 'Theme is applied immediately');
      const save = window.bridge.saveSetupPreferences, slow = Promise.withResolvers<void>();
      window.bridge.saveSetupPreferences = async value => { await slow.promise; return save(value); };
      view.setFailure(true); await click(host, 'Continue');
      const back = button(host, 'Back');
      assert(button(host, 'Continue').ariaBusy === 'true' && !button(host, 'Continue').disabled && back.disabled && back.ariaBusy !== 'true', 'Only the pressed button waits; the others are off');
      slow.resolve(); await until(() => !back.disabled, 'The answer lets them go again');
      window.bridge.saveSetupPreferences = save;
      assert(says(host)?.includes('Unable to save setup') === true && visible(host, 'h1')[0].textContent === NAMES.repositories, 'Failed persistence says why beside the button and cannot advance');
      view.setFailure(false); await click(host, 'Skip the rest');
      assert(view.state().finished && view.state().setup.step === 'COMPLETE' && !view.state().setup.assistantEnabled, 'Skipping turns nothing on');
    });
  }],
  ['A GitLab account opens Workspaces without a GitHub PAT and survives reopening', () => {
    const view = harness('COMPLETE', false), { host } = view;
    let account: HostingConnectionDto | null = null;
    let githubReads = 0;
    window.bridge.listHostingAccounts = async () => account === null ? [] : [account];
    window.bridge.connectHostingAccount = async server => {
      account = { account: { id: 1, instanceId: 1, remoteId: '42', login: 'developer' }, instance: { id: 1, ...server }, connected: true, permissions: null };
      return account;
    };
    window.bridge.listRetiredWorkspaces = async () => [];
    window.bridge.searchHostingRepositories = async () => [];
    window.bridge.listCherryPickExecutions = async () => [];
    window.bridge.getUserProfile = async () => { githubReads++; throw new Error('GitHub must not load'); };
    return with_(view, async () => {
      window.location.hash = '#/home'; view.render(true);
      await until(() => has(host, 'Connect') !== undefined, 'Code hosting connection did not appear');
      await click(host, 'Connect');
      await until(() => visible(host, '[aria-label="GitLab personal access token"]').length === 1, 'GitLab form did not load');
      changeInput(visible<HTMLInputElement>(host, '[aria-label="GitLab personal access token"]')[0], 'test-token'); await settle();
      await click(host, 'Connect GitLab');
      await until(() => host.querySelector('.ws-head h1')?.textContent === 'Workspaces', `Workspaces did not appear: ${host.textContent}`);
      assert(window.location.hash === '#/workspaces' && githubReads === 0, 'GitLab-only setup must open Workspaces without fetching GitHub profile');
      view.reload(true); await until(() => host.querySelector('.ws-head h1')?.textContent === 'Workspaces', 'Workspaces did not reopen');
      assert(host.querySelector('.setup-shell') === null && githubReads === 0, 'Stored GitLab account must satisfy startup readiness');
      const create = host.querySelector<HTMLButtonElement>('.ws-watch');
      assert(create !== null, 'Missing Watch a repository'); create.click(); await settle();
      assert(host.querySelector('[aria-label="Search GitLab projects"]') !== null, 'GitLab-only users must start repository search on GitLab');
    });
  }],
]);
