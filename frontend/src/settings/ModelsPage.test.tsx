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
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ModelSettingsDto, WorkspaceDto } from '../types';
import { WorkspaceAgentsPage } from './WorkspacePages';
import ModelsPage, { API_KEY_REASON, effortAfterModelChange, modelOptions } from './ModelsPage';
import { NO_AGENT_CAPABILITIES } from '../agents/capabilities';

const SETTINGS: ModelSettingsDto = {
  agents: [
    { type: 'DEVELOPMENT', explicit: true, configId: 'codex', label: 'Codex', model: 'sol', modelLabel: 'Sol', effort: 'high' },
    { type: 'REVIEW', explicit: false, configId: 'codex', label: 'Codex', model: 'sol', modelLabel: 'Sol', effort: 'high' },
    { type: 'BROWSER', explicit: false, configId: 'codex', label: 'Codex', model: 'sol', modelLabel: 'Sol', effort: 'high' },
    { type: 'MESSAGES', explicit: false, configId: 'codex', label: 'Codex', model: 'sol', modelLabel: 'Sol', effort: 'high' },
  ],
  providers: [{
    id: 'codex',
    label: 'Codex',
    readiness: 'READY',
    version: '0.153.4',
    diagnostic: '',
    capabilities: NO_AGENT_CAPABILITIES,
    models: [
      { id: 'sol', name: 'Sol', description: '', efforts: ['low', 'medium', 'high'], defaultEffort: 'low' },
      { id: 'mini', name: 'Sol mini', description: '', efforts: ['low', 'medium'], defaultEffort: 'low' },
      { id: 'flat', name: 'Flat', description: '', efforts: [], defaultEffort: null },
    ],
    selectedModel: 'sol',
    selectedEffort: 'high',
  }, {
    id: 'deepseek-key-123',
    label: 'DeepSeek · personal',
    readiness: 'READY',
    version: null,
    diagnostic: '',
    capabilities: NO_AGENT_CAPABILITIES,
    models: [{ id: 'deepseek-flash', name: 'deepseek-flash', description: '', efforts: [], defaultEffort: null }],
    selectedModel: 'deepseek-flash',
    selectedEffort: '',
  }],
  apiKeys: [{
    id: 'key:personal',
    alias: 'personal',
    provider: 'DeepSeek',
    maskedKey: 'sk-4f••••2a1',
    createdAt: '2026-09-01T00:00:00Z',
    models: ['deepseek-flash'],
    selectedModel: 'deepseek-flash',
  }],
  keyProviders: [{ name: 'DeepSeek', models: ['deepseek-flash'] }],
};

describe('model choice', () => {
  it('offers executable API-key aliases as defaults without a duplicate disabled choice', () => {
    const options = modelOptions(SETTINGS);

    expect(options.map(option => option.value))
      .toEqual(['codex::sol', 'codex::mini', 'codex::flat', 'deepseek-key-123::deepseek-flash']);
    expect(options.some(option => option.disabled)).toBe(false);
    expect(modelOptions({ ...SETTINGS, apiKeys: [{ ...SETTINGS.apiKeys[0], id: 'key:other', provider: 'OpenAI', alias: 'other' }] }).at(-1)?.disabledReason)
      .toBe(API_KEY_REASON);
  });

  it('keeps the effort when the new model still offers it and otherwise takes that model’s highest', () => {
    expect(effortAfterModelChange(SETTINGS, 'codex', 'mini', 'medium')).toBe('medium');
    // 'high' is gone on mini, so the fallback is mini's own highest rather than nothing.
    expect(effortAfterModelChange(SETTINGS, 'codex', 'mini', 'high')).toBe('medium');
    expect(effortAfterModelChange(SETTINGS, 'codex', 'sol', null)).toBe('high');
    // A model that advertises no effort takes none.
    expect(effortAfterModelChange(SETTINGS, 'codex', 'flat', 'high')).toBeNull();
  });
});

describe('models page', () => {
  const markup = renderToStaticMarkup(
    <ModelsPage
      settings={SETTINGS}
      checking={false}
      unchecked={null}
      onCheck={vi.fn()}
      onChoose={vi.fn()}
      onInherit={vi.fn()}
      onAddKey={vi.fn()}
      onRemoveKey={vi.fn()}
      accountActions={() => ({ onAdd: vi.fn(), onRemove: vi.fn(), onRestrict: vi.fn() })}
      onAddAntigravityAccount={vi.fn()}
    />,
  );

  it.each(['global', 'workspace'])('offers sign-in only for an unauthenticated lane on the %s page', surface => {
    const command = 'CLAUDE_CONFIG_DIR="/homes/Shifting/claude-home" claude auth login';
    const blocked: ModelSettingsDto = {
      ...SETTINGS,
      providers: [
        SETTINGS.providers[0],
        { ...SETTINGS.providers[0], id: 'claude', label: 'Claude', readiness: 'AUTHENTICATION_REQUIRED', version: '2.1.259', signInCommand: command },
      ],
    };
    const render = (onSignIn?: (providerId: string) => void) => {
      const props = { checking: false, unchecked: null, onCheck: vi.fn(), onSignIn,
        onChoose: vi.fn(), onInherit: vi.fn(), onAddKey: vi.fn(), onRemoveKey: vi.fn() };
      return renderToStaticMarkup(surface === 'global' ? <ModelsPage {...props} settings={blocked} /> : <WorkspaceAgentsPage {...props}
        workspace={{ id: 'ws-1', name: 'repository', hostingServer: { provider: 'GITHUB', webBaseUrl: 'https://github.com', apiBaseUrl: 'https://api.github.com' }, selectedOwner: 'alice', selectedRepo: 'repository', localRepositoryPath: '/repos/repository' } as WorkspaceDto}
        settings={{ commitsTarget: { remote: 'origin', branch: 'main', overridden: false }, agents: blocked.agents, reviewer: false, signIn: null }}
        models={blocked} unread={null} onRead={vi.fn()} onUseGlobal={vi.fn()} />);
    };
    const blockedMarkup = render(vi.fn());
    expect(blockedMarkup.match(/>Check all</g)).toHaveLength(1);
    expect(blockedMarkup).not.toContain('>Check<');
    expect(blockedMarkup).toContain('Sign in required');
    expect(blockedMarkup.match(/>Sign in</g)).toHaveLength(1);
    expect(blockedMarkup).not.toContain('CLAUDE_CONFIG_DIR');
    expect(blockedMarkup).not.toContain('auth login');
    expect(render()).not.toContain('>Sign in<');
  });

  it('shows the repository Reviewer switch beside the models it uses', () => {
    const render = (reviewer: boolean, onSetReviewer?: (on: boolean) => Promise<void>) => renderToStaticMarkup(<WorkspaceAgentsPage checking={false} unread={null} unchecked={null}
      onRead={vi.fn()} onCheck={vi.fn()} onChoose={vi.fn()} onUseGlobal={vi.fn()} models={SETTINGS} onSetReviewer={onSetReviewer}
      workspace={{ id: 'ws-1', name: 'repository', hostingServer: { provider: 'GITHUB', webBaseUrl: 'https://github.com', apiBaseUrl: 'https://api.github.com' }, selectedOwner: 'alice', selectedRepo: 'repository', localRepositoryPath: '/repos/repository' } as WorkspaceDto}
      settings={{ commitsTarget: { remote: 'origin', branch: 'main', overridden: false }, agents: SETTINGS.agents, reviewer, signIn: null }} />);
    const on = render(true, vi.fn());
    expect(on).toContain('>Workflow<');
    expect(on).toContain('Reviews each task once before it publishes');
    expect(on).toMatch(/role="switch" aria-checked="true" aria-label="Review each task once before it publishes"/);
    expect(render(false, vi.fn())).toMatch(/role="switch" aria-checked="false"/);
    // Without a handler the switch cannot change.
    expect(render(false)).toMatch(/aria-label="Review each task once before it publishes" disabled=""/);
  });

  it('shows the repository sign-in command with when it last signed in, and Run now once it is saved', () => {
    const render = (signIn: { command: string; hours: number; signedInAt: string | null } | null) => renderToStaticMarkup(<WorkspaceAgentsPage checking={false}
      unread={null} unchecked={null} onRead={vi.fn()} onCheck={vi.fn()} onChoose={vi.fn()} onUseGlobal={vi.fn()} models={SETTINGS} onSaveSignIn={vi.fn()} onRunSignIn={vi.fn()}
      workspace={{ id: 'ws-1', name: 'repository', hostingServer: { provider: 'GITHUB', webBaseUrl: 'https://github.com', apiBaseUrl: 'https://api.github.com' }, selectedOwner: 'alice', selectedRepo: 'repository', localRepositoryPath: '/repos/repository' } as WorkspaceDto}
      settings={{ commitsTarget: { remote: 'origin', branch: 'main', overridden: false }, agents: SETTINGS.agents, reviewer: false, signIn }} />);
    const none = render(null);
    expect(none).toContain('>Sign in before work<');
    expect(none).toContain('A command that runs before an agent starts');
    expect(none).toMatch(/aria-label="Sign in again after this many hours"[^>]*value="12"/);
    expect(none).not.toContain('Run now');
    const saved = render({ command: './scripts/login.sh', hours: 8, signedInAt: null });
    expect(saved).toMatch(/aria-label="Sign-in command"[^>]*value=".\/scripts\/login.sh"/);
    expect(saved).toContain('Not signed in yet');
    expect(saved).toContain('>Run now<');
    // Save comes once something is changed.
    expect(saved).toMatch(/<span hidden="">.*?>Save<.*?<\/span>/);
    expect(render({ command: './scripts/login.sh', hours: 8, signedInAt: '2026-12-21T09:00:00Z' })).toContain('Last signed in ');
  });

  it('offers Install on the row of a missing Antigravity only, not on its accounts', () => {
    const missing = { ...SETTINGS.providers[0], readiness: 'CLI_MISSING' as const, version: null };
    const settings = { ...SETTINGS, providers: [
      { ...missing, id: 'antigravity', label: 'Antigravity' },
      { ...missing, id: 'antigravity-account-1', label: 'Work' },
    ] };
    const html = renderToStaticMarkup(<ModelsPage settings={settings} checking={false} unchecked={null}
      onCheck={vi.fn()} onChoose={vi.fn()} onInherit={vi.fn()} onAddKey={vi.fn()} onRemoveKey={vi.fn()} />);
    expect(html.match(/>Install</g)).toHaveLength(1);
    expect(html).toContain('Not installed · Install agy, then check again');
  });

  it('warns of an agent that works only in part, and asks for no sign-in', () => {
    const lines = (readiness: 'READY' | 'DEGRADED', checking = false) => {
      const html = renderToStaticMarkup(<ModelsPage settings={{ ...SETTINGS, apiKeys: [], providers: [{ ...SETTINGS.providers[0], id: 'claude', label: 'Claude', readiness, diagnostic: 'sam@example.com', version: '2.1.0' }] }}
        checking={checking} unchecked={null} onCheck={vi.fn()} onSignIn={vi.fn()} onChoose={vi.fn()} onInherit={vi.fn()} onAddKey={vi.fn()} onRemoveKey={vi.fn()} />);
      expect(html).not.toContain('>Sign in<');
      return html.split('<div class="setw-row-sub">').at(-1)?.split('</div>')[0].replace(/<svg.*?<\/svg>/, '!');
    };
    expect(lines('DEGRADED')).toBe('<span class="setw-warns">!Limited</span> · sam@example.com · v2.1.0');
    expect(lines('READY')).toBe('Ready · sam@example.com · v2.1.0');
    expect(lines('DEGRADED', true)).toBe('Checking… · sam@example.com · v2.1.0');
  });

  it('shows the upgrade command for a CLI below the minimum, since Shifting never upgrades it', () => {
    const diagnostic = 'Codex CLI 0.150.0 is below the minimum version 0.159.3. Run npm install --global @openai/codex@0.159.3';
    const outdated = { ...SETTINGS, providers: [{ ...SETTINGS.providers[0], readiness: 'UNSUPPORTED' as const, version: '0.150.0', diagnostic }] };
    const html = renderToStaticMarkup(<ModelsPage settings={outdated} checking={false} unchecked={null}
      onCheck={vi.fn()} onChoose={vi.fn()} onInherit={vi.fn()} onAddKey={vi.fn()} onRemoveKey={vi.fn()} />);
    expect(html).toContain('npm install --global @openai/codex@0.159.3');
  });

  it('names every agent type and no longer offers a main model', () => {
    expect([...markup.matchAll(/aria-label="(\w+) model"/g)].map(name => name[1])).toEqual(['Development', 'Review', 'Browser', 'Messages']);
    expect(markup).toContain('Task turns, the Assistant and CI Autofix');
    expect(markup).toContain('Review');
    expect(markup).toContain('Ask about this page, in the browser');
    expect(markup).toContain('Slack cards and polishing replies');
    expect(markup).not.toContain('Set as main');
    expect(markup).not.toContain('MAIN');
  });

  it('shows an inheriting Review and Browser as following Development, with no effort of their own', () => {
    expect(markup.split('Same as Development').length - 1).toBeGreaterThanOrEqual(3);
    expect(markup).toContain('aria-label="Development effort"');
    expect(markup).not.toContain('aria-label="Review effort"');
    expect(markup).not.toContain('aria-label="Browser effort"');
  });

  it('lists every account in one card, a key with its last letters, and adds one at its foot', () => {
    expect(markup.match(/>Accounts</g)).toHaveLength(1);
    expect(markup).toContain('>Codex<');
    expect(markup).not.toContain(' CLI');
    expect(markup.match(/>DeepSeek · personal</g)).toHaveLength(1);
    expect(markup).toContain('Ready · v0.153.4');
    expect(markup).toContain('sk-4f••••2a1</span> · Ready');
    expect(markup.match(/>Add an account</g)).toHaveLength(1);
    expect(markup).not.toContain('setw-footnote');
  });

  it('says what is wrong with an account first and in amber, and nothing in amber while all is well', () => {
    expect(markup).not.toContain('setw-warns');
    const page = (provider: Partial<ModelSettingsDto['providers'][number]>) => renderToStaticMarkup(<ModelsPage settings={{ ...SETTINGS, providers: [{ ...SETTINGS.providers[0], ...provider }] }} checking={false} unchecked={null}
      onCheck={vi.fn()} onChoose={vi.fn()} onInherit={vi.fn()} onAddKey={vi.fn()} onRemoveKey={vi.fn()} />);
    expect(page({ readiness: 'AUTHENTICATION_REQUIRED' })).toMatch(/class="setw-warns"><svg.*?<\/svg>Sign in required</);
    expect(page({ id: 'codex-account-1', label: 'Codex · Work', readiness: 'AUTHENTICATION_REQUIRED', diagnostic: 'Signed out by OpenAI.' })).toMatch(/class="setw-warns"><svg.*?<\/svg>Signed out by OpenAI</);
    expect(page({ readiness: 'CLI_MISSING' })).not.toContain('setw-warns');
  });

  it('names the account over its models, and says of each what it is good at', () => {
    const described = { ...SETTINGS.providers[0].models[0], description: 'Most capable' };
    const [option, plain] = modelOptions({ ...SETTINGS, providers: [{ ...SETTINGS.providers[0], label: 'Codex · Work', models: [described, SETTINGS.providers[0].models[1]] }] });
    expect(option).toMatchObject({ label: 'Sol', note: 'Most capable', group: 'Codex · Work' });
    expect(plain.note).toBeUndefined();
  });
});
