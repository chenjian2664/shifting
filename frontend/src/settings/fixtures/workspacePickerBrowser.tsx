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
import AppSidebar from '../../AppSidebar';
import type { WorkspaceDto, WorkspaceRelationshipsDto, WorkspaceSettingsDto } from '../../types';
import { findSettings } from '../searchTitles';
import SettingsWindow from '../SettingsWindow';
import '../../css/base.css';
import '../../css/settings-window.css';
import { assert, changeInput, element, press } from '../../fixtures/harness';
import { errorMessage } from '../../errorMessage';

const settle = () => new Promise<void>(resolve => setTimeout(() => requestAnimationFrame(() => resolve()), 0));

function workspace(id: string, owner: string, repo: string) {
  return {
    id,
    name: `${owner}/${repo}`,
    selectedOwner: owner,
    selectedRepo: repo,
    monitoredOwner: owner,
    monitoredRepo: repo,
    hostingServer: { provider: 'GITHUB', webBaseUrl: 'https://github.com', apiBaseUrl: 'https://api.github.com' }, localRepositoryPath: `/managed/${id}/repository`,
  };
}

const WORKSPACES = [workspace('ws-1', 'contributor', 'repository-copy'), workspace('ws-2', 'owner', 'charts')];

/** Counts what the window asked for, so a reload can be told apart from a stuck page. */
function stubBridge(reads: string[]) {
  const writes: { workspaceId: string; value: string }[] = [];
  const bridge = {
    getAppVersion: async () => ({ version: '0.4.0' }),
    listWorkspaces: async () => WORKSPACES,
    getWorkspaceRelationships: async (): Promise<WorkspaceRelationshipsDto> => ({ links: [], related: [], line: [] }),
    getAppPreferences: async () => ({ taskRetentionDays: 7, recentRetentionDays: 14, prWarmCount: 30 as const, autoMergeDelayMinutes: 60, focusWindowDays: 2, theme: 'SYSTEM' }),
    getGitHubAccount: async () => ({ configured: false }),
    getWorkspaceSettings: async (id: string): Promise<WorkspaceSettingsDto> => {
      reads.push(id);
      return {
        commitsTarget: { remote: 'upstream', branch: id === 'ws-1' ? 'master' : 'main', overridden: false },
        agents: [],
        reviewer: false,
        signIn: null,
      };
    },
    setWorkspaceCommitsTarget: async (workspaceId: string, value: string) => { writes.push({ workspaceId, value }); return { remote: 'upstream', branch: value, overridden: true }; },
    controlWindow: async (): Promise<void> => undefined,
  };
  Object.defineProperty(window, 'bridge', { value: bridge, configurable: true });
  return writes;
}

/**
 * The app's own composition: one sidebar beside the content pane. Mounting
 * SettingsWindow alone would no longer exercise the picker — settings shares the
 * app sidebar instead of carrying one of its own.
 */
function Harness({ exits, opened }: { exits: () => void; opened: string[] }) {
  const [workspaceId, setWorkspaceId] = useState('ws-1');
  const picked = (WORKSPACES.find(candidate => candidate.id === workspaceId) ?? WORKSPACES[0]) as WorkspaceDto;
  return (
    <>
      <AppSidebar onOpenRecent={() => {}} width={360}
        workspace={null}
        settings={{
          section: 'ws-repository',
          github: false,
          workspaces: WORKSPACES as WorkspaceDto[],
          workspaceId: picked.id,
          onSection: section => { opened.push(section); },
          onWorkspace: setWorkspaceId,
          onExit: exits,
        }}
      />
      <main className="app-content">
        <SettingsWindow section="ws-repository" workspace={picked} onWorkspacesChanged={() => {}} />
      </main>
    </>
  );
}

function fixture(reads: string[], onExit: () => void = () => {}) {
  const writes = stubBridge(reads);
  const host = document.createElement('div');
  host.className = 'app-shell';
  host.style.cssText = 'display:flex;height:600px;width:1200px;overflow:hidden';
  document.body.append(host);
  const root = createRoot(host);
  /** The pages of the settings asked for. */
  const opened: string[] = [];
  flushSync(() => root.render(<Harness exits={onExit} opened={opened} />));

  return {
    host,
    writes,
    opened,
    text: () => host.textContent ?? '',
    sidebar: () => host.querySelector<HTMLElement>('.app-sidebar'),
    async click(label: string) {
      const button = [...host.querySelectorAll('button')]
        .find(item => item.getAttribute('aria-label') === label || item.textContent?.trim() === label);
      assert(button !== undefined && !button.disabled, `Button ${label} must be available`);
      press(button);
      await settle();
    },
    /** Options carry an avatar in their text, so they are matched on their label alone. */
    async pick(label: string) {
      const option = [...host.querySelectorAll('.setw-menu .slate-menu__item')]
        .find(item => item.querySelector('.slate-menu__label')?.textContent?.trim() === label);
      assert(option instanceof HTMLButtonElement && !option.disabled, `Workspace ${label} must be offered`);
      option.click();
      await settle();
    },
    menu: () => host.querySelector<HTMLElement>('.setw-menu'),
    async type(label: string, value: string) {
      const input = element<HTMLInputElement>(`input[aria-label="${label}"]`, host, `Input ${label} must be available`);
      changeInput(input, value);
      await settle();
    },
    dispose() { flushSync(() => root.unmount()); host.remove(); },
  };
}

export async function run(): Promise<{ name: string; error?: string }[]> {
  const results: { name: string; error?: string }[] = [];
  const check = async (
    name: string,
    test: (view: ReturnType<typeof fixture>, reads: string[]) => Promise<void>,
  ) => {
    const reads: string[] = [];
    const view = fixture(reads);
    try {
      await settle();
      await settle();
      await test(view, reads);
      results.push({ name });
    }
    catch (error) { results.push({ name, error: errorMessage(error) }); }
    finally { view.dispose(); }
  };

  const target = (view: ReturnType<typeof fixture>) => view.host.querySelector<HTMLInputElement>('[aria-label="Default target branch"]')?.value;

  await check('re-picking the workspace already open leaves its settings on screen', async (view, reads) => {
    assert(target(view) === 'master', 'The workspace settings must load first');
    assert(reads.length === 1, `Expected one read, got ${reads.length}`);

    await view.click('Workspace being edited');
    await view.pick('contributor/repository-copy');
    await settle();

    // The bug: choosing the open workspace blanked the page with nothing left to refill it.
    assert(target(view) === 'master', 'Re-picking the open workspace must not blank the page');
  });

  await check('switching workspace loads the one that was chosen', async (view, reads) => {
    await view.click('Workspace being edited');
    await view.pick('owner/charts');
    await settle();
    await settle();

    assert(reads.includes('ws-2'), `Expected ws-2 to be read, got ${JSON.stringify(reads)}`);
    assert(target(view) === 'main', 'The chosen workspace settings must be shown');
  });

  await check('a branch typed for one workspace is saved for that one, and never for the one picked next', async view => {
    await view.type('Default target branch', 'release-for-first');
    await view.click('Workspace being edited');
    await view.pick('owner/charts');
    await settle();

    assert(target(view) === 'main', 'The target must come from the chosen workspace');
    assert(JSON.stringify(view.writes) === JSON.stringify([{ workspaceId: 'ws-1', value: 'release-for-first' }]), `What was typed is saved where it was typed: ${JSON.stringify(view.writes)}`);
    await view.type('Default target branch', 'release-for-second');
    assert(view.writes.length === 1, 'Nothing is saved while it is typed');
    element('[aria-label="Default target branch"]', view.host).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    assert(JSON.stringify(view.writes.slice(1)) === JSON.stringify([{ workspaceId: 'ws-2', value: 'release-for-second' }]), 'Return saves the other one for the workspace that is open');
  });

  await check('the workspace menu is not clipped by the sidebar it opens in', async view => {
    await view.click('Workspace being edited');
    const menu = view.menu();
    assert(menu !== null, 'The menu must open');
    const side = view.sidebar();
    assert(side !== null, 'The settings nav must be the app sidebar');
    // An ancestor that scrolls clips an absolutely positioned menu at its padding box.
    const clip = side.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    assert(
      Math.round(box.right) <= Math.round(clip.right) && Math.round(box.left) >= Math.round(clip.left),
      `The menu overflows the sidebar horizontally by ${Math.round(box.right - clip.right)}px`,
    );
    assert(
      Math.round(box.bottom) <= Math.round(clip.bottom),
      `The menu overflows the sidebar bottom by ${Math.round(box.bottom - clip.bottom)}px and is clipped`,
    );
    assert(box.width > 100, `The menu collapsed to ${Math.round(box.width)}px`);
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await settle();
    assert(view.menu() === null && document.activeElement?.getAttribute('aria-label') === 'Workspace being edited', 'Escape returns to the workspace control');
    await view.type('Search account and settings', 'sign');
    const search = element<HTMLInputElement>('input[aria-label="Search account and settings"]', view.host);
    search.focus();
    const rows = [...view.host.querySelectorAll<HTMLElement>('.is-found > .app-sidebar__item')];
    const lit = () => rows.flatMap((row, index) => row.dataset.lit === undefined ? [] : [index]).join();
    const press = async (key: string) => { search.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await settle(); };
    assert(rows.length > 1 && lit() === '0' && search.getAttribute('aria-activedescendant') === rows[0].id, `The nearest setting is lit: ${rows.length}, ${lit()}`);
    await press('ArrowDown');
    assert(lit() === '1' && search.getAttribute('aria-activedescendant') === rows[1].id && document.activeElement === search, `The arrows move the light, not the keyboard: ${lit()}`);
    await press('ArrowUp'); await press('ArrowUp');
    assert(lit() === String(rows.length - 1), `and go round: ${lit()}`);
    rows[1].dispatchEvent(new MouseEvent('mousemove', { bubbles: true })); await settle();
    assert(lit() === '1', `The pointer moves the same one: ${lit()}`);
    await press('Enter');
    assert(view.opened.join() === findSettings('sign')[1].entry.section, `Return opens the one that is lit: ${view.opened.join()}`);
    await view.click('Clear settings search');
    assert(document.activeElement === search && search.value === '', 'Clearing keeps focus in settings search');
  });

  await (async () => {
    const name = 'Back to app leaves settings through its own handler';
    let left = 0;
    const view = fixture([], () => { left += 1; });
    try {
      await settle();
      await view.click('Back to app');
      assert(left === 1, `Back to app must leave settings, called ${left} times`);
      results.push({ name });
    }
    catch (error) { results.push({ name, error: errorMessage(error) }); }
    finally { view.dispose(); }
  })();

  await check('settings shares the sidebar rather than carrying its own', async view => {
    assert(view.host.querySelectorAll('.app-sidebar').length === 1, 'There must be exactly one sidebar');
    assert(view.host.querySelector('.setw-side') === null, 'The settings-only sidebar must be gone');
    // Shares the chrome, not the app's own tabs.
    assert(view.host.querySelector('[aria-label="Settings navigation"]') !== null, 'Settings supplies the nav body');
    assert(view.host.querySelector('[aria-label="Workspace navigation"]') === null, 'Settings must not show the app tabs');

    // The pane scrolls inside .app-content rather than pushing past it.
    const pane = element('.setw-scroll', view.host, 'The settings content pane must be present');
    const content = element('.app-content', view.host, 'Settings must sit in the shell content area');
    assert(
      Math.round(pane.getBoundingClientRect().bottom) <= Math.round(content.getBoundingClientRect().bottom),
      'The settings pane must not overflow the content area',
    );
    assert(getComputedStyle(pane).overflowY === 'auto', 'The settings pane must be what scrolls');
  });

  return results;
}
