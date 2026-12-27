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
import App from '../App';
import { createPreviewBridge } from '../agents/fixtures/previewBridge';
import { fenced, linksBlock, PAGE_NOTE, splitPages } from '../agents/pageBlocks';
import type { AskedPage } from '../agents/preparedInput';
import InAppBrowser from '../InAppBrowser';
import { ZOOM_REFERENCE, type ZoomedReference } from '../githubReference';
import { AskTicket, askTicket } from '../jira/askTicket';
import { jiraConnection, jiraIssue } from '../jira/fixtures/jira';
import { prDetail } from '../pulls/fixtures/pullRequest';
import type { AssistantAskDto, AssistantItemDto, AssistantLogLineDto, AssistantSummaryDto, AssistantViewDto, Bridge, InAppBrowserState, InAppBrowserTab, ModelSettingsDto, WebPageRead, WorkspaceDto } from '../types';
import { openInPlace } from '../workListOpening';
import { workspaceFixture } from '../workspaces/fixtures/workspace';
import { workspaceAgentTaskRoute, workspaceRoute } from '../workspaces/model';
import { assert, button, changeInput, element, otherKey, pastePicture, runScenarios, settle, until } from './harness';
import { createFixtureRoot } from './reactFixture';
import '../index.css';

const tab = (id: string, url: string, title: string, extra: Partial<InAppBrowserTab> = {}): InAppBrowserTab => ({
  id, url, title, name: null, favicon: null, pinned: false, canGoBack: false, canGoForward: false, loading: false, error: null, audible: false, muted: false,
  spaceId: 'default', type: 'plain', history: false, zoom: 1, ...extra,
});
const DOCS = tab('docs', 'https://docs.example.com/guides/release-checklist', 'Release checklist');
const CI = tab('ci', 'https://ci.example.com/job/nightly', 'Nightly build');
const SSO = tab('sso', 'https://sso.example.com/login', 'Sign in · Example SSO');
const QUOTE = 'Tag the release only after the nightly build passes.';
/** What is selected on the page, and the address the page itself says it has, when that is not its tab's. */
let selection = QUOTE;
let selectedAt: string | null = null;
const PR = { kind: 'PULL' as const, workspaceId: 'w1', repo: 'owner/repo', number: 123, id: 'p1', connectionId: null, cloudId: null };

function item(kind: AssistantItemDto['kind'], text: string, extra: Partial<AssistantItemDto> = {}): AssistantItemDto {
  return { id: crypto.randomUUID(), conversationId: '', at: new Date().toISOString(), kind, text, targets: {}, notReady: false, receipt: null, list: null, draft: null,
    report: null, ...extra };
}

function mount({ front = DOCS, assistantOn = true, ready = true, summaries = [] as AssistantSummaryDto[], started = async () => true } = {}) {
  const fixture = createFixtureRoot();
  let mounted = false;
  let bounds: { width: number } | undefined;
  let askRequested: Parameters<Bridge['onInAppBrowserAsk']>[0] = () => {};
  const reads: [string, boolean][] = [];
  const sent: { conversation: string; text: string; ask?: AssistantAskDto }[] = [];
  const actions: string[] = [];
  const tasks: { draft: string; pages: AskedPage[] }[] = [];
  /** What a page's text waits for, why a question is turned away, and why nothing can be read. */
  const net = { page: Promise.resolve(), refusal: null as string | null, failing: null as string | null };
  let view: AssistantViewDto = { id: '', model: null, running: false, waiting: [], items: [], rows: {}, assessing: 0, steps: [], readsPages: false };
  const tabs = [front, CI, SSO];
  const settings = {
    agents: [{ type: 'BROWSER', explicit: false, configId: 'claude', label: 'Claude', model: 'sonnet', modelLabel: 'Sonnet' }],
    providers: [{ id: 'claude', label: 'Claude', readiness: ready ? 'READY' : 'AUTHENTICATION_REQUIRED' }], apiKeys: [], keyProviders: [],
  } as unknown as ModelSettingsDto;
  const bridge = {
    mountInAppBrowser: async (_id, value) => { bounds = value; mounted = true; },
    setInAppBrowserBounds: async (_id, value) => { bounds = value; },
    unmountInAppBrowser: async () => { mounted = false; },
    captureInAppPage: async () => 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    getWebDownloads: async () => [],
    onWebDownloads: () => () => {},
    onInAppBrowserFind: () => () => {},
    onInAppBrowserFill: () => () => {}, onInAppBrowserBookmark: () => () => {}, setInAppBrowserAppFocus: async () => {},
    onInAppBrowserAsk: listener => { askRequested = listener; return () => { askRequested = () => {}; }; },
    onInAppBrowserAttach: () => () => {},
    onFindResult: () => () => {}, stopFindInPage: async () => {},
    getPageSelection: async id => ({ text: selection, url: selectedAt ?? tabs.find(each => each.id === id)?.url ?? '' }),
    getRecentWebPages: async () => [],
    listBookmarks: async () => ({ items: [], lastFolder: null }),
    getModelSettings: async () => settings,
    readInAppPage: async (id, withText) => {
      reads.push([id, withText]);
      await net.page;
      const page = tabs.find(each => each.id === id) ?? front;
      const read: WebPageRead = withText ? { url: page.url, title: page.title, read: 'WHOLE', text: `${page.title} text` } : { url: page.url, title: page.title, read: 'LEFT_OUT' };
      return read;
    },
    getAssistantConversation: async id => { if (net.failing !== null) throw new Error(net.failing); return { ...view, id }; },
    listAssistantConversations: async () => summaries,
    sendAssistantMessage: async (conversation, text, _visible, _onScreen, key, _shared, ask) => {
      if (net.refusal !== null) throw new Error(net.refusal);
      sent.push({ conversation, text, ask });
      const saved = ask?.jira ? { ...ask, jira: { ...ask.jira, issueId: jiraIssue.id, key: jiraIssue.key } } : ask;
      const user = item('USER', text, { ask: saved ?? null, id: `u${sent.length}`, key });
      view = { ...view, id: conversation, running: true, steps: ['Read this page'], waiting: view.running ? [...view.waiting, user.id] : [], items: [...view.items, user] };
      return { itemId: user.id };
    },
    stopAssistant: async () => { actions.push('stop'); },
    retryAssistant: async () => { actions.push('retry'); return { itemId: 'u1' }; },
  } satisfies Partial<Bridge>;
  window.bridge = bridge as unknown as Bridge;
  window.localStorage.setItem('shifting.browser-display-mode', 'fullscreen');
  const render = (page = front) => {
    // A page that moves on does so in the list of open pages too.
    const at = tabs.findIndex(each => each.id === page.id);
    if (at >= 0) tabs[at] = page;
    flushSync(() => fixture.root.render(<AskTicket value={askTicket(page, [jiraConnection])}>
      <InAppBrowser tab={page} tabs={tabs} spaces={[{ id: 'default', name: 'Work' }]}
        railPeek={false} beside={false} besideFits onBeside={() => {}} error={null} onError={message => { if (message !== null) throw new Error(message); }} onOpenWork={() => {}} onBack={() => actions.push('back')} assistantOn={assistantOn}
        onStartTask={(draft, pages) => { tasks.push({ draft, pages }); return started(); }} />
    </AskTicket>));
  };
  render();
  return {
    reads, sent, actions, tasks, tabs, net, render, dispose: fixture.dispose,
    mounted: () => mounted,
    width: () => bounds?.width ?? 0,
    ask: (ask: Parameters<typeof askRequested>[0]) => askRequested(ask),
    log: (log: AssistantLogLineDto[]) => { view = { ...view, log }; },
    answer: (reply: AssistantItemDto) => { view = { ...view, running: false, waiting: [], steps: [], log: [], items: [...view.items, reply] }; },
    /** The question being answered went that long ago; then it has its answer, and the one in line has its turn. */
    since: (milliseconds: number) => { view = { ...view, items: view.items.map(each => view.waiting.includes(each.id) ? each : { ...each, at: new Date(Date.now() - milliseconds).toISOString() }) }; },
    goOn: (reply: AssistantItemDto) => { view = { ...view, waiting: [], items: [...view.items, reply] }; },
  };
}

const column = () => document.querySelector<HTMLElement>('aside[aria-label="Ask about this page"]');
const question = () => element<HTMLTextAreaElement>('[aria-label="Your question"]');
const bubbles = () => [...document.querySelectorAll('.ask-bubble > span:last-child')].map(each => each.textContent).join('|');
const press = (target: EventTarget, key: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

async function opensBesideTheLivePage() {
  window.localStorage.removeItem('shifting.browser.askIntroduced');
  window.localStorage.removeItem('shifting.browser.askWidth');
  const browser = mount();
  try {
    await until(() => browser.mounted() && browser.width() > 0, 'The page shows');
    const full = browser.width();
    button('Ask about this page').click();
    await until(() => column() !== null, 'Ask opens');
    await until(() => browser.width() > 0 && browser.width() <= full - 400, 'The page narrows beside Ask and stays live');
    assert(browser.mounted() && document.querySelector('.inapp-browser__frozen') === null, 'No picture stands in for the page');
    await until(() => document.querySelector('.ask-quote')?.textContent?.includes(QUOTE) === true, 'The selected text waits above the question');
    await until(() => document.querySelector('[aria-label="Model and effort for web pages"]') !== null, 'The model that answers is under the question');
    assert(document.body.textContent?.includes('What Ask sends') === true, 'The first use says what Ask sends');
    button('Got it').click();
    await settle();
    assert(window.localStorage.getItem('shifting.browser.askIntroduced') === '1' && !document.body.textContent?.includes('What Ask sends'), 'Got it is remembered');
    assert(!button('Explain the selected text').disabled, 'With text selected it can be explained');
    assert(getComputedStyle(button('Explain the selected text')).borderTopWidth === '0px', 'The column’s own styles are read');
    // The handle's arrows size the column, which the page gives way to.
    const handle = element('[aria-label="Resize Ask"]');
    const before = browser.width();
    press(handle, 'ArrowLeft');
    await until(() => browser.width() === before - 10, 'The left arrow widens Ask by 10 px');
    assert(window.localStorage.getItem('shifting.browser.askWidth') === '410', 'The width is kept');
    press(window, 'A', { code: 'KeyA', metaKey: true, shiftKey: true });
    await until(() => column() === null && browser.width() === full, '⇧⌘A closes Ask and the page gets its width back');
    browser.ask({ tabId: DOCS.id, quote: '', link: null, url: DOCS.url, toggle: true });
    await until(() => column() !== null, 'A ⇧⌘A pressed in the page opens it again');
  }
  finally { browser.dispose(); }
}

async function asksAboutPages() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  const browser = mount();
  try {
    button('Ask about this page').click();
    await until(() => document.querySelector('.ctx-chip')?.textContent?.includes('This page') === true, 'This page is a chip in the question');
    changeInput(question(), 'Can we tag today? @nig');
    await until(() => document.querySelector('[role="dialog"][aria-label="Add pages"]') !== null, '@ opens the page picker');
    const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    assert(rows().length === 1 && rows()[0].textContent?.includes('Nightly build') === true, 'The picker filters by what follows @');
    press(question(), 'Enter');
    await until(() => [...document.querySelectorAll('.ctx-chip')].some(chip => chip.textContent?.includes('Nightly build')), 'Enter adds the page as a chip');
    assert(question().value === 'Can we tag today? ', `The @ and its words leave the question: ${question().value}`);
    button('Add pages').click();
    await until(() => rows().length === 2, 'Add pages lists the other open pages');
    assert(rows().find(row => row.textContent?.includes('Sign in'))?.disabled === true, 'A sign-in page can\'t be added');
    press(question(), 'Escape');
    await until(() => document.querySelector('[aria-label="Add pages"][role="dialog"]') === null, 'Esc closes the picker');
    assert(!browser.actions.includes('back'), 'Esc in the picker stays in the browser');
    changeInput(question(), 'Can we tag today?');
    press(question(), 'Enter');
    await until(() => browser.sent.length === 1, 'Enter sends the question');
    const [{ text, ask }] = browser.sent;
    assert(text === 'Can we tag today?', text);
    assert(JSON.stringify(browser.reads) === JSON.stringify([[DOCS.id, true], [CI.id, true]]), `Both pages are read when sent: ${JSON.stringify(browser.reads)}`);
    assert(ask?.pages.map(each => each.url).join(' ') === `${DOCS.url} ${CI.url}` && ask.quote === QUOTE, `The question carries its pages and quote: ${JSON.stringify(ask)}`);
    await until(() => document.querySelector('.ask-quote') === null && question().value === '', 'Sending clears the question and the quote');
    assert([...document.querySelectorAll('.ctx-chip')].length === 2, 'The chips stay for a follow-up');
    await until(() => document.querySelector('.assistant-replying')?.textContent?.includes('Thinking') === true && document.body.textContent?.includes('Read this page') === true, 'The reply shows what it reads');
    assert(document.querySelector('.ask-log') === null, 'With nothing to show yet there is no log');
    browser.log([{ kind: 'CALLED', text: 'assistant_context kind=lookup ref=pr:owner/repo#123' }, ...Array.from({ length: 12 }, (_, index) => ({ kind: 'CALLED' as const, text: `call ${index}` })),
      { kind: 'WRITING', text: 'Yes, after #123' }]);
    await until(() => document.querySelector('.ask-log')?.textContent?.includes('ref=pr:owner/repo#123') === true, 'The log shows each call with what it was given');
    assert(document.querySelector('.assistant-replying')?.textContent?.includes('Writing the answer') === true, 'Once words come, it is writing');
    const log = element('.ask-log').getBoundingClientRect();
    const newest = element('.ask-log__line:last-child').getBoundingClientRect();
    assert(log.height <= 124 && newest.bottom <= log.bottom && newest.top >= log.top, `The log stays small, on its newest line: ${log.height}`);
    button('Stop this reply').click();
    await until(() => browser.actions.includes('stop'), 'Stop stops the reply');
    browser.answer(item('REPLY', 'Yes, after [#123](pr:owner/repo#123) merges.', { targets: { 'pr:owner/repo#123': PR }, read: 'Read 2 pages · Checked owner/repo#123' }));
    await until(() => document.querySelector('.ask-read')?.textContent === 'Read 2 pages · Checked owner/repo#123', 'The answer says what it read');
    assert(button('Open owner/repo #123') !== null, 'An answer naming a pull request opens it');
    const said: string[] = [], hear = (event: Event) => { said.push((event as CustomEvent<string>).detail); };
    window.addEventListener('shifting:said', hear);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('Document is not focused.'); } } });
    button('Copy').click();
    await settle();
    Reflect.deleteProperty(navigator, 'clipboard');
    window.removeEventListener('shifting:said', hear);
    assert(said.join() === 'Couldn’t copy. Document is not focused.', `An answer that can’t be copied says why: ${said.join()}`);
    const start = async () => {
      button('Start a task with this').click();
      await settle();
      return browser.tasks.at(-1) ?? { draft: '', pages: [] };
    };
    const asked = (tabId: string | null, url: string) => ({ tabId, url, note: 'The page I asked about' });
    const { draft, pages } = await start();
    const { words, pages: notes } = splitPages(draft);
    assert(words === 'Can we tag today?', `Only the question is the user's own words: ${words}`);
    assert(notes.map(note => `${note.title}: ${note.kind === 'note' ? note.text : note.kind}`).join('|') === 'What Ask answered: Yes, after [#123](pr:owner/repo#123) merges.',
      `The answer goes beside them: ${draft}`);
    // Ask can have read more than these pages for it, which only its conversation knows.
    assert(draft.includes(` Ask conversation ${browser.sent[0].conversation}.\n`), `The answer names its conversation: ${draft}`);
    assert(JSON.stringify(pages) === JSON.stringify([asked(DOCS.id, DOCS.url), asked(CI.id, CI.url)]), `Both pages are read again for the task: ${JSON.stringify(pages)}`);
    // The same address open in another space shows somebody else's page, and a private page is never read.
    browser.tabs.unshift({ ...DOCS, id: 'personal', spaceId: 'personal' }, { ...CI, id: 'private', private: true });
    browser.render();
    const inFront = (await start()).pages;
    assert(JSON.stringify(inFront) === JSON.stringify([asked(DOCS.id, DOCS.url), asked(CI.id, CI.url)]), `The page in front is the one asked about: ${JSON.stringify(inFront)}`);
    browser.render({ ...DOCS, url: `${DOCS.url}?code=secret` });
    const withCode = (await start()).pages;
    assert(JSON.stringify(withCode) === JSON.stringify([asked(DOCS.id, `${DOCS.url}?code=secret`), asked(CI.id, CI.url)]), `A one-time code does not make it another page: ${JSON.stringify(withCode)}`);
    browser.tabs.splice(browser.tabs.findIndex(each => each.id === CI.id), 1);
    browser.tabs.splice(0, 1);
    browser.render({ ...DOCS, url: 'https://docs.example.com/guides/rollback' });
    const gone = (await start()).pages;
    assert(JSON.stringify(gone) === JSON.stringify([asked(null, DOCS.url), asked(null, CI.url)]), `A page that moved on or closed goes by its address: ${JSON.stringify(gone)}`);
    assert(browser.tasks.length === 4, 'Each click started one task');
  }
  finally { browser.dispose(); }
}

async function startsATask() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  const front = tab('ticket', `${jiraIssue.url}?code=secret`, jiraIssue.title);
  const browser = mount({ front });
  const start = async () => {
    button('Start a task').click();
    await settle();
    const { draft, pages } = browser.tasks.at(-1) ?? { draft: '', pages: [] };
    const { words, pages: notes } = splitPages(draft);
    return [words, ...notes.map(note => `${note.title}: ${note.kind === 'note' ? note.text : note.kind}`),
      ...pages.map(page => `${page.note}: ${page.tabId} ${page.url}${page.quote === undefined ? '' : `, marked ${page.quote}`}`)].join('|');
  };
  try {
    await openAsk();
    await pickPage('Nightly build');
    changeInput(question(), ' Fix what the ticket says ');
    await settle();
    const all = await start();
    assert(all === `Fix what the ticket says|The ticket I asked about: ${jiraIssue.key}|null: null ${front.url}, marked ${QUOTE}|The page I was on: ticket ${front.url}|The page I added: ci ${CI.url}`,
      `All that stands in the box goes with the words: ${all}`);
    button('Remove this page').click();
    await settle();
    const only = await start();
    assert(only.includes(`|null: null ${front.url}, marked ${QUOTE}|`), `What was marked goes without its page, and says where it is from: ${only}`);
    button('Add page text').click();
    await settle();
    button('Remove the selected text').click();
    button('Remove Jira context').click();
    await settle();
    const fewer = await start();
    assert(fewer === `Fix what the ticket says|The page I was on: ticket ${front.url}|The page I added: ci ${CI.url}`, `What was taken off stays out: ${fewer}`);
    button('Remove this page').click();
    button('Remove Nightly build').click();
    await settle();
    const words = await start();
    assert(words === 'Fix what the ticket says', `With every chip off only the words go: ${words}`);
  }
  finally { browser.dispose(); }
  selection = '';
  const slow = Promise.withResolvers<boolean>();
  const waiting = mount({ started: () => slow.promise });
  try {
    await openAsk();
    changeInput(question(), 'Fix the release');
    await settle();
    button('Start a task').click();
    await settle();
    await until(() => button('Start a task').querySelector('.slate-spinner') !== null, 'While the pages are read the button shows it');
    button('Start a task').click();
    slow.resolve(false);
    await until(() => button('Start a task').ariaDisabled === null, 'The button is back when nothing could start');
    assert(waiting.tasks.length === 1, 'Another click meanwhile starts nothing');
    await closeAsk();
    await openAsk();
    assert(question().value === 'Fix the release', 'Words that reached no task stay');
    changeInput(question(), '');
    await settle();
  }
  finally { waiting.dispose(); }
  const reading = Promise.withResolvers<boolean>();
  const longer = mount({ started: () => reading.promise });
  try {
    await openAsk();
    changeInput(question(), 'Fix the release');
    await settle();
    button('Start a task').click();
    changeInput(question(), 'Fix the release and the docs');
    await settle();
    reading.resolve(true);
    await until(() => button('Start a task').ariaDisabled === null, 'The task has the words of the click');
    assert(longer.tasks[0].draft === 'Fix the release', `It started with ${longer.tasks[0].draft}`);
    await closeAsk();
    await openAsk();
    assert(question().value === 'Fix the release and the docs', `Words typed while the pages were read are not lost: ${question().value}`);
    changeInput(question(), '');
    await settle();
  }
  finally { longer.dispose(); }
  for (const page of [SSO, tab('pdf', 'https://docs.example.com/notes.pdf', 'notes.pdf'), { ...CI, error: 'Unable to load this page' }]) {
    const other = mount({ front: page });
    try {
      other.tabs.push({ ...DOCS, id: 'private', title: 'Private notes', private: true });
      other.render(page);
      await openAsk();
      await pickPage('Private notes');
      changeInput(question(), 'Look at this');
      await settle();
      button('Start a task').click();
      assert(JSON.stringify(other.tasks.at(-1)) === JSON.stringify({ draft: 'Look at this',
        pages: [{ tabId: null, url: page.url, note: 'The page I was on' }, { tabId: null, url: DOCS.url, note: 'The page I added' }] }), `What Ask never reads goes by its address: ${JSON.stringify(other.tasks)}`);
      changeInput(question(), '');
      button('Remove Private notes').click();
      await settle();
    }
    finally { other.dispose(); }
  }
  selection = QUOTE;
}

async function emptiesOnlyWhatItSent() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  selection = '';
  const browser = mount();
  try {
    await openAsk();
    changeInput(question(), 'Why does it');
    await settle();
    element<HTMLButtonElement>('.ask-starter').click();
    await until(() => browser.sent.length === 1, 'A starter question goes');
    await settle();
    assert(browser.sent[0].text === 'Summarize this page' && question().value === 'Why does it', `The words that were not sent stay: ${question().value}`);
    browser.answer(item('REPLY', 'It is a checklist.'));

    const slow = Promise.withResolvers<WebPageRead>();
    window.bridge.readInAppPage = () => slow.promise;
    changeInput(question(), 'Why does it stop?');
    await settle();
    press(question(), 'Enter');
    press(question(), 'Enter');
    // Another question does not wait for that one's page.
    window.bridge.readInAppPage = async () => ({ url: DOCS.url, title: DOCS.title, read: 'WHOLE', text: 'Text' });
    changeInput(question(), 'Who wrote it?');
    await settle();
    press(question(), 'Enter');
    await until(() => browser.sent.length === 2 && question().value === '', 'Another question goes meanwhile');
    await until(() => bubbles() === 'Summarize this page|Who wrote it?|Why does it stop?', `Both stand there: ${bubbles()}`);
    changeInput(question(), 'Why does it stop? Since when?');
    await settle();
    slow.resolve({ url: DOCS.url, title: DOCS.title, read: 'WHOLE', text: 'Text' });
    await until(() => browser.sent.length === 3, 'The question goes once its page is read');
    await settle();
    assert(JSON.stringify(browser.sent.slice(1).map(each => each.text)) === JSON.stringify(['Who wrote it?', 'Why does it stop?']), `Once, as it was sent: ${JSON.stringify(browser.sent.map(each => each.text))}`);
    assert(question().value === 'Why does it stop? Since when?', `What was typed meanwhile stays: ${question().value}`);
    await closeAsk();
    await openAsk();
    assert(question().value === 'Why does it stop? Since when?', 'Also when Ask closes');
    changeInput(question(), '');
    await settle();
  }
  finally { selection = QUOTE; browser.dispose(); }
}

/** The page that marked text is from counts as asked about, also beside as many pages as Ask reads. */
async function namesTheMarkedPage() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  const browser = mount();
  const others = ['Alpha', 'Beta', 'Gamma', 'Delta'].map(name => tab(name.toLowerCase(), `https://docs.example.com/${name.toLowerCase()}`, name));
  try {
    browser.tabs.push(...others);
    browser.render();
    await openAsk();
    await until(() => quoted().includes(QUOTE), 'The selection is quoted');
    changeInput(question(), 'Do they agree?');
    button('Add pages').click();
    for (const page of others) {
      await until(() => document.querySelector('[role="option"]') !== null, 'The open pages are listed');
      [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(row => row.textContent?.includes(page.title))?.click();
      await until(() => chips().some(chip => chip.includes(page.title)), `${page.title} is added`);
    }
    button('Close').click();
    await settle();
    // On another page the text still stands in the box.
    selection = '';
    browser.render(CI);
    await pointAtAsk();
    press(question(), 'Enter');
    await until(() => browser.sent.length === 1, 'The question goes');
    assert(JSON.stringify(browser.sent[0].ask?.pages.map(page => [page.url, page.read])) === JSON.stringify([[CI.url, 'WHOLE'], ...others.map(page => [page.url, 'WHOLE']), [DOCS.url, 'LEFT_OUT']]),
      `Five pages are read, and the marked one is named: ${JSON.stringify(browser.sent[0].ask?.pages)}`);
    for (const page of others) {
      button(`Remove ${page.title}`).click();
      await settle();
    }
    changeInput(question(), '');
    await settle();
  }
  finally { selection = QUOTE; browser.dispose(); }
}

async function marksBelongToTheirPage() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  const issue = 'https://github.com/owner/repo/issues/31';
  const browser = mount();
  const marked = (url: string, quote = QUOTE) => ({ tabId: null, url, note: null, quote });
  const started = async (why: string, ...pages: AskedPage[]) => {
    button('Start a task').click();
    await settle();
    assert(JSON.stringify(browser.tasks.at(-1)?.pages) === JSON.stringify(pages), `${why}: ${JSON.stringify(browser.tasks.at(-1)?.pages)}`);
  };
  try {
    await openAsk();
    await until(() => quoted().includes(QUOTE), 'The selection is quoted');
    changeInput(question(), 'fix this');
    // The next page has nothing selected, so the text stands in the box as before.
    selection = '';
    browser.render(CI);
    await pointAtAsk();
    await started('On another tab', marked(DOCS.url), { tabId: CI.id, url: CI.url, note: 'The page I was on' });
    browser.render({ ...DOCS, url: issue });
    await pointAtAsk();
    await started('After a link in the same tab', marked(DOCS.url), { tabId: DOCS.id, url: issue, note: 'The page I was on' });
    browser.render(tab('new', '', 'New page'));
    await pointAtAsk();
    await started('With no web page in front', marked(DOCS.url));
    // Asked on one page, it can be answered by the one that came after it, which the answer names.
    selection = 'Announce it on Monday.';
    selectedAt = DOCS.url;
    browser.render({ ...DOCS, url: issue });
    await pointAtAsk();
    await started('When another page answers', marked(DOCS.url, selection), { tabId: DOCS.id, url: issue, note: 'The page I was on' });
    browser.ask({ tabId: DOCS.id, quote: 'Roll back first.', link: null, url: CI.url });
    await until(() => quoted() === 'Roll back first.', 'The page’s menu asks about its own words');
    await started('From the page’s menu', marked(CI.url, 'Roll back first.'), { tabId: DOCS.id, url: issue, note: 'The page I was on' });
    press(question(), 'Enter');
    await until(() => browser.sent.length === 1, 'The question goes');
    assert(browser.sent[0].ask?.quote === 'Roll back first.', 'A question to the Assistant quotes the words alone');
    // The answer may retell the marked words, so a task that gets it goes only where their page may go.
    assert(JSON.stringify(browser.sent[0].ask?.pages.map(page => [page.url, page.read])) === JSON.stringify([[issue, 'WHOLE'], [CI.url, 'LEFT_OUT']]),
      `The page of the marked words counts as asked about: ${JSON.stringify(browser.sent[0].ask?.pages)}`);
    await until(() => question().value === '', 'The question clears');
  }
  finally { selection = QUOTE; selectedAt = null; browser.dispose(); }
}

/** The whole app in these repositories, with these pages open and none in front until one is shown. */
function mountApp(route: string, workspaces: WorkspaceDto[], pages: InAppBrowserTab[], more: Partial<Bridge> = {}) {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  const state = (activeTabId: string | null): InAppBrowserState => ({ tabs: pages, activeTabId, spaces: [{ id: 'default', name: 'Work' }], linksSpace: null });
  let browserChanged: (next: InAppBrowserState) => void = () => {};
  const empty: AssistantViewDto = { id: '', model: null, running: false, waiting: [], items: [], rows: {}, assessing: 0, steps: [], readsPages: false };
  const stubs = {
    ...createPreviewBridge(workspaces[0].id),
    hasPat: async () => true, listHostingAccounts: async () => [], getSetupPreferences: async () => ({ step: 'COMPLETE' as const, assistantEnabled: true }),
    listWorkspaces: async () => workspaces, getWorkspace: async (id: string) => workspaces.find(each => each.id === id) ?? workspaces[0], listJiraConnections: async () => [],
    getClosedRepositories: async () => [], getWindowState: async () => ({ fullScreen: false, focused: true }),
    getInAppBrowserState: async () => state(null), onInAppBrowserState: (listener: typeof browserChanged) => { browserChanged = listener; return () => {}; },
    hideInAppBrowser: async () => browserChanged(state(null)), mountInAppBrowser: async () => {}, setInAppBrowserBounds: async () => {}, unmountInAppBrowser: async () => {},
    getPageSelection: async () => ({ text: '', url: '' }), getAssistantConversation: async (id: string) => ({ ...empty, id }), listAssistantConversations: async () => [],
    ...more,
  };
  // Anything else the app asks for on the way: listeners subscribe to nothing, reads fail as an offline backend's would.
  window.bridge = new Proxy(stubs, {
    get: (target, key) => key in target ? target[key as keyof typeof target]
      : typeof key === 'string' && key.startsWith('on') ? () => () => {} : async () => { throw new Error(`No ${String(key)} in this fixture`); },
  }) as unknown as Bridge;
  window.location.hash = route;
  const { root, dispose } = createFixtureRoot();
  flushSync(() => root.render(<App />));
  return {
    show: (page: InAppBrowserTab) => flushSync(() => browserChanged(state(page.id))),
    dispose: () => { dispose(); window.location.hash = ''; },
  };
}

/** What is not sent would stand in the box of the next scenario. */
async function emptyBox(): Promise<void> {
  changeInput(element<HTMLTextAreaElement>('textarea[aria-label="Describe a task"]'), '');
  while (document.querySelector('.page-chips .ctx-chip') !== null) {
    element<HTMLButtonElement>('.page-chips [aria-label^="Leave out"]').click();
    await settle();
  }
}

/** From Ask on a page over another place to the new task's box of a workspace, then once more to the box as it stands. */
async function joinsTheNewTaskBox() {
  const workspace = workspaceFixture();
  const page = `Text of “${DOCS.title}” from ${DOCS.url}. ${PAGE_NOTE}\n${fenced('Tag it on Monday.')}\n\n${linksBlock({ ...DOCS, links: [{ url: jiraIssue.url, text: '' }] })}`;
  const app = mountApp('#/recent', [workspace], [DOCS, CI], {
    readInAppPageText: async id => {
      if (id !== DOCS.id) throw new Error('This page could not be read.');
      return { name: 'release-checklist.txt', characters: 17 };
    },
    attachPageTextDraft: async () => ({ text: page }),
  });
  const box = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe a task"]');
  try {
    await until(() => document.querySelector('.rc-page h1') !== null, 'The app opens');
    app.show(DOCS);
    await openAsk();
    await pickPage('Nightly build');
    changeInput(question(), 'Fix the checklist');
    await settle();
    button('Start a task').click();
    await until(() => document.querySelector('.inapp-browser') === null && document.querySelectorAll('.page-chips .ctx-chip').length === 2,
      'The browser steps aside for the box with what Ask handed over');
    assert(window.location.hash === workspaceRoute(workspace.id, 'tasks'), 'The box is the one of the workspace’s tasks');
    assert(box()?.value === 'Fix the checklist', `The words stand in the box: ${JSON.stringify(box()?.value)}`);
    assert([...document.querySelectorAll('.page-chips .ctx-chip')].map(chip => chip.textContent).join('|')
      === `${DOCS.title}Page text · 17 characters · 1 link|The page I addedci.example.com`, `The page goes with its text and links, one that can't be read with its address: ${document.querySelector('.page-chips')?.textContent}`);
    await until(() => document.activeElement === box(), 'The box has the caret');
    // A second start adds to what stands there, and to the words typed since.
    changeInput(box() as HTMLTextAreaElement, 'Fix the checklist today');
    await settle();
    app.show(CI);
    await openAsk();
    changeInput(question(), 'And the build');
    await settle();
    button('Remove this page').click();
    await settle();
    button('Start a task').click();
    await until(() => box()?.value === 'Fix the checklist today\n\nAnd the build', 'The words join the ones in the box');
    assert(document.querySelectorAll('.page-chips .ctx-chip').length === 2, 'What was attached stays');
    await emptyBox();
  }
  finally { app.dispose(); }
}

/** The box shows whatever stood in front of it, and keeps what was not sent when the user goes back to look something up. */
async function showsTheBoxAndKeepsIt() {
  const workspace = workspaceFixture();
  const tasks = workspaceRoute(workspace.id, 'tasks');
  const app = mountApp(tasks, [workspace], [DOCS], {
    readInAppPageText: async () => ({ name: 'release-checklist.txt', characters: 17 }),
    attachPageTextDraft: async () => ({ text: `Text of “${DOCS.title}” from ${DOCS.url}, saved as .shifting-pages/release.txt (9 KB). Read the parts you need. ${PAGE_NOTE}`, pageId: 'release' }),
    discardPageTextDrafts: async ids => { dropped.push(...ids); },
    fetchPullRequestDetailByRef: async (repo, number) => prDetail({ repo, number, title: 'Raise the limit' }),
  });
  const dropped: string[] = [];
  const box = () => [...document.querySelectorAll<HTMLTextAreaElement>('textarea[aria-label="Describe a task"]')].find(each => each.checkVisibility());
  const held = () => `${box()?.value} | ${[...document.querySelectorAll('.page-chips .ctx-chip')].map(chip => chip.textContent).join(' | ')}`;
  const page = 'Release checklistPage text · 9 KB · in the task\'s folder';
  try {
    await until(() => box() !== undefined, 'The Tasks page opens');
    element<HTMLButtonElement>('[data-task-list="archived"]').click();
    await until(() => box() === undefined, 'The archived tasks have no box');
    app.show(DOCS);
    await openAsk();
    changeInput(question(), 'Fix the checklist');
    await settle();
    button('Start a task').click();
    await until(() => held() === `Fix the checklist | ${page}`, `The box shows with what Ask handed over: ${held()}`);

    changeInput(box() as HTMLTextAreaElement, 'Fix the checklist today');
    await settle();
    window.location.hash = '#/recent';
    await until(() => box() === undefined && document.querySelector('.rc-page h1')?.checkVisibility() === true, 'The user looks something up');
    assert(dropped.length === 0, `The page's text is not let go of: ${dropped.join()}`);
    window.history.back();
    await until(() => held() === `Fix the checklist today | ${page}`, `The box is as they left it: ${held()}`);

    // A task that another page covers is not the one they see.
    const task = window.bridge as unknown as { events: { taskId: string }[] };
    window.location.hash = workspaceAgentTaskRoute(workspace.id, task.events[0].taskId);
    await until(() => box() === undefined && [...document.querySelectorAll('textarea.agt-compose__input')].some(input => input.checkVisibility()), 'A task opens');
    openInPlace({ kind: 'pull', workspaceId: workspace.id, repo: `${workspace.monitoredOwner}/${workspace.monitoredRepo}`, number: 12 }, true);
    await until(() => [...document.querySelectorAll('.zoom-card')].some(card => card.checkVisibility()), 'A pull request opens over it');
    app.show(DOCS);
    button('Page menu').click();
    const says = () => [...document.querySelectorAll('.page-menu .slate-menu__item')].find(row => row.textContent?.startsWith('Attach page text'))?.querySelector('.page-menu__detail')?.textContent;
    await until(() => says()?.startsWith('To a new task in ') === true, `The page goes to a new task: ${says()}`);
    [...document.querySelectorAll<HTMLButtonElement>('.page-menu .slate-menu__item')].find(row => row.textContent?.startsWith('Attach page text'))?.click();
    await until(() => window.location.hash === tasks && held() === `Fix the checklist today | ${page} | ${page}`, `Its box comes out from under the pull request: ${held()}`);
    await emptyBox();
  }
  finally { app.dispose(); }
}

/** Beside the app, which moves on to other repositories while the page stays, and so do the limits. */
async function goesWhereItSays() {
  window.localStorage.setItem('shifting.browser.beside', '1');
  // Without the work list the window has room for both.
  window.localStorage.setItem('shifting.work-list-hidden', 'true');
  let closed: () => string[] = () => [];
  let attach: Parameters<Bridge['onInAppBrowserAttach']>[0] = () => {};
  const repository = (id: string) => workspaceFixture({ id, name: `owner/${id}`, selectedOwner: 'owner', selectedRepo: id, monitoredOwner: 'owner', monitoredRepo: id });
  const app = mountApp(workspaceRoute('one'), [repository('one'), repository('two')], [DOCS, CI], {
    getClosedRepositories: async () => closed(),
    onInAppBrowserAttach: listener => { attach = listener; return () => {}; },
    holdInAppPicture: async () => ({ picture: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', width: 300, height: 300, screen: 300 }), dropInAppPicture: async () => {},
    listOtherBrowsers: async () => [], readInAppPageText: async () => ({ name: 'release-checklist.txt', characters: 17 }),
    attachPageTextDraft: async () => ({ text: `Text of “${DOCS.title}” from ${DOCS.url}. ${PAGE_NOTE}\n${fenced('Tag it on Monday.')}` }),
  });
  const moveTo = async (id: string) => {
    window.location.hash = workspaceRoute(id);
    await until(() => window.localStorage.getItem('shifting.last-workspace') === id, `The app shows owner/${id}`);
    await settle();
  };
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('.page-menu .slate-menu__item')].filter(item => item.textContent?.startsWith('Attach'));
  /** What both rows of the page's menu say once it has opened, and whether they can be pressed. */
  const menu = async (says: string, pressable: boolean, why: string) => {
    button('Page menu').click();
    await until(() => rows().length === 2 && rows().every(row => row.querySelector('.page-menu__detail')?.textContent === says && row.disabled !== pressable),
      `${why}: ${rows().map(row => `${row.textContent}${row.disabled ? ' (off)' : ''}`).join(' | ')}`);
    button('Page menu').click();
    await until(() => rows().length === 0, 'The menu closes');
  };
  const picked = () => document.querySelector('.picture-area__to')?.textContent;
  try {
    await moveTo('one');
    app.show(DOCS);
    await until(() => document.querySelector('.inapp-browser-overlay.is-beside') !== null, 'The page shows beside the app');
    await menu('To a new task in owner/one', true, 'The menu names the repository in front');
    await moveTo('two');
    await menu('To a new task in owner/two', true, 'It names the one the app has moved to');

    closed = () => { throw new Error('Offline'); };
    app.show(CI);
    await menu('Shifting could not check which repositories may use this page', false, 'A page nobody could check goes nowhere');
    closed = () => [];
    await menu('To a new task in owner/two', true, 'The menu asks again each time it opens');

    closed = () => ['one', 'two'];
    app.show(DOCS);
    await menu('No repository may use pages from docs.example.com', false, 'Nor does one that no repository may have');
    // Opened in Settings meanwhile, and picked from the page's right-click menu, which names nothing.
    closed = () => [];
    attach({ tabId: DOCS.id, kind: 'picture' });
    await until(() => picked() === 'a new task in owner/two', `The picker names where the picture goes: ${picked()} ${document.querySelector('.inapp-browser__error')?.textContent}`);
    await moveTo('one');
    await until(() => picked() === 'a new task in owner/one', `It follows the app: ${picked()}`);
    closed = () => ['one', 'two'];
    await moveTo('two');
    await until(() => picked() === 'a task', 'It stays, with its way out, when there is nowhere to go any more');
    press(window, 'Escape');
    await until(() => picked() === undefined, 'Esc puts the page back');

    // Half the room is too narrow for the page and Ask, so Ask fills it.
    await openAsk();
    await until(() => column()?.classList.contains('is-takeover') === true, 'Ask takes the page area');
    changeInput(question(), 'fix this');
    await settle();
    button('Start a task').click();
    const refusal = () => document.querySelector<HTMLElement>('.inapp-browser__error');
    await until(() => refusal()?.textContent === 'No repository may use pages from docs.example.com.', `A refused start says why: ${refusal()?.textContent}`);
    assert(refusal()?.checkVisibility() === true, 'Also where Ask hides the page');
    changeInput(question(), '');
    await settle();
    await closeAsk();

    // Its text goes at once, also when it was refused the last time anybody asked.
    closed = () => ['one'];
    attach({ tabId: DOCS.id, kind: 'text' });
    await until(() => window.location.hash === workspaceRoute('two', 'tasks') && document.querySelector('.page-chips .ctx-chip')?.textContent?.startsWith(DOCS.title) === true,
      `The text stands in the box of owner/two: ${window.location.hash} ${refusal()?.textContent}`);
  }
  finally {
    app.dispose();
    for (const key of ['shifting.browser.beside', 'shifting.work-list-hidden', 'shifting.last-workspace']) window.localStorage.removeItem(key);
  }
}

async function showsTheQuestionWhileItGoes() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  const browser = mount();
  try {
    await openAsk();
    const page = Promise.withResolvers<void>();
    browser.net.page = page.promise;
    changeInput(question(), 'Can we tag today?');
    press(question(), 'Enter');
    await until(() => browser.reads.length === 1, 'The page is read first');
    assert(bubbles() === 'Can we tag today?' && question().value === '' && browser.sent.length === 0, `Its words stand there meanwhile: ${bubbles()}`);
    assert(document.querySelector('.ask-qchips .ask-mini')?.textContent === 'Release checklist' && document.querySelector('.ask-bq')?.textContent === QUOTE, 'With what goes along');
    assert(document.querySelector('.assistant-replying__now')?.textContent?.startsWith('Reading the page') === true, 'And it says what it is at');
    press(question(), 'Enter');
    page.resolve();
    await until(() => browser.sent.length > 0, 'Then it goes');
    await until(() => document.querySelector('.assistant-replying__now')?.textContent?.startsWith('Thinking') === true, 'And is thought about');
    assert(Number(browser.sent.length) === 1 && bubbles() === 'Can we tag today?', `Once: ${bubbles()}`);

    // A question that can't go waits in the box again, also when Ask was closed meanwhile.
    browser.net.refusal = 'The backend is busy';
    changeInput(question(), 'And tomorrow?');
    press(question(), 'Enter');
    await until(() => document.querySelector('.ask-error')?.textContent === 'The backend is busy', 'It says why');
    assert(question().value === 'And tomorrow?' && bubbles() === 'Can we tag today?', `Its words are back: ${question().value}`);
    const slow = Promise.withResolvers<void>();
    browser.net.page = slow.promise;
    press(question(), 'Enter');
    await until(() => browser.reads.length === 3, 'Once more');
    button('Close Ask').click();
    await until(() => column() === null, 'Ask closes');
    const said: string[] = [], hear = (event: Event) => { said.push((event as CustomEvent<string>).detail); };
    window.addEventListener('shifting:said', hear);
    slow.resolve();
    await until(() => said.length > 0, 'The window says that it could not go');
    window.removeEventListener('shifting:said', hear);
    assert(said.join() === 'Couldn’t ask the Assistant. The backend is busy', `with the reason, once: ${said.join()}`);
    await openAsk();
    await until(() => question().value === 'And tomorrow?', `They wait for it to open again: ${question().value}`);
    const slower = Promise.withResolvers<void>();
    browser.net.page = slower.promise;
    press(question(), 'Enter');
    await until(() => browser.reads.length === 4, 'And once more');
    await closeAsk();
    await openAsk();
    assert(question().value === '' && bubbles() === 'Can we tag today?|And tomorrow?', `Opened anew, it stands there on its way: ${bubbles()}`);
    slower.resolve();
    await until(() => question().value === 'And tomorrow?', `And its words come back to this box: ${question().value}`);

    const last = Promise.withResolvers<void>();
    browser.net.page = last.promise;
    press(question(), 'Enter');
    await until(() => browser.reads.length === 5 && question().value === '', 'And a last time');
    last.resolve();
    for (let turn = 0; turn < 100 && question().value === ''; turn++) await null;
    changeInput(question(), `${question().value}!`);
    await settle();
    assert(question().value === 'And tomorrow?!', `A letter typed in the moment they come back takes nothing away: ${question().value}`);
  }
  finally {
    if (column() !== null) changeInput(question(), '');
    await settle();
    browser.dispose();
  }
}

async function stopsBeforeItWent() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  selection = QUOTE;
  const browser = mount();
  const page = Promise.withResolvers<void>();
  try {
    await openAsk();
    browser.net.page = page.promise;
    changeInput(question(), 'Can we tag today?');
    press(question(), 'Enter');
    await until(() => browser.reads.length === 1, 'Its page is read, which takes long');
    button('Stop this reply').click();
    await until(() => bubbles() === '', `Stop lets go of it at once: ${bubbles()}`);
    assert(question().value === 'Can we tag today?' && document.querySelector('.ask-quote')?.textContent === QUOTE && document.querySelector('.ask-error') === null,
      `It was never asked, so its words and what was marked are in the box again: ${question().value}`);
    browser.net.page = Promise.resolve();
    press(question(), 'Enter');
    await until(() => browser.sent.length === 1, 'The same words can be asked again');
    const stops = browser.actions.length;
    page.resolve();
    await settle();
    assert(browser.sent.length === 1 && browser.actions.length === stops, `The first one neither goes after all nor stops the second: ${browser.actions.join()}`);
  }
  finally {
    if (column() !== null) changeInput(question(), '');
    await settle();
    browser.dispose();
  }
}

async function countsForEachQuestion() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  const browser = mount();
  const clock = () => document.querySelector('.assistant-replying__time')?.textContent;
  try {
    await openAsk();
    changeInput(question(), 'Can we tag today?');
    press(question(), 'Enter');
    await until(() => browser.sent.length === 1, 'A question');
    browser.since(75_000);
    button('Close Ask').click();
    await until(() => column() === null, 'Ask closes');
    await openAsk();
    await until(() => clock()?.startsWith('1:1') === true, `It counts from when it was asked: ${clock()}`);
    changeInput(question(), 'And tomorrow?');
    press(question(), 'Enter');
    await until(() => browser.sent.length === 2, 'Another one');
    assert(clock()?.startsWith('1:1') === true, `Waits in line: ${clock()}`);
    browser.goOn(item('REPLY', 'Yes, today.'));
    await until(() => document.querySelector('.ask-text')?.textContent === 'Yes, today.', 'The first has its answer');
    assert(clock()?.startsWith('0:0') === true, `The next one has a clock of its own: ${clock()}`);
  }
  finally { browser.dispose(); }
}

async function asksAboutJira() {
  const front = tab('ticket', jiraIssue.url, jiraIssue.title);
  const browser = mount({ front });
  const opened: ZoomedReference[] = [];
  const open = (event: Event) => opened.push((event as CustomEvent<ZoomedReference>).detail);
  window.addEventListener(ZOOM_REFERENCE, open);
  try {
    button('Ask about this page').click();
    await until(() => document.querySelector('[aria-label="Remove Jira context"]') !== null, 'A ticket on the connected site adds Jira');
    assert(document.querySelector('.ask-foot')?.textContent?.includes('alex@example.com'), 'The chip shows which connected account will read it');
    button('Remove Jira context').click(); await settle();
    changeInput(question(), 'What does the page say?'); press(question(), 'Enter');
    await until(() => browser.sent.length === 1 && question().value === '', 'The ordinary page question goes');
    assert(!browser.sent[0].ask?.jira && browser.sent[0].ask?.pages[0].read === 'WHOLE', 'Removing Jira keeps the page');
    button(`Add Jira ${jiraIssue.key}`).click(); await settle();
    changeInput(question(), 'Check all the replies'); press(question(), 'Enter');
    await until(() => browser.sent.length === 2 && question().value === '', 'The ticket question goes');
    assert(document.querySelector('.ask-qchips [title="The connected Jira ticket was available to Ask"]')?.textContent === jiraIssue.key,
      'The saved question names the verified ticket');
    assert(JSON.stringify(browser.sent[1].ask?.jira) === JSON.stringify({ connectionId: jiraConnection.id, cloudId: jiraIssue.cloudId }),
      'Only the connected site is sent for resolution');
    button('Remove this page').click(); await settle();
    changeInput(question(), 'Which address?'); press(question(), 'Enter');
    await until(() => browser.sent.length === 3, 'An address-only follow-up is queued');
    assert(!browser.sent[2].ask?.jira && browser.sent[2].ask?.pages[0].read === 'LEFT_OUT', 'Address-only excludes Jira');
    browser.answer(item('REPLY', 'See another ticket instead.', { id: 'reply', questionId: 'u2' }));
    browser.answer(item('REPLY', 'It is the address of the wiki.', { id: 'reply-2', questionId: 'u3' }));
    browser.render({ ...front, url: jiraIssue.url + '0' });
    const label = `Start task for ${jiraIssue.key}`;
    await until(() => document.querySelector('.ask-acts')?.textContent?.includes(label) === true, 'The answer names its original ticket');
    button(label).click();
    const [target] = opened;
    assert(target?.kind === 'jira' && target.start && !target.send && !target.draft && target.issueId === jiraIssue.id
      && target.connectionId === jiraConnection.id && target.cloudId === jiraIssue.cloudId, 'Only the verified ticket opens its normal launch flow');
    assert(target.browserNotes?.questionId === 'u2' && target.browserNotes.replyId === 'reply'
      && target.browserNotes.conversationId === browser.sent[1].conversation, 'A later question and navigation cannot replace the answered question');
    button('Start a task with this').click();
    const [{ draft, pages }] = browser.tasks;
    assert(splitPages(draft).pages.map(page => page.kind === 'note' ? page.text : page.kind).join('|') === `It is the address of the wiki.|${jiraIssue.key}`
      && JSON.stringify(pages) === JSON.stringify([{ tabId: null, url: jiraIssue.url, note: 'The page I asked about' }]),
      `A later answer still names the ticket the conversation was about, and the page that moved on: ${draft} ${JSON.stringify(pages)}`);
  }
  finally { window.removeEventListener(ZOOM_REFERENCE, open); browser.dispose(); }
}

async function leavesThePageOut() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  const browser = mount();
  try {
    button('Ask about this page').click();
    await until(() => document.querySelector('.ctx-chip') !== null, 'Ask opens');
    button('Remove this page').click();
    await until(() => document.querySelector('.ask-note')?.textContent?.includes('Only this page’s address goes.') === true, 'Without This page, only the address goes');
    changeInput(question(), 'What does it say about rollbacks?');
    press(question(), 'Enter');
    await until(() => browser.sent.length === 1, 'The question goes');
    assert(JSON.stringify(browser.reads) === JSON.stringify([[DOCS.id, false]]), `The page is not read: ${JSON.stringify(browser.reads)}`);
    browser.answer(item('REPLY', 'Nothing.', { questionId: 'u1' }));
    await until(() => document.querySelector('.ask-acts') !== null, 'The answer shows');
    button('Start a task with this').click();
    assert(browser.tasks[0].pages.map(page => page.tabId).join() === '' && browser.tasks[0].pages[0].url === DOCS.url, 'A page whose text was left out stays an address');
    button('Add page text').click();
    await until(() => document.querySelector('.ask-note') === null, 'Add page text brings This page back');
  }
  finally { browser.dispose(); }
  const blank = mount({ front: tab('new', '', 'New page') });
  try {
    button('Ask about this page').click();
    await until(() => column() !== null, 'Ask opens on a New page');
    const summarize = [...document.querySelectorAll<HTMLButtonElement>('.ask-starter')].find(starter => starter.textContent?.startsWith('Summarize this page'));
    assert(document.querySelector('.ctx-chip') === null && summarize?.disabled === true, 'With no page there is nothing to summarize');
    assert(document.body.textContent?.includes('Open a web page first') === true, 'It says why');
  }
  finally { blank.dispose(); }
  for (const [front, note] of [[SSO, 'Sign-in pages are never read'], [tab('pdf', 'https://docs.example.com/notes.pdf', 'notes.pdf'), 'can’t read the text of a PDF'],
    [{ ...CI, error: 'Unable to load this page' }, 'didn’t load']] as const) {
    const other = mount({ front });
    try {
      button('Ask about this page').click();
      await until(() => document.querySelector('.ask-note')?.textContent?.includes(note) === true, `A page that can't be read says so: ${note}`);
    }
    finally { other.dispose(); }
  }
}

async function takesThePageAreaWhenNarrow() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  // The rail's width leaves the browser 700 px, too narrow for the page's 480 and Ask's 360.
  document.documentElement.style.setProperty('--browser-rail-width', `${window.innerWidth - 700}px`);
  const browser = mount();
  try {
    await until(() => browser.mounted(), 'The page shows');
    button('Ask about this page').click();
    await until(() => column()?.classList.contains('is-takeover') === true && !browser.mounted(), 'Ask takes the page area and the page comes off');
    button('Back to page').click();
    await until(() => column() === null && browser.mounted(), 'Back to page closes Ask and shows the page');
  }
  finally {
    browser.dispose();
    document.documentElement.style.removeProperty('--browser-rail-width');
  }
}

const openAsk = async () => {
  // As with ⇧⌘A, whose A is another key than the last Return.
  otherKey();
  button('Ask about this page').click();
  await until(() => column() !== null, 'Ask opens');
  await settle();
};
const closeAsk = async () => {
  button('Close Ask').click();
  await until(() => column() === null, 'Ask closes');
};
const quoted = () => document.querySelector('.ask-quote')?.textContent ?? '';
const pointAtAsk = async () => {
  column()?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
  await settle();
};
const chips = () => [...document.querySelectorAll('.ctx-chip')].map(chip => chip.textContent ?? '');
const pickPage = async (title: string) => {
  button('Add pages').click();
  await until(() => document.querySelector('[role="option"]') !== null, 'Add pages lists the open pages');
  [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(row => row.textContent?.includes(title))?.click();
  await until(() => chips().some(chip => chip.includes(title)), `${title} is added`);
};

async function keepsAHalfWrittenQuestion() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  selection = '';
  let browser = mount();
  try {
    await openAsk();
    button('Remove this page').click();
    await pickPage('Nightly build');
    changeInput(question(), 'Is the build');
    await settle();
    await closeAsk();
    await openAsk();
    assert(question().value === 'Is the build' && chips().length === 1 && chips()[0].includes('Nightly build'),
      `Closing Ask keeps the words, the added page and what was left out: ${question().value} · ${chips().join()}`);
    const after = () => document.activeElement === question() && question().selectionStart === question().value.length;
    await until(after, 'The caret is after them');
    button('Earlier conversations').click();
    await until(() => document.querySelector('.ask-history') !== null, 'A look at the earlier ones');
    button('Back to the conversation').click();
    await until(() => document.querySelector('.ask-history') === null && after(), 'And there again on the way back');
    // Esc leaves the browser, which takes the whole page away.
    press(question(), 'Escape');
    assert(browser.actions.includes('back'), 'Esc leaves the browser');
    browser.dispose();
    browser = mount();
    await openAsk();
    assert(question().value === 'Is the build', 'Leaving the browser keeps the words too');
    changeInput(question(), 'Is the build green?');
    press(question(), 'Enter');
    await until(() => browser.sent.length === 1 && question().value === '', 'The question goes');
    await closeAsk();
    await openAsk();
    assert(question().value === '' && chips().length === 1 && chips()[0].includes('This page'), 'Once sent, Ask opens fresh');
    changeInput(question(), 'Fix the release');
    button('Start a task').click();
    await closeAsk();
    await openAsk();
    assert(question().value === '', 'Words handed to a task do not come back');
  }
  finally { selection = QUOTE; browser.dispose(); }
}

async function quotesWhatIsSelectedNow() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  const browser = mount();
  try {
    await openAsk();
    await until(() => quoted().includes(QUOTE), 'The selection is quoted');
    button('Remove the selected text').click();
    await pointAtAsk();
    assert(quoted() === '', 'Text taken off stays off while it is still selected');
    selection = 'Announce it on Monday.';
    await pointAtAsk();
    assert(quoted() === selection, `Text selected while Ask is open is quoted: ${quoted()}`);
    changeInput(question(), 'Why Monday?');
    press(question(), 'Enter');
    await until(() => browser.sent.length === 1, 'The question goes');
    assert(browser.sent[0].ask?.quote === selection, 'It goes with the text selected last');
    await until(() => question().value === '', 'The question clears');
    await pointAtAsk();
    assert(quoted() === '', 'Text already sent is not quoted again');
    await closeAsk();
    selection = '';
    browser.render(CI);
    await openAsk();
    await settle();
    assert(quoted() === '', 'Another page opens without the earlier page’s text');
    await closeAsk();
    // A right-click can select the link's own words.
    selection = 'the checklist';
    browser.ask({ tabId: CI.id, quote: '', link: 'https://docs.example.com/checklist', url: CI.url });
    await until(() => quoted() === 'https://docs.example.com/checklist', 'Ask about this link quotes its address');
    await pointAtAsk();
    assert(quoted() === 'https://docs.example.com/checklist', 'What the right-click selected does not replace it');
  }
  finally { selection = QUOTE; browser.dispose(); }
}

async function sendsWithEnter() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  const browser = mount();
  const picker = () => document.querySelector('[role="dialog"][aria-label="Add pages"]');
  try {
    await openAsk();
    changeInput(question(), 'Is it green?');
    await pickPage('Nightly build');
    press(question(), 'Enter');
    await until(() => browser.sent.length === 1, 'Enter sends once the page is added');
    assert(browser.sent[0].ask?.pages.length === 2 && picker() === null, 'The added page goes along and the picker closes');
    await until(() => question().value === '', 'The question clears');
    button('Remove Nightly build').click();
    button('Add pages').click();
    await until(() => picker() !== null, 'The picker opens');
    press(question(), 'ArrowUp');
    press(question(), 'ArrowDown');
    await settle();
    press(question(), 'Enter');
    await until(() => chips().some(chip => chip.includes('Nightly build')), 'The arrows and Enter still add a page');
    changeInput(question(), 'Summarize the comments by @alice');
    await until(() => picker()?.textContent?.includes('No open page matches') === true, 'No page is called alice');
    press(question(), 'Enter');
    await until(() => browser.sent.length === 2, 'A question can end with a name');
    assert(browser.sent[1].text === 'Summarize the comments by @alice', browser.sent[1].text);
  }
  finally { browser.dispose(); }
}

async function saysWhenItCannotAnswer() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  const off = mount({ assistantOn: false });
  try {
    button('Ask about this page').click();
    await until(() => document.body.textContent?.includes('The Assistant is off') === true, 'With the Assistant off, Ask says so');
    assert(button('Open Settings') !== null, 'It leads to Settings');
  }
  finally { off.dispose(); }
  const signedOut = mount({ ready: false });
  try {
    button('Ask about this page').click();
    await until(() => document.body.textContent?.includes('No AI provider set up') === true, 'With no usable model, Ask says so');
  }
  finally { signedOut.dispose(); }
}

async function listsEarlierConversations() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  const now = new Date().toISOString();
  const browser = mount({ summaries: [
    { id: 'a', title: 'Release checklist summary', updatedAt: now, running: false, page: { url: DOCS.url, title: DOCS.title, read: 'WHOLE' } },
    { id: 'b', title: 'Draft the announcement', updatedAt: now, running: false, page: null },
  ] });
  try {
    button('Ask about this page').click();
    await until(() => column() !== null, 'Ask opens');
    button('Earlier conversations').click();
    await until(() => document.body.textContent?.includes('Release checklist summary') === true, 'History lists conversations about pages');
    assert(!document.body.textContent?.includes('Draft the announcement'), 'About pages leaves the others out');
    button('All').click();
    await until(() => document.body.textContent?.includes('Draft the announcement') === true, 'All lists every conversation');
    changeInput(element<HTMLInputElement>('.ask-search input'), 'nowhere');
    await until(() => document.querySelector('.ask-history .ask-none')?.textContent === 'No matching conversations.', 'A search without a match doesn’t say that there are none');
    changeInput(element<HTMLInputElement>('.ask-search input'), '');
    await until(() => document.querySelector('.ask-hrow') !== null, 'They are back');
    [...document.querySelectorAll<HTMLButtonElement>('.ask-hrow')].find(row => row.textContent?.includes('Release checklist summary'))?.click();
    await until(() => document.querySelector('.ask-title')?.textContent === 'Release checklist summary', 'Choosing one shows it');
    browser.render(CI);
    await until(() => document.querySelector('.ask-title')?.textContent === 'Ask about this page', 'Another page starts its own conversation');
    browser.render(DOCS);
    await until(() => document.querySelector('.ask-title')?.textContent === 'Release checklist summary', 'Back on the first page, its conversation is there');
  }
  finally { browser.dispose(); }
  const down = mount({ front: SSO });
  down.net.failing = 'The backend is busy';
  try {
    await openAsk();
    button('Earlier conversations').click();
    await until(() => document.querySelector('.ask-history .slate-state')?.textContent === 'Couldn’t load your conversationsThe backend is busyTry again', 'Conversations that can’t be read say why');
    down.net.failing = null;
    button('Try again').click();
    await until(() => document.querySelector('.ask-history .ask-none')?.textContent === 'No conversations about pages yet.', 'Only then is none called none');
  }
  finally { down.dispose(); }
}

async function takesAPastedPicture() {
  window.localStorage.setItem('shifting.browser.askIntroduced', '1');
  const browser = mount();
  const files: unknown[] = [];
  const dropped: string[] = [];
  const send = window.bridge.sendAssistantMessage;
  let refused = true;
  Object.assign(window.bridge, {
    pasteAgentDraftAttachments: async () => [{ id: 'shot', name: 'pasted-image.png', mediaType: 'image/png', bytes: new Uint8Array([1]) }],
    discardAgentDraftAttachments: async (ids: string[]) => { dropped.push(...ids); },
    sendAssistantMessage: async (...args: Parameters<typeof send>) => {
      files.push(args[9]);
      if (refused) throw new Error('The Assistant is busy');
      return send(...args);
    },
  } satisfies Partial<Bridge>);
  const chip = () => document.querySelector('[aria-label="Leave out pasted-image.png"]');
  try {
    button('Ask about this page').click();
    await until(() => column() !== null, 'Ask opens');
    pastePicture(question());
    await until(() => chip() !== null, 'The picture stands over the question');
    button('Close Ask').click();
    await until(() => column() === null, 'Ask closes');
    button('Ask about this page').click();
    await until(() => column() !== null && chip() !== null, 'It waits there when Ask opens again');
    changeInput(question(), 'What is wrong here?');
    await settle();
    assert(button('Start a task').disabled, 'A task from here would lose the picture, so it is not offered');
    press(question(), 'Enter');
    await until(() => files.length === 1, 'The question goes with it');
    await settle();
    assert(chip() !== null && question().value === 'What is wrong here?' && dropped.length === 0, 'Refused, both stay');
    refused = false;
    press(question(), 'Enter');
    await until(() => chip() === null && question().value === '', 'Sent, both leave the box');
    assert(JSON.stringify(files[1]) === JSON.stringify([{ id: 'shot', title: 'pasted-image.png' }]) && dropped.join() === 'shot', `It went once and is let go of: ${JSON.stringify(files)} ${dropped.join()}`);
  }
  finally { browser.dispose(); }
}

export const run = () => runScenarios([
  ['Ask opens beside the live page, quotes the selection, resizes, and ⇧⌘A toggles it', opensBesideTheLivePage],
  ['A question reads its pages when sent, adds pages with @, shows what it reads, and its answer acts', asksAboutPages],
  ['Start a task takes the words with what stands beside them: the page, the marked text, the ticket and the added pages', startsATask],
  ['Ask empties its box only of what it sent, and sends it once', emptiesOnlyWhatItSent],
  ['The page of the marked text is named beside the five that Ask reads', namesTheMarkedPage],
  ['Marked text goes to a task as text of the page it was marked on, whichever is in front', marksBelongToTheirPage],
  ['What Ask hands over joins the new task’s box in the app, with the page’s text and links', joinsTheNewTaskBox],
  ['The new task’s box shows whatever stood before it, and keeps what was not sent', showsTheBoxAndKeepsIt],
  ['The page menu and the picker name where a page goes now, and a refused start says why', goesWhereItSays],
  ['A question stands there while its pages are read, and comes back when it can’t go', showsTheQuestionWhileItGoes],
  ['Stop lets go of a question whose pages are still being read', stopsBeforeItWent],
  ['Each question has a clock of its own', countsForEachQuestion],
  ['A connected Jira page can include its ticket and open a task from the answered question', asksAboutJira],
  ['Leaving This page out sends the address; pages that can\'t be read say so', leavesThePageOut],
  ['Too narrow for both, Ask takes the page area until Back to page', takesThePageAreaWhenNarrow],
  ['A half-written question outlives closing Ask or the browser, and ends once sent or handed to a task', keepsAHalfWrittenQuestion],
  ['Ask quotes what is selected now, never what was taken off, sent or left on another page', quotesWhatIsSelectedNow],
  ['A pasted picture goes with the question, and stays until it went', takesAPastedPicture],
  ['Enter sends after adding a page and after a name, and never takes a page off', sendsWithEnter],
  ['With the Assistant off or no model, Ask says why', saysWhenItCannotAnswer],
  ['History lists conversations about pages, or all, and each page keeps its own', listsEarlierConversations],
]);
