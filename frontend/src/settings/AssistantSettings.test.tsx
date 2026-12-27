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
import { AssistantSwitch } from './AssistantSettings';

const agent = vi.hoisted(() => ({ settings: {} as object | null, loading: false, development: false, refresh: async () => {} }));
vi.mock('../agents/availability', () => ({ useAgentAvailability: () => agent }));

const card = (on: boolean) => renderToStaticMarkup(<AssistantSwitch on={on} onChange={() => {}} />);

describe('The Assistant’s switch', () => {
  it('turns on only with a usable Development agent, and always turns off', () => {
    agent.development = false;
    expect(card(false)).toContain('disabled=""');
    expect(card(false)).toContain('Models</a>');
    expect(card(true)).not.toContain('disabled=""');
    agent.development = true;
    expect(card(false)).not.toContain('disabled=""');
    expect(card(false)).not.toContain('Models</a>');
  });

  it('asks for no model before the agents were read, and says when they could not be', () => {
    Object.assign(agent, { settings: null, loading: true, development: false });
    expect(card(false)).not.toMatch(/Models<\/a>|Couldn’t load/);
    agent.loading = false;
    expect(card(false)).toContain('Couldn’t load your agents');
    expect(card(false)).not.toContain('Models</a>');
    expect(card(true)).not.toContain('Couldn’t load');
    agent.settings = {};
  });
});
