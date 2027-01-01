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
import { assert, button, changeInput, controlTimers, element, settle, textButton, until } from '../../fixtures/harness';
import { applyChat, chatFileAddress, NO_CHAT, type ChatAction, type ChatConversation, type ChatEvent, type ChatFile, type ChatMessage, type ChatPeople, type ChatSharedFile, type ChatState, type ChatUpdate } from '@shifting/remote/contracts';
import type { WebDownload } from '../../types';
import ChatsPage from '../ChatsPage';
import ChatSettings from '../ChatSettings';
import '../../index.css';
import '../../css/settings-window.css';

const [DANA, KENJI, SAM, MIRA, ANA, LEO] = ['dana-lee', 'kenji-mori', 'sam-reyes', 'mira-okafor', 'ana-silva', 'leo-brandt'].map((login, index) => ({ id: 1002 + index, login }));
const at = (time: string) => new Date(`2026-12-22T${time}`).getTime();
const NOON = at('10:12');
const ID = (last: number) => `0b1c2d3e-1111-4222-8333-${String(last).padStart(12, '0')}`;
const [GROUP, GENERAL, TALK] = [1, 2, 3].map(ID);

let ids = 200;
const file = (name: string, size: number, more: Partial<ChatFile> = {}): ChatFile => ({ id: ID(++ids), name, size, ...more });
const picture = (name: string, width: number, height: number) => file(name, 412_000, { picture: { width, height } });
const LINES = Array.from({ length: 214 }, (_, index) => `10:41:0${index % 10}  sa-1  try ${index + 1}  503  wait 0.${index % 10} s`);
const [MIRRORS, PROFILE] = [picture('mirrors.png', 2400, 1500), file('start.cpuprofile', 14_000_000)];
const FOUND = [picture('dialog.png', 2400, 1500), picture('bench.png', 2160, 1380), picture('terminal.png', 2160, 1380), picture('tall.png', 1320, 4320), picture('whiteboard.jpg', 1800, 2400),
  ...['a', 'b', 'c', 'd'].map(name => picture(`${name}.png`, 2400, 1260))];
const LOG = file('ci-retry.log', 18_200, { words: { start: LINES.slice(0, 8).join('\n'), lines: 214 } });

let messages = 100;
const say = (number: number, from: typeof DANA, time: string, text: string, files?: ChatFile[], more: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id: ID(++messages), number, change: number, from, text, ...(files === undefined ? {} : { files }), sentAt: at(time), deleted: false, reaches: [], reactions: [], ...more });
const chat = (id: string, held: ChatMessage[], more: Partial<ChatConversation>): ChatConversation => ({ id, status: 'open', members: [{ github: DANA, read: 99 }], unread: 0, mentions: 0, muted: false, pinned: false, pins: [],
  messages: held, whole: true, loading: false, past: null, threads: {}, latest: held.at(-1)?.number ?? 0, change: 0, heard: 0, listed: true, ...more });
const TOLD = [say(1, SAM, '09:02', 'Release 1.8 is cut tomorrow at 10:00 UTC. Anything still open?'), say(2, ANA, '09:30', 'The mirror list still loads twice at the start:', [MIRRORS]),
  say(3, DANA, '09:36', 'It does here too. A profile of the start:', [PROFILE]), say(4, MIRA, '09:41', 'What I found while testing 1.8:', FOUND),
  say(5, KENJI, '09:48', 'And the run that failed last night. The server said to wait for a day:', [LOG])];
const PEOPLE: ChatPeople = { privacy: { messages: 'shared', requests: 'anyone', findable: true, receipts: true, cover: true }, notifications: { direct: true, mentions: true, groups: false, showText: false },
  friends: [KENJI, SAM, MIRA, ANA].map(github => ({ github, shared: 3 })), incoming: [], outgoing: [], blocked: [], admins: [DANA.id, MIRA.id], room: { used: 75_000_000, most: 300_000_000 } };
let state: ChatState = { ...NO_CHAT, membership: 'dana', link: 'connected', people: PEOPLE,
  groups: { [GROUP]: { id: GROUP, name: 'harbor/mirror', general: GENERAL, muted: false, pinned: false, listed: true, people: [DANA, KENJI, SAM, MIRA, ANA, LEO].map(github => ({ github, admin: github === SAM })) } },
  conversations: Object.fromEntries([chat(GENERAL, TOLD, { topic: { group: GROUP, name: 'General', last: 5 } }),
    chat(TALK, [say(1, KENJI, '10:06', 'Send the log too, please. I want to see the waits.')], { members: [{ github: DANA, read: 1 }, { github: KENJI, read: 1 }] })].map(each => [each.id, each])) };

const shared = ({ id: message, number, from, sentAt }: ChatMessage, each: ChatFile): ChatSharedFile => ({ file: each, conversation: GENERAL, message, number, from, sentAt });
/** The newest first, so the first picture that was sent is the last of the 14. */
const PICTURES = [...FOUND.toReversed().map(each => shared(TOLD[3], each)), ...['e', 'f'].map(name => shared(TOLD[2], picture(`${name}.png`, 900, 900))), shared(TOLD[1], MIRRORS),
  ...['g', 'h'].map(name => shared(TOLD[0], picture(`${name}.png`, 900, 900)))];

const did: ChatAction[] = [];
/** Main says no to the next message. */
let refuses = false;
/** What main was asked to do with files. */
const files: unknown[] = [];
const given: { id: string; bytes: Uint8Array; small?: Uint8Array }[] = [];
let hear: (update: ChatUpdate) => void = () => undefined;
let hearDownloads: (downloads: WebDownload[]) => void = () => undefined;
let updates = 1;
const tell = async (...events: ChatEvent[]) => { state = events.reduce(applyChat, state); hear({ number: ++updates, events }); await settle(); };
const last = <K extends ChatAction['kind']>(kind: K) => did.findLast(action => action.kind === kind) as (ChatAction & { kind: K }) | undefined;
const texts = (selector: string, within: ParentNode = document) => [...within.querySelectorAll(selector)].map(each => each.textContent ?? '');
const same = (found: unknown, expected: unknown, what: string) => assert(JSON.stringify(found) === JSON.stringify(expected), `${what}: ${JSON.stringify(found)}`);
const click = async (target: HTMLElement) => { flushSync(() => target.click()); await settle(); };
const go = async (hash: string) => { window.location.hash = hash; await settle(); await settle(); };
const dialog = () => element<HTMLDialogElement>('dialog[open]');
const row = (message: ChatMessage) => element(`[id="${message.id}"]`);
const size = (each: Element) => { const { width, height } = each.getBoundingClientRect(); return [Math.round(width), Math.round(height)]; };
const press = async (key: string) => { flushSync(() => { document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }); await settle(); };
let root: ReturnType<typeof createFixtureRoot>['root'];

async function draw(type: 'image/png' | 'image/jpeg', width: number, height: number): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(width, height);
  const on = canvas.getContext('2d');
  if (on !== null) { on.fillStyle = '#7aa2c4'; on.fillRect(0, 0, width, height); on.fillStyle = '#fff'; on.fillRect(width / 4, height / 4, width / 2, height / 2); }
  return new Uint8Array(await (await canvas.convertToBlob({ type })).arrayBuffer());
}

/** A few bytes that claim to be a picture of 400 million pixels. */
const GIGANTIC = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAATiAAAE4gAQAAAADLC3uUAAAAC0lEQVR4nGNgYAAAAAMAAbitOmMAAAAASUVORK5CYII='), sign => sign.charCodeAt(0));

export async function run(): Promise<{ passed: true }> {
  Date.now = () => NOON;
  document.hasFocus = () => true;
  const bridge: Record<string, unknown> = {
    getChat: async () => ({ number: 1, state }), onChat: (callback: typeof hear) => { hear = callback; return () => undefined; }, chat: async (action: ChatAction) => { if (action.kind === 'send' && refuses) throw new Error('Chat can’t send that.'); did.push(action); },
    giveChatFile: async (id: string, bytes: Uint8Array, small?: Uint8Array) => { given.push({ id, bytes, small }); }, leaveOutChatFile: async (...asked: unknown[]) => { files.push(['leave out', ...asked]); },
    readChatFile: async (id: string, most: number) => { files.push(['read', id, most]); return id === LOG.id ? new TextEncoder().encode(LINES.join('\n')) : id === FOUND[0].id ? GIGANTIC : draw('image/png', 1200, 750); },
    saveChatFile: async ({ name }: ChatFile) => { files.push(['save', name]); }, getWebDownloads: async () => [], onWebDownloads: (callback: typeof hearDownloads) => { hearDownloads = callback; return () => undefined; },
    cancelWebDownload: async (id: string) => { files.push(['cancel', id]); }, showWebDownload: async (id: string) => { files.push(['show', id]); },
    getRemoteServer: async () => ({ state: 'connected', host: 'chat.harbor.dev', email: 'dana@harbor.dev', hasChat: true, admin: true, account: { admin: true, github: DANA } }),
    fetchGitHubIssuePreview: async () => { throw new Error('Not Found'); }, listWorkspaces: async () => [], searchComposerItems: async () => [], openInAppBrowser: async () => undefined, getGitHubUserProfile: async () => null,
  };
  Object.assign(window, { bridge: new Proxy(bridge, { get: (known, name) => name in known ? known[name as string]
    : String(name).startsWith('on') ? () => () => undefined : async () => { throw new Error(`No ${String(name)}`); } }) });
  window.location.hash = `#/chats/topic/${GENERAL}`;
  const made = createFixtureRoot('main');
  root = made.root;
  made.host.style.cssText = 'position:fixed;inset:0;display:block';
  flushSync(() => root.render(<ChatsPage />));
  await until(() => document.querySelectorAll('.slate-msg').length === 5, 'The chat');

  const alone = element('.chat-pics.is-one', row(TOLD[1]));
  same([size(alone), size(element('img', alone))], [[400, 250], [400, 250]], 'One picture has its own shape');
  await until(() => getComputedStyle(element('img', alone)).visibility === 'visible', 'It shows once its size is known');
  const tiles = [...row(TOLD[3]).querySelectorAll('.chat-pics > div')];
  same([tiles.map(size), texts('.chat-pics__more', row(TOLD[3])), size(element('.chat-pics', row(TOLD[3])))], [[[131, 104], [131, 104], [131, 104], [198, 104], [198, 104]], ['+4'], [400, 212]], 'Nine pictures as five');
  same([texts('.chat-file .chat-two', row(TOLD[2])), texts('.chat-file__words', row(TOLD[4])), texts('.chat-file__more', row(TOLD[4]))], [['start.cpuprofile14 MB'], [LINES.slice(0, 5).join('\n')], ['Show all 214 lines']], 'A file, and one that’s words');
  same(texts('.slate-convo-preview'), ['Send the log too, please. I want to see the waits.', 'kenji-mori: ci-retry.log'], 'What the list says');

  // All of a group's, whatever topic they're in.
  const asks = () => did.filter(action => action.kind === 'listFiles');
  const both = (['pictures', 'others'] as const).map(which => ({ kind: 'listFiles', which, in: GROUP, page: 0 }));
  await until(() => asks().length > 0, 'What files there are');
  same(asks(), both, 'Asked for once');
  // Not again for a reaction, and for what comes and goes only once in a while.
  const rests = controlTimers(10_000);
  const heard = (message: ChatMessage) => tell({ kind: 'messages', conversation: GENERAL, gap: false, messages: [message] });
  await heard({ ...TOLD[4], change: 6, reactions: [{ emoji: '👍', people: [MIRA] }] });
  same([asks().length, rests.tick()], [2, 0], 'Nothing came or went');
  await heard({ ...TOLD[1], change: 7, files: [] });
  await heard({ ...TOLD[1], change: 8 });
  same([asks().length, rests.tick()], [2, 1], 'Asked for again only once in a while');
  await settle();
  same(asks(), [...both, ...both], 'Asked for again');
  rests.restore();
  await tell({ kind: 'listedFiles', which: 'pictures', in: GROUP, page: 0, count: 14, files: PICTURES },
    { kind: 'listedFiles', which: 'others', in: GROUP, page: 0, count: 3, files: [shared(TOLD[4], LOG), shared(TOLD[2], PROFILE), shared(TOLD[0], file('checklist-1.8.md', 2_100))] });
  same([document.querySelectorAll('.chat-links__pictures > button').length, texts('.chat-links__group > button'), texts('.chat-links__file .chat-two')],
    [6, ['Show all 14'], ['ci-retry.logkenji-mori · 18 KB', 'start.cpuprofileYou · 14 MB', 'checklist-1.8.mdsam-reyes · 2.1 KB']], 'In this chat');
  return { passed: true };
}

export async function lines(): Promise<void> {
  await click(textButton('Show all 214 lines'));
  await until(() => document.querySelector('.chat-file__words.is-all') !== null, 'All of its lines');
  const all = element('.chat-file__words.is-all');
  assert(all.textContent === LINES.join('\n') && all.clientHeight <= 420 && all.scrollHeight > all.clientHeight, 'They scroll in place');
  same(files.splice(0), [['read', LOG.id, LOG.size]], 'Read once');
  await click(textButton('Show fewer lines'));
  same(texts('.chat-file__words'), [LINES.slice(0, 5).join('\n')], 'Folded again');
}

export async function save(): Promise<void> {
  const card = () => element('.chat-file', row(TOLD[2]));
  await click(button('Save start.cpuprofile', card()));
  const going: WebDownload = { id: 'one', filename: PROFILE.name, url: chatFileAddress('save', PROFILE), path: '', state: 'progressing', received: 6_700_000, total: PROFILE.size, perSecond: 1, startedAt: '' };
  flushSync(() => hearDownloads([going]));
  same(texts('.chat-two', card()), ['start.cpuprofile6.7 of 14 MB'], 'How far it is');
  await click(button('Stop saving start.cpuprofile', card()));
  flushSync(() => hearDownloads([{ ...going, state: 'interrupted' }]));
  same(texts('.chat-two', card()), ['start.cpuprofileNot saved. Try again.'], 'A lost connection');
  flushSync(() => hearDownloads([{ ...going, state: 'completed', path: '/Users/dana/Downloads/start.cpuprofile' }]));
  same(texts('.chat-two', card()), ['start.cpuprofile14 MB · In Downloads'], 'Where it is');
  await click(button('Show start.cpuprofile in Finder', card()));
  same(files.splice(0), [['save', PROFILE.name], ['cancel', 'one'], ['show', 'one']], 'What was asked of main');
}

export async function view(): Promise<void> {
  await click(button('Open mirrors.png', row(TOLD[1])));
  await until(() => document.querySelector('.agt-image-viewer img[src^="blob:"]') !== null, 'The whole picture');
  same([texts('.agt-image-viewer__who'), texts('.agt-image-viewer__at'), files.splice(0)], [['ana-silvaToday, 09:30'], ['3 of 14'], [['read', MIRRORS.id, MIRRORS.size]]], 'Whose it is, and which');
}

export async function around(): Promise<void> {
  await press('ArrowRight');
  await press('ArrowRight');
  same([texts('.agt-image-viewer__at'), dialog().getAttribute('aria-label')], [['5 of 14'], 'Image preview e.png'], 'The next ones');
  for (let steps = 0; steps < 9; steps++) await press('ArrowRight');
  assert(texts('.agt-image-viewer__at').join() === '14 of 14' && button('The next picture', dialog()).disabled, 'Up to the newest');
  await until(() => files.length > 0 && document.querySelector('.agt-image-viewer img[src^="blob:"]') !== null, 'The whole of it');
  same(files.splice(0), [['read', FOUND.at(-1)?.id, 412_000]], 'Those passed weren’t asked for whole');
  await click(button('Show in chat', dialog()));
  await until(() => row(TOLD[3]).getAnimations().length > 0, 'The message it’s in');
  assert(document.querySelector('dialog[open]') === null, 'It closed');
}

export async function removedReply(): Promise<void> {
  const image = picture('reply.png', 900, 580);
  const reply = say(6, SAM, '10:09', 'A reply', [image], { thread: TOLD[1].id });
  const files = [{ ...shared(reply, image), thread: TOLD[1].id, under: TOLD[1].number }, ...PICTURES];
  const page = { kind: 'listedFiles' as const, which: 'pictures' as const, in: GROUP, page: 0, count: files.length, files };
  await tell(page);
  const gallery = () => element('.chat-links__pictures');
  await click(button('Open reply.png', gallery()));
  assert(dialog().getAttribute('aria-label') === 'Image preview reply.png', 'A picture from an unopened thread');
  const rests = controlTimers(10_000);
  await tell({ kind: 'messages', conversation: GENERAL, gap: false, messages: [{ ...reply, text: '', deleted: true, files: undefined, change: 11 }, { ...TOLD[1], change: 12 }] });
  assert(document.querySelector('dialog[open]') === null && !gallery().querySelector('[title="reply.png"]'), 'Deleting the reply closes the viewer and removes the tile');
  assert(rests.tick() === 1, 'The list refreshes for an unopened thread');
  rests.restore();
  await tell(page);
  assert(!gallery().querySelector('[title="reply.png"]'), 'A late page cannot restore the deleted picture');
}

export async function huge(): Promise<void> {
  await click(button('Open dialog.png', row(TOLD[3])));
  await until(() => texts('.agt-image-viewer__toolbar [role=status]').includes('Original unavailable'), 'One that takes gigabytes isn’t drawn');
  const img = element<HTMLImageElement>('.agt-image-viewer img');
  same([img.src.startsWith('shifting-chat:small/'), getComputedStyle(img).visibility, files.splice(0).length], [true, 'visible', 1], 'The small one stays');
  await click(button('Close image preview', dialog()));
}

/** A photo that says where it was taken. */
async function photo(name: string): Promise<File> {
  const bytes = await draw('image/jpeg', 1200, 750);
  const note = [...'Exif\0\0GPS 37.3349'].map(letter => letter.charCodeAt(0));
  return new File([bytes.slice(0, 2), Uint8Array.from([0xff, 0xe1, 0, note.length + 2, ...note]), bytes.slice(2)], name);
}
const carrying = (...each: File[]) => { const all = new DataTransfer(); for (const one of each) all.items.add(one); return all; };
const field = () => element<HTMLTextAreaElement>('.chat-pane .agt-compose__input');
const waiting = () => [...document.querySelectorAll('.chat-pane .agt-draft')].map(each => `${each.querySelector('img') === null ? '' : 'picture '}${each.getAttribute('title')}`);
const ready = (count: number) => until(() => document.querySelectorAll('.chat-pane .agt-draft').length === count && document.querySelector('.agt-draft .slate-spinner') === null, `${count} ready`);

export async function add(): Promise<void> {
  await go(`#/chats/${KENJI.id}`);
  await until(() => document.querySelectorAll('.chat-pane .slate-msg').length === 1, 'The other chat');
  const picks = element<HTMLInputElement>('.chat-pane input[type=file]');
  picks.files = carrying(await photo('Screenshot 10.08.jpg'), new File([await draw('image/png', 900, 580)], 'terminal.png'), new File([LINES.join('\n')], 'retry-staging.log')).files;
  picks.dispatchEvent(new Event('change', { bubbles: true }));
  await ready(3);
  same(waiting(), ['picture Screenshot 10.08.jpg', 'picture terminal.png', 'retry-staging.log'], 'They wait over the words');
  changeInput(field(), 'Downloads take 8 seconds now, not 41. The tests and the log are from the same run.');
  await settle();
}

export async function send(): Promise<void> {
  refuses = true;
  await press('Enter');
  await until(() => texts('.chat-foot .chat-error').join() === 'Chat can’t send that.', 'It didn’t leave');
  same([waiting(), field().value.length > 0, last('send')], [['picture Screenshot 10.08.jpg', 'picture terminal.png', 'retry-staging.log'], true, undefined], 'All of it is back');
  await until(() => [...document.querySelectorAll<HTMLImageElement>('.chat-pane .agt-draft img')].every(img => img.naturalWidth > 0), 'Its pictures too');
  refuses = false;
  given.length = 0;
  field().focus();
  await press('Enter');
  await until(() => last('send') !== undefined, 'Sent');
  const sent = last('send');
  assert(sent?.files !== undefined && sent.conversation === TALK && field().value === '' && waiting().length === 0, 'It goes, and the box is empty');
  const [one, two, log] = sent.files;
  same([one.picture, two.picture, log.words, given.map(each => each.id)], [{ width: 1200, height: 750 }, { width: 900, height: 580 }, { start: LINES.slice(0, 8).join('\n'), lines: 214 }, sent.files.map(each => each.id)], 'What the message says of them');
  assert(!new TextDecoder('latin1').decode(given[0].bytes).includes('GPS') && given[0].bytes.length === one.size, 'Where the photo was taken stays here');
  assert(given.every(({ small }, index) => index === 2 ? small === undefined : small !== undefined && small.length < 128 * 1024 && String.fromCharCode(...small.subarray(8, 12)) === 'WEBP'), 'Each picture has a small one');
  const { kind: _kind, ...message } = sent;
  await tell({ kind: 'sending', message: { ...message, sentAt: at('10:09') } }, { kind: 'uploaded', id: sent.id, file: one.id, there: one.size }, { kind: 'uploaded', id: sent.id, file: log.id, there: Math.round(log.size / 3) });
  same([texts('.chat-pane .chat-ring').length, texts('.chat-pane .slate-msg-status'), texts('.slate-convo-preview')[0]], [2, ['Sending…'], 'You: 2 pictures and a file'], 'On their way');
  same(texts('.chat-pane .chat-file .chat-two'), ['retry-staging.log2.9 of 8.7 KB'], 'How far the log is');
}

export async function stop(): Promise<void> {
  const sent = last('send');
  await click(button('Stop sending terminal.png'));
  same(files.splice(0), [['leave out', sent?.id, sent?.files?.[1].id]], 'One stays here');
  await tell({ kind: 'leftOut', id: sent?.id ?? '', file: sent?.files?.[1].id ?? '' }, { kind: 'unsent', id: sent?.id ?? '', why: 'room' });
  same(texts('.chat-pane .slate-msg-status'), ['Not sent. You have no room left on this server.Try againDiscard'], 'Why it didn’t go');
  await click(textButton('Try again'));
  same(last('send'), { ...sent, files: sent?.files?.filter((_, index) => index !== 1) }, 'The rest again, and no more than the message');
  await tell({ kind: 'discard', id: sent?.id ?? '' });
}

export async function restore(): Promise<void> {
  changeInput(field(), 'Keep this draft');
  for (const attach of [true, false]) {
    const id = ID(++messages);
    const message = { id, conversation: TALK, replyTo: state.conversations[TALK].messages[0].id, text: 'The log from yesterday', files: [LOG], sentAt: NOON };
    await tell({ kind: 'sending', message }, { kind: 'unsent', id, missingFiles: true });
    await click(textButton('Edit and resend'));
    const box = dialog();
    const send = textButton('Send', box);
    same([element<HTMLTextAreaElement>('textarea', box).value, send.disabled], [message.text, true], 'The original words wait for a choice about the missing file');
    if (attach) {
      const picker = element<HTMLInputElement>('input[type=file]', box);
      picker.click = () => undefined;
      await click(textButton('Attach again', box));
      picker.files = carrying(new File(['updated'], 'updated.txt')).files;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    }
    else await click(textButton('Leave out', box));
    await until(() => !send.disabled && box.getAttribute('aria-busy') === 'false', 'Ready after choosing what to do with the file');
    await click(send);
    await until(() => !document.querySelector('dialog[open]'), `Closed on resend, attached ${attach}. ${box.textContent}`);
    const sent = last('send');
    same([sent?.id, sent?.conversation, sent?.replyTo, sent?.text, sent?.files?.map(file => file.name) ?? []], [id, TALK, message.replyTo, message.text, attach ? ['updated.txt'] : []], 'The same message and recipient');
    same([did.filter(action => action.kind === 'send' && action.id === id).length, field().value], [1, 'Keep this draft'], 'Sent once without replacing the other draft');
    await tell({ kind: 'discard', id });
  }
  changeInput(field(), '');
}

export async function refuse(): Promise<void> {
  const picks = element<HTMLInputElement>('.chat-pane input[type=file]');
  const pick = async (...each: File[]) => { picks.files = carrying(...each).files; picks.dispatchEvent(new Event('change', { bubbles: true })); await settle(); };
  await pick(new File([new Uint8Array(48_000_000)], 'trace.zip'), new File([], 'notes.txt'), new File([await draw('image/png', 900, 580)], 'chart.png'));
  await until(() => document.querySelectorAll('.chat-foot .chat-error').length === 2, 'Two can’t go');
  await ready(1);
  same([texts('.chat-foot .chat-error'), waiting()], [['trace.zip is 48 MB. A file can be up to 20 MB.', 'notes.txt is empty.'], ['picture chart.png']], 'Which, and why');
  await pick(new File([Uint8Array.from([...'II*\0'].map(letter => letter.charCodeAt(0)).concat(8, 0, 0, 0, 1, 0, 0x25, 0x88, 4, 0, 1, 0, 0, 0, 9, 0, 0, 0))], 'scan.tiff'));
  await until(() => texts('.chat-foot .chat-error').join() === 'scan.tiff may say where it was taken, which can’t be left out of a file like this. Compress it to send it as it is.', 'Nor one that would say where');
  same(waiting(), ['picture chart.png'], 'Only what can go waits');
}

export async function full(): Promise<void> {
  await tell({ kind: 'state', ...PEOPLE, room: { used: 299_000_000, most: 300_000_000 } });
  const picks = element<HTMLInputElement>('.chat-pane input[type=file]');
  picks.files = carrying(new File([new Uint8Array(3_000_000)], 'heap.zip')).files;
  picks.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => texts('.chat-foot .chat-error').join() === 'You’ve used your 300 MB on this server. See what you sent', 'No room');
  await click(textButton('See what you sent'));
  assert(dialog().getAttribute('aria-label') === 'What you sent' && texts('.chat-sent__files', dialog()).join() === 'Loading what you sent…', 'What takes it, once it came');
  await click(button('Close', dialog()));
  await click(button('Leave out chart.png'));
  same([texts('.chat-foot .chat-error'), waiting()], [[], []], 'Nothing waits');
  await tell({ kind: 'state', ...PEOPLE });
}

export async function drag(): Promise<void> {
  const over = (type: string, dataTransfer: DataTransfer) => { const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }); element('.chat-pane .slate-msg').dispatchEvent(event); return event; };
  const words = new DataTransfer();
  words.setData('text/plain', 'Some words');
  over('dragenter', words);
  await settle();
  assert(document.querySelector('.chat-drop') === null, 'Words go where they’re dropped');
  over('dragenter', carrying(new File(['one'], 'one.txt')));
  await settle();
  assert(over('dragover', carrying(new File(['one'], 'one.txt'))).defaultPrevented, 'Files may be dropped here');
}

export async function drop(): Promise<void> {
  same(texts('.chat-drop'), ['Drop to add to your messagePictures and files, up to 20 MB each'], 'What a drop does');
  element('.chat-pane .slate-msg').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: carrying(new File(['one'], 'one.txt')) }));
  await ready(1);
  assert(document.querySelector('.chat-drop') === null, 'It’s added');
  const paste = (all: DataTransfer) => { const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: all }); field().dispatchEvent(event); return event.defaultPrevented; };
  const copied = carrying(new File(['two'], 'two.txt'));
  copied.setData('text/plain', 'two.txt');
  assert(paste(copied), 'A copied file is added, not its name');
  await ready(2);
  const cells = carrying(new File([await draw('image/png', 90, 90)], 'image.png'));
  cells.setData('text/plain', 'Copied cells');
  assert(!paste(cells), 'Copied words are words');
  same(waiting(), ['one.txt', 'two.txt'], 'What waits');
  // They wait where they were added.
  await go(`#/chats/topic/${GENERAL}`);
  same(waiting(), [], 'Another chat has none');
  await go(`#/chats/${KENJI.id}`);
  same(waiting(), ['one.txt', 'two.txt'], 'Still there');
  for (const name of ['one.txt', 'two.txt']) await click(button(`Leave out ${name}`));
}

export async function hiddenFiles(): Promise<void> {
  await go(`#/chats/topic/${GENERAL}`);
  const tiles = () => [...document.querySelectorAll<HTMLButtonElement>('.chat-links__pictures button')].map(each => each.title);
  const open = (name: string) => click(button(`Open ${name}`, element('.chat-links__pictures')));
  await open('d.png');
  assert(dialog().getAttribute('aria-label') === 'Image preview d.png', 'A friend’s picture is open');
  const before = did.length;
  const reported = [TOLD[3], TOLD[4]].map(({ id }) => ({ message: id, standing: 'waiting' as const }));
  await tell({ kind: 'state', ...PEOPLE, reported });
  assert(document.querySelector('dialog[open]') === null, 'Reporting it closes the open picture');
  same(tiles(), ['e.png', 'f.png', 'mirrors.png', 'g.png', 'h.png'], 'All pictures in the reported message are gone');
  assert(!texts('.chat-links__file').join().includes(LOG.name), 'The reported file is gone too');
  await until(() => did.slice(before).filter(action => action.kind === 'listFiles').length === 2, 'Both lists are refreshed after a report');
  await tell({ kind: 'listedFiles', which: 'pictures', in: GROUP, page: 0, count: 14, files: PICTURES });
  await open('mirrors.png');
  same(texts('.agt-image-viewer__at'), ['3 of 5'], 'A late list cannot bring them back');
  await tell({ kind: 'state', ...PEOPLE, reported, blocked: [{ github: ANA, shared: 1 }] });
  assert(document.querySelector('dialog[open]') === null, 'Blocking a sender closes their picture');
  await go('#/chats');
  await go(`#/chats/topic/${GENERAL}`);
  same(tiles(), ['e.png', 'f.png', 'g.png', 'h.png'], 'Reports and blocks still apply on reopening the chat');
  await open('f.png');
  await press('ArrowLeft');
  same([dialog().getAttribute('aria-label'), texts('.agt-image-viewer__at')], ['Image preview g.png', ['2 of 4']], 'Arrows skip a blocked picture');
  await click(button('Close image preview', dialog()));
  await click(textButton('Show', row(TOLD[3])));
  await click(button('Open bench.png', row(TOLD[3])));
  assert(dialog().getAttribute('aria-label') === 'Image preview bench.png', 'Show still opens the picture from the message itself');
  await click(button('Close image preview', dialog()));
  await tell({ kind: 'state', ...PEOPLE });
  await go(`#/chats/${KENJI.id}`);
}

export async function others(): Promise<void> {
  const [first, second, long] = [say(2, LEO, '10:10', 'Is this the mirror you meant?', [picture('mirror.png', 1200, 750)]), say(3, LEO, '10:11', '', [picture('one.png', 900, 580), picture('two.png', 900, 580)]), say(4, KENJI, '10:12', 'The whole release page:', [picture('tall.png', 1320, 4320)])];
  await tell({ kind: 'messages', conversation: TALK, gap: false, messages: [first, second, long, say(5, DANA, '10:12', 'Fixed on main.', undefined, { replyTo: first.id })] });
  same([texts('.chat-pane .chat-cover'), texts('.chat-pane .chat-quote')], [['A picture from someone who isn’t your friendShow', '2 pictures from someone who isn’t your friendShow'], ['leo-brandtIs this the mirror you meant?']], 'Covered, and in an answer too');
  same([size(element('.chat-pics', row(long))), texts('.chat-pics__long')], [[220, 260], ['Long picture']], 'A very long one shows its top');
  const odd = say(6, KENJI, '10:12', '', [file('holiday-in-the-mountains-with-everyone-from-the-team-final.jpg.command', 9_000)]);
  await tell({ kind: 'messages', conversation: TALK, gap: false, messages: [odd] });
  const [start, end] = element('.chat-file-name', row(odd)).children;
  const card = element('.chat-file', row(odd)).getBoundingClientRect();
  assert(start.scrollWidth > start.clientWidth && end.textContent === '.jpg.command' && end.getBoundingClientRect().right <= card.right - 40, 'A long name’s end always shows');
}

export async function uncover(): Promise<void> {
  await click(textButton('Show', element('.chat-pane .chat-cover')));
  assert(document.querySelector('.chat-pane .chat-cover') === null && document.querySelectorAll('.chat-pane .chat-pics').length === 3 && document.querySelector('.chat-pane .chat-quote img') !== null, 'Asked once for each person');
  // With no words, what can be done with a message stands beside its pictures.
  const [shown, acts] = ['.chat-pics:first-child', '.slate-msg-actions'].map(each => element(`.slate-msg:has(.slate-msg-body > .chat-pics:first-child) ${each}`).getBoundingClientRect());
  assert(acts.left - shown.right === 4 && acts.top - shown.top === 2, `Beside them: ${acts.left - shown.right}, ${acts.top - shown.top}`);
  await tell({ kind: 'membership', id: 'another-server' });
  assert(document.querySelectorAll('.chat-pane .chat-cover').length === 2, 'A different membership has not asked to see these pictures');
  await tell({ kind: 'membership', id: 'dana' });
  assert(document.querySelector('.chat-pane .chat-cover') === null, 'The original membership remembers its own choice');
}

const SENT = [['staging-heap.zip', 19_200_000, 'kenji-mori', 12], ['mirror-list-twice.mov', 18_000_000, 'harbor/mirror', 3], ['start.cpuprofile', 14_000_000, 'harbor/mirror', 22]] as const;
const REPORTED = say(9, LEO, '10:08', '', [picture('odd.png', 900, 580), file('odd.zip', 9_000)]);
export async function reports(): Promise<void> {
  await tell({ kind: 'state', ...PEOPLE, reports: { waiting: [{ id: ID(60), about: LEO, joinedAt: at('08:00'), groups: 1, suspended: false, subject: 'message', where: { group: 'harbor/mirror', topic: 'General' },
    said: [{ from: LEO, text: '', files: REPORTED.files, sentAt: REPORTED.sentAt }], by: [{ github: ANA, reason: 'sexual', at: at('10:09') }] }], done: [] } });
  await go('#/chats/reports');
  same([texts('.chat-reports__said .chat-cover, .chat-request .chat-cover'), texts('.chat-request .chat-links__file')], [['The picture they sentShow'], ['odd.zip9.0 KB']], 'What an admin sees of it');
}

export async function space(): Promise<void> {
  await click(textButton('Show', element('.chat-request')));
  assert(document.querySelector('.chat-reports__pictures img') !== null, 'Once they ask');
  flushSync(() => root.render(<div className="settings-fixture" style={{ height: '100%', overflow: 'auto' }}><ChatSettings /></div>));
  await until(() => element('.settings-fixture').textContent?.includes('Connected') === true, 'The server');
  assert(texts('.setw-row').some(row => row.includes('Pictures and filesYou use 75 MB of your 300 MB')), 'How much they take');
  assert(document.querySelector('[aria-label="Cover pictures and offensive messages from people who aren’t friends"]') !== null, 'The switch says pictures too');
  await click(textButton('See what you sent'));
  same(last('listFiles'), { kind: 'listFiles', which: 'mine', page: 0 }, 'Asked for');
  await tell({ kind: 'listedFiles', which: 'mine', page: 0, count: 4, files: [...SENT.map(([name, bytes, to, day]) => ({ ...shared(TOLD[2], file(name, bytes)), to, sentAt: new Date(2026, 11, day, 9).getTime() })), { ...shared(TOLD[2], picture('IMG_2041.jpg', 1800, 2400)), to: 'ana-silva' }] });
  same(texts('.chat-sent__files > div', dialog()), ['staging-heap.zipkenji-mori · Dec 1219 MB', 'mirror-list-twice.movharbor/mirror · Dec 318 MB', 'start.cpuprofileharbor/mirror · Today14 MB', 'IMG_2041.jpgana-silva · Today412 KB'], 'The largest first, and where each went');
}

export async function free(): Promise<void> {
  await click(button('Delete staging-heap.zip', dialog()));
  const asks = element('.sh-confirm-dialog:not(.chat-sent)');
  same([texts('h2', asks), texts('.sh-confirm-dialog__body', asks)], [['Delete staging-heap.zip?'], ['It goes for everyone you sent it to.']], 'It asks first');
  await click(textButton('Delete', asks));
  same(last('dropFile')?.id, state.files['mine ']?.files[0].file.id, 'That one goes');
  await tell({ kind: 'listedFiles', which: 'mine', page: 0, count: 1, files: [{ ...shared(TOLD[2], { ...picture('huge.png', 900, 900), id: ID(999) }), to: 'ana-silva' }] });
  await until(() => document.querySelector('.chat-sent__files .chat-nopic') !== null, 'One that claims to be gigantic isn’t drawn');
}

export async function first(): Promise<void> {
  flushSync(() => root.render(<ChatsPage />));
  // Before any chat says who you are, a message of yours is from nobody the app knows.
  await tell({ kind: 'run' }, { kind: 'state', ...PEOPLE }, { kind: 'caughtUp' });
  await go(`#/chats/${ANA.id}`);
  await tell({ kind: 'sending', message: { id: ID(998), githubID: ANA.id, text: '', files: [picture('first.png', 900, 580)], sentAt: NOON } });
  same([document.querySelectorAll('.chat-pane .chat-pics').length, texts('.chat-pane .chat-ring').length, texts('.chat-pane .chat-cover')], [1, 1, []], 'Your own first picture isn’t covered');
}
