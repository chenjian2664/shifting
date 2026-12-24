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
import { describe, expect, it } from 'vitest';
import { CLOSED_TICKET, LONG_START, PAGE, TURN_START } from '../fixtures/workRefs';
import type { TurnStartDto } from '../types';
import StartedWith from './StartedWith';

const NOTHING: TurnStartDto = { from: [], links: [], more: 0, earlier: [], unread: [], again: false };
const html = (start: Partial<TurnStartDto>) => renderToStaticMarkup(<StartedWith start={{ ...NOTHING, ...start }} repository="owner/repo" />);
const words = (start: Partial<TurnStartDto>) => html(start).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('StartedWith', () => {
  it('names what the agent got, how much more there is and what could not be read', () => {
    expect(words(TURN_START)).toBe('Context Upload limits DEMO-7 #31 #12 Why do uploads fail? +81 DEMO-9 not read');
    expect(html(TURN_START)).toContain('title="81 more links" aria-label="81 more links">+81</button>');
    expect(html(TURN_START)).toContain('title="DEMO-9 was not read: Jira sign-in ended"');
    // Closed, it draws none of the list.
    expect(html(TURN_START)).not.toContain('started-with__row');
  });

  it('counts several that could not be read, and says why in the tooltip', () => {
    expect(words(LONG_START)).toMatch(/\+409 3 not read$/);
    expect(html(LONG_START)).toContain('title="DEMO-9 was not read: Jira sign-in ended\nDEMO-11 was not read: Jira sign-in ended\nintranet.demo.example/limits was not read: private, ask the user to name it"');
  });

  it('is not drawn when it says nothing, or nothing new', () => {
    expect([html({}), html({ from: [PAGE], again: true })]).toEqual(['', '']);
    expect([words({ more: 3 }), words({ from: [PAGE], unread: [CLOSED_TICKET], again: true }), words({ unread: [CLOSED_TICKET] })])
      .toEqual(['Context +3', 'Context Upload limits DEMO-9 not read', 'Context DEMO-9 not read']);
    expect(html({ more: 3 })).toContain('title="3 links"');
  });
});
