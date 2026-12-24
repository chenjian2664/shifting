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
import { flushSync } from 'react-dom';
import { assert, button, changeInput, element, runScenarios, settle, textButton, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { NO_CHAT, type ChatAction, type ChatEvent, type ChatMessage, type ChatUpdate } from '@shifting/remote/contracts';
import ChatSettings from '../ChatSettings';
import ChatsPage from '../ChatsPage';
import '../../index.css';

const [DANA, KIM] = [{ id: 1002, login: 'dana-example' }, { id: 1003, login: 'kim-example' }];
const NOON = new Date('2026-12-22T12:00').getTime();
const ID = (last: number) => `0b1c2d3e-1111-4222-8333-${String(last).padStart(12, '0')}`;
const [TALK, GROUP, GENERAL] = [1, 2, 3].map(ID);
const said = (number: number, from: typeof KIM, text: string, more: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id: ID(100 + number), number, change: number, from, text, sentAt: NOON - 60_000, deleted: false, reaches: [], reactions: [], ...more });
const people: ChatEvent = { kind: 'state', privacy: { messages: 'shared', requests: 'anyone', findable: true, receipts: true }, notifications: { direct: true, mentions: true, groups: false, showText: true },
  friends: [{ github: KIM, shared: 3 }], incoming: [], outgoing: [], blocked: [], room: { used: 0, most: 300_000_000 } };
const talk: ChatEvent = { kind: 'conversation', id: TALK, status: 'open', members: [{ github: DANA, read: 2 }, { github: KIM, read: 2 }], unread: 0, mentions: 0, muted: false, pinned: false };
const words: ChatEvent = { kind: 'messages', conversation: TALK, gap: false, messages: [said(1, KIM, 'Is the cap in?'), said(2, DANA, 'Yes, since noon.')] };
const group: ChatEvent = { kind: 'group', id: GROUP, name: 'mirror maintainers', general: GENERAL, muted: false, pinned: false, people: [{ github: DANA, admin: true }, { github: KIM, admin: false }] };
const topic: ChatEvent = { ...talk, id: GENERAL, members: [{ github: DANA, read: 0 }], topic: { group: GROUP, name: 'General', last: 0 } };

const did: ChatAction[] = [];
let hear: (update: ChatUpdate) => void = () => undefined;
let updates = 1;
const tell = async (...events: ChatEvent[]) => { hear({ number: ++updates, events }); await settle(); };
let down: string | null = 'The plugin is still starting.';

const box = () => element<HTMLTextAreaElement>('.chat-pane .agt-compose__input');
const press = (key: string, on: Element = box()) => { flushSync(() => { on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }); };
const type = (text: string) => { flushSync(() => changeInput(box(), text)); };
const pane = () => element('.chat-pane').textContent ?? '';
const list = () => element('.chat-list__scroll').textContent ?? '';
const go = async (hash: string) => { window.location.hash = hash; await settle(); await settle(); };

async function triesAgain(): Promise<void> {
  await until(() => document.querySelector('.slate-state') !== null, 'Main can’t say where chat stands');
  assert(element('.chat-list h1').textContent === 'Chats' && document.querySelector('.chat-list input') !== null, 'The head and the search are there all the same');
  assert(list().includes('Couldn’t load your chats') && list().includes('The plugin is still starting.'), `The list says why it’s empty: ${list()}`);
  const settings = createFixtureRoot();
  flushSync(() => settings.root.render(<ChatSettings />));
  assert(settings.host.textContent === 'ChatCouldn’t load your chatsThe plugin is still starting.Try again', `Its settings say so as well: ${settings.host.textContent}`);
  settings.dispose();
  // A narrow window shows only what's open, so that says it, and nothing says it twice.
  await go(`#/chats/${KIM.id}`);
  assert(pane().includes('Couldn’t load your chats') && !pane().includes('Catching up…') && list() === '', `So does a chat opened now, instead: ${pane()} | ${list()}`);
  await go('#/chats');
  down = null;
  textButton('Try again').click();
  await until(() => list() === 'Loading your chats…', `Asked again, they come: ${list()}`);
  assert(document.querySelector('.chat-none') === null, 'And nothing says that there are none');
}

async function takesWordsEarly(): Promise<void> {
  await go(`#/chats/${KIM.id}`);
  assert(element('.chat-pane h2').textContent === 'Chat' && pane().includes('Catching up…'), `A chat opened now has a plain head: ${pane()}`);
  const early = box();
  assert(document.activeElement === early, 'And a box with the caret');
  type('Yes, and the');
  press('Enter');
  assert(did.length === 0 && early.value === 'Yes, and the' && button('Send').disabled, 'What’s written waits there');
  await tell({ kind: 'link', link: 'connecting' });
  assert(pane().includes('Connecting…'), 'It says what it waits for');
  await tell({ kind: 'link', link: 'connected' }, { kind: 'run' }, people);
  assert(element('.chat-pane h2').textContent === KIM.login && pane().includes('Catching up…') && !pane().includes('No messages'), `Who it is comes first: ${pane()}`);
  assert(box() === early && early.value === 'Yes, and the' && document.activeElement === early && early.selectionStart === early.value.length, 'The box stays, with the words and the caret');
  const search = element<HTMLInputElement>('.chat-list input');
  search.focus();
  await tell(talk, words, group, topic, { kind: 'caughtUp' });
  assert(pane().includes('Is the cap in?') && !pane().includes('Catching up…'), 'Then what was written');
  assert(document.activeElement === search, 'And the caret stays where the user put it');
  early.focus();
  type('Yes, and the docs too.');
  press('Enter');
  await until(() => did.some(action => action.kind === 'send'), 'Now it goes');
  assert(JSON.stringify(did.map(action => 'text' in action && action.text).filter(Boolean)) === '["Yes, and the docs too."]', `As it was written: ${JSON.stringify(did)}`);
}

async function opensAGroupEarly(): Promise<void> {
  // The next connection starts over, and this window opens a group from a notification.
  await tell({ kind: 'link', link: 'off' });
  await tell({ kind: 'link', link: 'connecting' });
  await go(`#/chats/topic/${GENERAL}`);
  assert(element('.chat-pane h2').textContent === 'Group', `A group nothing is known of: ${pane()}`);
  const early = box();
  type('Morning all');
  await tell({ kind: 'link', link: 'connected' }, { kind: 'run' }, people, talk, words, group, topic, { kind: 'caughtUp' });
  assert(element('.chat-pane h2').textContent === 'mirror maintainers' && box() === early && early.value === 'Morning all', `It is there, and so are the words: ${pane()}`);
  await go(`#/chats/${KIM.id}`);
  await go(`#/chats/topic/${GENERAL}`);
  await until(() => document.activeElement === box() && box().value === 'Morning all' && box().selectionStart === 'Morning all'.length, 'Back in it, the caret is after them');
  type('');
  await go('#/chats/memo');
  assert(pane() === 'Your memo isn’t on this server.', `Known to be missing, it says so: ${pane()}`);
  await go('#/chats');
  await tell({ kind: 'run' });
  assert(pane() === 'Pick a chat', `A connection that starts over changes nothing here: ${pane()}`);
  await tell(people, talk, words, group, topic, { kind: 'caughtUp' });
}

export async function run(): Promise<{ name: string; error?: string }[]> {
  Date.now = () => NOON;
  document.hasFocus = () => true;
  window.localStorage.removeItem('shifting.chat-drafts');
  const bridge: Record<string, unknown> = {
    getChat: async () => { if (down !== null) throw new Error(down); return { number: updates, state: NO_CHAT }; },
    onChat: (callback: typeof hear) => { hear = callback; return () => undefined; },
    chat: async (action: ChatAction) => { did.push(action); },
    getRemoteServer: async () => ({ state: 'connected', host: 'chat.example.com', email: 'dana@example.com', hasChat: true, admin: false, account: { admin: false, github: DANA } }),
    signInServer: null, takeRemoteInvite: async () => null, onRemoteInvite: () => () => undefined, getWebDownloads: async () => [], getGitHubUserProfile: async () => null, listWorkspaces: async () => [], searchComposerItems: async () => [],
  };
  Object.assign(window, { bridge: new Proxy(bridge, { get: (known, name) => name in known ? known[name as string]
    : String(name).startsWith('on') ? () => () => undefined : async () => { throw new Error(`No ${String(name)}`); } }) });
  window.location.hash = '#/chats';
  const { host, root } = createFixtureRoot('main');
  host.style.cssText = 'position:fixed;inset:0;display:block';
  flushSync(() => root.render(<ChatsPage />));
  return runScenarios([
    ['Chats is there at once, and says when it can’t be read', triesAgain],
    ['A chat opened early takes what’s written', takesWordsEarly],
    ['So does a group', opensAGroupEarly],
  ]);
}
