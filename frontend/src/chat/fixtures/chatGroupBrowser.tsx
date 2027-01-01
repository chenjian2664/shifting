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
import { NO_CHAT, type ChatAction, type ChatConversation, type ChatEvent, type ChatInvite, type ChatMessage, type ChatState, type ChatUpdate } from '@shifting/remote/contracts';
import { prDetail, timelineActivity, timelineComment } from '../../pulls/fixtures/pullRequest';
import type { ComposerItemDto, PullRequestRoute } from '../../types';
import ChatsPage from '../ChatsPage';
import { useReviewReceipts } from '../githubReplies';
import { seenChecks } from '../previews';
import '../../index.css';

const DANA = { id: 1002, login: 'dana-example' };
const KIM = { id: 1003, login: 'kim-example' };
const LEE = { id: 1004, login: 'lee-example' };
const MIRA = { id: 1005, login: 'mira-example' };
const NOON = new Date('2026-12-22T09:41').getTime();
const ID = (last: number) => `0b1c2d3e-1111-4222-8333-${String(last).padStart(12, '0')}`;
const [GROUP, GENERAL, CAP, DOCS, RELEASE, ASKED] = [1, 2, 3, 4, 5, 6].map(ID);
const LINK = 'https://github.com/harbor/mirror/pull/482#discussion_r77';
const REFUSED = 'GitHub says this review thread is locked.';

const root = timelineComment({ remoteId: 77, actor: 'lee-example', timestamp: '2026-12-21T16:58:00Z', body: 'MAX_WAIT should come from the mirror config, not a constant. Some mirrors are slow on purpose.' });
const pull = (...replies: string[]) => prDetail({ repo: 'harbor/mirror', number: 482, title: 'Cap the retry wait at 30 seconds', author: 'dana-example', state: 'merged', mergedAt: '2026-12-21T17:20:00Z',
  recentActivity: [timelineActivity({}, { path: 'src/net/retry.ts', line: 44, originalLine: 44, side: 'RIGHT', resolved: false, diffHunk: "@@ -42,2 +42,3 @@\n const url = mirror.url;\n+const MAX_WAIT = 30_000;\n+await sleep(Math.min(wait, MAX_WAIT));",
    comments: [root, ...replies.map((body, index) => timelineComment({ remoteId: 90 + index, inReplyToId: 77, actor: 'dana-example', body }))] })] });

const say = (number: number, from: typeof KIM, minutesAgo: number, text: string, more: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id: ID(100 + number), number, change: number, from, text, sentAt: NOON - minutesAgo * 60_000, deleted: false, reaches: [], reactions: [], ...more });
const topic = (id: string, name: string, messages: ChatMessage[], more: Partial<ChatConversation> = {}): ChatConversation => ({ id, status: 'open', members: [{ github: DANA, read: messages.at(-1)?.number ?? 0 }],
  topic: { group: GROUP, name, last: messages.at(-1)?.number ?? 0 }, unread: 0, mentions: 0, muted: false, pinned: false, pins: [], messages, whole: true, loading: false, past: null, threads: {}, latest: messages.at(-1)?.number ?? 0, change: 0, heard: 0, listed: true, ...more });
const REVIEW = say(4, LEE, 11, `Pasting this here so it doesn’t get lost before the cut:\n\n${LINK}`, { replies: { count: 1, lastNumber: 5, lastAt: NOON - 5 * 60_000, people: [KIM] } });
const EARLIER = say(5, KIM, 5, 'Agree. Per mirror, with 30 s as the default.', { thread: REVIEW.id, reaches: [LEE.id] });
const STATE: ChatState = { ...NO_CHAT, membership: 'dana', link: 'connected', people: { privacy: { messages: 'shared', requests: 'anyone', findable: true, receipts: true }, notifications: { direct: true, mentions: true, groups: false, showText: false },
  friends: [{ github: KIM, shared: 3 }, { github: MIRA, shared: 1 }], incoming: [], outgoing: [], blocked: [], room: { used: 0, most: 300_000_000 } },
groups: { [GROUP]: { id: GROUP, name: 'harbor/mirror maintainers', general: GENERAL, muted: false, pinned: false, listed: true, people: [{ github: DANA, admin: true }, { github: KIM, admin: false }, { github: LEE, admin: false }] } },
conversations: Object.fromEntries([
  topic(GENERAL, 'General', [say(1, KIM, 39, 'Release 1.8 is cut tomorrow at 10:00 UTC. Anything still open?', { reactions: [{ emoji: '👀', people: [LEE, DANA] }] }),
    say(2, LEE, 30, 'mira-example', { event: 'removed' }), say(3, DANA, 20, '@lee-example the cap is in harbor/mirror#482, and lee@example.com has the notes for @kim-example.', { reaches: [LEE.id, KIM.id] }), REVIEW,
    say(6, KIM, 2, '@dana-example can you take the docs?', { reaches: [DANA.id] })], { unread: 1, mentions: 1, members: [{ github: DANA, read: 5 }] }),
  topic(CAP, 'harbor/mirror#482 Cap the retry wait at 30 seconds', [say(1, KIM, 300, 'Merged.')], { unread: 2 }),
  topic(DOCS, 'harbor/mirror#455 Downloads never retry after a 503', [say(1, LEE, 400, 'Anyone on this?')]),
  topic(RELEASE, 'Release 1.8', [say(1, KIM, 500, 'Notes go here.')]),
].map(each => [each.id, each])) };
const INVITE: ChatInvite = { group: ID(9), name: 'retry-budgets', people: 12, friends: [KIM, MIRA], admins: [MIRA], from: MIRA, expiresAt: NOON + 6 * 86_400_000, joined: false };
const ITEMS: Record<string, ComposerItemDto[]> = { PR: [{ ref: 'pr:harbor/mirror#491', title: 'Document mirror timeouts and retries', number: '#491', where: 'harbor/mirror', at: '2026-12-22T08:00:00Z' },
  { ref: 'pr:harbor/mirror#482', title: 'Cap the retry wait at 30 seconds', number: '#482', where: 'harbor/mirror', at: '2026-12-22T07:00:00Z' }], ISSUE: [] };

const did: ChatAction[] = [];
/** What handing over the next things asked for waits for. */
let handed: Promise<void> = Promise.resolve();
const posted: unknown[][] = [];
let signedIn = DANA.login;
let accountId = 10;
let denied = 0;
let delayRead: Promise<void> | undefined;
let restoreLink = true;
const confirmations: { id: string; membership?: string }[] = [];
let checking = Promise.resolve();
let profileReads = 0;
let hear: (update: ChatUpdate) => void = () => undefined;
let updates = 1;
const tell = async (...events: ChatEvent[]) => { hear({ number: ++updates, events }); await settle(); };
const last = <K extends ChatAction['kind']>(kind: K) => did.findLast(action => action.kind === kind) as (ChatAction & { kind: K }) | undefined;
const box = (within: string) => element<HTMLTextAreaElement>(`${within} .agt-compose__input`);
const enter = (field: HTMLElement) => flushSync(() => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
const text = (selector: string) => element(selector).textContent ?? '';
let number = 10;

/** What main does with a message: it waits in the outbox until the server sends it back. */
async function reply(words: string, sentBack = true): Promise<ChatMessage> {
  changeInput(box('.chat-thread'), words);
  enter(box('.chat-thread'));
  const sent = last('send');
  assert(sent?.text === words && sent.thread === REVIEW.id && sent.conversation === GENERAL, `Sent in the thread: ${JSON.stringify(sent)}`);
  const { kind: _kind, ...message } = sent;
  await tell({ kind: 'sending', message: { ...message, sentAt: NOON } });
  const mine = say(++number, DANA, 0, words, { id: sent.id, thread: REVIEW.id });
  if (sentBack) await tell({ kind: 'messages', conversation: GENERAL, messages: [{ ...REVIEW, change: number, replies: { count: number - 9, lastNumber: number, lastAt: NOON, people: [DANA, KIM] } }, mine], gap: false });
  return mine;
}

function Page() {
  useReviewReceipts();
  return <ChatsPage />;
}

async function mount() {
  Date.now = () => NOON;
  document.hasFocus = () => true;
  const bridge: Record<string, unknown> = {
    getChat: async () => ({ number: 1, state: STATE }), onChat: (callback: typeof hear) => { hear = callback; return () => undefined; }, chat: async (action: ChatAction, guard?: { membership: string }) => {
      if (action.kind === 'posted') {
        confirmations.push({ id: action.id, membership: guard?.membership });
        if (!restoreLink) throw new Error('Chat disconnected');
      }
      did.push(action);
      await handed;
    },
    getDesktopGitHubViewer: async () => { profileReads++; await checking; return { accountId, login: signedIn }; },
    fetchPullRequestDetailByRef: async (_repo: string, asked: number, route?: PullRequestRoute) => {
      if (asked !== 482) throw new Error('Not Found');
      if (typeof route !== 'object' || route.accountId !== 10) {
        denied++;
        throw new Error('Not Found');
      }
      const detail = pull();
      if (delayRead !== undefined) detail.checkRuns = [{ remoteId: 1, name: 'Private check', status: null, conclusion: null, detailsUrl: null, source: null,
        startedAt: null, completedAt: new Date(NOON - 90_000).toISOString(), category: 'failing' }];
      return detail;
    },
    refreshPullRequestDetailByRef: async (_repo: string, _number: number, _checks: boolean, _comments: boolean, route?: PullRequestRoute) => {
      if (typeof route !== 'object' || route.accountId !== 10) throw new Error('Not Found');
      await delayRead;
      return { full: true, detail: pull(), status: null };
    },
    replyToReviewComment: async (...args: unknown[]) => {
      posted.push(args);
      if (posted.length === 2) throw new Error(REFUSED);
      const body = String(args[3]);
      const detail = pull('Something older', body);
      // The same words from a different person or on a different thread do not identify our reply.
      detail.recentActivity[0].payload.comments.push(timelineComment({ remoteId: 92, inReplyToId: 77, actor: KIM.login, body }));
      detail.recentActivity.push(timelineActivity({}, { comments: [timelineComment({ remoteId: 93, inReplyToId: 78, actor: DANA.login, body })] }));
      return detail;
    },
    fetchGitHubIssuePreview: async (_owner: string, _repo: string, asked: number) => ({ title: asked === 455 ? 'Downloads never retry after a 503' : 'Cap the retry wait at 30 seconds', body: '', author: 'kim-example', labels: [], updatedAt: '2026-12-22T09:20:00', state: 'open',
      pullRequest: asked === 482, htmlUrl: '', authorAvatarUrl: '' }),
    listWorkspaces: async () => [], searchComposerItems: async (kind: string, search: string) => ITEMS[kind].filter(item => `${item.title} ${item.number}`.toLowerCase().includes(search.toLowerCase())),
    openInAppBrowser: async () => undefined, getGitHubUserProfile: async () => null,
  };
  Object.assign(window, { bridge: new Proxy(bridge, { get: (known, name) => name in known ? known[name as string]
    : String(name).startsWith('on') ? () => () => undefined : async () => { throw new Error(`No ${String(name)}`); } }) });
  window.location.hash = `#/chats/topic/${GENERAL}`;
  const { host, root: page } = createFixtureRoot('main');
  host.style.cssText = 'position:fixed;inset:0;display:block';
  flushSync(() => page.render(<Page />));
  await until(() => host.querySelector('.chat-embed .lrc') !== null, 'The review comment’s card');

  return host;
}

export async function run(): Promise<{ passed: true }> {
  const host = await mount();
  // One row for the group, with what's new in any of its topics.
  assert(host.querySelectorAll('.slate-convo').length === 1 && /harbor\/mirror maintainers.*kim-example: @dana-example can you take the docs\?3$/s.test(text('.slate-convo')), `The group’s row: ${text('.slate-convo')}`);
  const tabs = [...host.querySelectorAll('.chat-topic')].map(tab => [...tab.querySelectorAll('.chat-cut, .slate-convo-unread')].map(part => part.textContent).join());
  assert(JSON.stringify(tabs) === JSON.stringify(['General,1', '#482 Cap the retry wait at 30 seconds,2', '#455 Downloads never retry after a 503', 'Release 1.8']), `The topics: ${JSON.stringify(tabs)}`);
  await until(() => host.querySelector('.chat-topic .agt-pr-icon.is-merged') !== null && host.querySelector('.chat-topic .chat-issue.is-open') !== null, 'What each topic is about shows its state');
  assert(text('.slate-sysmsg').includes('lee-example removed mira-example'), 'What happened to the group is a line in it');
  const named = [...host.querySelectorAll('.slate-mention')].map(each => `${each.textContent}${each.hasAttribute('data-self') ? ' you' : ''}`);
  assert(JSON.stringify(named) === JSON.stringify(['@lee-example', '@kim-example', '@dana-example you']), `Names, but not an address: ${JSON.stringify(named)}`);
  assert(/1 replyLast reply/.test(text('.slate-thread')), `The thread under its message: ${text('.slate-thread')}`);
  const read = last('read');
  assert(read?.conversation === GENERAL && read.number === 6, `Read as it shows: ${JSON.stringify(read)}`);
  return { passed: true };
}

/** Yours end where the box under them does, the others' start under their names, and what can be done with one stands beside its bubble. */
export async function sides(): Promise<void> {
  const place = (selector: string) => element(`.chat-pane ${selector}`).getBoundingClientRect();
  const box = place('.agt-compose');
  const [theirs, theirName, theirActs] = [place('.slate-msg:not(.is-mine) .chat-bubble'), place('.slate-msg:not(.is-mine) .slate-msg-author'), place('.slate-msg:not(.is-mine) .slate-msg-actions')];
  const [mine, myActs] = [place('.is-mine .chat-bubble'), place('.is-mine .slate-msg-actions')];
  assert(Math.abs(mine.right - box.right) < 1 && mine.left > theirs.left + 100, `Yours at the right: ${mine.left} to ${mine.right}, over a box to ${box.right}`);
  assert(Math.abs(theirs.left - theirName.left) < 1 && theirs.right < box.right - 100, `Theirs at the left: ${theirs.left} to ${theirs.right}, under a name at ${theirName.left}`);
  assert(theirActs.left - theirs.right === 4 && mine.left - myActs.right === 4, `Beside each: ${theirActs.left - theirs.right} and ${mine.left - myActs.right}`);
  assert(text('.chat-pane .is-mine .slate-msg-author') === 'You' && element('.chat-pane .is-mine .slate-msg-gutter').childElementCount === 0, 'Yours need no name or face');
}

/** After `@`, the people in the group but you. */
export async function mention(): Promise<void> {
  changeInput(box('.chat-pane'), 'Thanks @');
  await settle();
  assert([...document.querySelectorAll('.agt-mentions [role=option] strong')].map(each => each.textContent).join() === 'kim-example,lee-example', 'The others in the group');
}

export async function thread(): Promise<void> {
  changeInput(box('.chat-pane'), 'Thanks @le');
  await settle();
  enter(box('.chat-pane'));
  assert(box('.chat-pane').value === 'Thanks @lee-example ', `Enter names them: ${box('.chat-pane').value}`);
  changeInput(box('.chat-pane'), '');

  element<HTMLButtonElement>('.slate-thread').click();
  await until(() => last('older') !== undefined, 'The thread is asked for as it opens');
  assert(last('older')?.thread === REVIEW.id, 'That thread');
  const attempts = () => did.filter(action => action.kind === 'older').length;
  const first = attempts();
  await tell({ kind: 'loadFailed', conversation: GENERAL, thread: REVIEW.id, before: Number.MAX_SAFE_INTEGER });
  textButton('Couldn’t load replies. Try again').click();
  await until(() => attempts() === first + 1, 'Retry requested the missing page');
  await tell({ kind: 'loading', conversation: GENERAL, thread: REVIEW.id }, { kind: 'messages', conversation: GENERAL, thread: REVIEW.id, messages: [EARLIER], gap: false, before: Number.MAX_SAFE_INTEGER });
  assert(text('.chat-thread .chat-log').includes('Per mirror, with 30 s as the default.'), 'Its replies');
  assert(!text('.chat-pane .chat-log').includes('Per mirror'), 'Which stay out of the topic');
  await until(() => document.querySelector('.chat-also') !== null, 'A review comment can be answered on GitHub too');
  assert(text('.chat-also') === 'Also reply on GitHub as dana-example, on harbor/mirror #482', `It names where: ${text('.chat-also')}`);

  // GitHub takes no files from an app.
  const picked = new DataTransfer();
  picked.items.add(new File(['one'], 'waits.log'));
  box('.chat-thread').dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: picked }));
  await until(() => text('.chat-also') === 'Also reply on GitHub as dana-example, without the file', 'It says what stays here');
  button('Leave out waits.log').click();
  await settle();

  // The box is off until you tick it, and off means GitHub hears nothing.
  await reply('Only for us here.');
  assert(posted.length === 0, 'Nothing goes to GitHub unasked');

  element<HTMLInputElement>('.chat-also input').click();
  await settle();
  const mine = await reply('I’ll add `retry.maxWait` before the cut.', false);
  assert(posted.length === 0, 'Nothing goes to GitHub before the chat has it');
  await tell({ kind: 'messages', conversation: GENERAL, messages: [mine], gap: false });
  await until(() => last('posted') !== undefined, 'The chat hears where it went');
  assert(JSON.stringify(posted[0]) === JSON.stringify(['harbor/mirror', 482, 77, mine.text, { desktopAccountId: 10 }]), `The same words, to that thread: ${JSON.stringify(posted[0])}`);
  assert(last('posted')?.id === mine.id && last('posted')?.url === 'https://github.com/harbor/mirror/pull/482#discussion_r91', `The new comment: ${JSON.stringify(last('posted'))}`);
  assert(text('.chat-thread .chat-log').includes('You also posted this to the review thread on #482'), 'A line says so');

  await tell({ kind: 'messages', conversation: GENERAL, messages: [{ ...mine, change: ++number, posted: last('posted')?.url }], gap: false });
  assert(window.localStorage.getItem(`shifting.chat-reply dana ${mine.id}`) === null, 'The chat acknowledgement clears the receipt');
  await reply('One more: the default stays 30 s.');
  await until(() => text('.chat-thread .chat-log').includes(`Not posted on GitHub: ${REFUSED}`), 'GitHub’s refusal, with why');
  assert(text('.chat-thread .chat-log').includes('One more: the default stays 30 s.') && did.filter(action => action.kind === 'posted').length === 1, 'The chat message stays, and nobody is told it’s on GitHub');

  // Who wrote the message moves its link to the same numbers in another repository, and back: the tick was for the first alone.
  assert(element<HTMLInputElement>('.chat-also input').checked, 'The tick stays from reply to reply');
  for (const repo of ['other/place', 'harbor/mirror']) {
    await tell({ kind: 'messages', conversation: GENERAL, messages: [{ ...REVIEW, change: ++number, text: REVIEW.text.replace('harbor/mirror', repo) }], gap: false });
    await until(() => document.querySelector('.chat-also')?.textContent?.endsWith(`on ${repo} #482`) === true, `The box names ${repo}`);
    assert(!element<HTMLInputElement>('.chat-also input').checked, `The tick was not for ${repo}`);
    const here = await reply('This one is for us here.', false);
    await tell({ kind: 'messages', conversation: GENERAL, messages: [here], gap: false });
    assert(posted.at(2) === undefined, `Nothing more goes to GitHub: ${JSON.stringify(posted.at(2))}`);
  }
}

export async function interrupt(): Promise<void> {
  element<HTMLInputElement>('.chat-also input').click();
  await settle();
  for (const change of [{ text: 'Edited in chat.' }, { deleted: true, text: '' }, { posted: 'https://github.com/harbor/mirror/pull/482#discussion_r103' }]) {
    const profile = Promise.withResolvers<void>();
    checking = profile.promise;
    const before = profileReads;
    const mine = await reply('Check the current message first.');
    await until(() => profileReads > before, 'The chat echo started the sign-in check');
    await tell({ kind: 'messages', conversation: GENERAL, messages: [{ ...mine, ...change, change: ++number }], gap: false });
    profile.resolve();
    await settle();
    assert(posted.length === 2 && did.filter(action => action.kind === 'posted').length === 1, 'No write or confirmation for a superseded reply');
    if (change.text === 'Edited in chat.') {
      assert(text('.chat-thread').includes('GitHub reply interrupted'), 'Changed words require review');
      textButton('Dismiss').click();
      await settle();
    }
    assert(!text('.chat-thread').includes('GitHub reply interrupted'), 'No pending notice for a dismissed, deleted or confirmed reply');
  }
  const changed = await reply('Only as the original account.', false);
  signedIn = LEE.login;
  await tell({ kind: 'messages', conversation: GENERAL, messages: [changed], gap: false });
  await until(() => text('.chat-thread').includes('GitHub reply interrupted'), 'A different sign-in requires review');
  assert(posted.length === 2, 'No comment from the other account');
  signedIn = DANA.login;
  const waiting = await reply('Waiting for chat confirmation.', false);
  window.sessionStorage.setItem('pending-chat', JSON.stringify(waiting));
  changeInput(box('.chat-thread'), 'Next draft, same member');
  await settle();
}

export async function reopen(): Promise<void> {
  const waiting = JSON.parse(window.sessionStorage.getItem('pending-chat') ?? 'null') as ChatMessage;
  STATE.outbox = [{ id: waiting.id, conversation: GENERAL, thread: REVIEW.id, text: waiting.text, sentAt: NOON, unsent: false }];
  await mount();
  element<HTMLButtonElement>('.slate-thread').click();
  await until(() => last('older') !== undefined, 'The thread opens again');
  await tell({ kind: 'loading', conversation: GENERAL, thread: REVIEW.id }, { kind: 'messages', conversation: GENERAL, thread: REVIEW.id, messages: [EARLIER], gap: false, before: Number.MAX_SAFE_INTEGER });
  const notice = () => text('.chat-thread').includes('GitHub reply interrupted for dana-example');
  await until(notice, 'The original account is named beside the restored message');
  assert(box('.chat-thread').value === 'Next draft, same member', 'The same sign-in recovers its unsent draft after restart');
  assert(element<HTMLAnchorElement>('.chat-thread .slate-sysmsg a').href === LINK, 'The original destination is saved');
  await tell({ kind: 'messages', conversation: GENERAL, messages: [waiting], gap: false });
  assert(notice() && posted.length === 0, 'A late echo cannot post after restart');
  textButton('Dismiss').click();
  await until(() => !notice(), 'The interruption notice can be dismissed');
}

/** With little room the thread takes the chat's place. */
export async function narrow(): Promise<void> {
  await until(() => getComputedStyle(element('.chat-pane')).display === 'none', 'The thread alone');
  const log = element('.chat-thread .chat-log');
  assert(log.scrollWidth <= log.clientWidth, `Nothing scrolls sideways: ${log.scrollWidth} in ${log.clientWidth}`);
}

export async function details(): Promise<void> {
  button('Close thread').click();
  await settle();
  button('Group details').click();
  await settle();
  assert([...document.querySelectorAll('.chat-member')].map(row => [...row.querySelectorAll('.chat-cut, .chat-small')].map(part => part.textContent).join(' ').trim()).join() === 'dana-example You · Admin,kim-example,lee-example', 'Who is in it');
  textButton('Make a link').click();
  assert(JSON.stringify(last('link')) === JSON.stringify({ kind: 'link', group: GROUP, days: 7 }), 'A link for a week');
  await tell({ kind: 'linked', group: GROUP, code: 'AbCdEfGhIjKlMnOpQrStUv' }, { kind: 'group', ...STATE.groups[GROUP], link: { from: DANA, expiresAt: NOON + 7 * 86_400_000 } });
  assert(textButton('Copy link') !== null && text('.chat-link-form').includes('Works until Dec 29 · made by dana-example'), `The link: ${text('.chat-link-form')}`);
  button('More about kim-example').click();
  await settle();
  const items = [...document.querySelectorAll('.work-menu:popover-open [role=menuitem]')].map(item => item.textContent);
  assert(items.join() === 'Message,Open GitHub profile,Make admin,Remove from group', `What an admin can do: ${items.join()}`);
  button('More about kim-example').click();
  await settle();
}

/** A topic about a pull request that has one already opens that one; a new subject starts one. */
export async function start(): Promise<void> {
  button('New topic').click();
  await until(() => document.querySelectorAll('.chat-share .chat-pick').length === 2, 'What Shifting has stored');
}

export async function started(): Promise<void> {
  const field = () => element<HTMLInputElement>('.chat-share input');
  const submit = () => flushSync(() => { element<HTMLFormElement>('.chat-share form').requestSubmit(); });
  changeInput(field(), 'https://github.com/harbor/mirror/pull/482');
  await until(() => document.querySelectorAll('.chat-share .chat-pick').length === 1, 'The one the address names');
  submit();
  await until(() => window.location.hash === `#/chats/topic/${CAP}`, 'The topic about it is there already');
  assert(last('newTopic') === undefined, 'So none is started');
  button('New topic').click();
  await settle();
  changeInput(field(), 'Security reports');
  await settle();
  submit();
  const asked = last('newTopic');
  assert(asked?.group === GROUP && asked.name === 'Security reports', `A new subject: ${JSON.stringify(asked)}`);
  const { messages: _messages, whole: _whole, loading: _loading, threads: _threads, latest: _latest, change: _change, heard: _heard, listed: _listed, ...frame } = topic(asked.id, 'Security reports', []);
  await tell({ kind: 'conversation', ...frame });
  await until(() => window.location.hash === `#/chats/topic/${asked.id}` && document.querySelector('.chat-share') === null, 'It opens once the server has it');
}

export async function group(): Promise<void> {
  button('New chat').click();
  await settle();
  textButton('New group').click();
  await settle();
  changeInput(element<HTMLInputElement>('.chat-share input[type=text]'), 'Retry budgets');
  element<HTMLInputElement>('.chat-share input[type=checkbox]').click();
  await settle();
}

export async function join(): Promise<void> {
  const slow = Promise.withResolvers<void>();
  handed = slow.promise;
  for (let press = 0; press < 2; press++) {
    flushSync(() => { element<HTMLFormElement>('.chat-share form').requestSubmit(); });
    await settle();
  }
  assert(did.filter(action => action.kind === 'newGroup').length === 1 && textButton('Make group').ariaBusy === 'true', 'A second Enter makes no second group');
  handed = Promise.resolve();
  slow.resolve();
  await settle();
  const asked = last('newGroup');
  assert(asked?.name === 'Retry budgets' && asked.githubIDs.join() === String(KIM.id), `The new group: ${JSON.stringify(asked)}`);
  textButton('Cancel').click();
  const code = 'ZyXwVuTsRqPoNmLkJiHgFe';
  window.location.hash = `#/chats/join/${code}`;
  await until(() => last('look')?.code === code, 'The link is looked at');
  await tell({ kind: 'looked', code });
  assert(text('.chat-join').includes('This link doesn’t work'), 'A dead link says so');
  await tell({ kind: 'looked', code, invite: INVITE });
  assert(/mira-example invites you.*retry-budgets.*12 people.*kim-example and 1 other friend are in it.*Admin: mira-example.*Link works until Dec 28/s.test(text('.chat-join')), `The invite: ${text('.chat-join')}`);
}

export async function joined(): Promise<void> {
  textButton('Join group').click();
  assert(last('join') !== undefined, 'Joined on the click');
  const { messages: _messages, whole: _whole, loading: _loading, threads: _threads, latest: _latest, change: _change, heard: _heard, listed: _listed, ...frame } = topic(ASKED, 'General', []);
  await tell({ kind: 'group', id: INVITE.group, name: INVITE.name, general: ASKED, people: [{ github: MIRA, admin: true }, { github: DANA, admin: false }], muted: false, pinned: false }, { kind: 'conversation', ...frame, topic: { group: INVITE.group, name: 'General', last: 0 } });
  await until(() => window.location.hash === `#/chats/topic/${ASKED}` && text('.chat-head h2') === 'retry-budgets', 'The group opens');
}

async function openReview() {
  await mount();
  element<HTMLButtonElement>('.slate-thread').click();
  await until(() => last('older') !== undefined, 'The thread opens');
  await tell({ kind: 'loading', conversation: GENERAL, thread: REVIEW.id },
    { kind: 'messages', conversation: GENERAL, thread: REVIEW.id, messages: [EARLIER], gap: false, before: Number.MAX_SAFE_INTEGER });
  await until(() => document.querySelector('.chat-also') !== null, 'The review comment can be answered');
  element<HTMLInputElement>('.chat-also input').click();
  await settle();
}

export async function changedAccount(): Promise<boolean> {
  const previous = Promise.withResolvers<void>();
  delayRead = previous.promise;
  await openReview();
  const card = () => text('.chat-thread').includes('MAX_WAIT should come from');
  const checks = () => seenChecks('harbor/mirror#482');
  assert(card() && checks()?.checks[0] === 'Private check', 'The first viewer sees the comment and failing check');
  const mine = await reply('For the original sign-in.', false);
  // Even a second profile with the same displayed login must not inherit confirmation.
  accountId = 20;
  await tell({ kind: 'messages', conversation: GENERAL, messages: [mine], gap: false });
  await until(() => text('.chat-thread').includes('GitHub reply interrupted'), 'A new account ID requires review');
  assert(posted.length === 0, 'No GitHub write under the other account');

  window.dispatchEvent(new Event('shifting:github-account-changed'));
  await until(() => denied > 0 && !card(), 'The new account cannot read the old comment');
  previous.resolve();
  await settle();
  assert(!card() && checks() === undefined && !text('.chat-thread').includes('retry.ts') && document.querySelector('.chat-also') === null, 'A late refresh cannot restore the preview or reply option');
  return true;
}

export async function discardAndCover(): Promise<boolean> {
  await openReview();
  const mine = await reply('Keep this in chat.', false);
  await tell({ kind: 'unsent', id: mine.id });
  textButton('Discard').click();
  await settle();
  assert(text('.chat-thread').includes('Discarded'), 'The discard can still be undone');
  await tell({ kind: 'messages', conversation: GENERAL, messages: [mine], gap: false });
  assert(posted.length === 0 && text('.chat-thread').includes('GitHub reply interrupted'), 'The late echo needs manual review');
  assert(!text('.chat-thread').includes('Discarded'), 'A chat message already delivered no longer offers Undo');
  textButton('Dismiss').click();
  await settle();

  const again = await reply('Undo before the echo.', false);
  await tell({ kind: 'unsent', id: again.id });
  textButton('Discard').click();
  await settle();
  textButton('Undo', element(`.chat-thread [id="${again.id}"]`)).click();
  await settle();
  await tell({ kind: 'messages', conversation: GENERAL, messages: [again], gap: false });
  await until(() => last('posted')?.id === again.id, 'Undo restored the original choice');
  assert(posted.at(0)?.[3] === again.text && posted.at(1) === undefined, 'Only the restored reply reached GitHub');

  const url = LINK.replace('r77', 'r82');
  await tell({ kind: 'messages', conversation: GENERAL, gap: false, messages: [{ ...EARLIER, change: ++number, posted: url }] });
  const link = () => document.querySelector(`.chat-thread a[href="${url}"]`) !== null;
  assert(link(), 'The GitHub link is visible with the reply');
  const hide = async (block: boolean) => {
    const people = STATE.people;
    if (people === null) throw new Error('Missing people');
    await tell({ kind: 'state', ...people, ...(block ? { blocked: [LEE, KIM].map(github => ({ github, shared: 1 })) }
      : { reported: [EARLIER, REVIEW].map(message => ({ message: message.id, standing: 'waiting' as const })) }) });
    assert(!link() && document.querySelector('.chat-also') === null, 'The cover hides the external link and reply option');
  };
  await hide(false);
  textButton('Show', element(`.chat-thread [id="${EARLIER.id}"]`)).click();
  await until(link, 'Showing the reply also shows its link');
  await hide(true);
  return true;
}

export async function loseConfirmation(): Promise<boolean> {
  await openReview();
  restoreLink = false;
  const mine = await reply('Save only the confirmed link.');
  await until(() => confirmations.length === 1, 'First confirmation was attempted');
  assert(posted.length === 1 && last('posted') === undefined, 'GitHub succeeded but chat missed the link');
  window.sessionStorage.setItem('confirm-message', JSON.stringify(mine));
  return true;
}

export async function retryConfirmation(): Promise<void> {
  const mine = JSON.parse(window.sessionStorage.getItem('confirm-message') ?? 'null') as ChatMessage;
  const key = `shifting.chat-reply dana ${mine.id}`;
  const url = LINK.replace('r77', 'r91');
  const elsewhere = `shifting.chat-reply second ${ID(990)}`;
  window.localStorage.setItem(elsewhere, JSON.stringify({ url }));
  await mount();
  await until(() => last('posted')?.id === mine.id, 'The link is retried without opening its thread');
  assert(last('posted')?.url === url && confirmations[0].membership === 'dana' && confirmations.length === 1, 'Only the original enrollment can confirm its link');
  assert(window.localStorage.getItem(key) !== null, 'Sending the link is not acknowledgement');
  const { id, status, members, topic, unread, mentions, muted, pinned } = STATE.conversations[GENERAL];
  const reconnect = () => tell({ kind: 'link', link: 'connecting' }, { kind: 'run' }, { kind: 'link', link: 'connected' },
    { kind: 'group', ...STATE.groups[GROUP] }, { kind: 'conversation', id, status, members, topic, unread, mentions, muted, pinned }, { kind: 'caughtUp' });
  await reconnect();
  const attempts = () => confirmations.length;
  assert(attempts() === 2, 'Reconnect retries a missing acknowledgement');
  await tell({ kind: 'messages', conversation: GENERAL, gap: false, messages: [{ ...mine, posted: url, change: ++number }] });
  await reconnect();
  assert(window.localStorage.getItem(key) === null && attempts() === 2 && posted.length === 0, 'Acknowledgement ends retries, with no GitHub write on restart');
}
