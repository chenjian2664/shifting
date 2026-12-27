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
import { Button, Failure, WaitButton } from '@shifting/ui/slate';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Bot, Download } from 'lucide-react';
import { ProviderIcon, providerBrand } from '../agents/ProviderIcon';
import ProviderSignInDialog from '../agents/ProviderSignInDialog';
import { bytes } from '../resources/model';
import type { ModelProviderDto, PartProgress } from '../types';
import { isAntigravityAccount, isClaudeAccount, isCodexAccount, isDeepSeekKeyLane, providerAvailable, providerStatusLabel, runsOnCodex } from './model';
import { AccountRow } from './primitives';

/** Codex as work on this Mac gets it, the first time it's picked: whether it's still to come, and its download. None when the app carries it. */
function useCodexPart(missing: boolean): { offered: boolean; progress: PartProgress | null } {
  const [offered, setOffered] = useState(false);
  const [progress, setProgress] = useState<PartProgress | null>(null);
  useEffect(() => {
    const parts = window.bridge?.parts;
    if (!missing || parts === undefined) return;
    let live = true;
    void parts.list().then(list => {
      const codex = list.find(part => part.name === 'codex');
      if (live && codex !== undefined) { setOffered(!codex.ready); setProgress(codex.progress); }
    }).catch(() => { /* no parts here */ });
    const stop = parts.onChanged(next => { if (next.name === 'codex') setProgress(next); });
    return () => { live = false; stop(); };
  }, [missing]);
  return { offered: missing && offered, progress };
}

/** Where Codex's download is, in the row's words. */
function codexDownload(progress: PartProgress | null): string | null {
  if (progress?.state === 'downloading') return `Downloading Codex${progress.total > 0 ? ` · ${bytes(progress.received) || '0 MB'} of ${bytes(progress.total)}` : '…'}`;
  if (progress?.state === 'checking') return 'Checking Codex…';
  return progress?.state === 'failed' ? progress.error ?? 'The download stopped.' : null;
}

/** Why the check the user asked for failed, over what is known from before. */
export function Unchecked({ why, onCheck }: { why: string | null; onCheck: () => Promise<void> }) {
  return why !== null && <Failure line title="Couldn’t check the providers" why={why} onRetry={onCheck} />;
}

export default function ProviderRow({ provider, checking, several = false, detail, onSignIn, onCheck, children }: {
  provider: ModelProviderDto;
  checking: boolean;
  /** The same agent has other accounts, so this one says that it is the default. */
  several?: boolean;
  /** Which it is, such as a key's last letters. */
  detail?: ReactNode;
  onSignIn?: (providerId: string) => void;
  onCheck: () => Promise<void>;
  children?: ReactNode;
}) {
  const [installing, setInstalling] = useState(false);
  const { id, readiness, diagnostic, version } = provider, missing = readiness === 'CLI_MISSING', available = providerAvailable(readiness);
  // The diagnostic of one that the user added says whose it is, or what is wrong with it.
  const account = isCodexAccount(id) || isClaudeAccount(id) || isAntigravityAccount(id) || isDeepSeekKeyLane(id);
  const codex = useCodexPart(runsOnCodex(id) && missing), download = codex.offered ? codexDownload(codex.progress) : null;
  const downloading = codex.progress?.state === 'downloading' || codex.progress?.state === 'checking';
  const wrong = !available && !missing && !checking, limited = readiness === 'DEGRADED' && !checking;
  const word = download ?? (account && readiness === 'AUTHENTICATION_REQUIRED' && diagnostic ? diagnostic.replace(/\.$/, '') : providerStatusLabel(readiness, checking, id));
  const more = [
    codex.offered && download === null && (isDeepSeekKeyLane(id) ? 'Runs through Codex, so it downloads with it' : 'Downloads first, then you sign in'),
    (available && (account || id === 'claude') || readiness === 'UNSUPPORTED') && diagnostic,
    isAntigravityAccount(id) && missing && !checking && 'Install agy, then check again',
    !wrong && version && `v${version}`,
  ].filter(Boolean);
  // One that works in part has its warning too, and whose it is like one that is fine.
  const whose = [several && 'Default account', detail, !limited && word, ...more].filter(Boolean);
  return <AccountRow picture={<span className="setw-tile">{providerBrand(id) === null ? <Bot size={16} aria-hidden="true" /> : <ProviderIcon id={id} size={16} />}</span>}
    name={id === 'claude' ? 'Claude' : id === 'codex' ? 'Codex' : provider.label} wrong={wrong ? [word, ...more].join(' · ') : limited ? word : null}
    whose={wrong ? detail : whose.length > 0 && whose.map((fact, index) => <Fragment key={index}>{index > 0 && ' · '}{fact}</Fragment>)}>
    {onSignIn !== undefined && readiness === 'AUTHENTICATION_REQUIRED' && (!isCodexAccount(id) || provider.signInCommand) && (
      <Button variant="outline" type="button" className="setw-btn" disabled={checking} onClick={() => onSignIn(id)}>Sign in</Button>
    )}
    {/* Accounts share the one agy, which Antigravity's own row installs. */}
    {id === 'antigravity' && missing && <Button variant="outline" type="button" className="setw-btn" disabled={checking} onClick={() => setInstalling(true)}>
      <Download size={12} color="var(--muted-foreground)" /><span>Install</span>
    </Button>}
    {codex.offered && <WaitButton variant="outline" className="setw-btn" busy={checking || downloading}
      onClick={() => window.bridge.parts.fetch('codex').then(() => onCheck(), () => { /* the row says why */ })}>
      <Download size={12} color="var(--muted-foreground)" />Download
    </WaitButton>}
    {children}
    {installing && <ProviderSignInDialog laneId={id} providerName={`${provider.label} CLI`} install bridge={window.bridge}
      onClose={installed => { setInstalling(false); if (installed) void onCheck(); }} />}
  </AccountRow>;
}
