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
import { composerReads } from '../../fixtures/composerReads';
import { flushSync } from 'react-dom';
import AssistantPage from '../AssistantPage';
import type { RunningTask } from '../../agents/runningTaskModel';
import type { AgendaTargetDto, AssistantItemDto, AssistantReceiptDto, AssistantSummaryDto, AssistantViewDto, Bridge, WorkspaceDto } from '../../types';
import { uploadLine } from '../../agents/pageBlocks';
import { assert, button, changeInput, element, otherKey, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { About } from '../../ContextChip';
import { keepUnsentAbout, keepUnsentWords } from '../unsent';
import { PageInView } from '../../home/hold';
import { answering, item, long } from './answering';
import '../../index.css';

const now = () => new Date().toISOString();
const daysAgoAtNoon = (days: number) => {
  const day = new Date();
  day.setDate(day.getDate() - days);
  day.setHours(12, 0, 0, 0);
  return day.toISOString();
};

const task = (id: string): AgendaTargetDto => ({ kind: 'TASK', workspaceId: 'w1', repo: 'acme/web', number: null, id, connectionId: null, cloudId: null });

const started = (target: AgendaTargetDto, text: string): AssistantItemDto => {
  const receipt: AssistantReceiptDto = {
    operation: 'START_TASK', outcome: 'DONE', detail: 'acme/web · new worktree', target, page: null, turnId: null, fix: null, words: 'help to fix it',
  };
  return item('RECEIPT', text, { receipt });
};

const homeSlow = (): AssistantItemDto[] => [
  item('USER', 'I feel the home page loading is slow, what’s happening? The cards take a while to show up.'),
  item('REPLY', 'Home waits for three card lists, one after another, so the cards show after about 3 s. A task is now loading the lists together.'),
  started(task('t1'), 'Started “Speed up the Home page cards”'),
];

const SUMMARIES: AssistantSummaryDto[] = [
  { id: 'c1', title: 'Home page loads slowly', updatedAt: now(), running: false },
  { id: 'c2', title: 'Why did the nightly checks fail?', updatedAt: now(), running: true },
  { id: 'c3', title: 'Draft the 2.4 release notes', updatedAt: daysAgoAtNoon(1), running: false },
  { id: 'c4', title: 'Which reviews am I late on?', updatedAt: daysAgoAtNoon(6), running: false },
];

const running = (targetId: string, title: string, status: RunningTask['status']): RunningTask => ({
  id: `run-${targetId}`, workspaceId: 'w1', title, repository: 'acme/web', kind: 'TASK', targetId, status, startedAt: now(), expiresAt: null,
  pullRequestNumber: null, branch: null, parentId: null, endedAt: null, model: null, issueNumber: null, jiraKey: null, waiting: false,
});

function mount(hash: string, { items = { c1: homeSlow() } as Record<string, AssistantItemDto[]>, tasks = [running('t1', 'Speed up the Home page cards', 'RUNNING')],
  scripted = {} as Partial<Bridge> } = {}) {
  window.location.hash = hash;
  const fixture = createFixtureRoot();
  // As tall as the app gives a page, so the reply box sits at the bottom.
  fixture.host.style.height = '100vh';
  const sent: { conversation: string; text: string; files?: { id: string; title: string }[] }[] = [];
  const bridge = {
    getAssistantConversation: async id => ({ id, model: 'Opus', running: false, waiting: [], items: items[id] ?? [], rows: {}, assessing: 0 }) satisfies AssistantViewDto,
    listAssistantConversations: async () => SUMMARIES,
    sendAssistantMessage: async (conversation, text, _visible, _onScreen, _key, _shared, _ask, _intent, _target, files) => {
      sent.push({ conversation, text, files });
      items[conversation] = [...items[conversation] ?? [], item('USER', text, { conversationId: conversation })];
      return { itemId: 'u1' };
    },
    stopAssistant: async () => {},
    retryAssistant: async () => ({ itemId: 'u1' }),
    listRunningTasks: async () => tasks,
    pickAgentDraftAttachments: async () => ({ images: [], text: uploadLine('Q3 crash.log', { path: '.shifting-pages/Q3-crash.log', bytes: 12 * 1024 }), pageIds: ['log-1'] }),
    discardPageTextDrafts: async () => {},
    openAppNotice: async () => {},
    removeAppNotice: async () => {},
    ...scripted,
  } satisfies Partial<Bridge>;
  // The reply box's dictation reads the voice settings as it mounts, and the button under it the model.
  window.bridge = { ...composerReads, ...bridge, getVoiceSettings: async () => ({ enabled: false, spoken: null, written: null }), onVoiceChanged: () => () => {} } as unknown as Bridge;
  /** Draws it, also as it lies under a task that the work list opened. */
  const draw = (inView = true) => flushSync(() => fixture.root.render(<PageInView.Provider value={inView}><AssistantPage notices={[]} chatEnabled /></PageInView.Provider>));
  draw();
  return { sent, draw, dispose: fixture.dispose };
}

const pageText = () => document.querySelector('.assistant-page')?.textContent ?? '';
const rows = () => [...document.querySelectorAll<HTMLAnchorElement>('a.assistant-page__row')];

async function readsAConversationWhole() {
  const view = mount('#/assistant/c1');
  try {
    await until(() => document.querySelector('.assistant-page__title')?.textContent === 'Home page loads slowly', 'The page is titled by the conversation');
    await until(() => pageText().includes('The cards take a while to show up.') && pageText().includes('Home waits for three card lists'), 'The words and the answer read in the page');
    assert(document.querySelector('.assistant-page .assistant-zoom__turn') !== null, 'The Assistant’s turn stands beside its sparkle tile');
    assert(pageText().includes('Started “Speed up the Home page cards”'), 'The receipt for the task it started shows');
    const side = element('aside[aria-label="Started here"]');
    await until(() => side.textContent?.includes('Speed up the Home page cards') === true && side.textContent.includes('Working · acme/web'),
      `Started here lists the task and where it stands: ${side.textContent}`);
    assert(element('a.assistant-page__link').getAttribute('href') === '#/assistant', 'All conversations links to the list');
  }
  finally { view.dispose(); }
}

/** Files come first in the menu of the +. */
async function addFile() {
  element<HTMLButtonElement>('.agt-compose__add [aria-label="Add files or work"]').click();
  await until(() => document.querySelector('.agt-add-card [role="menuitem"]') !== null, 'The + opens its menu');
  element<HTMLButtonElement>('.agt-add-card [role="menuitem"]').click();
}

async function picksStoredWork() {
  const view = mount('#/assistant/c1', { scripted: { searchComposerItems: async () => [{ ref: 'issue:acme/web#12', title: 'Lists wait for each other', number: '#12', where: 'acme/web', at: '2026-12-01T00:00:00Z' }] } });
  try {
    await until(() => pageText().includes('Home waits'), 'The conversation shows');
    box().focus();
    changeInput(box(), 'Is it issue:wait');
    box().setSelectionRange(16, 16);
    box().dispatchEvent(new Event('select', { bubbles: true }));
    await until(() => document.querySelector('.agt-mentions [role="option"]') !== null, 'What is stored is listed');
    box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await until(() => box().value === 'Is it Lists wait for each other #12 ', `Return picks it: ${box().value}`);
    assert(view.sent.length === 0, 'And sends nothing');
    box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await until(() => view.sent.length === 1, 'The next one sends');
    assert(view.sent[0].text === 'Is it [Lists wait for each other #12](issue:acme/web#12)', `The Assistant can open it: ${view.sent[0].text}`);
    await until(() => bubbles().includes('Is it Lists wait for each other #12'), `The talk shows its title: ${bubbles().join()}`);
  }
  finally { view.dispose(); }
}

async function repliesInThatConversation() {
  const view = mount('#/assistant/c1');
  try {
    await until(() => document.querySelector('textarea[aria-label="Reply to the Assistant"]') !== null, 'The reply box shows');
    const box = element<HTMLTextAreaElement>('textarea[aria-label="Reply to the Assistant"]');
    changeInput(box, 'Do the same for Week.');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await until(() => view.sent.length === 1, 'Enter sends the reply');
    assert(view.sent[0].conversation === 'c1' && view.sent[0].text === 'Do the same for Week.', `The reply goes to this conversation: ${JSON.stringify(view.sent)}`);
    await until(() => box.value === '', 'The box empties once the reply is taken');
    await until(() => pageText().includes('Do the same for Week.'), 'The reply shows in the page');

    await addFile();
    await until(() => document.querySelector('.agt-compose__box .ctx-chip')?.textContent === 'Q3 crash.log12 KB', 'A file added shows over the words');
    changeInput(box, 'This is its log.');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await until(() => view.sent.length === 2 && document.querySelector('.agt-compose__box .ctx-chip') === null, 'It goes with them');
    assert(JSON.stringify(view.sent[1].files) === JSON.stringify([{ id: 'log-1', title: 'Q3 crash.log' }]), `By its id: ${JSON.stringify(view.sent[1])}`);
  }
  finally { view.dispose(); }
}

async function listsConversationsByDay() {
  const view = mount('#/assistant');
  try {
    await until(() => [...document.querySelectorAll('.assistant-page__day')].map(each => each.textContent).join() === 'Today,Yesterday,Earlier',
      'Conversations stand under Today, Yesterday and Earlier');
    assert(rows().length === 4, `Every conversation is a row: ${rows().length}`);
    assert(rows().find(row => row.textContent?.includes('Why did the nightly checks fail?'))?.textContent?.includes('Working') === true,
      'A conversation still answering says so');
    changeInput(element<HTMLInputElement>('input[aria-label="Search conversations"]'), 'release');
    await until(() => rows().length === 1 && rows()[0].textContent?.includes('Draft the 2.4 release notes') === true, 'Search keeps the titles that match');
    const search = element<HTMLInputElement>('input[aria-label="Search conversations"]');
    changeInput(search, 'missing title');
    await until(() => document.querySelector('.assistant-page__first button') !== null, 'A failed search can be cleared');
    element<HTMLButtonElement>('.assistant-page__first button').click();
    await until(() => rows().length === 4 && search.value === '', 'Clear search restores every conversation');
    changeInput(search, 'release');
    await until(() => rows().length === 1, 'Filtering again finds the release');
    rows()[0].click();
    await until(() => window.location.hash === '#/assistant/c3', 'A row opens its conversation');
    await until(() => document.querySelector('.assistant-page__title')?.textContent === 'Draft the 2.4 release notes', 'The page shows that conversation');
  }
  finally { view.dispose(); }
}

async function startsANewConversation() {
  const view = mount('#/assistant/c1');
  try {
    await until(() => pageText().includes('Home waits'), 'The conversation shows');
    element('.assistant-page').dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true, bubbles: true, cancelable: true }));
    await until(() => /^#\/assistant\/[0-9a-f-]{36}$/.test(window.location.hash), `⌘N opens a new conversation: ${window.location.hash}`);
    await until(() => pageText().includes('Ask a question or describe a task.'), 'A new conversation starts empty');
    assert(element('.assistant-page__title').textContent === 'New conversation', 'It is called New conversation until its first words');
    assert(!element('.assistant-page__foot .agt-send').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })), 'A press on Send leaves the caret in the words, in the large box too');
  }
  finally { view.dispose(); }
}

const scroller = () => element('.assistant-page__scroll');
const box = () => element<HTMLTextAreaElement>('textarea[aria-label="Reply to the Assistant"]');
const say = (text: string) => {
  changeInput(box(), text);
  box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
};
const bubbles = () => [...document.querySelectorAll('.agt-user__bubble')].map(each => each.textContent);
/** Where the newest question stands, from the top edge of what is in view. */
const newestAt = () => {
  const questions = document.querySelectorAll('[data-question]');
  return Math.round(questions[questions.length - 1].getBoundingClientRect().top - scroller().getBoundingClientRect().top);
};
const wait = (milliseconds: number) => new Promise(done => setTimeout(done, milliseconds));
/** As the wheel does, which also ends whatever still moves. */
const scrollTo = async (top: number) => {
  scroller().dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
  scroller().scrollTop = top;
  await wait(60);
};
const atEnd = () => scroller().scrollHeight - scroller().clientHeight - scroller().scrollTop < 2;

async function keepsUnsentWords() {
  const discarded: string[][] = [];
  const view = mount('#/assistant/c1', { items: { c1: homeSlow(), c3: [item('USER', 'Draft the notes'), item('REPLY', 'Here they are.')] },
    scripted: { discardPageTextDrafts: async ids => { discarded.push([...ids]); } } });
  const go = async (hash: string, shows: string) => { window.location.hash = hash; await until(() => pageText().includes(shows), shows); };
  try {
    await until(() => pageText().includes('Home waits'), 'A conversation');
    changeInput(box(), 'Is it the cards, or');
    await addFile();
    await until(() => document.querySelector('.assistant-page__files')?.textContent === 'Files aren’t kept when you leave this page.', 'Files say that they are not kept');
    await go('#/assistant/c3', 'Here they are.');
    assert(box().value === '', `Another conversation has words of its own: ${box().value}`);
    assert(discarded.flat().join() === 'log-1', 'The files are let go of');
    await go('#/assistant/c1', 'Home waits');
    await until(() => document.activeElement === box(), 'Back there, the box has the caret');
    assert(box().value === 'Is it the cards, or' && box().selectionStart === box().value.length, `After the words left there: ${box().value} at ${box().selectionStart}`);
    assert(document.querySelector('.assistant-page__files') === null, 'Without the files');
    changeInput(box(), '');
  }
  finally { view.dispose(); }
}

/** The page of a conversation whose Assistant does what the scenario says. */
function talkWith(items: AssistantItemDto[] = []) {
  const talk = answering(items);
  const { draw, dispose } = mount('#/assistant/c1', { tasks: [], scripted: talk.bridge });
  return { ...talk, draw, dispose, ask: async (text: string) => { const count = talk.sent.length; say(text); await until(() => talk.sent.length > count, `“${text}” goes`); } };
}

async function saysWhatItReads() {
  const talk = talkWith();
  try {
    await until(() => pageText().includes('Ask a question or describe a task.'), 'A conversation nobody wrote in');
    box().focus();
    await talk.ask('Why is the build failing?');
    assert(bubbles().join() === 'Why is the build failing?' && box().value === '', `The words stand in the conversation while they go: ${bubbles().join()}`);
    assert(document.activeElement === box(), 'And the next ones can be typed');
    assert(document.querySelector('.assistant-sending') !== null && document.querySelector('.assistant-replying__time')?.textContent === '0:00', 'It says that they go, and counts');
    say('And the lint?');
    assert(talk.sent.length === 1 && box().value === 'And the lint?', 'One at a time: the next words wait in the box');
    talk.take();
    await until(() => document.querySelector('.assistant-sending') === null, 'The server has them');
    assert(bubbles().length === 1, `Once, not twice: ${bubbles().join()}`);
    talk.now.steps = ['Read #12', 'Read the log of build', 'Read the log of lint', 'Read Client.java', 'Checked who changed it'];
    talk.read();
    await until(() => document.querySelectorAll('.assistant-replying__step').length === 4, 'It says what it has read');
    const steps = [...document.querySelectorAll('.assistant-replying__step')].map(step => step.textContent);
    assert(steps.join() === '2 more,Read the log of lint,Read Client.java,Checked who changed it', `The newest three, and how many before them: ${steps.join()}`);
    assert(document.querySelector('.assistant-replying__now')?.textContent?.startsWith('Thinking') === true, 'And what it is at');
    talk.now.log = [{ kind: 'WRITING', text: 'Both fail for one reason' }];
    talk.read();
    await until(() => document.querySelector('.assistant-replying__now')?.textContent?.startsWith('Writing the answer') === true, 'Which changes as it goes on');
    talk.reply('Both fail for one reason.');
    await until(() => pageText().includes('Both fail for one reason.'), 'The answer comes');
    assert(document.querySelector('.assistant-replying') === null && !pageText().includes('Read #12'), 'And its steps are gone');
  }
  finally { talk.dispose(); }
}

async function keepsThePlaceOfTheReader() {
  const talk = talkWith([item('USER', 'What changed?'), item('REPLY', long('First'))]);
  try {
    await until(() => pageText().includes('First, line 40.'), 'An old conversation');
    assert(newestAt() === 12, `It opens at its last question, with the answer from its first line: ${newestAt()}`);
    await talk.ask('And since Friday?');
    talk.take();
    await until(() => document.querySelector('.assistant-sending') === null && talk.now.running, 'A follow-up');
    await until(atEnd, 'The user’s own words come into view');
    talk.reply(long('Second'));
    await until(() => pageText().includes('Second, line 40.') && newestAt() === 12, `The answer starts at its first line: ${newestAt()}`);
    assert(document.querySelector('.assistant-news') === null, 'With nothing to offer');

    await talk.ask('One more.');
    talk.take();
    await until(atEnd, 'Another');
    await scrollTo(300);
    talk.reply(long('Third'));
    await until(() => document.querySelector('.assistant-news') !== null, 'An answer that comes meanwhile is offered');
    assert(scroller().scrollTop === 300 && element('.assistant-news').textContent === 'New answer', `And the reader stays where they are: ${scroller().scrollTop}`);
    assert(!element('.assistant-news button').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })), 'A press on the button leaves the caret where it is');
    element<HTMLButtonElement>('.assistant-news button').click();
    await until(() => newestAt() === 12 && document.querySelector('.assistant-news') === null, `The button leads to its first line: ${newestAt()}`);

    // At the end of a long answer, what comes after it shows without a way back up.
    await scrollTo(scroller().scrollHeight);
    const before = scroller().scrollTop;
    talk.now.items = [...talk.now.items, started(task('t3'), 'Started “Pin the client”')];
    talk.read();
    await until(() => pageText().includes('Pin the client'), 'A receipt after it');
    await until(atEnd, 'Comes into view');
    assert(scroller().scrollTop > before, 'Downward');

    // A hand on the page ends a glide where it is.
    await scrollTo(0);
    talk.now.items = [...talk.now.items, item('REPLY', long('Fourth'))];
    talk.read();
    await until(() => document.querySelector('.assistant-news') !== null, 'One more answer');
    element<HTMLButtonElement>('.assistant-news button').click();
    await wait(60);
    scroller().dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
    const stopped = scroller().scrollTop;
    await wait(260);
    assert(stopped > 0 && scroller().scrollTop === stopped && stopped < scroller().scrollHeight - scroller().clientHeight - 100, `It stops: ${stopped} and ${scroller().scrollTop}`);
  }
  finally { talk.dispose(); }
}

async function givesBackWhatDidNotGo() {
  const talk = talkWith([item('USER', 'What changed?'), item('REPLY', 'Two things.')]);
  try {
    await until(() => pageText().includes('Two things.'), 'A conversation');
    await talk.ask('Which two?');
    assert(bubbles().length === 2, 'The question stands there');
    changeInput(box(), 'And who did it?');
    talk.refuse('The backend is busy');
    await until(() => box().value !== 'And who did it?', 'It did not go');
    assert(box().value === 'Which two?\n\nAnd who did it?', `Its words are back above what was typed since: ${JSON.stringify(box().value)}`);
    assert(bubbles().length === 1 && document.querySelector('.assistant-error')?.textContent === 'The backend is busy', 'With the reason, and nothing in the conversation');
    await talk.ask('Which two?');
    talk.refuse('Still busy');
    await until(() => document.querySelector('.assistant-error')?.textContent === 'Still busy', 'Nor the second time');
    await talk.ask('Which two?');
    assert(talk.sent[2].key === talk.sent[1].key, 'The same words go under the same key');
    // The server got it, and only its answer was lost.
    talk.now.items = [...talk.now.items, item('USER', 'Which two?', { key: talk.sent[2].key })];
    talk.refuse('The connection was lost');
    await until(() => document.querySelector('.assistant-sending') === null, 'It did arrive');
    assert(box().value === '' && bubbles().length === 2 && document.querySelector('.assistant-error') === null, `So nobody is asked to send it again: ${JSON.stringify(box().value)}`);
    // Taken, and then the conversation can't be read for a moment.
    await talk.ask('And when?');
    talk.now.failing = 'The backend is busy';
    talk.take();
    await settle();
    await settle();
    assert(bubbles().join() === 'What changed?,Which two?,And when?' && box().value === '', `It stays where it stands until it can be: ${bubbles().join()}`);
    talk.now.failing = null;
    talk.read();
    await until(() => document.querySelector('.assistant-sending') === null, 'Then the server’s own copy takes its place');
    assert(bubbles().length === 3, 'Once');
  }
  finally { talk.dispose(); }
}

async function asksAboutWhatItsWordsAreAbout() {
  const event: About = { kind: 'event', name: 'Planning', detail: 'Friday', words: 'About the event "Planning", Friday: ' };
  const chip = () => document.querySelector('.assistant-page .ctx-chip__name')?.textContent ?? '';
  // Written in the Calendar, which shows the same conversation.
  keepUnsentWords('c1', 'Who is coming?');
  keepUnsentAbout('c1', event);
  const talk = talkWith([item('USER', 'What changed?'), item('REPLY', 'Two things.')]);
  const send = async () => { const count = talk.sent.length; otherKey(); box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await until(() => talk.sent.length > count, 'They go'); };
  try {
    await until(() => pageText().includes('Two things.'), 'A conversation');
    assert(box().value === 'Who is coming?' && chip() === 'Planning', `Its box has the words and what they are about: ${box().value} about ${chip()}`);
    await send();
    assert(chip() === '' && box().value === '', `Which goes with them: ${chip()}`);
    talk.refuse('The backend is busy');
    await until(() => box().value === 'Who is coming?' && chip() === 'Planning', 'And comes back with them');
    await send();
    assert(talk.sent[1].key === talk.sent[0].key && talk.sent[1].text === `${event.words}Who is coming?` && talk.sent[1].typed === 'Who is coming?', `They are about it each time: ${JSON.stringify(talk.sent)}`);
    talk.take();
    await until(() => document.querySelector('.assistant-sending') === null, 'They are taken');
    await talk.ask('And when?');
    assert(talk.sent[2].text === 'And when?', `The next ones are not: ${talk.sent[2].text}`);
    talk.take();
    await until(() => document.querySelector('.assistant-sending') === null, 'They are taken too');
    // Nothing was asked about it, so it does not wait for whoever comes back.
    keepUnsentAbout('c1', event);
    await until(() => chip() === 'Planning', 'The Calendar names it again');
    window.location.hash = '#/assistant';
    await until(() => document.querySelector('.assistant-page__list') !== null, 'The list');
    window.location.hash = '#/assistant/c1';
    await until(() => pageText().includes('Two things.'), 'And back');
    assert(chip() === '', `It is gone: ${chip()}`);
  }
  finally { talk.dispose(); }
}

async function standsWhileYouAreAway() {
  const talk = talkWith([item('USER', 'What changed?'), item('REPLY', 'Two things.')]);
  const said: string[] = [], hear = (event: Event) => { said.push((event as CustomEvent<string>).detail); };
  window.addEventListener('shifting:said', hear);
  const away = async () => {
    window.location.hash = '#/assistant';
    await until(() => document.querySelector('.assistant-page__list') !== null, 'The list');
    window.location.hash = '#/assistant/c1';
    await until(() => pageText().includes('Two things.'), 'And back');
  };
  try {
    await until(() => pageText().includes('Two things.'), 'A conversation');
    await talk.ask('Which two?');
    await away();
    assert(bubbles().join() === 'What changed?,Which two?' && document.querySelector('.assistant-sending') !== null && box().value === '', `The question is still on its way: ${bubbles().join()}`);
    talk.take();
    await until(() => document.querySelector('.assistant-sending') === null && bubbles().join() === 'What changed?,Which two?', 'And is taken');
    talk.reply('The limit and its name.');
    await until(() => pageText().includes('The limit and its name.'), 'Its answer comes');
    await talk.ask('Since when?');
    await away();
    talk.refuse('The backend is busy');
    await until(() => box().value === 'Since when?', 'One that could not go is back in its box');
    assert(document.querySelector('.assistant-error')?.textContent === 'The backend is busy' && bubbles().length === 2 && said.length === 0, `With the reason: ${said.join()}`);
    await away();
    assert(box().value === 'Since when?' && document.querySelector('.assistant-error') === null, 'Which is told once');
    await talk.ask('Since when?');
    assert(talk.sent[2].key === talk.sent[1].key, 'And goes under the same key');
    window.location.hash = '#/assistant';
    await until(() => document.querySelector('.assistant-page__list') !== null, 'The list');
    talk.refuse('The backend is busy');
    await until(() => said.join() === 'Couldn’t ask the Assistant. The backend is busy', `Refused while no page of it is open, the window says so: ${said.join()}`);
    window.location.hash = '#/assistant/c1';
    await until(() => pageText().includes('Two things.') && box().value === 'Since when?', 'Its words wait on its page');
    said.length = 0;
    await talk.ask('Since when?');
    talk.draw(false);
    talk.refuse('The backend is busy');
    await until(() => said.join() === 'Couldn’t ask the Assistant. The backend is busy', `So it does while something lies over the page: ${said.join()}`);
    talk.draw();
    assert(box().value === 'Since when?', 'Its words are there again');
    await talk.ask('Since when?');
    talk.take();
    await until(() => document.querySelector('.assistant-sending') === null, 'Once');
  }
  finally { window.removeEventListener('shifting:said', hear); talk.dispose(); }
}

async function triesAFailedAnswerAgain() {
  const talk = answering([item('USER', 'What changed?'), item('FAILURE', 'The provider did not answer.')]);
  let asked = 0;
  const went = Promise.withResolvers<{ itemId: string }>();
  const view = mount('#/assistant/c1', { tasks: [], scripted: { ...talk.bridge, retryAssistant: () => { asked++; return went.promise; } } });
  const retry = () => [...document.querySelectorAll<HTMLButtonElement>('.assistant-failure button')].find(each => each.textContent === 'Retry');
  try {
    await until(() => retry() !== undefined, 'A failed answer can be tried again');
    retry()?.click();
    await settle();
    retry()?.click();
    await settle();
    assert(asked === 1 && retry()?.ariaBusy === 'true', `Once: ${asked}`);
    talk.now.running = true;
    went.resolve({ itemId: 'u1' });
    await until(() => retry() === undefined && document.querySelector('.assistant-replying__time')?.textContent === '0:00', 'It is being answered, counted from now');
    assert(document.querySelector('.assistant-error') === null, 'With nothing to complain about');
  }
  finally { view.dispose(); }
}

async function saysWhenItCannotBeRead() {
  const talk = answering(homeSlow());
  talk.now.failing = 'The backend did not answer';
  const view = mount('#/assistant/c1', { scripted: talk.bridge });
  try {
    await until(() => document.querySelector('.slate-state') !== null, 'A conversation that can’t be read');
    assert(pageText().includes('Couldn’t open this conversation') && pageText().includes('The backend did not answer')
      && !['Ask a question or describe a task.', 'New conversation', 'No tasks started'].some(words => pageText().includes(words)), `It says so, and never that it is empty: ${pageText()}`);
    talk.now.failing = null;
    element<HTMLButtonElement>('.slate-state button').click();
    await until(() => pageText().includes('Home waits for three card lists'), 'Try again reads it');
    talk.now.failing = 'The backend did not answer';
    talk.read();
    await settle();
    assert(pageText().includes('Home waits for three card lists') && document.querySelector('.slate-state') === null, 'What was read stays through a failed read');
  }
  finally { view.dispose(); }
}

async function learnsFromConversation() {
  const blank = { version: 0, lesson: null, failure: null, running: null };
  const starts: string[] = [];
  const view = mount('#/assistant/c1', { scripted: {
    getGuide: async () => blank,
    listWorkspaces: async () => [{ id: 'w2', monitoredOwner: 'owner', monitoredRepo: 'repo' }] as WorkspaceDto[],
    startGuide: async (subject, request) => {
      if ('topicId' in subject && request.action === 'open' && request.context?.includes('Home waits for three card lists')) {
        starts.push(`${subject.workspaceId}:${request.question}`);
      }
      return { ...blank, running: request.requestId };
    },
  } });
  try {
    await until(() => pageText().includes('Home waits for three card lists'), 'The conversation is loaded');
    const input = element<HTMLTextAreaElement>('[aria-label="Reply to the Assistant"]');
    changeInput(input, 'Teach me about this wait'); await settle();
    assert(button('Start lesson').disabled, 'A global conversation needs a workspace even when it has task receipts');
    button('Repository: Choose repository').click();
    await until(() => document.querySelector('[role="option"][aria-selected="false"]') !== null, 'A repository can be picked');
    element('[role="option"][aria-selected="false"]').click(); await settle();
    button('Start lesson').click();
    await until(() => starts[0] === 'w2:Teach me about this wait', 'The selected workspace gets the visible answer and natural teaching request');
    button('Back to conversation').click(); await settle();
    changeInput(input, '@repo-repo /learn parallel loading'); await settle();
    button('Start lesson').click();
    await until(() => starts[1] === 'w2:parallel loading', 'The repository prefix and command stay out of the question');
    assert(!view.sent.length, 'Neither request was sent as chat');
  }
  finally { keepUnsentWords('c1', ''); view.dispose(); }
}

export const run = () => runScenarios([
  ['A conversation reads whole as a page, with the tasks it started beside it', readsAConversationWhole],
  ['A reply on the page goes to that conversation', repliesInThatConversation],
  ['A reply can name stored work, which its + and a word such as issue: list', picksStoredWork],
  ['The list groups conversations by day, searches titles and opens one', listsConversationsByDay],
  ['⌘N starts a new conversation', startsANewConversation],
  ['Unsent words stay with their conversation', keepsUnsentWords],
  ['A question stands there at once, and says what is read for its answer', saysWhatItReads],
  ['An answer starts at its first line, and is offered to whoever reads further up', keepsThePlaceOfTheReader],
  ['A question that could not go comes back to its box, once', givesBackWhatDidNotGo],
  ['Words waiting in its box go with what they are about, and come back with it', asksAboutWhatItsWordsAreAbout],
  ['A question on its way stands there when you come back', standsWhileYouAreAway],
  ['A failed answer is tried again once', triesAFailedAnswerAgain],
  ['A conversation that could not be read says so', saysWhenItCannotBeRead],
  ['Learning from an unscoped conversation requires a chosen repository', learnsFromConversation],
]);

let preview: (() => void) | null = null;

/** Leaves one state on screen for a screenshot, in the app's dark or light theme. */
export async function showPreview(name: 'page' | 'list', theme: 'green-dark' | 'green-light'): Promise<void> {
  preview?.();
  document.documentElement.dataset.theme = theme;
  const items = {
    c1: [
      ...homeSlow(),
      item('USER', 'Do the same for Week.'),
      item('REPLY', 'Started it. Week uses the same loader, so the brief reuses this change.'),
      started(task('t2'), 'Started “Make Week load lists together”'),
    ],
  };
  const tasks = [running('t2', 'Make Week load lists together', 'RUNNING')];
  const view = mount(name === 'page' ? '#/assistant/c1' : '#/assistant', { items, tasks });
  preview = view.dispose;
  await until(() => name === 'page' ? pageText().includes('Make Week load lists together') && pageText().includes('Working') : rows().length === 4, 'The preview is drawn');
}
