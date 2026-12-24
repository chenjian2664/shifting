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
import { Button, Loading } from '@shifting/ui/slate';
import { useState } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import { useAsyncAction } from '../useAsyncAction';
import { Plus } from 'lucide-react';
import { ProviderIcon } from '../agents/ProviderIcon';
import type { AgentModelSettingDto, AgentModelType, ModelApiKeyDto, ModelSettingsDto } from '../types';
import ProviderRow, { ProvidersHeading, Unchecked } from './ProviderRow';
import CliAccountsCard, { type CliAccountActions } from './CliAccountsCard';
import { isAntigravityAccount, isClaudeAccount, isCodexAccount, isDeepSeekKeyLane, providerStatusLabel } from './model';
import { AddAction, Dialog, Segmented, SelectPill, SettingsCard, SettingsRow, StatusDot, dotTone, useSetting, type PillOption } from './primitives';

/** Chosen when Review should follow Development instead of naming its own model. */
const INHERIT_VALUE = '__inherit__';

/** Saved OpenAI keys are kept, but nothing runs on them yet. */
export const API_KEY_REASON = 'This API-key provider does not support agent tasks yet.';

export type ModelChoice = { configId: string; model: string; effort: string | null };

export function modelOptions(settings: ModelSettingsDto): PillOption[] {
  const options: PillOption[] = [];
  for (const provider of settings.providers) {
    for (const model of provider.models) {
      options.push({
        value: optionValue(provider.id, model.id),
        label: model.name,
        note: provider.label,
        icon: <ProviderIcon id={provider.id} />,
        group: provider.label,
      });
    }
  }
  for (const key of settings.apiKeys.filter(candidate => candidate.provider !== 'DeepSeek')) {
    for (const model of key.models) {
      options.push({
        value: optionValue(key.id, model),
        label: model,
        note: key.alias,
        icon: <ProviderIcon id={key.provider} />,
        group: `${key.provider} · ${key.alias}`,
        disabled: true,
        disabledReason: API_KEY_REASON,
      });
    }
  }
  return options;
}

function optionValue(configId: string, model: string): string {
  return `${configId}::${model}`;
}

function splitOption(value: string): { configId: string; model: string } {
  const separator = value.indexOf('::');
  return { configId: value.slice(0, separator), model: value.slice(separator + 2) };
}

/** The efforts the chosen model advertises; empty means the model takes no effort. */
function effortsFor(settings: ModelSettingsDto, configId: string, model: string): string[] {
  return settings.providers.find(provider => provider.id === configId)
    ?.models.find(option => option.id === model)
    ?.efforts ?? [];
}

/**
 * Keeps the current effort when the newly chosen model still offers it, and
 * otherwise falls back to that model's highest, which is what the prototype
 * specifies rather than silently clearing it.
 */
export function effortAfterModelChange(
  settings: ModelSettingsDto,
  configId: string,
  model: string,
  currentEffort: string | null,
): string | null {
  const efforts = effortsFor(settings, configId, model);
  if (efforts.length === 0) return null;
  if (currentEffort !== null && efforts.includes(currentEffort)) return currentEffort;
  return efforts[efforts.length - 1];
}

export function typeLabel(type: AgentModelType): string {
  return { DEVELOPMENT: 'Development', REVIEW: 'Review', BROWSER: 'Browser', MESSAGES: 'Messages' }[type];
}

/**
 * The model and effort pills for one agent type. Kept separate from the row so
 * the workspace page can put them beside its own override controls without
 * repeating the type's name.
 */
export function AgentModelControls({ agent: saved, settings, inheritLabel, inheritLink, onChoose, onInherit, onAddKey }: {
  agent: AgentModelSettingDto;
  settings: ModelSettingsDto;
  /** Offered as the first option when this type may follow another; absent for Development. */
  inheritLabel?: string;
  /** Offered beside an own choice instead, where the model it follows shows in the pills all the same. */
  inheritLink?: string;
  onChoose: (choice: ModelChoice) => unknown;
  onInherit?: () => unknown;
  onAddKey?: () => void;
}) {
  // The model and its effort are one setting: a new model shows with an effort it has, and an effort picked next is that model's.
  const [agent, change] = useSetting(saved, ({ explicit, configId, model, effort = null }) => explicit ? onChoose({ configId, model, effort }) : onInherit?.());
  const inheriting = inheritLabel !== undefined && !agent.explicit;
  const efforts = effortsFor(settings, agent.configId, agent.model);
  const options = modelOptions(settings);
  const pillOptions = inheritLabel === undefined
    ? options
    : [{ value: INHERIT_VALUE, label: inheritLabel }, ...options];

  return (
    <>
      <SelectPill
        wide
        ariaLabel={`${typeLabel(agent.type)} model`}
        value={inheriting ? INHERIT_VALUE : optionValue(agent.configId, agent.model)}
        label={inheriting ? (inheritLabel ?? '') : (isClaudeAccount(agent.configId) || isCodexAccount(agent.configId) || isAntigravityAccount(agent.configId) || isDeepSeekKeyLane(agent.configId)) ? `${agent.modelLabel} · ${agent.label}` : agent.modelLabel}
        icon={inheriting ? undefined : <ProviderIcon id={agent.configId} />}
        options={pillOptions}
        footer={onAddKey === undefined ? undefined : (
          <button type="button" className="slate-menu__item" onClick={onAddKey}><Plus aria-hidden="true" />Add API key</button>
        )}
        onSelect={value => {
          if (value === INHERIT_VALUE) {
            change({ ...agent, explicit: false });
            return;
          }
          const { configId, model } = splitOption(value);
          const option = options.find(each => each.value === value);
          change({ ...agent, explicit: true, configId, model, modelLabel: option?.label ?? model, label: option?.note ?? agent.label,
            effort: effortAfterModelChange(settings, configId, model, agent.effort ?? null) });
        }}
      />
      {!inheriting && efforts.length > 0 && (
        <SelectPill
          quiet
          ariaLabel={`${typeLabel(agent.type)} effort`}
          value={agent.effort ?? ''}
          label={agent.effort ?? 'default'}
          options={efforts.map(effort => ({ value: effort, label: effort }))}
          onSelect={effort => change({ ...agent, explicit: true, effort })}
        />
      )}
      {inheritLink !== undefined && agent.explicit && <button type="button" className="setw-link" onClick={() => change({ ...agent, explicit: false })}>{inheritLink}</button>}
    </>
  );
}

/** One agent type as a full settings row, which is how the global Models page draws it. */
function AgentModelRow({ agent, subtitle, ...controls }: {
  agent: AgentModelSettingDto;
  settings: ModelSettingsDto;
  subtitle?: string;
  inheritLabel?: string;
  onChoose: (choice: ModelChoice) => Promise<void>;
  onInherit?: () => Promise<void>;
  onAddKey?: () => void;
}) {
  return (
    <SettingsRow title={typeLabel(agent.type)} subtitle={subtitle}>
      <AgentModelControls agent={agent} {...controls} />
    </SettingsRow>
  );
}

export default function ModelsPage({ settings, checking, unchecked, onCheck, onSignIn, onChoose, onInherit, onAddKey, onRemoveKey, accountActions,
  onAddAntigravityAccount, onRemoveAntigravityAccount }: {
  settings: ModelSettingsDto;
  checking: boolean;
  /** Why the check the user asked for failed. */
  unchecked: string | null;
  onCheck: () => Promise<void>;
  /** Opens that lane's sign-in terminal; absent where no terminal can be opened. */
  onSignIn?: (providerId: string) => void;
  onChoose: (type: AgentModelType, choice: ModelChoice) => Promise<void>;
  onInherit: (type: AgentModelType) => Promise<void>;
  onAddKey: (provider: string, alias: string, key: string) => Promise<void>;
  onRemoveKey: (alias: string) => Promise<void>;
  accountActions?: CliAccountActions;
  onAddAntigravityAccount?: (label: string) => Promise<void>;
  onRemoveAntigravityAccount?: (laneId: string) => Promise<void>;
}) {
  const [addingKey, setAddingKey] = useState(false);
  const [removingKey, setRemovingKey] = useState<ModelApiKeyDto | null>(null);
  const globalSettings = { ...settings, providers: settings.providers.filter(provider => provider.workspaceId == null) };
  const development = settings.agents.find(agent => agent.type === 'DEVELOPMENT');
  const review = settings.agents.find(agent => agent.type === 'REVIEW');
  const browser = settings.agents.find(agent => agent.type === 'BROWSER');
  const messages = settings.agents.find(agent => agent.type === 'MESSAGES');

  return (
    <div className="setw-page">
      <h1>Models</h1>

      <div className="setw-section"><span className="setw-section-title">Default models</span></div>
      <SettingsCard>
        {development !== undefined && (
          <AgentModelRow
            agent={development}
            settings={globalSettings}
            subtitle="Task turns, the Assistant and CI Autofix"
            onChoose={choice => onChoose('DEVELOPMENT', choice)}
            onAddKey={() => setAddingKey(true)}
          />
        )}
        {review !== undefined && (
          <AgentModelRow
            agent={review}
            settings={globalSettings}
            subtitle="Pull-request reviews and discussions"
            inheritLabel="Same as Development"
            onChoose={choice => onChoose('REVIEW', choice)}
            onInherit={() => onInherit('REVIEW')}
            onAddKey={() => setAddingKey(true)}
          />
        )}
        {browser !== undefined && (
          <AgentModelRow
            agent={browser}
            settings={globalSettings}
            subtitle="Ask about this page, in the browser"
            inheritLabel="Same as Development"
            onChoose={choice => onChoose('BROWSER', choice)}
            onInherit={() => onInherit('BROWSER')}
            onAddKey={() => setAddingKey(true)}
          />
        )}
        {messages !== undefined && (
          <AgentModelRow
            agent={messages}
            settings={globalSettings}
            subtitle="Slack cards and polishing replies"
            inheritLabel="Same as Development"
            onChoose={choice => onChoose('MESSAGES', choice)}
            onInherit={() => onInherit('MESSAGES')}
            onAddKey={() => setAddingKey(true)}
          />
        )}
      </SettingsCard>

      <ProvidersHeading checkedAt={settings.checkedAt} checking={checking} onCheck={onCheck} />
      <SettingsCard footer={<AddAction label="Add API key" onClick={() => setAddingKey(true)} />}>
        <Unchecked why={unchecked} onCheck={onCheck} />
        {globalSettings.providers.length === 0 && (checking ? <Loading>Checking providers…</Loading> : <SettingsRow title="Providers have not been checked yet" />)}
        {globalSettings.providers.filter(provider => !isDeepSeekKeyLane(provider.id) && !isClaudeAccount(provider.id) && !isCodexAccount(provider.id)
          && !isAntigravityAccount(provider.id)).map(provider => (
          <ProviderRow key={provider.id} provider={provider} checking={checking} onSignIn={onSignIn} onCheck={onCheck} />
        ))}
        {settings.apiKeys.map(key => {
          const lane = settings.providers.find(provider => isDeepSeekKeyLane(provider.id) && provider.label === `${key.provider} · ${key.alias}`);
          const status = lane === undefined ? null : providerStatusLabel(lane.readiness, checking, lane.id);
          return <SettingsRow
            key={key.id}
            title={<><ProviderIcon id={key.provider} />{`${key.provider} · ${key.alias}`}</>}
            subtitle={
              <span className="setw-status">
                <StatusDot tone={status === null ? 'ok' : dotTone(status.tone)} />
                <span className="setw-mono">{key.maskedKey}</span>
                {status !== null && <span title={lane?.diagnostic || undefined}> · {status.label}</span>}
              </span>
            }
          >
            <Button variant="ghost" type="button" className="setw-btn is-quiet" onClick={() => setRemovingKey(key)}>Remove</Button>
          </SettingsRow>;
        })}
      </SettingsCard>

      <CliAccountsCard providerName="Codex" providers={globalSettings.providers} checking={checking} onCheck={onCheck}
        onSignIn={onSignIn} {...accountActions?.('Codex')} />
      <CliAccountsCard providers={globalSettings.providers.filter(provider => isClaudeAccount(provider.id))} checking={checking}
        onCheck={onCheck} onSignIn={onSignIn} {...accountActions?.('Claude')} />
      <CliAccountsCard providerName="Antigravity" providers={globalSettings.providers} checking={checking} onCheck={onCheck}
        onSignIn={onSignIn} onAddProfile={onAddAntigravityAccount} onRemove={onRemoveAntigravityAccount} />

      {addingKey && <AddKeyDialog keyProviders={settings.keyProviders} onAdd={onAddKey} onClose={() => setAddingKey(false)} />}
      {removingKey !== null && <RemoveKeyDialog apiKey={removingKey} onRemove={onRemoveKey} onClose={() => setRemovingKey(null)} />}
    </div>
  );
}

/** Asks before a saved key goes: Shifting never shows it again, so adding it back takes the key itself. */
export function RemoveKeyDialog({ apiKey: { provider, alias }, onRemove, onClose }: { apiKey: ModelApiKeyDto; onRemove: (alias: string) => Promise<void>; onClose: () => void }) {
  const { busy, error, run } = useAsyncAction();
  return <ConfirmDialog title={`Remove ${provider} · ${alias}?`} confirmLabel="Remove key" destructive pending={busy} error={error} onCancel={onClose}
    onConfirm={() => void run(async () => { await onRemove(alias); onClose(); })}>
    {provider === 'DeepSeek' ? 'Tasks that use this key can’t start another turn with it. To add it again you need the key itself.' : 'To add it again you need the key itself.'}
  </ConfirmDialog>;
}

/** Alias plus secret for one provider. The secret never comes back out; only its mask does. It stays here until the key was accepted. */
function AddKeyDialog({ keyProviders, onAdd, onClose }: {
  keyProviders: Array<{ name: string; models: string[] }>;
  onAdd: (provider: string, alias: string, key: string) => Promise<void>;
  onClose: () => void;
}) {
  const [provider, setProvider] = useState(keyProviders[0]?.name ?? '');
  const [alias, setAlias] = useState('');
  const [secret, setSecret] = useState('');
  const { busy, error, run } = useAsyncAction();
  const ready = provider !== '' && alias.trim() !== '' && secret.trim() !== '';

  return (
    <Dialog
      title="Add API key"
      confirmLabel="Add key"
      confirmDisabled={!ready}
      pending={busy}
      error={error}
      onConfirm={() => void run(async () => { await onAdd(provider, alias.trim(), secret.trim()); onClose(); })}
      onCancel={onClose}
    >
      <div className="setw-field-label">Provider</div>
      <Segmented label="API key provider" value={provider}
        options={keyProviders.map(entry => ({ value: entry.name, label: entry.name, disabled: busy }))} onChange={setProvider} />
      <div className="setw-field-label">Label</div>
      <input value={alias} disabled={busy} aria-label="API key label" placeholder="personal" onChange={event => setAlias(event.target.value)} />
      <div className="setw-field-label">Key</div>
      <input
        type="password"
        value={secret}
        disabled={busy}
        aria-label="API key"
        className="setw-mono"
        placeholder="sk-…"
        onChange={event => setSecret(event.target.value)}
      />
      <div className="setw-dialog-hint">
        {provider === 'DeepSeek'
          ? 'Stored encrypted on this Mac · choose this key in model defaults or a task'
          : 'Stored encrypted on this Mac · not used by any feature yet'}
      </div>
    </Dialog>
  );
}
