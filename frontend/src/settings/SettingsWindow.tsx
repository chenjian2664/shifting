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
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  AgentModelSettingDto,
  GitHubAccountDto,
  ModelSettingsDto,
  WorkspaceDto,
  WorkspaceSettingsDto,
} from '../types';
import DeleteWorkspaceDialog from '../workspaces/DeleteWorkspaceDialog';
import UnwatchWorkspaceDialog from '../workspaces/UnwatchWorkspaceDialog';
import ModelsPage from './ModelsPage';
import ProviderSignInDialog from '../agents/ProviderSignInDialog';
import McpServersPage from './McpServersPage';
import SlackPage from './SlackPage';
import RulesPage from './RulesPage';
import ShortcutsPage from './ShortcutsPage';
import WorkflowPage from './WorkflowPage';
import FeaturesPage from './FeaturesPage';
import RemoteAccessPage from './RemoteAccessPage';
import RemoteServerPage from './RemoteServerPage';
import ChatSettings from '../chat/ChatSettings';
import GitLabSettings from '../hosting/GitLabSettings';
import { WorkspaceHostingAccount } from '../hosting/WorkspaceHostingAccount';
import GitHubPage from './GitHubPage';
import JiraPage from './JiraPage';
import { GoogleSettings } from '../integrations/google';
import { AppearancePage, BrowserPage, GeneralPage } from './PersonalPages';
import {
  WorkspaceAdvancedPage,
  WorkspaceAgentsPage,
  WorkspaceRepositoryPage,
} from './WorkspacePages';
import { isWorkspaceSection, type SettingsSection } from './routes';
import { Unread } from './Unread';
import { useInOrder, useKept, useSettingsGroup, type Known } from './saves';
import type { CliAccountActions } from './CliAccountsCard';
import UsagePage from '../usage/UsagePage';
import ProfilePage from './ProfilePage';
import ResourcesPage from '../resources/ResourcesPage';
import { errorMessage } from '../errorMessage';
import '../css/settings-window.css';

const NO_WORKSPACES: Known<WorkspaceDto[]> = { value: [], error: null, read: async () => {} };

export default function SettingsWindow({ section, workspace, workspaces = NO_WORKSPACES, onWorkspacesChanged }: {
  section: SettingsSection;
  /** Resolved by the shell, because its sidebar owns the workspace picker. */
  workspace: WorkspaceDto | null;
  workspaces?: Known<WorkspaceDto[]>;
  /** Renaming, unwatching or deleting changes the list the picker shows; it settles once that is read again. */
  onWorkspacesChanged: () => unknown;
}) {
  const [error, setError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState<{ laneId: string; providerName: string } | null>(null);

  const preferences = useSettingsGroup(() => window.bridge.getAppPreferences(), next => window.bridge.saveAppPreferences(next));
  const automation = useSettingsGroup(() => window.bridge.getDevelopmentAutomation(), next => window.bridge.saveDevelopmentAutomation(next), section === 'workflow');
  const quietHours = useSettingsGroup(() => window.bridge.getQuietHours(), next => window.bridge.saveQuietHours(next), section === 'general');
  const inOrder = useInOrder();
  const [version, setVersion] = useState('');
  const modelWorkspaceId = section === 'ws-agents' ? workspace?.id : undefined;
  const modelScopeRef = useRef(modelWorkspaceId);
  modelScopeRef.current = modelWorkspaceId;
  const [modelsScope, setModelsScope] = useState<string | undefined>(undefined);
  const [models, setModels] = useState<ModelSettingsDto | null>(null);
  useEffect(() => { if (models !== null) window.dispatchEvent(new Event('shifting:models-changed')); }, [models]);
  const [checking, setChecking] = useState(false);
  const modelRequest = useRef(0);
  const rules = useKept(() => window.bridge.getAgentRules(), section === 'rules');
  const skills = useKept(() => window.bridge.getAgentSkills(), section === 'rules');
  const [account, setAccount] = useState<GitHubAccountDto | null>(null);
  const [login, setLogin] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [wsSettings, setWsSettings] = useState<WorkspaceSettingsDto | null>(null);
  const workspaceRequest = useRef(0);
  /** The reason given when they could not be read, so that their next answer takes that one away and no other. */
  const wsUnread = useRef<string | null>(null);
  const [wsBusy, setWsBusy] = useState(false);
  const [unwatching, setUnwatching] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const workspaceRef = useRef<string | null>(null);

  const report = useCallback((failure: unknown) => {
    setError(errorMessage(failure));
  }, []);

  useEffect(() => setError(null), [section]);

  useEffect(() => {
    void window.bridge.getAppVersion().then(value => setVersion(value.version)).catch(() => {});
  }, []);

  const loadModels = useCallback((force = false) => {
    const request = ++modelRequest.current;
    const receive = (value: ModelSettingsDto) => {
      if (request !== modelRequest.current) return;
      setModels(value);
      setModelsScope(modelWorkspaceId);
    };
    setError(null);
    setChecking(true);
    // Paint saved choices before waiting for CLI startup, authentication, or model discovery.
    return inOrder(() => window.bridge.getModelSettings(modelWorkspaceId))
      .then(receive)
      .catch(failure => { if (request === modelRequest.current) report(failure); })
      .then(() => window.bridge.refreshModelSettings(force, modelWorkspaceId))
      .then(receive)
      .catch(failure => { if (request === modelRequest.current) report(failure); })
      .finally(() => { if (request === modelRequest.current) setChecking(false); });
  }, [report, inOrder, modelWorkspaceId]);

  // Stable while the list is, since the Rules page reads each repository's rules again for a new one.
  const ruleWorkspaces = useMemo(() => workspaces.value?.map(each => ({ id: each.id, repo: `${each.selectedOwner}/${each.selectedRepo}` })) ?? null, [workspaces.value]);

  const loadAccount = useCallback(() => window.bridge.getGitHubAccount()
    .then(value => {
      setAccount(value);
      setError(null);
      if (value.configured) {
        window.bridge.getUserProfile().then(profile => setLogin(profile.login)).catch(() => setLogin(null));
      }
      else setLogin(null);
    })
    .catch(report), [report]);

  useEffect(() => {
    if (section !== 'github') return;
    void loadAccount();
  }, [section, loadAccount]);

  const workspaceId_ = workspace?.id ?? null;

  /**
   * Re-reads the workspace after something on the page changed it. It leaves the
   * section values on screen while the answer is in flight, because the page is
   * already showing this workspace.
   */
  const refreshWorkspaceSettings = useCallback(async () => {
    const id = workspaceRef.current;
    if (id === null) return;
    const request = ++workspaceRequest.current;
    return window.bridge.getWorkspaceSettings(id)
      .then(value => {
        if (workspaceRef.current !== id || request !== workspaceRequest.current) return;
        setWsSettings(value);
        setError(now => now === wsUnread.current ? null : now);
        window.dispatchEvent(new Event('shifting:models-changed'));
      })
      .catch(failure => {
        if (workspaceRef.current !== id || request !== workspaceRequest.current) return;
        wsUnread.current = errorMessage(failure);
        report(failure);
      });
  }, [report]);

  useEffect(() => { workspaceRef.current = workspaceId_; }, [workspaceId_]);

  useEffect(() => {
    if (section !== 'models' && section !== 'ws-agents' && section !== 'workflow') return;
    let active = true;
    void loadModels().then(() => { if (active && section === 'ws-agents') void refreshWorkspaceSettings(); });
    return () => { active = false; modelRequest.current += 1; };
  }, [section, loadModels, refreshWorkspaceSettings]);

  // Clearing and loading live in one effect keyed on the workspace: separating them is how
  // re-picking the workspace already open blanked the page with nothing left to refill it.
  useEffect(() => {
    if (section !== 'ws-repository' && section !== 'ws-agents' || workspaceId_ === null) return;
    setWsSettings(null);
    void refreshWorkspaceSettings();
    return () => { workspaceRequest.current += 1; };
  }, [section, refreshWorkspaceSettings, workspaceId_]);

  /** Rejects when it was not saved, once the choices that hold show again. */
  const saveModels = (save: () => Promise<ModelSettingsDto>): Promise<void> => {
    // Writes stay in order, and a provider read started before this edit can't revert it.
    const request = ++modelRequest.current;
    const scope = modelWorkspaceId;
    const receive = (value: ModelSettingsDto) => {
      if (request !== modelRequest.current || modelScopeRef.current !== scope) return;
      setModels(value);
      setModelsScope(scope);
    };
    setChecking(false);
    return inOrder(async () => {
      try { receive(await save()); }
      catch (failure) {
        if (request === modelRequest.current) await window.bridge.getModelSettings(scope).then(receive, () => {});
        throw failure;
      }
    });
  };

  const saveWorkspaceModel = async (save: (id: string) => Promise<AgentModelSettingDto>): Promise<void> => {
    if (workspace === null) return;
    const { id } = workspace;
    workspaceRequest.current += 1;
    const saved = await inOrder(() => save(id));
    if (workspaceRef.current !== id) return;
    setWsSettings(current => current === null ? null : { ...current, agents: current.agents.map(agent => agent.type === saved.type ? saved : agent) });
    void refreshWorkspaceSettings();
  };

  const saveWorkspace = async (save: (id: string) => Promise<WorkspaceSettingsDto>): Promise<void> => {
    if (workspace === null) return;
    const { id } = workspace;
    // A refresh already in flight would bring back what held before.
    const request = ++workspaceRequest.current;
    // One whose answer got lost may have been kept after all.
    const saved = await save(id).catch(async (failure: unknown) => { await refreshWorkspaceSettings(); throw failure; });
    if (workspaceRef.current !== id) return;
    if (request === workspaceRequest.current) setWsSettings(saved);
    else await refreshWorkspaceSettings();
  };

  const applyAccounts = (scope: string | undefined, updated: ModelSettingsDto) => {
    if (modelScopeRef.current !== scope) return false;
    modelRequest.current += 1;
    setChecking(false);
    setModels(updated);
    setModelsScope(scope);
    refreshWorkspaceSettings();
    return true;
  };

  const accountActions: CliAccountActions = provider => ({
    onAdd: async (label, login) => {
      setError(null);
      const scope = modelWorkspaceId;
      const updated = 'email' in login
        ? await window.bridge[`add${provider}Account`](label, login.email, scope)
        : await window.bridge[`add${provider}Gateway`](label, login.gatewayUrl, login.token, scope);
      if (applyAccounts(scope, updated) && 'email' in login) {
        const account = updated.providers.find(account => account.label === `${provider} · ${label}`);
        if (account) setSigningIn({ laneId: account.id, providerName: account.label });
      }
    },
    onRemove: async laneId => {
      setError(null);
      const scope = modelWorkspaceId;
      await window.bridge[`remove${provider}Account`](laneId);
      applyAccounts(scope, await window.bridge.getModelSettings(scope));
    },
    onRestrict: async laneId => {
      const scope = modelWorkspaceId;
      if (scope === undefined) return;
      applyAccounts(scope, await window.bridge[`restrict${provider}Account`](laneId, scope));
    },
  });

  const addAntigravityAccount = async (label: string) => {
    setError(null);
    const scope = modelWorkspaceId;
    const updated = await window.bridge.addAntigravityAccount(label, scope);
    if (!applyAccounts(scope, updated)) return;
    const account = updated.providers.find(provider => provider.label === `Antigravity · ${label}`);
    if (account !== undefined) setSigningIn({ laneId: account.id, providerName: account.label });
  };

  const removeAntigravityAccount = async (laneId: string) => {
    setError(null);
    const scope = modelWorkspaceId;
    await window.bridge.removeAntigravityAccount(laneId);
    const updated = await window.bridge.getModelSettings(scope);
    applyAccounts(scope, updated);
  };

  const restrictAntigravityAccount = async (laneId: string) => {
    if (modelWorkspaceId === undefined) return;
    const scope = modelWorkspaceId;
    const updated = await window.bridge.restrictAntigravityAccount(laneId, scope);
    applyAccounts(scope, updated);
  };

  const copyToken = (copy: Promise<unknown>) => {
    copy.then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }).catch(report);
  };

  /** A page that shows nothing of its own until its settings are read. */
  const page = (title: string, what: string, unread: { error: string | null; read: () => Promise<unknown> }, content: ReactNode) => content
    ?? <div className="setw-page"><h1>{title}</h1><Unread {...unread} what={what} /></div>;

  return (
    <>
    {signingIn !== null && (
      <ProviderSignInDialog
        laneId={signingIn.laneId}
        providerName={signingIn.providerName}
        bridge={window.bridge}
        onClose={signedIn => {
          setSigningIn(null);
          // Signing a lane in can change which provider the global default resolves to, so the
          // workspace rows that show that default have to be re-read too.
          if (signedIn) void loadModels(true).then(refreshWorkspaceSettings);
        }}
      />
    )}
    {section === 'resources' ? <ResourcesPage /> : <div className="setw-scroll">
          {section === 'profile' && <ProfilePage />}
          {section === 'usage' && <UsagePage />}
          {section === 'general' && page('General', 'your settings', preferences, preferences.value && (
            <GeneralPage preferences={preferences.value} quietHours={quietHours} version={version} onChange={preferences.change}
              onClearRecent={() => window.bridge.clearRecent().then(() => { window.dispatchEvent(new Event('shifting:recent-cleared')); })} />
          ))}
          {section === 'appearance' && page('Appearance', 'your settings', preferences, preferences.value && (
            <AppearancePage preferences={preferences.value} onChange={preferences.change} />
          ))}
          {section === 'browser' && <BrowserPage />}
          {section === 'remote-access' && <RemoteAccessPage />}
          {section === 'remote-server' && <RemoteServerPage />}
          {section === 'chat' && <ChatSettings />}
          {section === 'shortcuts' && <ShortcutsPage />}
          {section === 'models' && page('Models', 'your models', { error, read: () => loadModels(true) }, models !== null && modelsScope === modelWorkspaceId ? (
            <ModelsPage
              settings={models}
              accountActions={accountActions}
              onAddAntigravityAccount={addAntigravityAccount}
              onRemoveAntigravityAccount={removeAntigravityAccount}
              checking={checking}
              error={error}
              onCheck={() => loadModels(true)}
              onSignIn={providerId => setSigningIn({
                laneId: providerId,
                providerName: models.providers.find(provider => provider.id === providerId)?.label ?? providerId,
              })}
              onChoose={(type, choice) => saveModels(() => window.bridge.setAgentModel(type, choice.configId, choice.model, choice.effort))}
              onInherit={type => saveModels(() => window.bridge.clearAgentModel(type))}
              onAddKey={(provider, alias, key) => { setError(null); saveModels(() => window.bridge.addModelApiKey(provider, alias, key)).catch(report); }}
              onRemoveKey={alias => saveModels(() => window.bridge.removeModelApiKey(alias))}
            />
          ) : null)}
          {section === 'features' && <FeaturesPage preferences={preferences} />}
          {section === 'workflow' && <WorkflowPage automation={automation} preferences={preferences} providers={modelsScope === modelWorkspaceId ? models?.providers ?? [] : []} />}
          {section === 'mcp' && <McpServersPage workspaces={workspaces} currentWorkspaceId={workspace?.id} />}
          {section === 'rules' && (
            <RulesPage
              rules={rules}
              skills={skills}
              workspaces={{ ...workspaces, value: ruleWorkspaces }}
              error={error}
              onSkillSave={(input, id) => skills.keep(() => window.bridge.updateAgentSkill(id, input))}
              onSkillToggle={(skill, enabled) => skills.keep(() => window.bridge.updateAgentSkill(skill.id, { ...skill, enabled }))}
              onSkillRemove={skill => { skills.keep(() => window.bridge.removeAgentSkill(skill.id)).catch(report); }}
            />
          )}
          {section === 'gitlab' && <GitLabSettings />}
          {section === 'jira' && <JiraPage />}
          {section === 'google' && <GoogleSettings />}
          {section === 'slack' && <SlackPage />}
          {section === 'github' && page('GitHub', 'your settings', preferences, preferences.value && (
            <GitHubPage
              account={account}
              login={login}
              preferences={preferences.value}
              copied={copied}
              error={error}
              onRead={loadAccount}
              onSaveToken={token => { window.bridge.savePat(token).then(loadAccount).catch(report); }}
              onDisconnect={() => { window.bridge.deleteGitHubToken().then(loadAccount).catch(report); }}
              onCopy={() => copyToken(window.bridge.copyGitHubToken())}
              onPreferences={preferences.change}
            />
          ))}

          {isWorkspaceSection(section) && workspace === null && (
            <div className="setw-page">
              {workspaces.value === null ? <Unread {...workspaces} what="your workspaces" />
                : <><h1>Workspace</h1><div className="setw-row-empty">Watch a repository to get workspace settings.</div></>}
            </div>
          )}
          {section === 'ws-account' && workspace !== null && <WorkspaceHostingAccount key={workspace.id} workspace={workspace} />}
          {section === 'ws-repository' && workspace !== null && (
            <WorkspaceRepositoryPage
              key={workspace.id}
              workspace={workspace}
              settings={wsSettings}
              error={error}
              onRead={refreshWorkspaceSettings}
              onUnlinkUpstream={() => window.bridge.unlinkWorkspaceUpstream(workspace.id).then(() => Promise.all([refreshWorkspaceSettings(), onWorkspacesChanged()]))}
              onSaveTarget={branch => window.bridge.setWorkspaceCommitsTarget(workspace.id, branch).then(refreshWorkspaceSettings)}
              onResetTarget={() => window.bridge.clearWorkspaceCommitsTarget(workspace.id).then(refreshWorkspaceSettings)}
              onRename={name => window.bridge.renameWorkspace(workspace.id, name).then(onWorkspacesChanged)}
            />
          )}
          {section === 'ws-agents' && workspace !== null && (
            <WorkspaceAgentsPage
              key={workspace.id}
              workspace={workspace}
              settings={wsSettings}
              models={modelsScope === modelWorkspaceId ? models : null}
              checking={checking}
              error={error}
              onRead={refreshWorkspaceSettings}
              onChoose={(type, choice) => saveWorkspaceModel(id => window.bridge.setWorkspaceAgentModel(id, type, choice.configId, choice.model, choice.effort))}
              onSetReviewer={on => saveWorkspace(id => inOrder(() => window.bridge.setWorkspaceReviewer(id, on)))}
              onSaveSignIn={(command, hours) => saveWorkspace(id => window.bridge.setWorkspaceSignIn(id, command, hours))}
              onRunSignIn={() => { setError(null); return saveWorkspace(id => window.bridge.runWorkspaceSignIn(id)).catch(report); }}
              onUseGlobal={type => saveWorkspaceModel(id => window.bridge.clearWorkspaceAgentModel(id, type))}
              onCheck={() => loadModels(true).then(refreshWorkspaceSettings)}
              onSignIn={providerId => setSigningIn({
                laneId: providerId,
                providerName: models?.providers.find(provider => provider.id === providerId)?.label ?? providerId,
              })}
              accountActions={accountActions}
              onAddAntigravityAccount={addAntigravityAccount}
              onRemoveAntigravityAccount={removeAntigravityAccount}
              onRestrictAntigravityAccount={restrictAntigravityAccount}
            />
          )}
          {section === 'ws-advanced' && workspace !== null && (
            <WorkspaceAdvancedPage
              workspace={workspace}
              busy={wsBusy}
              error={error}
              onUnwatch={() => { setError(null); setUnwatching(true); }}
              onDelete={() => setDeleting(true)}
            />
          )}
    </div>}
    {unwatching && workspace !== null && (
        <UnwatchWorkspaceDialog
          workspace={workspace}
          pending={wsBusy}
          error={error}
          onConfirm={() => {
            setWsBusy(true);
            window.bridge.removeWorkspace(workspace.id)
              .then(() => { setUnwatching(false); onWorkspacesChanged(); })
              .catch(report)
              .finally(() => setWsBusy(false));
          }}
          onCancel={() => setUnwatching(false)}
        />
    )}
    {deleting && workspace !== null && (
        <DeleteWorkspaceDialog
          workspace={workspace}
          onDeleted={() => { setDeleting(false); onWorkspacesChanged(); }}
          onCancel={() => setDeleting(false)}
        />
    )}
    </>
  );
}
