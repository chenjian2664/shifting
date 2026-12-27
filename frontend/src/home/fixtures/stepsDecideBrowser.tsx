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
import { SHOW_GROUP_PAGE } from '../../browserGroups';
import { forgetCached } from '../../dataCache';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { assert, button, controlTimers, element, press, runScenarios, settle, showPage, takeBack, until } from '../../fixtures/harness';
import { ZOOM_REFERENCE } from '../../githubReference';
import { waitingStep, waitingSteps } from '../../pulls/fixtures/waitingSteps';
import { STEPS_CHANGED, type StepAction, type WaitingStep, type WaitingSteps } from '../../pulls/steps';
import type { Bridge } from '../../types';
import { HOLD_MS, forgetHolds } from '../hold';
import HoldToasts from '../HoldToasts';
import UpFront, { forgetDecideCard } from '../UpFront';
import { AGENDA_CHANGED, type TodayAgenda } from '../useTodayAgenda';
import '../../index.css';
import '../../css/home-cards.css';
import '../../css/upfront.css';

const LATE = waitingStep();
const MAIL = { kind: 'EMAIL', from: 'ana@demo.example', to: ['cleo@demo.example'], cc: [], subject: 'Upload limits', body: 'They are in the settings now.' } as const satisfies StepAction;
const NEW_TICKET = { kind: 'NEW_TICKET', connectionId: 'c1', cloudId: 'cloud1', project: 'DEMO', type: '1', title: 'Name the limit in the docs', body: '', relates: null } as const satisfies StepAction;
const FAILED = waitingStep({ id: 'mail', revision: 5, state: 'FAILED', action: MAIL, detail: 'Google sign-in ended', button: 'Try again',
  doing: 'Sending email', done: 'Email sent', question: 'Email cleo@demo.example that it merged?',
  words: 'From: ana@demo.example\nTo: cleo@demo.example\nSubject: Upload limits\n\nThey are in the settings now.' });
const unsure = (changes: Partial<WaitingStep> = {}): WaitingStep =>
  waitingStep({ id: 'unsure', state: 'UNSURE', detail: 'No answer came, so it may be there already', button: 'Send again', ...changes });
const OTHER = { ...waitingSteps(FAILED), key: 'PULL:8:41', number: 41, title: 'Say how large a file may be' };

const TODAY: TodayAgenda = {
  agenda: { day: '2026-12-10', generatedAt: '2026-12-10T09:00:00Z', items: [], waiting: [], stepUp: null, lesson: null, lessons: {}, stories: {}, reads: {},
    calendar: { state: 'used', busyHours: 0, allDay: false, busy: [], free: [] } },
  unread: null, mark: async () => {}, gotIt: async () => {}, start: async () => {}, hold: async () => {}, reload: async () => {},
};

type Answer = Bridge['answerWaitingStep'];

/**
 * Home's own window, where nothing waits but planned steps. `rows` is what the backend says waits, and `answer` what it does with a click. The
 * clock stands still, so that the five seconds with Undo pass only by `pass`.
 */
async function showHome(rows: { waiting: WaitingSteps[] }, answer: Answer = async () => rows.waiting, stubs: Partial<Bridge> = {}) {
  forgetDecideCard();
  forgetHolds();
  forgetCached('seed:');
  const calls: string[] = [];
  window.bridge = { listWaitingSteps: async () => rows.waiting, readNoticeDigests: async () => [], listRunningTasks: async () => [], homeDecisions: async () => [],
    recordHomeDecision: async () => ({}), pullDecisions: async () => [], saveDecisionEvents: async () => {}, assistantFinished: async () => ({ did: [], quiet: [], answering: [] }),
    findStoredPullRequest: async () => null, onPullRequestsSynced: () => () => {},
    answerWaitingStep: async (...said: Parameters<Answer>) => { calls.push(said.join(' ')); return answer(...said); }, ...stubs } as unknown as Bridge;
  const clock = Date.now;
  let now = clock();
  Date.now = () => now;
  const timers = controlTimers(HOLD_MS);
  const mount = () => {
    const mounted = createFixtureRoot('main');
    mounted.host.className = 'home-main';
    flushSync(() => mounted.root.render(<UpFront notices={[]} today={TODAY} recap={null} rate={() => {}} work={[]} />));
    return mounted;
  };
  let fixture = mount();
  const shown = () => fixture.host.querySelectorAll('.steps-decide__step').length;
  await until(() => shown() > 0 || rows.waiting.length === 0, 'Decide shows the card');
  return {
    get host() { return fixture.host; },
    calls, shown,
    /** Clicks an answer, and waits until its five seconds run. */
    say: async (label: string, question?: string) => {
      button(label, question === undefined ? fixture.host : step(question, fixture.host)).click();
      await until(() => fixture.host.querySelector('.steps-decide .card-acting') !== null, `${label} waits for its five seconds`);
    },
    pass: async () => {
      now += HOLD_MS;
      assert(timers.tick() > 0, 'Something waited');
      await settle();
    },
    /** What the bar beside the tabs says of the newest answer. */
    note: () => fixture.host.querySelector('.upfront__note .hold-sign__words')?.textContent,
    tab: () => fixture.host.querySelector('.upfront__tab[aria-selected="true"]')?.textContent,
    title: () => fixture.host.querySelector('.steps-decide .decision-card__name')?.textContent,
    count: () => fixture.host.querySelector('.is-decide .upfront__tab-count')?.textContent,
    /** What the card itself says of an answer. */
    says: () => fixture.host.querySelector('.steps-decide .card-acting .hold-sign__words')?.textContent,
    /** Another page, where the window says what still waits. */
    leave: () => { flushSync(() => fixture.root.render(<HoldToasts onPage={() => {}} />)); },
    /** Another page, and Home again. */
    comeBack: () => { fixture.dispose(); fixture = mount(); },
    dispose: () => {
      fixture.dispose();
      timers.restore();
      Date.now = clock;
    },
  };
}

type Home = Awaited<ReturnType<typeof showHome>>;

const step = (question: string, host: ParentNode) => element(`[aria-label="${question}"]`, host);
const alert = ({ host }: Home) => host.querySelector('.steps-decide [role="alert"]')?.textContent;

/** Runs a scenario on Home's window and puts the clock back whatever happens. */
const onHome = (rows: { waiting: WaitingSteps[] }, scenario: (home: Home) => Promise<void>, answer?: Answer, stubs?: Partial<Bridge>) => async () => {
  const home = await showHome(rows, answer, stubs);
  try { await scenario(home); }
  finally { home.dispose(); }
};

export async function run(): Promise<{ name: string; error?: string }[]> {
  const restore = showPage();
  try {
    const both = { waiting: [waitingSteps(LATE, FAILED)] };
    const two = { waiting: [waitingSteps(LATE), OTHER] };
    const again = { waiting: [waitingSteps(LATE), OTHER] };
    const alone = { waiting: [waitingSteps(LATE)] };
    const moved = { waiting: [waitingSteps(LATE)] };
    const refused = { waiting: [waitingSteps(LATE)] };
    const found = { waiting: [waitingSteps(unsure())] };
    const back = { waiting: [waitingSteps(LATE), OTHER] };
    const elsewhere = { waiting: [waitingSteps(LATE)] };
    const answered = { waiting: [waitingSteps(LATE), OTHER] };
    let reads = 0;
    let slow: ((rows: WaitingSteps[]) => void) | undefined;
    let first: ((rows: WaitingSteps[]) => void) | undefined;
    let noPage: ((why: Error) => void) | undefined;
    return await runScenarios([
      ['answers each step by its own buttons, five seconds later, and shows what waits then', onHome(both, async home => {
        await home.say('Send', LATE.question);
        const acting = element('.card-acting', step(LATE.question, home.host)).textContent;
        assert(acting === 'Sending message5sUndo' && home.note() === 'Sending message' && home.calls.length === 0, `It says what it is about to do: ${acting}, ${home.note()}`);
        assert(!button('Try again', step(FAILED.question, home.host)).disabled, 'The other step can still be answered');
        await takeBack(button('Undo', step(LATE.question, home.host)));
        await until(() => home.host.querySelector('.card-acting') === null, 'Undo takes it back');
        assert(home.calls.length === 0 && home.shown() === 2, 'Nothing was sent');
        await home.say('Send', LATE.question);
        await home.pass();
        await until(() => home.shown() === 1, 'The step that was sent is gone');
        assert(home.host.querySelector('.decision-card__question')?.textContent === FAILED.question && home.note() === 'Message sent', `The other step leads now: ${home.note()}`);
        await home.say('Leave out');
        await home.pass();
        await until(() => home.shown() === 0, 'Nothing waits');
        assert(home.calls.join(', ') === 'tell 2 send, mail 5 leave-out' && home.note() === 'Left out', `What each did: ${home.calls.join(', ')}`);
      }, async id => { both.waiting = id === 'tell' ? [waitingSteps(FAILED)] : []; return both.waiting; })],
      ['takes a double click for one answer, and sends nothing of the next step', onHome({ waiting: two.waiting }, async home => {
        const { left, top, width, height } = button('Send', home.host).getBoundingClientRect();
        const press = (detail: number) => document.elementFromPoint(left + width / 2, top + height / 2)
          ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
        press(1);
        await until(() => home.host.querySelector('.card-acting') !== null, 'The first click counts');
        press(2);
        await settle();
        assert(home.host.querySelector('.card-acting') !== null, 'The second one does not take it back');
        await home.pass();
        await until(() => home.title() === OTHER.title, 'The next pull request comes up');
        await settle();
        assert(home.calls.join(', ') === 'tell 2 send' && home.host.querySelector('.card-acting') === null, `One message went out: ${home.calls.join(', ')}`);
      }, async () => [OTHER])],
      ['counts no more once its last step is answered, and says what that did before the next card comes', onHome({ waiting: [waitingSteps(LATE), OTHER] }, async home => {
        await home.say('Send');
        assert(home.count() === '1', `Only the other card still waits for the user: ${home.count()}`);
        await home.pass();
        await until(() => home.says() !== 'Sending message', 'It ran');
        assert(home.title() !== OTHER.title && home.says() === 'Message sent' && button('Send', home.host).matches(':disabled'), `The card says what it did: ${home.title()}, ${home.says()}`);
        await until(() => home.title() === OTHER.title && home.host.querySelector('.upfront__stack[data-stage]') === null, 'Then the next one is there, and takes presses');
        await home.say('Leave out');
        assert(home.count() === undefined && home.tab()?.startsWith('Decide') === true, `Nothing waits any more, and Decide stays on it: ${home.count()}, ${home.tab()}`);
        await home.pass();
        await until(() => home.says() !== 'Leaving it out', 'It ran, too');
        assert(home.says() === 'Left out' && home.tab()?.startsWith('Decide') === true, `The last one says it as well: ${home.says()}, ${home.tab()}`);
        await until(() => home.shown() === 0, 'And goes');
        assert(home.host.textContent?.includes('All decided') === true, `Nothing waits: ${home.tab()}`);
      }, async id => id === 'tell' ? [OTHER] : [])],
      ['keeps a card whose steps are all answered until the last of them has ended', onHome({ waiting: [waitingSteps(LATE, FAILED)] }, async home => {
        await home.say('Send', LATE.question);
        assert(home.count() === '1', 'One of its steps still waits for the user');
        await home.pass();
        await home.say('Try again', FAILED.question);
        assert(home.count() === undefined, `Both are answered: ${home.count()}`);
        await home.pass();
        // What is under way waits for nobody, so the first answer already comes without the second step.
        first?.([]);
        await until(() => step(LATE.question, home.host).textContent?.includes('Message sent') === true, 'The first says what it did');
        await new Promise(resolve => setTimeout(resolve, 500));
        assert(step(FAILED.question, home.host).textContent?.includes('Sending email') === true, 'The second is still under way');
        slow?.([]);
        await until(() => step(FAILED.question, home.host).textContent?.includes('Email sent') === true, 'Now it has ended, too');
        await until(() => home.shown() === 0, 'Then the card goes');
      }, id => new Promise<WaitingSteps[]>(resolve => { if (id === 'tell') first = resolve; else slow = resolve; }))],
      ['waits in a toast named by its pull request once Home is left, which tries again what failed', onHome(elsewhere, async home => {
        const toast = () => document.querySelector('.hold-toast:not([data-leaving])');
        await home.say('Send');
        home.leave();
        await until(() => toast() !== null, 'It waits on every page');
        assert(toast()?.textContent === 'Sending messagerepo #405sUndo', `It is named as others are: ${toast()?.textContent}`);
        await home.pass();
        await until(() => toast()?.getAttribute('role') === 'alert', 'It failed');
        assert(toast()?.textContent === 'Sending message failed · repo #40Slack refused it: the channel is archivedTry again', `It says so: ${toast()?.textContent}`);
        button('Try again', toast() ?? document).click();
        await until(() => toast()?.getAttribute('role') === 'status', 'It waits once more');
        await home.pass();
        await until(() => home.calls.length === 2, 'It goes again');
        assert(home.calls.join(', ') === 'tell 2 send, tell 5 send', `As the first try left it: ${home.calls.join(', ')}`);
        await until(() => toast()?.textContent?.startsWith('Message sent') === true, `It worked: ${toast()?.textContent}`);
      }, async (_id, revision) => (elsewhere.waiting = revision === 5 ? [] : [waitingSteps({ ...LATE, revision: 5, state: 'FAILED', detail: 'Slack refused it: the channel is archived', button: 'Try again' })]))],
      ['leads from that toast to its card where nobody knows whether it went, and sends nothing again by itself', onHome({ waiting: [waitingSteps(LATE), OTHER] }, async home => {
        const toast = () => document.querySelector('.hold-toast[role="alert"]:not([data-leaving])');
        await home.say('Send');
        button('Next card', home.host).click();
        await until(() => home.title() === OTHER.title, 'The user goes on');
        home.leave();
        await home.pass();
        await until(() => toast() !== null, 'It says that something is not right');
        assert([...toast()?.querySelectorAll('button') ?? []].map(each => each.textContent).join() === 'Show it,', `There is no second message to press for: ${toast()?.textContent}`);
        button('Show it', toast() ?? document).click();
        home.comeBack();
        await until(() => home.title() !== undefined, 'Decide shows a card');
        assert(home.title() !== OTHER.title && button('Look', home.host) !== undefined, `It is the one to look at: ${home.title()}`);
        assert(home.calls.join(', ') === 'tell 2 send', `Once is all it went: ${home.calls.join(', ')}`);
      }, async () => [OTHER, waitingSteps({ ...LATE, revision: 5, state: 'UNSURE', detail: 'Slack did not answer, so it may be there already', button: 'Send again' })])],
      ['leads from that toast to a step that changed after its answer was given', onHome({ waiting: [waitingSteps(LATE)] }, async home => {
        const toast = () => document.querySelector('.hold-toast[role="alert"]:not([data-leaving])');
        await home.say('Send');
        home.leave();
        await home.pass();
        await until(() => toast() !== null, 'It says that nothing was sent');
        assert(toast()?.textContent?.endsWith('This step changed meanwhile. Look at it again.Show it') === true, `The same click would be refused each time: ${toast()?.textContent}`);
      }, async () => { throw new Error('This step changed meanwhile. Look at it again.'); })],
      ['lets go of a step that was answered elsewhere meanwhile, and says so on every page', onHome(answered, async home => {
        const toast = () => document.querySelector('.hold-toast:not([data-leaving])');
        await home.say('Send');
        await home.pass();
        await until(() => home.says() === 'Answered elsewhere already', `Its card says so: ${home.says()}, ${alert(home)}`);
        await until(() => home.title() === OTHER.title && home.host.querySelector('.upfront__stack[data-stage]') === null, 'Then the next one is there, and takes presses');
        await home.say('Try again');
        home.leave();
        await home.pass();
        await until(() => toast()?.textContent?.startsWith('Answered elsewhere already') === true, `So does the window: ${toast()?.textContent}`);
        assert(toast()?.getAttribute('role') === 'status', 'There is nothing left to look at');
      }, async id => {
        answered.waiting = answered.waiting.filter(({ steps }) => steps[0].id !== id);
        throw new Error('This step changed meanwhile. Look at it again.');
      })],
      ['has a card for each pull request, one at a time, and names the next', onHome({ waiting: [waitingSteps(LATE, unsure()), OTHER] }, async home => {
        assert(home.host.querySelectorAll('.steps-decide').length === 1 && home.count() === '2', `Two pull requests wait: ${home.count()}`);
        const next = element('.upfront-next', home.host);
        assert(next.textContent === 'Up next:Email cleo@demo.example that it merged?' && next.querySelector('svg')?.getAttribute('aria-label') === 'Planned step', `The next is named: ${next.textContent}`);
      })],
      ['brings a step that failed again to the front with its reason', onHome(again, async home => {
        await home.say('Send');
        // The user goes on to the next card meanwhile.
        button('Next card', home.host).click();
        await until(() => home.title() === OTHER.title, 'The next card shows');
        await home.pass();
        await until(() => home.title() === 'Read the upload limit from the settings', 'The one that failed leads');
        assert(alert(home) === 'Slack refused it: the channel is archived', `It says why: ${alert(home)}`);
        const said = step(LATE.question, home.host).textContent ?? '';
        assert(said.split('Slack refused it').length === 2 && !button('Try again', home.host).disabled, `It says so once: ${said}`);
      }, async () => (again.waiting = [OTHER, waitingSteps({ ...LATE, revision: 5, state: 'FAILED', detail: 'Slack refused it: the channel is archived', button: 'Try again' })]))],
      ['drops the reason of an older answer once the step has moved on', onHome(moved, async home => {
        await home.say('Send');
        await home.pass();
        await until(() => alert(home) === 'Slack says the channel is archived', 'It says why');
        moved.waiting = [waitingSteps({ ...LATE, revision: 8, state: 'UNSURE', detail: 'Slack did not confirm the message, so it may be there', button: 'Send again', updatedAt: new Date(Date.now() + 1000).toISOString() })];
        window.dispatchEvent(new Event(STEPS_CHANGED));
        await until(() => step(LATE.question, home.host).textContent?.includes('it may be there') === true, 'How it stands now shows');
        assert(alert(home) === undefined && step(LATE.question, home.host).textContent?.includes('archived') === false, `Nothing of the older try: ${alert(home)}`);
      }, async () => (moved.waiting = [waitingSteps({ ...LATE, revision: 5, state: 'FAILED', detail: 'Slack says the channel is archived', button: 'Try again' })]))],
      ['can be answered after a look that found no page', onHome({ waiting: [waitingSteps(unsure({ id: 'no-page' }))] }, async home => {
        button('Look', home.host).click();
        await until(() => home.host.textContent?.includes('It is there') === true, 'The user may have looked on their phone');
        assert(alert(home) === 'Add a Slack page to a group first.', `Why nothing opened: ${alert(home)}`);
      }, undefined, { openSlackInGroup: async () => { throw new Error('Add a Slack page to a group first.'); } })],
      ['waits in Look with the other answers off, and takes a second press on it for no answer', onHome({ waiting: [waitingSteps(unsure({ id: 'slow-look' }))] }, async home => {
        const look = button('Look', home.host), others = ['Send again', 'Leave out'].map(name => button(name, home.host));
        press(look);
        await until(() => look.getAttribute('aria-busy') === 'true', 'It waits in its place');
        assert(!look.disabled && document.activeElement === look && others.every(other => other.disabled), 'It keeps the keyboard, and nothing else can be pressed');
        noPage?.(new Error('Add a Slack page to a group first.'));
        await until(() => home.host.textContent?.includes('It is there') === true, 'The user may have looked on their phone');
        const there = button('It is there', home.host);
        there.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));
        await settle();
        assert(home.host.querySelector('.card-acting') === null, 'The second press of a double click was for Look');
        assert(document.activeElement === there && others.every(other => !other.disabled), 'The keyboard goes on from there');
      }, undefined, { openSlackInGroup: () => new Promise((_resolve, reject) => { noPage = reject; }) })],
      ['stays on the only card until its step has ended, also while the list is read again', onHome(alone, async home => {
        await home.say('Send');
        await home.pass();
        window.dispatchEvent(new Event(STEPS_CHANGED));
        await settle();
        assert(home.tab()?.startsWith('Decide') === true && home.shown() === 1 && home.note() === 'Sending message', `It is under way: ${home.tab()}, ${home.note()}`);
        slow?.([waitingSteps({ ...LATE, revision: 5, state: 'UNSURE', detail: 'Slack did not answer, so it may be there already', button: 'Send again' })]);
        await until(() => alert(home) === 'Slack did not answer, so it may be there already', 'It says how it ended');
        assert(home.tab()?.startsWith('Decide') === true && home.host.querySelector('.upfront-back') === null, 'Home never left Decide');
        button('Look', home.host);
      }, () => { alone.waiting = []; return new Promise<WaitingSteps[]>(resolve => { slow = resolve; }); })],
      ['says why a step cannot go now, over buttons that work again, and reads the list anew', onHome(refused, async home => {
        const before = reads;
        await home.say('Send');
        await home.pass();
        await until(() => alert(home) === 'Open Slack first', 'The reason shows');
        assert(step(LATE.question, home.host).textContent?.includes('Merged 3d ago') === true, 'Why it asks still stands there');
        assert(!button('Send', home.host).disabled && !button('Leave out', home.host).disabled && reads === before + 1, `Both buttons work again: ${reads - before}`);
        window.dispatchEvent(new Event(AGENDA_CHANGED));
        await until(() => reads === before + 2, 'Coming back to Home reads it, too');
      }, async () => { throw new Error('Open Slack first'); }, { listWaitingSteps: async () => { reads++; return refused.waiting; } })],
      ['has the user look first where a step may have happened, and then say that it is there', onHome(found, async home => {
        button('Look', home.host).click();
        await until(() => home.host.textContent?.includes('It is there') === true, 'They can say so after the look');
        // Looking can lead to another page.
        home.comeBack();
        await until(() => home.shown() === 1, 'The card is there');
        await home.say('It is there');
        await home.pass();
        await until(() => home.shown() === 0, 'It is done');
        assert(home.calls.join(', ') === 'unsure 2 found', `Nothing was sent: ${home.calls.join(', ')}`);
      }, async () => (found.waiting = []), { openSlackInGroup: async () => 'tab-1' })],
      ['looks in the place where a step may have happened, whatever its kind', async () => {
        const opened: string[] = [];
        const shown = (event: Event) => opened.push(`${event.type} ${JSON.stringify((event as CustomEvent).detail)}`);
        window.addEventListener(SHOW_GROUP_PAGE, shown);
        window.addEventListener(ZOOM_REFERENCE, shown);
        const ticket = { kind: 'TICKET_COMMENT', connectionId: 'c1', cloudId: 'cloud1', issueId: '10042', key: 'DEMO-7', text: 'Merged.' } as const satisfies StepAction;
        const places: [Partial<WaitingStep>, string][] = [
          [{ action: { kind: 'SLACK', team: 'T1', channel: 'C1', thread: '1799.0001', to: 'ana in #uploads', text: 'It works now' } }, 'slack T1 C1 1799.0001, shifting:show-group-page "tab-1"'],
          [{ action: ticket }, 'shifting:zoom-reference {"kind":"jira","connectionId":"c1","cloudId":"cloud1","issueId":"10042"}'],
          // In the app's own browser, where the account is signed in.
          [{ action: MAIL }, 'browser https://mail.google.com/mail/?authuser=ana%40demo.example#sent'],
          [{ action: NEW_TICKET, result: 'work:w1' }, 'shifting:zoom-reference {"kind":"work","workspaceId":"ws1","itemId":"w1"}'],
          [{ action: ticket, result: 'https://demo.example/tickets/7' }, 'browser https://demo.example/tickets/7'],
        ];
        try {
          for (const [index, [changes, expected]] of places.entries()) {
            await onHome({ waiting: [waitingSteps(unsure({ id: `unsure-${index}`, ...changes }))] }, async home => {
              opened.length = 0;
              button('Look', home.host).click();
              await until(() => opened.join(', ') === expected, `Look opened ${opened.join(', ')}, not ${expected}`);
              assert(home.calls.length === 0, 'It sent nothing');
            }, undefined, {
              openSlackInGroup: async (...where) => { opened.push(`slack ${where.join(' ')}`); return 'tab-1'; },
              openInAppBrowser: async url => { opened.push(`browser ${url}`); },
              openExternal: async url => { opened.push(`outside ${url}`); },
            })();
          }
          // Nobody can look where there is no place, so the answers stand there at once.
          await onHome({ waiting: [waitingSteps(unsure({ id: 'nowhere', action: NEW_TICKET }))] }, async home => { button('It is there', home.host); })();
        }
        finally {
          window.removeEventListener(SHOW_GROUP_PAGE, shown);
          window.removeEventListener(ZOOM_REFERENCE, shown);
        }
      }],
      ['takes what waited before Home opened for no news, however late it hears of it', onHome({ waiting: [] }, async home => {
        await settle();
        await settle();
        first?.([waitingSteps(LATE)]);
        await until(() => home.host.textContent?.includes(LATE.question) === true, 'The step shows');
        assert(home.shown() === 1 && home.host.querySelector('.upfront-back') === null, `Decide has it at once: ${home.tab()}`);
      }, undefined, { listWaitingSteps: () => new Promise(resolve => { first = resolve; }) })],
      ['does not wait for steps that cannot be read, so one that comes later is news', onHome({ waiting: [] }, async home => {
        await settle();
        window.bridge.listWaitingSteps = async () => [waitingSteps(LATE)];
        window.dispatchEvent(new Event(STEPS_CHANGED));
        await until(() => home.host.querySelector('.upfront-back') !== null, 'Today says that a decision waits');
      }, undefined, { listWaitingSteps: async () => { throw new Error('No answer'); } })],
      ['has its card at once on the way back to Home, and takes no older list over an answer', onHome(back, async home => {
        button('Next card', home.host).click();
        await until(() => home.title() === OTHER.title, 'The next card shows');
        home.comeBack();
        assert(home.title() === OTHER.title && home.host.querySelector('.upfront-back') === null, `The same card is there: ${home.title()}`);
        // A read that began before the click answers after it.
        let late: ((rows: WaitingSteps[]) => void) | undefined;
        window.bridge.listWaitingSteps = () => new Promise(resolve => { late = resolve; });
        window.dispatchEvent(new Event(STEPS_CHANGED));
        const old = back.waiting;
        await home.say('Try again');
        await home.pass();
        await until(() => home.title() === 'Read the upload limit from the settings', 'The answered card is gone');
        late?.(old);
        await settle();
        assert(home.host.querySelector('.upfront-next__slot:not([inert])') === null && home.count() === '1', 'It stays gone');
      }, async () => (back.waiting = [waitingSteps(LATE)]))],
      ['cuts a long message after ten lines, says how many are left, and opens all of it',
        onHome({ waiting: [waitingSteps({ ...LATE, words: Array.from({ length: 30 }, (_, line) => `Line ${line + 1}`).join('\n') })] }, async ({ host }) => {
          const shown = () => element('.slate-tl-quote-text', host).getBoundingClientRect().height;
          await until(() => host.querySelector('.slate-tl-pill') !== null, 'It says that there is more');
          const cut = shown();
          assert(button('20 more lines', host).title === 'Show all that goes out', 'It counts the lines that are left');
          button('20 more lines', host).click();
          await until(() => shown() > 2.5 * cut, `All of it shows: ${cut}, then ${shown()}`);
          assert(getComputedStyle(element('.decision-card__bar-ask', host)).display === 'flex', 'The bar that stays on top asks the only question');
        })],
      ['sets every step in the two sizes of the app’s text, with nothing bold, and lines it up under its question',
        onHome({ waiting: [waitingSteps(LATE, FAILED, unsure({ action: MAIL }))] }, async ({ host }) => {
          const texts = [...host.querySelectorAll<HTMLElement>('.steps-decide__step *')]
            .filter(each => [...each.childNodes].some(node => node.nodeType === Node.TEXT_NODE));
          const wrong = texts.filter(each => {
            const { fontSize, fontWeight } = getComputedStyle(each);
            return !['14px', '12px'].includes(fontSize) || Number(fontWeight) > 400;
          });
          assert(texts.length > 9 && wrong.length === 0, `Off: ${wrong.map(each => `${each.textContent} ${getComputedStyle(each).font}`).join('; ')}`);
          const question = element('.steps-decide__step .decision-card__ask-words', host).getBoundingClientRect().left;
          const under = [...host.querySelectorAll('.steps-decide__why')].map(each => each.getBoundingClientRect().left);
          assert(under.every(left => Math.abs(left - question) < 1), `Why it asks starts where the question does: ${question}, ${under.join(', ')}`);
          assert(getComputedStyle(element('.steps-decide__words', host)).whiteSpace === 'pre-wrap', 'The lines of the words stay');
          assert(getComputedStyle(element('.decision-card__bar-ask', host)).display === 'none', 'The bar never asks one question over the buttons of another');
        })],
    ]);
  }
  finally { restore(); }
}
