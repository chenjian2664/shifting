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
import type { ModelProviderDto, SetupStep } from '../types';
import { keptOn } from '../clientWindow';
import { providerRemedy } from '../settings/model';

export const SETUP_CHANGED = 'shifting:setup-changed';
export const OPEN_SETUP = 'shifting:open-setup';
export type SetupPage = Exclude<SetupStep, 'COMPLETE'>;
export const SETUP_STEPS: { id: SetupPage; label: string; title: string; description: string }[] = [
  { id: 'GITHUB', label: 'Code', title: 'Connect GitHub or GitLab', description: 'Your pull requests, reviews and issues come from there. Nothing is posted there without your say.' },
  { id: 'REPOSITORIES', label: 'Repositories', title: 'Choose your repositories', description: `Shifting follows their pull requests, and agents work in a copy of each on ${keptOn()}.` },
  { id: 'AGENT', label: 'Agent', title: 'Connect an agent', description: `It writes code and reviews on ${keptOn()}, with the plan you already have. One is enough.` },
  { id: 'AUTOMATION', label: 'Automation', title: 'What Shifting does for you', description: 'It uses your agent’s plan. You can change all of it in Settings.' },
  { id: 'CONNECTIONS', label: 'Connections', title: 'Bring in the rest of your work', description: 'All optional. You find them again in Settings.' },
  // Its page has a title for each thing it asks.
  { id: 'CHAT', label: 'Chat', title: '', description: '' },
];

/** Version diagnostics carry the release's configured minimum; do not maintain another version here. */
export function setupCommand(provider: ModelProviderDto): string | null {
  if (provider.readiness === 'UNSUPPORTED') {
    return provider.diagnostic.match(/npm install --global @openai\/codex@[\w.+-]+/)?.[0]
      ?? (provider.diagnostic.includes('claude update') ? 'claude update' : null);
  }
  // The row's Install button runs this one.
  if (provider.id === 'antigravity' && provider.readiness === 'CLI_MISSING') return null;
  return providerRemedy(provider.readiness, provider.id).command;
}
