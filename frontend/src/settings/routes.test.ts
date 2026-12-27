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
import { describe, expect, it, vi } from 'vitest';
import {
  SETTINGS_ENTRIES,
  entryFor,
  readLastSection,
  sectionNamed,
  settingsLocationFromRoute,
  settingsRoute,
} from './routes';

describe('settings routes', () => {
  it('round-trips every page', () => {
    for (const entry of SETTINGS_ENTRIES) {
      const workspaceId = entry.group === 'Workspace' ? 'ws-1' : null;
      const parsed = settingsLocationFromRoute(settingsRoute(entry.section, workspaceId));
      expect(parsed).toEqual({ section: entry.section, workspaceId });
    }
  });

  it('puts what is yours first, and the pages about agents in the order of how much they do by themselves', () => {
    const pages = (group: string) => SETTINGS_ENTRIES.filter(entry => entry.group === group).map(entry => entry.label);
    expect(pages('Account')).toEqual(['Profile', 'Usage', 'Resources']);
    expect(pages('Agents')).toEqual(['Rules', 'Assistant', 'Models', 'MCP servers']);
    expect(pages('App').slice(-2)).toEqual(['Keyboard shortcuts', 'Dictation']);
    expect(settingsRoute('profile')).toBe('#/settings/account/profile');
    expect(settingsRoute('dictation')).toBe('#/settings/app/dictation');
    expect(settingsRoute('jira')).toBe('#/settings/integrations/jira');
    expect(entryFor('google')).toMatchObject({ label: 'Google Workspace', group: 'Integrations' });
  });

  it('leads the addresses and names from before to the pages that hold those settings now', () => {
    expect(settingsLocationFromRoute('#/settings/agents/workflow')).toEqual({ section: 'rules', workspaceId: null });
    expect(settingsLocationFromRoute('#/settings/agents/features')).toEqual({ section: 'assistant', workspaceId: null });
    expect(['workflow', 'skills', 'features', 'models'].map(sectionNamed)).toEqual(['rules', 'rules', 'assistant', 'models']);
    expect(sectionNamed('nonsense')).toBeNull();
    // The page Settings was left on is kept by its name.
    const left = vi.fn();
    vi.stubGlobal('window', { localStorage: { getItem: left } });
    try {
      left.mockReturnValue('features');
      expect(readLastSection()).toBe('assistant');
      left.mockReturnValue('workflow');
      expect(readLastSection()).toBe('rules');
      left.mockReturnValue(null);
      expect(readLastSection()).toBe('models');
    }
    finally { vi.unstubAllGlobals(); }
  });

  it('carries the workspace a link names, so a link can edit one the app is not showing', () => {
    expect(settingsLocationFromRoute('#/settings/workspace/ws-9/agents'))
      .toEqual({ section: 'ws-agents', workspaceId: 'ws-9' });
    expect(settingsLocationFromRoute('#/settings/workspace/agents'))
      .toEqual({ section: 'ws-agents', workspaceId: null });
  });

  it('escapes a workspace id that would otherwise split the path', () => {
    expect(settingsRoute('ws-account', 'a/b')).toBe('#/settings/workspace/a%2Fb/sign-in');
    expect(settingsLocationFromRoute(settingsRoute('ws-account', 'a/b')))
      .toEqual({ section: 'ws-account', workspaceId: 'a/b' });
  });

  it('leaves the section unset for a bare hash so the last-open page can be restored', () => {
    expect(settingsLocationFromRoute('#/settings')).toEqual({ section: null, workspaceId: null });
    expect(settingsLocationFromRoute('#/settings/')).toEqual({ section: null, workspaceId: null });
  });

  it('is not fooled by another route or an unknown page', () => {
    expect(settingsLocationFromRoute('#/home')).toBeNull();
    expect(settingsLocationFromRoute('#/workspaces/ws-1/settings')).toBeNull();
    expect(settingsLocationFromRoute('#/settings/agents/nonsense')).toEqual({ section: null, workspaceId: null });
  });

  it('leaves out iPhone access and Resources for work on a Cloud host, and the Remote server and chat too in the Mac’s window onto it', async () => {
    const mac = SETTINGS_ENTRIES.map(entry => entry.section);
    expect(mac).toEqual(expect.arrayContaining(['remote-access', 'remote-server', 'chat', 'resources']));
    const sections = async (bridge: object) => {
      vi.stubGlobal('window', { bridge });
      vi.resetModules();
      try { return (await import('./routes')).SETTINGS_ENTRIES.map(entry => entry.section); }
      finally {
        vi.unstubAllGlobals();
        vi.resetModules();
      }
    };
    expect(await sections({ client: true, clientHost: null })).toEqual(mac.filter(section => !['remote-access', 'resources'].includes(section)));
    expect(await sections({ client: true, clientHost: { name: 'Cloud host', server: 'shifting.example.com' } }))
      .toEqual(mac.filter(section => !['remote-access', 'remote-server', 'chat', 'resources'].includes(section)));
  });
});
