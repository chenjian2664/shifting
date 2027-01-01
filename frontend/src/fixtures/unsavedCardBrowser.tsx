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
import { openNewTask } from '../agents/preparedInput';
import { zoomReference, type ZoomedReference } from '../githubReference';
import { installDesktopFixture } from '../ide/fixtures/desktop';
import { savePageOpening } from '../pageOpening';
import { reviewFixture } from '../pulls/agent-review/fixtures/review';
import type { AgentStreamMessage } from '../types';
import { startEpicWork } from '../workspaces/epics';
import { openWorkListApp } from './workListApp';
import { assert, button, element, runScenarios, settle, until } from './harness';
import '../index.css';

/** What lies over the task's card. */
type Cover = 'card' | 'web' | null;

const cards = () => [...document.querySelectorAll<HTMLElement>('.zoom-card')].filter(card => card.checkVisibility());
const nameOf = (card: HTMLElement) => /#(\d+)$/.exec(card.closest('[aria-label*="#"]')?.ariaLabel ?? '')?.[1] ?? card.ariaLabel;
const windowButton = (label: 'Back' | 'Forward') => element<HTMLButtonElement>(`.window-bar [aria-label="${label}"]`);
const place = (name: string) => button(name, element('.browser-rail__places'));
/** The dialog that asks about unsaved code, which can lie over another one. */
const question = () => [...document.querySelectorAll<HTMLDialogElement>('dialog:modal')].find(dialog => dialog.querySelector('h2')?.textContent === 'Discard unsaved changes?') ?? null;
/** Whether a part is painted, whatever its own parts say of themselves. */
const inSight = (part: Element) => part.isConnected && part.checkVisibility({ opacityProperty: true, visibilityProperty: true });
const key = (name: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }));

/** The app with a pull request over Recent, or over `at`, a task's card on it whose code is not saved, and something over that. */
async function open(cover: Cover, at = '#/recent') {
  const heard: Record<string, (value: unknown) => void> = {};
  const hear = (name: string) => (listener: (value: never) => void) => { heard[name] = listener as (value: unknown) => void; return () => {}; };
  const editor = installDesktopFixture();
  const app = openWorkListApp({ parts: undefined, findTaskAgentReview: async () => null, listAgentTaskChanges: async () => ({}),
    onAppNavigation: hear('shortcut'), onCompanionOpenTask: hear('phone'), onAppNoticeOpen: hear('alert'), onCalendarOpenDay: hear('reminder'), onAssistantOpenCard: hear('decision'),
    onInAppBrowserGitHubLink: hear('link') });
  const { repo, workspace, webPages, stubs, preview, taskId } = app;
  Object.assign(stubs, {
    getAgentTask: async (id: string, workspaceId: string) => ({ ...await preview.getAgentTask(id, workspaceId), interactive: true, checkoutRemovedAt: null, mutationClaim: null }),
    subscribeAgentTask: async (id: string, _after: number, listener: (message: AgentStreamMessage) => void) => { listener({ subscriptionId: 'fixture', taskId: id, kind: 'state', state: 'open' }); return () => {}; },
  });
  const look = () => {
    const shown = cards(), page = shown.find(card => card.classList.contains('is-page'));
    return [window.location.hash.slice(2), page && `page ${nameOf(page)}`, ...shown.filter(card => card !== page).map(card => `card ${nameOf(card)}`),
      document.querySelector('.inapp-browser') !== null && webPages.active()].filter(Boolean).join(' · ');
  };
  const shows = async (expected: string, why: string) => {
    for (let frame = 0; frame < 120 && look() !== expected; frame++) await settle();
    await settle();
    assert(look() === expected, `${why}: expected "${expected}", got "${look()}"`);
  };
  const pull = (number: number): ZoomedReference => ({ kind: 'pull', repo, number, workspaceId: workspace.id });
  /** Shows the code of a card or a page, and says there that a file is not saved. */
  const edit = async (card: HTMLElement, file = 'src/main.go') => {
    const code = () => card.querySelector<HTMLButtonElement>('[role="tab"][aria-label="Editor"]:not([aria-disabled="true"])'), { opens } = editor;
    await until(() => code() !== null || card.querySelector('.agt-changes-chip button') !== null, 'It has code');
    if (code() === null) element<HTMLButtonElement>('.agt-changes-chip button', card).click();
    await until(() => code() !== null, 'It shows what it changed');
    code()?.click();
    await until(() => editor.opens > opens, 'and its code');
    await settle();
    editor.report({ files: [file], drafts: 0 });
    return card;
  };
  /** Opens something as a card, with a file in it that is not saved. */
  const openCode = async (target: ZoomedReference, file?: string) => {
    const before = cards().length;
    zoomReference(target);
    await until(() => cards().length === before + 1, 'It opens as a card');
    return edit(cards()[before], file);
  };
  await until(() => document.querySelector('.rc-page h1') !== null && document.querySelector('section[aria-label="Pinned"]') !== null, 'The app opens on Recent');
  const under = at.slice(2);
  if (window.location.hash !== at) { window.location.hash = at; await shows(under, 'The place under everything'); }
  app.openPin(7); await shows(`${under} · page 7`, 'A pull request fills the window');
  const task = await openCode({ kind: 'task', workspaceId: workspace.id, taskId });
  if (cover === 'card') { zoomReference(pull(8)); await shows(`${under} · page 7 · card Task · card 8`, 'Another card lies over the task'); }
  if (cover === 'web') { webPages.open('docs'); await shows(`${under} · page 7 · card Task · docs`, 'A web page lies over the task'); }
  /** What lies over the task's card. */
  const over = () => cover === 'card' ? cards().filter(card => nameOf(card) === '8') : [...document.querySelectorAll('.inapp-browser')];
  const asks = async (file = 'src/main.go', card = task) => {
    await until(() => question() !== null, 'It asks about the code that is not saved');
    assert(question()?.querySelector('li')?.textContent === file, `and names it: ${question()?.textContent}`);
    await until(() => inSight(card) && getComputedStyle(card, '::after').opacity === '0', 'The card it is about is in sight');
    const no = button('Cancel', question() ?? undefined), { left, top, width, height } = no.getBoundingClientRect();
    assert(document.activeElement === no, `with the keyboard on Cancel: ${document.activeElement?.outerHTML.slice(0, 80)}`);
    assert(no.contains(document.elementFromPoint(left + width / 2, top + height / 2)), 'and takes a click, though the card under it is out of reach');
  };
  // What the question before put aside is back.
  await until(() => over().every(inSight), 'What lies over it shows');
  const answer = async (label: 'Cancel' | 'Discard') => { button(label, question() ?? undefined).click(); await until(() => question() === null, 'The question goes with its answer'); };
  return { ...app, heard, editor, task, look, shows, pull, edit, openCode, over, asks, answer, close: () => { app.dispose(); editor.dispose(); } };
}
type Scene = Awaited<ReturnType<typeof open>>;

/** Looks at a part in every frame, and says at the end whether it was seen. */
function watch(part: Element): () => boolean {
  let seen = false, on = true;
  const look = () => {
    seen ||= inSight(part);
    if (on) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  return () => { on = false; return seen; };
}

/** A way to something else: what it is called, the press, what it leads to, and what a no leaves when that is less than there was. */
type Way = [name: string, press: (scene: Scene) => void | Promise<void>, leadsTo: string, stays?: string];

const WAYS: Way[] = [
  ['the place under it', () => place('Recent').click(), 'recent'],
  ['another place', () => place('Calendar').click(), 'calendar'],
  ['the shortcut of the place under it', ({ heard }) => heard.shortcut([...element('.browser-rail__places').querySelectorAll('button')].indexOf(place('Recent')) + 1), 'recent'],
  ['the shortcut of another place', ({ heard }) => heard.shortcut('calendar'), 'calendar'],
  // The first press closes what lies over the card.
  ['Back, pressed twice', () => { windowButton('Back').click(); windowButton('Back').click(); }, 'recent · page 7', 'recent · page 7 · card Task'],
  ['a row of the work list', ({ openPin }) => openPin(9), 'recent · page 9'],
  ['a link to the page under it', ({ pull }) => zoomReference(pull(7)), 'recent · page 7'],
  ['a link where every page fills the app', ({ repo, workspace }) => { savePageOpening('fullscreen'); zoomReference({ kind: 'issue', repo, number: 9, workspaceId: workspace.id }); }, 'recent · page 9'],
  ['a link to another address', () => {
    const link = document.createElement('a');
    link.href = '#/chats'; document.body.append(link); link.click(); link.remove();
  }, 'chats'],
  ['an address that changes by itself', () => { window.location.hash = '#/calendar'; }, 'calendar'],
  ['a new task', ({ heard }) => heard.shortcut('new-task'), 'workspaces/workspace-id/tasks'],
  ['work an Epic starts', ({ workspace }) => startEpicWork({ workspaceId: workspace.id, itemId: 'item-1', draft: 'Write the parser' }), 'workspaces/workspace-id/tasks'],
  ['the phone', ({ heard, workspace }) => heard.phone({ workspaceId: workspace.id, taskId: 'task-2' }), 'workspaces/workspace-id/tasks/agent/task-2'],
  ['an alert', ({ heard, workspace }) => heard.alert({ workspaceId: workspace.id, taskId: 'task-2', turnId: null, reviewId: 'review-1', workItemId: null, artifact: false }), 'workspaces/workspace-id/tasks/review/review-1'],
  ['a reminder', ({ heard }) => heard.reminder('2026-12-09'), 'calendar'],
  ['a decision that waits', ({ heard }) => heard.decision('card-1'), 'home'],
];

/** Plays a way twice: a no leaves everything as it was, to the step of the history and the caret, and a yes goes on. */
async function play(scene: Scene, [, press, leadsTo, stays]: Way): Promise<void> {
  const { task, look, shows, over, asks, answer } = scene;
  const lying = over(), surface = element('.ct-ide-surface', task), kept = stays ?? look();
  const caret = element<HTMLButtonElement>('button:not(:disabled)', lying[0]);
  caret.focus();
  const history = () => `${window.navigation.currentEntry.key} of ${window.navigation.entries().length}`, step = history();
  await press(scene); await settle(); await asks();
  if (stays === undefined) {
    await until(() => !inSight(lying[0]), 'What lies over it steps aside for the question');
    assert(look() === kept, `and nothing closes before the answer: ${look()}`);
  }
  await answer('Cancel'); await shows(kept, 'A no leaves everything as it was');
  assert(surface.isConnected && surface.closest('[data-kept]') === null, 'with the code');
  if (stays === undefined) {
    assert(over().length === 1 && over()[0] === lying[0] && inSight(lying[0]) && document.querySelector('[data-aside], [data-asks]') === null, 'What lay over it lies over it again');
    assert(history() === step, `Back leads where it led: ${step}, now ${history()}`);
    assert(document.activeElement === caret, `and the keyboard is where it was: ${document.activeElement?.outerHTML.slice(0, 80)}`);
  }
  else windowButton('Forward').click();
  if (stays !== undefined) await until(() => over().length === 1, 'Forward brings back what Back had closed');
  await press(scene); await settle(); await asks();
  // The cover and the task's shade fade independently. Watch for a return only once the cover has disappeared.
  await until(() => !inSight(lying[0]), 'What lies over it steps aside before Discard');
  const seen = watch(lying[0]);
  await answer('Discard'); await shows(leadsTo, 'A yes goes on');
  assert(!surface.isConnected || surface.closest('[data-kept]') !== null, 'without the card');
  assert(!seen(), 'and what lay over it does not come back on its way out');
}

/** Everything that closes cards from beside them, with the unsaved code under `cover`. */
export async function runWays(cover: 'card' | 'web'): Promise<{ name: string; error?: string }[]> {
  let scene: Scene | undefined;
  const from = (way: Way, at?: string) => [way[0], async () => { scene = await open(cover, at); await play(scene, way); }] as const;
  const home = 'workspaces/workspace-id';
  return runScenarios([
    // The button of an Epic is out of reach under a web page.
    ...WAYS.filter(([name]) => cover === 'card' || name !== 'work an Epic starts').map(way => from(way)),
    from(['the workspace switcher', async () => {
      const option = () => document.querySelector<HTMLElement>('.app-sidebar__switcher [role="option"][aria-selected="true"]');
      await until(() => option() === null, 'The list of before is gone');
      element<HTMLElement>('.app-sidebar__ws-head').click(); await until(() => option() !== null, 'The workspaces are listed');
      option()?.click();
    }, home], `#/${home}`),
  ], () => { scene?.close(); scene = undefined; });
}

/** A press that closes the card asks, stays on a no and goes on after a yes. */
async function closes(scene: Scene, press: () => void, leadsTo: string, file?: string, card?: HTMLElement): Promise<void> {
  const { look, shows, asks, answer } = scene, before = look();
  press(); await settle(); await asks(file, card);
  await answer('Cancel'); await shows(before, 'A no leaves it open');
  press(); await settle(); await asks(file, card);
  await answer('Discard'); await shows(leadsTo, 'A yes closes it');
}

/** What else can happen to a card whose code is not saved. */
export async function runCases(): Promise<{ name: string; error?: string }[]> {
  let scene: Scene | undefined;
  const at = async (cover: Cover) => scene = await open(cover);
  return runScenarios([
    ['its own ways to close', async () => {
      const lies = await at(null), under = 'recent · page 7', task = { kind: 'task', workspaceId: lies.workspace.id, taskId: lies.taskId } as const;
      await closes(lies, () => button('Close task').click(), under);
      await lies.openCode(task); await closes(lies, () => key('Escape'), under, undefined, cards()[1]);
      await lies.openCode(task); await closes(lies, () => element('.zoom-layer .zoom-scrim').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), under, undefined, cards()[1]);
      await lies.openCode(task); await closes(lies, () => windowButton('Back').click(), under, undefined, cards()[1]);
    }],
    ['a pull request and a review with an editor', async () => {
      const lies = await at(null), { workspace, taskId } = lies;
      Object.assign(lies.stubs, { findPullRequestTask: async () => ({ workspaceId: workspace.id, taskId }),
        getAgentReview: async () => reviewFixture({ id: 'review-2', workspaceId: workspace.id, number: null, pullRequest: null }) });
      lies.editor.report({ files: [], drafts: 0 }); key('Escape'); await lies.shows('recent · page 7', 'Saved code asks nothing');
      const pull = await lies.openCode(lies.pull(8), 'src/pull.go');
      await closes(lies, () => place('Calendar').click(), 'calendar', 'src/pull.go', pull);
      lies.openPin(7); await lies.shows('calendar · page 7', 'A page again');
      const review = await lies.openCode({ kind: 'review', workspaceId: workspace.id, reviewId: 'review-2' }, 'src/review.go');
      await closes(lies, () => place('Recent').click(), 'recent', 'src/review.go', review);
    }],
    ['two at once', async () => {
      const lies = await at(null), { asks, answer, shows, look } = lies;
      const other = await lies.openCode({ kind: 'task', workspaceId: lies.workspace.id, taskId: 'task-2' }, 'src/other.go'), both = look();
      const yesToOther = async () => {
        place('Calendar').click(); await settle(); await asks('src/other.go', other);
        button('Discard', question() ?? undefined).click(); await asks('src/main.go');
        await until(() => !inSight(other), 'The one under it asks next, in sight');
      };
      await yesToOther(); await answer('Cancel'); await shows(both, 'A no to the second leaves both');
      assert(inSight(other), 'as they lay');
      await yesToOther(); key('[', { metaKey: true }); await settle(); await asks('src/other.go', other);
      assert(document.querySelectorAll('dialog:modal').length === 1, 'Back asks about the one it closes, and nothing else is asked any more');
      await answer('Cancel'); await shows(both, 'so its no leaves both');
      await yesToOther(); await answer('Discard'); await shows('calendar', 'and two yes close both');
    }],
    ['what lies over it goes alone', async () => {
      const lies = await at('card');
      key('Escape'); await lies.shows('recent · page 7 · card Task', 'Escape closes the card on top, which asks nothing');
      lies.webPages.open('docs'); await lies.shows('recent · page 7 · card Task · docs', 'and so does a web page');
      windowButton('Back').click(); await lies.shows('recent · page 7 · card Task', 'that Back leaves');
      assert(question() === null, 'Nobody is asked while the card stays');
    }],
    ['its editor is in sight unless something lies over it', async () => {
      const lies = await at(null), { shows, asks, answer, pull, webPages, editor } = lies;
      const inView = (visible: boolean, why: string) => until(() => editor.visible === visible, why);
      await inView(true, 'The page under the card does not cover its editor');
      zoomReference(pull(8)); await shows('recent · page 7 · card Task · card 8', 'Another card lies over it'); await inView(false, 'and covers it');
      key('Escape'); await shows('recent · page 7 · card Task', 'That card closes'); await inView(true, 'and the editor comes back');
      webPages.open('docs'); await shows('recent · page 7 · card Task · docs', 'A web page lies over it'); await inView(false, 'and covers it');
      button('Show beside the app').click(); await inView(true, 'Beside the app it leaves the editor in sight');
      const beside = element('.inapp-browser-overlay.is-beside'), reaching = document.createElement('div');
      reaching.setAttribute('role', 'dialog'); reaching.textContent = 'Downloads';
      Object.assign(reaching.style, { position: 'fixed', top: '200px', right: '8px', width: '240px', height: '200px' });
      beside.append(reaching); await settle(); await settle();
      assert(editor.visible, 'also with a panel of its own open');
      reaching.remove(); reaching.style.right = `${beside.getBoundingClientRect().width - 40}px`;
      beside.append(reaching); await inView(false, 'until that panel reaches over it');
      reaching.remove(); await inView(true, 'and the editor comes back');
      windowButton('Back').click(); await shows('recent · page 7 · card Task', 'which Back leaves'); await inView(true, 'and the editor comes back');
      place('Calendar').click(); await settle(); await asks(); await inView(false, 'A dialog covers it');
      await answer('Cancel'); await inView(true, 'and the editor comes back');
      const companion = document.createElement('dialog');
      companion.open = true; companion.textContent = 'A companion is arriving'; companion.setAttribute('data-focus-break-entrance', '');
      element('.pulls-page--overlay').append(companion); await inView(false, 'A focus break covers it, wherever it is drawn');
      companion.remove(); await inView(true, 'and the editor comes back');
      const panel = document.createElement('section');
      panel.setAttribute('role', 'dialog'); panel.textContent = 'Ask the guide';
      element('.pulls-page--overlay').append(panel); await settle(); await settle();
      assert(panel.getClientRects().length > 0 && editor.visible, 'A panel that is open in the page under the card does not cover it');
      lies.task.append(panel); await inView(false, 'and one in the card does');
      panel.remove(); await inView(true, 'until it goes');
    }],
    ['Forward', async () => {
      const lies = await at('card'), covered = lies.look();
      lies.openPin(9); await settle(); await lies.asks(); await lies.answer('Discard'); await lies.shows('recent · page 9', 'A row takes their place');
      windowButton('Back').click(); await lies.shows(covered, 'Back brings the cards again');
      key('Escape'); await lies.shows('recent · page 7 · card Task', 'The task is on top');
      const task = await lies.edit(cards()[1]);
      windowButton('Forward').click(); await lies.shows(covered, 'and covered again');
      await closes(lies, () => windowButton('Forward').click(), 'recent · page 9', undefined, task);
    }],
    ['what was used last', async () => {
      const lies = await at('card');
      const last = () => document.querySelector<HTMLButtonElement>('.browser-rail__last button');
      await until(() => last() !== null, 'The column names what was used last');
      await closes(lies, () => last()?.click(), 'recent · page Task');
    }],
    ['a web page beside it', async () => {
      const lies = await at('web'), before = lies.look(), beside = () => element('.inapp-browser-overlay.is-beside');
      button('Show beside the app').click(); await settle();
      lies.heard.link({ url: `https://github.com/${lies.repo}/pull/8`, tabId: 'docs' }); await lies.shows(before.replace(' · docs', ' · card 8 · docs'), 'A link in it opens in the app, and it stays');
      button('Close pull request details', cards().at(-1)).click(); await lies.shows(before, 'which closes again');
      place('Calendar').click(); await settle(); await lies.asks();
      assert(inSight(beside()), 'A web page beside the app stays in sight');
      await lies.answer('Discard'); await lies.shows('calendar · docs', 'and where it is');
    }],
    ['a newer press', async () => {
      const lies = await at('card');
      place('Calendar').click(); await settle(); await lies.asks();
      lies.heard.phone({ workspaceId: lies.workspace.id, taskId: 'task-2' }); await settle(); await lies.asks();
      assert(document.querySelectorAll('dialog:modal').length === 1, 'One question is open');
      await lies.answer('Discard'); await lies.shows('workspaces/workspace-id/tasks/agent/task-2', 'and its yes is for what came last');
    }],
    ['an alert that opens a card', async () => {
      const lies = await at('card'), before = lies.look();
      place('Calendar').click(); await settle(); await lies.asks();
      lies.heard.alert({ workspaceId: lies.workspace.id, taskId: 'task-2', turnId: null, reviewId: null, workItemId: null, artifact: false });
      await lies.shows(`${before} · card Task`, 'It lies over all the others');
      await until(() => question() === null && cards().slice(1).every(inSight), 'in sight, and nobody asks about Calendar any more');
    }],
    ['a sheet open in the card over it', async () => {
      const lies = await at('card'), before = lies.look(), pull = cards()[2];
      element<HTMLButtonElement>('.submit-review', pull).click();
      await until(() => pull.querySelector('dialog:modal') !== null, 'A review is being written over it');
      // A dialog is painted over everything, whatever its card is.
      const sheet = element('dialog:modal', pull), painted = () => [getComputedStyle(sheet).opacity, getComputedStyle(sheet, '::backdrop').opacity].join();
      lies.heard.phone({ workspaceId: lies.workspace.id, taskId: 'task-2' }); await settle(); await lies.asks();
      await until(() => painted() === '0,0', `The sheet steps aside with its card: ${painted()}`);
      await lies.answer('Cancel'); await lies.shows(before, 'A no leaves all of it');
      await until(() => sheet.matches(':modal') && painted() === '1,1', `and the sheet is there again: ${painted()}`);
    }],
    ['a web page that comes while it asks', async () => {
      const lies = await at('card'), before = lies.look();
      place('Calendar').click(); await settle(); await lies.asks();
      lies.webPages.open('mail'); await lies.shows(`${before} · mail`, 'It lies over everything');
      await until(() => question() === null && inSight(element('.inapp-browser')), 'in sight, and nobody asks about Calendar any more');
    }],
    ['a link in the web page over it', async () => {
      const lies = await at('web'), before = lies.look();
      const press = () => { savePageOpening('fullscreen'); lies.heard.link({ url: `https://github.com/${lies.repo}/pull/8`, tabId: 'docs' }); };
      const page = element('.inapp-browser');
      press(); await lies.asks(); await lies.answer('Cancel'); await lies.shows(before, 'A no leaves the web page it was in');
      assert(page.isConnected && inSight(page), 'just as it was');
      press(); await lies.asks(); await lies.answer('Discard'); await lies.shows('recent · page 8', 'or what it leads to');
    }],
    ['Back to a web page', async () => {
      const lies = await at(null), { workspace, taskId } = lies;
      lies.editor.report({ files: [], drafts: 0 }); key('Escape'); await lies.shows('recent · page 7', 'The card closes');
      lies.webPages.open('docs'); await lies.shows('recent · page 7 · docs', 'A web page opens');
      lies.heard.alert({ workspaceId: workspace.id, taskId, turnId: null, reviewId: null, workItemId: null, artifact: false }); await lies.shows('recent · page 7 · card Task', 'and an alert after it');
      const task = await lies.edit(cards()[1]);
      windowButton('Back').click(); await settle(); await lies.asks(undefined, task); await lies.answer('Discard');
      await until(() => document.querySelector('.inapp-browser') !== null, 'Back leads to the web page');
      assert(inSight(element('.inapp-browser')), 'which is in sight at once');
    }],
    ['words for a new task', async () => {
      const lies = await at('card'), words = { text: 'Write the parser', images: [] as [], pageIds: [] as [] }, letGo: string[] = [];
      const drop = async (ids: string[]) => { letGo.push(...ids); };
      Object.assign(lies.stubs, { discardAgentDraftAttachments: drop, discardPageTextDrafts: drop });
      let handed = openNewTask(lies.workspace.id, { ...words, images: [{ id: 'picture', name: 'page.png', mediaType: 'image/png', bytes: new Uint8Array() }], pageIds: ['page'] });
      await settle(); await lies.asks(); await lies.answer('Cancel');
      assert(!await handed && letGo.join() === 'picture,page', `A no hands nothing over, says so, and lets go of what the page attached: ${letGo.join()}`);
      handed = openNewTask(lies.workspace.id, words); await settle(); await lies.asks(); await lies.answer('Discard');
      await lies.shows('workspaces/workspace-id/tasks', 'A yes shows the box');
      const box = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe a task"]')?.value;
      await until(() => box() === words.text, `with the words, once: ${box()}`);
      assert(await handed, 'and says that too');
    }],
    ['a pull request over it that leads on', async () => {
      const lies = await at(null), { workspace, repo } = lies;
      const review = reviewFixture({ id: 'review-8', workspaceId: workspace.id, repo, number: 8 });
      Object.assign(lies.stubs, { findAgentReview: async () => review, getAgentReview: async () => review });
      zoomReference(lies.pull(8)); await lies.shows('recent · page 7 · card Task · card 8', 'It has a review');
      const pull = cards()[2], before = lies.look();
      element<HTMLButtonElement>('[role="tab"][aria-label="Agent review"]', pull).click();
      const more = () => pull.querySelector<HTMLButtonElement>('[aria-label="More review actions"]');
      const way = () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(each => each.textContent === 'Reviewer’s conversation');
      await until(() => more() !== null, 'and more to do with it');
      more()?.click(); await until(() => way() !== undefined, 'as its conversation on another page');
      way()?.click(); await settle(); await lies.asks();
      await lies.answer('Cancel'); await lies.shows(before, 'A no leaves the pull request too');
    }],
    ['a page stays ready', async () => {
      const lies = await at(null);
      lies.editor.report({ files: [], drafts: 0 }); key('Escape'); await lies.shows('recent · page 7', 'The card closes');
      [...document.querySelectorAll<HTMLElement>('.app-sidebar *')].find(item => item.textContent === 'Explain the overflow check' && item.children.length === 0)?.click();
      await lies.shows('recent · page Task', 'A task fills the window');
      const surface = element('.ct-ide-surface', await lies.edit(cards()[0]));
      zoomReference(lies.pull(8)); await lies.shows('recent · page Task · card 8', 'A card lies over it');
      place('Calendar').click(); await lies.shows('calendar', 'A page is left without a question');
      windowButton('Back').click(); await lies.shows('recent · page Task · card 8', 'since it comes back');
      assert(surface.isConnected && surface.closest('[data-kept]') === null, 'with its editor, as it was left');
    }],
  ], () => { scene?.close(); scene = undefined; });
}
