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
import { assert, button, changeInput, controlTimers, element, runScenarios, settle, textButton, until } from '../../fixtures/harness';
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
const people = { kind: 'state', privacy: { messages: 'shared', requests: 'anyone', findable: true, receipts: true }, notifications: { direct: true, mentions: true, groups: false, showText: true },
  friends: [{ github: KIM, shared: 3 }], incoming: [], outgoing: [], blocked: [], room: { used: 0, most: 300_000_000 } } satisfies ChatEvent;
const talk = { kind: 'conversation', id: TALK, status: 'open', members: [{ github: DANA, read: 2 }, { github: KIM, read: 2 }], unread: 0, mentions: 0, muted: false, pinned: false } satisfies ChatEvent;
const words = { kind: 'messages', conversation: TALK, gap: false, messages: [said(1, KIM, 'Is the cap in?'), said(2, DANA, 'Yes, since noon.')] } satisfies ChatEvent;
const group: ChatEvent = { kind: 'group', id: GROUP, name: 'mirror maintainers', general: GENERAL, muted: false, pinned: false, people: [{ github: DANA, admin: true }, { github: KIM, admin: false }] };
const topic = { ...talk, id: GENERAL, members: [{ github: DANA, read: 0 }], topic: { group: GROUP, name: 'General', last: 0 } } satisfies ChatEvent;

const did: ChatAction[] = [];
const discarded: string[] = [];
let hear: (update: ChatUpdate) => void = () => undefined;
let updates = 1;
const tell = async (...events: ChatEvent[]) => { hear({ number: ++updates, events }); await settle(); };
/** What the server says of the next thing asked for. */
let answer: Promise<void> = Promise.resolve();
let down: string | null = 'The plugin is still starting.';

const box = () => element<HTMLTextAreaElement>('.chat-pane .agt-compose__input');
const press = (key: string, on: Element = box()) => { flushSync(() => { on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }); };
const type = (text: string) => { flushSync(() => changeInput(box(), text)); };
const pane = () => element('.chat-pane').textContent ?? '';
const list = () => element('.chat-list__scroll').textContent ?? '';
const go = async (hash: string) => { window.location.hash = hash; await settle(); await settle(); };
const row = (number: number) => element(`[id="${ID(100 + number)}"]`);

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
  assert(box().value === '', 'Legacy drafts without an owner are never restored');
  type('Yes, and the');
  press('Enter');
  assert(did.length === 0 && early.value === 'Yes, and the' && button('Send').disabled, 'What’s written waits there');
  await tell({ kind: 'link', link: 'connecting' });
  assert(pane().includes('Connecting…'), 'It says what it waits for');
  await tell({ kind: 'membership', id: 'dana' }, { kind: 'link', link: 'connected' }, { kind: 'run' }, people);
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
  await tell({ kind: 'membership', id: 'dana' }, { kind: 'link', link: 'connected' }, { kind: 'run' }, people, talk, words, group, topic, { kind: 'caughtUp' });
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

async function isolatesDrafts(): Promise<void> {
  const sends = () => did.filter(action => action.kind === 'send').length;
  const before = sends();
  await go(`#/chats/${KIM.id}`);
  type('Private draft');
  const picked = new DataTransfer();
  picked.items.add(new File(['private'], 'private.txt'));
  const canvas = new OffscreenCanvas(4, 4);
  canvas.getContext('2d')?.fillRect(0, 0, 4, 4);
  picked.items.add(new File([await canvas.convertToBlob()], 'private.png'));
  box().dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: picked }));
  await until(() => document.querySelector('.agt-draft[title="private.txt"]') !== null && document.querySelector('.agt-draft img') !== null, 'Both files staged');
  const preview = element<HTMLImageElement>('.agt-draft img').src;
  assert(preview.startsWith('blob:'), 'Staged picture has a local preview');
  const switchTo = async (id: string, early = '') => {
    await tell({ kind: 'link', link: 'off' }, { kind: 'link', link: 'connecting' });
    assert(box().value === '', 'No draft while the account is unknown');
    if (early) type(early);
    const other = id === 'other';
    const me = other ? { id: 1310, login: 'other-example' } : DANA;
    await tell({ kind: 'membership', id }, { kind: 'link', link: 'connected' }, { kind: 'run' }, people,
      { ...talk, id: other ? ID(33) : TALK, members: [{ github: me, read: 2 }, talk.members[1]] },
      ...(id === 'dana' ? [words, group, topic] : []), { kind: 'caughtUp' });
    assert(document.querySelector('.agt-draft') === null, 'Staged files were released on sign-out');
  };
  await switchTo('other');
  assert(await fetch(preview).then(() => false, () => true), 'The old preview URL was revoked');
  assert(box().value === '', 'The same recipient has no draft for someone else');
  type('Another account');
  await switchTo('different-server');
  assert(box().value === '', 'Nor on a different server');
  await switchTo('dana');
  assert(box().value === 'Private draft' && sends() === before, 'Only the owner recovers the draft without sending');
  await switchTo('dana', 'While connecting');
  assert(box().value === 'Private draft\n\nWhile connecting', 'Typing while reconnecting keeps the saved draft too');
  type('');
}

async function givesBackWhatDidNotLeave(): Promise<void> {
  await go(`#/chats/${KIM.id}`);
  const server = Promise.withResolvers<void>();
  answer = server.promise;
  type('Is it back?');
  press('Enter');
  await settle();
  assert(box().value === '', 'The box is free for the next words');
  type('Or only here?');
  server.reject(new Error('Chat isn’t running.'));
  await until(() => document.querySelector('.chat-foot .chat-error')?.textContent === 'Chat isn’t running.', 'It couldn’t leave');
  assert(box().value === 'Is it back?\n\nOr only here?', `Both are in the box: ${JSON.stringify(box().value)}`);
  const again = Promise.withResolvers<void>();
  answer = again.promise;
  press('Enter');
  await settle();
  again.reject(new Error('Chat isn’t running.'));
  for (let turn = 0; turn < 100 && box().value === ''; turn++) await null;
  type(`${box().value}!`);
  await settle();
  assert(box().value === 'Is it back?\n\nOr only here?!', `A letter typed in the moment they come back takes nothing away: ${JSON.stringify(box().value)}`);
  type('');
  answer = Promise.resolve();
}

async function keepsAnEdit(): Promise<void> {
  await go(`#/chats/${KIM.id}`);
  type('Also, ');
  const edit = async (number: number) => {
    row(number).querySelector<HTMLButtonElement>('[aria-label="More"]')?.click();
    await until(() => document.querySelector('.work-menu') !== null, 'Its menu opens');
    [...document.querySelectorAll<HTMLElement>('.work-menu [role="menuitem"]')].find(item => item.textContent === 'Edit')?.click();
    await settle();
  };
  await edit(2);
  assert(box().value === 'Yes, since noon.' && document.activeElement === box(), `Its words are in the box: ${box().value}`);
  let server = Promise.withResolvers<void>();
  answer = server.promise;
  type('Yes, since eleven.');
  press('Enter');
  await until(() => element('.chat-quote--composer').textContent?.startsWith('Saving…') === true, 'It says that it saves them');
  assert(box().value === 'Yes, since eleven.' && box().readOnly && document.activeElement === box(),
    `The editor stays until they’re saved: ${element('.chat-quote--composer').textContent}`);
  press('Enter');
  assert(did.filter(action => action.kind === 'edit').length === 1, 'A second Enter does nothing');
  server.reject(new Error('The server didn’t save your change.'));
  await until(() => document.querySelector('.chat-foot .chat-error')?.textContent === 'The server didn’t save your change.', 'They couldn’t be');
  assert(box().value === 'Yes, since eleven.' && !box().readOnly && document.activeElement === box(), 'So they’re still there, with the caret');
  await tell({ kind: 'link', link: 'connecting' });
  await tell({ kind: 'link', link: 'connected' });
  assert(document.querySelector('.chat-foot .chat-error') === null && box().value === 'Yes, since eleven.', 'Back from a break in the connection, nothing says any more that it can’t be done');

  server = Promise.withResolvers<void>();
  answer = server.promise;
  press('Enter');
  press('Escape');
  assert(box().value === 'Also, ', 'You can leave it, and go on with what you wrote');
  server.reject(new Error('The server didn’t save your change.'));
  await settle();
  await edit(2);
  assert(box().value === 'Yes, since eleven.', `The words of the edit are kept: ${box().value}`);

  server = Promise.withResolvers<void>();
  answer = server.promise;
  press('Enter');
  await tell({ kind: 'messages', conversation: TALK, gap: false, messages: [said(2, DANA, 'Yes, since eleven.', { change: 3, editedAt: NOON })] });
  server.resolve();
  await until(() => document.querySelector('.chat-quote--composer') === null, 'Saved, the editor closes');
  assert(row(2).textContent?.includes('Yes, since eleven.') === true && box().value === 'Also, ' && document.activeElement === box(), 'And the caret is back in the words before it');
  await edit(2);
  type('Yes, since ten.');
  press('Escape');
  await edit(2);
  assert(box().value === 'Yes, since eleven.', 'An edit you leave is gone');
  press('Escape');
  answer = Promise.resolve();
}

async function keepsAQuestionUntilItIsDone(): Promise<void> {
  await go(`#/chats/${KIM.id}`);
  const question = () => document.querySelector<HTMLDialogElement>('dialog:modal');
  let server = Promise.withResolvers<void>();
  answer = server.promise;
  row(2).querySelector<HTMLButtonElement>('[aria-label="More"]')?.click();
  await until(() => document.querySelector('.work-menu') !== null, 'Its menu opens');
  [...document.querySelectorAll<HTMLElement>('.work-menu [role="menuitem"]')].find(item => item.textContent === 'Delete')?.click();
  await until(() => question()?.textContent?.includes('Delete this message?') === true, 'It asks first');
  textButton('Delete', question() ?? document).click();
  await settle();
  assert(question()?.ariaBusy === 'true', 'The question stays while the message is on its way out');
  server.reject(new Error('Chat isn’t connected now.'));
  await until(() => question()?.querySelector('[role="alert"]')?.textContent === 'Chat isn’t connected now.', 'and says there why it could not go');
  assert(document.querySelector('.chat-foot .chat-error') === null, 'and nowhere else');
  server = Promise.withResolvers<void>();
  answer = server.promise;
  textButton('Delete', question() ?? document).click();
  server.resolve();
  await until(() => question() === null, 'Once it is done, it closes');
  assert(did.filter(action => action.kind === 'delete').length === 2, 'Each press asked once');
  answer = Promise.resolve();
}

async function takesADiscardBack(): Promise<void> {
  const timers = controlTimers(5000);
  const status = () => row(9).querySelector('.slate-msg-status')?.textContent ?? null;
  const unsent = async (id: string) => { await tell({ kind: 'sending', message: { id, conversation: TALK, text: 'One more thing', sentAt: NOON } }, { kind: 'unsent', id }); };
  try {
    await unsent(ID(109));
    assert(status() === 'Not sent.Try againDiscard', `It didn’t go: ${status()}`);
    textButton('Discard').focus();
    textButton('Discard').click();
    await settle();
    assert(status() === 'DiscardedUndo' && document.activeElement === textButton('Undo'), `Discarded, it can be taken back: ${status()}`);
    textButton('Undo').click();
    await settle();
    assert(status() === 'Not sent.Try againDiscard' && document.activeElement === textButton('Discard') && timers.tick() === 0, 'Undo does, and the keyboard is where it was');
    textButton('Discard').click();
    await settle();
    await go('#/chats/requests');
    await go(`#/chats/${KIM.id}`);
    assert(status() === 'DiscardedUndo' && document.activeElement !== textButton('Undo'), 'Back in the chat, it takes no key from the box');
    await go('#/chats/requests');
    assert(discarded.length === 0 && timers.tick() === 1, 'Its five seconds pass');
    await until(() => discarded.join() === ID(109), 'It goes, wherever the window is by then');
  }
  finally { timers.restore(); }
}

/** A server that keeps chat for three months says so where a chat starts, and in a chat whose messages are gone. */
async function saysHowLongChatIsKept(): Promise<void> {
  const start = () => document.querySelector('.chat-pane .chat-log__start')?.textContent ?? '';
  await go(`#/chats/${KIM.id}`);
  assert(start() === '', `Kept for good, there is nothing to say: ${start()}`);
  const [LEE, NEW, OLD, MEMO] = [{ id: 1005, login: 'lee-example' }, ID(4), ID(5), ID(6)];
  const kept: ChatEvent = { ...people, chatDays: 90, memo: { conversation: MEMO, github: DANA } };
  const withLee: ChatEvent = { ...talk, id: ID(7), members: [{ github: DANA, read: 9 }, { github: LEE, read: 9 }] };
  const about = (id: string, name: string, last: number): ChatEvent => ({ ...topic, id, topic: { group: GROUP, name, last } });
  await tell({ kind: 'link', link: 'off' }, { kind: 'link', link: 'connected' }, { kind: 'run' }, kept, talk, { ...words, gap: true }, withLee, group, about(GENERAL, 'General', 3), about(NEW, 'Release 1.8', 0), about(OLD, 'Release 1.7', 12),
    { ...talk, id: MEMO, members: [{ github: DANA, read: 1 }] }, { kind: 'messages', conversation: MEMO, gap: true, messages: [said(3, DANA, 'Buy milk')] }, { kind: 'caughtUp' });
  assert(start() === 'Messages are deleted after 3 months, unless they’re pinned.', `A chat says so where it starts: ${start()}`);
  assert(list().includes('No messages in the last 3 months') && list().indexOf(LEE.login) > list().indexOf(KIM.login), `The list knows an emptied chat, and puts it after the others: ${list()}`);
  await go(`#/chats/${LEE.id}`);
  assert(start() === 'No messages in the last 3 months.', `So does the chat itself: ${start()}`);
  await go(`#/chats/topic/${OLD}`);
  assert(start() === 'No messages in the last 3 months.', `And an old topic: ${start()}`);
  await go(`#/chats/topic/${NEW}`);
  assert(start() === 'No messages about this yet.', `A new one is only new: ${start()}`);
  await go('#/chats/memo');
  assert(pane().includes('Buy milk') && start() === '', `Your memo stays, so it says nothing: ${start()}`);
  // It waits for the first message there is: of a long chat the newest come first, and are drawn first.
  const long = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => said(from + index, LEE, `Word ${from + index}.`));
  await tell({ kind: 'messages', conversation: ID(7), gap: true, messages: long(20, 119) });
  await go(`#/chats/${LEE.id}`);
  assert(pane().includes('Word 20.') && start() === '', `Older ones aren’t here yet: ${start()}`);
  await tell({ kind: 'messages', conversation: ID(7), gap: false, before: 20, messages: long(5, 19) });
  assert(!pane().includes('Word 5.') && start() === '', `They are, but not on screen: ${start()}`);
  element('.chat-log').scrollTop = -1_000_000;
  await until(() => pane().includes('Word 5.') && start() === 'Messages are deleted after 3 months, unless they’re pinned.', 'Up there, it stands above the first');
  const settings = createFixtureRoot();
  flushSync(() => settings.root.render(<ChatSettings />));
  assert(settings.host.querySelector('.setw-footnote')?.textContent === 'Only members of this server can reach you. It keeps your messages for 3 months, so a new device shows them all, and whoever runs it can read them. What’s pinned stays, and so does your memo.',
    `Its settings say what stays: ${settings.host.querySelector('.setw-footnote')?.textContent}`);
  settings.dispose();
}

export async function run(): Promise<{ name: string; error?: string }[]> {
  Date.now = () => NOON;
  document.hasFocus = () => true;
  window.localStorage.setItem('shifting.chat-drafts', JSON.stringify([[String(KIM.id), 'Unowned legacy draft']]));
  const bridge: Record<string, unknown> = {
    getChat: async () => { if (down !== null) throw new Error(down); return { number: updates, state: NO_CHAT }; },
    onChat: (callback: typeof hear) => { hear = callback; return () => undefined; },
    chat: async (action: ChatAction) => { did.push(action); await answer; },
    discardChatMessage: async (id: string) => { discarded.push(id); await tell({ kind: 'discard', id }); },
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
    ['Drafts and staged files stay with their account', isolatesDrafts],
    ['A message that didn’t leave comes back above the next one', givesBackWhatDidNotLeave],
    ['An edit stays open until it’s saved', keepsAnEdit],
    ['A question stays until what it asks is done', keepsAQuestionUntilItIsDone],
    ['A discarded message can be taken back', takesADiscardBack],
    ['How long chat is kept is said where it matters', saysHowLongChatIsKept],
  ]);
}
