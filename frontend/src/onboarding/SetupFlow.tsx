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
import { WaitButton } from '@shifting/ui/slate';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, ArrowLeft, ArrowRight, Check, MessageCircle, MessageCircleReply, Monitor, Moon, SquarePlay, Sun } from 'lucide-react';
import HostingOnboarding from '../hosting/HostingOnboarding';
import { agentAvailability, canUseAgent, usableAgentProviders } from '../agents/availability';
import { includesLevel } from '../agents/developmentAutomation';
import { CiProviderRow } from '../agents/AutomationControl';
import { AgentModelControls, type ModelChoice } from '../settings/ModelsPage';
import { modelEffort } from '../settings/model';
import StarterRows from '../rules/StarterRows';
import { ruleJob } from '../rules/ruleWords';
import { SaveState, SettingsCard, SettingsRow, Toggle, useSetting } from '../settings/primitives';
import { useInOrder } from '../settings/saves';
import { Unread } from '../settings/Unread';
import { PageOpeningCard } from '../settings/PersonalPages';
import { AutomationLevelRow } from '../settings/WorkflowPage';
import type { AgentRuleDto, AppPreferencesDto, AppThemeDto, AssistantPermissionsDto, DevelopmentAutomationDto, ModelSettingsDto, SetupPreferencesDto, SetupStep } from '../types';
import AgentSetup from './AgentSetup';
import FeaturePreview from './FeaturePreview';
import { SETUP_CHANGED, SETUP_STEPS } from './setup';
import { errorMessage } from '../errorMessage';
import { keptOn } from '../clientWindow';
import SetupShell, { QUIET } from './SetupShell';

const STEPS = SETUP_STEPS.map(item => item.label);

const THEMES = [{ value: 'SYSTEM', label: 'System', Icon: Monitor }, { value: 'LIGHT', label: 'Light', Icon: Sun }, { value: 'DARK', label: 'Dark', Icon: Moon }] as const;

const works = (rule: AgentRuleDto): boolean => !rule.removed && rule.mode !== 'OBSERVE';

export default function SetupFlow({ initial, connected, revisit = false, onSaved, onConnected, onFinish, onChats }: {
  initial: SetupPreferencesDto;
  connected: boolean;
  revisit?: boolean;
  onSaved: (value: SetupPreferencesDto) => void;
  onConnected: () => void;
  onFinish: () => void;
  /** Back to the chats of someone an invite led here, who sets up the rest now. */
  onChats?: () => void;
}) {
  const [step, setStep] = useState<SetupStep>(initial.step === 'COMPLETE' ? 'APPEARANCE' : initial.step);
  const [preferences, setPreferences] = useState<AppPreferencesDto | null>(null);
  const [models, setModels] = useState<ModelSettingsDto | null>(null);
  const [automation, setAutomation] = useState<DevelopmentAutomationDto | null>(null);
  const [permissions, setPermissions] = useState<AssistantPermissionsDto | null>(null);
  const [assistantEnabled, setAssistantEnabled] = useState(initial.assistantEnabled);
  // The rules to start with. The first setup offers all of them; opened again, it shows how each one stands.
  const [starters, setStarters] = useState<AgentRuleDto[] | null>(null);
  const [rulesOff, setRulesOff] = useState<string[]>([]);
  const [choice, setChoice] = useState<ModelChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [unread, setUnread] = useState<string | null>(null);
  /** Why the agents could not be checked. */
  const [unchecked, setUnchecked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const working = useRef(false);
  const inOrder = useInOrder();
  const modelRequest = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const receiveModels = useCallback((value: ModelSettingsDto) => {
    setModels(value);
    window.dispatchEvent(new Event('shifting:models-changed'));
  }, []);
  const load = useCallback(async () => {
    try {
      const [prefs, catalog, savedAutomation, actions, rules] = await Promise.all([
        window.bridge.getAppPreferences(), window.bridge.getModelSettings(), window.bridge.getDevelopmentAutomation(), window.bridge.getAssistantPermissions(),
        window.bridge.getAgentRules(),
      ]);
      setPreferences(prefs); setModels(current => current ?? catalog); setAutomation(savedAutomation); setPermissions(actions);
      const offered = rules.filter(rule => rule.starter);
      setStarters(offered);
      if (revisit) setRulesOff(offered.filter(rule => !works(rule)).map(({ id }) => id));
      setUnread(null);
    }
    catch (failure) { setUnread(errorMessage(failure)); }
  }, [revisit]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { heading.current?.focus(); }, [step]);

  const check = useCallback(async (force = true) => {
    const ticket = ++modelRequest.current;
    setChecking(true);
    try {
      const catalog = await window.bridge.refreshModelSettings(force);
      if (ticket !== modelRequest.current) return;
      receiveModels(catalog);
      setUnchecked(null);
    }
    catch (failure) { if (ticket === modelRequest.current) setUnchecked(errorMessage(failure)); }
    finally { if (ticket === modelRequest.current) setChecking(false); }
  }, [receiveModels]);
  useEffect(() => { if (step === 'AGENT') void check(false); }, [step, check]);

  const act = async (action: () => Promise<void>) => {
    if (working.current) return;
    working.current = true; setBusy(true); setError(null);
    try { await action(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { working.current = false; setBusy(false); }
  };
  const saveStep = async (next: SetupStep, enabled = assistantEnabled) => {
    const value = await window.bridge.saveSetupPreferences({ step: revisit ? 'COMPLETE' : next, assistantEnabled: enabled });
    onSaved(value);
    window.dispatchEvent(new Event(SETUP_CHANGED));
    if (next === 'COMPLETE') onFinish();
    else setStep(next);
  };
  const index = SETUP_STEPS.findIndex(item => item.id === step);
  const current = SETUP_STEPS[index] ?? SETUP_STEPS[0];
  const ready = agentAvailability(models);
  const providers = usableAgentProviders(models).filter(provider => provider.capabilities.permissionPolicies.includes('AUTO'));
  const savedChoice = models?.agents.find(agent => agent.type === 'DEVELOPMENT');
  const selected = choice ?? (ready.development && savedChoice ? { ...savedChoice, effort: savedChoice.effort ?? null } : null);
  const first = providers[0];
  const firstModel = first?.models.find(model => model.id === first.selectedModel) ?? first?.models[0];
  const selection: ModelChoice | null = selected ?? (first && firstModel ? {
    configId: first.id, model: firstModel.id, effort: modelEffort(firstModel, first.selectedEffort) || null,
  } : null);
  const selectedProvider = providers.find(provider => provider.id === selection?.configId);
  const selectionUsable = selectedProvider?.models.some(model => model.id === selection?.model) === true;
  const ciProviders = providers.filter(provider => provider.capabilities.permissionPolicies.includes('CI_AUTOFIX'));
  const ciSupported = automation?.ciLaneId != null ? ciProviders.some(provider => provider.id === automation.ciLaneId)
    : canUseAgent(models, 'DEVELOPMENT', 'CI_AUTOFIX');
  const loaded = preferences !== null && models !== null && automation !== null && permissions !== null && starters !== null;
  const waiting = busy || checking || connecting;
  const blocked = !loaded || step === 'GITHUB' && !connected || step === 'AGENT' && !ready.any
    || step === 'DEFAULTS' && !selectionUsable || ['AUTOMATION', 'FEATURES'].includes(step) && !ready.development
    || step === 'AUTOMATION' && automation !== null && includesLevel(automation.level, 'CI_FIX') && !ciSupported;

  const next = () => act(async () => {
    if (blocked || waiting || models === null || automation === null || permissions === null || starters === null) return;
    if (step === 'DEFAULTS' && selection !== null) {
      receiveModels(await window.bridge.setAgentModel('DEVELOPMENT', selection.configId, selection.model, selection.effort));
    }
    if (step === 'AUTOMATION') setAutomation(await window.bridge.saveDevelopmentAutomation(automation));
    if (step === 'FEATURES') {
      for (const rule of starters) {
        const { id, version } = rule;
        const on = !rulesOff.includes(id);
        // One that already stands as the page shows it stays so, however far the user let it go. In the first setup, off is an answer too.
        if (on === works(rule) && (on || revisit)) continue;
        const saved = await (on ? window.bridge.turnOnAgentRule(id, 'TURN_ON', version) : window.bridge.watchAgentRule(id));
        setStarters(saved.filter(each => each.starter));
      }
      setPermissions(await window.bridge.saveAssistantPermissions(permissions));
    }
    await saveStep(SETUP_STEPS[index + 1]?.id ?? 'COMPLETE');
  });

  return <SetupShell steps={STEPS} done={index} low={`Saved on ${keptOn()}.`} footer={<>
    {index > 0 && <WaitButton variant="outline" className="setw-btn" busy={waiting} onClick={() => act(() => saveStep(SETUP_STEPS[index - 1].id))}><ArrowLeft size={16} />Back</WaitButton>}
    {onChats && <button type="button" className="setup-text-button" disabled={busy || connecting} onClick={onChats}>Back to your chats</button>}
    {/* Beside the buttons, since the page may be scrolled. */}
    <span>{error !== null && <span className="setup-wrong" role="alert">{error}</span>}</span>
    {revisit && <button type="button" className="setup-text-button" disabled={busy || connecting} onClick={onFinish}>Close setup</button>}
    {connected && index >= 2 && <WaitButton variant="link" className={QUIET} busy={waiting} onClick={() => act(() => saveStep('COMPLETE', initial.assistantEnabled))}>
      {ready.any ? 'Skip remaining setup' : 'Continue without an agent'}
    </WaitButton>}
    <WaitButton disabled={blocked} busy={waiting} onClick={next}>{step === 'FEATURES' ? 'Open Shifting' : 'Continue'}<ArrowRight size={16} /></WaitButton>
  </>}>
    <header><h1 ref={heading} tabIndex={-1}>{current.title}</h1>{current.description && <p>{current.description}</p>}</header>
    {!loaded && <Unread what="your preferences" error={unread} read={load} />}
    {loaded && <div className="setup-body">
      {step === 'APPEARANCE' && <>
        <SaveState>{({ mark, failure }) => <>
          <Themes theme={preferences.theme} onChange={theme => inOrder(async () => setPreferences(await window.bridge.saveAppPreferences({ ...preferences, theme })))} />
          {failure}<p className="setup-hint">System follows your Mac’s appearance. {mark}</p>
        </>}</SaveState>
        <PageOpeningCard noteClass="setup-hint" />
        <FeaturePreview feature="development" />
      </>}
      {step === 'GITHUB' && <HostingOnboarding embedded onSaved={onConnected} />}
      {step === 'AGENT' && <AgentSetup models={models} checking={checking} unchecked={unchecked} busy={busy} onBusy={setConnecting} onCheck={check} onChange={value => {
        modelRequest.current += 1; setChecking(false); receiveModels(value);
      }} />}
      {step === 'DEFAULTS' && <>
        {selection !== null && <SettingsCard><SettingsRow title="Development agent" subtitle="For new tasks, Today, and Assistant">
          <AgentModelControls agent={{ type: 'DEVELOPMENT', explicit: true, configId: selection.configId, model: selection.model, effort: selection.effort,
            label: selectedProvider?.label ?? '', modelLabel: selectedProvider?.models.find(model => model.id === selection.model)?.name ?? selection.model }}
            settings={{ ...models, providers, apiKeys: [] }} onChoose={setChoice} />
        </SettingsRow></SettingsCard>}
        {!selectionUsable && <p role="status">Connect an available agent to choose your default.</p>}
        <p className="setup-hint">Review uses this model by default. You can set separate models for reviews and workspaces in Settings.</p>
        <FeaturePreview feature="development" />
      </>}
      {step === 'AUTOMATION' && <>
        <SettingsCard>
          <AutomationLevelRow value={automation.level} onChange={busy || !ready.development ? undefined : level => setAutomation({ ...automation, level })} />
          {includesLevel(automation.level, 'CI_FIX') && (automation.ciLaneId !== null || ciProviders.length > 1 || ciProviders.length > 0 && !canUseAgent(models, 'DEVELOPMENT', 'CI_AUTOFIX')) && <CiProviderRow value={automation.ciLaneId}
            providers={ciProviders} disabled={busy} onChange={ciLaneId => setAutomation({ ...automation, ciLaneId })} />}
        </SettingsCard>
        {includesLevel(automation.level, 'CI_FIX') && !ciSupported && <p role="status">This agent can’t repair CI. Choose a CI repair agent or an earlier step.</p>}
        <p className="setup-hint">Each step includes the ones before it. Every task publishes at least a draft PR.</p>
        <FeaturePreview feature="automation" />
      </>}
      {step === 'FEATURES' && <>
        <div className="setw-section"><span className="setw-section-title">On from today</span></div>
        <StarterRows rules={starters} off={rulesOff} disabled={busy || !ready.development} says={rule => ruleJob(rule).does} onOff={setRulesOff} />
        <div className="setw-section"><span className="setw-section-title">Learns from you</span></div>
        <SettingsCard>
          <SettingsRow icon={<Activity size={16} aria-hidden="true" />} title="When you keep doing the same thing by hand, Shifting asks if it should do it for you"
            subtitle="After 5 times in a row, or 10 for reviews. Counting happens on your Mac and uses no model." />
        </SettingsCard>
        <p className="setup-hint">At most 10 agent runs a day, from your model allowance.</p>
        <div className="setw-section"><span className="setw-section-title">When you ask it</span></div>
        <SettingsCard>
          <SettingsRow icon={<MessageCircle size={16} aria-hidden="true" />} title="Enable Assistant" subtitle="Ask about your day or the work on screen.">
            <Toggle label="Enable Assistant" on={assistantEnabled} disabled={busy || !ready.development} onChange={setAssistantEnabled} />
          </SettingsRow>
          {assistantEnabled && <>
            <SettingsRow icon={<SquarePlay size={16} aria-hidden="true" />} title="Start tasks when I ask" subtitle="Uses your task automation settings.">
              <Toggle label="Assistant can start tasks" on={permissions.startTasks} disabled={busy} onChange={startTasks => setPermissions({ ...permissions, startTasks })} />
            </SettingsRow>
            <SettingsRow icon={<MessageCircleReply size={16} aria-hidden="true" />} title="Answer tasks when I ask" subtitle="Send your replies and answer supported approvals and questions.">
              <Toggle label="Assistant can answer tasks" on={permissions.answerTasks} disabled={busy} onChange={answerTasks => setPermissions({ ...permissions, answerTasks })} />
            </SettingsRow>
          </>}
        </SettingsCard>
      </>}
      {['AUTOMATION', 'FEATURES'].includes(step) && !ready.development && <p className="setup-error">Your default agent needs attention. Go back to connect an available agent, or continue without one.</p>}
    </div>}
  </SetupShell>;
}

function Themes({ theme, onChange }: { theme: AppThemeDto; onChange: (theme: AppThemeDto) => Promise<void> }) {
  const [shown, change] = useSetting(theme, onChange);
  return <div className="setup-themes" role="group" aria-label="Appearance">
    {THEMES.map(({ value, label, Icon }) => <button key={value} type="button" aria-pressed={shown === value} className={`setup-theme setup-theme--${value.toLowerCase()}`} onClick={() => change(value)}>
      <span className="setup-theme-window"><i /><span><b /><b /><b /></span></span><span><Icon size={16} />{label}{shown === value && <Check size={16} />}</span>
    </button>)}
  </div>;
}
