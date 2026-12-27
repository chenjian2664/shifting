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

import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import SettingsWindow from '../SettingsWindow';
import AppSidebar from '../../AppSidebar';
import { FocusBreakProvider } from '../../focus/FocusBreakProvider';
import { JIRA_CHANGED, type JiraConnection, type JiraTokenRequest } from '../../jira/contracts';
import type { AppPreferencesDto, Bridge, QuietHoursDto } from '../../types';
import { settingsLocationFromRoute, settingsRoute, type SettingsSection } from '../routes';
import { assert, changeInput, settle, element as requiredElement, runScenarios } from '../../fixtures/harness';
import '../../css/base.css';
import '../../css/settings-window.css';

const connected: JiraConnection = { id: 'work', authType: 'oauth', tokenEmail: null, state: 'connected', account: { accountId: 'alex', displayName: 'Alex Chen', email: 'alex@example.org' }, sites: [{ id: 'engineering', name: 'Engineering', url: 'https://company.atlassian.net' }], authorizationUrl: null, pairingCode: null, error: null, duplicateOf: null };
const pending: JiraConnection = { id: 'new', authType: 'oauth', tokenEmail: null, state: 'pending', account: null, sites: [], authorizationUrl: 'https://auth.example.test/start/new', pairingCode: 'ABCD1234', error: null, duplicateOf: null };
const tokenConnected: JiraConnection = { ...connected, id: 'token-account', authType: 'api_token', tokenEmail: 'alex@example.org' };
let root: Root | null = null;
let accounts: JiraConnection[] = [];
let reads = 0;
let opened: string[] = [];
let removed: string[] = [];
let refreshIds: string[] = [];
let changedEvents = 0;
let nextRefresh: (value: JiraConnection) => Promise<JiraConnection>;
let nextToken: (request: JiraTokenRequest, id?: string) => Promise<JiraConnection>;
let tokenRequests: { request: JiraTokenRequest; id?: string }[] = [];
let quietHours: QuietHoursDto;
let quietWrites: QuietHoursDto[] = [];
let nextQuietSave: (value: QuietHoursDto) => Promise<QuietHoursDto>;
const originalTimeout = window.setTimeout.bind(window);
const originalClearTimeout = window.clearTimeout.bind(window);
const originalNow = Date.now;
let now = originalNow();
let nextTimer = -1;
const jobs = new Map<number, { run: () => void; delay: number }>();
const button = (label: string, scope: ParentNode = document) => {
  const result = [...scope.querySelectorAll<HTMLButtonElement>('button')].find(value => value.textContent?.trim() === label || value.getAttribute('aria-label') === label);
  assert(result !== undefined, `Missing button: ${label}`); return result;
};
/** An account's row, which stands where the account does among the others. */
const row = (id: string) => {
  const value = document.querySelectorAll('.jira-account__avatar')[accounts.findIndex(account => account.id === id)]?.closest<HTMLElement>('.setw-row');
  assert(value != null, `Missing account: ${id}`); return value;
};
/** What is said of an account, with the code its sign-in asks for. */
const says = (id: string) => { const next = row(id).nextElementSibling; return `${row(id).textContent} ${next?.matches('.jira-account__pairing') ? next.textContent : ''}`; };
const menuOf = (id: string) => requiredElement<HTMLButtonElement>('[aria-haspopup="menu"]', row(id), `Missing menu: ${id}`);
async function pick(id: string, item: string) { menuOf(id).click(); await settled(); button(item, row(id)).click(); await settled(); }
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]');
const input = (label: string) => { const element = [...document.querySelectorAll('label')].find(value => value.textContent === label); const result = document.getElementById(element?.htmlFor ?? ''); assert(result instanceof HTMLInputElement, `Missing input: ${label}`); return result; };
async function settled() { await settle(); await settle(); }
async function advancePoll(by?: number) {
  const entry = jobs.entries().next().value; assert(entry !== undefined, 'A pending sign-in should schedule a check');
  const [id, job] = entry; jobs.delete(id); now += by ?? job.delay; job.run(); await settled();
}
function unmount() { root?.unmount(); root = null; }
function dispose() { unmount(); jobs.clear(); window.setTimeout = originalTimeout; window.clearTimeout = originalClearTimeout; Date.now = originalNow; }

export async function mountPreview(values: JiraConnection[] = [connected, { ...connected, id: 'personal', account: { accountId: 'personal', displayName: 'Alex Chen', email: 'alex@example.net' }, sites: [{ id: 'personal-site', name: 'Personal projects', url: 'https://alex.atlassian.net' }] }, pending], configured = true) {
  dispose(); document.body.innerHTML = ''; accounts = values.map(value => ({ ...value })); reads = 0; opened = []; removed = []; refreshIds = []; changedEvents = 0; tokenRequests = []; now = originalNow();
  quietHours = { enabled: true, startMinute: 1380, endMinute: 420 }; quietWrites = []; nextQuietSave = async value => value;
  window.location.hash = settingsRoute('jira');
  window.setTimeout = ((handler: TimerHandler, delay = 0, ...args: unknown[]) => {
    if (typeof handler === 'function' && delay >= 2_000 && delay <= 15_000) { const id = nextTimer--; jobs.set(id, { run: () => handler(...args), delay }); return id; }
    return originalTimeout(handler, delay, ...args);
  }) as typeof window.setTimeout;
  window.clearTimeout = id => { if (typeof id === 'number') jobs.delete(id); originalClearTimeout(id); };
  Date.now = () => now;
  nextRefresh = async value => ({ ...connected, id: value.id });
  nextToken = async (request, id) => ({ ...tokenConnected, id: id ?? tokenConnected.id, tokenEmail: request.email });
  const saveToken = async (request: JiraTokenRequest, id?: string) => { tokenRequests.push({ request, id }); const value = await nextToken(request, id); accounts = [...accounts.filter(account => account.id !== value.id), value]; return value; };
  let preferences: AppPreferencesDto = { taskRetentionDays: 7, recentRetentionDays: 14, prWarmCount: 30, autoMergeDelayMinutes: 60, focusWindowDays: 2, theme: 'SYSTEM' };
  const fake = {
    getAppVersion: async () => ({ version: '0.4.0' }),
    getAppPreferences: async () => ({ ...preferences }),
    saveAppPreferences: async value => { preferences = value; return { ...preferences }; },
    getQuietHours: async () => ({ ...quietHours }),
    getLidClosed: async () => ({ mode: 'SLEEP', permitted: false, holding: false, stoppedBy: 'NONE', batteryPercent: null, runningTasks: 0 }),
    listOldWorkspaceFolders: async () => [],
    saveQuietHours: async (value: QuietHoursDto) => { quietWrites.push(value); quietHours = await nextQuietSave(value); return { ...quietHours }; },
    getGoogleStatus: async () => ({ connector: { state: 'MISSING' as const, step: 0, failure: null }, accounts: [], signIn: null }),
    getGitHubAccount: async () => ({ configured: false, source: 'PERSONAL_ACCESS_TOKEN' as const }),
    getJiraConfig: async () => ({ configured }),
    getSourceLimits: async () => [],
    listJiraConnections: async () => { reads += 1; return accounts.map(value => ({ ...value })); },
    connectJira: async () => { accounts.push({ ...pending }); return { ...pending }; },
    connectJiraToken: (request: JiraTokenRequest) => saveToken(request),
    replaceJiraToken: (id: string, request: JiraTokenRequest) => saveToken(request, id),
    reconnectJira: async (id: string) => { const previous = accounts.find(value => value.id === id); assert(previous !== undefined, 'Reconnect keeps the existing ID'); const value: JiraConnection = { ...previous, state: 'pending' as const, error: null, authorizationUrl: `https://auth.example.test/start/${id}/new`, pairingCode: 'WXYZ5678' }; accounts = accounts.map(account => account.id === id ? value : account); return value; },
    refreshJiraConnection: async (id: string) => { refreshIds.push(id); const existing = accounts.find(value => value.id === id); assert(existing !== undefined, 'Poll existing account'); const value = await nextRefresh(existing); accounts = accounts.map(account => account.id === id ? value : account); return value; },
    disconnectJira: async (id: string) => { removed.push(id); accounts = accounts.filter(value => value.id !== id).map(value => ({ ...value, duplicateOf: null as string | null })); },
    openInAppBrowser: async (url: string) => { opened.push(url); },
  } satisfies Partial<Bridge>;
  Object.defineProperty(window, 'bridge', { configurable: true, writable: true, value: fake });
  const host = document.createElement('div'); host.className = 'app-shell'; host.style.cssText = 'display:flex;height:100vh;overflow:hidden'; document.body.append(host); root = createRoot(host);
  function SettingsHarness() {
    const [section, setSection] = useState<SettingsSection>('jira');
    useEffect(() => { const changed = () => setSection(settingsLocationFromRoute(window.location.hash)?.section ?? 'jira'); window.addEventListener('hashchange', changed); return () => window.removeEventListener('hashchange', changed); }, []);
    return <><AppSidebar onOpenRecent={() => {}} width={320} workspace={null} settings={{ section, github: false, workspaces: [], workspaceId: null, onSection: value => { window.location.hash = settingsRoute(value); }, onWorkspace: () => {}, onExit: () => {} }} /><main className="app-content"><SettingsWindow section={section} workspace={null} onWorkspacesChanged={() => {}} /></main></>;
  }
  const mounted = root; flushSync(() => mounted.render(<FocusBreakProvider><SettingsHarness /></FocusBreakProvider>));
  await settled();
}

export async function run(): Promise<{ name: string; error?: string }[]> {
  const changed = () => { changedEvents += 1; }; window.addEventListener(JIRA_CHANGED, changed);
  const results = await runScenarios(Object.entries({
    async 'keeps an unused Jira integration in its empty state'() {
      await mountPreview([], false);
      assert(document.body.textContent?.includes('No Jira account yet') && !document.body.textContent?.includes('Loading accounts'), 'An unused integration finishes loading into its empty state');
      assert(!document.querySelector('[role="alert"]') && !button('Add account').disabled, 'No integration is a normal state and adding an account remains available');
      assert(accounts.length === 0 && tokenRequests.length === 0 && opened.length === 0, 'Opening settings does not start sign-in');
      assert(reads === 1 && refreshIds.length === 0 && jobs.size === 0, 'An unused integration does not poll');
    },
    async 'adds an account in the browser and completes without a manual check'() {
      await mountPreview([]); assert(document.querySelector('[aria-label="Settings navigation"] .is-active')?.textContent === 'Jira', 'Jira lives in the shared Settings navigation'); assert(!document.querySelector('input[type="url"]'), 'No service URL is requested');
      button('Add account').click(); await settled(); assert(opened.length === 0 && dialog()?.textContent?.includes('API token'), 'Adding one asks how');
      button('Sign in with Jira').click(); await settled(); assert(opened[0] === pending.authorizationUrl, 'Browser sign-in opens the sign-in page');
      assert(dialog() === null && says('new').includes('Waiting for the browser') && says('new').includes('ABCD1234'), 'The question is over, and the row waits with the pairing code in sight');
      await pick('new', 'Open the sign-in page'); assert(opened.length as number === 2, 'Closed browser can reopen the same sign-in');
      const before = reads; await advancePoll();
      assert(row('new').textContent?.includes('alex@example.org') && document.body.textContent?.includes('company.atlassian.net · All repositories'), 'Verified account and site appear automatically');
      assert(Number(jobs.size) === 0 && refreshIds.length === 1, 'Connected is terminal for polling');
      assert(reads > before && changedEvents > 0, 'Terminal sign-in updates all connection rows and application listeners');
    },
    async 'recovers a polling failure then exposes expiry and stops'() {
      await mountPreview([pending]); nextRefresh = async () => { throw new Error('Temporarily offline'); };
      await advancePoll(); assert(document.body.textContent?.includes('Temporarily offline'), 'Network failure remains visible');
      assert([...jobs.values()][0]?.delay === 4_000, 'Polling backs off after a failed request');
      nextRefresh = async value => ({ ...value, state: 'error', authorizationUrl: null, pairingCode: null, error: 'Sign-in expired. Reconnect to try again.' });
      await advancePoll(); assert(document.body.textContent?.includes('Sign-in expired'), 'Expiry explains recovery');
      assert(Number(jobs.size) === 0 && !document.body.textContent?.includes('ABCD1234'), 'Expiry stops polling and clears the old code');
    },
    async 'preserves reconnect identity and reports a retained grant error'() {
      await mountPreview([connected]); await pick('work', 'Sign in again');
      assert(says('work').includes('Alex Chen') && says('work').includes('WXYZ5678'), 'Another sign-in keeps whose the row is while it waits');
      nextRefresh = async value => ({ ...connected, id: value.id, error: 'The selected account did not match. Your original connection was kept.' });
      await advancePoll(); assert(refreshIds[0] === 'work', 'Reconnect polls the original connection ID');
      assert(row('work').textContent?.includes('original connection was kept'), 'A retained connected state does not hide the failure');
      assert(removed.length === 0 && jobs.size === 0, 'Mismatch does not remove or continue polling the original account');
    },
    async 'shows multiple identities and clears surviving duplicate notices after remove'() {
      const second = { ...connected, id: 'other', account: { accountId: 'other', displayName: 'Sam Rivera', email: 'sam@example.org' } };
      await mountPreview([{ ...connected, duplicateOf: 'duplicate' }, second, { ...connected, id: 'duplicate', duplicateOf: 'work' }]);
      assert(document.body.textContent?.includes('alex@example.org') && document.body.textContent?.includes('sam@example.org'), 'Account identities distinguish the same site');
      assert(row('work').textContent?.includes('Already connected'), 'Duplicate sign-in is an explicit advisory');
      await pick('duplicate', 'Remove…'); assert(removed.length === 0 && dialog()?.querySelector('.setw-dialog-head')?.textContent?.startsWith('Remove Alex Chen?'), 'Remove asks first');
      assert(dialog()?.textContent?.includes('Tasks that began with one keep what they saved of it'), 'Remove explains saved task context');
      const { disconnectJira } = window.bridge; let refuse: ((failure: Error) => void) | undefined; window.bridge.disconnectJira = () => new Promise((_done, reject) => { refuse = reject; });
      button('Remove account').click(); await settled();
      assert(button('Remove account').ariaBusy === 'true' && button('Cancel').disabled && menuOf('work').disabled, 'Only the pressed button waits, and the others are off');
      refuse?.(new Error('The helper stopped')); await settled();
      assert(dialog()?.querySelector('[role="alert"]')?.textContent === 'The helper stopped' && button('Remove account').ariaBusy !== 'true', 'A refusal says why and leaves the question');
      window.bridge.disconnectJira = disconnectJira;
      button('Remove account').click(); await settled();
      assert(dialog() === null && removed[0] === 'duplicate' && !row('work').textContent?.includes('Already connected'), 'Removing a duplicate refreshes surviving row metadata');
    },
    async 'cancels timers and ignores an in-flight result after leaving settings'() {
      await mountPreview([pending]); assert(Number(jobs.size) === 1, 'Pending account starts a timer');
      unmount(); assert(Number(jobs.size) === 0 && refreshIds.length === 0, 'Leaving clears the scheduled check');
      await mountPreview([pending]); let finish: ((value: JiraConnection) => void) | undefined;
      nextRefresh = () => new Promise(resolve => { finish = resolve; }); await advancePoll();
      const before = changedEvents; unmount(); finish?.({ ...connected, id: 'new' }); await settled();
      assert(Number(jobs.size) === 0 && changedEvents === before, 'An obsolete response cannot restart polling or notify the app');
    },
    async 'bounds a browser cancellation wait and allows a deliberate final check'() {
      await mountPreview([pending]); nextRefresh = async value => value;
      await advancePoll(10 * 60_000); assert(Number(jobs.size) === 0 && refreshIds.length === 0, 'Automatic checks stop after ten minutes');
      assert(document.body.textContent?.includes('Finish signing in in your browser, then check here'), 'No false expiry or successful connection is claimed');
      nextRefresh = async value => ({ ...connected, id: value.id }); button('Check').click(); await settled();
      assert(row('new').textContent?.includes('alex@example.org'), 'User can check a late browser completion');
    },
    async 'does not overlap manual checks or apply their result after leaving'() {
      await mountPreview([pending]); await advancePoll(10 * 60_000);
      let finish: ((value: JiraConnection) => void) | undefined;
      nextRefresh = () => new Promise(resolve => { finish = resolve; });
      const check = button('Check'); check.click(); await settled(); check.click(); await settled();
      assert(refreshIds.length === 1 && check.ariaBusy === 'true' && menuOf('new').disabled, 'Manual check runs once and waits in its button');
      const before = changedEvents; unmount(); finish?.({ ...connected, id: 'new' }); await settled();
      assert(changedEvents === before, 'Manual result cannot restore a card after navigation');
    },
    async 'connects a personal token without a configured browser sign-in service'() {
      await mountPreview([connected], false); assert(!button('Add an account').disabled, 'A personal token does not require the sign-in service');
      assert(!menuOf('work').disabled, 'An existing OAuth account keeps its saved service');
      button('Add an account').click(); await settled();
      assert(!dialog()?.textContent?.includes('Browser') && !document.body.textContent?.includes('not available in this installation'), 'Unavailable browser sign-in does not block token entry');
      changeInput(input('Jira site'), 'https://company.atlassian.net'); changeInput(input('Email'), 'alex@example.org'); changeInput(input('API token'), 'fixture-token'); await settled();
      assert(input('API token').type === 'password' && !document.body.textContent?.includes('fixture-token'), 'Token is masked and absent from readable page text');
      let finish: ((value: JiraConnection) => void) | undefined; nextToken = () => new Promise(resolve => { finish = resolve; });
      button('Connect').click(); await settled();
      assert(input('API token').value === '' && input('API token').disabled && button('Cancel').disabled && button('Connect').ariaBusy === 'true', 'Submit clears the token immediately and disables the form while validating');
      button('Connect').click(); await settled();
      assert(tokenRequests.length === 1 && tokenRequests[0].request.token === 'fixture-token', 'Only one explicit submit sends the entered token');
      finish?.(tokenConnected); await settled();
      assert(row('token-account').textContent?.includes('alex@example.org · Engineering') && document.body.textContent?.includes('company.atlassian.net'), 'Verified token account and site appear');
      assert(dialog() === null && opened.length === 0 && refreshIds.length === 0 && jobs.size === 0, 'Connecting a token neither opens OAuth nor schedules refresh');
    },
    async 'asks for a Jira Cloud site and an address before it sends a token'() {
      await mountPreview([], false); button('Add account').click(); await settled();
      changeInput(input('Jira site'), 'http://company.example.org'); changeInput(input('Email'), 'alex@example.org'); changeInput(input('API token'), 'fixture-token'); await settled();
      button('Connect').click(); await settled();
      assert(tokenRequests.length === 0 && input('API token').value === 'fixture-token' && !input('Jira site').validity.valid, 'Another address is not sent a token, and what was typed stays');
    },
    async 'clears a cancelled token and links directly to personal token creation'() {
      await mountPreview([], false); button('Add account').click(); await settled(); changeInput(input('API token'), 'cancelled-fixture-token'); await settled();
      button('Create one').click(); await settled(); assert(opened[0] === 'https://id.atlassian.com/manage-profile/security/api-tokens', 'Creation opens the account token page');
      button('Cancel').click(); await settled(); button('Add account').click(); await settled();
      assert(input('API token').value === '' && tokenRequests.length === 0, 'Cancelling discards the secret without submitting it');
      assert(dialog()?.textContent?.includes('Stored encrypted on this Mac. It does not renew itself.'), 'Local storage and manual replacement are explained');
      const permissions = requiredElement<HTMLDetailsElement>('.jira-token-permissions'); assert(!permissions.open, 'Required token permissions stay compact by default');
      permissions.querySelector('summary')?.click(); await settled();
      assert(permissions.open && permissions.querySelectorAll('li').length === 9, 'Expandable help lists all required permissions');
    },
    async 'retains the original account after a failed token replacement and allows retry'() {
      await mountPreview([tokenConnected], false); await pick('token-account', 'Use another token…');
      assert(input('Jira site').readOnly && input('Jira site').value === 'https://company.atlassian.net', 'Replacement keeps the bound site');
      assert(input('Email').value === 'alex@example.org' && input('API token').value === '', 'Replacement prefills email but never retrieves the saved token');
      nextToken = async () => { throw new Error('The selected account did not match. Your original connection was kept.'); };
      changeInput(input('API token'), 'wrong-account-fixture-token'); await settled(); button('Save').click(); await settled();
      assert(tokenRequests[0].id === tokenConnected.id && input('API token').value === '' && !input('API token').disabled, 'Failed replacement clears its secret and keeps the form editable');
      assert(dialog()?.textContent?.includes('original connection was kept') && row('token-account').querySelector('.setw-warns') === null && removed.length === 0, 'Replacement failure retains the existing connection');
      nextToken = async () => tokenConnected; changeInput(input('API token'), 'replacement-fixture-token'); await settled(); button('Save').click(); await settled();
      assert(tokenRequests.length === 2 && dialog() === null && accounts.length === 1, 'Retry replaces the same account without adding a duplicate');
    },
    async 'shares confirmed quiet hours through General from both integration pages'() {
      await mountPreview([connected], false);
      const fromJira = requiredElement<HTMLAnchorElement>(`a[href="${settingsRoute('general')}"]`, document, 'Jira links to General quiet hours'); fromJira.click(); await settled();
      assert(document.querySelector('h1')?.textContent === 'General' && document.querySelectorAll('[aria-label="Pause background refresh during quiet hours"]').length === 1, 'Both integrations share the one setting in General');
      assert(button('Quiet hours start').textContent?.includes('23:00') && button('Quiet hours end').textContent?.includes('07:00'), 'Existing saved time boundaries are preserved');
      assert(document.body.textContent?.includes('You can still refresh by hand'), 'Quiet hours leave manual refresh available');
      let finish: ((value: QuietHoursDto) => void) | undefined; nextQuietSave = () => new Promise(resolve => { finish = resolve; });
      button('Quiet hours start').click(); await settled(); button('22:30').click(); await settled();
      assert(!button('Quiet hours start').disabled && !button('Pause background refresh during quiet hours').disabled, 'Nothing around it goes pale while it is saved');
      assert(button('Quiet hours start').textContent?.includes('22:30'), 'What was picked shows at once');
      assert(quietWrites.length === 1 && quietWrites[0].startMinute === 1350 && quietWrites[0].endMinute === 420, 'One shared API updates only the selected boundary');
      button('Quiet hours end').click(); await settled(); button('07:30').click(); await settled();
      assert(quietWrites.length === 1 && button('Quiet hours end').textContent?.includes('07:30'), 'Another change shows at once too, and waits its turn');
      finish?.(quietWrites[0]); await settled();
      assert(Number(quietWrites.length) === 2 && quietWrites[1].startMinute === 1350 && quietWrites[1].endMinute === 450, 'It is saved over the first one, so both are kept');
      finish?.(quietWrites[1]); await settled();
      button('GitHub').click(); await settled();
      assert(!document.querySelector('[aria-label="Quiet hours start"]') && !document.querySelector('[aria-label="Background refresh interval"]'), 'GitHub uses the shared quiet hours');
      assert(button('PR details kept ready').textContent?.includes('30 PRs'), 'The default keeps thirty recent PRs ready');
      button('PR details kept ready').click(); await settled(); button('10 PRs').click(); await settled();
      assert(button('PR details kept ready').textContent?.includes('10 PRs'), 'The lower detail warm count persists through the existing preferences API');
      const fromGithub = requiredElement<HTMLAnchorElement>(`a[href="${settingsRoute('general')}"]`, document, 'GitHub links to the same General setting'); fromGithub.click(); await settled();
      assert(button('Quiet hours start').textContent?.includes('22:30'), 'The confirmed setting persists across navigation');
      const pane = document.querySelector('.setw-page'); assert(pane instanceof HTMLElement && pane.scrollWidth <= pane.clientWidth, 'Quiet hours fit a narrow settings pane');
      button('Jira').click(); await settled(); requiredElement(`a[href="${settingsRoute('general')}"]`, document, 'Jira still says where its quiet hours are');
    },
    async 'says once why the accounts could not be read, and nothing of it when they were'() {
      await mountPreview([connected]); button('General').click(); await settled();
      const { getJiraConfig, listJiraConnections } = window.bridge;
      const fails = async () => { throw new Error('The backend is not there'); };
      for (const broken of [{ getJiraConfig: fails, listJiraConnections: fails }, { getJiraConfig: fails }]) {
        Object.assign(window.bridge, broken);
        button('Jira').click(); await settled();
        const told = [...document.querySelectorAll('[role="alert"]')].map(each => each.textContent).join(' | ');
        assert(told === 'Couldn’t load your Jira accountsThe backend is not thereTry again', `One line says what, why and offers another try: ${told}`);
        Object.assign(window.bridge, { getJiraConfig, listJiraConnections });
        button('Try again').click(); await settled();
        assert(row('work').textContent?.includes('alex@example.org') && document.querySelector('[role="alert"]') === null, 'Then the accounts are there and the reason is gone');
        button('General').click(); await settled();
      }
    },
    async 'reports a quiet-hours save failure without changing the saved switch'() {
      await mountPreview([], false); button('General').click(); await settled();
      nextQuietSave = async () => { throw new Error('Unable to save quiet hours'); };
      button('Pause background refresh during quiet hours').click(); await settled();
      assert(document.querySelector('[role="alert"]')?.textContent?.includes('Unable to save quiet hours'), 'A failed save remains visible');
      assert(button('Pause background refresh during quiet hours').getAttribute('aria-checked') === 'true' && quietHours.enabled, 'The switch goes back to what holds');
      nextQuietSave = async value => value; button('Try again').click(); await settled();
      assert(button('Pause background refresh during quiet hours').getAttribute('aria-checked') === 'false' && !quietHours.enabled && document.querySelector('[role="alert"]') === null,
        'Try again asks for the same change once more');
    },
  }), () => { dispose(); });
  window.removeEventListener(JIRA_CHANGED, changed);
  return results;
}
