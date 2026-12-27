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
import { SegmentedControl, WaitButton } from '@shifting/ui/slate';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, MessageCircle, Monitor, Moon, Sun } from 'lucide-react';
import HostingOnboarding from '../hosting/HostingOnboarding';
import { agentAvailability, usableAgentProviders } from '../agents/availability';
import { chatIsOn, cloudServer } from '../cloudServer';
import { errorMessage } from '../errorMessage';
import { AgentModelControls, type ModelChoice } from '../settings/ModelsPage';
import { modelEffort } from '../settings/model';
import StarterRows from '../rules/StarterRows';
import { ruleJob } from '../rules/ruleWords';
import { SaveState, SettingsCard, SettingsRow, Toggle, useSetting } from '../settings/primitives';
import { useInOrder, useLoaded } from '../settings/saves';
import { Unread } from '../settings/Unread';
import { AutomationLevelRow } from '../settings/TaskAutomation';
import type { AgentModelSettingDto, AgentRuleDto, AppPreferencesDto, AppThemeDto, AssistantPermissionsDto, DevelopmentAutomationDto, ModelSettingsDto, SetupPreferencesDto, SetupStep } from '../types';
import AgentSetup from './AgentSetup';
import ChatStep, { type ChatPhase } from './ChatStep';
import ConnectionsStep, { type Connection } from './ConnectionsStep';
import RepositoriesStep from './RepositoriesStep';
import { SETUP_CHANGED, SETUP_STEPS, type SetupPage } from './setup';
import SetupShell, { QUIET } from './SetupShell';

const LOOKS = ([['SYSTEM', 'System', Monitor], ['LIGHT', 'Light', Sun], ['DARK', 'Dark', Moon]] as const)
  .map(([value, label, Icon]) => ({ value, label: <Icon size={14} role="img" aria-label={label} data-tip={label} /> }));

const works = (rule: AgentRuleDto): boolean => !rule.removed && rule.mode !== 'OBSERVE';
/** The user said something about it, here or on Home. */
const decided = (rule: AgentRuleDto): boolean => rule.since !== rule.recordSince;

export default function SetupFlow({ initial, connected, revisit = false, onSaved, onConnected, onFinish, onChats }: {
  /** What is saved, by now. */
  initial: SetupPreferencesDto;
  connected: boolean;
  revisit?: boolean;
  onSaved: (value: SetupPreferencesDto) => void;
  onConnected: () => void;
  onFinish: () => void;
  /** Back to the chats of someone an invite led here, who sets up the rest now. */
  onChats?: () => void;
}) {
  const [step, setStep] = useState<SetupPage>(initial.step === 'COMPLETE' ? 'GITHUB' : initial.step);
  const [preferences, setPreferences] = useState<AppPreferencesDto | null>(null);
  const [models, setModels] = useState<ModelSettingsDto | null>(null);
  const [automation, setAutomation] = useState<DevelopmentAutomationDto | null>(null);
  const [permissions, setPermissions] = useState<AssistantPermissionsDto | null>(null);
  // The rules to start with. The first setup offers all of them on; one that was answered, and each when it is opened again, shows how it stands.
  const [starters, setStarters] = useState<AgentRuleDto[] | null>(null);
  const [rulesOff, setRulesOff] = useState<string[]>([]);
  /** The Automation page was answered before, so what is saved holds. */
  const [answered, setAnswered] = useState(revisit);
  /** The Assistant's switch, once it was moved. */
  const [picked, setPicked] = useState<boolean | null>(null);
  // Chat has its page unless it was on when the setup opened: it turns on while someone stands there.
  const [asksChat, setAsksChat] = useState(step === 'CHAT');
  const [chat, setChat] = useState<ChatPhase>('offer');
  const [signIns, setSignIns] = useState(0);
  const [followed, setFollowed] = useState(false);
  const [linked, setLinked] = useState(false);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [slack, setSlack] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [switching, setSwitching] = useState(false);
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
  const { error: unread, read: load } = useLoaded(async () => {
    const [prefs, catalog, savedAutomation, actions, rules, chats] = await Promise.all([
      window.bridge.getAppPreferences(), window.bridge.getModelSettings(), window.bridge.getDevelopmentAutomation(), window.bridge.getAssistantPermissions(),
      window.bridge.getAgentRules(), cloudServer() === null || chatIsOn(),
    ]);
    setPreferences(prefs); setModels(current => current ?? catalog); setAutomation(savedAutomation); setPermissions(actions);
    const offered = rules.filter(rule => rule.starter);
    setStarters(offered);
    setRulesOff(offered.filter(rule => (revisit || decided(rule)) && !works(rule)).map(({ id }) => id));
    setAnswered(revisit || offered.every(decided));
    setAsksChat(asks => asks || !chats);
  });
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
  // As the setup opens, so its page has the answer by then, and there again for one installed meanwhile.
  const atAgent = step === 'AGENT';
  useEffect(() => { void check(false); }, [atAgent, check]);

  const act = async (action: () => Promise<void>) => {
    if (working.current) return;
    working.current = true; setBusy(true); setError(null);
    try { await action(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { working.current = false; setBusy(false); }
  };
  const complete = revisit || initial.step === 'COMPLETE';
  const save = async (next: SetupStep, assistantEnabled = initial.assistantEnabled) => {
    onSaved(await window.bridge.saveSetupPreferences({ step: complete ? 'COMPLETE' : next, assistantEnabled }));
    window.dispatchEvent(new Event(SETUP_CHANGED));
  };
  const go = async (next: SetupPage, assistantEnabled?: boolean) => { await save(next, assistantEnabled); setStep(next); };
  /** Slack signs in on a web page, which the app has a place for once it shows. */
  const finish = async () => {
    if (slack) await window.bridge.addBrowserGroup('Slack', [{ url: 'https://app.slack.com', type: 'slack' }]);
    onFinish();
  };
  const leave = () => act(async () => { await save('COMPLETE'); await finish(); });
  // Whoever quits on "Chat is on" is through, or the next start would show only their chats.
  const chatOn = chat === 'on';
  useEffect(() => { if (chatOn && !complete) void act(() => save('COMPLETE')); }, [chatOn]); // eslint-disable-line react-hooks/exhaustive-deps -- once it is on

  const steps = SETUP_STEPS.filter(({ id }) => id !== 'CHAT' || asksChat);
  const index = steps.findIndex(item => item.id === step);
  const last = index === steps.length - 1;
  const ready = agentAvailability(models);
  const providers = usableAgentProviders(models).filter(provider => provider.capabilities.permissionPolicies.includes('AUTO'));
  const saved = models?.agents.find(agent => agent.type === 'DEVELOPMENT');
  const first = providers[0];
  const firstModel = first?.models.find(model => model.id === first.selectedModel) ?? first?.models[0];
  // The chosen model stays, also while its agent isn't ready. Without a choice it is the first one that can work.
  const model: AgentModelSettingDto | undefined = saved?.explicit || ready.development ? saved : first && firstModel ? {
    type: 'DEVELOPMENT', explicit: false, configId: first.id, label: first.label, model: firstModel.id, modelLabel: firstModel.name, effort: modelEffort(firstModel, first.selectedEffort) || undefined,
  } : undefined;
  const choose = async ({ configId, model, effort }: ModelChoice) => receiveModels(await window.bridge.setAgentModel('DEVELOPMENT', configId, model, effort));
  const assistant = picked ?? (answered ? initial.assistantEnabled : true);
  const loaded = preferences !== null && models !== null && automation !== null && permissions !== null && starters !== null;
  const waiting = busy || connecting || switching || chat === 'moves';
  /** Why there is no going on. */
  const stops = !loaded ? null : step === 'GITHUB' && !connected ? 'Sign in to one of them to go on.'
    : step === 'AGENT' && !ready.any ? checking ? 'Looking for your agents…' : 'One of them has to be ready to go on.'
    : step === 'AGENT' && saved?.explicit && !ready.development ? 'Pick a model of an agent that is ready.'
    : step === 'AUTOMATION' && !ready.development ? 'Your agent isn’t ready. Go back to connect one.' : null;

  const next = () => act(async () => {
    if (stops !== null || waiting || automation === null || permissions === null || starters === null) return;
    const following = steps[index + 1]?.id;
    if (step === 'AGENT' && model !== undefined && !saved?.explicit) await choose({ ...model, effort: model.effort ?? null });
    if (step === 'AUTOMATION') {
      setAutomation(await window.bridge.saveDevelopmentAutomation(automation));
      for (const rule of starters) {
        const { id, version } = rule;
        const on = !rulesOff.includes(id);
        // One that already stands as the page shows it stays so, however far the user let it go. In the first setup, off is an answer too.
        if (on === works(rule) && (on || revisit || decided(rule))) continue;
        const now = await (on ? window.bridge.turnOnAgentRule(id, 'TURN_ON', version) : window.bridge.watchAgentRule(id));
        setStarters(now.filter(each => each.starter));
      }
      // Whoever turns it on wants it to do what they ask; what they took from it later stays taken.
      if (assistant && !initial.assistantEnabled) setPermissions(await window.bridge.saveAssistantPermissions({ ...permissions, startTasks: true }));
    }
    if (following === undefined) { await save('COMPLETE'); await finish(); }
    else await go(following, step === 'AUTOMATION' ? assistant : undefined);
  });
  const back = () => {
    if (connection !== null) { setConnection(null); return undefined; }
    // Without an agent nothing can be answered there.
    const before = steps[index - 1].id;
    return act(() => go(before === 'AUTOMATION' && !ready.development ? 'AGENT' : before));
  };
  const signedIn = useCallback(() => { setSignIns(count => count + 1); onConnected(); }, [onConnected]);

  const done: Record<SetupPage, boolean> = { GITHUB: connected, REPOSITORIES: followed, AGENT: ready.any, AUTOMATION: initial.assistantEnabled || starters?.some(rule => works(rule) || decided(rule)) === true,
    CONNECTIONS: linked, CHAT: chatOn };
  const { title, description } = SETUP_STEPS.find(({ id }) => id === step) ?? SETUP_STEPS[0];
  return <SetupShell steps={steps.map(({ label }) => label)} at={index} done={steps.map(({ id }) => done[id])}
    low={preferences === null ? undefined : <SaveState>{({ mark, failure }) => <>
      <span className="setup-look"><Look theme={preferences.theme} onChange={theme => inOrder(async () => setPreferences(await window.bridge.saveAppPreferences({ ...preferences, theme })))} />{mark}</span>{failure}
    </>}</SaveState>}
    footer={<>
      {(index > 0 || connection !== null) && <WaitButton variant="outline" className="setw-btn" disabled={!loaded} busy={waiting} onClick={back}><ArrowLeft size={16} />Back</WaitButton>}
      {onChats && <button type="button" className="setup-text-button" disabled={waiting} onClick={onChats}>Back to your chats</button>}
      {/* Beside the buttons, since the page may be scrolled. */}
      <span>{error !== null ? <span className="setup-wrong" role="alert">{error}</span>
        : stops ?? (step === 'AUTOMATION' && !answered ? 'Continue turns on what is on here.' : null)}</span>
      {/* Each has a key where it comes to mean something else, so the second press of a double click never answers the next page. */}
      {connection === null && <>
        {revisit && <WaitButton variant="link" className={QUIET} busy={waiting} onClick={() => act(finish)}>Close setup</WaitButton>}
        {step === 'AGENT' && loaded && !ready.any ? <WaitButton key="without" variant="link" className={QUIET} busy={waiting} onClick={() => act(() => go('CONNECTIONS'))}>Continue without an agent</WaitButton>
          // On Automation the switches are drawn on, and only Continue turns them on.
          : !revisit && loaded && !last && step !== 'GITHUB' && step !== 'AUTOMATION' && <WaitButton key="skip" variant="link" className={QUIET} busy={waiting} onClick={leave}>Skip the rest</WaitButton>}
        <WaitButton key={step} variant={step === 'CHAT' && chat === 'signing-in' ? 'outline' : 'default'} disabled={!loaded || stops !== null} busy={waiting} onClick={next}>{last ? 'Open Shifting' : 'Continue'}<ArrowRight size={16} /></WaitButton>
      </>}
    </>}>
    {step !== 'CHAT' && connection === null && <header><h1 ref={heading} tabIndex={-1}>{title}</h1><p>{description}</p></header>}
    {!loaded && <Unread what="your preferences" error={unread} read={load} />}
    {/* Hidden, not gone: a token that was typed, or a sign-in the browser still has, is there on the way back. */}
    {loaded && <div className="setup-body" hidden={step === 'CHAT'}>
      <div hidden={step !== 'GITHUB'}><HostingOnboarding onSaved={signedIn} /></div>
      <div hidden={step !== 'REPOSITORIES'}><RepositoriesStep shown={step === 'REPOSITORIES'} signIns={signIns} onAny={setFollowed} onBusy={setSwitching} /></div>
      <div hidden={!atAgent}>
        <AgentSetup models={models} checking={checking} unchecked={unchecked} busy={busy} onBusy={setConnecting} onCheck={check} onChange={value => {
          modelRequest.current += 1; setChecking(false); receiveModels(value);
        }} />
        {model !== undefined && <>
          <div className="setw-section"><span className="setw-section-title">Model</span></div>
          <SettingsCard><SettingsRow title="For new tasks" subtitle={models.agents.some(({ type, explicit }) => type === 'REVIEW' && explicit) ? 'Today and the Assistant use it too.' : 'Reviews, Today and the Assistant use it too.'}>
            <AgentModelControls agent={{ ...model, explicit: true }} settings={{ ...models, providers, apiKeys: [] }} onChoose={choose} />
          </SettingsRow></SettingsCard>
        </>}
      </div>
      {step === 'AUTOMATION' && <div>
        <div className="setw-section"><span className="setw-section-title">When an agent finishes a task</span></div>
        <SettingsCard><AutomationLevelRow value={automation.level} onChange={busy || !ready.development ? undefined : level => setAutomation({ ...automation, level })} /></SettingsCard>
        <p className="setup-hint">The agent does this without asking, up to the step you pick. Each step includes the ones before it.</p>
        <div className="setw-section"><span className="setw-section-title">On your pull requests</span></div>
        <StarterRows rules={starters} off={rulesOff} disabled={busy || !ready.development} says={rule => ruleJob(rule).does} onOff={setRulesOff} />
        <p className="setup-hint">At most 10 agent runs a day. When you keep doing something else by hand, Shifting asks if it should take that over, too.</p>
        <div className="setw-section"><span className="setw-section-title">When you ask</span></div>
        <SettingsCard><SettingsRow icon={<MessageCircle size={16} aria-hidden="true" />} title="Assistant"
          subtitle="Press ⌘J. It reads finished tasks for you, and starts tasks or changes pull requests when you say so.">
          <Toggle label="Assistant" on={assistant} disabled={busy || !ready.development} onChange={setPicked} />
        </SettingsRow></SettingsCard>
      </div>}
      <ConnectionsStep shown={step === 'CONNECTIONS'} open={connection} assistant={initial.assistantEnabled} slack={slack} onOpen={setConnection} onSlack={setSlack} onAny={setLinked} />
    </div>}
    {loaded && step === 'CHAT' && <ChatStep onPhase={setChat} />}
  </SetupShell>;
}

function Look({ theme, onChange }: { theme: AppThemeDto; onChange: (theme: AppThemeDto) => Promise<void> }) {
  const [shown, change] = useSetting(theme, onChange);
  return <SegmentedControl aria-label="Appearance" size="sm" options={LOOKS} value={shown} onValueChange={change} />;
}
