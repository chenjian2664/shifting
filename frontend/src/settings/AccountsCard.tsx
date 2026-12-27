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
import { clock } from '@shifting/ui/displayText';
import { Button, Loading } from '@shifting/ui/slate';
import { Bot, FolderGit2, KeyRound, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ProviderIcon } from '../agents/ProviderIcon';
import type { ModelApiKeyDto, ModelProviderDto } from '../types';
import { AddCliAccountDialog, AddProfileDialog, RemoveCliAccountDialog, RestrictCliAccountDialog, type CliAccountActions, type CliAccountKind } from './CliAccountDialogs';
import { isAntigravityAccount, isAntigravityLane, isClaudeAccount, isClaudeLane, isCodexAccount, isDeepSeekKeyLane } from './model';
import { AccountRow, AddMenu, Badge, MoreMenu, SettingsCard, SettingsRow, type MoreItem } from './primitives';
import ProviderRow, { Unchecked } from './ProviderRow';

const KINDS: CliAccountKind[] = ['Claude', 'Codex', 'Antigravity'];
const kindOf = (id: string): CliAccountKind | null => isClaudeLane(id) ? 'Claude' : id === 'codex' || isCodexAccount(id) ? 'Codex' : isAntigravityLane(id) ? 'Antigravity' : null;
/** One the user added under a name of its own, not the one the agent has by itself. */
const isAdded = (id: string) => isClaudeAccount(id) || isCodexAccount(id) || isAntigravityAccount(id);

/** Every account an agent can run on, in one list: those of one agent stand together, the one it uses by itself first. */
export default function AccountsCard({ providers, apiKeys = [], checkedAt, checking, unchecked, repository = false, onCheck, onSignIn, accountActions, onAddAntigravityAccount,
  onRemoveAntigravityAccount, onRestrictAntigravityAccount, onAddKey, onRemoveKey }: {
  providers: ModelProviderDto[];
  apiKeys?: ModelApiKeyDto[];
  checkedAt?: string | null;
  checking: boolean;
  /** Why the check the user asked for failed. */
  unchecked: string | null;
  /** On a repository's own page: what is added there works only there. */
  repository?: boolean;
  onCheck: () => Promise<void>;
  onSignIn?: (providerId: string) => void;
  accountActions?: CliAccountActions;
  onAddAntigravityAccount?: (label: string) => Promise<void>;
  onRemoveAntigravityAccount?: (laneId: string) => Promise<void>;
  onRestrictAntigravityAccount?: (laneId: string) => Promise<void>;
  onAddKey?: () => void;
  onRemoveKey?: (key: ModelApiKeyDto) => void;
}) {
  const [adding, setAdding] = useState<CliAccountKind | null>(null);
  const [asking, setAsking] = useState<{ what: 'remove' | 'restrict'; provider: ModelProviderDto; kind: CliAccountKind } | null>(null);
  const handlers = (kind: CliAccountKind) => kind === 'Antigravity' ? { onRemove: onRemoveAntigravityAccount, onRestrict: onRestrictAntigravityAccount } : accountActions?.(kind) ?? {};
  const { onRemove, onRestrict } = asking === null ? {} : handlers(asking.kind);
  const cliAccounts = KINDS.flatMap(kind => providers.filter(({ id }) => kindOf(id) === kind));
  // The page of every repository lists the keys by themselves, with those no agent runs on.
  const others = providers.filter(({ id }) => kindOf(id) === null && (repository || !isDeepSeekKeyLane(id))).toSorted((left, right) => Number(isDeepSeekKeyLane(left.id)) - Number(isDeepSeekKeyLane(right.id)));
  const rows = [...cliAccounts, ...others];
  const more = (provider: ModelProviderDto): MoreItem[] => {
    const kind = kindOf(provider.id);
    if (kind === null || !isAdded(provider.id)) return [];
    const can = handlers(kind);
    return [
      ...repository && can.onRestrict !== undefined && provider.workspaceId == null
        ? [{ label: 'Use only here…', icon: <FolderGit2 aria-hidden="true" />, run: () => setAsking({ what: 'restrict', provider, kind }) }] : [],
      ...can.onRemove !== undefined ? [{ label: 'Remove…', icon: <Trash2 aria-hidden="true" />, destructive: true, run: () => setAsking({ what: 'remove', provider, kind }) }] : [],
    ];
  };
  const adds: MoreItem[] = [
    ...KINDS.filter(kind => (kind === 'Antigravity' ? onAddAntigravityAccount : accountActions) !== undefined).map(kind => ({
      label: `${kind} account…`, icon: kind === 'Antigravity' ? <Bot aria-hidden="true" /> : <ProviderIcon id={kind} size={16} />, run: () => setAdding(kind) })),
    ...onAddKey !== undefined ? [{ label: 'API key…', icon: <KeyRound aria-hidden="true" />, run: onAddKey }] : [],
  ];
  return <>
    <div className="setw-section">
      <span className="setw-section-title">Accounts</span>
      {checkedAt && <span className="setw-section-note">Last checked {clock(checkedAt)}</span>}
      <Button variant="outline" size="sm" type="button" pending={checking} onClick={() => { void onCheck(); }}><RefreshCw aria-hidden="true" />Check all</Button>
    </div>
    <SettingsCard footer={adds.length === 0 ? undefined : <AddMenu label="Add an account" items={adds} />}>
      <Unchecked why={unchecked} onCheck={onCheck} />
      {rows.length === 0 && (checking ? <Loading>Checking your accounts…</Loading> : <SettingsRow title="No agent found yet" />)}
      {rows.map(provider => {
        const items = more(provider), kind = kindOf(provider.id);
        return <ProviderRow key={provider.id} provider={provider} checking={checking} onCheck={onCheck} onSignIn={isDeepSeekKeyLane(provider.id) ? undefined : onSignIn}
          several={kind !== null && !isAdded(provider.id) && cliAccounts.filter(({ id }) => kindOf(id) === kind).length > 1}>
          {repository && provider.workspaceId != null && <Badge>Only here</Badge>}
          {items.length > 0 && <MoreMenu label={`More for ${provider.label}`} items={items} busy={checking} />}
        </ProviderRow>;
      })}
      {apiKeys.map(key => {
        const name = `${key.provider} · ${key.alias}`, secret = <span className="setw-mono">{key.maskedKey}</span>;
        const lane = providers.find(({ id, label }) => isDeepSeekKeyLane(id) && label === name);
        const menu = onRemoveKey !== undefined && <MoreMenu label={`More for ${name}`} items={[{ label: 'Remove…', icon: <Trash2 aria-hidden="true" />, destructive: true, run: () => onRemoveKey(key) }]} />;
        return lane !== undefined ? <ProviderRow key={key.id} provider={lane} checking={checking} onCheck={onCheck} detail={secret}>{menu}</ProviderRow>
          : <AccountRow key={key.id} picture={<span className="setw-tile"><ProviderIcon id={key.provider} size={16} /></span>} name={name} whose={secret}>{menu}</AccountRow>;
      })}
    </SettingsCard>
    {adding === 'Antigravity' && onAddAntigravityAccount !== undefined && <AddProfileDialog onAdd={onAddAntigravityAccount} onCancel={() => setAdding(null)} />}
    {adding !== null && adding !== 'Antigravity' && accountActions !== undefined && <AddCliAccountDialog providerName={adding} onAdd={accountActions(adding).onAdd} onCancel={() => setAdding(null)} />}
    {asking?.what === 'remove' && onRemove !== undefined && <RemoveCliAccountDialog providerName={asking.kind} provider={asking.provider} onRemove={onRemove} onCancel={() => setAsking(null)} />}
    {asking?.what === 'restrict' && onRestrict !== undefined && <RestrictCliAccountDialog provider={asking.provider} onRestrict={onRestrict} onCancel={() => setAsking(null)} />}
  </>;
}
