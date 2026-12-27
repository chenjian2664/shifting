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
import { Activity, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity as ActivityIcon, Bot, Check, ChevronLeft, ChevronRight, ChevronsUpDown, CircleUser, Cloud, Gauge, Globe, KeyRound, FolderGit2, Keyboard, MessageSquare, Mic, PanelLeft,
  ScrollText, Search, Settings, Plug, Server, Smartphone, Sparkle, Sun, Tags, TriangleAlert, X,
} from 'lucide-react';
import { Failure } from '@shifting/ui/slate';
import { useMenu } from '@shifting/ui/useMenu';
import { JiraIcon } from '@shifting/jira/renderer';
import { GoogleMark } from '@shifting/google/renderer';
import { SlackMark } from './slack/SlackMark';
import { cloudServer } from './cloudServer';
import RepoAvatar, { HostMark, shortWorkspaceName } from './RepoAvatar';
import type { RecentRowDto, WorkspaceDto } from './types';
import {
  SETTINGS_ENTRIES,
  SETTINGS_GROUPS,
  type SettingsSection,
} from './settings/routes';
import { landOn } from './settings/landing';
import { findSettings, type Found } from './settings/searchTitles';
import { workspaceRoute } from './workspaces/model';
import { useRunningTasks } from './agents/RunningTasks';
import { NavRow, type NavRowProps } from './NavRow';
import { WorkList } from './WorkList';
import { openRoute } from './workListOpening';
import Avatar from './Avatar';
import { SelectPill } from './settings/primitives';
import { useUserProfile } from './settings/ProfilePage';
import { useLoaded } from './settings/saves';

/** What the sidebar needs to be the settings window's nav. Absent on every other page. */
export type SettingsNav = {
  section: SettingsSection;
  /** A GitHub sign-in exists, so your row may read your GitHub profile; a GitLab-only setup never asks GitHub. */
  github: boolean;
  workspaces: WorkspaceDto[];
  workspaceId: string | null;
  onSection: (section: SettingsSection) => void;
  onWorkspace: (workspaceId: string) => void;
  onExit: () => void;
};

const SETTINGS_ICONS: Record<SettingsSection, ReactNode> = {
  profile: <CircleUser size={16} aria-hidden="true" />,
  usage: <Gauge size={16} aria-hidden="true" />,
  resources: <ActivityIcon size={16} aria-hidden="true" />,
  general: <Settings size={16} aria-hidden="true" />,
  'remote-access': <Smartphone size={16} aria-hidden="true" />,
  'remote-server': cloudServer() === null ? <Server size={16} aria-hidden="true" /> : <Cloud size={16} aria-hidden="true" />,
  chat: <MessageSquare size={16} aria-hidden="true" />,
  appearance: <Sun size={16} aria-hidden="true" />,
  browser: <Globe size={16} aria-hidden="true" />,
  shortcuts: <Keyboard size={16} aria-hidden="true" />,
  dictation: <Mic size={16} aria-hidden="true" />,
  rules: <ScrollText size={16} aria-hidden="true" />,
  assistant: <Sparkle size={16} color="var(--brand-text)" aria-hidden="true" />,
  models: <Bot size={16} aria-hidden="true" />,
  mcp: <Plug size={16} aria-hidden="true" />,
  jira: <JiraIcon size={16} />,
  slack: <SlackMark size={16} />,
  google: <GoogleMark size={16} />,
  gitlab: <HostMark gitlab size={16} />,
  github: <HostMark gitlab={false} size={16} />,
  'ws-repository': <Tags size={16} aria-hidden="true" />,
  'ws-agents': <Bot size={16} aria-hidden="true" />,
  'ws-account': <KeyRound size={16} aria-hidden="true" />,
  'ws-advanced': <TriangleAlert size={16} aria-hidden="true" />,
};

/** The window buttons: in the window row, and in onboarding's sidebar. Linux's title bar has its own, so `has-title-bar` hides these. */
export function WindowControls() {
  return (
    <div className="app-sidebar__lights" aria-label="Window controls">
      <button type="button" className="app-sidebar__light" aria-label="Close" onClick={() => { void window.bridge.controlWindow('close'); }}>
        <svg className="app-sidebar__light-mark" viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 3.5l5 5m0-5l-5 5" stroke="currentColor" strokeWidth="1.3" /></svg>
      </button>
      <button type="button" className="app-sidebar__light" aria-label="Minimize" onClick={() => { void window.bridge.controlWindow('minimize'); }}>
        <svg className="app-sidebar__light-mark" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6h7" stroke="currentColor" strokeWidth="1.3" /></svg>
      </button>
      <button type="button" className="app-sidebar__light" aria-label="Full screen" onClick={() => { void window.bridge.controlWindow('zoom'); }}>
        <svg className="app-sidebar__light-mark" viewBox="0 0 12 12" aria-hidden="true"><path d="M3.3 3.3h3.9L3.3 7.2zM8.7 8.7H4.8l3.9-3.9z" fill="currentColor" /></svg>
      </button>
    </div>
  );
}

/** The window's own row at its top-left, outside both columns, so nothing in it moves when the work list hides. */
export function WindowBar({ fullScreen, settings = false, folded, onToggleWorkList, canGoBack, canGoForward, onBack, onForward }: {
  /** Full screen leaves the window buttons to macOS, which shows them with the menu bar when the pointer reaches the top. */
  fullScreen: boolean;
  /** In settings the list column is settings' own nav, so the button names that instead. */
  settings?: boolean;
  /** Whether the work list is hidden (in settings: whether settings' own nav is). */
  folded: boolean;
  /** None while there's no list to show. */
  onToggleWorkList?: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack: () => void;
  onForward: () => void;
}) {
  return (
    <div className="window-bar">
      {!fullScreen && <WindowControls />}
      {onToggleWorkList && <WorkListToggle hidden={folded} settings={settings} onToggle={onToggleWorkList} />}
      <div className="app-sidebar__history" role="group" aria-label="View history">
        <button type="button" aria-label="Back" title="Back (⌥⌘← or ⌘[)" disabled={!canGoBack} onClick={onBack}><ChevronLeft aria-hidden="true" /></button>
        <button type="button" aria-label="Forward" title="Forward (⌥⌘→ or ⌘])" disabled={!canGoForward} onClick={onForward}><ChevronRight aria-hidden="true" /></button>
      </div>
    </div>
  );
}

/** `work` is My work, whose Jira tab `#/jira` opens. `reviews` is the run over the reviews asked of the user, on the pull requests' own page. */
export type AppPage = 'home' | 'reviews' | 'work' | 'work-items' | 'recent' | 'calendar' | 'pulls' | 'workspaces' | 'teams' | 'gmail' | 'chats' | 'settings' | 'assistant';

export default function AppSidebar({
  workspace,
  shown,
  onOpenRecent,
  width,
  settings,
  run,
}: {
  workspace: WorkspaceDto | null;
  /** What is on screen, so the work list marks its row. */
  shown?: string | null;
  onOpenRecent: (row: RecentRowDto) => unknown;
  /** The list's width, which App also uses to place a web page beside it. */
  width: number;
  /** Present only while settings is open, when the sidebar becomes its category nav. */
  settings?: SettingsNav;
  /** Present only during a run of reviews, whose page draws its own list here in place of the work. */
  run?: (place: HTMLElement | null) => void;
}) {
  const [query, setQuery] = useState('');
  /** Which of the settings found is lit. */
  const [lit, setLit] = useState(0);
  const me = useUserProfile(settings?.github === true);
  const settingsSearch = useRef<HTMLInputElement>(null);
  const settingsList = useRef<HTMLElement>(null);
  const searches = query.trim() !== '';
  // The page that is open is always in sight in the list; a workspace's together with the picker that says whose it is.
  useEffect(() => {
    const list = settingsList.current;
    if (list === null) return undefined;
    // Also when the list gets its height only later, or another one.
    const sized = new ResizeObserver(() => {
      const row = list.querySelector('[aria-current="page"]');
      (row?.closest('[data-group="Workspace"]') ?? row)?.scrollIntoView({ block: 'nearest' });
    });
    sized.observe(list);
    return () => sized.disconnect();
  }, [settings?.section, searches]);
  const row = ({ key, ...props }: NavRowProps & { key: string }) => <NavRow key={key} {...props} />;

  const settingsBody = settings === undefined ? null : (() => {
    const found = searches ? findSettings(query) : null, count = found?.length ?? 0;
    const ask = (next: string) => { setQuery(next); setLit(0); };
    const go = ({ entry, names }: Found) => { settings.onSection(entry.section); if (names.length > 0) landOn(names); };
    const picked = settings.workspaces.find(candidate => candidate.id === settings.workspaceId)
      ?? settings.workspaces[0]
      ?? null;
    return (
      <>
        {row({
          key: 'back',
          label: 'Back to app',
          icon: <ChevronLeft size={16} aria-hidden="true" />,
          active: false,
          onClick: settings.onExit,
        })}
        <div className="app-sidebar__search">
          <Search size={14} aria-hidden="true" />
          <input
            ref={settingsSearch}
            value={query}
            placeholder="Search settings"
            aria-label="Search account and settings"
            aria-activedescendant={count > 0 ? `setting-found-${lit}` : undefined}
            onChange={event => ask(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape' && query) { event.preventDefault(); ask(''); }
              if (event.nativeEvent.isComposing || found?.[lit] === undefined) return;
              const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
              if (step !== 0) { event.preventDefault(); setLit((lit + step + count) % count); }
              if (event.key === 'Enter') { event.preventDefault(); go(found[lit]); }
            }}
          />
          {query && <button type="button" className="work-filter__clear" aria-label="Clear settings search"
            onClick={() => { ask(''); settingsSearch.current?.focus(); }}>
            <X size={14} aria-hidden="true" />
          </button>}
        </div>
        <nav ref={settingsList} className={`app-sidebar__nav app-sidebar__nav--scroll${found !== null ? ' is-found' : ''}`} aria-label="Settings navigation">
          {/* Each setting by its own name, its page beside it. */}
          {found?.map((each, index) => row({
            key: `${each.entry.section} ${each.title ?? ''}`,
            label: each.title ?? each.entry.label,
            icon: SETTINGS_ICONS[each.entry.section],
            meta: each.title === undefined ? undefined : each.entry.label,
            active: false,
            lit: { id: `setting-found-${index}`, on: index === lit, onPoint: () => setLit(index) },
            onClick: () => go(each),
          }))}
          {found === null && SETTINGS_GROUPS.map(group => {
            const entries = SETTINGS_ENTRIES.filter(entry => entry.group === group);
            if (entries.length === 0) return null;
            return (
              <div key={group} data-group={group}>
                {group !== 'Account' && <div className="app-sidebar__brand">{group}</div>}
                {group === 'Workspace' && (
                  <div className="app-sidebar__picker">
                    <SelectPill ariaLabel="Workspace being edited" align="left" disabled={picked === null}
                      value={picked?.id ?? ''}
                      label={picked === null ? 'No workspace' : picked.selectedOwner + '/' + picked.selectedRepo}
                      icon={picked && <RepoAvatar github={picked.hostingServer.provider !== 'GITLAB'} owner={picked.selectedOwner} repo={picked.selectedRepo} size={19} />}
                      options={settings.workspaces.map(candidate => ({
                        value: candidate.id,
                        label: candidate.selectedOwner + '/' + candidate.selectedRepo,
                        icon: <RepoAvatar github={candidate.hostingServer.provider !== 'GITLAB'} owner={candidate.selectedOwner} repo={candidate.selectedRepo} size={19} />,
                      }))}
                      onSelect={settings.onWorkspace} />
                  </div>
                )}
                {entries.map(entry => entry.section === 'profile' ? (
                  // You head the list: your photo and name open Profile.
                  <button key="profile" type="button" className={`app-sidebar__item app-sidebar__me${settings.section === 'profile' ? ' is-active' : ''}`}
                    aria-label={me === null ? 'Profile' : `${me.name ?? me.login}, profile`} aria-current={settings.section === 'profile' ? 'page' : undefined}
                    onClick={() => settings.onSection('profile')}>
                    <span aria-hidden="true">{me === null ? <CircleUser size={16} /> : <Avatar login={me.login} avatarUrl={me.avatarUrl} size={28} />}</span>
                    <span className="app-sidebar__me-text">
                      <span className="app-sidebar__label">{me === null ? 'Profile' : me.name ?? me.login}</span>
                      <span className="app-sidebar__me-sub">{me === null ? 'On this Mac' : `@${me.login} · on this Mac`}</span>
                    </span>
                  </button>
                ) : row({
                  key: entry.section,
                  label: entry.label,
                  icon: SETTINGS_ICONS[entry.section],
                  active: entry.section === settings.section,
                  onClick: () => settings.onSection(entry.section),
                }))}
              </div>
            );
          })}
          {found?.length === 0 && (
            <div className="app-sidebar__empty">Nothing matches “{query}”.</div>
          )}
        </nav>
      </>
    );
  })();

  return (
    <aside className="app-sidebar" style={{ width, flexBasis: width }}>
      {/* The window row sits over this band. */}
      <div className="app-sidebar__traffic" />
      {settingsBody ?? (run !== undefined && <div className="app-sidebar__run" ref={run} />)}
      {/* Behind settings and a run of reviews the work list keeps its filter, folds and place, and neither reads nor hears keys. */}
      <Activity mode={settingsBody === null && run === undefined ? 'visible' : 'hidden'}>
        {workspace !== null && <div className="app-sidebar__head"><WorkspaceSwitcher workspace={workspace} /></div>}
        <WorkList workspace={workspace} shown={shown} onOpenRecent={onOpenRecent} />
      </Activity>
    </aside>
  );
}

/** The open workspace's name; it opens a list of the others and the Workspaces page. */
function WorkspaceSwitcher({ workspace }: { workspace: WorkspaceDto }) {
  const [open, setOpen] = useState(false);
  const { value: all, error: unread, read } = useLoaded(() => window.bridge.listWorkspaces(), open);
  const menu = useMenu(() => setOpen(false), true);
  const go = (hash: string) => { setOpen(false); openRoute(hash); };
  return (
    <div className="app-sidebar__picker app-sidebar__switcher">
      <button type="button" className="app-sidebar__ws-head" aria-haspopup="listbox" aria-expanded={open}
        aria-label={`${workspace.name}, switch workspace`} title={workspace.localRepositoryPath} onClick={() => setOpen(value => !value)}>
        <HostMark className="app-sidebar__label" gitlab={workspace.hostingServer.provider === 'GITLAB'} />
        <RepoAvatar github={workspace.hostingServer.provider !== 'GITLAB'} owner={workspace.monitoredOwner} repo={workspace.monitoredRepo} size={18} />
        <span className="app-sidebar__ws-name app-sidebar__label" title={workspace.name}>{shortWorkspaceName(workspace.name)}</span>
        <ChevronsUpDown className="app-sidebar__fold" size={14} aria-hidden="true" />
      </button>
      {open && (
        <div ref={menu} className="app-sidebar__workspaces slate-menu" data-soft="menu" role="listbox" aria-label="Workspaces">
          {(all ?? [workspace]).map(candidate => (
            <button type="button" key={candidate.id} role="option" aria-selected={candidate.id === workspace.id} className="slate-menu__item"
              onClick={() => go(workspaceRoute(candidate.id))}>
              <span className="slate-menu__check">{candidate.id === workspace.id && <Check aria-hidden="true" />}</span>
              <RepoAvatar github={candidate.hostingServer.provider !== 'GITLAB'} owner={candidate.monitoredOwner} repo={candidate.monitoredRepo} size={16} />
              <span className="slate-menu__label">{candidate.name}</span>
            </button>
          ))}
          {all === null && unread !== null && <Failure line title="Couldn’t load your workspaces" why={unread} onRetry={read} />}
          <hr className="slate-menu__line" />
          <button type="button" role="option" aria-selected={false} className="slate-menu__item" onClick={() => go('#/workspaces')}>
            <span className="slate-menu__check" />
            <FolderGit2 aria-hidden="true" />
            <span className="slate-menu__label">All workspaces</span>
          </button>
        </div>
      )}
    </div>
  );
}

/** Hides the work list or brings it back; while it is hidden, a dot says a task waits for you. */
function WorkListToggle({ hidden, settings, onToggle }: { hidden: boolean; settings: boolean; onToggle: () => void }) {
  const waiting = useRunningTasks().filter(task => task.status === 'WAITING' || task.status === 'BLOCKED').length;
  const list = settings ? 'the settings list' : 'your work';
  const label = `${hidden ? 'Show' : 'Hide'} ${list}${hidden && waiting > 0 ? `, ${waiting} need you` : ''}`;
  return (
    <button type="button" className="app-sidebar__toggle work-toggle" aria-label={label} aria-expanded={!hidden} title={`${label} (⌃⌘S)`} onClick={onToggle}>
      <PanelLeft aria-hidden="true" />
      {hidden && waiting > 0 && <span className="work-toggle__dot" aria-hidden="true" />}
    </button>
  );
}
