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
import { TWICE_MS } from '@shifting/ui/usePopoverDismiss';
import { flushSync } from 'react-dom';
import { composerReads } from '../../fixtures/composerReads';
import { assert, button, changeInput, controlTimers, element, otherKey, press as pressOn, runScenarios, settle, showPage, takeBack, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { About } from '../../ContextChip';
import type { AssistantSummaryDto, Bridge, PullRequestDetailDto, WorkspaceDto } from '../../types';
import type { GuideRequest, GuideSubject } from '../../pulls/guide/contracts';
import { refreshRunningTasks } from '../../agents/RunningTasks';
import { forgetCached, setCached } from '../../dataCache';
import { ZOOM_REFERENCE, type ZoomedReference } from '../../githubReference';
import type { RunningTask } from '../../agents/runningTaskModel';
import { Send } from 'lucide-react';
import { HOLD_MS, forgetHolds, hold } from '../../home/hold';
import HoldToasts from '../../home/HoldToasts';
import type { AppNotice } from '../../notices/contracts';
import { takePullChanges } from '../../pulls/changesRequest';
import AskBar, { focusAskBar } from '../AskBar';
import WaitingTasks from '../WaitingTasks';
import { conversationRoute, openAssistant } from '../model';
import { NEW, keepUnsentWords } from '../unsent';
import { useAssistant } from '../useAssistant';
import { answering, item, long } from './answering';
import '../../index.css';

const frame = () => new Promise(done => requestAnimationFrame(done));
const press = (target: Element, key: string, metaKey = false) => target.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey, bubbles: true, cancelable: true }));
/** Return by itself, not the second of a double press. */
const enter = (field: Element) => { otherKey(field); return press(field, 'Enter'); };
const field = () => element<HTMLTextAreaElement>('.ask-bar__field textarea');
const panel = () => document.querySelector<HTMLElement>('.ask-bar__panel');
const scroller = () => element('.ask-bar__scroll');
const bubbles = () => [...document.querySelectorAll('.agt-user__bubble')].map(each => each.textContent).join('|');
const MAIL: About = { kind: 'mail', name: 'Nightly build', detail: 'from Ana', words: 'About the mail “Nightly build” from Ana: ' };

/** Goes on to another page, with the bar over it. */
let goTo: (onScreen: string | null) => void;
const NIGHTLY: AssistantSummaryDto = { id: 'c9', title: 'The nightly build', updatedAt: new Date().toISOString(), running: false };
/** The bar over a page, as the app docks it. */
async function openBar(talk: ReturnType<typeof answering>, onScreen: string | null = null, workspaceId?: string): Promise<() => void> {
  window.bridge = { ...composerReads, ...talk.bridge, listWorkspaces: async () => [] } as unknown as Bridge;
  const { root, dispose } = createFixtureRoot();
  goTo = next => flushSync(() => root.render(<div className="browser-workspace"><div className="ask-dock">
    <AskBar chatEnabled notices={[]} workspaceId={workspaceId} onScreen={next} onLeaveWebPage={() => {}} onPage={() => {}} onOpened={() => {}} onActive={() => {}} />
  </div></div>));
  goTo(onScreen);
  focusAskBar(true);
  await until(() => document.querySelector('.ask-bar__field textarea') !== null, 'The bar opens');
  // It widens on its way to the middle.
  await Promise.all(element('.ask-bar__island').getAnimations().map(each => each.finished));
  return dispose;
}

async function ask(talk: ReturnType<typeof answering>, into: HTMLTextAreaElement, text: string): Promise<void> {
  const count = talk.sent.length;
  changeInput(into, text);
  enter(into);
  await until(() => talk.sent.length > count, `“${text}” goes`);
}

/** Leaves the answer for a new question. */
async function asksAnew(): Promise<void> {
  button('New question').click();
  await until(() => document.querySelector('.ask-bar__field textarea') !== null, 'The field is back');
}

async function growsToTheAnswer(): Promise<void> {
  const talk = answering();
  const dispose = await openBar(talk);
  const widths = new Set<number>();
  let watching = true;
  const watch = (async () => { while (watching) { await frame(); if (panel() !== null) widths.add(scroller().clientWidth); } })();
  try {
    await ask(talk, field(), 'Why is the build failing?');
    assert(bubbles() === 'Why is the build failing?' && element('.ask-bar__title').textContent === 'Why is the build failing?', `The question stands there: ${bubbles()}`);
    talk.take();
    for (const step of ['Read #12', 'Read the log of build', 'Read the log of lint']) {
      talk.now.steps = [...talk.now.steps, step];
      talk.read();
      await until(() => panel()?.textContent?.includes(step) === true, step);
      await new Promise(done => setTimeout(done, 240));
    }
    assert(widths.size === 1, `Nothing in it moves sideways while it grows: ${[...widths].join()}`);
    watching = false;
    await watch;
    const before = scroller().offsetHeight;
    talk.reply(long('Because'));
    await until(() => panel()?.textContent?.includes('Because, line 40.') === true, 'The answer');
    assert(scroller().offsetHeight - before < 200 && scroller().scrollTop === 0, `The bar grows to it rather than jumping: ${before} to ${scroller().offsetHeight}`);
    await until(() => scroller().offsetHeight > 400, 'Until it has the room there is');
    assert(scroller().scrollTop === 0 && document.querySelector('.assistant-news') === null, `And it starts at its first line: ${scroller().scrollTop}`);
  }
  finally { watching = false; dispose(); }
}

/** Its page has a box for words and what they are about, so what else goes with them comes back to the bar also while that page is open. */
async function comesBackWhole(): Promise<void> {
  const talk = answering();
  const dispose = await openBar(talk);
  try {
    keepUnsentWords(NEW, 'Look at [On merge, email eve@demo.example #12](issue:owner/repo#12)');
    await until(() => field().value === 'Look at On merge, email eve@demo.example #12', 'The picked title shows');
    enter(field());
    await until(() => talk.sent.length === 1, 'It goes');
    window.location.hash = conversationRoute(talk.sent[0].conversation);
    talk.refuse('The backend is busy');
    await until(() => panel() === null, 'It could not');
    assert(field().value === 'Look at On merge, email eve@demo.example #12', `The bar has it back: ${field().value}`);
    changeInput(field(), field().value.slice(0, -1));
    await until(() => field().value === 'Look at ', `It is still somebody else’s title, and goes whole: ${field().value}`);

    window.location.hash = '';
    const read = Promise.withResolvers<void>();
    window.bridge.listWorkspaces = async () => { await read.promise; return [{ id: 'w1', monitoredOwner: 'owner', monitoredRepo: 'repo' }] as WorkspaceDto[]; };
    button('Repository: Any repository').click();
    await until(() => document.querySelector('.agt-picker__card .slate-loading') !== null, 'The repositories are read');
    assert(document.querySelector('[role="option"]') === null, 'Until then there is nothing that a key could pick');
    read.resolve();
    await until(() => document.querySelector('[role="option"][aria-selected="false"]') !== null, 'A repository to start it in');
    element('[role="option"][aria-selected="false"]').click();
    openAssistant({ about: MAIL });
    await ask(talk, field(), 'Start a task for this');
    assert(talk.sent[1].text === `${MAIL.words}In owner/repo: Start a task for this`, `It is said with them: ${talk.sent[1].text}`);
    window.location.hash = conversationRoute(talk.sent[1].conversation);
    talk.refuse('The backend is busy');
    await until(() => panel() === null && field().value === 'Start a task for this', 'They are back beside it');
    assert(document.querySelector('.ask-bar__field .ctx-chip__name')?.textContent === 'Nightly build', 'About the same mail');

    window.location.hash = '';
    changeInput(field(), 'Fix the retry wait');
    press(field(), 'Tab');
    await until(() => talk.sent.length === 3, 'Tab asks for a draft first');
    window.location.hash = conversationRoute(talk.sent[2].conversation);
    talk.refuse('The backend is busy');
    await until(() => panel() === null && field().value === 'Fix the retry wait', 'Refused, the words are back in the bar');
    enter(field());
    await until(() => talk.sent.length === 4, 'Asked again');
    assert(talk.sent[2].intent === 'BRIEF' && talk.sent[3].intent === 'BRIEF', `Return drafts it first, and starts nothing at once: ${talk.sent[3].intent}`);
    talk.take();
  }
  finally { window.location.hash = ''; keepUnsentWords(NEW, ''); dispose(); }
}

/** Nobody sees the box of its page while a task from the work list lies over that. */
async function comesBackOverItsPage(): Promise<void> {
  const talk = answering(), dispose = await openBar(talk), page = document.createElement('main');
  page.className = 'app-content';
  page.inert = true;
  document.body.append(page);
  try {
    openAssistant({ about: MAIL });
    await ask(talk, field(), 'Who broke it?');
    window.location.hash = conversationRoute(talk.sent[0].conversation);
    talk.refuse('The backend is busy');
    await until(() => panel() === null && field().value === 'Who broke it?', 'Refused, they are back in the bar over it');
    assert(document.querySelector('.ask-bar__field .ctx-chip__name')?.textContent === 'Nightly build', 'with what they are about');
  }
  finally { page.remove(); window.location.hash = ''; keepUnsentWords(NEW, ''); dispose(); }
}

/** Words that were refused wait in the bar with the way they were asked, whatever the user does meanwhile. */
async function asksAgainAsBefore(): Promise<void> {
  const talk = answering([], [NIGHTLY]), task = 'task:w1/raise-the-limit', other = 'task:w1/fix-the-retry';
  let dispose = await openBar(talk);
  const refused = async (then: () => Promise<void> | void = () => {}) => {
    talk.refuse('The backend is busy');
    await settle();
    await then();
    focusAskBar(true);
    await until(() => (document.querySelector<HTMLTextAreaElement>('.ask-bar__field textarea')?.value ?? '') !== '', 'Its words wait in the bar');
  };
  const folds = async () => { press(field(), 'Escape'); await until(() => document.querySelector('.ask-bar__field.is-resting') !== null, 'It folds'); };
  /** With words that were refused in the field, goes on with another conversation, which refuses them too. */
  const goesOnElsewhere = async () => {
    const count = talk.sent.length;
    changeInput(field(), 'Fix the nightly retry');
    await until(() => document.querySelector('.ask-bar__choice') !== null, 'A conversation about it is offered');
    element<HTMLButtonElement>('.ask-bar__choice').click();
    await until(() => talk.sent.length > count, 'They go there');
    talk.refuse('The backend is busy');
    await until(() => panel() === null, 'which refuses them, too');
  };
  /** How the words are asked by Return, after they were asked in some way and refused. The last is what was lit in the empty field before they were written. */
  const plays: [string, string, string | null, (words: HTMLTextAreaElement) => void, () => Promise<void> | void, () => Promise<void> | void, string, string?][] = [
    ['a draft first, folded since', 'Fix the retry wait', null, words => press(words, 'Tab'), () => {}, folds, 'BRIEF'],
    ['a draft first, refused behind Settings', 'Fix the retry wait', null, words => press(words, 'Tab'), () => dispose(), async () => { dispose = await openBar(talk); }, 'BRIEF'],
    ['a draft first, and other words since', 'Fix the retry wait', null, words => press(words, 'Tab'), () => {}, () => { changeInput(field(), ''); changeInput(field(), 'What is on today?'); }, 'ANSWER'],
    ['for this task, and another one is open since', 'How long does the retry wait?', task, () => button('This task').click(), () => goTo(other), () => {}, 'ANSWER'],
    ['as a new task, and one is open since', 'Raise the limit to 20 MB', null, words => enter(words), () => goTo(other), () => {}, 'TASK'],
    ['for this task', 'How long does the retry wait?', task, () => button('This task').click(), () => {}, () => {}, 'THIS_TASK'],
    ['for this task with words that are no question, and another one is open since', 'Cover the empty case too', task, words => enter(words), () => goTo(other), () => {}, 'TASK'],
    ['for an answer alone though New task was lit', 'How long does the retry wait?', null, words => press(words, 'Enter', true), () => {}, () => {}, 'ANSWER', 'New task'],
    ['a draft first, and refused once more in another conversation', 'Fix the retry wait', null, words => press(words, 'Tab'), () => {}, goesOnElsewhere, 'BRIEF'],
  ];
  try {
    for (const [what, words, onScreen, asks, goesOn, since, wanted, first] of plays) {
      goTo(onScreen);
      if (first !== undefined) button(first).click();
      changeInput(field(), words);
      await settle();
      const count = talk.sent.length;
      asks(field());
      await until(() => talk.sent.length > count, `${what}: it goes`);
      await goesOn();
      await refused(since);
      const before = talk.sent.length;
      enter(field());
      await until(() => talk.sent.length === before + 1, `${what}: asked again`);
      assert(talk.sent[before].intent === wanted, `Asked ${what}, Return asks ${talk.sent[before].intent}, not ${wanted}`);
      talk.take();
      await until(() => document.querySelector('.assistant-sending') === null, `${what}: taken`);
      await asksAnew();
    }

    // Two are on their way, and only the first was to be drafted first. Refused, they wait together.
    goTo(null);
    const count = talk.sent.length;
    changeInput(field(), 'Fix the retry wait');
    press(field(), 'Tab');
    await until(() => talk.sent.length === count + 1, 'The first goes');
    await asksAnew();
    element<HTMLButtonElement>('.ask-bar__choice').click();
    await until(() => panel() !== null, 'Another conversation is looked at');
    await asksAnew();
    await ask(talk, field(), 'Raise the limit to 20 MB');
    await refused();
    await until(() => field().value.includes('Fix the retry wait') && field().value.includes('Raise the limit'), `Both are back: ${field().value}`);
    enter(field());
    await until(() => talk.sent.length === count + 3, 'They go again');
    assert(talk.sent[count + 2].intent === 'BRIEF', `Nothing of what was to be drafted first starts at once: ${talk.sent[count + 2].intent}`);
    talk.take();
  }
  finally { keepUnsentWords(NEW, ''); dispose(); }
}

async function comesBackToTheField(): Promise<void> {
  const talk = answering();
  const dispose = await openBar(talk);
  try {
    await ask(talk, field(), 'Why is the build failing?');
    assert(panel() !== null, 'The question goes');
    talk.refuse('The backend is busy');
    await until(() => panel() === null, 'It could not');
    assert(field().value === 'Why is the build failing?' && document.querySelector('.assistant-error')?.textContent === 'The backend is busy', `Its words are in the field, under the reason: ${field().value}`);
    enter(field());
    await until(() => talk.sent.length === 2, 'It goes again');
    assert(talk.sent[1].key === talk.sent[0].key && talk.sent[1].conversation === talk.sent[0].conversation, 'As the same question, in case it did arrive');
    talk.take();
    await until(() => document.querySelector('.assistant-sending') === null && bubbles() === 'Why is the build failing?', 'And is taken');
    // A Stop pressed while the next one is on its way still ends its reply.
    talk.now.running = false;
    await ask(talk, element<HTMLTextAreaElement>('.ask-bar__panel textarea'), 'And the lint?');
    button('Stop this reply').click();
    talk.take();
    await until(() => talk.now.items.length === 2 && !talk.now.running, 'Stop waits for the message it stops');
  }
  finally { dispose(); }
}

/** Another box of the same conversation, such as the Calendar's. */
function OtherBox({ conversation }: { conversation: string }) { useAssistant(true, conversation, true); return null; }

async function tellsOfItWhereNobodySeesIt(): Promise<void> {
  const said: string[] = [], hear = (event: Event) => { said.push((event as CustomEvent<string>).detail); };
  window.addEventListener('shifting:said', hear);
  const talk = answering([], [NIGHTLY]), stopped = Promise.withResolvers<void>();
  let dispose = await openBar(talk);
  const page = document.createElement('input');
  document.body.append(page);
  const rests = () => until(() => document.querySelector('.ask-bar__field.is-resting') !== null, 'The bar rests');
  try {
    for (const where of ['open', 'folding', 'folded', 'gone', 'folded beside another box of it'] as const) {
      await ask(talk, field(), 'Why is the build failing?');
      const other = createFixtureRoot(), beside = where === 'folded beside another box of it';
      if (beside) flushSync(() => other.root.render(<OtherBox conversation={talk.sent[talk.sent.length - 1].conversation} />));
      if (where !== 'open') {
        page.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 1 }));
        page.focus();
      }
      if (where === 'folded' || beside) await rests();
      // As Settings, which has no bar.
      if (where === 'gone') dispose();
      talk.refuse('The backend is busy');
      await settle();
      await settle();
      const says = said.splice(0).join();
      assert(says === (where === 'open' || beside ? '' : 'Couldn’t ask the Assistant. The backend is busy'), `The bar is ${where}, and the window says: ${says}`);
      other.dispose();
      if (where === 'gone') dispose = await openBar(talk);
      else if (where !== 'open') {
        await rests();
        assert(document.activeElement === page, `The bar was ${where}, so the keyboard is where the user went on: ${document.activeElement?.outerHTML.slice(0, 80)}`);
        focusAskBar(true);
      }
      await until(() => document.querySelector<HTMLTextAreaElement>('.ask-bar__field textarea')?.value === 'Why is the build failing?', 'Its words wait in the bar');
    }
    // The bar was on another conversation last, and that one's own page is open, which says nothing of this one.
    const other = createFixtureRoot();
    await ask(talk, field(), 'Why is the build failing?');
    button('New question').click();
    await until(() => document.querySelector('.ask-bar__choice') !== null, 'The recent conversations');
    element<HTMLButtonElement>('.ask-bar__choice').click();
    await until(() => panel() !== null, 'Another one opens');
    flushSync(() => other.root.render(<OtherBox conversation={NIGHTLY.id} />));
    page.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 1 }));
    await rests();
    talk.refuse('The backend is busy');
    await until(() => said.length > 0, 'The window says it, since the page of another conversation does not');
    assert(said.splice(0).join() === 'Couldn’t ask the Assistant. The backend is busy', 'with the reason, once');
    other.dispose();
    // A Stop that failed is not a question.
    talk.bridge.stopAssistant = () => stopped.promise;
    dispose();
    dispose = await openBar(talk);
    await ask(talk, field(), 'And the lint?');
    talk.take();
    await until(() => document.querySelector('.assistant-sending') === null, 'It is being answered');
    button('Stop this reply').click();
    await settle();
    button('Close the answer').click();
    await rests();
    stopped.reject(new Error('The backend is busy'));
    await settle();
    await settle();
    assert(said.join() === '', `The question went, and nothing says otherwise: ${said.join()}`);
  }
  finally { window.removeEventListener('shifting:said', hear); page.remove(); keepUnsentWords(NEW, ''); dispose(); }
}

async function asksOnceThoughItsAnswerWasLost(): Promise<void> {
  const talk = answering();
  const dispose = await openBar(talk);
  try {
    await ask(talk, field(), 'Start a task for the build');
    const [first] = talk.sent;
    talk.now.failing = 'No connection';
    talk.refuse('No connection');
    await until(() => panel() === null && field().value === 'Start a task for the build', 'Nothing says that it arrived, so its words are back');
    // Connected again, the conversation has it.
    Object.assign(talk.now, { failing: null, items: [item('USER', first.text, { key: first.key }), item('REPLY', 'Started it.')] });
    talk.read();
    await settle();
    await settle();
    enter(field());
    await until(() => talk.sent.length === 2, 'Asked again');
    assert(talk.sent[1].conversation === first.conversation && talk.sent[1].key === first.key, 'It is the same question in the same conversation, which has it only once');
    talk.take();
    await until(() => panel()?.textContent?.includes('Started it.') === true, 'and its answer opens');
  }
  finally { keepUnsentWords(NEW, ''); dispose(); }
}

async function keepsWhatIsWrittenMeanwhile(): Promise<void> {
  const talk = answering();
  let dispose = await openBar(talk);
  const askAndGoOn = async () => {
    await ask(talk, field(), 'Why is the build failing?');
    button('New question').click();
    await until(() => panel() === null, 'Back to the field');
    assert(field().value === '', `Which is free for the next question: ${field().value}`);
    changeInput(field(), 'And who broke it?');
  };
  try {
    await askAndGoOn();
    talk.refuse('The backend is busy');
    await until(() => document.querySelector('.assistant-error')?.textContent === 'The backend is busy', 'The first one could not go');
    assert(field().value === 'Why is the build failing?\n\nAnd who broke it?', `Its words are back above the new ones: ${JSON.stringify(field().value)}`);
    changeInput(field(), '');
    await askAndGoOn();
    talk.take();
    await until(() => talk.now.running, 'This one is taken');
    await settle();
    assert(field().value === 'And who broke it?', `And takes nothing along: ${field().value}`);
    // Settings has no bar. What the words are about waits with them.
    openAssistant({ about: MAIL });
    await until(() => document.querySelector('.ctx-chip__name')?.textContent === 'Nightly build', 'They are about a mail');
    dispose();
    dispose = await openBar(talk);
    await until(() => document.activeElement === field(), 'The bar takes the caret');
    assert(document.querySelector('.ctx-chip__name')?.textContent === 'Nightly build', 'They still are');
    assert(field().value === 'And who broke it?' && field().selectionStart === field().value.length, `The words outlive the bar, with the caret after them: ${field().value} ${field().selectionStart}`);
  }
  finally { keepUnsentWords(NEW, ''); dispose(); }
}

async function stopsAtThePress(): Promise<void> {
  const talk = answering();
  const stopped = Promise.withResolvers<void>();
  let stops = 0;
  const { stopAssistant } = talk.bridge;
  talk.bridge.stopAssistant = async () => { stops++; await stopped.promise; await stopAssistant(); };
  const dispose = await openBar(talk);
  try {
    await ask(talk, field(), 'Why is the build failing?');
    talk.take();
    await until(() => document.querySelector('.assistant-sending') === null, 'It is being answered');
    const stop = button('Stop this reply');
    pressOn(stop, 'keys');
    await settle();
    assert(stop.textContent === 'Stopping…' && stop.disabled, `Stop says that it was pressed, and takes no second press: ${stop.textContent}`);
    const box = element<HTMLTextAreaElement>('.ask-bar__panel textarea');
    assert(document.activeElement === box, `The button goes with the reply, so the keyboard goes on in the box: ${document.activeElement?.outerHTML.slice(0, 80)}`);
    stopped.resolve();
    await until(() => document.querySelector('.ask-bar__panel .is-stop') === null, 'It stops');
    assert(stops === 1 && document.activeElement === box, 'Once, and the keyboard is still there');
  }
  finally { dispose(); }
}

async function takesADoublePressOnce(): Promise<void> {
  const talk = answering([item('USER', 'Why did the sync time out?'), item('REPLY', 'The token ran out.')], SUMMARIES);
  const dispose = await openBar(talk);
  const page = document.createElement('button');
  const presses: string[] = [];
  page.onclick = () => { presses.push('page'); };
  document.body.append(page);
  /** One of the presses of a hand that presses more than once in a place. */
  const press = async (target: Element, detail: number) => {
    const took = target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail }));
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
    await settle();
    return took;
  };
  try {
    const row = element('.ask-bar__choice');
    await press(row, 1);
    await until(() => panel()?.textContent?.includes('The token ran out.') === true && !row.isConnected, 'A row opens its conversation');
    await press(button('New question'), 2);
    assert(panel() !== null, 'The second press of a double one is not for what has just come there');
    // A reply that stops makes the bar smaller, so the page is under the pointer then.
    assert(!await press(page, 2) && presses.length === 0 && document.querySelector('.ask-bar.is-closing') === null, `Nor for the page under it: ${presses.join()}`);
    // By now the caret is in the box for the follow-up, and spares a second press that long.
    await new Promise(done => setTimeout(done, TWICE_MS));
    assert(await press(element('.ask-bar__log'), 1) && await press(element('.ask-bar__log'), 2), 'Twice on the same words picks one');
    await press(page, 1);
    assert(presses.join() === 'page' && document.querySelector('.ask-bar.is-closing') !== null, 'A new press on the page is for it, and puts the bar away');
    await press(page, 2);
    await press(page, 3);
    assert(presses.join() === 'page,page,page', `So are the ones right after it, as on Next day, while the bar still folds: ${presses.join()}`);
    await until(() => document.querySelector('.ask-bar__field.is-resting') !== null, 'It rests');
    await press(element('.ask-bar__field.is-resting'), 1);
    assert(!await press(page, 2) && presses.join() === 'page,page,page' && document.querySelector('.ask-bar.is-focused:not(.is-closing)') !== null, 'A double press on the resting bar opens it, and leaves the page and the bar alone');
    changeInput(field(), 'And why tw');
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await until(() => document.querySelector('.ask-bar__field.is-resting') !== null, 'It rests with half a question in it');
    const resting = element('.ask-bar__field.is-resting');
    enter(resting); pressOn(resting, 'keys');
    await until(() => document.activeElement?.matches('.ask-bar__field textarea') === true, 'Return opens it');
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await settle();
    assert(talk.sent.length === 0 && field().value === 'And why tw', `and the second one of a double press asks nothing: ${talk.sent.length}`);
  }
  finally { page.remove(); keepUnsentWords(NEW, ''); dispose(); }
}

async function tellsWhereTheUserIs(): Promise<void> {
  const talk = answering([item('USER', 'Why did the sync time out?'), item('REPLY', 'The token ran out.')], SUMMARIES);
  const dispose = await openBar(talk), hash = window.location.hash;
  try {
    await ask(talk, field(), 'Why is the build failing?');
    button('New question').click();
    await until(() => document.querySelector('.ask-bar__choice') !== null, 'Back to the field and its list');
    element<HTMLButtonElement>('.ask-bar__choice').click();
    await until(() => panel()?.textContent?.includes('The token ran out.') === true, 'Another conversation');
    talk.refuse('The backend is busy');
    await until(() => document.querySelector('.assistant-error')?.textContent === 'The backend is busy', 'The first question could not go, which is told there');
    button('New question').click();
    await until(() => panel() === null, 'Back to the field');
    assert(field().value === 'Why is the build failing?' && document.querySelector('.assistant-error')?.textContent === 'The backend is busy', `Its words wait in the field, under the reason: ${field().value}`);

    // On the page of its own conversation the box is there, and has what the words are about.
    const count = talk.sent.length;
    openAssistant({ about: MAIL });
    await settle();
    enter(field());
    await until(() => talk.sent.length > count, 'Asked again');
    const { conversation } = talk.sent[count], box = () => element<HTMLTextAreaElement>('.ask-bar__panel textarea');
    const chip = () => document.querySelector('.ask-bar__panel .ctx-chip__name')?.textContent ?? '';
    window.location.hash = conversationRoute(conversation);
    talk.refuse('The backend is busy');
    await until(() => readUnsentWords(conversation) === 'Why is the build failing?', `Its words are in that page’s box: ${readUnsentWords(NEW)}`);
    assert(readUnsentWords(NEW) === '' && box().value === 'Why is the build failing?' && chip() === 'Nightly build', `And in no other, so the bar has them under that answer: ${box().value} about ${chip()}`);
    enter(box());
    await until(() => talk.sent.length === count + 2, 'They go from there');
    const [first, again] = talk.sent.slice(count);
    assert(again.key === first.key && again.text === `${MAIL.words}Why is the build failing?` && again.typed === 'Why is the build failing?' && chip() === '', `As the same question about the same: ${JSON.stringify(again)}`);
    talk.refuse('The backend is busy');
    await until(() => box().value === 'Why is the build failing?' && chip() === 'Nightly build', 'Refused, both are back');
    button('Leave out Nightly build').click();
    await until(() => chip() === '' && document.activeElement === box(), '× leaves that out, and the keyboard is in the box');
    enter(box());
    await until(() => talk.sent.length === count + 3, 'Without it');
    assert(talk.sent[count + 2].text === 'Why is the build failing?', `The words go alone: ${talk.sent[count + 2].text}`);
    talk.take();
    await until(() => document.querySelector('.assistant-sending') === null, 'They are taken');
  }
  finally { window.location.hash = hash; keepUnsentWords(NEW, ''); dispose(); }
}

async function comesBackAsItFolds(): Promise<void> {
  const dispose = await openBar(answering());
  const island = () => element('.ask-bar').className;
  try {
    press(field(), 'Escape');
    await settle();
    assert(island().includes('is-closing') && document.activeElement !== field(), 'Escape folds the bar and takes the keyboard out of it');
    focusAskBar();
    await until(() => document.activeElement === field(), 'Asked for meanwhile, it is back with the caret');
    await new Promise(done => setTimeout(done, 400));
    assert(island() === 'ask-bar is-focused', `And stays: ${island()}`);
  }
  finally { dispose(); }
}

const readUnsentWords = (id: string): string => new Map<string, string>(JSON.parse(window.localStorage.getItem('shifting.assistant-drafts') ?? '[]') as [string, string][]).get(id) ?? '';
const SUMMARIES: AssistantSummaryDto[] = [{ id: 'c1', title: 'Why did the sync time out?', updatedAt: new Date().toISOString(), running: false }];

async function opensAnOldOne(): Promise<void> {
  const talk = answering([item('USER', 'Why did the sync time out?'), item('REPLY', 'The token ran out.')], SUMMARIES);
  const dispose = await openBar(talk);
  try {
    await until(() => document.querySelector('.ask-bar__choice') !== null, 'Recent has it');
    talk.now.failing = 'The backend did not answer';
    element<HTMLButtonElement>('.ask-bar__choice').click();
    await until(() => panel() !== null, 'It opens');
    assert(panel()?.textContent?.includes('Sending') === false, 'Nothing says that anything was sent');
    await until(() => panel()?.querySelector('.slate-state') !== null, 'A failed read says so');
    assert(panel()?.textContent?.includes('Couldn’t open this conversation') === true && panel()?.textContent?.includes('The backend did not answer') === true, `With the reason: ${panel()?.textContent}`);
    talk.now.failing = null;
    button('Try again').click();
    await until(() => panel()?.textContent?.includes('The token ran out.') === true, 'Try again opens it');
    await settle();
    assert(getComputedStyle(element('.assistant-reply')).animationName === 'none', 'What was there is simply there');
    talk.reply('It is renewed now.');
    await until(() => document.querySelectorAll('.assistant-reply').length === 2, 'A new answer');
    assert(getComputedStyle(element('.assistant-reply.is-fresh')).animationName === 'appear', 'Fades in');
  }
  finally { dispose(); }
}

async function goesOnWithAnOldOne(): Promise<void> {
  const talk = answering([item('USER', 'Why did the sync time out?'), item('REPLY', long('Because'))], SUMMARIES);
  const dispose = await openBar(talk);
  const places: number[] = [];
  try {
    changeInput(field(), 'sync time');
    await until(() => document.querySelector('.ask-bar__choice') !== null, 'Typed words find it');
    element<HTMLButtonElement>('.ask-bar__choice').click();
    await until(() => bubbles() === 'Why did the sync time out?|sync time', `They go on with it: ${bubbles()}`);
    for (let count = 0; count < 12; count++) {
      await frame();
      places.push(Math.round([...document.querySelectorAll('[data-question]')].at(-1)?.getBoundingClientRect().top ?? 0));
    }
    assert(new Set(places).size === 1, `And stand at its end at once, without everything before them running by: ${places.join()}`);
    talk.take();
    await until(() => document.querySelector('.assistant-sending') === null, 'They are taken');
  }
  finally { dispose(); }
}

async function keepsAFollowUpWithItsAnswer(): Promise<void> {
  const old = [item('USER', 'Why did the sync time out?'), item('REPLY', 'The token ran out.')];
  const talk = answering(old, SUMMARIES);
  // Every conversation but the old one starts empty.
  const read = talk.bridge.getAssistantConversation;
  talk.bridge.getAssistantConversation = async id => ({ ...await read(id), ...id === 'c1' || talk.sent.length > 0 ? {} : { items: [] } });
  const dispose = await openBar(talk);
  const box = () => element<HTMLTextAreaElement>('.ask-bar__panel textarea');
  const recent = async () => {
    await until(() => document.querySelector('.ask-bar__choice') !== null, 'Recent has it');
    element<HTMLButtonElement>('.ask-bar__choice').click();
    await until(() => panel()?.textContent?.includes('The token ran out.') === true, 'It opens');
  };
  try {
    await recent();
    changeInput(box(), 'And who renews');
    button('New question').click();
    await until(() => panel() === null, 'A new question');
    talk.now.items = [];
    await ask(talk, field(), 'What next?');
    assert(box().value === '', `It starts with an empty box: ${box().value}`);
    talk.take();
    await until(() => document.querySelector('.assistant-sending') === null, 'It goes');
    button('New question').click();
    await until(() => panel() === null, 'Back to the field');
    Object.assign(talk.now, { running: false, items: old });
    await recent();
    await until(() => document.activeElement === box(), 'The box has the caret');
    assert(box().value === 'And who renews' && box().selectionStart === box().value.length, `After the words left there: ${box().value}`);
    changeInput(box(), '');
  }
  finally { dispose(); }
}

const TASK: RunningTask = { id: 'task-1', workspaceId: 'w1', title: 'Cap the retry delay', repository: 'owner/repo', kind: 'TASK', targetId: 'task-1', status: 'WAITING', startedAt: new Date().toISOString(),
  expiresAt: null, pullRequestNumber: null, branch: null, parentId: null, endedAt: null, model: null, issueNumber: null, jiraKey: null, waiting: false };
const task = (id: string, title: string, more: Partial<RunningTask> = {}): RunningTask => ({ ...TASK, id, targetId: id, title, ...more });
const minutes = (count: number) => new Date(Date.now() + count * 60_000).toISOString();
const notice = (id: string, kind: AppNotice['kind'], message: string, more: Partial<AppNotice> = {}): AppNotice => ({ delivery: 'INTERRUPT', deliveryReason: '', report: null, id, kind, taskId: TASK.id, workspaceId: 'w1',
  turnId: 'turn-1', reviewId: null, title: TASK.title, pullRequest: null, pullRequestTitle: null, changes: null, laneId: 'claude', occurredAt: minutes(-18), repository: 'owner/repo', message, ...more });
const QUESTION = notice('question:turn-1', 'QUESTION', 'Keep the old name for one more release?');
const REVIEW = task('task-3', 'Review: Name the setting', { kind: 'REVIEW', targetId: 'review-3', status: 'COMPLETED', pullRequestNumber: 12, pullRequestTitle: 'Name the setting', endedAt: minutes(-60) });
const REVIEWED = notice('finished:turn-3', 'TURN_FINISHED', 'Two comments.', { taskId: REVIEW.id, reviewId: 'review-3', pullRequest: 'owner/repo#12', occurredAt: minutes(-61) });
const finding = (id: string) => ({ id, label: id, title: id, body: id, severity: null, path: null, line: null, outdated: false, version: 0, revision: 1, ran: null });
const DIGEST = { host: 'GitHub', review: null, options: [], asked: null, message: null, report: null, answer: null, pull: null };
const DIGESTS: Record<string, object> = { [REVIEWED.id]: { ...DIGEST,
  pull: { number: 12, title: 'Name the setting', url: '', state: 'open', draft: false, mine: false, author: 'ana', head: 'h1', base: 'main', additions: 1, deletions: 1, files: 1, checks: [], approvers: [], youApproved: false, mergeBlocked: false,
    mergeable: true, canMerge: false },
  review: { reviewedHead: 'h1', currentHead: 'h1', filesRead: 1, filesChanged: 1, complete: true, omissions: [], warnings: [], commands: [], handled: 0, fixTask: null, submittedAt: null, findings: [finding('F-1'), finding('F-2')] } } };

const ROW = '.waiting-list .slate-menu__item';

/** The count beside the bar over a page with a field of its own, whose tasks and notices change as a scenario says. */
async function openCount() {
  let tasks: RunningTask[] = [], notices: AppNotice[] = [];
  window.bridge = { ...composerReads,
    listRunningTasks: async () => tasks,
    readNoticeDigests: async (asked: { noticeId: string }[]) => asked.map(({ noticeId }) => ({ noticeId, ...DIGESTS[noticeId] ?? DIGEST })),
  } as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot(), opened: ZoomedReference[] = [];
  const hear = (event: Event) => { opened.push((event as CustomEvent<ZoomedReference>).detail); };
  window.addEventListener(ZOOM_REFERENCE, hear);
  const draw = (onHome = false) => flushSync(() => root.render(<><input aria-label="Page" /><div className="browser-workspace"><div className="ask-dock">
    <WaitingTasks notices={notices} onHome={onHome} onActive={() => {}} /></div></div><HoldToasts onPage={() => {}} /></>));
  const show = showPage();
  draw();
  return {
    host, draw, opened,
    count: () => host.querySelector<HTMLButtonElement>('.waiting-count'),
    list: () => host.querySelector('.waiting-list:not([data-leaving])'),
    rows: () => [...host.querySelectorAll<HTMLButtonElement>(ROW)],
    /** The next reads of what runs and of what it says. */
    now: async (next: RunningTask[], says: AppNotice[]) => { tasks = next; notices = says; refreshRunningTasks(); await settle(); draw(); await settle(); },
    dispose: () => { dispose(); show(); window.removeEventListener(ZOOM_REFERENCE, hear); },
  };
}

async function listsWhatWaits(): Promise<void> {
  const view = await openCount();
  try {
    await view.now([task('task-4', 'Retry an upload', { status: 'RUNNING' }), task('task-5', 'Sort the log', { status: 'COMPLETED', endedAt: minutes(-5) })],
      [notice('finished:turn-5', 'TURN_FINISHED', 'The log is sorted.', { taskId: 'task-5' })]);
    assert(view.count() === null, 'Work that runs, or is done and asks nothing, shows no count');

    await view.now([TASK, task('task-2', 'Drop the old table', {}), REVIEW, task('task-4', 'Retry an upload', { status: 'RUNNING' })],
      [QUESTION, notice('approval:a2', 'APPROVAL', 'Run a command outside the sandbox', { taskId: 'task-2', occurredAt: minutes(-1), expiresAt: minutes(11.9) }), REVIEWED]);
    await until(() => view.count()?.textContent === '3waiting', `Three wait: ${view.count()?.textContent}`);
    assert(view.count()?.title === '3 tasks waiting on you' && view.count()?.ariaLabel === '3 tasks waiting on you', 'It says so in words');
    view.count()?.click();
    await until(() => view.rows().length === 3, 'A click lists them');
    const says = view.rows().map(row => [row.querySelector('.slate-menu__label > span'), row.querySelector('small'), row.querySelector('.slate-menu__note')].map(each => each?.textContent).join(' | '));
    assert(JSON.stringify(says) === JSON.stringify(['Drop the old table | Run a command outside the sandbox | 12m left', 'Name the setting | 2 comments to check before you review | 1h',
      'Cap the retry delay | Keep the old name for one more release? | 18m']), `The first to run out leads, then the longest waiting, each with what it asks: ${JSON.stringify(says)}`);
    view.draw(true);
    assert(view.count() === null && view.list() === null, 'Home lists them itself');
  }
  finally { view.dispose(); }
}

async function opensWhereItAsks(): Promise<void> {
  const view = await openCount();
  const failed = task('task-6', 'Review: Sort the log', { kind: 'REVIEW', targetId: 'review-6', status: 'FAILED', pullRequestNumber: 13, pullRequestTitle: 'Sort the log' });
  const pick = async (title: string) => {
    view.count()?.click();
    await until(() => view.list() !== null, 'The list opens');
    view.rows().find(row => row.textContent?.includes(title))?.click();
    await settle();
    assert(view.list() === null, 'It closes behind the task');
    return JSON.stringify(view.opened.at(-1));
  };
  try {
    await view.now([TASK, REVIEW, failed], [QUESTION, REVIEWED, notice('failed:turn-6', 'FAILURE', 'The provider did not answer.', { taskId: failed.id, reviewId: 'review-6', pullRequest: 'owner/repo#13' })]);
    await until(() => view.count()?.textContent === '3waiting', 'Three wait');
    assert(await pick('Cap the retry delay') === '{"kind":"task","taskId":"task-1","workspaceId":"w1"}', `A question opens its task: ${JSON.stringify(view.opened.at(-1))}`);
    assert(await pick('Name the setting') === '{"kind":"pull","repo":"owner/repo","number":12,"workspaceId":"w1","reviewId":"review-3"}', `A review opens its pull request: ${JSON.stringify(view.opened.at(-1))}`);
    assert(takePullChanges('owner/repo', 12) === 'review' && takePullChanges('owner/repo', 12) === null, 'At its comments, once');
    assert(await pick('Sort the log') === '{"kind":"review","reviewId":"review-6","workspaceId":"w1"}', `One that failed has none, so it opens its conversation: ${JSON.stringify(view.opened.at(-1))}`);

    view.count()?.focus();
    view.count()?.click();
    await until(() => view.list() !== null, 'The list opens again');
    press(element('.waiting-list', view.host), 'Escape');
    await settle();
    assert(view.list() === null && document.activeElement === view.count(), 'Escape closes it and gives the keyboard back');
  }
  finally { view.dispose(); }
}

async function marksOneRead(): Promise<void> {
  const view = await openCount(), timers = controlTimers(HOLD_MS);
  const cleared: string[] = [];
  window.bridge.removeAppNotice = async (id, whole) => { cleared.push(whole ? 'whole' : id); };
  const marks = () => [...view.host.querySelectorAll<HTMLButtonElement>('.waiting-list [aria-label="Mark as read"]')];
  const visible = () => marks().filter(mark => getComputedStyle(mark).opacity === '1');
  try {
    await view.now([TASK, REVIEW], [QUESTION, REVIEWED]);
    await until(() => view.count()?.textContent === '2waiting', 'A question and a finished review wait');
    pressOn(element('.waiting-count', view.host));
    await until(() => marks().length === 2, 'Each task has its own check');
    assert(visible().length === 0, 'No check shows before a row is pointed at');
    view.rows()[0].dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
    await until(() => visible().length === 1 && visible()[0] === marks()[0], 'Only the pointed-at row shows its check');
    marks()[0].click();
    await until(() => view.count()?.textContent === '1waiting' && view.rows().length === 1, 'The count drops and the list stays open');
    assert(view.rows()[0].textContent?.includes(TASK.title) && view.opened.length === 0, 'Only the question remains and nothing opened');
    await until(() => document.querySelector('.hold-toast .hold-undo') !== null, 'The user can undo it');
    await takeBack(element<HTMLButtonElement>('.hold-toast .hold-undo'));
    await until(() => marks().length === 2, 'Undo puts the review back');
    assert(timers.tick() === 0 && cleared.length === 0, 'Undo cancels the clear');
    press(view.rows()[0], 'Home');
    await until(() => visible()[0] === marks()[0], 'The keyboard shows the check too');
    pressOn(marks()[0], 'keys');
    await until(() => marks().length === 1, 'The review leaves again');
    timers.tick();
    assert(cleared.join() === REVIEWED.id, 'Only the review notice was cleared');
    marks()[0].click();
    await until(() => view.count() === null && view.list() === null, 'The last check closes the list');
    timers.tick();
    assert(cleared.join() === [REVIEWED.id, QUESTION.id].join() && view.opened.length === 0, 'Neither task opened');
  }
  finally { timers.restore(); forgetHolds(); view.dispose(); }
}

async function marksAllRead(): Promise<void> {
  const view = await openCount(), timers = controlTimers(HOLD_MS);
  const cleared: string[] = [];
  window.bridge.removeAppNotice = async (id, whole) => { cleared.push(whole ? 'whole' : id); };
  const second = notice('question:second', 'QUESTION', 'Keep the old default?', { occurredAt: minutes(-5) });
  const later = notice('question:later', 'QUESTION', 'Change the example?');
  const waiting = [QUESTION, REVIEWED, second, later];
  const markAll = async () => {
    view.count()?.click();
    await until(() => view.rows().length === 2, 'The two tasks are listed');
    const all = button('Mark all as read', view.host);
    assert(all.getBoundingClientRect().bottom <= view.rows()[0].getBoundingClientRect().top, 'Mark all sits above the tasks');
    all.click();
    await until(() => view.list() === null && view.count() === null, 'The list and count close together');
  };
  try {
    setCached('seed:agenda:', { heldNotices: [later.id], nextHoldAt: minutes(60) });
    await view.now([TASK, REVIEW], waiting);
    await until(() => view.count()?.textContent === '2waiting', 'One task has two questions, the other a review');
    await markAll();
    await until(() => document.querySelectorAll('.hold-toast .hold-undo').length === 1, 'One Undo for the whole list');
    await takeBack(element<HTMLButtonElement>('.hold-toast .hold-undo'));
    assert(view.count()?.textContent === '2waiting' && timers.tick() === 0 && cleared.length === 0, 'Undo brings both tasks back before any clear');
    await markAll();
    const fresh = notice('question:new', 'QUESTION', 'Update the docs too?', { occurredAt: minutes(-1) });
    await view.now([TASK, REVIEW], [...waiting, fresh]);
    assert(view.count()?.textContent === '1waiting' && view.list() === null, 'A new question on the same task still counts');
    assert(timers.tick() === 1, 'One action was waiting');
    await settle();
    assert(cleared.sort().join() === [QUESTION.id, second.id, REVIEWED.id].sort().join() && view.opened.length === 0, 'Only the notices waiting at the click were cleared');
  }
  finally { forgetCached('seed:agenda:'); timers.restore(); forgetHolds(); view.dispose(); }
}

/** An answer given anywhere counts at once, and one that could not go asks again; the window's toast says why. */
async function followsTheAnswer(): Promise<void> {
  // The five seconds of Undo pass when the test says so.
  const timers = controlTimers(HOLD_MS);
  const clock = Date.now;
  const at = clock();
  Date.now = () => at;
  const view = await openCount();
  try {
    await view.now([TASK], [QUESTION]);
    await until(() => view.count()?.textContent === '1waiting', 'A task asks');
    hold(QUESTION.id, { pending: 'Sending: Keep it', done: 'Sent: Keep it', icon: Send }, { verdict: 'Keep the old name?', itemKey: 'repo#1', by: 'Dev agent' }, async () => { throw new Error('The task is being moved'); });
    await settle();
    assert(view.count() === null, 'Answered, it asks for nothing');
    await view.now([TASK], [QUESTION, notice('question:turn-2', 'QUESTION', 'Name it in the log too?', { occurredAt: minutes(-2) })]);
    assert(view.count()?.textContent === '1waiting', 'Unless it asks something else, too');
    await view.now([TASK], [QUESTION]);
    timers.tick();
    await until(() => document.querySelector('.hold-toast[role="alert"]')?.textContent?.includes('The task is being moved') === true, 'It could not go, and the window says why');
    assert(view.count()?.textContent === '1waiting', 'So the task asks again');
    view.count()?.click();
    await until(() => view.list() !== null, 'The question is back in the list');
    button('Mark all as read', view.host).click();
    await until(() => view.count() === null, 'The earlier failure does not mask a newer Mark all as read');
  }
  finally { Date.now = clock; timers.restore(); forgetHolds(); view.dispose(); }
}

async function leavesOutWhatWasSetAside(): Promise<void> {
  const view = await openCount();
  const setAside = async (nextHoldAt: string) => { setCached('seed:agenda:', { heldNotices: [QUESTION.id], nextHoldAt }); view.draw(); await settle(); };
  try {
    await view.now([TASK], [QUESTION]);
    await until(() => view.count() !== null, 'A task asks');
    await setAside(minutes(60));
    assert(view.count() === null, 'Set aside on Home, it does not count');
    await setAside(minutes(-1));
    assert(view.count() !== null, 'Once it comes back, it does');
  }
  finally { forgetCached('seed:agenda:'); view.dispose(); }
}

async function opensNoListByItself(): Promise<void> {
  const view = await openCount();
  try {
    await view.now([TASK], [QUESTION]);
    await until(() => view.count() !== null, 'A task asks');
    view.count()?.click();
    await until(() => view.list() !== null, 'The list opens');
    await view.now([], []);
    assert(view.list() === null, 'It closes with nothing to list');
    await view.now([TASK], [QUESTION]);
    assert(view.count() !== null && view.list() === null, 'And stays closed when the next one asks');
  }
  finally { view.dispose(); }
}

async function learnsInPlace(): Promise<void> {
  const talk = answering();
  const dispose = await openBar(talk, 'task:t1', 'w1');
  const starts: { subject: GuideSubject; request: GuideRequest }[] = [];
  const blank = { version: 0, lesson: null, failure: null, running: null };
  window.bridge.getGuide = async () => blank;
  window.bridge.startGuide = async (subject, request) => { starts.push({ subject, request }); return { ...blank, running: request.requestId }; };
  try {
    changeInput(field(), 'Teach me how to check this result');
    enter(field());
    await until(() => starts.length === 1, 'A teaching request starts Learn in the task');
    const first = starts[0];
    assert('taskId' in first.subject && first.subject.taskId === 't1' && first.subject.workspaceId === 'w1' && !talk.sent.length,
      'The task is the source of the lesson, and is not sent a turn');
    button('Back to conversation').click(); await settle();
    goTo('pr:owner/repo#47');
    const head = 'a'.repeat(40);
    window.bridge.getWorkspace = async id => ({ id, monitoredOwner: 'owner', monitoredRepo: 'repo',
      hostingServer: { provider: 'GITHUB', webBaseUrl: 'https://github.com' } } as WorkspaceDto);
    const preview = Promise.withResolvers<PullRequestDetailDto>();
    let reading = false;
    window.bridge.fetchPullRequestDetailByRef = () => { reading = true; return preview.promise; };
    changeInput(field(), '/learn this review'); enter(field());
    await until(() => reading, 'Read the current PR before starting a lesson');
    goTo('task:t2');
    preview.resolve({ repo: 'owner/repo', number: 47, headSha: head } as PullRequestDetailDto);
    await settle();
    assert(starts.length === 1 && field().value === '/learn this review' && !document.querySelector('dialog:modal'),
      'Moving away while the PR loads cancels that launch and retains the question');
    goTo('pr:owner/repo#47');
    window.bridge.fetchPullRequestDetailByRef = async (repo, number, route) => {
      assert(route === 'w1', 'Read the revision in the active workspace');
      return { repo, number, headSha: head } as PullRequestDetailDto;
    };
    await ask(talk, field(), 'Why does this retry?');
    talk.take(); await settle();
    talk.reply('A retry protects the checkpoint.');
    await until(() => panel()?.textContent?.includes('protects the checkpoint') === true, 'The regular chat reply is visible');
    const reply = element<HTMLTextAreaElement>('[aria-label="Ask a follow-up"]');
    changeInput(reply, '/learn the new code path'); enter(reply);
    await until(() => starts.length === 2, 'A follow-up can start a lesson too');
    const { subject, request } = starts[1];
    assert('number' in subject && subject.number === 47 && subject.head === head && subject.workspaceId === 'w1', 'The lesson opens at the visible PR revision');
    assert(request.action === 'open' && request.question === 'the new code path' && request.context?.includes('Why does this retry?')
      && request.context.includes('protects the checkpoint') && talk.sent.length === 1, 'The lesson receives recent messages without sending a follow-up');
    button('Back to conversation').click(); await settle();
    assert(panel() !== null && reply.value === '/learn the new code path', 'Closing before a save preserves both the answer and the draft');
    window.bridge.listWorkspaces = async () => [{ id: 'w2', monitoredOwner: 'owner', monitoredRepo: 'other' }] as WorkspaceDto[];
    changeInput(reply, '@repo-other /learn logs'); enter(reply);
    await until(() => starts.length === 3, 'The explicitly named repository is used');
    const elsewhere = starts[2];
    assert(elsewhere.subject.workspaceId === 'w2' && 'topicId' in elsewhere.subject && elsewhere.request.action === 'open'
      && !elsewhere.request.context, 'An explicit workspace change leaves the original PR and its chat behind');
  }
  finally { keepUnsentWords(NEW, ''); dispose(); }
}

async function choosesLessonWorkspace(): Promise<void> {
  const talk = answering();
  const dispose = await openBar(talk);
  try {
    window.bridge.listWorkspaces = async () => [{ id: 'w1', monitoredOwner: 'owner', monitoredRepo: 'repo' }] as WorkspaceDto[];
    changeInput(field(), '/learn'); enter(field()); await settle();
    assert(!talk.sent.length && button('Start lesson').disabled && document.body.textContent?.includes('Choose a repository for this lesson.'),
      'The global command waits for an explicit repository and is never sent as chat');
    button('Repository: Any repository').click();
    await until(() => document.querySelector('[role="option"][aria-selected="false"]') !== null, 'A repository can be picked');
    element('[role="option"][aria-selected="false"]').click(); await settle();
    enter(field());
    await until(() => document.querySelector('[aria-label="Learning goal"]') !== null, 'The learner can name a topic');
    button('Cancel', element('dialog:modal')).click(); await settle();
    assert(field().value === '/learn' && !talk.sent.length, 'Cancel keeps the command in the bar');
  }
  finally { keepUnsentWords(NEW, ''); dispose(); }
}

export const run = () => runScenarios([
  ['The bar says what an answer takes, and grows to it', growsToTheAnswer],
  ['A question that could not go is back in the field', comesBackToTheField],
  ['With a picked title, a repository or as a draft first it is back there also while its own page is open', comesBackWhole],
  ['Refused words are asked again as they were, whatever the user did meanwhile', asksAgainAsBefore],
  ['They are back in the bar, too, while something lies over that page', comesBackOverItsPage],
  ['Where nobody sees that in the bar, the window tells of it', tellsOfItWhereNobodySeesIt],
  ['A question that did arrive is not asked twice', asksOnceThoughItsAnswerWasLost],
  ['What is written while a question goes is kept', keepsWhatIsWrittenMeanwhile],
  ['Stop answers the press, and leaves the keyboard in the box', stopsAtThePress],
  ['A double press does one thing, whatever it moves', takesADoublePressOnce],
  ['A question that could not go is told where the user is by then', tellsWhereTheUserIs],
  ['The bar comes back as it folds', comesBackAsItFolds],
  ['An old conversation opens, or says why it can’t', opensAnOldOne],
  ['Words that go on with an old conversation stand at its end', goesOnWithAnOldOne],
  ['A half-written follow-up stays with its answer', keepsAFollowUpWithItsAnswer],
  ['The count lists what waits, and what each task asks', listsWhatWaits],
  ['A task in it opens where it asks', opensWhereItAsks],
  ['Mark as read clears just one waiting notice, with Undo', marksOneRead],
  ['Mark all as read clears the waiting notices together, with one Undo', marksAllRead],
  ['An answered task does not count, until its answer could not go', followsTheAnswer],
  ['Nor does one that was set aside on Home', leavesOutWhatWasSetAside],
  ['The list never opens by itself', opensNoListByItself],
  ['Asks for a lesson about the visible task or pull request, with recent conversation', learnsInPlace],
  ['A global learning command waits for the learner to choose a workspace', choosesLessonWorkspace],
]);
