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
import { NO_AGENT_CAPABILITIES } from '../../agents/capabilities';
import { FocusBreakProvider } from '../../focus/FocusBreakProvider';
import { PasswordsPage } from '../PasswordsPages';
import { HistoryDataCard } from '../HistoryDataCard';
import { NameField, SaveButton, SettingsRow, Toggle } from '../primitives';
import { useLoaded } from '../saves';
import SettingsWindow from '../SettingsWindow';
import { SitePermissionsCard } from '../SitePermissionsCard';
import { WorkspaceAgentsPage } from '../WorkspacePages';
import type { AgentSkillInput, AppPreferencesDto, DevelopmentAutomationDto, ModelSettingsDto, QuietHoursDto, WorkspaceSettingsDto } from '../../types';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { assert, button, changeInput, element, press, runScenarios, settle, until } from '../../fixtures/harness';
import { workspaceFixture } from '../../workspaces/fixtures/workspace';
import '../../index.css';

const preferences: AppPreferencesDto = { theme: 'SYSTEM', taskRetentionDays: 7, recentRetentionDays: 14, prWarmCount: 30, autoMergeDelayMinutes: 60, focusWindowDays: 2 };

const wait = (milliseconds: number) => new Promise(done => setTimeout(done, milliseconds));
const RUNTIME = 'Keep detailed task runtime', RECENT = 'Keep recent activity', QUIET = 'Pause background refresh during quiet hours';

/** Settings → General, on saves that answer as the test says. */
async function openGeneral() {
  let saved = preferences, quiet: QuietHoursDto = { enabled: true, startMinute: 1380, endMinute: 420 };
  const now = { answer: Promise.resolve() as Promise<unknown>, writes: [] as Partial<AppPreferencesDto & QuietHoursDto>[] };
  Object.defineProperty(window, 'bridge', { configurable: true, value: {
    getAppVersion: async () => ({ version: 'test' }), getAppPreferences: async () => saved, getQuietHours: async () => quiet,
    saveAppPreferences: async (next: AppPreferencesDto) => { now.writes.push(next); await now.answer; saved = next; return saved; },
    saveQuietHours: async (next: QuietHoursDto) => { now.writes.push(next); await now.answer; quiet = next; return quiet; },
    clearRecent: async () => { await now.answer; },
    getLidClosed: async () => ({ mode: 'SLEEP', permitted: false, holding: false, stoppedBy: 'NONE', batteryPercent: null, runningTasks: 0 }),
  } });
  const view = createFixtureRoot();
  flushSync(() => view.root.render(<FocusBreakProvider><SettingsWindow section="general" workspace={null} onWorkspacesChanged={() => {}} /></FocusBreakProvider>));
  await until(() => document.querySelector(`[aria-label="${RUNTIME}"]`) !== null && document.querySelector(`[aria-label="${QUIET}"]`) !== null, 'General is read');
  const row = (title: string) => element(`[aria-label="${title}"]`).closest<HTMLElement>('.setw-row') ?? view.host;
  return { now, row, dispose: view.dispose, shown: () => button(RUNTIME).textContent,
    pick: async (title: string, option: string) => { button(title).click(); await settle(); button(option, row(title)).click(); await settle(); } };
}

/** The settings of a repository, for whoever watches none. */
function RepositorySettings({ section }: { section: 'ws-repository' | 'rules' }) {
  return <SettingsWindow section={section} workspace={null} workspaces={useLoaded(() => window.bridge.listWorkspaces())} onWorkspacesChanged={() => {}} />;
}

/** With Reduce Motion nothing is drawn or travels, but what is said comes and goes as ever. */
export async function runReduced() {
  return runScenarios([
    ['Say with Reduce Motion that a change was kept and that history was cleared', async () => {
      const { now, row, pick, dispose } = await openGeneral();
      try {
        const saving = Promise.withResolvers<void>();
        now.answer = saving.promise;
        await pick(RUNTIME, '90 days');
        await until(() => row(RUNTIME).querySelector('[aria-label="Saving"]') !== null, 'A slow save says so');
        saving.resolve();
        await until(() => row(RUNTIME).querySelector('[aria-label="Saved"]') !== null, 'and then that it was kept');
        assert(getComputedStyle(element('.lucide-check > path', row(RUNTIME))).animationName === 'none', 'without a check that draws itself');
        await until(() => document.querySelector('.setw-save') === null, 'and is quiet again by itself');
        now.answer = Promise.resolve();
        press(button('Clear…'), 'keys'); await settle();
        assert(document.activeElement === button('Cancel'), 'With the keyboard alone, it asks with Cancel first');
        press(button('Clear history'), 'keys');
        await until(() => document.querySelector('.setw-save')?.textContent === 'Cleared', 'Cleared says so');
        assert(document.activeElement === button('Clear…'), 'with the keyboard back on the button that asked');
      }
      finally { dispose(); }
    }],
  ]);
}

const repository = workspaceFixture();
const branch = (name: string): WorkspaceSettingsDto => ({ agents: [], reviewer: false, signIn: null, commitsTarget: { remote: 'origin', branch: name, overridden: name !== 'main' } });

export async function run() {
  return runScenarios([
    ['Open every page at its top, wherever the last one was scrolled to', async () => {
      const { dispose } = await openGeneral();
      dispose();
      // What the next page reads is still on its way, so it is as tall as its first lines.
      Object.defineProperty(window, 'bridge', { configurable: true, value: new Proxy(window.bridge, { get: (known, name: string) => name in known ? known[name as keyof typeof known]
        : name.startsWith('on') ? () => () => {} : () => new Promise(() => {}) }) });
      const view = createFixtureRoot(), scroll = () => element('.setw-scroll', view.host);
      view.host.style.cssText = 'display: flex; height: 400px';
      const show = (section: 'general' | 'browser') => flushSync(() => view.root.render(<FocusBreakProvider><SettingsWindow section={section} workspace={null} onWorkspacesChanged={() => {}} /></FocusBreakProvider>));
      try {
        show('general');
        await until(() => scroll().scrollHeight > 900, 'General is read');
        scroll().scrollTop = 300; await settle();
        show('browser'); await settle();
        assert(scroll().scrollHeight > 700 && scroll().scrollTop === 0, `Browser opens at its top: ${scroll().scrollTop} of ${scroll().scrollHeight}`);
      }
      finally { view.dispose(); }
    }],
    ['Try a page again from its own button, and leave no old reason on it', async () => {
      const models: ModelSettingsDto = { agents: [], providers: [], apiKeys: [], keyProviders: [], checkedAt: null };
      let answer: Promise<unknown> = Promise.resolve();
      const read = <T,>(value: T) => async () => { await answer; return value; };
      Object.defineProperty(window, 'bridge', { configurable: true, value: {
        getAppVersion: async () => ({ version: 'test' }), getAppPreferences: async () => preferences, getModelSettings: read(models), refreshModelSettings: read(models),
        getWorkspaceSettings: read(branch('main')), listWorkspaces: async () => [repository], getWorkspaceRelationships: async () => ({ links: [], related: [], line: [] }),
      } });
      for (const [section, what, shows] of [['models', 'your models', 'Default models'], ['ws-repository', 'the target branch', 'Default target branch'], ['ws-agents', 'this workspace’s models', 'Workflow']] as const) {
        const view = createFixtureRoot(), says = (words: string) => view.host.textContent?.includes(words) === true;
        try {
          answer = Promise.reject(new Error('The helper did not answer'));
          flushSync(() => view.root.render(<SettingsWindow section={section} workspace={repository} onWorkspacesChanged={() => {}} />));
          await until(() => says(`Couldn’t load ${what}`), `It says that it could not load ${what}`);
          const again = Promise.withResolvers<void>();
          answer = again.promise;
          button('Try again', view.host).click(); await wait(250);
          assert(says('The helper did not answer') && !says('Loading') && button('Try again', view.host).ariaBusy === 'true', `Meanwhile only the button waits: ${view.host.textContent}`);
          again.resolve();
          await until(() => says(shows), `Read, it shows ${shows}`);
          assert(!says('The helper did not answer') && view.host.querySelector('[role="alert"]') === null, `and says no more why it once could not: ${view.host.textContent}`);
        }
        finally { view.dispose(); }
      }
      const view = createFixtureRoot();
      try {
        answer = Promise.reject(new Error('The helper did not answer'));
        flushSync(() => view.root.render(<SettingsWindow section="ws-advanced" workspace={repository} onWorkspacesChanged={() => {}} />));
        await wait(50);
        assert(view.host.textContent?.includes('Unwatch workspace') === true && view.host.querySelector('[role="alert"]') === null, 'Advanced shows none of these settings, so it says nothing of them');
      }
      finally { view.dispose(); }
    }],
    ['Say in its place why a part of a page could not be read, and read it again when asked', async () => {
      const held: Record<string, unknown> = {
        getAppVersion: { version: 'test' }, getAppPreferences: preferences, getAgendaSchedule: { days: ['MONDAY'], calendarAccountId: null }, getSetupPreferences: { step: 'DONE', assistantEnabled: false },
        getVoiceSettings: { enabled: false, spoken: null, written: null }, getVoiceLanguages: { spoken: [], written: [] }, checkVoice: { state: 'no-microphone', macos: '26.0' },
        listHostingAccounts: [], getGitLabCliStatus: { ready: false, homebrewAvailable: true }, getWorkspaceHosting: null,
        getWorkspaceSettings: branch('main'), listWorkspaces: [repository], getWorkspaceRelationships: { links: [], related: [], line: [] },
        getDefaultBrowser: { isDefault: true, canSet: true }, getDownloadSettings: { folder: '/Users/someone/Downloads', ask: false }, getDefaultPageZoom: 1, getPageSleep: 60, getCloseUnusedPages: true,
        getInAppBrowserState: { tabs: [], activeTabId: null, spaces: [], linksSpace: null }, listPasswords: { logins: [], never: [], trusted: [], offers: true },
        getAgentRules: [], getAgentSkills: [], getAssistantPermissions: { todayPicks: true }, getBriefRules: { builtIn: [], good: '', work: '' },
        getPasswordCheckUp: { marks: {}, leaksCheckedAt: null }, listSiteSettings: [], getSourceLimits: [], listBookmarks: { items: [], lastFolder: null },
        getDevelopmentAutomation: { level: 'MERGE', ciLaneId: 'claude' }, refreshModelSettings: { agents: [], providers: [], apiKeys: [], keyProviders: [], checkedAt: null },
      };
      let failing = '';
      Object.defineProperty(window, 'bridge', { configurable: true, value: new Proxy({}, { get: (_, name: string) => name.startsWith('on') ? () => () => {}
        : async () => { if (name === failing || !(name in held)) throw new Error(`${name} did not answer`); return held[name]; } }) });
      for (const [section, call, title, shows] of [
        ['dictation', 'checkVoice', 'Couldn’t check this Mac', 'No microphone found'],
        ['rules', 'refreshModelSettings', 'Couldn’t load your agents', 'This agent does not support CI Autofix.'],
        ['rules', 'getAppPreferences', 'Couldn’t load the auto-merge delay', 'Time to stop an eligible merge.'],
        ['gitlab', 'listHostingAccounts', 'Couldn’t load your GitLab accounts', 'No GitLab account yet'],
        ['ws-account', 'getWorkspaceHosting', 'Couldn’t load this workspace’s account', 'Choose an account'],
        ['ws-account', 'listHostingAccounts', 'Couldn’t load this workspace’s account', 'Choose an account'],
        ['ws-repository', 'getWorkspaceRelationships', 'Couldn’t load related workspaces', 'No related workspace yet'],
        ['browser', 'getDefaultBrowser', 'Couldn’t load your default browser', 'Shifting is your default browser'],
        ['browser', 'getInAppBrowserState', 'Couldn’t load your sign-in spaces', 'Add a space'],
        ['browser', 'getDownloadSettings', 'Couldn’t load the download settings', 'Save files to'],
        ['browser', 'getDefaultPageZoom', 'Couldn’t load page zoom', 'Sites with custom zoom keep their settings.'],
        ['browser', 'getPageSleep', 'Couldn’t load “Sleep unused pages”', 'Sleeping pages free up memory'],
        ['browser', 'getCloseUnusedPages', 'Couldn’t load “Close unused pages”', 'Close pages after two days'],
      ] as const) {
        const view = createFixtureRoot(), says = (words: string) => view.host.textContent?.includes(words) === true;
        failing = call;
        try {
          flushSync(() => view.root.render(<SettingsWindow section={section} workspace={repository} onWorkspacesChanged={() => {}} />));
          await until(() => says(title), `It says: ${title}`);
          await wait(200);
          assert(says(`${call} did not answer`) && !says(shows) && !says('Loading') && !says('Checking'), `and why, and not that it is still at it: ${view.host.textContent}`);
          failing = '';
          button('Try again', view.host).click();
          await until(() => says(shows), `Read again, it shows: ${shows}`);
          assert(!says('did not answer'), 'and the failure is gone');
        }
        finally { view.dispose(); }
      }
    }],
    ['Say it too when what another language can be written in was not read', async () => {
      const support = { state: 'no-microphone', macos: '26.0' };
      let voice = { enabled: false, spoken: null as string | null, written: null as string | null }, fails = true;
      Object.defineProperty(window, 'bridge', { configurable: true, value: {
        getAppVersion: async () => ({ version: 'test' }), getAppPreferences: async () => preferences, getAgendaSchedule: async () => ({ days: [], calendarAccountId: null }),
        getGoogleStatus: async () => ({ accounts: [] }), getSetupPreferences: async () => ({ step: 'DONE', assistantEnabled: false }), getVoiceSettings: async () => voice, checkVoice: async () => support,
        getVoiceLanguages: async (spoken: string | null) => { if (spoken !== null && fails) throw new Error('No list for German'); return { spoken: [{ id: 'de', name: 'German' }], written: [] }; },
        setVoiceLanguages: async (next: Partial<typeof voice>) => { voice = { ...voice, ...next }; return { ...voice, support }; }, onVoiceChanged: () => () => {}, onVoiceInstallProgress: () => () => {},
      } });
      const view = createFixtureRoot(), says = (words: string) => view.host.textContent?.includes(words) === true;
      try {
        flushSync(() => view.root.render(<SettingsWindow section="dictation" workspace={null} onWorkspacesChanged={() => {}} />));
        await until(() => view.host.querySelector('[aria-label="Spoken language"]') !== null, 'The languages are read');
        button('Spoken language', view.host).click(); await settle(); button('German', view.host).click();
        await until(() => says('Couldn’t load the languagesNo list for German'), 'Those of another spoken language could not be, and why');
        assert(button('Spoken language', view.host).textContent === 'German', 'while the pick itself is kept');
        fails = false; button('Try again', view.host).click();
        await until(() => !says('Couldn’t load the languages'), 'Another try reads them');
      }
      finally { view.dispose(); }
    }],
    ['Keep what is typed while a change of the same field is being saved', async () => {
      const saving = Promise.withResolvers<void>();
      let saved = 'main';
      Object.defineProperty(window, 'bridge', { configurable: true, value: {
        getAppVersion: async () => ({ version: 'test' }), getAppPreferences: async () => preferences, getWorkspaceSettings: async () => branch(saved),
        listWorkspaces: async () => [repository], getWorkspaceRelationships: async () => ({ links: [], related: [], line: [] }),
        setWorkspaceCommitsTarget: async (_: string, name: string) => { await saving.promise; saved = name; return branch(name).commitsTarget; },
      } });
      const view = createFixtureRoot(), field = () => element<HTMLInputElement>('[aria-label="Default target branch"]', view.host);
      try {
        flushSync(() => view.root.render(<SettingsWindow section="ws-repository" workspace={repository} onWorkspacesChanged={() => {}} />));
        await until(() => view.host.querySelector('[aria-label="Default target branch"]') !== null, 'The branch is read');
        const enter = async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await settle(); };
        changeInput(field(), 'release'); await settle(); await enter();
        changeInput(field(), 'release-2'); await wait(200);
        saving.resolve();
        await until(() => view.host.querySelector('[aria-label="Saved"]') !== null, 'The first name is saved');
        assert(saved === 'release' && field().value === 'release-2', `and what was typed meanwhile stays: ${field().value}`);
        await enter();
        await until(() => saved === 'release-2' && field().value === 'release-2', 'Return saves it too');
      }
      finally { view.dispose(); }
    }],
    ['Call nothing empty that could not be read, and read it again when asked', async () => {
      let fails = true;
      const read = <T,>(value: T) => async () => { if (fails) throw new Error('The helper did not answer'); return value; };
      Object.defineProperty(window, 'bridge', { configurable: true, value: {
        getAppVersion: async () => ({ version: 'test' }), getAppPreferences: async () => preferences, getAgentRules: async () => [], getAgentSkills: async () => [],
        getAssistantPermissions: async () => ({ todayPicks: true }), getPasswordCheckUp: async () => ({ marks: {}, leaksCheckedAt: null }),
        getDevelopmentAutomation: async () => ({ level: 'DRAFT_PR', ciLaneId: null }), refreshModelSettings: async () => ({ agents: [], providers: [], apiKeys: [], keyProviders: [] }),
        listPasswords: read({ logins: [], never: [], trusted: [], offers: true }), listSiteSettings: read([]), listWorkspaces: read([]), getGitHubAccount: read({ configured: false, source: 'PERSONAL_ACCESS_TOKEN' }),
      } });
      for (const [page, what, empty] of [
        [<PasswordsPage />, 'your passwords', 'No saved passwords yet'],
        [<SitePermissionsCard />, 'site permissions', 'No site has its own settings'],
        [<RepositorySettings section="ws-repository" />, 'your workspaces', 'Watch a repository to get workspace settings.'],
        [<RepositorySettings section="rules" />, 'your pull request rules', 'Watch a repository to judge its pull requests'],
        [<SettingsWindow section="github" workspace={null} onWorkspacesChanged={() => {}} />, 'your GitHub account', 'No GitHub account yet'],
      ] as const) {
        const view = createFixtureRoot(), says = (words: string) => view.host.textContent?.includes(words) === true;
        fails = true;
        try {
          flushSync(() => view.root.render(page));
          await until(() => says(`Couldn’t load ${what}`), `It says that it could not load ${what}`);
          assert(says('The helper did not answer') && !says(empty) && !says('Loading'), `and why, and not that there are none: ${view.host.textContent}`);
          fails = false;
          button('Try again', view.host).click();
          await until(() => says(empty), `Read again, it knows: ${empty}`);
          assert(!says('Couldn’t load') && !says('The helper did not answer'), 'and the failure is gone');
        }
        finally { view.dispose(); }
      }
    }],
    ['Say on a row that its change is being saved and then that it was, and nothing for a quick one', async () => {
      const { now, row, shown, pick, dispose } = await openGeneral();
      try {
        await pick(RUNTIME, '30 days'); await wait(250);
        assert(shown() === '30 days' && document.querySelector('.setw-save') === null, 'A quick save shows only on its control');
        const saving = Promise.withResolvers<void>(), before = row(RUNTIME).getBoundingClientRect();
        const pale = () => [...document.querySelectorAll('button')].filter(each => each.disabled).length, palest = pale();
        now.answer = saving.promise;
        await pick(RUNTIME, '90 days');
        assert(shown() === '90 days' && document.querySelector('.setw-save') === null, 'A slow one shows on its control at once and says nothing yet');
        await until(() => document.querySelector('.setw-save') !== null, 'After a moment it says that it is being saved');
        const mark = element('.setw-save', row(RUNTIME)).getBoundingClientRect(), after = row(RUNTIME).getBoundingClientRect();
        assert(document.querySelectorAll('.setw-save[role="status"]').length === 1 && pale() === palest, 'on its own row, with nothing around it going pale');
        assert(after.height === before.height && mark.right <= button(RUNTIME).getBoundingClientRect().left && mark.left >= element('.setw-row-main', row(RUNTIME)).getBoundingClientRect().right,
          'between its words and its control, which stay where they are');
        saving.resolve();
        await until(() => row(RUNTIME).querySelector('.setw-save [aria-label="Saved"]') !== null, 'Then it says that it was');
        await until(() => document.querySelector('.setw-save') === null, 'and is quiet again after a while');
      }
      finally { dispose(); }
    }],
    ['Say on a row why its change was not saved, until another try over what holds by then', async () => {
      const { now, row, shown, pick, dispose } = await openGeneral();
      const alert = () => row(RUNTIME).querySelector('[role="alert"]');
      try {
        now.answer = Promise.reject(new Error('The disk is full'));
        await pick(RUNTIME, '3 days');
        await until(() => alert() !== null, 'The row says so');
        assert(alert()?.querySelector('span')?.textContent === 'Not saved. The disk is full' && shown() === '7 days', 'with the reason, and its control shows what holds');
        assert(document.querySelectorAll('[role="alert"]').length === 1 && document.querySelector('.setw-error') === null, 'and nothing else on the page does');
        now.answer = Promise.resolve();
        await pick(RECENT, '30 days');
        await until(() => button(RECENT).textContent === '30 days', 'Another row is saved meanwhile');
        assert(alert() !== null, 'which says nothing about the first');
        const again = Promise.withResolvers<void>();
        now.answer = again.promise;
        const retry = button('Try again', row(RUNTIME)); retry.focus(); retry.click(); await settle();
        assert(alert() !== null && retry.ariaBusy === 'true' && document.activeElement === retry && shown() === '3 days', 'Another try waits in its own button');
        again.resolve();
        await until(() => alert() === null, 'and takes the reason away once it was saved');
        assert(shown() === '3 days' && now.writes.at(-1)?.taskRetentionDays === 3 && now.writes.at(-1)?.recentRetentionDays === 30, 'over what holds by then');
        now.answer = Promise.reject(new Error('The disk is full'));
        await pick(RUNTIME, '90 days');
        await until(() => alert() !== null, 'It fails once more');
        now.answer = Promise.resolve();
        button(RUNTIME).click(); await settle();
        element('[role="option"][aria-selected="true"]', row(RUNTIME)).click();
        await until(() => alert() === null, 'To pick what holds takes the reason away as well');
      }
      finally { dispose(); }
    }],
    ['Leave a newer change of a row alone when the older one is tried again', async () => {
      const { now, row, shown, pick, dispose } = await openGeneral();
      const alert = () => row(RUNTIME).querySelector('[role="alert"]');
      try {
        now.answer = Promise.reject(new Error('The disk is full'));
        await pick(RUNTIME, '3 days');
        await until(() => alert() !== null, 'One pick is refused');
        const newer = Promise.withResolvers<void>();
        now.answer = newer.promise;
        await pick(RUNTIME, '90 days');
        const again = button('Try again', row(RUNTIME));
        press(again); await settle();
        assert(again.disabled && shown() === '90 days', 'While another one is on its way, the old one can’t take its place');
        newer.resolve();
        await until(() => alert() === null, 'Saved, the row says nothing of the old one');
        assert(shown() === '90 days' && now.writes.map(write => write.taskRetentionDays).join() === '3,90', `and what was picked last holds: ${shown()}`);
      }
      finally { dispose(); }
    }],
    ['Save a name as its field says it by then, however the field is left', async () => {
      let saved = 'Charts', answer: Promise<unknown> = Promise.resolve(), last: Promise<unknown> = Promise.resolve();
      const sent: string[] = [];
      const view = createFixtureRoot(), field = () => element<HTMLInputElement>('[aria-label="Name"]', view.host);
      const save = (next: string) => {
        sent.push(next);
        const mine = answer, saving = last.then(async () => { await mine; saved = next; draw(); });
        last = saving.catch(() => {});
        return saving;
      };
      const draw = (refused = false) => flushSync(() => view.root.render(<SettingsRow title="Name">
        <NameField aria-label="Name" name={saved} onSave={refused ? async () => { throw new Error('That name is taken'); } : save} /></SettingsRow>));
      const enter = async (words: string) => { changeInput(field(), words); await settle(); field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await settle(); };
      try {
        draw();
        const first = Promise.withResolvers<void>();
        answer = first.promise; await enter('Tables');
        answer = Promise.resolve(); await enter('Charts');
        first.resolve(); await last; await settle();
        assert(sent.join() === 'Tables,Charts' && saved === 'Charts' && field().value === 'Charts', `The old name typed again while a new one is on its way is the last word: ${sent.join()}`);
        draw(true); await enter('Tables');
        await until(() => view.host.querySelector('[role="alert"]') !== null, 'A name is refused');
        draw(); changeInput(field(), 'Plots'); await settle();
        press(button('Try again', view.host));
        await until(() => saved === 'Plots', 'Another try saves what is typed by then, the way it is saved by then');
        changeInput(field(), 'Maps'); await settle();
      }
      finally { view.dispose(); }
      assert(sent.at(-1) === 'Maps', `A page that goes, as with a shortcut, leaves its field too: ${sent.join()}`);
    }],
    ['Say why the history was not cleared where it was asked, and say it was, once', async () => {
      const { now, dispose } = await openGeneral();
      const history = () => [...document.querySelectorAll('.setw-row')].find(each => each.textContent?.startsWith('Clear history'));
      const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]');
      try {
        now.answer = Promise.reject(new Error('The disk is full'));
        press(button('Clear…')); await settle();
        assert(history()?.querySelector('.is-danger, [data-variant="destructive"]:not(dialog *)') === null, 'The page has no red button, only the question');
        button('Clear history', dialog() ?? undefined).click();
        await until(() => dialog()?.querySelector('[role="alert"]')?.textContent === 'The disk is full', 'The question says why, and stays');
        now.answer = Promise.resolve();
        button('Clear history', dialog() ?? undefined).click();
        await until(() => history()?.textContent === 'Clear historyClearedClear…', `Cleared, it says so and asks first again: ${history()?.textContent}`);
        assert(document.activeElement === button('Clear…'), `with the keyboard where it can go on: ${document.activeElement?.outerHTML.slice(0, 80)}`);
      }
      finally { dispose(); }
    }],
    ['Take one press of a row’s button at a time, and say nothing when nothing changed after all', async () => {
      const chosen = Promise.withResolvers<string | null>();
      let presses = 0;
      const view = createFixtureRoot();
      try {
        flushSync(() => view.root.render(<SettingsRow title="Save files to">
          <Toggle on label="Ask first" onChange={() => {}} /><SaveButton onClick={() => { presses++; return chosen.promise; }}>Change…</SaveButton>
        </SettingsRow>));
        const change = button('Change…'), beside = button('Ask first'), wide = change.offsetWidth;
        press(change); await settle();
        assert(change.dataset.shows === 'label' && beside.disabled, 'At first only what stands beside it goes off');
        press(change); await until(() => change.dataset.shows === 'spinner', 'Then it waits in its own place');
        press(change); await settle();
        assert(presses === 1 && !change.disabled && document.activeElement === change && change.offsetWidth === wide && document.querySelector('.setw-save') === null,
          'and takes no second press, but keeps its size and the keyboard');
        chosen.resolve(null);
        await until(() => change.dataset.shows === 'label' && !beside.disabled, 'Answered, the row is as before');
        assert(document.querySelector('.setw-save, [role="alert"]') === null, 'and as nothing was chosen, it says nothing of it');
      }
      finally { view.dispose(); }
    }],
    ['Keep a token until GitHub took it, forget it with its form, and ask before disconnecting', async () => {
      let token: string | null = null, answer: Promise<unknown> = Promise.resolve();
      const asked: string[] = [];
      Object.defineProperty(window, 'bridge', { configurable: true, value: {
        getAppVersion: async () => ({ version: 'test' }), getAppPreferences: async () => preferences, getUserProfile: async () => { throw new Error('No profile here'); },
        getGitHubAccount: async () => ({ configured: token !== null, source: 'PERSONAL_ACCESS_TOKEN', maskedToken: token }),
        savePat: async (next: string) => { asked.push(next); await answer; token = 'ghp_••••'; return true; },
        deleteGitHubToken: async () => { asked.push('disconnect'); await answer; token = null; },
      } });
      const view = createFixtureRoot(), field = () => view.host.querySelector<HTMLInputElement>('[aria-label="GitHub personal access token"]');
      const why = () => view.host.querySelector('[role="alert"] > span')?.textContent, says = (words: string) => view.host.textContent?.includes(words) === true;
      const type = async (words: string) => { const input = field(); assert(input !== null, 'The form is open'); changeInput(input, words); await settle(); };
      try {
        const show = (section: 'github' | 'appearance') => flushSync(() => view.root.render(<SettingsWindow section={section} workspace={null} onWorkspacesChanged={() => {}} />));
        show('github');
        await until(() => says('No GitHub account yet'), 'There is no token yet');
        const refusing = Promise.withResolvers<void>(); answer = refusing.promise;
        await type('first-token'); press(button('Save')); await settle(); press(button('Save')); await settle();
        assert(asked.join() === 'first-token' && field()?.value === 'first-token' && button('Save').ariaBusy === 'true', 'One press sends it once, and it stays in its field meanwhile');
        refusing.reject(new Error('GitHub refused this token.'));
        await until(() => why() === 'Not saved. GitHub refused this token.', 'The form says why it was refused');
        assert(field()?.value === 'first-token' && says('No GitHub account yet'), 'and keeps it');
        const taking = Promise.withResolvers<void>(); answer = taking.promise;
        await type('second-token'); press(button('Save')); await settle();
        show('appearance'); await settle(); show('github'); await settle();
        assert(field()?.value === '', 'It does not stay behind on a page that was left');
        taking.resolve();
        await until(() => field() === null && says('ghp_••••'), 'and whoever comes back meanwhile sees that it was taken');
        answer = Promise.resolve();
        const pick = async (item: string) => { press(button('More for your GitHub account')); await settle(); press(button(item)); await settle(); };
        await pick('Use another token…');
        assert(document.activeElement === field(), 'Another one is typed right away');
        await type('third-token'); press(button('Cancel')); await settle();
        assert(document.activeElement === button('More for your GitHub account'), 'Cancel gives the keyboard back');
        await pick('Use another token…');
        assert(field()?.value === '', 'and forgets what was typed');
        await type('fourth-token'); press(button('Save'));
        await until(() => field() === null && document.activeElement === button('More for your GitHub account'), 'So does another one that was taken');
        const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]');
        await pick('Disconnect…');
        assert(dialog()?.querySelector('h2')?.textContent === 'Disconnect GitHub?' && asked.join() === 'first-token,second-token,fourth-token', 'Disconnect asks first');
        answer = Promise.reject(new Error('The disk is full'));
        press(button('Disconnect', dialog() ?? undefined));
        await until(() => dialog()?.querySelector('[role="alert"]')?.textContent === 'The disk is full', 'The dialog says why it did not work');
        assert(document.activeElement === button('Disconnect', dialog() ?? undefined), 'and leaves the keyboard on the button that tries again');
        answer = Promise.resolve();
        press(button('Disconnect', dialog() ?? undefined));
        await until(() => dialog() === null && says('No GitHub account yet'), 'and closes once it did');
      }
      finally { view.dispose(); }
    }],
    ['Keep typed settings that were not saved, and say for a moment when they were', async () => {
      let saved = 'main', name = 'Charts', answer: Promise<unknown> = Promise.resolve();
      const sent: string[] = [];
      Object.defineProperty(window, 'bridge', { configurable: true, value: {
        getAppVersion: async () => ({ version: 'test' }), getAppPreferences: async () => preferences, getWorkspaceSettings: async () => branch(saved),
        listWorkspaces: async () => [repository], getWorkspaceRelationships: async () => ({ links: [], related: [], line: [] }),
        setWorkspaceCommitsTarget: async (_: string, next: string) => { sent.push(next); await answer; saved = next; return branch(next).commitsTarget; },
      } });
      const view = createFixtureRoot();
      const row = (label: string) => element(`[aria-label="${label}"]`).closest<HTMLElement>('.setw-row') ?? view.host;
      const field = (label: string) => element<HTMLInputElement>(`[aria-label="${label}"]`), kept = (label: string) => row(label).querySelector('[aria-label="Saved"]') !== null;
      try {
        flushSync(() => view.root.render(<SettingsWindow section="ws-repository" workspace={repository} onWorkspacesChanged={() => {}} />));
        await until(() => document.querySelector('[aria-label="Default target branch"]') !== null, 'The branch is read');
        answer = Promise.reject(new Error('No such branch'));
        const enter = () => field('Default target branch').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        field('Default target branch').focus();
        changeInput(field('Default target branch'), 'relaese'); await settle(); enter();
        await until(() => row('Default target branch').querySelector('[role="alert"] > span')?.textContent === 'Not saved. No such branch', 'The row says why');
        assert(field('Default target branch').value === 'relaese', 'What was typed stays, to be put right');
        changeInput(field('Default target branch'), 'main'); await settle(); press(button('Try again'));
        await until(() => row('Default target branch').querySelector('[role="alert"]') === null, 'With the saved branch back in the field, another try only takes the reason away');
        assert(sent.join() === 'relaese' && !kept('Default target branch'), `and saves nothing: ${sent.join()}`);
        answer = Promise.resolve();
        changeInput(field('Default target branch'), 'release'); await settle(); enter();
        await until(() => kept('Default target branch'), 'Saved, a check says so, also after a quick answer');
        assert(saved === 'release' && row('Default target branch').querySelector('[role="alert"]') === null, 'and the reason is gone');
        await until(() => !kept('Default target branch'), 'The check goes by itself');

        view.root.render(<SettingsRow title="Name"><NameField aria-label="Name" name={name} onSave={async next => { sent.push(next); await answer; name = next; }} /></SettingsRow>);
        await settle();
        answer = Promise.reject(new Error('That name is taken')); sent.length = 0;
        field('Name').focus(); changeInput(field('Name'), ' Tables '); await settle();
        field('Name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await until(() => row('Name').querySelector('[role="alert"] > span')?.textContent === 'Not saved. That name is taken', 'A name says why as well');
        field('Name').dispatchEvent(new FocusEvent('focusout', { bubbles: true })); await settle();
        assert(field('Name').value === ' Tables ' && sent.join() === 'Tables', 'It stays, and leaving the field does not send it once more');
        changeInput(field('Name'), 'Charts'); await settle();
        field('Name').dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        await until(() => row('Name').querySelector('[role="alert"]') === null, 'The saved name typed again takes the reason away');
        assert(sent.length === 1, 'and saves nothing');
      }
      finally { view.dispose(); }
    }],
    ['Say again why a sign-in failed when another command is typed but not saved', async () => {
      let runs = 0;
      const view = createFixtureRoot(), nothing = async () => {}, why = () => view.host.querySelector('[role="alert"] > span')?.textContent;
      try {
        flushSync(() => view.root.render(<WorkspaceAgentsPage workspace={repository} settings={{ ...branch('main'), signIn: { command: './login.sh', hours: 12, signedInAt: null } }} models={null}
          checking={false} unread={null} unchecked={null} onRead={nothing} onChoose={nothing} onUseGlobal={nothing} onCheck={nothing} onSaveSignIn={nothing}
          onRunSignIn={async () => { runs += 1; throw new Error(`It asked for a password ${runs}`); }} />));
        press(button('Run now'));
        await until(() => why() === 'Not signed in. It asked for a password 1', 'The row says why');
        changeInput(element<HTMLInputElement>('[aria-label="Sign-in command"]', view.host), './scripts/login.sh'); await settle();
        press(button('Try again'));
        await until(() => button('Run now').disabled && why() === 'Not signed in. It asked for a password 2', 'Another try runs the saved one, which is all there is to run');
      }
      finally { view.dispose(); }
    }],
    ['Say why browsing data was not cleared where it was asked, and say it was, once', async () => {
      let answer: Promise<unknown> = Promise.resolve();
      Object.defineProperty(window, 'bridge', { configurable: true, value: {
        listBookmarks: async () => ({ items: [], lastFolder: null }), getInAppBrowserState: async () => ({ tabs: [], activeTabId: null, spaces: [], linksSpace: null }),
        onInAppBrowserState: () => () => {}, openInAppHistory: async () => { throw new Error('The browser is still starting'); },
        clearBrowsingData: async () => { await answer; },
      } });
      const view = createFixtureRoot(), dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]');
      const mark = () => view.host.querySelector('.setw-save')?.textContent;
      try {
        flushSync(() => view.root.render(<HistoryDataCard />));
        press(button('Clear…')); await settle();
        const clearing = Promise.withResolvers<void>(); answer = clearing.promise;
        press(button('Clear data')); await settle();
        const history = element<HTMLInputElement>('dialog input[type="checkbox"]');
        assert(button('Clear data').getAttribute('aria-busy') === 'true' && button('Cancel').disabled && history.matches(':disabled'), 'The pressed button waits, and the choices are off');
        clearing.reject(new Error('The cache is in use'));
        await until(() => dialog()?.querySelector('[role="alert"]')?.textContent === 'The cache is in use', 'The dialog says why');
        assert(mark() === undefined && document.activeElement === button('Clear data') && !history.matches(':disabled'), 'and the page claims nothing');
        answer = Promise.resolve();
        press(button('Clear data'));
        await until(() => dialog() === null && mark() === 'Cleared', 'Cleared, the row says so');
        assert(document.activeElement === button('Clear…'), 'with the keyboard on the button that asked');
        press(button('Open history'));
        await until(() => view.host.querySelector('[role="alert"] > span')?.textContent === 'Not opened. The browser is still starting', 'A page that did not open says why on its row');
      }
      finally { view.dispose(); }
    }],
    ['Save two quick presses in order, and only the last answer counts', async () => {
      const { now, row, dispose } = await openGeneral();
      const on = () => element(`[aria-label="${QUIET}"]`).ariaChecked;
      try {
        const first = Promise.withResolvers<void>();
        now.answer = first.promise;
        button(QUIET).click(); await settle();
        assert(!button(QUIET).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })), 'Return that stays down switches it once');
        assert(on() === 'false', 'The switch turns at once');
        button(QUIET).click(); await settle();
        assert(on() === 'true' && now.writes.length === 1, 'and back at once, while the first press is still being saved');
        now.answer = Promise.resolve();
        first.reject(new Error('The first one failed'));
        await until(() => now.writes.length === 2, 'The second one follows');
        await wait(50);
        assert(on() === 'true' && row(QUIET).querySelector('[role="alert"]') === null, 'and what was asked for last holds');
      }
      finally { dispose(); }
    }],
    ['Retain a failed instruction and retry the same text', async () => {
      const pending = Promise.withResolvers<never>();
      const writes: AgentSkillInput[] = [];
      Object.defineProperty(window, 'bridge', { configurable: true, value: {
        getAppVersion: async () => ({ version: 'test' }), getAppPreferences: async () => preferences, getAgentRules: async () => [],
        getAgentSkills: async () => writes.slice(1).map(input => ({ ...input, id: 'saved' })),
        getAssistantPermissions: async () => ({ startTasks: false, answerTasks: false, changeWork: false, changePullRequests: false,
          decideForMe: false, todayPicks: true, readAsks: true, quietFinishes: true }),
        addAgentSkill: async (input: AgentSkillInput) => {
          writes.push(input);
          if (writes.length === 1) return pending.promise;
          return [{ ...input, id: 'saved' }];
        },
      } });
      const view = createFixtureRoot();
      try {
        flushSync(() => view.root.render(<SettingsWindow section="rules" workspace={null} onWorkspacesChanged={() => {}} />));
        await settle();
        button('Add a rule', element('section[aria-label="How you work"]', view.host)).click(); await settle();
        const dialog = element<HTMLDialogElement>('dialog', view.host);
        const instruction = () => element<HTMLTextAreaElement>('textarea[aria-label="Instruction"]', dialog);
        changeInput(instruction(), 'Keep my carefully written instructions.');
        await settle(); button('Save rule', dialog).click(); await settle();
        assert(instruction().disabled, 'Pending save prevents new edits from being cleared');
        pending.reject(new Error('Save unavailable'));
        await until(() => dialog.textContent?.includes('Save unavailable') === true, 'Save failure must remain visible in the dialog');
        assert(instruction().value === 'Keep my carefully written instructions.', 'Failed save keeps the instruction');
        button('Save rule', dialog).click();
        await until(() => view.host.querySelector('dialog') === null, 'Successful retry closes the dialog');
        assert(writes.length === 2 && JSON.stringify(writes[0]) === JSON.stringify(writes[1]), 'Retry preserves the full draft');
        assert(writes[0].name === 'Keep my carefully written instructions' && writes[0].scope === 'GLOBAL' && writes[0].enabled,
          `It is named from its first line and every agent follows it: ${JSON.stringify(writes[0])}`);
        await until(() => element('section[aria-label="How you work"]', view.host).textContent?.includes('Keep my carefully written instructions') === true,
          'The page lists the saved instruction');
      }
      finally { view.dispose(); }
    }],
    ['Save quick preference changes in order and recover from failure', async () => {
      const first = Promise.withResolvers<AppPreferencesDto>();
      const writes: AppPreferencesDto[] = [];
      let saved = preferences;
      let fail = false;
      Object.defineProperty(window, 'bridge', { configurable: true, value: {
        getAppVersion: async () => ({ version: 'test' }), getAppPreferences: async () => saved,
        saveAppPreferences: async (value: AppPreferencesDto) => {
          writes.push(value);
          if (writes.length === 1) return first.promise;
          if (fail) throw new Error('Preferences unavailable');
          saved = value; return saved;
        },
      } });
      const view = createFixtureRoot();
      try {
        flushSync(() => view.root.render(<SettingsWindow section="appearance" workspace={null} onWorkspacesChanged={() => {}} />));
        await settle(); button('Light', view.host).click(); await settle();
        button('Dark', view.host).click(); await settle();
        assert(writes.length === 1, 'The second save waits for the first');
        assert(button('Dark', view.host).getAttribute('aria-checked') === 'true', 'The latest choice stays visible while saving');
        first.resolve({ ...preferences, theme: 'LIGHT' });
        await until(() => writes.length === 2, 'Both choices must reach persistence');
        assert(writes[0].theme === 'LIGHT' && writes[1].theme === 'DARK', 'The final choice is saved last');
        await settle(); fail = true; button('System', view.host).click();
        await until(() => view.host.textContent?.includes('Preferences unavailable') === true, 'Failed save is disclosed');
        await settle();
        assert(button('Dark', view.host).getAttribute('aria-checked') === 'true', 'Failed save restores the stored choice');
        fail = false; button('Light', view.host).click(); await settle();
        assert(saved.theme === 'LIGHT', 'A failed save does not poison subsequent saves');
      }
      finally { view.dispose(); }
    }],
    ['Keep the latest automation choice after an earlier queued save fails', async () => {
      const first = Promise.withResolvers<DevelopmentAutomationDto>();
      const writes: DevelopmentAutomationDto[] = [];
      let saved: DevelopmentAutomationDto = { level: 'DRAFT_PR', ciLaneId: null };
      let fail = false;
      const agents = [['codex', true], ['claude', true], ['other', false]].map(([id, repairs]) => ({ id, label: id, readiness: 'READY', version: '1', diagnostic: '', models: [], selectedModel: '', selectedEffort: '',
        capabilities: { ...NO_AGENT_CAPABILITIES, permissionPolicies: repairs ? ['CI_AUTOFIX'] : [] } }));
      Object.defineProperty(window, 'bridge', { configurable: true, value: {
        getAppVersion: async () => ({ version: 'test' }), getAppPreferences: async () => preferences, getAgentRules: async () => [], getAgentSkills: async () => [], getAssistantPermissions: async () => ({ todayPicks: true }),
        getModelSettings: async () => ({ agents: [], providers: agents, apiKeys: [], keyProviders: [] }),
        refreshModelSettings: async () => ({ agents: [], providers: agents, apiKeys: [], keyProviders: [] }),
        getDevelopmentAutomation: async () => saved,
        saveDevelopmentAutomation: async (value: DevelopmentAutomationDto) => {
          writes.push(value);
          if (writes.length === 1) return first.promise;
          if (fail) throw new Error('Automation unavailable');
          saved = value; return saved;
        },
      } });
      const view = createFixtureRoot();
      const slider = () => element<HTMLInputElement>('input[aria-label="Automation"]', view.host);
      try {
        flushSync(() => view.root.render(<SettingsWindow section="rules" workspace={null} onWorkspacesChanged={() => {}} />));
        await settle(); changeInput(slider(), '1'); await settle();
        changeInput(slider(), '2'); await settle();
        assert(writes.length === 1, 'Automation saves run in order');
        first.reject(new Error('Earlier automation save failed'));
        await until(() => writes.length === 2, 'A failed save does not block the latest choice');
        await settle();
        assert(saved.level === 'REVIEW_FIX' && slider().value === '2', 'The last saved automation choice stays visible');
        assert(!view.host.textContent?.includes('Earlier automation save failed'), 'A superseded failure does not label the latest saved choice as failed');
        fail = true; changeInput(slider(), '3');
        await until(() => view.host.textContent?.includes('Automation unavailable') === true, 'The latest save failure stays visible');
        await settle();
        assert(slider().value === '2', 'The latest save failure restores the stored choice');
        fail = false; button('CI repair agent', view.host).click(); await settle();
        const offered = [...view.host.querySelectorAll('[role="listbox"][aria-label="CI repair agent"] [role="option"]')].map(option => option.textContent);
        assert(offered.join() === 'Same agent as development,codex,claude', `Only agents that can repair CI are offered: ${offered.join()}`);
        button('claude', view.host).click();
        await until(() => saved.ciLaneId === 'claude', 'One of them is saved');
      }
      finally { view.dispose(); }
    }],
  ]);
}
