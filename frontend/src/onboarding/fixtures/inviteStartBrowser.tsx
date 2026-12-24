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
import { parseSignIn, NO_CHAT, type ChatAction, type ChatEvent, type ChatMessage, type ChatPeople, type ChatUpdate, type RemoteAccount, type RemoteInvitation, type RemoteInviteWaiting, type RemoteServerJoin,
  type RemoteServerStatus } from '@shifting/remote/contracts';
import App from '../../App';
import { createPreviewBridge } from '../../agents/fixtures/previewBridge';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { assert, changeInput, element, settle, showPage, textButton, until } from '../../fixtures/harness';
import type { PartProgress, SetupPreferencesDto } from '../../types';
import WorkChoice from '../../WorkChoice';
import InviteGate from '../InviteStart';
import '../../index.css';

const [SERVER, CODE] = ['cloud.example.com', 'K7PM-4XQ2-VRTN-9HBE'];
const [JANE, SAM] = [{ id: 1002, login: 'jane-example' }, { id: 1003, login: 'sam-example' }];
const NOON = new Date('2026-12-24T14:02').getTime();
const TALK = '0b1c2d3e-1111-4222-8333-000000000001';
const MB = 1024 * 1024;
const PEOPLE: ChatPeople = { privacy: { messages: 'shared', requests: 'anyone', findable: true, receipts: true, cover: true }, notifications: { direct: true, mentions: true, groups: false, showText: false },
  friends: [], incoming: [], outgoing: [], blocked: [], admins: [], reported: [] };
const LINK = `shifting://sign-in?server=${SERVER}`;
const ANSWER = `shifting://join?server=${SERVER}&invite=ABCD-EFGH-JKLM-NPQR`;

/** What the window asked of the Mac and the server, in order. */
const did: string[] = [];
let waiting: RemoteInviteWaiting | null = null;
let answer: string | null = null;
let heard: () => void = () => undefined;
let hear: (update: ChatUpdate) => void = () => undefined;
let updates = 1;
let engine: PartProgress | null = null;
let engineMoves: (progress: PartProgress) => void = () => undefined;
let status: RemoteServerStatus | null = null;
const invitation: RemoteInvitation = { email: 'sam@example.com', admin: false };
let setup: SetupPreferencesDto = { step: 'APPEARANCE', assistantEnabled: false };
const account = (more: Partial<RemoteAccount>): RemoteServerStatus => ({ host: SERVER, email: 'sam@example.com', name: 'Studio Mac', state: 'connected', hasChat: true, joining: null, admin: false,
  account: { email: 'sam@example.com', admin: false, mostDevices: 10, waiting: [], devices: [], ...more } });

const text = () => document.body.innerText.replace(/\s+/g, ' ');
const has = (label: string) => [...document.querySelectorAll('button')].some(each => each.textContent?.trim() === label);
const click = async (label: string) => { flushSync(() => textButton(label).click()); await settle(); };
const same = (found: unknown, expected: unknown, what: string) => assert(JSON.stringify(found) === JSON.stringify(expected), `${what}: ${JSON.stringify(found)}`);
const tell = async (...events: ChatEvent[]) => { hear({ number: ++updates, events }); await settle(); };
const steps = () => [...document.querySelectorAll('.setup-sidebar li')].map(step => `${step.querySelector('svg') === null ? step.textContent : `done ${step.textContent}`}${step.hasAttribute('aria-current') ? ' now' : ''}`);
const downloads = async (state: PartProgress['state'], received = 0, error?: string) => {
  engine = { name: 'engine', state, received: received * MB, total: state === 'failed' ? 0 : 120 * MB, ...(error === undefined ? {} : { error }) };
  engineMoves(engine);
  await settle();
};
/** Main keeps a link clicked elsewhere, or a pasted one, and says so. */
const comes = async (next: RemoteInviteWaiting) => { waiting = next; heard(); await settle(); };

const bridge: Record<string, unknown> = {
  ...createPreviewBridge('workspace'),
  remoteInviteWaiting: async () => waiting,
  takeRemoteInvite: async (only?: boolean) => { const link = answer ?? (only === true ? null : waiting?.link ?? null); answer = null; return link; },
  onRemoteInvite: (callback: () => void) => {
    const before = heard;
    heard = () => { before(); callback(); };
    return () => { heard = before; };
  },
  pasteRemoteInvite: async (pasted: string) => {
    if (parseSignIn(pasted) === null) return false;
    did.push('pasted');
    await comes({ link: pasted.trim(), later: false });
    return true;
  },
  leaveRemoteInvite: async (later: boolean) => { did.push(later ? 'later' : 'through'); waiting = later && waiting !== null ? { ...waiting, later } : null; },
  remoteSignInServer: async () => null, signInToRemote: async (host: string, code?: string) => { did.push(`browser ${host}${code === undefined ? '' : ` ${code}`}`); },
  checkRemoteCode: async () => { did.push('check'); return invitation; }, getRemoteServer: async () => structuredClone(status),
  setRemoteServer: async (join: RemoteServerJoin | null) => {
    did.push(join === null ? 'sign out' : `join ${join.host} as ${join.name}`);
    status = join === null ? null : { ...account({}), state: 'connecting', joining: 'code' };
    return structuredClone(status);
  },
  computerName: async () => 'Studio Mac', readCompanion: async () => { throw new Error('No backend yet'); },
  parts: { list: async () => engine === null ? [] : [{ name: 'engine', ready: false, installed: null, progress: engine }], fetch: async () => { did.push('download'); await downloads('downloading', 0); }, remove: async () => undefined,
    onChanged: (callback: typeof engineMoves) => { engineMoves = callback; return () => undefined; } },
  getChat: async () => ({ number: 1, state: { ...NO_CHAT, link: 'off' } }), onChat: (callback: typeof hear) => { hear = callback; return () => undefined; },
  chat: async (action: ChatAction) => { did.push(action.kind === 'settings' ? `messages ${action.privacy.messages}` : action.kind); },
  turnChat: async (on: boolean) => { did.push(`chat ${on ? 'on' : 'off'}`); status = { ...account({ github: SAM }), chat: on }; await tell({ kind: 'link', link: on ? 'connecting' : 'off' }); return status; },
  chooseWork: async (where: string) => { did.push(`work on ${where}`); },
  hasPat: async () => false, listHostingAccounts: async () => [], getSetupPreferences: async () => setup, saveSetupPreferences: async (value: SetupPreferencesDto) => { setup = value; return value; },
  getAppPreferences: async () => ({ theme: 'SYSTEM', taskRetentionDays: 7, recentRetentionDays: 14, prWarmCount: 30, autoMergeDelayMinutes: 60, focusWindowDays: 2 }),
  getDevelopmentAutomation: async () => ({ level: 'DRAFT_PR', ciLaneId: null }), getAssistantPermissions: async () => ({ startTasks: false, answerTasks: false, changeWork: false,
    changePullRequests: true, decideForMe: true, todayPicks: true, readAsks: true, quietFinishes: true }),
  getInAppBrowserState: async () => ({ tabs: [], activeTabId: null, spaces: [{ id: 'default', name: 'Work' }], linksSpace: null }),
  getWindowState: async () => ({ fullScreen: false, focused: true }), listWorkspaces: async () => [], listJiraConnections: async () => [], listJiraAttention: async () => [],
  getGitHubUserProfile: async () => { throw new Error('No GitHub sign-in here'); }, controlWindow: async () => undefined, stopFindInPage: async () => undefined, updatedTo: null, clientHost: null, workRuns: 'mac', titleBar: false,
};

let fixture: ReturnType<typeof createFixtureRoot>;
const show = (page: React.ReactNode) => {
  fixture = createFixtureRoot('main');
  fixture.host.style.cssText = 'position:fixed;inset:0;display:block';
  flushSync(() => fixture.root.render(page));
};

/** Shifting opened without the link: the question it always asks, and the small way in. */
export async function run(): Promise<{ passed: true }> {
  Date.now = () => NOON;
  document.hasFocus = () => true;
  showPage();
  Object.assign(window, { bridge: new Proxy(bridge, { get: (known, name) => name in known ? known[name as string]
    : String(name).startsWith('on') ? () => () => undefined : async () => { throw new Error(`No ${String(name)}`); } }) });
  show(<InviteGate><WorkChoice /></InviteGate>);
  await until(() => has('Open your invite'), `The first page: ${text()}`);
  assert(text().includes('Where should your work run?') && text().includes('Did someone invite you to chat?'), `The way in: ${text()}`);
  return { passed: true };
}

export async function byHand(): Promise<void> {
  await click('Open your invite');
  assert(text().includes('Open your invite On the page your friend’s link opened, click Open Shifting. Or paste the link here.') && text().includes('Nothing is downloaded yet.'), `By hand: ${text()}`);
  same(steps(), ['1Sign in now', '2Turn on chat'], 'Its steps');
  assert(document.activeElement === element('input[aria-label="Invite link"]'), 'The field is ready for the link');
}

export async function wrong(): Promise<void> {
  changeInput(element<HTMLInputElement>('input[aria-label="Invite link"]'), 'https://example.com/');
  await click('Continue');
  assert(text().includes('That isn’t an invite. One looks like https://shifting.example.com/invite/K7PM-…') && element('input[aria-label="Invite link"]').getAttribute('aria-invalid') === 'true', `Something else: ${text()}`);
}

export async function pasted(): Promise<void> {
  await click('Back');
  assert(text().includes('Where should your work run?'), 'Back to where it came from');
  await click('Open your invite');
  same(did.splice(0), [], 'Nothing happened yet');
  // A link clicked elsewhere shows the same page as a pasted one, which brings its code along.
  changeInput(element<HTMLInputElement>('input[aria-label="Invite link"]'), ` https://${SERVER}/invite/${CODE.toLowerCase()} `);
  await click('Continue');
  await until(() => has('Sign in'), `The invite: ${text()}`);
  await click('Sign in');
  same(did.splice(0), ['pasted', `browser ${SERVER} ${CODE}`], 'The browser gets the code');
  await click('Cancel');
}

export async function invited(): Promise<void> {
  await comes({ link: LINK, later: false });
  await downloads('downloading', 48);
  await until(() => has('Sign in'), `The invite: ${text()}`);
  assert(text().includes(`You’re invited to ${SERVER} Sign in with Google or GitHub. Your browser opens for that, and it has your invite.`), `Whose server: ${text()}`);
  assert(text().includes('Getting Shifting ready 48 MB of 120 MB') && has('Set up all of Shifting first'), `Meanwhile: ${text()}`);
  same(steps(), ['1Sign in now', '2Turn on chat'], 'Its steps');
}

/** A sign-in nobody started here only shows whose it is, and waits. */
export async function stranger(): Promise<void> {
  answer = ANSWER;
  heard();
  await until(() => has('Connect'), `A link of someone else’s: ${text()}`);
  same(did.splice(0), ['check'], 'It joins nothing by itself');
}

export async function browsing(): Promise<void> {
  await click('Cancel');
  await click('Sign in');
  assert(text().includes('Waiting for your browser…') && !has('Sign in'), `It waits in the button’s place: ${text()}`);
  await click('Open again');
  same(did.splice(0), [`browser ${SERVER}`, `browser ${SERVER}`], 'The browser opens again');
  await click('Cancel');
  assert(has('Sign in') && !text().includes('Waiting'), 'Cancelled, it’s as before');
  await click('Sign in');
  did.length = 0;
}

/** Back from the browser it goes on by itself, to who may write to them. */
export async function back(): Promise<void> {
  answer = ANSWER;
  heard();
  await until(() => text().includes('Connecting…'), `Joining: ${text()}`);
  same(did.splice(0), ['check', `join ${SERVER} as Studio Mac`], 'This Mac started it, so it joins');
  status = account({ github: SAM, invitedBy: JANE });
  await downloads('downloading', 96);
  await until(() => has('Turn on chat'), `The second step: ${text()}`);
  assert(text().includes('jane-example invited you to chat Turn it on and you two are friends. Who else can message you'), `Whose invite: ${text()}`);
  same(steps(), ['done Sign in', '2Turn on chat now'], 'Its steps');
  assert(!has('Not now') && !text().includes('What people see') && !text().includes('Connected') && has('Set up all of Shifting first'), 'Only what’s left to ask');
}

export async function turned(): Promise<void> {
  flushSync(() => element<HTMLInputElement>('input[value="friends"]').click());
  await click('Turn on chat');
  // Shifting starts again only once the server knows who may write.
  assert(!did.includes('through') && !text().includes('Almost there'), `Too early: ${did.join()}`);
  await tell({ kind: 'link', link: 'connected' }, { kind: 'state', ...PEOPLE });
  await until(() => text().includes('Almost there'), `Through: ${text()}`);
  same(did.splice(0), ['chat on', 'messages friends', 'through'], 'In this order');
  assert(text().includes('Shifting gets what it runs on, once. Then your chat opens by itself.'), `What’s left: ${text()}`);
  same([localStorage.getItem('shifting.first-chat'), steps()], [`#/chats/${JANE.id}`, ['done Sign in', 'done Turn on chat']], 'The next start opens the chat');
}

export async function stopped(): Promise<void> {
  await downloads('failed', 0, 'The download stopped. Check your connection, then try again.');
  assert(text().includes('The download stopped. Check your connection, then try again.') && document.querySelector('progress') === null, `Why it stopped: ${text()}`);
}

export async function again(): Promise<void> {
  await click('Try again');
  same(did.splice(0), ['download'], 'Another try');
  assert(document.querySelector('progress') !== null, 'It’s on its way again');
  // The link clicked once more, with chat on, asks nothing.
  await comes({ link: LINK, later: false });
  assert(text().includes('Almost there'), 'It stays where it was');
}

/** Put off, the invite leaves the page to what it would show without it, and comes back when its link is clicked again. */
export async function later(): Promise<void> {
  flushSync(() => fixture.root.unmount());
  fixture.host.remove();
  status = null;
  waiting = { link: LINK, later: false };
  show(<InviteGate><WorkChoice /></InviteGate>);
  await until(() => has('Set up all of Shifting first'), `The invite: ${text()}`);
  await click('Set up all of Shifting first');
  assert(text().includes('Where should your work run?'), `Without it: ${text()}`);
  same(did.splice(0), ['later'], 'It’s put off');
  await comes({ link: LINK, later: false });
  assert(has('Sign in'), 'Clicked again, it’s back');
  flushSync(() => fixture.root.unmount());
  fixture.host.remove();
}

const line = (id: number, from: typeof JANE, words: string, more: Partial<ChatMessage> = {}): ChatMessage => ({ id: `0b1c2d3e-1111-4222-8333-0000000001${id}`, number: id, change: id, from, text: words,
  sentAt: NOON, deleted: false, reaches: [], reactions: [], ...more });

/** Started again with what it runs on: the chat, and one row that leads to everything else. */
export async function chats(): Promise<void> {
  waiting = null;
  engine = null;
  status = { ...account({ github: SAM }), chat: true };
  window.location.hash = '';
  show(<App />);
  await tell({ kind: 'link', link: 'connected' }, { kind: 'run' }, { kind: 'state', ...PEOPLE, friends: [{ github: JANE, shared: 0 }] },
    { kind: 'conversation', id: TALK, status: 'open', members: [{ github: SAM, read: 0 }, { github: JANE, read: 0 }], unread: 0, mentions: 0, muted: false, pinned: false },
    { kind: 'messages', conversation: TALK, gap: false, messages: [line(1, SAM, JANE.login, { event: 'joined' })] }, { kind: 'caughtUp' });
  await until(() => document.querySelector('.chat-list') !== null, `The chats: ${text()}`);
  same([window.location.hash, localStorage.getItem('shifting.first-chat')], [`#/chats/${JANE.id}`, null], 'It opens on the chat they came for, this once');
  await until(() => text().includes('You joined with jane-example’s invite'), `Its first line: ${text()}`);
  same([...document.querySelectorAll('.browser-rail__places .app-sidebar__item')].map(place => place.getAttribute('aria-label') ?? place.textContent), ['Chats'], 'Only what works is listed');
  assert(document.querySelector('.app-sidebar') === null && document.querySelector('.ask-dock') === null && document.querySelector('.work-toggle') === null, 'No work list, and no Assistant');
  await until(() => element('.account-button').title.includes(SAM.login), `Who they are: ${element('.account-button').title}`);
  assert(text().includes('Set up the rest of Shifting Pull requests and coding agents'), `The way on: ${text()}`);
}

/** Whatever isn't here yet shows the chats, and their last row leads to it. */
export async function rest(): Promise<void> {
  window.location.hash = '#/pulls';
  await until(() => text().includes('Pick a chat'), `Another place shows the chats: ${text()}`);
  window.location.hash = `#/chats/${JANE.id}`;
  await until(() => document.querySelector('.chat-list__rest') !== null && text().includes('You joined with jane-example’s invite'), `Its chats: ${text()}`);
  flushSync(() => element('.chat-list__rest').click());
  await until(() => text().includes('Choose your appearance') && has('Back to your chats'), `The six steps: ${text()}`);
}

export async function returns(): Promise<void> {
  await click('Back to your chats');
  await until(() => document.querySelector('.chat-list__rest') !== null, `Back: ${text()}`);
  assert(window.location.hash === `#/chats/${JANE.id}`, 'The same chat is open');
  // Turned off, chat leaves only the rest to set up.
  await tell({ kind: 'link', link: 'off' });
  await until(() => text().includes('Choose your appearance') && !has('Back to your chats'), `Without chat: ${text()}`);
  // The invite's link comes while setting up: it leads there too, and then straight to the chat, as Shifting runs already.
  status = null;
  await comes({ link: LINK, later: false });
  await until(() => has('Sign in') && has('Set up all of Shifting first'), `During the setup: ${text()}`);
  status = account({ github: SAM, invitedBy: JANE });
  await until(() => has('Turn on chat'), `Signed in: ${text()}`);
  await click('Turn on chat');
  await until(() => document.querySelector('.browser-rail__places') !== null, `On chats: ${text()}`);
  assert(window.location.hash === `#/chats/${JANE.id}`, `The chat they came for: ${window.location.hash}`);
}

export function dark(on: boolean): void {
  document.documentElement.style.colorScheme = on ? 'dark' : '';
}
