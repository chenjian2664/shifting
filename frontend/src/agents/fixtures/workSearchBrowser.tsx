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
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { assert, button, changeInput, element, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { Bridge } from '../../types';
import { ConversationComposer } from '../AgentConversation';
import '../../index.css';

const nothing = () => {};

/** The message box of a task whose turn is `running`, with what it holds and what was sent. */
function mount({ searchIn = 'workspace' as string | null, running = false } = {}) {
  const searched: string[] = [], done: string[] = [];
  let held = '';
  window.bridge = {
    getVoiceSettings: async () => ({ enabled: false, spoken: null, written: null }), onVoiceChanged: () => () => {},
    searchComposerItems: async (kind: string, query: string, workspace?: string) => {
      searched.push(`${kind} ${query} ${workspace}`);
      return [{ ref: 'jira:cloud:10042', title: 'Expire snapshots', number: 'ICE-7', where: 'ICE', at: '2026-12-01T00:00:00Z' }];
    },
  } as unknown as Bridge;
  function Box() {
    const [value, setValue] = useState('');
    held = value;
    const act = (what: string) => () => { done.push(`${what}: ${value}`); setValue(''); };
    return <ConversationComposer value={value} onChange={setValue} onSend={act('send')} onStop={nothing} onSteer={act('steer')} onQueue={act('queue')} running={running} sending={false} disabled={false} sendEnabled={value.trim() !== ''}
      steerEnabled queueEnabled models={[]} model={null} connection="open" mentions searchIn={searchIn ?? undefined} attachEnabled onAttach={() => { done.push('attach'); }} />;
  }
  const { host, root, dispose } = createFixtureRoot();
  host.style.cssText = 'width: 700px; padding-top: 400px';
  flushSync(() => root.render(<Box />));
  const box = element<HTMLTextAreaElement>('textarea[aria-label="Message the agent"]', host);
  return {
    host, box, searched, done, dispose, held: () => held,
    type: async (words: string, caret = words.length) => {
      box.focus();
      changeInput(box, words);
      box.setSelectionRange(caret, caret);
      box.dispatchEvent(new Event('select', { bubbles: true }));
      await settle();
    },
    key: async (key: string) => { box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await settle(); },
    listed: () => until(() => host.querySelector('.agt-mentions [role="option"]') !== null, 'What is stored is listed'),
  };
}

async function each(how: Parameters<typeof mount>[0], test: (view: ReturnType<typeof mount>) => Promise<void>) {
  const view = mount(how);
  try { await settle(); await test(view); }
  finally { view.dispose(); }
}

export async function run() {
  return runScenarios([
    ['a ticket is picked for a message to a task, and goes along as what its agent can open', () => each({}, async ({ box, type, key, listed, searched, done, held, host }) => {
      await type('Is it jira:exp');
      await listed();
      assert(searched.at(-1) === 'JIRA exp workspace', `Its own repository: ${searched.join()}`);
      await key('Enter');
      assert(box.value === 'Is it Expire snapshots ICE-7 ' && done.length === 0, `Return picks it and sends nothing: ${box.value}`);
      assert(host.querySelector('.agt-compose__reference')?.textContent === 'Expire snapshots ICE-7', 'It stands out');
      assert(held() === 'Is it [Expire snapshots ICE-7](jira:cloud:10042) ', `The draft keeps where it leads: ${held()}`);
      await key('Enter');
      assert(done.join() === 'send: Is it [Expire snapshots ICE-7](jira:cloud:10042) ' && held() === '', `Sent: ${done.join()}`);
    })],
    ['@ci after a picked thing takes the place of its own letters alone', () => each({}, async ({ box, type, key, listed, held }) => {
      await type('jira:exp');
      await listed();
      await key('Enter');
      await type(`${box.value}then @c`);
      await until(() => box.getAttribute('aria-activedescendant') !== null, 'The commands are offered');
      await key('Enter');
      assert(box.value === 'Expire snapshots ICE-7 then @ci ' && held() === '[Expire snapshots ICE-7](jira:cloud:10042) then @ci ', `Both stand: ${box.value} ${held()}`);
    })],
    ['it goes along with a steer, and Escape closes the list and stops nothing', () => each({ running: true }, async ({ box, type, key, listed, done, host }) => {
      await type('jira:exp');
      await listed();
      await key('Escape');
      assert(host.querySelector('.agt-mentions') === null && box.value === 'jira:exp', 'The words stay');
      await type('jira:expi');
      await listed();
      element<HTMLButtonElement>('.agt-mentions [role="option"]', host).click();
      await settle();
      button('Steer', host).click();
      await settle();
      assert(done.join() === 'steer: [Expire snapshots ICE-7](jira:cloud:10042) ', `Steered: ${done.join()}`);
    })],
    ['the plus has files first and then the kinds of work, and one that searches nothing takes files at once', async () => {
      await each({}, async ({ host, done }) => {
        button('Add files or work', host).click();
        await until(() => host.querySelector('.agt-add-card') !== null, 'The menu opens');
        const rows = [...host.querySelectorAll<HTMLButtonElement>('.agt-add-card [role="menuitem"]')];
        assert(rows.map(row => row.querySelector('.slate-menu__label')?.textContent).join() === 'Add files or photos,Pull requests,Issues,Jira tickets,Work items', 'What it adds');
        rows[0].click();
        assert(done.join() === 'attach', 'Files');
      });
      await each({ searchIn: null }, async ({ host, type, searched, done }) => {
        await type('jira:exp');
        await new Promise(resolve => setTimeout(resolve, 250));
        assert(searched.length === 0 && host.querySelector('.agt-mentions') === null, 'Nothing is listed where the agent could not open it');
        button('Add files or photos', host).click();
        assert(done.join() === 'attach', 'Files at once');
      });
    }],
  ]);
}
