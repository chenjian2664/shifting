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
import { createRoot, type Root } from 'react-dom/client';
import { StartItemDialog } from '../../agents/StartItemDialog';
import { PREVIEW_CATALOG } from '../../agents/fixtures/previewBridge';
import { assert, button, changeInput, element, runScenarios, settle, until } from '../../fixtures/harness';
import type { Bridge, SourceLimitDto, SourceTaskDto, WorkspaceDto } from '../../types';
import { workspaceFixture } from '../../workspaces/fixtures/workspace';
import { JiraSites, WebsitesCard } from '../SourceRepositories';
import '../../index.css';
import '../../css/settings-window.css';

const LONG_TITLE = 'Read the upload limit from the settings and say it before a large file is sent, also on the phone and in the upload window';

const repository = (id: string, repo: string) => workspaceFixture({ id, name: `owner/${repo}`, selectedOwner: 'owner', selectedRepo: repo, monitoredOwner: 'owner', monitoredRepo: repo });
export const REPOSITORIES: WorkspaceDto[] = [repository('service', 'service'), repository('tools', 'internal-tools'), repository('app', 'repo'),
  repository('long', 'internal-platform-observability-metrics-and-traces-for-every-region')];
const SITES = [{ id: 'cloud', name: 'Demo', url: 'https://demo.atlassian.net' }, { id: 'labs', name: 'Demo Labs', url: 'https://demo-labs.atlassian.net' }];

let root: Root | undefined;
let limits: SourceLimitDto[] | null;
let tasks: SourceTaskDto[];
let failing: string | null;
let refused: string | null;
let tasksFail: boolean;
const writes: string[] = [];

export async function mount(saved: SourceLimitDto[] | null, read: SourceTaskDto[] = [], shown = <><JiraSites sites={[...SITES, SITES[0]]} /><WebsitesCard /></>) {
  root?.unmount();
  document.body.replaceChildren();
  limits = saved;
  tasks = read;
  failing = null;
  refused = null;
  tasksFail = false;
  writes.length = 0;
  const bridge: Partial<Bridge> = {
    listWorkspaces: async () => REPOSITORIES,
    getPublicRepositories: async () => ['app'],
    getSourceLimits: async () => {
      if (failing !== null) throw new Error(failing);
      return limits;
    },
    getSourceTasks: async (_kind, id) => {
      if (tasksFail) throw new Error('Internal server error');
      return id.includes('.') || id === 'cloud' ? tasks : [];
    },
    saveSourceLimit: async limit => {
      writes.push(JSON.stringify(limit));
      if (limit.id === 'com') throw new Error('Enter a website such as docs.demo.example');
      limits = [...(limits ?? []).filter(line => line.id !== limit.id), { ...limit, host: limit.kind === 'JIRA' ? 'demo.atlassian.net' : limit.id }];
      return limits;
    },
    removeSourceLimit: async (_kind, id) => {
      writes.push(`remove ${id}`);
      limits = (limits ?? []).filter(line => line.id !== id);
      return limits;
    },
    removeAllSourceLimits: async () => {
      if (refused !== null) throw new Error(refused);
      writes.push('remove all');
      failing = null;
      limits = [];
      return limits;
    },
    itemStartOptions: async ref => ({ kind: 'JIRA', sourceId: 'JIRA:5:cloud:7', label: 'DEMO-7', workspaceId: ref === 'jira:cloud:7' ? null : 'app', revision: null,
      completionRule: 'MERGED_DELIVERY', closeRule: null, closedWorkspaceIds: ['app', 'long'] }),
    getModelSettings: async () => PREVIEW_CATALOG,
    getDevelopmentAutomation: async () => ({ level: 'DRAFT_PR', ciLaneId: null }),
  };
  Object.defineProperty(window, 'bridge', { value: bridge, configurable: true });
  const page = document.body.appendChild(document.createElement('main'));
  page.className = 'setw-page';
  page.style.margin = '24px auto';
  root = createRoot(page);
  root.render(shown);
  await settle();
}

const limited: SourceLimitDto[] = [
  { kind: 'JIRA', id: 'cloud', host: 'demo.atlassian.net', allRepositories: false, workspaceIds: ['service', 'tools'] },
  { kind: 'JIRA', id: 'former', host: 'old.atlassian.net', allRepositories: false, workspaceIds: ['service'] },
  { kind: 'WEB', id: 'demo.example', host: 'demo.example', allRepositories: false, workspaceIds: ['service', 'unwatched'] },
  { kind: 'WEB', id: 'docs.demo.example', host: 'docs.demo.example', allRepositories: true, workspaceIds: [] },
];
export { limited };
const rows = () => [...document.querySelectorAll('.setw-row')].map(row => `${element('.setw-row-title', row).textContent}: ${element('.setw-row-sub', row).textContent}`);
const tick = (name: string) => {
  const row = [...document.querySelectorAll('dialog .setw-repos label')].find(label => element('.setw-repos__name', label).textContent === name);
  element<HTMLInputElement>('input', row).click();
};
const noSideways = () => assert(document.documentElement.scrollWidth <= document.documentElement.clientWidth, 'Nothing scrolls sideways');

export async function run() {
  return runScenarios(Object.entries({
    async 'names every site and website once, with who may use it'() {
      await mount(limited);
      assert(rows().join('|') === 'Demo: demo.atlassian.net · 2 repositories|Demo Labs: demo-labs.atlassian.net · All repositories|old.atlassian.net: Not connected · 1 repository'
        + '|demo.example: and everything under it · 2 repositories|docs.demo.example: and everything under it · All repositories', `Rows: ${rows().join('|')}`);
      noSideways();
    },
    async 'offers no limits on a host that has none to set'() {
      await mount(null);
      assert(rows().join('|') === 'Demo: demo.atlassian.net|Demo Labs: demo-labs.atlassian.net', `Only the connected sites: ${rows().join('|')}`);
      assert(document.querySelectorAll('button, [role=alert]').length === 0 && !document.body.textContent?.includes('Websites'), `With nothing to set, and no error: ${document.body.textContent}`);
    },
    async 'never shows a list it could not read as no limits'() {
      await mount([]);
      failing = 'Internal server error';
      root?.render(<WebsitesCard key="again" />);
      await until(() => document.querySelector('[role=alert]') !== null, 'The failure is shown');
      assert(document.querySelector('.setw-card') === null && !document.body.textContent?.includes('may be used by every repository'), 'Neither rows nor Add stand where nothing was read, nor that the rest is open');
      failing = null;
      button('Try again').click();
      await until(() => document.querySelector('.setw-card') !== null, 'Trying again reads the list');
      assert(!document.body.textContent?.includes('Remove all limits'), 'A list that reads changes one line at a time');
    },
    async 'takes every limit away when the list no longer reads, once that is confirmed'() {
      await mount(limited);
      failing = 'Internal server error';
      root?.render(<WebsitesCard key="again" />);
      await until(() => document.querySelector('[role=alert]')?.textContent?.startsWith('Could not read the limits. Internal server error') === true, 'The failure says what could not be read');
      const [again, all] = [button('Try again'), button('Remove all limits')].map(each => each.getBoundingClientRect());
      assert(all.left - again.right === 12 && Math.abs(all.top - again.top) < 1, `Both ways out stand together: ${again.right} ${all.left}`);
      noSideways();
      button('Remove all limits').click(); await settle();
      const question = () => document.querySelector<HTMLDialogElement>('dialog.sh-confirm-dialog');
      assert(question()?.textContent?.includes('Every repository may then use every Jira site and website, until you set limits again.') === true, `It says what that opens: ${question()?.textContent}`);
      button('Cancel', question() ?? document).click(); await settle();
      assert(question() === null && writes.length === 0 && document.querySelector('.setw-card') === null, 'Cancel leaves the list as it is');
      button('Remove all limits').click(); await settle();
      refused = 'The database is locked';
      button('Remove all limits', question() ?? document).click();
      await until(() => question()?.querySelector('[role=alert]')?.textContent === 'The database is locked', 'A refusal is told where it was asked');
      refused = null;
      button('Remove all limits', question() ?? document).click();
      await until(() => document.querySelector('.setw-card') !== null, 'The list reads again');
      assert(question() === null && writes.join() === 'remove all' && rows().length === 0, `Nothing is limited any more: ${writes.join()} ${rows().join('|')}`);
    },
    async 'says when nobody could check which open tasks have something of a site'() {
      await mount(limited);
      tasksFail = true;
      button('Edit Demo').click();
      await until(() => document.querySelector('.setw-source__tasks')?.textContent === 'Could not check which open tasks have something of it.', 'Silence would read as none');
      button('All repositories').click(); await settle();
      assert(document.querySelector('.setw-source__tasks') === null, 'A site for every repository leaves no task out');
      button('Cancel').click(); await settle();
      button('Add a website').click();
      await until(() => document.querySelector('dialog .setw-repos') !== null, 'The repositories load');
      changeInput(element('dialog input:not([type=checkbox])'), 'wiki');
      await new Promise(resolve => window.setTimeout(resolve, 400)); await settle();
      assert(document.querySelector('.setw-source__tasks') === null, 'A website still being typed is no failure');
      button('Cancel').click(); await settle();
    },
    async 'closes a site to a repository only once one is chosen, and names what stays'() {
      await mount([], [{ taskId: 't1', workspaceId: 'app', title: LONG_TITLE }, { taskId: 't2', workspaceId: 'service', title: 'Raise the limit' }]);
      button('Edit Demo').click();
      await until(() => document.querySelector('dialog .setw-repos') !== null, 'The repositories load');
      button('Chosen').click(); await settle();
      assert(button('Save').disabled, 'Nothing is saved while no repository is chosen');
      assert([...document.querySelectorAll('.setw-repos li')].map(row => [...row.querySelectorAll('.setw-repos__name, .setw-repos__tail')].map(part => part.textContent).join(', ')).join('|')
        === 'owner/service|owner/internal-tools|owner/repo, public|'
        + 'owner/internal-platform-observability-metrics-and-traces-for-every-region', 'Each repository, and which of them is public');
      const named = [...document.querySelectorAll<HTMLElement>('.setw-repos__name')];
      assert(named[3].scrollWidth > named[3].clientWidth && named.every(name => name.title === name.textContent), `A name that is cut is whole on hover: ${named.map(name => name.title).join('|')}`);
      await until(() => document.querySelectorAll('.setw-source__tasks li').length === 2, 'Both tasks have something of the site');
      tick('owner/service'); await settle();
      assert(document.querySelector('.setw-source__tasks')?.textContent === `1 open task has something of it already. What it read stays in its conversation.${LONG_TITLE}owner/repo`,
        'A task of a chosen repository is no news');
      assert(element('.setw-source__tasks li > span').title === 'owner/repo', 'Its repository is whole on hover too');
      noSideways();
      button('Save').click();
      await until(() => document.querySelector('dialog') === null, 'Saving closes the dialog');
      assert(writes[0] === '{"kind":"JIRA","id":"cloud","allRepositories":false,"workspaceIds":["service"]}', `Saved: ${writes[0]}`);
      assert(rows()[0] === 'Demo: demo.atlassian.net · 1 repository', 'The row says so');
    },
    async 'adds a website to keep it out, and says when its name is none'() {
      await mount([], [{ taskId: 't1', workspaceId: 'app', title: 'Raise the limit' }]);
      button('Add a website').click();
      await until(() => document.querySelector('dialog .setw-repos') !== null, 'The repositories load');
      assert(element('[role=radio][aria-checked=true]').textContent === 'Chosen' && button('Add website').disabled, 'A website is added to keep it out of something');
      changeInput(element('dialog input:not([type=checkbox])'), 'com');
      tick('owner/service'); await settle();
      button('Add website').click();
      await until(() => document.querySelector('dialog [role=alert]') !== null, 'A name that is none says why');
      // As the browser names it, by which the backend knows its pages.
      changeInput(element('dialog input:not([type=checkbox])'), 'https://Wiki.Straße.example/start');
      await until(() => document.querySelector('.setw-source__tasks') !== null, 'The tasks that have a page of it are named before it is saved');
      button('All repositories').click(); await settle();
      assert(element('dialog').textContent?.includes('Its pages then count as public'), 'Opening a website to all says what that means');
      button('Chosen').click(); await settle();
      button('Add website').click();
      await until(() => rows().includes('wiki.xn--strae-oqa.example: and everything under it · 1 repository'), `The website has its row: ${rows()}`);
    },
    async 'lets go of repositories that are gone, and of a website'() {
      await mount(limited);
      button('Edit demo.example').click();
      await until(() => document.querySelector('dialog .setw-repos') !== null, 'The repositories load');
      tick('1 repository you no longer watch'); await settle();
      button('Save').click();
      await until(() => document.querySelector('dialog') === null, 'Saving closes the dialog');
      assert(writes[0].endsWith('"workspaceIds":["service"]}'), 'The one that is gone is no longer counted');
      button('Edit demo.example').click();
      await until(() => document.querySelector('dialog .setw-repos') !== null, 'The repositories load');
      button('Remove').click();
      await until(() => !rows().some(row => row.startsWith('demo.example')), 'Its row goes');
      assert(writes[1] === 'remove demo.example', 'Removing a website opens it again');
    },
    async 'a ticket starts only where its site is open'() {
      const dialog = (ref: string) => <StartItemDialog key={ref} itemRef={ref} title="Uploads fail over 10 MB" onCancel={() => {}} onStart={() => {}} />;
      await mount([], [], dialog('jira:cloud:7'));
      await until(() => document.querySelector('.start-item select') !== null, 'The start dialog loads');
      assert([...document.querySelectorAll('.start-item select option')].map(option => option.textContent).join('|') === 'Choose a workspace|owner/service|owner/internal-tools',
        'Closed repositories are not offered');
      assert(element('.start-item').textContent?.includes('2 repositories may not use tickets from this Jira site.'), 'The dialog says that some are left out');
      root?.render(dialog('jira:cloud:8'));
      await until(() => document.querySelector('.start-item [role=alert]') !== null, 'A ticket of a closed repository says why it does not start');
      assert(button('Start task').disabled, 'It cannot be started');
    },
  }));
}
