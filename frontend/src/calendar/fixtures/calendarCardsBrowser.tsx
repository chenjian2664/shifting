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
import type { GoogleEventDetail } from '@shifting/google/contracts';
import { flushSync } from 'react-dom';
import { composerReads } from '../../fixtures/composerReads';
import { assert, button, element, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { isoDay } from '../../recent/model';
import type { AgendaDto, AgendaItemDto, Bridge, CalendarMeetingDto, ReminderDto } from '../../types';
import { LayerCovered } from '../../Zoom';
import CalendarPage from '../CalendarPage';
import '../../index.css';

/** The user's own hands: a key, or a press on what is drawn at a point, as macOS sends them. */
declare const hands: { key: (key: string, shift?: boolean) => Promise<void>; press: (x: number, y: number, times?: number) => Promise<void> };

const TODAY = isoDay(new Date());
const at = (time: string) => new Date(`${TODAY}T${time}`).toISOString();
const meeting = (id: string, title: string, start: string, end: string, extra: Partial<CalendarMeetingDto> = {}): CalendarMeetingDto => ({ calendarKey: 'a1|you', color: 'blue', profile: 'p1',
  calendarId: 'you', id, title, start: at(start), end: at(end), allDay: false, declined: false, invited: false, mine: true, ...extra });
const MEETINGS = [meeting('plan', 'Planning', '09:00', '10:00'), meeting('retro', 'Retro', '15:00', '16:00', { invited: true, mine: false })];
const detail = (id: string): GoogleEventDetail => {
  const { calendarId, title, start, end, mine } = MEETINGS.find(each => each.id === id) as CalendarMeetingDto;
  return { event: { id, calendarId, title, start, end, allDay: false, myReply: mine ? null : 'NEEDS_ACTION', mine }, place: '', video: null, organizer: { name: 'Dana Park', email: 'dana@example.com' },
    description: 'What went well, and what to change.', editable: mine, link: null, attendees: [] };
};
const PICK: AgendaItemDto = { ref: 'pr:owner/repo#34', title: 'Handle empty exports', action: 'review', reason: 'asked', why: '', at: null, workspaceId: 'ws1', where: null, area: null, size: 'S',
  target: { kind: 'PULL', workspaceId: 'ws1', id: null, repo: 'owner/repo', number: 34, connectionId: null, cloudId: null }, upNextOf: null, explore: null, status: 'open', byYou: false, doneText: null,
  doneAt: null, finish: null };
const REMINDER: ReminderDto = { id: 'r1', title: 'Call the bank', note: '', link: null, at: at('12:00'), alarmMinutes: 0, repeat: 'NEVER', notifyMac: true, notifyPhone: true, snoozedUntil: null,
  doneAt: null };

/** Today's Day with two events, a pick and a reminder on it. `hold` keeps Google's answers back until they are let go. */
async function open() {
  const calls: string[] = [];
  let answer: Promise<void> = Promise.resolve();
  const send = async (call: string) => { calls.push(call); await answer; };
  const previous = window.bridge;
  window.bridge = { ...previous, ...composerReads, getWeeklyReportMarks: async () => [],
    getAgendaToday: async () => ({ day: TODAY, generatedAt: at('08:00'), items: [PICK], calendar: null, stepUp: null, lesson: null, lessons: {}, stories: {}, reads: {} }) as AgendaDto,
    getGoogleStatus: async () => ({ connector: { state: 'READY', step: 0, failure: null }, signIn: null,
      accounts: [{ profile: 'p1', accountId: 'a1', email: 'you@example.com', name: 'You', state: 'READY', problem: null }] }),
    getCalendarSources: async () => ({ work: true, reminders: true, accounts: [{ accountId: 'a1', email: 'you@example.com', state: 'READY', problem: null,
      calendars: [{ key: 'a1|you', id: 'you', name: 'You', primary: true, color: 'blue', shown: true }] }] }),
    getCalendarDays: async () => ({ today: TODAY, days: [] }),
    getCalendarMeetings: async () => ({ meetings: MEETINGS, problems: [] }),
    getReminders: async () => [REMINDER],
    readGoogleEvent: async (_profile, _calendar, id) => { await answer; return detail(id); },
    answerGoogleInvite: (_profile, _calendar, id, reply) => send(`answer ${id} ${reply}`),
    deleteReminder: id => send(`delete ${id}`),
  } as Partial<Bridge> as Bridge;
  const { host, root, dispose } = createFixtureRoot();
  host.style.height = '760px';
  /** The page, with the Assistant drawn above it or not. */
  const draw = (covered: boolean) => flushSync(() => root.render(<LayerCovered.Provider value={covered}><CalendarPage /></LayerCovered.Provider>));
  draw(false);
  const on = (title: string) => [...host.querySelectorAll<HTMLElement>('.cal-day__plane button')].find(each => each.textContent?.includes(title)) as HTMLElement;
  await until(() => ['Planning', 'Retro', PICK.title, REMINDER.title].every(title => on(title) !== undefined), 'The day shows its events, its pick and its reminder');
  return {
    host, calls, on, cover: draw,
    card: () => host.querySelector<HTMLElement>('.cal-day > [role="dialog"]'),
    named: () => host.querySelector('.cal-day > [role="dialog"]')?.getAttribute('aria-label') ?? null,
    scroller: element('.cal-day__scroll', host),
    /** Presses a thing near its left edge, where no card lies over it. */
    press: async (thing: Element, times = 1) => { const box = thing.getBoundingClientRect(); await hands.press(box.left + 6, box.top + box.height / 2, times); await settle(); },
    key: async (key: string, shift = false) => { await hands.key(key, shift); await settle(); },
    /** An hour with nothing on it. */
    beside: async () => { const box = element('.cal-day__plane', host).getBoundingClientRect(); await hands.press(box.left + 40, element('.cal-day__scroll', host).getBoundingClientRect().bottom - 30); await settle(); },
    hold: () => { let go = () => {}; answer = new Promise(resolve => { go = resolve; }); return () => go(); },
    dispose: () => { dispose(); window.bridge = previous; },
  };
}

async function letsGoOfACard(): Promise<void> {
  const page = await open();
  try {
    for (const title of ['Planning', PICK.title, REMINDER.title]) {
      await page.press(page.on(title));
      await until(() => page.named() === title, `${title} opens its card`);
      assert(page.card()?.contains(document.activeElement) === true, 'which takes the keyboard');
      await page.key('Escape');
      assert(page.card() === null && document.activeElement === page.on(title), `Escape closes it and gives the keyboard back: ${document.activeElement?.outerHTML.slice(0, 80)}`);
      await page.press(page.on(title));
      await until(() => page.named() === title, 'It opens again');
      await page.beside();
      await until(() => page.card() === null && document.activeElement === page.on(title), 'A press beside it does the same');
      await page.press(page.on(title));
      await page.press(page.on(title));
      assert(page.card() === null, 'A second press on what opened it closes it');
    }
    for (const title of ['Planning', PICK.title, REMINDER.title]) {
      await page.press(page.on(title), 2);
      assert(page.named() === title, `A double press opens the card of ${title} and leaves it open: ${page.named()}`);
      await page.key('Escape');
    }
    let free = 0;
    const hears = (event: KeyboardEvent) => { if (!event.defaultPrevented) free++; };
    window.addEventListener('keydown', hears);
    for (const [index, title] of ['Planning', PICK.title].entries()) {
      await page.press(page.on(title));
      page.cover(true);
      await page.key('Escape');
      assert(free === index + 1 && page.named() === title, 'Under something drawn over the page a card leaves Escape to that');
      page.cover(false);
      await page.key('Escape');
      assert(free === index + 1 && page.card() === null, 'and takes it again once it is on top');
    }
    window.removeEventListener('keydown', hears);
    await page.press(page.on('Planning'));
    await page.press(page.on('Retro'));
    await until(() => page.named() === 'Retro' && page.host.querySelectorAll('.cal-day > [role="dialog"]').length === 1, 'A press on another event opens that one instead');
    await page.press(page.on(REMINDER.title));
    await until(() => page.named() === REMINDER.title && page.host.querySelectorAll('.cal-day > [role="dialog"]').length === 1, 'and a reminder takes the place of an event');
    button('Next day', page.host).click();
    await until(() => page.card() === null, 'Another day closes the card');
  }
  finally { page.dispose(); }
}

async function followsTheGrid(): Promise<void> {
  const page = await open();
  try {
    page.scroller.scrollTop = 300;
    await settle();
    await page.press(page.on('Planning'));
    await until(() => page.named() === 'Planning', 'The event opens its card');
    const top = () => page.card()?.offsetTop ?? 0;
    const gap = () => Math.round(element('.cal-day', page.host).getBoundingClientRect().top + top() - page.on('Planning').getBoundingClientRect().top);
    const [before, from] = [gap(), top()];
    page.scroller.scrollTop = 220;
    await settle();
    assert(gap() === before && top() === from + 80, `The card goes along with its event: ${before} → ${gap()}`);
    page.scroller.scrollTop = 1200;
    await until(() => getComputedStyle(page.card() as HTMLElement).visibility === 'hidden', 'and out of sight with it');
    page.scroller.scrollTop = 220;
    await until(() => getComputedStyle(page.card() as HTMLElement).visibility === 'visible' && gap() === before, 'and back');
    await page.key('Escape');
    page.scroller.scrollTop = 160;
    await settle();
    const go = page.hold();
    await page.press(page.on('Retro'));
    const card = page.card() as HTMLElement;
    const room = () => element('.cal-day', page.host).offsetHeight - card.offsetTop - card.offsetHeight;
    const low = card.offsetTop;
    go();
    await until(() => page.host.textContent?.includes('What went well') === true, 'An event low in the grid opens');
    await until(() => room() >= 12 && card.offsetTop < low, `and its card moves up to stay inside the grid once its details are there: ${room()}`);
  }
  finally { page.dispose(); }
}

async function holdsAQuestion(): Promise<void> {
  const page = await open();
  try {
    await page.press(page.on('Retro'));
    await until(() => page.host.textContent?.includes('Going?') === true, 'An invite asks for an answer');
    button('Yes', page.host).focus();
    await page.key('Enter');
    assert(page.host.textContent?.includes('Reply Yes to Retro') === true && document.activeElement === page.card(), 'The answer is reviewed first, and the keyboard stays in the card');
    await page.beside();
    await page.press(page.on('Planning'));
    assert(page.named() === 'Retro' && page.host.textContent?.includes('Reply Yes to Retro') === true, 'A press beside the question does nothing, also on another event');
    const at = page.scroller.scrollTop;
    page.scroller.scrollTop = 0;
    await settle();
    await settle();
    assert(getComputedStyle(page.card() as HTMLElement).visibility === 'visible', 'It stays in sight when its event scrolls away, since nothing else can be pressed');
    page.scroller.scrollTop = at;
    await settle();
    await page.key('Escape');
    assert(page.named() === 'Retro' && page.host.textContent?.includes('Going?') === true, 'Escape takes the question back first');
    await page.press(button('Yes', page.host));
    const go = page.hold();
    await page.press(button('Send reply', page.host));
    await page.beside();
    await page.key('Escape');
    assert(page.named() === 'Retro' && page.calls.join() === 'answer retro ACCEPTED', 'While the answer is on its way the card stays');
    go();
    await until(() => page.card() === null, 'and closes once Google took it');

    await page.press(page.on(REMINDER.title));
    await until(() => page.named() === REMINDER.title, 'The reminder opens');
    button('Delete reminder', page.host).click();
    await settle();
    await page.beside();
    assert(page.host.textContent?.includes('Delete this reminder?') === true, 'Its question holds as well');
    await page.key('Escape');
    assert(page.named() === REMINDER.title && page.host.textContent?.includes('Delete this reminder?') === false, 'and Escape keeps the reminder');
    await page.key('Escape');
    assert(page.card() === null && page.calls.length === 1, 'before it closes the card');
  }
  finally { page.dispose(); }
}

export function run(): Promise<{ name: string; error?: string }[]> {
  return runScenarios([['lets go of a card with Escape or a press beside it', letsGoOfACard], ['moves a card with the grid', followsTheGrid], ['holds a card that asks or sends', holdsAQuestion]]);
}
