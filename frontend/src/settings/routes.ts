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
import { pageName } from '@shifting/remote/contracts';
import { isClientWindow, isMacHostWindow } from '../clientWindow';
import { cloudServer } from '../cloudServer';

/** Every page of the settings window, in sidebar order. */
export type SettingsSection =
  | 'profile'
  | 'usage'
  | 'resources'
  | 'general'
  | 'remote-access'
  | 'remote-server'
  | 'chat'
  | 'appearance'
  | 'browser'
  | 'shortcuts'
  | 'dictation'
  | 'rules'
  | 'assistant'
  | 'models'
  | 'mcp'
  | 'github'
  | 'gitlab'
  | 'jira'
  | 'google'
  | 'slack'
  | 'ws-repository'
  | 'ws-agents'
  | 'ws-account'
  | 'ws-advanced';

/** Account holds what is yours rather than how the app behaves; the nav draws it first, without a heading. */
export type SettingsGroup = 'Account' | 'App' | 'Agents' | 'Integrations' | 'Workspace';

export type SettingsEntry = {
  section: SettingsSection;
  group: SettingsGroup;
  label: string;
  /** The path segment after the group, e.g. `models` in `#/settings/agents/models`. */
  slug: string;
};

const GROUP_SLUGS: Record<SettingsGroup, string> = {
  Account: 'account',
  App: 'app',
  Agents: 'agents',
  Integrations: 'integrations',
  Workspace: 'workspace',
};

const ALL_SETTINGS_ENTRIES: SettingsEntry[] = [
  { section: 'profile', group: 'Account', label: 'Profile', slug: 'profile' },
  { section: 'usage', group: 'Account', label: 'Usage', slug: 'usage' },
  { section: 'resources', group: 'Account', label: 'Resources', slug: 'resources' },
  { section: 'rules', group: 'Agents', label: 'Rules', slug: 'rules' },
  { section: 'assistant', group: 'Agents', label: 'Assistant', slug: 'assistant' },
  { section: 'models', group: 'Agents', label: 'Models', slug: 'models' },
  { section: 'mcp', group: 'Agents', label: 'MCP servers', slug: 'mcp' },
  { section: 'general', group: 'App', label: 'General', slug: 'general' },
  { section: 'appearance', group: 'App', label: 'Appearance', slug: 'appearance' },
  { section: 'remote-access', group: 'App', label: 'iPhone access', slug: 'iphone' },
  { section: 'remote-server', group: 'App', label: pageName(cloudServer()), slug: 'remote' },
  { section: 'chat', group: 'App', label: 'Chat', slug: 'chat' },
  { section: 'browser', group: 'App', label: 'Browser', slug: 'browser' },
  { section: 'shortcuts', group: 'App', label: 'Keyboard shortcuts', slug: 'shortcuts' },
  { section: 'dictation', group: 'App', label: 'Dictation', slug: 'dictation' },
  { section: 'github', group: 'Integrations', label: 'GitHub', slug: 'github' },
  { section: 'gitlab', group: 'Integrations', label: 'GitLab', slug: 'gitlab' },
  { section: 'google', group: 'Integrations', label: 'Google Workspace', slug: 'google' },
  { section: 'jira', group: 'Integrations', label: 'Jira', slug: 'jira' },
  { section: 'slack', group: 'Integrations', label: 'Slack', slug: 'slack' },
  { section: 'ws-repository', group: 'Workspace', label: 'Repository', slug: 'repository' },
  { section: 'ws-agents', group: 'Workspace', label: 'Model overrides', slug: 'agents' },
  { section: 'ws-account', group: 'Workspace', label: 'Sign-in', slug: 'sign-in' },
  { section: 'ws-advanced', group: 'Workspace', label: 'Advanced', slug: 'advanced' },
];

/**
 * Work on a Cloud host needs no iPhone access here, and shows no disk or load of this computer's; the window the Mac app opens onto
 * its host leaves the Remote server and chat to the Mac app too.
 */
const CLIENT_HIDDEN: ReadonlySet<SettingsSection> = new Set(['remote-access', 'resources', ...isMacHostWindow() ? ['remote-server', 'chat'] as const : []]);

export const SETTINGS_ENTRIES: SettingsEntry[] = isClientWindow() ? ALL_SETTINGS_ENTRIES.filter(entry => !CLIENT_HIDDEN.has(entry.section)) : ALL_SETTINGS_ENTRIES;

/** Pages that go by another name now: links the Assistant left in a conversation and the page Settings was left on still have the one from before. */
const FORMER: Record<string, SettingsSection> = { workflow: 'rules', skills: 'rules', features: 'assistant' };

/** The page a saved name stands for, or null when there is none here. */
export function sectionNamed(name: string): SettingsSection | null {
  const section = FORMER[name] ?? name;
  return SETTINGS_ENTRIES.find(entry => entry.section === section)?.section ?? null;
}

export const SETTINGS_GROUPS: SettingsGroup[] = ['Account', 'App', 'Agents', 'Integrations', 'Workspace'];

export function isWorkspaceSection(section: SettingsSection): boolean {
  return section.startsWith('ws-');
}

export function entryFor(section: SettingsSection): SettingsEntry {
  const entry = SETTINGS_ENTRIES.find(candidate => candidate.section === section);
  if (entry === undefined) throw new Error(`unknown settings section: ${section}`);
  return entry;
}

/** The Rules page with one rule open: what it does, and each time it did. */
export const ruleRoute = (id: string): string => `${settingsRoute('rules')}?rule=${encodeURIComponent(id)}`;

/**
 * Builds the hash for one page. A workspace page carries the workspace it
 * edits, so a link can send someone to another workspace's settings without
 * first switching the app to it.
 */
export function settingsRoute(section: SettingsSection, workspaceId?: string | null): string {
  const entry = entryFor(section);
  if (!isWorkspaceSection(section)) {
    return `#/settings/${GROUP_SLUGS[entry.group]}/${entry.slug}`;
  }
  return workspaceId
    ? `#/settings/workspace/${encodeURIComponent(workspaceId)}/${entry.slug}`
    : `#/settings/workspace/${entry.slug}`;
}

/**
 * Reads a settings hash. Returns null for anything that is not a settings
 * route, and a null section for a bare `#/settings` so the caller can restore
 * the last-open page instead of guessing one.
 */
export function settingsLocationFromRoute(hash: string): { section: SettingsSection | null; workspaceId: string | null } | null {
  const match = /^#\/settings(?:\/(.*))?$/.exec(hash.split('?')[0]);
  if (match === null) return null;
  const rest = (match[1] ?? '').split('/').filter(part => part.length > 0).map(decodeURIComponent);
  if (rest.length === 0) return { section: null, workspaceId: null };

  if (rest[0] === GROUP_SLUGS.Workspace) {
    // `workspace/<id>/<slug>` names a workspace; `workspace/<slug>` means the currently selected one.
    const slug = rest.length >= 3 ? rest[2] : rest[1];
    const workspaceId = rest.length >= 3 ? rest[1] : null;
    const entry = SETTINGS_ENTRIES.find(candidate => candidate.group === 'Workspace' && candidate.slug === slug);
    return entry === undefined ? { section: null, workspaceId: null } : { section: entry.section, workspaceId };
  }

  const entry = SETTINGS_ENTRIES.find(
    candidate => GROUP_SLUGS[candidate.group] === rest[0] && candidate.slug === rest[1],
  );
  return { section: entry?.section ?? (rest[1] in FORMER ? sectionNamed(rest[1]) : null), workspaceId: null };
}

/** Which page settings reopens on. Personal, this Mac, not worth a backend row. */
const LAST_SECTION_KEY = 'shifting.settings.section';

export function readLastSection(): SettingsSection {
  try {
    const section = sectionNamed(window.localStorage.getItem(LAST_SECTION_KEY) ?? '');
    if (section !== null) return section;
  }
  catch { /* a private window has no storage; the default is as good an answer */ }
  return 'models';
}

export function rememberSection(section: SettingsSection): void {
  try { window.localStorage.setItem(LAST_SECTION_KEY, section); }
  catch { /* storage is a convenience here, never a requirement */ }
}
