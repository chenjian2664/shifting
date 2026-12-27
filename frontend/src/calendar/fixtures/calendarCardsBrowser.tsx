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
import { item } from '../../assistant/fixtures/answering';
import { composerReads } from '../../fixtures/composerReads';
import { assert, button, changeInput, element, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { isoDay } from '../../recent/model';
import type { AgendaDto, AgendaItemDto, AssistantItemDto, Bridge, CalendarMeetingDto, ReminderDto } from '../../types';
import { LayerCovered } from '../../Zoom';
import CalendarPage from '../CalendarPage';
import { useEventEditor } from '../offers';
import { startAtNoon } from './noon';
import '../../index.css';

/** The user's own hands: a key, or a press on what is drawn at a point, as macOS sends them. */
declare const hands: { key: (key: string, shift?: boolean) => Promise<void>; press: (x: number, y: number, times?: number) => Promise<void> };

startAtNoon();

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

/** An event the Assistant offered in its bar over the page, whose Edit opens it in the Calendar's form. */
function Offer() {
  const edit = useEventEditor();
  return edit !== null && <button type="button" onClick={() => edit({ profile: 'p1', calendarId: 'you', title: 'Offered', start: at('10:00'), end: at('11:00'), guests: [], description: '', meet: false }, () => {})}>Edit the offer</button>;
}

/** Today's Day with two events, a pick and a reminder on it. `hold` keeps Google's answers back until they are let go. */
async function open({ assistantOn = false } = {}) {
  const calls: string[] = [];
  let answer: Promise<void> = Promise.resolve();
  const send = async (call: string) => { calls.push(call); await answer; };
  const talks = new Map<string, AssistantItemDto[]>();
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
    startAgentReview: async (_workspace, repo, number) => { await send(`review ${repo}#${number}`); throw new Error('No review here'); },
    saveReminder: async draft => { await send(`save ${draft.title}`); return { ...REMINDER, ...draft }; },
    createGoogleEvent: (_profile, draft) => send(`create ${draft.title}`),
    getAssistantConversation: async id => ({ id, model: null, running: false, waiting: [], items: talks.get(id) ?? [], rows: {}, assessing: 0 }),
    listAssistantConversations: async () => [], listCalendarConversations: async () => [],
    sendAssistantMessage: async (conversation, text, _visible, _screen, key) => {
      await send([conversation, key, text].join('|'));
      talks.set(conversation, [...talks.get(conversation) ?? [], item('USER', text, { key })]);
      return { itemId: 'u1' };
    },
  } as Partial<Bridge> as Bridge;
  const { host, root, dispose } = createFixtureRoot();
  host.style.cssText = 'display: grid; height: 760px; grid-template-columns: 80px minmax(0, 1fr)';
  /** The page beside something of the rest of the app, which may draw the Assistant above it. */
  const draw = (covered: boolean) => flushSync(() => root.render(<><div><button type="button">Beside</button><Offer /></div><LayerCovered.Provider value={covered}><CalendarPage assistantOn={assistantOn} /></LayerCovered.Provider></>));
  draw(false);
  /** Opens another page of the app, and comes back from it. */
  const goAndComeBack = async (there = async () => {}) => { flushSync(() => root.render(null)); await there(); draw(false); await settle(); };
  const on = (title: string) => [...host.querySelectorAll<HTMLElement>('.cal-day__plane button')].find(each => each.textContent?.includes(title)) as HTMLElement;
  await until(() => ['Planning', 'Retro', PICK.title, REMINDER.title].every(title => on(title) !== undefined), 'The day shows its events, its pick and its reminder');
  return {
    host, calls, on, cover: draw, goAndComeBack,
    /** The form over the page. */
    form: () => host.querySelector<HTMLDialogElement>('dialog[open]'),
    said: () => host.querySelector('dialog[open] [role="alert"]')?.textContent ?? null,
    card: () => host.querySelector<HTMLElement>('.cal-day > [role="dialog"]'),
    named: () => host.querySelector('.cal-day > [role="dialog"]')?.getAttribute('aria-label') ?? null,
    scroller: element('.cal-day__scroll', host),
    /** Presses a thing near its left edge, where no card lies over it. */
    press: async (thing: Element, times = 1) => { const box = thing.getBoundingClientRect(); await hands.press(box.left + 6, box.top + box.height / 2, times); await settle(); },
    key: async (key: string, shift = false) => { await hands.key(key, shift); await settle(); },
    /** An hour with nothing on it. */
    beside: async () => { const box = element('.cal-day__plane', host).getBoundingClientRect(); await hands.press(box.left + 40, element('.cal-day__scroll', host).getBoundingClientRect().bottom - 30); await settle(); },
    hold: () => { let go = (_failure?: string) => {}; answer = new Promise((resolve, reject) => { go = failure => failure === undefined ? resolve() : reject(new Error(failure)); }); return go; },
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
    let go = page.hold();
    const send = button('Send reply', page.host);
    await page.press(send);
    await page.press(send);
    assert(document.activeElement === send, 'The button keeps the keyboard while it waits');
    await page.beside();
    await page.key('Escape');
    assert(page.named() === 'Retro' && page.calls.join() === 'answer retro ACCEPTED', `While the answer is on its way the card stays, and it goes once: ${page.calls.join()}`);
    assert(send.getAttribute('aria-busy') === 'true' && button('Close', page.card() as HTMLElement).disabled, 'Its button waits in place and nothing else closes the card');
    await page.press(button('Event', page.host));
    await page.key('Escape');
    assert(page.form() === null && page.named() === 'Retro', 'A new event begun meanwhile leaves that card where it is');
    go('Google did not answer.');
    await until(() => page.host.querySelector('.gw-pop [role="alert"]')?.textContent === 'Google did not answer.', 'which says that it failed');
    go = page.hold();
    await page.press(send);
    go();
    await until(() => page.card() === null && page.calls.length === 2, 'and closes once Google took it');

    await page.press(page.on(REMINDER.title));
    await until(() => page.named() === REMINDER.title, 'The reminder opens');
    button('Delete reminder', page.host).click();
    await settle();
    await page.beside();
    assert(page.host.textContent?.includes('Delete this reminder?') === true, 'Its question holds as well');
    await page.key('Escape');
    assert(page.named() === REMINDER.title && page.host.textContent?.includes('Delete this reminder?') === false, 'and Escape keeps the reminder');
    button('Delete reminder', page.host).click();
    await settle();
    go = page.hold();
    await page.press(button('Delete', page.host));
    await page.key('Escape');
    assert(button('Delete', page.host).getAttribute('aria-busy') === 'true' && button('Keep', page.host).disabled && button('Close', page.card() as HTMLElement).disabled, 'A delete under way holds the card as well');
    go('Shifting is not connected.');
    await until(() => page.host.querySelector('.cal-rempop [role="alert"]') !== null && !button('Keep', page.host).disabled, 'and says that it failed');
    await page.key('Escape');
    await page.key('Escape');
    assert(page.card() === null && page.calls.length === 3, 'before Escape closes the card');

    await page.press(page.on(PICK.title));
    await until(() => page.named() === PICK.title, 'The pick opens');
    go = page.hold();
    await page.press(button('Review', page.host));
    await page.beside();
    await page.key('Escape');
    assert(page.named() === PICK.title && button('Review', page.host).ariaBusy === 'true' && page.calls.at(-1) === 'review owner/repo#34', 'A pick’s own step holds its card as well');
    go('Shifting is not connected.');
    await until(() => page.host.querySelector('.cal-plan__pick [role="alert"]')?.textContent === 'Shifting is not connected.', 'to say why it did not begin');
    await page.beside();
    await until(() => page.card() === null, 'After that a press beside closes it');
  }
  finally { page.dispose(); }
}

const field = (form: HTMLElement | null, label: string) => element<HTMLInputElement>(`[aria-label="${label}"]`, form ?? document);
const focused = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent;

async function keepsTheWordsOfAReminder(): Promise<void> {
  const page = await open();
  const [title, note] = ['.cal-dialog input', '.cal-dialog textarea'].map(part => () => element<HTMLInputElement>(part, page.host));
  try {
    await page.press(button('Reminder', page.host));
    assert(page.form()?.matches(':modal') === true && document.activeElement === title(), 'New reminder opens over the window with the caret in its first field');
    for (let presses = 0; presses < 24; presses++) {
      await page.key('Tab', presses > 14);
      assert(page.form()?.contains(document.activeElement) === true || document.activeElement === document.body, `Tab stays in the form: ${document.activeElement?.outerHTML.slice(0, 80)}`);
    }
    await page.key('Escape');
    await page.key('Escape');
    assert(page.form() === null && document.activeElement === button('Reminder', page.host), 'With nothing written Escape closes it and gives the keyboard back');

    await page.press(button('Reminder', page.host));
    changeInput(title(), 'Call the bank');
    title().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true }));
    await settle();
    assert(page.said() === null, 'Escape that only ends a word being composed asks nothing');
    await page.press(note());
    await page.key('Escape');
    assert(page.said() === 'Discard this reminder?' && focused() === 'Keep' && button('Close', page.form() as HTMLElement).disabled, `With words in it, it asks first: ${page.said()}, ${focused()}`);
    for (let presses = 0; presses < 5; presses++) await page.key('Escape');
    assert(page.said() === null && title().value === 'Call the bank' && document.activeElement === note(), 'However often Escape is pressed, the words stay, and the caret where it was');
    await hands.press(20, 400);
    await settle();
    assert(page.form() !== null && page.said() === null && title().value === 'Call the bank', 'A press beside the form does nothing');
    await page.key('Escape');
    await page.press(button('Keep', page.host), 2);
    assert(page.form() !== null && page.said() === null && page.calls.length === 0, `A double press on Keep does not reach Save under it: ${page.calls.join()}`);
    await page.press(element('#cal-rem-time', page.host));
    await until(() => page.host.querySelector('#cal-rem-time-list') !== null, 'The time field lists its times');
    await page.key('Escape');
    assert(page.host.querySelector('#cal-rem-time-list') === null && page.form() !== null && page.said() === null, 'Escape closes the list alone');

    await page.press(note());
    page.cover(true);
    await settle();
    assert(document.querySelector(':modal') === null, 'The form gives way to what is drawn above its page');
    page.cover(false);
    await settle();
    assert(page.form()?.matches(':modal') === true && title().value === 'Call the bank' && document.activeElement === note(), 'and comes back with its words, and the caret where it was');
    const go = page.hold();
    await page.press(button('Save reminder', page.host));
    const save = button('Save reminder', page.host);
    assert(save.getAttribute('aria-busy') === 'true' && button('Cancel', page.host).disabled, 'Saving waits in its place');
    await page.key('Escape');
    go('Shifting is not connected.');
    await until(() => save.getAttribute('aria-busy') === null && page.form() !== null && title().value === 'Call the bank', 'One that is not saved stays open with its words');
    await page.press(button('Cancel', page.host));
    await page.press(button('Discard', page.host));
    assert(page.form() === null && document.activeElement === button('Reminder', page.host), 'Discard closes it and gives the keyboard back');
    await page.press(button('Reminder', page.host));
    assert(title().value === '', 'The next one starts empty');
  }
  finally { page.dispose(); }
}

async function keepsTheWordsOfAnEvent(): Promise<void> {
  const page = await open();
  const title = () => field(page.form(), 'Title');
  try {
    await page.press(button('Event', page.host));
    assert(page.form() !== null && !page.form()?.matches(':modal') && document.activeElement === title(), 'New event opens with the caret in its title');
    for (const [shift, stop] of [[true, 'Close'], [true, 'Cancel'], [false, 'Close'], [false, 'Title']] as const) {
      await page.key('Tab', shift);
      assert(focused() === stop, `Tab goes round in the form: ${focused()} for ${stop}`);
    }
    page.form()?.focus();
    await page.key('Tab', true);
    assert(focused() === 'Cancel', `also from the form itself, which a press between its fields leaves with the keyboard: ${focused()}`);
    await page.press(button('Beside', page.host));
    assert(focused() === 'Beside' && page.form() !== null, 'It covers its own page only, so what is beside that can be used');
    await page.press(title());
    changeInput(title(), 'Plan the release');
    const scrim = element('.gw-scrim', page.host).getBoundingClientRect();
    await hands.press(scrim.left + 10, scrim.bottom - 10);
    await settle();
    assert(page.said() === null && document.activeElement === title(), 'A press on the page under it does nothing');
    const day = () => element<HTMLButtonElement>('.cal-drop__button', page.form() ?? document);
    for (const step of ['on its button', 'among the days']) {
      await page.press(day());
      if (step !== 'on its button') await page.key('Tab');
      await page.key('Escape');
      assert(day().ariaExpanded === 'false' && document.activeElement === day() && page.said() === null, `With the keyboard ${step}, Escape closes the open month alone: ${focused()}, ${page.said()}`);
    }
    await page.key('Escape');
    assert(page.said() === 'Discard this event?', 'With words in it, it asks first');
    await page.key('Escape');
    assert(page.said() === null && document.activeElement === title() && title().value === 'Plan the release', 'and a second Escape keeps them');
    await page.press(button('Review', page.host));
    assert(focused() === 'Edit', `The review takes the keyboard: ${focused()}`);
    await page.key('Escape');
    assert(button('Review', page.host) !== null && document.activeElement === title(), 'Escape goes back from it to the form');
    await page.key('Escape');
    await page.press(button('Discard', page.host));
    assert(page.form() === null && document.activeElement === button('Event', page.host), 'Discard closes it and gives the keyboard back');

    await page.press(button('Event', page.host));
    await page.press(field(page.form(), 'Add guests'));
    changeInput(field(page.form(), 'Add guests'), 'dana@example.com');
    await page.key('Escape');
    assert(page.said() === null && page.form()?.querySelector('.gw-chip')?.textContent === 'dana@example.com', 'Escape in the guests keeps the address that was being typed');
    await page.key('Escape');
    assert(page.said() === 'Discard this event?', 'and the next one asks');
    await page.press(button('Discard', page.host));

    await page.press(page.on('Planning'));
    await until(() => page.host.querySelector('[aria-label="Edit event"]') !== null, 'An event of the user’s own can be edited');
    await page.press(button('Edit event', page.host));
    assert(title().value === 'Planning', 'Edit opens the form over the card');
    await page.key('Escape');
    assert(page.form() === null && page.named() === 'Planning' && focused() === 'Edit event', 'Escape closes the untouched form and leaves the card as it was');
  }
  finally { page.dispose(); }
}

async function keepsAnEventWhileAway(): Promise<void> {
  const page = await open();
  const title = () => field(page.form(), 'Title');
  try {
    await page.press(button('Event', page.host));
    await page.goAndComeBack();
    assert(page.form() === null, 'A form with nothing written in it goes with its page');
    await page.press(button('Event', page.host));
    changeInput(title(), 'Plan the release');
    await settle();
    await page.goAndComeBack();
    assert(page.form() !== null && title().value === 'Plan the release' && document.activeElement === title(), 'One with words in it is there again, with the caret in it');
    await page.key('Escape');
    assert(page.said() === 'Discard this event?', `and still asks before it drops them: ${page.said()}`);
    await page.press(button('Keep', page.host));

    await page.press(button('Review', page.host));
    let go = page.hold();
    await page.press(button('Save', page.host));
    await until(() => page.calls.length === 1, 'It is on its way');
    await page.goAndComeBack(async () => { go('Google did not answer.'); await settle(); });
    assert(page.form()?.textContent?.includes('Google did not answer.') === true && button('Save', page.host).ariaBusy === null, 'One that Google refused meanwhile says why');
    go = page.hold();
    await page.press(button('Save', page.host));
    await page.goAndComeBack(async () => { go(); await settle(); });
    assert(page.form() === null && page.calls.length === 2, `Taken meanwhile, it is gone for good: ${page.calls.join()}`);

    const { getCalendarMeetings, createGoogleEvent } = window.bridge;
    let taken = false;
    window.bridge.getCalendarMeetings = async (...span) => {
      const { meetings, problems } = await getCalendarMeetings(...span);
      return { problems, meetings: [...meetings, ...taken ? [meeting('demo', 'Demo day', '17:00', '18:00')] : []] };
    };
    window.bridge.createGoogleEvent = async (...event) => { await createGoogleEvent(...event); taken = true; };
    await page.press(button('Event', page.host));
    changeInput(title(), 'Demo day');
    await page.press(button('Review', page.host));
    go = page.hold();
    await page.press(button('Save', page.host));
    await page.goAndComeBack();
    assert(button('Save', page.host).ariaBusy === 'true', 'Back before Google took it, it is still on its way');
    go();
    await until(() => page.form() === null && page.on('Demo day') !== undefined, 'Then it stands on the day, also on the page that was opened anew');
  }
  finally { page.dispose(); }
}

async function makesNoRoomForAnother(): Promise<void> {
  const page = await open();
  const said: string[] = [];
  const hear = (event: Event) => { said.push((event as CustomEvent<string>).detail); };
  window.addEventListener('shifting:said', hear);
  try {
    await page.press(button('Edit the offer', page.host));
    assert(field(page.form(), 'Title').value === 'Offered' && said.length === 0, 'An offered event opens in the form');
    changeInput(field(page.form(), 'Title'), 'Offered, with a room');
    await settle();
    await page.press(button('Edit the offer', page.host));
    assert(field(page.form(), 'Title').value === 'Offered, with a room' && said.join() === 'Save or discard the event you’re writing first', `It takes the place of no event that is being written: ${field(page.form(), 'Title').value}, ${said.join()}`);
    await page.press(button('Review', page.host));
    const go = page.hold();
    await page.press(button('Save', page.host));
    await page.press(button('Edit the offer', page.host));
    assert(page.form()?.textContent?.includes('Offered, with a room') === true && said.at(1) === said[0], 'nor of one on its way');
    go();
    await until(() => page.form() === null, 'which closes once Google took it');
  }
  finally { window.removeEventListener('shifting:said', hear); page.dispose(); }
}

async function namesTheCalendarItGoesTo(): Promise<void> {
  const page = await open();
  const list = () => element<HTMLSelectElement>('select[aria-label="Calendar"]', page.form() ?? document);
  const { getGoogleStatus, getCalendarSources, createGoogleEvent } = window.bridge;
  const sent: string[] = [];
  window.bridge.createGoogleEvent = async (profile, draft) => { sent.push(`${profile} ${draft.calendarId} ${draft.title}`); await createGoogleEvent(profile, draft); };
  try {
    const reading = Promise.withResolvers<void>();
    window.bridge.getCalendarSources = async () => {
      await reading.promise;
      const now = await getCalendarSources();
      return { ...now, accounts: now.accounts.map(each => ({ ...each, calendars: [{ ...each.calendars[0], key: 'a1|family', id: 'family', name: 'Family', primary: false }, ...each.calendars] })) };
    };
    await page.goAndComeBack();
    await page.press(button('Event', page.host));
    changeInput(field(page.form(), 'Title'), 'Plan the release');
    reading.resolve();
    await until(() => list().options.length === 2, 'The calendars are read after the form was opened');
    assert(list().selectedOptions[0].text === 'You · you@example.com', `It goes to the account’s own calendar and says so: ${list().selectedOptions[0].text}`);

    // Its account is taken out of Settings, and another one is there.
    await page.goAndComeBack(async () => {
      window.bridge.getGoogleStatus = async () => { const now = await getGoogleStatus(); return { ...now, accounts: now.accounts.map(each => ({ ...each, profile: 'p2', accountId: 'a2', email: 'dana@example.com' })) }; };
      window.bridge.getCalendarSources = async () => {
        const now = await getCalendarSources();
        return { ...now, accounts: now.accounts.map(each => ({ ...each, accountId: 'a2', email: 'dana@example.com', calendars: each.calendars.map(calendar => ({ ...calendar, key: 'a2|dana', id: 'dana', name: 'Dana' })) })) };
      };
    });
    await until(() => list().options.length === 2 && list().selectedOptions[0].text === 'Choose a calendar', `The form names no calendar that the event would not go to: ${list().selectedOptions[0]?.text}`);
    assert(button('Review', page.host).disabled, 'and waits for one');
    list().value = 'p2|dana';
    list().dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    await page.press(button('Review', page.host));
    await page.press(button('Save', page.host));
    await until(() => page.form() === null, 'With one chosen it can be saved');
    assert(sent.join() === 'p2 dana Plan the release', `There, with its words: ${sent.join()}`);
  }
  finally { page.dispose(); }
}

async function catchesUpWithItsEvent(): Promise<void> {
  const page = await open();
  const updates: string[] = [];
  const { readGoogleEvent } = window.bridge;
  window.bridge.updateGoogleEvent = async (_profile, id, draft) => { updates.push([id, draft.title, draft.start, draft.description].join('|')); };
  try {
    await page.press(page.on('Planning'));
    await until(() => page.host.querySelector('[aria-label="Edit event"]') !== null, 'An event of the user’s own can be edited');
    await page.press(button('Edit event', page.host));
    changeInput(field(page.form(), 'Title'), 'Planning the release');
    await settle();
    // Someone moves it meanwhile.
    await page.goAndComeBack(async () => {
      window.bridge.readGoogleEvent = async (...which) => { const now = await readGoogleEvent(...which); return { ...now, description: 'With numbers.', event: { ...now.event, start: at('11:00'), end: at('12:00') } }; };
    });
    await until(() => field(page.form(), 'Description').value === 'With numbers.', 'What the user left alone is as it is by now');
    await page.press(button('Review', page.host));
    await page.press(button('Save', page.host));
    await until(() => page.form() === null, 'It is saved');
    assert(updates.join() === ['plan', 'Planning the release', at('11:00'), 'With numbers.'].join('|'), `The new title goes, and the event is not moved back: ${updates.join()}`);
  }
  finally { page.dispose(); }
}

async function leavesAnEventItsDays(): Promise<void> {
  const page = await open();
  const later = (days: number) => { const day = new Date(); day.setDate(day.getDate() + days); return isoDay(day); };
  const night = new Date(`${later(1)}T01:30`).toISOString();
  const updates: string[] = [];
  const { readGoogleEvent } = window.bridge;
  window.bridge.updateGoogleEvent = async (_profile, _id, draft) => { updates.push(`${draft.title} ${draft.start} ${draft.end}`); };
  try {
    for (const [start, end, ends] of [[TODAY, later(3)], [at('22:00'), night], [at('22:00'), night, '23:30']]) {
      window.bridge.readGoogleEvent = async (...which) => { const now = await readGoogleEvent(...which); return { ...now, event: { ...now.event, start, end, allDay: start === TODAY } }; };
      await page.press(page.on('Planning'));
      await until(() => page.host.querySelector('[aria-label="Edit event"]') !== null, 'An event that ends on another day than it starts');
      await page.press(button('Edit event', page.host));
      changeInput(field(page.form(), 'Title'), 'Offsite');
      if (ends !== undefined) changeInput(element<HTMLInputElement>('#gw-event-end', page.host), ends);
      await settle();
      await page.press(button('Review', page.host));
      await page.press(button('Save', page.host));
      await until(() => page.form() === null, 'It is saved');
      assert(updates.at(-1) === `Offsite ${start} ${ends === undefined ? end : at(ends)}`, `with no other end than it had or was given: ${updates.at(-1)}`);
    }
  }
  finally { page.dispose(); }
}

async function givesTheWordsBack(): Promise<void> {
  const page = await open({ assistantOn: true });
  const box = () => element<HTMLTextAreaElement>('textarea[aria-label="Ask the Assistant"]', page.host);
  const reason = () => page.host.querySelector('.cal-ask [role="alert"]')?.textContent ?? null;
  try {
    let go = page.hold();
    await page.press(box());
    changeInput(box(), 'Move my 2 pm');
    await page.key('Enter');
    await until(() => page.calls.length === 1 && page.host.querySelector('section[aria-label="Assistant"]') !== null, 'Return begins a conversation');
    assert(box().value === '' && document.activeElement === box(), 'Its words leave the box, which stays ready for more');
    changeInput(box(), 'and tell Dana');
    box().setSelectionRange(3, 3);
    go('Shifting is not connected.');
    await until(() => box().value === 'Move my 2 pm\n\nand tell Dana', `Not taken, the words come back before what was written meanwhile: ${box().value}`);
    assert(box().selectionStart === box().value.length && document.activeElement === box(), 'The caret stands after them');
    assert(reason() === 'Shifting is not connected.', `The reason stands above the box: ${reason()}`);

    changeInput(box(), 'Move my 2 pm');
    go = page.hold();
    await page.key('Enter');
    await until(() => page.calls.length === 2, 'Return sends them again');
    assert(box().value === '' && [...page.host.querySelectorAll('.agt-user__bubble')].map(each => each.textContent).join('|') === 'Move my 2 pm', 'They stand in the conversation, and no longer in the box');
    assert(page.calls[0] === page.calls[1], `to the same conversation, as the same message: ${page.calls.join(' ')}`);
    go();
    await until(() => box().value === '' && reason() === null, 'Taken, the box stays empty and the reason goes');

    button('Back', page.host).click();
    await settle();
    go = page.hold();
    const long = `${'What is next?\n'.repeat(40)}Tell me.`;
    changeInput(box(), long);
    await page.key('Enter');
    await until(() => page.calls.length === 3, 'A new conversation begins');
    button('Back', page.host).click();
    await settle();
    go('Shifting is not connected.');
    await until(() => box().value === long && reason() === 'Shifting is not connected.', 'Back at the day, the words and the reason come there');
    await until(() => box().scrollTop > 0 && box().scrollTop + box().clientHeight >= box().scrollHeight - 2, 'with their end in view, where the caret stands');
  }
  finally { page.dispose(); }
}

async function keepsAReminderWhileAway(): Promise<void> {
  const page = await open();
  const [title, note] = ['.cal-dialog input', '.cal-dialog textarea'].map(part => () => element<HTMLInputElement>(part, page.host));
  try {
    await page.press(button('Reminder', page.host));
    await page.goAndComeBack();
    assert(page.form() === null, 'A form with nothing written in it goes with its page');
    await page.press(button('Reminder', page.host));
    changeInput(title(), 'Call the bank');
    changeInput(note(), 'about the card');
    await settle();
    // Such as by a link in what the Assistant answered over it.
    await page.goAndComeBack();
    assert(page.form()?.matches(':modal') === true && title().value === 'Call the bank' && note().value === 'about the card', 'One with words in it is there again');
    await until(() => document.activeElement === title() && title().selectionStart === title().value.length, `with the caret after them, so typing on replaces nothing: ${title().selectionStart}`);
    await page.key('Escape');
    assert(page.said() === 'Discard this reminder?', `and still asks before it drops them: ${page.said()}`);
    await page.key('Escape');

    // The Assistant's bar puts the form away, and leaves the page in reach.
    page.cover(true);
    await settle();
    await page.press(button('Reminder', page.host));
    page.cover(false);
    await settle();
    assert(title().value === 'Call the bank' && note().value === 'about the card', `Reminder pressed once more goes on with it: ${title().value}`);

    let go = page.hold();
    await page.press(button('Save reminder', page.host));
    assert(title().readOnly && note().readOnly, 'What is on its way takes no more letters, which would go with the form');
    const [time, iPhone] = [element<HTMLInputElement>('#cal-rem-time', page.host), button('Notify on iPhone', page.host)], was = time.value;
    changeInput(time, '21:15');
    iPhone.click();
    await settle();
    assert(time.value === was && iPhone.ariaChecked === 'true', `nor another time or choice: ${time.value}, ${iPhone.ariaChecked}`);
    await page.goAndComeBack(async () => { go('Shifting is not connected.'); await settle(); });
    assert(page.said() === 'Shifting is not connected.' && title().value === 'Call the bank', `One that could not be saved meanwhile says why: ${page.said()}`);
    go = page.hold();
    await page.press(button('Save reminder', page.host));
    await page.goAndComeBack(async () => { go(); await settle(); });
    assert(page.form() === null && page.calls.length === 2, `Saved meanwhile, it is gone for good: ${page.calls.join()}`);

    const { getReminders, saveReminder } = window.bridge;
    let kept = false;
    window.bridge.getReminders = async (...span) => [...await getReminders(...span), ...kept ? [{ ...REMINDER, id: 'r2', title: 'Water the plants', at: at('19:00') }] : []];
    window.bridge.saveReminder = async (...reminder) => { const saved = await saveReminder(...reminder); kept = true; return saved; };
    await page.press(button('Reminder', page.host));
    changeInput(title(), 'Water the plants');
    await settle();
    go = page.hold();
    await page.press(button('Save reminder', page.host));
    await page.goAndComeBack();
    assert(button('Save reminder', page.host).ariaBusy === 'true', 'Back before it was saved, it is still on its way');
    go();
    await until(() => page.form() === null && page.on('Water the plants') !== undefined, 'Then it stands on the day, also on the page that was opened anew');
  }
  finally { page.dispose(); }
}

async function keepsWordsWithTheirConversation(): Promise<void> {
  const page = await open({ assistantOn: true });
  const box = () => element<HTMLTextAreaElement>('textarea[aria-label="Ask the Assistant"]', page.host);
  const about = () => page.host.querySelector('.ctx-chip__name')?.textContent ?? '';
  const askAbout = async (title: string) => { await page.press(page.on(title)); button('Ask about this', page.host).click(); await settle(); };
  try {
    changeInput(box(), '');
    await askAbout('Planning');
    assert(about() === 'Planning', `The question is about it: ${about()}`);
    await page.goAndComeBack();
    assert(about() === '', 'Nothing was asked about it, so it does not wait');
    await askAbout('Planning');
    changeInput(box(), 'Move my 2 pm');
    await page.goAndComeBack();
    assert(box().value === 'Move my 2 pm' && about() === 'Planning', `Words not sent are there after another page, with what they are about: ${box().value} ${about()}`);

    let go = page.hold();
    await page.press(box());
    await page.key('Enter');
    await until(() => page.calls.length === 1, 'They begin a conversation');
    const said: string[] = [], hear = (event: Event) => { said.push((event as CustomEvent<string>).detail); };
    window.addEventListener('shifting:said', hear);
    await page.goAndComeBack(async () => { go('Shifting is not connected.'); await settle(); });
    assert(box().value === 'Move my 2 pm' && about() === 'Planning', `Refused after the page was left, both are back in its box: ${box().value} ${about()}`);
    assert(said.splice(0).join() === 'Couldn’t ask the Assistant. Shifting is not connected.', 'and the window says why');
    go = page.hold();
    await page.press(box());
    await page.key('Enter');
    button('Hide the right column', page.host).click();
    go('Shifting is not connected.');
    await until(() => said.length > 0, 'So it does once its column is folded away');
    assert(said.splice(0).join() === 'Couldn’t ask the Assistant. Shifting is not connected.', 'with the reason, once');
    button('Show the right column', page.host).click();
    await settle();
    assert(box().value === 'Move my 2 pm' && about() === 'Planning', `Both are there again with the column: ${box().value} ${about()}`);
    go = page.hold();
    await page.press(box());
    await page.key('Enter');
    const { width } = page.host.style;
    page.host.style.width = '800px';
    await until(() => !box().checkVisibility(), 'A narrow page has no room for the column');
    go('Shifting is not connected.');
    await until(() => said.length > 0, 'and the window says why there, too');
    window.removeEventListener('shifting:said', hear);
    page.host.style.width = width;
    await until(() => box().checkVisibility(), 'With more room it is back');
    page.calls.length = 1;

    go = page.hold();
    await page.press(box());
    await page.key('Enter');
    go();
    await until(() => page.calls.length === 2, 'Asked again');
    assert(about() === '' && page.calls.every(call => /\|About the event "Planning", .*: Move my 2 pm$/.test(call)), `Each time about the event: ${page.calls.join()}`);
    changeInput(box(), 'and tell Dana');
    await settle();
    button('New conversation', page.host).click();
    await settle();
    assert(box().value === '', `Words for one conversation are not offered in another: ${box().value}`);
    button('Back', page.host).click();
    await settle();
    assert(box().value === '', `nor at the day: ${box().value}`);
    assert(unsent(page.calls[1].split('|')[0]) === 'and tell Dana', 'They wait with their own');

    changeInput(box(), 'What is next?');
    await page.key('Enter');
    await until(() => page.calls.length === 3, 'A conversation');
    button('New conversation', page.host).click();
    await settle();
    changeInput(box(), 'Clear my Friday');
    await settle();
    button('Back', page.host).click();
    await settle();
    assert(box().value === 'Clear my Friday', `Words of a conversation that never began have no other way back than the day’s box: ${box().value}`);
    go = page.hold();
    await page.press(box());
    await page.key('Enter');
    await until(() => page.calls.length === 4, 'They begin one');
    changeInput(box(), 'and my Monday');
    await settle();
    button('Back', page.host).click();
    go('Shifting is not connected.');
    await until(() => box().value === 'Clear my Friday\n\nand my Monday', `Refused, it never began either, and what was written for it since comes along: ${box().value}`);

    // In a conversation the box stays, and what its words were about goes with them.
    go = page.hold();
    await page.press(box());
    await page.key('Enter');
    go();
    await until(() => page.calls.length === 5, 'They go again');
    await askAbout('Planning');
    changeInput(box(), 'And this one?');
    await page.press(box());
    await page.key('Enter');
    await until(() => page.calls.length === 6, 'A question about an event');
    assert(about() === '' && page.calls[5].endsWith(': And this one?'), `It took that along: ${about()} ${page.calls[5]}`);

    // Before anything is written about it, what is asked about goes along with the user, but not with words that wait elsewhere.
    for (const way of ['New conversation', 'Back']) {
      await askAbout('Planning');
      changeInput(box(), 'x');
      changeInput(box(), '');
      await page.press(button(way, page.host));
      assert(about() === 'Planning' && box().value === '', `${way}: the question is still about it: ${about()} ${box().value}`);
    }
    await page.goAndComeBack();
    assert(about() === '', `A page opened anew has none of that: ${about()}`);

    // On a page opened anew, the one that has words waiting is picked from the history while Shifting can't read it.
    const begun = page.calls[1].split('|')[0];
    window.bridge.listCalendarConversations = async () => [{ id: begun, title: 'Move my 2 pm', updatedAt: at('08:00'), running: false }];
    window.bridge.getAssistantConversation = async () => { throw new Error('Shifting is not connected.'); };
    const pick = async () => {
      await page.goAndComeBack();
      go = page.hold();
      changeInput(box(), 'What is next?');
      await page.press(box());
      await page.key('Enter');
      go();
      button('History', page.host).click();
      await until(() => page.host.querySelector('.cal-history__row') !== null, 'The history lists it');
      element<HTMLButtonElement>('.cal-history__row', page.host).click();
      await settle();
      assert(box().value === 'and tell Dana', `Its words are in the box: ${box().value}`);
    };
    const theirs = () => `day '${box().value}', its own '${unsent(begun)}'`;
    await pick();
    button('Back', page.host).click();
    await settle();
    assert(theirs() === "day '', its own 'and tell Dana'", `Left before it was read, it keeps them: ${theirs()}`);
    await pick();
    go = page.hold();
    await page.press(box());
    await page.key('Enter');
    button('Back', page.host).click();
    go('Shifting is not connected.');
    await settle();
    await until(() => theirs() === "day '', its own 'and tell Dana'", `and so it does when they were refused after that: ${theirs()}`);
  }
  finally { window.localStorage.removeItem('shifting.assistant-drafts'); page.dispose(); }
}

/** What waits for a conversation, wherever it is opened next. */
const unsent = (conversation: string) => new Map(JSON.parse(window.localStorage.getItem('shifting.assistant-drafts') ?? '[]') as [string, string][]).get(conversation);

export function run(): Promise<{ name: string; error?: string }[]> {
  return runScenarios([['lets go of a card with Escape or a press beside it', letsGoOfACard], ['moves a card with the grid', followsTheGrid], ['holds a card that asks or sends', holdsAQuestion],
    ['keeps the words of a reminder', keepsTheWordsOfAReminder], ['keeps the words of an event', keepsTheWordsOfAnEvent],
    ['keeps a half-written event while another page is open', keepsAnEventWhileAway], ['makes no room for another event', makesNoRoomForAnother],
    ['names the calendar an event goes to', namesTheCalendarItGoesTo], ['takes along what changed on its event meanwhile', catchesUpWithItsEvent], ['leaves an event its days', leavesAnEventItsDays], ['keeps a half-written reminder the same way', keepsAReminderWhileAway], ['gives back words the Assistant did not take', givesTheWordsBack],
    ['keeps words with the conversation they are for', keepsWordsWithTheirConversation]]);
}
