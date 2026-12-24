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
import { composerReads } from '../../fixtures/composerReads';
import { assert, button, changeInput, element, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { AssistantSummaryDto, Bridge } from '../../types';
import AskBar, { focusAskBar } from '../AskBar';
import { conversationRoute } from '../model';
import { NEW, keepUnsentWords } from '../unsent';
import { answering, item, long } from './answering';
import '../../index.css';

const frame = () => new Promise(done => requestAnimationFrame(done));
const enter = (field: HTMLElement) => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
const field = () => element<HTMLTextAreaElement>('.ask-bar__field textarea');
const panel = () => document.querySelector<HTMLElement>('.ask-bar__panel');
const scroller = () => element('.ask-bar__scroll');
const bubbles = () => [...document.querySelectorAll('.agt-user__bubble')].map(each => each.textContent).join('|');

/** The bar over a page, as the app docks it. */
async function openBar(talk: ReturnType<typeof answering>): Promise<() => void> {
  window.bridge = { ...composerReads, ...talk.bridge, listWorkspaces: async () => [] } as unknown as Bridge;
  const { root, dispose } = createFixtureRoot();
  flushSync(() => root.render(<div className="browser-workspace"><div className="ask-dock">
    <AskBar chatEnabled notices={[]} onScreen={null} onLeaveWebPage={() => {}} onPage={() => {}} onOpened={() => {}} onActive={() => {}} />
  </div></div>));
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

/** Its page has a box for words alone, so what goes with them comes back to the bar also while that page is open. */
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
  }
  finally { window.location.hash = ''; keepUnsentWords(NEW, ''); dispose(); }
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
    // Settings has no bar.
    dispose();
    dispose = await openBar(talk);
    await until(() => document.activeElement === field(), 'The bar takes the caret');
    assert(field().value === 'And who broke it?' && field().selectionStart === field().value.length, `The words outlive the bar, with the caret after them: ${field().value} ${field().selectionStart}`);
  }
  finally { keepUnsentWords(NEW, ''); dispose(); }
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

    // On the page of its own conversation the box is there.
    const count = talk.sent.length;
    enter(field());
    await until(() => talk.sent.length > count, 'Asked again');
    const { conversation } = talk.sent[count];
    window.location.hash = conversationRoute(conversation);
    talk.refuse('The backend is busy');
    await until(() => readUnsentWords(conversation) === 'Why is the build failing?', `Its words are in that page’s box: ${readUnsentWords(NEW)}`);
    assert(readUnsentWords(NEW) === '', 'And in no other');
    keepUnsentWords(conversation, '');
  }
  finally { window.location.hash = hash; keepUnsentWords(NEW, ''); dispose(); }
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

export const run = () => runScenarios([
  ['The bar says what an answer takes, and grows to it', growsToTheAnswer],
  ['A question that could not go is back in the field', comesBackToTheField],
  ['With a picked title it is back there also while its own page is open', comesBackWhole],
  ['What is written while a question goes is kept', keepsWhatIsWrittenMeanwhile],
  ['A question that could not go is told where the user is by then', tellsWhereTheUserIs],
  ['An old conversation opens, or says why it can’t', opensAnOldOne],
  ['Words that go on with an old conversation stand at its end', goesOnWithAnOldOne],
  ['A half-written follow-up stays with its answer', keepsAFollowUpWithItsAnswer],
]);
