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
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { assert, button, controlTimers, element, runScenarios, settle, showPage, until } from '../../fixtures/harness';
import { ZOOM_REFERENCE } from '../../githubReference';
import { waitingStep, waitingSteps } from '../../pulls/fixtures/waitingSteps';
import { STEPS_CHANGED, type StepPlace, type WaitingStep, type WaitingSteps } from '../../pulls/stepContracts';
import type { Bridge } from '../../types';
import { STEP_ENDS_MS, StepsDecideCard, useWaitingSteps } from '../StepsDecideCard';
import UpFront, { forgetDecideCard } from '../UpFront';
import type { TodayAgenda } from '../useTodayAgenda';
import '../../index.css';
import '../../css/home-cards.css';
import '../../css/upfront.css';

const LATE = waitingStep();
const FAILED = waitingStep({ id: 'mail', revision: 5, state: 'FAILED', place: { kind: 'EMAIL', from: 'ana@demo.example' }, detail: 'Google sign-in ended', button: 'Try again',
  question: 'Email cleo@demo.example that it merged?', words: 'From: ana@demo.example\nTo: cleo@demo.example\nSubject: Upload limits\n\nThey are in the settings now.' });
const unsure = (place: StepPlace): WaitingStep => waitingStep({ id: 'unsure', state: 'UNSURE', place, detail: 'No answer came, so it may be there already', button: 'Send again' });

function Decide() {
  return <div className="upfront__body is-decide">{useWaitingSteps().map(work => <StepsDecideCard key={work.key} work={work} />)}</div>;
}

/** Decide with what the backend says waits; `rows` can change under it, as it does when a step ends. */
async function show(rows: { waiting: WaitingSteps[] }, stubs: Partial<Bridge> = {}) {
  window.bridge = { listWaitingSteps: async () => rows.waiting, findStoredPullRequest: async () => null, onPullRequestsSynced: () => () => {}, ...stubs } as Bridge;
  const fixture = createFixtureRoot();
  fixture.host.style.cssText = 'width:640px;margin:24px auto';
  flushSync(() => fixture.root.render(<Decide />));
  await until(() => fixture.host.querySelector('.steps-decide') !== null, 'The card shows');
  return fixture;
}

const TODAY: TodayAgenda = {
  agenda: { day: '2026-12-10', generatedAt: '2026-12-10T09:00:00Z', items: [], waiting: [], stepUp: null, lesson: null, lessons: {}, stories: {}, reads: {},
    calendar: { state: 'used', busyHours: 0, allDay: false, busy: [], free: [] } },
  error: null, mark: () => {}, gotIt: () => {}, start: async () => {}, hold: async () => {}, reload: () => {},
};

/** Home's own window, where nothing waits but planned steps. */
async function showHome(rows: { waiting: WaitingSteps[] }, stubs: Partial<Bridge>) {
  forgetDecideCard();
  window.bridge = { listWaitingSteps: async () => rows.waiting, readNoticeDigests: async () => [], listRunningTasks: async () => [], homeDecisions: async () => [],
    pullDecisions: async () => [], saveDecisionEvents: async () => {}, assistantFinished: async () => ({ did: [], quiet: [], answering: [] }),
    findStoredPullRequest: async () => null, onPullRequestsSynced: () => () => {}, ...stubs } as unknown as Bridge;
  const fixture = createFixtureRoot('main');
  fixture.host.className = 'home-main';
  flushSync(() => fixture.root.render(<UpFront notices={[]} today={TODAY} recap={null} rate={() => {}} work={[]} />));
  await until(() => fixture.host.querySelector('.steps-decide') !== null, 'Decide shows the card');
  return fixture;
}

const step = (question: string, host: ParentNode) => element(`[aria-label="${question}"]`, host);

export async function run(): Promise<{ name: string; error?: string }[]> {
  const restore = showPage();
  try {
    return await runScenarios([
      ['sends one step and leaves out another by their own buttons, and shows what waits then', async () => {
        const calls: string[] = [];
        const rows = { waiting: [waitingSteps(LATE, FAILED)] };
        const fixture = await show(rows, {
          sendWaitingStep: async (id, revision) => { calls.push(`send ${id} ${revision}`); rows.waiting = [waitingSteps(FAILED)]; },
          leaveOutWaitingStep: async (id, revision) => { calls.push(`leave ${id} ${revision}`); rows.waiting = []; },
        });
        try {
          button('Send', step(LATE.question, fixture.host)).click();
          await until(() => fixture.host.querySelectorAll('.steps-decide__step').length === 1, 'The step that was sent is gone');
          assert(fixture.host.querySelector('.decision-card__question')?.textContent === FAILED.question, 'The other step leads now');
          button('Leave out', step(FAILED.question, fixture.host)).click();
          await until(() => fixture.host.querySelector('.steps-decide') === null, 'Nothing waits');
          assert(calls.join(', ') === 'send tell 2, leave mail 5', `What each did: ${calls.join(', ')}`);
        }
        finally { fixture.dispose(); }
      }],
      ['has a card in Home’s Decide for each pull request, and the next one comes up once the first is answered', async () => {
        const other = { ...waitingSteps(FAILED), key: 'PULL:8:41', number: 41, title: 'Say how large a file may be' };
        const rows = { waiting: [waitingSteps(LATE, unsure(LATE.place)), other] };
        const fixture = await showHome(rows, { sendWaitingStep: async () => { rows.waiting = [other]; } });
        try {
          const count = () => fixture.host.querySelector('.is-decide .upfront__tab-count')?.textContent;
          assert(fixture.host.querySelectorAll('.steps-decide').length === 1 && count() === '2', `Two pull requests wait, one at a time: ${count()}`);
          const next = element('.upfront-next', fixture.host).textContent;
          assert(next?.startsWith('Up nextPlanned stepEmail cleo@demo.example that it merged?') === true, `The next is named: ${next}`);
          button('Send', fixture.host).click();
          await until(() => fixture.host.querySelector('.steps-decide .decision-card__name')?.textContent === 'Say how large a file may be', 'The other pull request comes up');
          assert(count() === '1' && fixture.host.querySelector('.upfront-next') === null, 'It is the last');
        }
        finally { fixture.dispose(); }
      }],
      ['brings a step that failed again back without a wait for the next minute', async () => {
        const timers = controlTimers(STEP_ENDS_MS);
        const rows = { waiting: [waitingSteps(LATE)] };
        const fixture = await show(rows, { sendWaitingStep: async () => { rows.waiting = []; } });
        try {
          button('Send', fixture.host).click();
          await until(() => fixture.host.querySelector('.steps-decide') === null, 'It is on its way');
          rows.waiting = [waitingSteps({ ...LATE, revision: 5, state: 'FAILED', detail: 'Slack refused it: the channel is archived', button: 'Try again' })];
          assert(timers.tick() === 1, 'One more read is due');
          await until(() => fixture.host.textContent?.includes('Slack refused it: the channel is archived') === true, 'The card is back with the reason');
          button('Try again', fixture.host);
        }
        finally {
          timers.restore();
          fixture.dispose();
        }
      }],
      ['says why a step cannot go now, over buttons that work again, and reads it anew', async () => {
        let reads = 0;
        const changed = () => { reads++; };
        window.addEventListener(STEPS_CHANGED, changed);
        const fixture = await show({ waiting: [waitingSteps(LATE)] }, { sendWaitingStep: async () => { throw new Error('Open Slack first'); } });
        try {
          button('Send', fixture.host).click();
          await until(() => fixture.host.querySelector('[role="alert"]')?.textContent === 'Open Slack first', 'The reason shows');
          await settle();
          assert(!button('Send', fixture.host).disabled && !button('Leave out', fixture.host).disabled && reads === 1, 'Both buttons work again');
        }
        finally {
          window.removeEventListener(STEPS_CHANGED, changed);
          fixture.dispose();
        }
      }],
      ['looks in the place where a step may have happened, whatever its kind, and sends nothing', async () => {
        const opened: string[] = [];
        const shown = (event: Event) => opened.push(`${event.type} ${JSON.stringify((event as CustomEvent).detail)}`);
        window.addEventListener(SHOW_GROUP_PAGE, shown);
        window.addEventListener(ZOOM_REFERENCE, shown);
        const jira = { connectionId: 'c1', cloudId: 'cloud1' };
        const places: [StepPlace, string][] = [
          [{ kind: 'SLACK', team: 'T1', channel: 'C1', thread: '1799.0001' }, 'slack T1 C1 1799.0001, shifting:show-group-page "tab-1"'],
          [{ kind: 'TICKET_COMMENT', ...jira, issueId: '10042' }, 'shifting:zoom-reference {"kind":"jira","connectionId":"c1","cloudId":"cloud1","issueId":"10042"}'],
          [{ kind: 'EMAIL', from: 'ana@demo.example' }, 'outside https://mail.google.com/mail/?authuser=ana%40demo.example#sent'],
          [{ kind: 'NEW_TICKET', ...jira, project: 'DEMO' }, 'browser https://demo.atlassian.net/issues/?jql=project+%3D+%22DEMO%22+ORDER+BY+created+DESC'],
        ];
        try {
          for (const [place, expected] of places) {
            const fixture = await show({ waiting: [waitingSteps(unsure(place))] }, {
              openSlackInGroup: async (...where) => { opened.push(`slack ${where.join(' ')}`); return 'tab-1'; },
              openExternal: async url => { opened.push(`outside ${url}`); },
              openInAppBrowser: async url => { opened.push(`browser ${url}`); },
              listJiraConnections: async () => [{ id: 'c1', authType: 'oauth', tokenEmail: null, state: 'connected', account: null, authorizationUrl: null,
                pairingCode: null, error: null, duplicateOf: null, sites: [{ id: 'cloud1', name: 'Demo', url: 'https://demo.atlassian.net' }] }],
              sendWaitingStep: async () => { opened.push('sent'); },
            });
            try {
              opened.length = 0;
              button('Look', fixture.host).click();
              await until(() => opened.join(', ') === expected, `Look for ${place.kind} opened: ${opened.join(', ')}`);
            }
            finally { fixture.dispose(); }
          }
        }
        finally {
          window.removeEventListener(SHOW_GROUP_PAGE, shown);
          window.removeEventListener(ZOOM_REFERENCE, shown);
        }
      }],
      ['cuts a long message after ten lines, says how many are left, and opens all of it', async () => {
        const fixture = await show({ waiting: [waitingSteps({ ...LATE, words: Array.from({ length: 30 }, (_, line) => `Line ${line + 1}`).join('\n') })] });
        try {
          const shown = () => element('.slate-tl-quote-text', fixture.host).getBoundingClientRect().height;
          await until(() => fixture.host.querySelector('.slate-tl-pill') !== null, 'It says that there is more');
          const cut = shown();
          assert(button('20 more lines', fixture.host).title === 'Show all that goes out', 'It counts the lines that are left');
          button('20 more lines', fixture.host).click();
          await until(() => shown() > 2.5 * cut, `All of it shows: ${cut}, then ${shown()}`);
        }
        finally { fixture.dispose(); }
      }],
      ['sets every step in the two sizes of the app’s text, with nothing bold, and lines it up under its question', async () => {
        const fixture = await show({ waiting: [waitingSteps(LATE, FAILED, unsure({ kind: 'EMAIL', from: 'ana@demo.example' }))] });
        try {
          const texts = [...fixture.host.querySelectorAll<HTMLElement>('.steps-decide__step *')]
            .filter(each => [...each.childNodes].some(node => node.nodeType === Node.TEXT_NODE));
          const wrong = texts.filter(each => {
            const { fontSize, fontWeight } = getComputedStyle(each);
            return !['14px', '12px'].includes(fontSize) || Number(fontWeight) > 400;
          });
          assert(texts.length > 9 && wrong.length === 0, `Off: ${wrong.map(each => `${each.textContent} ${getComputedStyle(each).font}`).join('; ')}`);
          const question = element('.steps-decide__step .decision-card__ask-words', fixture.host).getBoundingClientRect().left;
          const under = [...fixture.host.querySelectorAll('.steps-decide__why')].map(each => each.getBoundingClientRect().left);
          assert(under.every(left => Math.abs(left - question) < 1), `Why it asks starts where the question does: ${question}, ${under.join(', ')}`);
          assert(getComputedStyle(element('.steps-decide__words', fixture.host)).whiteSpace === 'pre-wrap', 'The lines of the words stay');
        }
        finally { fixture.dispose(); }
      }],
    ]);
  }
  finally { restore(); }
}
