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
import { NO_CHAT, SERVICE_NAME, type ChatAction, type ChatEvent, type ChatMessage, type ChatPeople, type ChatUpdate, type RemoteAccount, type RemoteInvitation, type RemoteServerJoin,
  type RemoteServerStatus } from '@shifting/remote/contracts';
import App from '../../App';
import { createPreviewBridge } from '../../agents/fixtures/previewBridge';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { assert, element, settle, showPage, textButton, until, workList } from '../../fixtures/harness';
import GettingReady from '../../GettingReady';
import type { PartProgress, SetupPreferencesDto } from '../../types';
import FirstStart, { CloudGate } from '../CloudStart';
import '../../index.css';

const SERVER = 'cloud.example.com';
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
/** A link clicked elsewhere, or what a sign-in handed back, as main keeps it until a page takes it. */
let link: string | null = null;
let heard: () => void = () => undefined;
let hear: (update: ChatUpdate) => void = () => undefined;
let updates = 1;
let engine: PartProgress | null = null;
let engineMoves: (progress: PartProgress) => void = () => undefined;
let status: RemoteServerStatus | null = null;
const invitation: RemoteInvitation = { email: 'sam@example.com', admin: false };
let setup: SetupPreferencesDto = { step: 'GITHUB', assistantEnabled: false };
const account = (more: Partial<RemoteAccount>): RemoteServerStatus => ({ host: SERVER, email: 'sam@example.com', name: 'Studio Mac', state: 'connected', hasChat: true, joining: null, admin: false,
  account: { email: 'sam@example.com', admin: false, mostDevices: 10, waiting: [], devices: [], ...more } });

const text = () => document.body.innerText.replace(/\s+/g, ' ');
const has = (label: string) => [...document.querySelectorAll('button')].some(each => each.textContent?.trim() === label);
const click = async (label: string) => { flushSync(() => textButton(label).click()); await settle(); };
const same = (found: unknown, expected: unknown, what: string) => assert(JSON.stringify(found) === JSON.stringify(expected), `${what}: ${JSON.stringify(found)}`);
const tell = async (...events: ChatEvent[]) => { hear({ number: ++updates, events }); await settle(); };
const downloads = async (state: PartProgress['state'], received = 0, error?: string) => {
  engine = { name: 'engine', state, received: received * MB, total: state === 'failed' ? 0 : 120 * MB, ...(error === undefined ? {} : { error }) };
  engineMoves(engine);
  await settle();
};
const comes = async (next: string) => { link = next; heard(); await settle(); };

const bridge: Record<string, unknown> = {
  ...createPreviewBridge('workspace'),
  signInServer: SERVER, remoteInviteWaiting: async () => link, takeRemoteInvite: async () => { const taken = link; link = null; return taken; },
  onRemoteInvite: (callback: () => void) => {
    const before = heard;
    heard = () => { before(); callback(); };
    return () => { heard = before; };
  },
  signInToRemote: async (host: string) => { did.push(`browser ${host}`); return 'this-mac'; },
  checkRemoteCode: async () => { did.push('check'); return invitation; }, getRemoteServer: async () => structuredClone(status),
  setRemoteServer: async (join: RemoteServerJoin | null) => {
    did.push(join === null ? 'sign out' : `join ${join.host} as ${join.name}`);
    status = join === null ? null : { ...account({}), state: 'connecting', joining: 'code' };
    return structuredClone(status);
  },
  computerName: async () => 'Studio Mac', readCompanion: async () => { throw new Error('No backend yet'); },
  parts: { list: async () => [{ name: 'engine', ready: false, installed: null, progress: engine }], fetch: async () => { did.push('download'); await downloads('downloading', 0); }, remove: async () => undefined,
    onChanged: (callback: typeof engineMoves) => { engineMoves = callback; return () => undefined; } },
  getChat: async () => ({ number: 1, state: { ...NO_CHAT, link: 'off' } }), onChat: (callback: typeof hear) => { hear = callback; return () => undefined; },
  chat: async (action: ChatAction) => { did.push(action.kind === 'settings' ? `messages ${action.privacy.messages}` : action.kind); },
  turnChat: async (on: boolean) => { did.push(`chat ${on ? 'on' : 'off'}`); status = { ...account({ github: SAM }), chat: on }; await tell({ kind: 'link', link: on ? 'connecting' : 'off' }); return status; },
  chooseWork: async (where: string) => { did.push(`work on ${where}`); },
  hasPat: async () => false, listHostingAccounts: async () => [], getSetupPreferences: async () => setup, saveSetupPreferences: async (value: SetupPreferencesDto) => { setup = value; return value; },
  getAppPreferences: async () => ({ theme: 'SYSTEM', taskRetentionDays: 7, recentRetentionDays: 14, prWarmCount: 30, autoMergeDelayMinutes: 60, focusWindowDays: 2 }),
  getAgentRules: async () => [], getDevelopmentAutomation: async () => ({ level: 'DRAFT_PR', ciLaneId: null }), getAssistantPermissions: async () => ({ startTasks: false, answerTasks: false, changeWork: false,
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

const leave = () => {
  flushSync(() => fixture.root.unmount());
  fixture.host.remove();
};
const cards = () => [...document.querySelectorAll<HTMLElement>('.cloud-card')].map(card => card.innerText.replace(/\s+/g, ' ').trim());
const ADDS = 'With Shifting Anywhere Faster notifications Your iPhone hears from this Mac in about a second. Chats Message people and groups, and keep a memo for yourself. '
  + 'Agents on our computers Work in progress So work goes on while your Mac sleeps. You need an account, and for now an invite code.';

/** One question, before anything is downloaded or sent. */
export async function run(): Promise<{ passed: true }> {
  Date.now = () => NOON;
  document.hasFocus = () => true;
  showPage();
  Object.assign(window, { bridge: new Proxy(bridge, { get: (known, name) => name in known ? known[name as string]
    : String(name).startsWith('on') ? () => () => undefined : async () => { throw new Error(`No ${String(name)}`); } }) });
  show(<FirstStart />);
  await until(() => has('Turn it on'), `The first page: ${text()}`);
  assert(text().includes('Turn on Shifting Anywhere? Shifting runs on this Mac either way, with your code and your agents here.'), `What it asks: ${text()}`);
  same(cards(), [`${ADDS} Turn it on`, 'Only this Mac Your iPhone reaches it on the same Wi-Fi, and elsewhere through your iCloud in a few seconds. No account, and no Chats. Continue without it'], 'Its two answers');
  await until(() => text().includes('You can change this any time in Settings › Shifting Anywhere. Either way Shifting gets its engine next, about 140 MB.'), `What comes next: ${text()}`);
  same(did, [], 'Nothing happened yet');
  return { passed: true };
}

/** Where this Mac could not say whether it has an account, the question can still be answered with no. */
export async function unread(): Promise<void> {
  const { getRemoteServer } = bridge;
  bridge.getRemoteServer = async () => { throw new Error('This build does not include the iPhone connection helper.'); };
  show(<FirstStart />);
  await until(() => has('Try again'), `It says so: ${text()}`);
  assert(text().includes('Couldn’t load your account This build does not include the iPhone connection helper.') && !has('Turn it on'), `What it could not read, and why: ${text()}`);
  await click('Continue without it');
  await until(() => text().includes('Getting this Mac ready'), `Alone: ${text()}`);
  same(did.splice(0), ['work on mac'], 'It goes on without the service');
  leave();
  bridge.getRemoteServer = getRemoteServer;
}

/** A sign-in nobody started here only shows whose it is, and waits; a link to a server of someone's own waits for its settings page. */
export async function stranger(): Promise<void> {
  await comes('shifting://join?server=chat.example.org&invite=ABCD-EFGH-JKLM-NPQR');
  assert(has('Turn it on') && link !== null, 'Another server’s link isn’t for this page');
  await comes(ANSWER);
  await until(() => has('Connect'), `A link of someone else’s: ${text()}`);
  same([did.splice(0), link], [['check'], null], 'It joins nothing by itself');
}

export async function browsing(): Promise<void> {
  await click('Cancel');
  await click('Turn it on');
  assert(text().includes('Waiting for your browser…') && !has('Turn it on') && has('Continue without it'), `It waits in the button’s place: ${text()}`);
  await click('Open again');
  same(did.splice(0), ['download', `browser ${SERVER}`, `browser ${SERVER}`], 'Shifting gets the rest meanwhile, once, and the browser opens again');
  await click('Cancel');
  assert(has('Turn it on') && !text().includes('Waiting'), 'Cancelled, it’s as before');
  await click('Turn it on');
  await downloads('downloading', 48);
  assert(element('.setup-low').innerText.replace(/\s+/g, ' ') === 'Getting Shifting ready 48 MB of 120 MB', `Meanwhile: ${element('.setup-low').innerText}`);
  did.length = 0;
}

/** Back from the browser it goes on by itself, with chat on. */
export async function back(): Promise<void> {
  await comes(`${ANSWER}&state=this-mac`);
  await until(() => text().includes('Connecting…'), `Joining: ${text()}`);
  same(did.splice(0), ['check', `join ${SERVER} as Studio Mac`], 'This Mac started it, so it joins');
  assert(cards().length === 2, 'In the button’s place');
  status = account({ github: SAM });
  await until(() => did.includes('chat on'), `Chat comes with it: ${did.join()}`);
  assert(!text().includes('Almost there') && text().includes('Connecting…'), 'Until the server says who’s there');
}

export async function through(): Promise<void> {
  await tell({ kind: 'link', link: 'connected' }, { kind: 'state', ...PEOPLE, friends: [{ github: JANE, shared: 0 }] });
  await downloads('downloading', 96);
  await until(() => text().includes('Almost there'), `Through: ${text()}`);
  same(did.splice(0), ['chat on', 'work on mac'], 'In this order');
  assert(text().includes('Shifting gets what it runs on, once. Then your chat opens by itself.') && text().includes('96 MB of 120 MB'), `What’s left: ${text()}`);
  assert(localStorage.getItem('shifting.first-chat') === `#/chats/${JANE.id}`, 'The next start opens the chat with whoever gave them the code');
}

export async function stopped(): Promise<void> {
  await downloads('failed', 0, 'The download stopped. Check your connection, then try again.');
  assert(text().includes('The download stopped. Check your connection, then try again.') && document.querySelector('progress') === null, `Why it stopped: ${text()}`);
}

export async function again(): Promise<void> {
  await click('Try again');
  same(did.splice(0), ['download'], 'Another try');
  assert(document.querySelector('progress') !== null, 'It’s on its way again');
  leave();
}

/** Without it, Shifting gets ready alone; a link from the service's pages asks again meanwhile. */
export async function without(): Promise<void> {
  status = null;
  engine = null;
  show(<FirstStart />);
  await until(() => has('Continue without it'), `The question: ${text()}`);
  await click('Continue without it');
  await until(() => text().includes('Getting this Mac ready'), `Alone: ${text()}`);
  same(did.splice(0), ['work on mac'], 'Nothing is asked of any server');
  leave();
  show(<CloudGate><GettingReady /></CloudGate>);
  await until(() => text().includes('Getting this Mac ready'), `Without a link: ${text()}`);
  await comes(LINK);
  await until(() => has('Turn it on'), `A link: ${text()}`);
  await click('Continue without it');
  assert(text().includes('Getting this Mac ready') && link === null, 'Answered, it goes on');
  leave();
}

/** Someone who came with Google says who they are on GitHub first, or later. */
export async function google(): Promise<void> {
  status = account({ invitedBy: JANE, connectsGitHub: true });
  await tell({ kind: 'link', link: 'off' });
  did.length = 0;
  show(<FirstStart />);
  await until(() => has('Connect GitHub and turn on chat'), `Who they are: ${text()}`);
  assert(text().includes('jane-example invited you to chat You signed in with Google.') && !text().includes('What people see') && has('Not now'), `Only what’s left to ask: ${text()}`);
}

export async function later(): Promise<void> {
  await click('Not now');
  await until(() => text().includes('Getting this Mac ready'), `Later: ${text()}`);
  same(did.splice(0), ['work on mac'], 'They stay signed in, without chat');
  leave();
}

const line = (id: number, from: typeof JANE, words: string, more: Partial<ChatMessage> = {}): ChatMessage => ({ id: `0b1c2d3e-1111-4222-8333-0000000001${id}`, number: id, change: id, from, text: words,
  sentAt: NOON, deleted: false, reaches: [], reactions: [], ...more });

/** Started again with what it runs on: the chat, and one row that leads to everything else. */
export async function chats(): Promise<void> {
  localStorage.setItem('shifting.first-chat', `#/chats/${JANE.id}`);
  engine = null;
  status = { ...account({ github: SAM }), chat: true };
  window.location.hash = '';
  show(<App />);
  await tell({ kind: 'link', link: 'connected' }, { kind: 'run' }, { kind: 'state', ...PEOPLE, friends: [{ github: JANE, shared: 0 }] },
    { kind: 'conversation', id: TALK, status: 'open', members: [{ github: SAM, read: 0 }, { github: JANE, read: 0 }], unread: 0, mentions: 0, muted: false, pinned: false },
    { kind: 'messages', conversation: TALK, gap: false, messages: [line(1, SAM, JANE.login, { event: 'joined' })] }, { kind: 'caughtUp' });
  await until(() => document.querySelector('.chat-list') !== null, `The chats: ${text()}`);
  same([window.location.hash, localStorage.getItem('shifting.first-chat')], [`#/chats/${JANE.id}`, null], 'It opens on the chat they came for, this once');
  await until(() => text().includes('You joined with jane-example’s code'), `Its first line: ${text()}`);
  same([...document.querySelectorAll('.browser-rail__places .app-sidebar__item')].map(place => place.getAttribute('aria-label') ?? place.textContent), ['Chats'], 'Only what works is listed');
  assert(workList() === null && document.querySelector('.ask-dock') === null && document.querySelector('.work-toggle') === null, 'No work list, and no Assistant');
  await until(() => element('.account-button').title.includes(SAM.login), `Who they are: ${element('.account-button').title}`);
  assert(text().includes('Set up the rest of Shifting Pull requests and coding agents'), `The way on: ${text()}`);
}

/** Whatever isn't here yet shows the chats, and their last row leads to it. */
export async function rest(): Promise<void> {
  window.location.hash = '#/pulls';
  await until(() => text().includes('Pick a chat'), `Another place shows the chats: ${text()}`);
  window.location.hash = `#/chats/${JANE.id}`;
  await until(() => document.querySelector('.chat-list__rest') !== null && text().includes('You joined with jane-example’s code'), `Its chats: ${text()}`);
  flushSync(() => element('.chat-list__rest').click());
  await until(() => text().includes('Connect GitHub or GitLab') && has('Back to your chats'), `The setup’s first page: ${text()}`);
  assert(![...document.querySelectorAll('.setup-sidebar li')].some(step => step.textContent?.includes('Chat')), 'Chat is on already, so nothing asks about it');
}

export async function returns(): Promise<void> {
  await click('Back to your chats');
  await until(() => document.querySelector('.chat-list__rest') !== null, `Back: ${text()}`);
  assert(window.location.hash === `#/chats/${JANE.id}`, 'The same chat is open');
  // Turned off, chat leaves only the rest to set up.
  await tell({ kind: 'link', link: 'off' });
  await until(() => text().includes('Connect GitHub or GitLab') && !has('Back to your chats'), `Without chat: ${text()}`);
  // A link from the service's pages comes while setting up: it asks there too, and leads straight to the chat, as Shifting runs already.
  status = null;
  await comes(LINK);
  await until(() => has('Turn it on') && has('Continue without it'), `During the setup: ${text()}`);
  status = { ...account({ github: SAM }), chat: true };
  await tell({ kind: 'link', link: 'connected' }, { kind: 'state', ...PEOPLE, friends: [{ github: JANE, shared: 0 }] });
  await until(() => document.querySelector('.browser-rail__places') !== null, `On chats: ${text()}`);
  assert(window.location.hash === `#/chats/${JANE.id}`, `The chat they came for: ${window.location.hash}`);
  leave();
  // Set up with GitLab alone, chat that's on keeps its place, though GitHub isn't connected here.
  setup = { ...setup, step: 'COMPLETE' };
  bridge.listHostingAccounts = async () => [{ provider: 'GITLAB', connected: true }];
  show(<App />);
  const places = () => [...document.querySelectorAll('.browser-rail__places .app-sidebar__item')].map(place => place.getAttribute('aria-label') ?? place.textContent);
  await until(() => places().includes('Workspaces'), `All of Shifting: ${text()}`);
  same(places(), ['Workspaces', 'Recent', 'Pull requests', 'Work items', 'Circles', 'Calendar', 'Chats'], 'Chats is still there');
}

/** The setup's last page asks once more, quietly. The browser's answer is that page's own, and once chat is on the setup is through. */
export async function step(): Promise<void> {
  leave();
  setup = { step: 'CHAT', assistantEnabled: false };
  bridge.listHostingAccounts = async () => [];
  status = null;
  await tell({ kind: 'link', link: 'off' });
  did.length = 0;
  show(<App />);
  await until(() => has('Turn it on'), `The last page: ${text()}`);
  const looks = (label: string) => textButton(label).dataset.variant;
  assert(text().includes(`Chat with the people you work with It comes with ${SERVICE_NAME}. Everything else in Shifting works without it.`), `What it says: ${text()}`);
  same([looks('Turn it on'), looks('Open Shifting')], ['outline', 'default'], 'It goes on without it as easily');
  await click('Turn it on');
  await until(() => text().includes('Waiting for your browser…') && looks('Open Shifting') === 'outline', `The browser has it: ${text()}`);
  await comes(`${ANSWER}&state=this-mac`);
  await until(() => text().includes('Connecting…'), `Joining: ${text()}`);
  assert(document.querySelector('.cloud-start') === null, 'The first start’s question stays away');
  await until(() => textButton('Open Shifting').disabled && textButton('Back').disabled, 'Leaving now would leave chat off');
  const look = document.querySelector<HTMLElement>('.setup-look button[aria-checked="true"]');
  look?.focus();
  status = account({ github: SAM });
  await until(() => text().includes('Chat is on Your chats are in the left column. People find you as sam-example'), `On: ${text()}`);
  same(did.splice(0), [`browser ${SERVER}`, 'check', `join ${SERVER} as Studio Mac`, 'chat on'], 'In this order');
  assert(look !== null && document.activeElement === look, 'The answer takes the keyboard from nothing that has it');
  await until(() => setup.step === 'COMPLETE' && !textButton('Open Shifting').disabled, 'Whoever quits here is through');
  same([...document.querySelectorAll('.setup-sidebar li')].length, 6, 'The step stays while its person stands on it');
}

export function dark(on: boolean): void {
  document.documentElement.style.colorScheme = on ? 'dark' : '';
}
