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
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { assert, button, changeInput, element, settle, textButton, until } from '../../fixtures/harness';
import { applyChat, NO_CHAT, type ChatAction, type ChatConversation, type ChatEvent, type ChatFile, type ChatMessage, type ChatPeople, type ChatState, type ChatUpdate } from '@shifting/remote/contracts';
import { prDetail } from '../../pulls/fixtures/pullRequest';
import ChatsPage from '../ChatsPage';
import '../../index.css';

const [DANA, KENJI, ANA, LEO, SAM] = ['dana-lee', 'kenji-mori', 'ana-silva', 'leo-brandt', 'sam-reyes'].map((login, index) => ({ id: 1002 + index, login }));
const at = (day: number, time: string) => new Date(`2026-12-${day}T${time}`).getTime();
const NOON = at(22, '11:21');
const ID = (last: number) => `0b1c2d3e-1111-4222-8333-${String(last).padStart(12, '0')}`;
const [MEMO, TALK] = [1, 2].map(ID);

let ids = 200;
const file = (name: string, size: number, more: Partial<ChatFile> = {}): ChatFile => ({ id: ID(++ids), name, size, ...more });
const picture = (name: string, width: number, height: number) => file(name, 412_000, { picture: { width, height } });
const [CHECKLIST, HEAP] = [file('checklist-1.8.md', 2_100, { words: { start: '- [x] Cut release 1.8\n- [x] Docs for retries\n- [ ] Tell the mirrors about the cap\n- [ ] Close the old issues\n- [ ] Post the numbers\n- [ ] Thank everyone', lines: 12 } }), file('staging-heap.zip', 19_200_000)];
const SHOTS = [picture('latency.png', 2400, 1500), picture('terminal.png', 2160, 1380), picture('bench.png', 2160, 1380)];
const note = (number: number, when: number, text: string, files?: ChatFile[], more: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id: ID(100 + number), number, change: number, from: DANA, text, ...(files === undefined ? {} : { files }), sentAt: when, deleted: false, reaches: [], reactions: [], ...more });
const NOTES = [note(51, at(21, '16:48'), 'From the retry meeting. The left half is what we ship, the right half waits for 1.9.', [picture('whiteboard.jpg', 1800, 1350)]),
  note(52, at(21, '17:35'), 'Where the slow mirror shows up:\n```\ndocker compose logs mirror --since 10m | grep 503\n```'), note(53, at(21, '17:40'), '', undefined, { deleted: true }),
  note(54, at(22, '08:50'), 'Read before the release: https://github.com/harbor/mirror/pull/491'), note(55, at(22, '10:12'), 'Before and after the cap, for the release post.', SHOTS), note(56, at(22, '10:40'), '', [CHECKLIST]),
  note(57, at(22, '10:58'), '', [HEAP]), note(58, at(22, '11:20'), 'What to say on Thursday: start with the mirror that answered “come back tomorrow”.')];
const OLD = [note(1, at(14, '09:00'), 'The Mac mini’s fan is loud when it builds. Clean it.'), note(2, at(14, '09:30'), '', undefined, { sealed: 'AWMNzSlmxDNm' })];
const chat = (id: string, messages: ChatMessage[], more: Partial<ChatConversation>): ChatConversation => ({ id, status: 'open', members: [{ github: DANA, read: 99 }], unread: 0, mentions: 0, muted: false, pinned: false, pins: [],
  messages, whole: true, loading: false, past: null, threads: {}, latest: messages.at(-1)?.number ?? 0, change: 0, heard: 0, listed: true, ...more });
const PEOPLE: ChatPeople = { privacy: { messages: 'shared', requests: 'anyone', findable: true, receipts: true, cover: true }, notifications: { direct: true, mentions: true, groups: false, showText: false },
  friends: [KENJI, ANA].map(github => ({ github, shared: 3 })), incoming: [SAM, LEO].map((github, index) => ({ id: ID(50 + index), person: { github, shared: 1 }, askedAt: NOON })), outgoing: [], blocked: [],
  room: { used: 75_000_000, most: 300_000_000 }, memo: { conversation: MEMO, github: DANA } };
const DEVICES: ChatState['memoDevices'] = [{ name: 'Studio Mac', kind: 'mac', thisDevice: true, hasKeys: true }, { name: 'Riley’s iPhone', kind: 'phone', thisDevice: false, hasKeys: true }];
let state: ChatState = { ...NO_CHAT, link: 'connected', people: PEOPLE, memoDevices: DEVICES, conversations: Object.fromEntries([chat(MEMO, NOTES, { memo: true, whole: false, members: [{ github: DANA }] }),
  chat(TALK, [{ ...note(1, at(22, '10:06'), 'Send the log too, please. I want to see the waits.'), id: ID(90), from: KENJI }], { members: [{ github: DANA, read: 1 }, { github: KENJI, read: 1 }] })].map(each => [each.id, each])) };

const did: ChatAction[] = [];
const given: string[] = [];
let hear: (update: ChatUpdate) => void = () => undefined;
let updates = 1;
const tell = async (...events: ChatEvent[]) => { state = events.reduce(applyChat, state); hear({ number: ++updates, events }); await settle(); };
const last = <K extends ChatAction['kind']>(kind: K) => did.findLast(action => action.kind === kind) as (ChatAction & { kind: K }) | undefined;
const texts = (selector: string, within: ParentNode = document) => [...within.querySelectorAll(selector)].map(each => each.textContent ?? '');
const same = (found: unknown, expected: unknown, what: string) => assert(JSON.stringify(found) === JSON.stringify(expected), `${what}: ${JSON.stringify(found)}`);
const click = async (target: HTMLElement) => { flushSync(() => target.click()); await settle(); };
const go = async (hash: string) => { window.location.hash = hash; await settle(); await settle(); };
const row = ({ id }: Pick<ChatMessage, 'id'>) => element(`[id="${id}"]`);
const press = async (key: string) => { flushSync(() => { document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }); await settle(); };
const field = () => element<HTMLTextAreaElement>('.chat-pane .agt-compose__input');
const carrying = (files: File[], text = '') => { const all = new DataTransfer(); for (const one of files) all.items.add(one); if (text !== '') all.setData('text/plain', text); return all; };
const drag = async (type: string, on: string, dataTransfer: DataTransfer) => { flushSync(() => { element(on).dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer })); }); await settle(); };
const news = (...messages: ChatMessage[]): ChatEvent => ({ kind: 'messages', conversation: MEMO, gap: false, messages });

export async function run(): Promise<{ passed: true }> {
  Date.now = () => NOON;
  document.hasFocus = () => true;
  const detail = prDetail({ repo: 'harbor/mirror', number: 491, title: 'Document mirror timeouts and retries', author: 'kenji-mori', draft: true, baseRef: 'main', headRef: 'docs-retries', additions: 86, deletions: 12, changedFiles: 3, checkRuns: [] });
  const bridge: Record<string, unknown> = {
    getChat: async () => ({ number: 1, state }), onChat: (callback: typeof hear) => { hear = callback; return () => undefined; }, chat: async (action: ChatAction) => { did.push(action); },
    giveChatFile: async (id: string) => { given.push(id); }, getWebDownloads: async () => [],
    getRemoteServer: async () => ({ state: 'connected', host: 'chat.example.com', email: 'dana@example.com', hasChat: true, admin: false, account: { admin: false, github: DANA } }),
    fetchPullRequestDetailByRef: async () => detail, refreshPullRequestDetailByRef: async () => ({ full: true, detail, status: null }),
    fetchGitHubIssuePreview: async () => ({ title: detail.title, body: '', author: 'kenji-mori', labels: [], updatedAt: '2026-12-22T09:20:00', state: 'open', pullRequest: true, htmlUrl: '', authorAvatarUrl: '' }),
    listWorkspaces: async () => [], searchComposerItems: async () => [], openInAppBrowser: async () => undefined, getGitHubUserProfile: async () => null,
  };
  Object.assign(window, { bridge: new Proxy(bridge, { get: (known, name) => name in known ? known[name as string]
    : String(name).startsWith('on') ? () => () => undefined : async () => { throw new Error(`No ${String(name)}`); } }) });
  window.location.hash = '#/chats/memo';
  const { host, root } = createFixtureRoot('main');
  host.style.cssText = 'position:fixed;inset:0;display:block';
  flushSync(() => root.render(<ChatsPage />));
  await until(() => document.querySelectorAll('.chat-memo .slate-msg').length === 7 && document.querySelector('.chat-embed:not(:empty)') !== null, 'The notes, but for one that’s deleted');

  same([texts('.chat-memo .slate-msg-divider'), texts('.chat-memo .slate-msg-gutter-time')], [['Yesterday', 'Today'], ['4:48 PM', '5:35 PM', '8:50 AM', '10:12 AM', '10:40 AM', '10:58 AM', '11:20 AM']], 'Each under its day, beside its time');
  assert(document.querySelector('.chat-memo .chat-bubble, .chat-memo .slate-msg-author, .chat-memo .is-mine, .slate-msg-divider[data-tone="new"]') === null, 'No bubbles, no faces, nothing new');
  same(texts('.chat-list__scroll .slate-convo-name, .chat-requests-row > .chat-two > span:first-child').slice(0, 3), ['Memo', 'Friend requests', 'kenji-mori'], 'First in the list');
  same([texts('.chat-memo-row .slate-convo-preview'), texts('.chat-memo-row .slate-convo-time')], [['What to say on Thursday: start with the mirror that answered “come back tomorrow”.'], ['11:20 AM']], 'Its last note, without “You”');
  // Beside it, what this Mac finds in the notes; the server, which can't, isn't asked.
  same([texts('.chat-links__group > h2'), document.querySelectorAll('.chat-links__pictures > button').length, texts('.chat-links__file .chat-two')], [['Pull requests', 'Pictures', 'Files'], 4, ['staging-heap.zipToday · 19 MB', 'checklist-1.8.mdToday · 2.1 KB']], 'In your memo');
  same(did.filter(action => action.kind !== 'older'), [], 'Nothing asked but the rest of it');
  // One column, as wide as the box under it.
  const [column, box] = ['.chat-memo .slate-msg', '.chat-memo .agt-compose'].map(each => element(each).getBoundingClientRect());
  assert(Math.abs(column.right - box.right) <= 1 && column.left <= box.left && box.width <= 720, `As wide as the box: ${column.left} to ${column.right}, ${box.left} to ${box.right}`);
  return { passed: true };
}

/** What can be done with a note, as it's pointed at. */
export async function point(): Promise<void> {
  const acts = () => [...row(NOTES[4]).querySelectorAll('.slate-msg-action')].map(each => each.getAttribute('aria-label'));
  same(acts(), ['Keep at the top', 'Copy', 'Edit', 'Delete'], 'Four, and no menu');
  same([...row(NOTES[6]).querySelectorAll('.slate-msg-action')].map(each => each.getAttribute('aria-label')), ['Keep at the top', 'Add words', 'Delete'], 'A file is saved from its card');
  button('Keep at the top', row(NOTES[4])).focus();
  await settle();
  const [note_, bar] = [row(NOTES[4]), element('.slate-msg-toolbar', row(NOTES[4]))].map(each => each.getBoundingClientRect());
  assert(bar.top >= note_.top && bar.right < note_.right, 'In the note’s own corner');
}

/** All of it comes, since only here it can be looked through; what's still locked says so. */
export async function rest(): Promise<void> {
  await until(() => last('older') !== undefined, 'The older ones are asked for');
  same(last('older'), { kind: 'older', conversation: MEMO, before: 51 }, 'From the first one held');
  await click(button('Search in your memo'));
  changeInput(element<HTMLInputElement>('.chat-beside input'), 'loud fan');
  await settle();
  same(texts('.chat-hits__none'), ['Looking through older notes…'], 'Not missing before all of it was looked through');
  await tell({ kind: 'loading', conversation: MEMO }, { ...news(...OLD), before: 51 } as ChatEvent);
  same([texts('.chat-memo__locked'), texts('.chat-memo .slate-msg-divider')[0]], [['1 note from your other devices is still locked hereOpen Shifting on Riley’s iPhone. It opens here by itself.'], 'Dec 14'], 'What’s locked, and what opens it');
  same([texts('.chat-hit__words'), texts('.chat-hits__none')], [['The Mac mini’s fan is loud when it builds. Clean it.'], []], 'Found once it came');
  await click(button('Close search'));
  await tell({ kind: 'pins', conversation: MEMO, pins: [{ message: OLD[1], by: DANA, at: NOON }] });
  same(texts('.chat-pin'), [], 'One kept at the top says nothing while it’s locked');
  await tell(news({ ...OLD[1], sealed: undefined, text: 'Buy a longer cable' }));
  same([texts('.chat-memo__locked'), document.querySelectorAll('.chat-memo .slate-msg').length, texts('.chat-pin')], [[], 9, ['Buy a longer cable']], 'It opens by itself');
  await tell({ kind: 'pins', conversation: MEMO, pins: [] });
}

export async function lock(): Promise<void> {
  await click(textButton('Only you can open it'));
  await until(() => texts('.chat-memo__devices').join().includes('chat.example.com keeps it'), 'Which server keeps it');
  same(texts('.chat-memo__devices li'), ['Studio MacThis Mac', 'Riley’s iPhoneHas the key'], 'Who can open it');
}

export async function write(): Promise<void> {
  await press('Escape');
  assert(document.querySelector('.chat-memo__devices') === null, 'It closes');
  same([field().placeholder, texts('.agt-compose .chat-muted.chat-small, .chat-foot .chat-muted.chat-small')], ['Write a note, or drop anything here', ['Enter to add · # links a pull request or issue']], 'What the box says');
  field().focus();
  changeInput(field(), 'Ask Kim about the cap');
  await press('Enter');
  const sent = last('send');
  same(sent, { kind: 'send', id: sent?.id, conversation: MEMO, text: 'Ask Kim about the cap' }, 'It goes to the memo');
  const { kind: _kind, ...message } = sent as ChatAction & { kind: 'send' };
  await tell({ kind: 'sending', message: { ...message, sentAt: NOON } });
  same([texts('.chat-memo .slate-msg-status'), texts('.chat-memo-row .slate-convo-preview')], [['Sending…'], ['Ask Kim about the cap']], 'On its way');
  await tell(news(note(59, NOON, 'Ask Kim about the cap', undefined, { id: message.id })));
  await click(button('Edit', row(message)));
  same([texts('.chat-quote--composer'), field().value], [['Edit noteAsk Kim about the cap'], 'Ask Kim about the cap'], 'New words for it');
  changeInput(field(), 'Ask Sam about the cap');
  await press('Enter');
  same(last('edit'), { kind: 'edit', id: message.id, text: 'Ask Sam about the cap' }, 'They go');
  await click(button('Keep at the top', row(NOTES[7])));
  same(last('pin'), { kind: 'pin', id: NOTES[7].id, pinned: true }, 'Kept at the top');
  await tell({ kind: 'pins', conversation: MEMO, pins: [{ message: NOTES[7], by: DANA, at: NOON }] });
  same([texts('.chat-pin'), button('Don’t keep at the top', row(NOTES[7])).title], [['What to say on Thursday: start with the mirror that answered “come back tomorrow”.'], 'Don’t keep at the top'], 'It’s there');
  await click(button('Delete', row(message)));
  same(texts('dialog[open] :is(h2, .sh-confirm-dialog__body)'), ['Delete this note?', 'It goes from all your devices.'], 'Asked first');
  await click(textButton('Delete', element('dialog[open]')));
  same(last('delete'), { kind: 'delete', id: message.id }, 'It goes');
  await tell(news(note(59, NOON, '', undefined, { id: message.id, change: 60, deleted: true })));
  assert(document.getElementById(message.id) === null, 'And leaves nothing');
}

export async function find(): Promise<void> {
  await click(button('Search in your memo'));
  const search = () => element<HTMLInputElement>('.chat-beside input');
  changeInput(search(), 'mirror');
  await settle();
  same(texts('.chat-hit__words').length, 3, 'By words');
  assert(texts('.chat-hit mark').every(word => word.toLowerCase() === 'mirror') && document.querySelector('.chat-hit .avatar, .chat-hit img') === null, 'Marked, and without a face');
  changeInput(search(), 'heap zip');
  await settle();
  same(texts('.chat-hit__words'), ['staging-heap.zip'], 'By a file’s name');
  await press('Enter');
  await until(() => row(NOTES[6]).getAnimations().length > 0, 'It goes there');
  changeInput(search(), 'latency');
  await settle();
  same(texts('.chat-hit > .chat-two > span:not(.chat-hit__head)'), ['Before and after the cap, for the release post.', 'latency.png'], 'Which file, where the words don’t say');
  changeInput(search(), 'nothing like it');
  await settle();
  same(texts('.chat-hits__none'), ['No note or file has these words.'], 'None');
  assert(last('search') === undefined, 'The server isn’t told what was looked for');
  changeInput(search(), 'mirror');
  await settle();
}

export async function kept(): Promise<void> {
  await click(button('Kept at the top'));
  same([texts('.chat-beside h2'), texts('.chat-hit')], [['Kept at the top'], ['Today, 11:20 AMWhat to say on Thursday: start with the mirror that answered “come back tomorrow”.']], 'All that’s kept there');
  await click(button('Close', element('.chat-beside')));
  const full = Array.from({ length: 50 }, (_, index) => ({ message: index === 0 ? NOTES[7] : note(1000 + index, NOON, `Kept ${index}`), by: DANA, at: NOON }));
  await tell({ kind: 'pins', conversation: MEMO, pins: full });
  did.length = 0;
  await click(button('Keep at the top', row(NOTES[4])));
  same([did, texts('.chat-memo .chat-error')], [[], ['50 notes are kept at the top already. Take one off first.']], 'No more than fit there');
  await click(button('Don’t keep at the top', row(NOTES[7])));
  same(last('pin'), { kind: 'pin', id: NOTES[7].id, pinned: false }, 'One can still go');
  await tell({ kind: 'pins', conversation: MEMO, pins: full.slice(0, 1) });
  await click(button('Open latency.png', row(NOTES[4])));
  await until(() => document.querySelector('.agt-image-viewer') !== null, 'A picture large');
  same([texts('.agt-image-viewer__who'), texts('.agt-image-viewer__at')], [['MemoToday, 10:12 AM'], ['2 of 4']], 'Among all of the memo’s');
  await press('Escape');
}

/** By its name among the chats, which have nothing by that name. */
export async function named(): Promise<void> {
  const search = element<HTMLInputElement>('.chat-list__find input');
  changeInput(search, 'memo');
  await until(() => last('search') !== undefined, 'The chats are looked through');
  await tell({ kind: 'searched', query: 'memo', page: 0, hits: [], more: false });
  same([texts('.chat-memo-row mark'), texts('.chat-list__none')], [['Memo'], []], 'Found, so nothing is missing');
  changeInput(search, '');
  await settle();
}

export async function over(): Promise<void> {
  await go(`#/chats/${KENJI.id}`);
  await drag('dragenter', '.chat-memo-row .slate-convo', carrying([new File(['one'], 'one.txt')]));
  same(texts('.chat-memo-row__over'), ['Add to your memo'], 'What a drop does');
}

export async function drop(): Promise<void> {
  did.length = 0;
  await drag('drop', '.chat-memo-row .slate-convo', carrying([new File([], 'nothing.txt'), ...Array.from({ length: 11 }, (_, index) => new File([`${index}`], `part-${index}.txt`)), new File([], 'nothing.txt')]));
  await until(() => did.filter(action => action.kind === 'send').length === 2, 'Ten to a note');
  const sent = did.filter(action => action.kind === 'send');
  same([sent.map(({ conversation, text, files }) => [conversation, text, files?.length]), given.length, window.location.hash], [[[MEMO, '', 9], [MEMO, '', 2]], 11, `#/chats/${KENJI.id}`], 'At once, and the open chat stays');
  await until(() => texts('.chat-list .chat-error').join() === 'nothing.txt is empty.', 'And what can’t go, once');
  did.length = 0;
  await drag('dragenter', '.chat-memo-row .slate-convo', carrying([], 'x'));
  await drag('drop', '.chat-memo-row .slate-convo', carrying([], ' Words picked on a page '));
  same([did.map(action => action.kind === 'send' && action.text), texts('.chat-list .chat-error')], [['Words picked on a page'], []], 'Words too');
  await drag('dragenter', '.chat-memo-row .slate-convo', carrying([], 'x'));
  await drag('drop', '.chat-memo-row .slate-convo', carrying([], `${window.location.href.replace(/#.*/, '')}#/chats/1003`));
  same(did.length, 1, 'A row of the list isn’t one');
  // On the open memo it's the same, whatever waits in the box.
  await go('#/chats/memo');
  changeInput(field(), 'Half a thought');
  await drag('dragenter', '.chat-memo .slate-msg', carrying([new File(['one'], 'one.txt')]));
  same(texts('.chat-drop'), ['Drop to add to your memoPictures and files, up to 20 MB each'], 'The memo takes it');
  await drag('drop', '.chat-memo .slate-msg', carrying([new File(['one'], 'one.txt')]));
  await until(() => did.length === 2, 'It’s in');
  same([(did[1] as ChatAction & { kind: 'send' }).files?.map(each => each.name), (did[1] as ChatAction & { kind: 'send' }).text, field().value], [['one.txt'], '', 'Half a thought'], 'And the box as it was');
  changeInput(field(), '');
}

export async function first(): Promise<void> {
  await tell({ kind: 'run' }, { kind: 'conversation', id: MEMO, status: 'hidden', members: [], unread: 0, mentions: 0, muted: false, pinned: false }, { kind: 'state', ...PEOPLE }, { kind: 'caughtUp' });
  same([texts('.chat-memo__empty > :not(span)').slice(0, 1), texts('.chat-memo-row .slate-convo-preview')], [['Your memo'], ['Notes, pictures and files, only for you']], 'Before the first note');
  const [empty, log] = ['.chat-memo__empty', '.chat-memo > .chat-log'].map(each => element(each).getBoundingClientRect());
  assert(Math.abs((empty.top + empty.bottom) / 2 - (log.top + log.bottom) / 2) < 24, 'In the middle');
}

/** A new Mac, before another device gave it the key. */
export async function locked(): Promise<void> {
  await tell({ kind: 'memoDevices', devices: [{ ...DEVICES[0], name: 'New Mac' }, { ...DEVICES[0], thisDevice: false }, DEVICES[1], { name: 'Riley’s old iPhone', kind: 'phone', thisDevice: false }] },
    news(...Array.from({ length: 26 }, (_, index) => note(index + 1, at(21, '10:00') + index, '', undefined, { sealed: 'AWMNzSlmxDNm' }))));
  same([texts('.chat-memo__locked'), texts('.chat-memo-row .slate-convo-preview'), document.querySelector('.chat-memo__empty')], [['26 notes from your other devices are still locked hereOpen Shifting on Studio Mac or Riley’s iPhone. They open here by themselves.'], ['Your notes are still locked here'], null], 'All of them');
  await click(textButton('Only you can open it'));
  same(texts('.chat-memo__devices li').at(-1), 'Riley’s old iPhoneCan’t be checked from here', 'One this Mac doesn’t talk to');
  await press('Escape');
  await tell(news(note(27, at(22, '11:20'), 'New Mac. The build needs Java 25 and the big font.')));
  same([texts('.chat-memo-row .slate-convo-preview'), document.querySelectorAll('.chat-memo .slate-msg').length], [['New Mac. The build needs Java 25 and the big font.'], 1], 'New ones are there already');
}

/** One far back, kept at the top, stays where it is on screen while all the rest comes behind it. */
export async function back(): Promise<void> {
  const long = Array.from({ length: 300 }, (_, index) => note(index + 1, at(20, '10:00') + index * 60_000, `Note ${index + 1}`));
  const older = (from: number, before: number) => ({ ...news(...long.slice(from - 1, before - 1)), before }) as ChatEvent;
  await tell({ kind: 'run' }, { kind: 'conversation', id: MEMO, status: 'hidden', members: [], unread: 0, mentions: 0, muted: false, pinned: false }, { kind: 'state', ...PEOPLE },
    { ...news(...long.slice(250)), gap: true } as ChatEvent, { kind: 'pins', conversation: MEMO, pins: [{ message: long[19], by: DANA, at: NOON }] }, { kind: 'caughtUp' });
  await click(element('.chat-pin'));
  await until(() => did.some(action => action.kind === 'older' && action.before === 46), 'Those around it are asked for');
  await tell(older(1, 46));
  const place = () => row(long[19]).getBoundingClientRect().top - element('.chat-memo > .chat-log').getBoundingClientRect().top;
  const there = place();
  assert(there > 0 && there < element('.chat-memo > .chat-log').clientHeight, `It’s on screen: ${there}`);
  for (const from of [201, 151, 101, 51, 1]) {
    await tell(older(from, from + 50));
    assert(Math.abs(place() - there) <= 1, `It stays as the ones from ${from} come: ${there}, now ${place()}`);
  }
  same(document.querySelectorAll('.chat-memo .slate-msg').length, 300, 'And goes on into them');
}
