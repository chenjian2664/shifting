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

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NO_AGENT_CAPABILITIES } from './capabilities';
import { ProviderPicker } from './ProviderPicker';
import type { ModelProviderDto } from '../types';

function provider(id: string, readiness: ModelProviderDto['readiness']): ModelProviderDto {
  return {
    id,
    label: id === 'claude' ? 'Claude' : 'Codex',
    readiness,
    version: null,
    diagnostic: readiness === 'READY' ? 'ready' : 'sign in required',
    capabilities: NO_AGENT_CAPABILITIES,
    models: [],
    selectedModel: '',
    selectedEffort: '',
  };
}

describe('provider picker accessibility', () => {
  it('exposes a named popup trigger that the keyboard opens, over the menu every other one is', () => {
    const markup = renderToStaticMarkup(
      <ProviderPicker providers={[provider('codex', 'READY')]} selectedId="codex" onSelect={() => {}} />,
    );
    expect(markup).toContain('aria-label="Provider: Codex"');
    expect(markup).toContain('aria-haspopup="dialog"');
    expect(markup).toContain('aria-expanded="false"');

    const source = readFileSync(resolve(process.cwd(), 'src/agents/ProviderPicker.tsx'), 'utf8');
    expect(source).toContain("event.key === 'ArrowDown'");
    expect(source).toContain('useMenu(');
  });

  it('shows readiness as a named yes/no icon and the current lane as a filled row', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/agents/ProviderPicker.tsx'), 'utf8');
    expect(source).toContain('available ? CircleCheck : CircleX');
    expect(source).toContain("available ? ' is-ok' : ' is-danger'");
    expect(source).toContain('aria-label={status.label}');
    expect(source).not.toContain('slate-menu__check');

    const css = readFileSync(resolve(process.cwd(), 'src/css/agents.css'), 'utf8');
    expect(css).toMatch(/\.agt-provider-picker__card \.slate-menu__item\[aria-pressed="true"\]:not\(\[data-lit\]\) \{ background: var\(--hover\);/);
  });
});
