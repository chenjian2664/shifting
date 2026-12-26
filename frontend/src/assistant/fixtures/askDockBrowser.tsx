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
import type { AssistantSummaryDto, Bridge, WorkspaceDto } from '../../types';
import { refreshRunningTasks } from '../../agents/RunningTasks';
import type { RunningTask } from '../../agents/runningTaskModel';
import { Send } from 'lucide-react';
import { HOLD_MS, again, hold, useShowsHold } from '../../home/hold';
import HoldToasts from '../../home/HoldToasts';
import type { AppNotice } from '../../notices/contracts';
import AskBar, { focusAskBar } from '../AskBar';
import { SmallCards } from '../SmallCard';
import TaskPills from '../TaskPills';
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
async function openBar(talk: ReturnType<typeof answering>, onScreen: string | null = null): Promise<() => void> {
  window.bridge = { ...composerReads, ...talk.bridge, listWorkspaces: async () => [] } as unknown as Bridge;
  const { root, dispose } = createFixtureRoot();
  goTo = next => flushSync(() => root.render(<div className="browser-workspace"><div className="ask-dock">
    <AskBar chatEnabled notices={[]} onScreen={next} onLeaveWebPage={() => {}} onPage={() => {}} onOpened={() => {}} onActive={() => {}} />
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

const TASK: RunningTask = { id: 'task-1', workspaceId: 'w1', title: 'Cap the retry delay', repository: 'owner/repo', kind: 'TASK', targetId: 'task-1', status: 'RUNNING', startedAt: new Date().toISOString(),
  expiresAt: null, pullRequestNumber: null, branch: null, parentId: null, endedAt: null, model: null, issueNumber: null, jiraKey: null, waiting: false };
const notice = (id: string, kind: AppNotice['kind'], message: string, state = 'WAITING'): AppNotice => ({ delivery: 'INTERRUPT', deliveryReason: '', id, kind, taskId: TASK.id, workspaceId: 'w1', turnId: 'turn-1',
  reviewId: null, title: TASK.title, pullRequest: null, pullRequestTitle: null, changes: null, laneId: 'claude', occurredAt: new Date().toISOString(), repository: 'owner/repo', message,
  report: { delivery: 'INTERRUPT', deliveryReason: '', state, noticeId: id, target: null, sourceTurnId: 'turn-1', outcome: null, evidence: [], ruleActions: [], assessment: null } } as unknown as AppNotice);
const REPORT = notice('finished:turn-1', 'TURN_FINISHED', 'The delay stops at 30 seconds.', 'IDLE');
const QUESTION = notice('question:turn-2', 'QUESTION', 'Keep the old name for one more release?');
const FAILURE = notice('failed:turn-3', 'FAILURE', 'The provider did not answer.');

const ROW = '.task-pop.is-list .slate-menu__item';

/** The pills over a page with a field of its own, whose tasks and notices change as a scenario says. */
async function openPills() {
  let tasks = [TASK];
  const sent: { text: string; key: string }[] = [];
  const net = { refusal: null as string | null, slow: false };
  window.bridge = { ...composerReads,
    listRunningTasks: () => net.slow ? new Promise(() => {}) : Promise.resolve(tasks),
    listAgentTaskChanges: async () => ({}),
    readAgentHistory: async () => ({ events: [], firstSequence: null, lastSequence: null, beforeCursor: null, afterCursor: null, latestSequence: 0 }),
    readNoticeDigests: async (notices: AppNotice[]) => notices.map(each => ({ noticeId: each.id, host: 'GitHub', pull: null, review: null, options: [], asked: null, message: null, report: null, answer: null })),
    getAssistantSuggestion: async () => null,
    removeAppNotice: async () => {},
    sendWordsToTask: async (_task: string, text: string, key: string) => {
      sent.push({ text, key });
      if (net.refusal !== null) throw new Error(net.refusal);
      return { queued: false };
    },
  } as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot();
  const draw = (notices: AppNotice[]) => flushSync(() => root.render(<SmallCards><input aria-label="Page" /><div className="browser-workspace"><div className="ask-dock">
    <TaskPills notices={notices} onActive={() => {}} /></div></div><HoldToasts onPage={() => {}} /></SmallCards>));
  const show = showPage();
  draw([]);
  const card = () => host.querySelector<HTMLElement>('.task-pop:not(.is-list)');
  return {
    host, sent, net, card,
    pills: () => host.querySelectorAll('.task-pill').length,
    boxes: () => [...host.querySelectorAll<HTMLTextAreaElement>('.task-pop textarea')],
    page: () => element<HTMLInputElement>('[aria-label="Page"]', host),
    /** The next reads of what runs and of what it says. */
    now: async (next: RunningTask[], notices: AppNotice[] = []) => { tasks = next; refreshRunningTasks(); await settle(); draw(notices); await settle(); },
    /** The next read of what they say comes alone. */
    says: async (notices: AppNotice[]) => { draw(notices); await settle(); },
    open: async () => {
      await until(() => host.querySelector('.task-pill') !== null, 'The task has its pill');
      pressOn(element('.task-pill', host));
      await until(() => host.querySelector(ROW) !== null, 'It is listed');
      pressOn(element(ROW, host));
      await until(() => card() !== null, 'Its card opens');
      await new Promise(done => setTimeout(done, 20));
    },
    dispose: () => { dispose(); show(); window.localStorage.removeItem('shifting.assistant-drafts'); },
  };
}

async function keepsATasksCard(): Promise<void> {
  const view = await openPills();
  const meta = () => view.card()?.querySelector('.task-pop__meta')?.textContent ?? '';
  try {
    await view.open();
    const [box] = view.boxes();
    assert(document.activeElement === box, 'Opened, its box has the caret');
    changeInput(box, 'Cover the empty case');
    await view.now([{ ...TASK, status: 'COMPLETED' }]);
    assert(view.card() !== null && meta().endsWith('Done'), `Its task ends with nothing to report, and it says so: ${meta()}`);
    assert(view.boxes()[0] === box && box.value === 'Cover the empty case' && document.activeElement === box, 'With the words and the caret where they were');
    await view.now([]);
    assert(view.card() !== null && meta().endsWith('Done'), 'It stays once the task left the list');
    press(box, 'Escape');
    await settle();
    assert(view.card() === null && view.pills() === 0, 'The user closes it, and its pill goes too');
    await view.now([TASK]);
    await view.open();
    press(view.boxes()[0], 'Escape');
    await settle();
    assert(view.card() === null && document.activeElement === view.host.querySelector('.task-pill'), 'One that is still listed gets the keyboard back');

    view.page().focus();
    await view.now([TASK]);
    assert(view.pills() === 1 && view.card() === null && document.activeElement === view.page(), 'At work again, it opens nothing and leaves the caret alone');
    enter(view.page());
    await view.open();
    const [again] = view.boxes();
    assert(again.value === 'Cover the empty case' && document.activeElement === again && again.selectionStart === again.value.length, `Its words are back, with the caret after them: ${again.value}`);
    press(again, 'Enter');
    assert(Number(view.sent.length) === 0, 'which the second Return on its row does not send');

    view.net.refusal = 'The task is being moved';
    enter(again);
    await until(() => view.card()?.querySelector('[role="alert"]')?.textContent === 'The task is being moved', 'They could not go');
    assert(again.value === 'Cover the empty case' && document.activeElement === again && !again.readOnly, 'So they are still there, with the caret');
    enter(again);
    await settle();
    assert(view.sent.length === 2, 'Once more');
    view.net.refusal = null;
    changeInput(again, 'Cover the empty case too');
    enter(again);
    await until(() => again.value === '', 'They go');
    assert(view.sent[0].key === view.sent[1].key && view.sent[2].key !== view.sent[1].key && view.sent[2].text === 'Cover the empty case too', 'The same words under the same key, others under their own');
  }
  finally { view.dispose(); }
}

async function handsTheWordsOver(): Promise<void> {
  const view = await openPills();
  const type = (words: string) => changeInput(view.boxes()[0], words);
  const unsent = () => view.card()?.querySelector('.task-pop__unsent')?.textContent ?? null;
  try {
    await view.open();
    type('Now name it in the log');
    await view.now([{ ...TASK, status: 'COMPLETED' }], [REPORT]);
    await until(() => view.card()?.querySelector('.small-card') !== null, 'The task reports');
    const [box] = view.boxes();
    assert(view.boxes().length === 1 && box.value === 'Now name it in the log' && document.activeElement === box && box.selectionStart === box.value.length,
      `One box, with the words and the caret: ${view.boxes().map(each => each.value).join('|')}`);
    type('Now name it in the log, please');

    // A question is answered with words written for it alone.
    await view.now([{ ...TASK, status: 'WAITING' }], [QUESTION]);
    await until(() => view.card()?.textContent?.includes('Keep the old name') === true, 'The task asks');
    assert(view.boxes().length === 1 && view.boxes()[0].value === '' && document.activeElement !== view.boxes()[0], 'Its answer starts empty, without the caret');
    assert(unsent() === 'Not sent: Now name it in the log, please', `The other words wait beside it: ${unsent()}`);
    type('Yes, one more');
    await view.now([{ ...TASK, status: 'WAITING' }], [{ ...QUESTION, id: 'question:turn-8', message: 'Which name should it get?' }]);
    await until(() => view.card()?.textContent?.includes('Which name should it get?') === true, 'Answered elsewhere, the task asks the next thing at once');
    assert(view.boxes()[0].value === '', `Whose answer starts empty too: ${view.boxes()[0].value}`);
    await view.now([{ ...TASK, status: 'WAITING' }], [QUESTION]);
    assert(view.boxes()[0].value === 'Yes, one more', `Words stay with the question they answer: ${view.boxes()[0].value}`);
    type('');

    view.page().focus();
    await view.now([TASK]);
    assert(view.boxes()[0].value === 'Now name it in the log, please' && unsent() === null && document.activeElement === view.page(), 'At work again, their box is back with them, and takes no caret');

    // Someone writing when the question comes types into nothing rather than into its answer.
    view.boxes()[0].focus();
    await view.now([{ ...TASK, status: 'WAITING' }], [QUESTION]);
    assert(document.activeElement === view.card(), `The card takes the keys: ${document.activeElement?.className}`);
    await view.now([TASK]);

    view.boxes()[0].focus();
    await view.now([{ ...TASK, status: 'FAILED' }], [FAILURE]);
    await until(() => view.card()?.textContent?.includes('The provider did not answer.') === true, 'A turn fails');
    assert(view.boxes().length === 1 && document.activeElement === view.boxes()[0] && view.boxes()[0].value === 'Now name it in the log, please', 'The task still takes words, in one box');
    assert(view.card()?.querySelector('.assistant-button.is-primary')?.textContent === 'Send', 'Which its button sends');
    for (const report of [{ ...REPORT, report: { ...REPORT.report, state: 'COMPLETED' } } as AppNotice, { ...REPORT, id: 'rule-result:r1:run-1' }]) {
      await view.now([{ ...TASK, status: 'COMPLETED' }], [report]);
      assert(view.boxes().length === 0 && unsent() === 'Not sent: Now name it in the log, please' && view.card()?.textContent?.includes('Send') === false,
        `One that is over takes none, nor does a rule’s own report, and both give them back: ${view.card()?.textContent}`);
    }

    // A report is opened to be read, or to go on with words that wait in its box.
    await view.now([{ ...TASK, status: 'COMPLETED' }], [REPORT]);
    for (const words of ['', 'Now name it in the log']) {
      type(words);
      press(element('.task-pop', view.host), 'Escape');
      await settle();
      await view.open();
      assert(document.activeElement === (words === '' ? view.card() : view.boxes()[0]), `Opened with “${words}”, the keyboard is in its place: ${document.activeElement?.className}`);
    }
  }
  finally { view.dispose(); }
}

async function followsTheAnswer(): Promise<void> {
  // The five seconds of Undo pass when the test says so.
  const timers = controlTimers(HOLD_MS);
  const clock = Date.now;
  const at = clock();
  Date.now = () => at;
  const view = await openPills();
  const count = () => element('.task-pill.is-count', view.host);
  const asks = async () => { await view.now([{ ...TASK, status: 'WAITING' }], [QUESTION]); };
  const answer = async (words: string) => {
    await view.open();
    changeInput(view.boxes()[0], words);
    enter(view.boxes()[0]);
    await until(() => view.card()?.textContent?.includes('Undo') === true, 'The answer waits with Undo');
  };
  try {
    await asks();
    assert(count().classList.contains('is-waiting') && count().title === 'Cap the retry delay: Waiting on you', `A task asks: ${count().title}`);
    await answer('Keep it');
    assert(!count().classList.contains('is-waiting') && count().title === 'Cap the retry delay: Your answer goes in 5s', `Answered, it asks for nothing: ${count().title}`);
    assert(document.activeElement === view.card(), `The keyboard stays in the card without its box: ${document.activeElement?.className}`);
    await takeBack(button('Undo'));
    assert(count().classList.contains('is-waiting') && view.sent.length === 0, 'Undo brings the question back');

    enter(view.boxes()[0]);
    await settle();
    press(element('.task-pop', view.host), 'Escape');
    await settle();
    count().click();
    await settle();
    assert(element(ROW, view.host).className === 'slate-menu__item is-working' && element(`${ROW} > .slate-menu__note`, view.host).textContent === 'Your answer goes in 5s', 'The list says the same');
    press(element('.task-pop', view.host), 'Escape');
    await settle();
    view.page().focus();
    view.net.refusal = 'The task is being moved';
    timers.tick();
    await until(() => view.card() !== null, 'It could not go, so its card opens');
    assert(view.card()?.querySelector('[role="alert"]')?.textContent === 'The task is being moved' && view.boxes()[0].value === 'Keep it' && document.activeElement === view.page(),
      `With the reason and the words, and the caret stays where it was: ${view.card()?.textContent}`);
    assert(count().classList.contains('is-waiting'), 'The task asks again');
    press(element('.task-pop', view.host), 'Escape');
    await asks();
    assert(view.card() === null, 'Closed, it stays closed');

    view.net.refusal = null;
    await view.open();
    view.net.slow = true;
    element<HTMLButtonElement>('.task-pop .assistant-button.is-primary', view.host).click();
    await settle();
    timers.tick();
    await until(() => count().title === 'Cap the retry delay: Sent: Keep it', `Sent, it says so until the task goes on: ${count().title}`);
    assert(!count().classList.contains('is-waiting'), 'And asks for nothing');
    await view.says([]);
    assert(count().title === 'Cap the retry delay: Working', `Which it does, also while its question went and the tasks are still read: ${count().title}`);
  }
  finally { Date.now = clock; timers.restore(); view.dispose(); }
}

/** The pill follows an answer given on Home too. One that failed opens the task's card only while nothing else says it, and no toast says it as well. */
async function followsAnAnswerFromElsewhere(): Promise<void> {
  const timers = controlTimers(HOLD_MS);
  const clock = Date.now;
  const at = clock();
  Date.now = () => at;
  const view = await openPills(), elsewhere = createFixtureRoot(), id = 'question:turn-7';
  const Shows = () => { useShowsHold(id); return null; };
  const title = () => element('.task-pill', view.host).title;
  // Longer than the window's toast waits for something else to say it.
  const quiet = async () => { await new Promise(done => setTimeout(done, 120)); await settle(); return document.querySelector('.hold-toast') === null; };
  try {
    await view.now([{ ...TASK, status: 'WAITING' }], [{ ...QUESTION, id }]);
    hold(id, { pending: 'Sending: Keep it', done: 'Sent: Keep it', icon: Send }, { verdict: 'Keep the old name?', itemKey: 'repo#1', by: 'Dev agent' }, async () => { throw new Error('The task is being moved'); });
    await settle();
    assert(title() === 'Cap the retry delay: Your answer goes in 5s', `The pill says that it was answered: ${title()}`);
    await until(() => document.querySelector('.hold-toast') !== null, 'With no card in sight, a toast has its Undo');
    let toasted = false;
    const watch = new MutationObserver(() => { toasted ||= document.querySelector('.hold-toast[role="alert"]') !== null; });
    watch.observe(document.body, { childList: true, subtree: true });
    timers.tick();
    await until(() => view.card()?.querySelector('[role="alert"]')?.textContent === 'The task is being moved', 'Where nothing else says why it failed, its card does');
    assert(await quiet() && !toasted, 'And no toast says it too, not even for a moment');
    watch.disconnect();
    press(element('.task-pop', view.host), 'Escape');
    flushSync(() => elsewhere.root.render(<Shows />));
    again(id);
    await settle();
    timers.tick();
    await settle();
    assert(await quiet() && view.card() === null, 'With its own card in sight, that one says it alone');
  }
  finally { Date.now = clock; timers.restore(); elsewhere.dispose(); view.dispose(); }
}

async function sendsAReportsWordsAgain(): Promise<void> {
  const timers = controlTimers(HOLD_MS);
  const clock = Date.now;
  const at = clock();
  Date.now = () => at;
  const view = await openPills();
  const send = async () => { enter(view.boxes()[0]); await settle(); timers.tick(); await settle(); };
  try {
    await view.now([{ ...TASK, status: 'COMPLETED' }], [{ ...REPORT, id: 'finished:turn-6' }]);
    await view.open();
    changeInput(view.boxes()[0], 'Now name it in the log');
    view.net.refusal = 'The backend is busy';
    await send();
    await until(() => view.card()?.querySelector('[role="alert"]')?.textContent === 'The backend is busy', 'They could not go');
    press(element('.task-pop', view.host), 'Escape');
    await settle();
    await view.open();
    assert(view.boxes()[0].value === 'Now name it in the log', `They wait in the box: ${view.boxes()[0].value}`);
    view.net.refusal = null;
    await send();
    await until(() => view.sent.length === 2, 'Sent again');
    assert(view.sent[0].key === view.sent[1].key, 'They arrive once');
  }
  finally { Date.now = clock; timers.restore(); view.dispose(); }
}

async function saysEachFailure(): Promise<void> {
  const timers = controlTimers(HOLD_MS);
  const clock = Date.now;
  const at = clock();
  Date.now = () => at;
  const view = await openPills();
  const second = { ...TASK, id: 'task-2', targetId: 'task-2', title: 'Name the setting', status: 'WAITING' as const };
  try {
    await view.now([{ ...TASK, status: 'WAITING' }, second],
      [{ ...QUESTION, id: 'question:turn-4' }, { ...QUESTION, id: 'question:turn-5', taskId: 'task-2', title: 'Name the setting', message: 'Which name?' }]);
    for (const [title, answer] of [['Cap the retry delay', 'Keep it'], ['Name the setting', 'retry.limit']]) {
      element<HTMLButtonElement>('.task-pill', view.host).click();
      await settle();
      [...view.host.querySelectorAll<HTMLButtonElement>(ROW)].find(row => row.textContent?.includes(title))?.click();
      await until(() => view.card()?.textContent?.includes(title) === true, title);
      changeInput(view.boxes()[0], answer);
      enter(view.boxes()[0]);
      await settle();
      press(element('.task-pop', view.host), 'Escape');
      await settle();
    }
    await until(() => document.querySelectorAll('.hold-toast').length === 2, 'With their cards closed, each waits in a toast');
    const named = [...document.querySelectorAll('.hold-toast .hold-sign__item')].map(each => each.textContent).join();
    assert(named === 'repo,repo', `Which says where it is about, in words: ${named}`);
    view.net.refusal = 'The task is being moved';
    assert(timers.tick() === 2, 'Both go at once');
    await until(() => view.card()?.querySelector('[role="alert"]') != null, 'Neither could');
    assert(view.boxes()[0].value === 'Keep it', `The first says so: ${view.card()?.textContent}`);
    press(element('.task-pop', view.host), 'Escape');
    await until(() => view.boxes()[0]?.value === 'retry.limit', 'And the second once that one is closed');
    press(element('.task-pop', view.host), 'Escape');
    await settle();
    await settle();
    assert(view.card() === null, 'Each once');
  }
  finally { Date.now = clock; timers.restore(); view.dispose(); }
}

async function opensNoListByItself(): Promise<void> {
  const view = await openPills();
  const list = () => view.host.querySelector('.task-pop.is-list');
  try {
    await until(() => view.pills() === 1, 'A task runs');
    element<HTMLButtonElement>('.task-pill', view.host).click();
    await until(() => list() !== null, 'The list opens');
    await view.now([]);
    assert(list() === null, 'It closes with nothing to list');
    await view.now([TASK]);
    assert(view.pills() === 1 && list() === null, 'And stays closed when the next one starts');
  }
  finally { view.dispose(); }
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
  ['A task’s card stays until it is closed, with its words', keepsATasksCard],
  ['Words for a task go on in its report, never in a question', handsTheWordsOver],
  ['A pill asks for nothing once its card is answered', followsTheAnswer],
  ['A pill follows an answer from elsewhere, and a failure is told once', followsAnAnswerFromElsewhere],
  ['A report’s words that could not go are sent again as the same ones', sendsAReportsWordsAgain],
  ['Two answers that could not go each say so', saysEachFailure],
  ['The list of tasks never opens by itself', opensNoListByItself],
]);
