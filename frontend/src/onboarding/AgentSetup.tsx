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
import { KeyRound, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import ProviderSignInDialog from '../agents/ProviderSignInDialog';
import { keptOn } from '../clientWindow';
import type { ModelApiKeyDto, ModelSettingsDto } from '../types';
import { RemoveKeyDialog } from '../settings/ModelsPage';
import ProviderRow, { Unchecked } from '../settings/ProviderRow';
import { isDeepSeekKeyLane, runsOnCodex } from '../settings/model';
import { SettingsCard, SettingsRow } from '../settings/primitives';
import { useAsyncAction } from '../useAsyncAction';
import CommandToRun from './CommandToRun';
import { setupCommand } from './setup';
import { QUIET } from './SetupShell';

export default function AgentSetup({ models, checking, unchecked, busy, onCheck, onChange, onBusy }: {
  models: ModelSettingsDto;
  checking: boolean;
  /** Why the agents could not be checked. */
  unchecked: string | null;
  busy: boolean;
  onCheck: () => Promise<void>;
  onChange: (value: ModelSettingsDto) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [signingIn, setSigningIn] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ModelApiKeyDto | null>(null);
  const [alias, setAlias] = useState('');
  const [secret, setSecret] = useState('');
  const label = useRef<HTMLInputElement>(null);
  useEffect(() => { if (adding) label.current?.focus(); }, [adding]);
  const { busy: saving, error, run } = useAsyncAction();
  useEffect(() => { onBusy(saving || signingIn !== null); return () => onBusy(false); }, [saving, signingIn, onBusy]);
  const providers = models.providers.filter(provider => provider.workspaceId == null);
  const addKey = () => run(async () => {
    onChange(await window.bridge.addModelApiKey('DeepSeek', alias.trim(), secret.trim()));
    setSecret('');
    setAlias('');
    setAdding(false);
  });
  return <>
    <SettingsCard>
      <Unchecked why={unchecked} onCheck={onCheck} />
      {providers.map(provider => <div key={provider.id} className="setup-provider">
        <ProviderRow provider={provider} checking={checking || saving} onCheck={onCheck} onSignIn={isDeepSeekKeyLane(provider.id) ? undefined : setSigningIn}>
          {isDeepSeekKeyLane(provider.id) && <Button variant="ghost" type="button" className="setw-btn is-quiet" disabled={saving || checking}
            onClick={() => setRemoving(models.apiKeys.find(key => provider.label === `${key.provider} · ${key.alias}`) ?? null)}>Remove key</Button>}
        </ProviderRow>
        {/* What the row's own button is for, Download or Sign in, is no failure to explain. A DeepSeek key has neither. */}
        {provider.diagnostic && !['READY', 'DEGRADED', 'UNSUPPORTED'].includes(provider.readiness)
          && !(runsOnCodex(provider.id) && provider.readiness === 'CLI_MISSING')
          && !(provider.readiness === 'AUTHENTICATION_REQUIRED' && !isDeepSeekKeyLane(provider.id))
          && <p className="setup-provider-detail">{provider.diagnostic}</p>}
        {setupCommand(provider) !== null && <CommandToRun command={setupCommand(provider) ?? ''} />}
      </div>)}
      {providers.length === 0 && (checking ? <Loading>Checking installed agents…</Loading> : unchecked === null && <div className="setup-provider-detail" role="status">No installed agents found.</div>)}
      {models.keyProviders.some(provider => provider.name === 'DeepSeek') && <div className="setup-provider">
        <SettingsRow title={<><KeyRound size={16} aria-hidden="true" />DeepSeek</>} subtitle="With an API key. It runs through Codex, and needs no Codex account.">
          <Button variant="outline" type="button" className="setw-btn" aria-expanded={adding} disabled={saving || checking} onClick={() => setAdding(value => !value)}>Add key</Button>
        </SettingsRow>
        <form className="setup-fold" hidden={!adding} onSubmit={event => { event.preventDefault(); void addKey(); }}>
          <label>Account label<input ref={label} className="setw-input" value={alias} onChange={event => setAlias(event.target.value)} autoComplete="off" placeholder="Personal" disabled={saving} /></label>
          <label>DeepSeek API key<input type="password" className="setw-input setw-mono" value={secret} onChange={event => setSecret(event.target.value)} autoComplete="off" spellCheck={false} disabled={saving} /></label>
          <p className="setup-hint">Your key is encrypted on {keptOn()}.</p>
          {error !== null && <p className="setup-wrong" role="alert">{error}</p>}
          <Button variant="outline" type="submit" className="setw-btn justify-self-start" pending={saving} disabled={!alias.trim() || !secret.trim()}>Validate and save key</Button>
        </form>
      </div>}
    </SettingsCard>
    <Button variant="link" type="button" className={QUIET} pending={checking} disabled={busy || saving} onClick={() => { void onCheck(); }}><RefreshCw size={14} aria-hidden="true" />Check again</Button>
    {signingIn !== null && <ProviderSignInDialog laneId={signingIn} providerName={providers.find(provider => provider.id === signingIn)?.label ?? signingIn}
      bridge={window.bridge} onClose={() => { setSigningIn(null); void onCheck(); }} />}
    {removing !== null && <RemoveKeyDialog apiKey={removing} onRemove={async key => onChange(await window.bridge.removeModelApiKey(key))} onClose={() => setRemoving(null)} />}
  </>;
}
