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
import { shiftDay } from '../../recent/model';
import type { Bridge, CalendarDayDto, CalendarMeetingDto, CalendarMeetingsDto, CalendarSourcesDto, WeeklyReportDto } from '../../types';
import CalendarPage from '../CalendarPage';
import { openCalendarDay } from '../report';
import '../../index.css';

const TODAY = '2026-11-19';
const START = '2026-11-17';
const TEAM = 'a1|team';

// The page's clock stands at a noon in the middle of a month, so the days around it are the same whenever this runs.
const RealDate = Date;
const NOON = new RealDate(`${TODAY}T12:00`).getTime();
globalThis.Date = class extends RealDate {
  constructor(...parts: unknown[]) { super(...(parts.length === 0 ? [NOON] : parts) as [number]); }
  static now() { return NOON; }
} as DateConstructor;

const span = (from: string, to: string): string[] => { const days: string[] = []; for (let day = from; day <= to; day = shiftDay(day, 1)) days.push(day); return days; };
const YOURS = 'a1|you';
const meetingOn = (day: string, calendarKey: string, title: string): CalendarMeetingDto => ({ calendarKey, color: 'blue', profile: 'p1', calendarId: calendarKey, id: `${calendarKey}-${day}`, title,
  start: new Date(`${day}T15:00`).toISOString(), end: new Date(`${day}T16:00`).toISOString(), allDay: false, declined: false, invited: false, mine: true });
/** One merge on every day before today. */
const workOn = (day: string): CalendarDayDto => ({ day, old: false, events: [], recap: null, commits: 2, commitsIn: {}, tasksStarted: 0, finished: day === TODAY ? [] : [{ kind: 'merged',
  title: `Work of ${day}`, subject: `owner/repo#${Number(day.slice(8))}`, repository: 'owner/repo', workspaceId: null, author: 'you', additions: 1, deletions: 1, comments: 0, changedLines: null,
  agent: null, minutes: null, at: `${day}T10:00:00` }] });

/** The Calendar, opened on a day, over a backend whose answers can be held back or refused. */
function open({ assistantOn = false, day = START, held = false, refused = '' } = {}) {
  const calls: string[] = [];
  let waiting: { name: string; answer: () => void }[] = [];
  let [holding, refusing, team] = [held, refused, true];
  let problems: CalendarMeetingsDto['problems'] = [];
  let title = 'Stand-up';
  const ask = <T,>(name: string, args: unknown[], value: () => T) => new Promise<T>((resolve, reject) => {
    calls.push([name, ...args].join(' '));
    const answer = () => { if (refusing !== '' && new RegExp(refusing).test(name)) reject(new Error('Offline')); else resolve(value()); };
    if (holding) waiting.push({ name, answer });
    else answer();
  });
  const sources = (): CalendarSourcesDto => ({ work: true, reminders: true, accounts: [{ accountId: 'a1', email: 'you@example.com', state: 'READY', problem: null, calendars: [
    { key: YOURS, id: 'you', name: 'You', primary: true, color: 'blue', shown: true }, { key: TEAM, id: 'team', name: 'Team', primary: false, color: 'teal', shown: team }] }] });
  const previous = window.bridge;
  const hash = window.location.hash;
  window.bridge = { ...previous, ...composerReads, listAssistantConversations: async () => [], getWeeklyReportMarks: async () => [],
    getGoogleStatus: async () => ({ connector: { state: 'READY', step: 0, failure: null }, accounts: [], signIn: null }),
    getCalendarSources: () => ask('sources', [], sources),
    showCalendarSource: async (_key, shown) => { team = shown; return sources(); },
    getCalendarDays: (from, to) => ask('days', [from, to], () => ({ today: TODAY, days: span(from, to).filter(day => day <= TODAY).map(workOn) })),
    getCalendarMeetings: (from, to, fresh) => ask('meetings', [from, to, fresh], () => ({ problems,
      meetings: span(from, to).flatMap(day => [meetingOn(day, YOURS, title), ...team && problems.length === 0 ? [meetingOn(day, TEAM, 'Team sync')] : []]) })),
    getReminders: (from, to) => ask('reminders', [from, to], () => []),
    getReport: (which, start) => ask('report', [which, start], () => null),
    writeReport: (which, start) => ask('write', [which, start], () => ({ span: which, start, text: '', drafted: '', draftedAt: null, savedAt: null, drafting: true, issue: null }) as unknown as WeeklyReportDto),
    listCalendarConversations: () => ask('history', [], () => []),
    getAssistantConversation: async id => ({ id, model: null, running: false, waiting: [], items: [], rows: {}, assessing: 0 }),
    sendAssistantMessage: async () => ({ itemId: 'u1' }),
  } as Partial<Bridge> as Bridge;
  openCalendarDay(day);
  const { host, root, dispose } = createFixtureRoot();
  host.style.height = '760px';
  flushSync(() => root.render(<CalendarPage assistantOn={assistantOn} />));
  return {
    host, calls,
    all: (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)],
    title: () => element('.cal-title', host).textContent,
    refresh: () => button('Refresh', host),
    hold: () => { holding = true; },
    /** Lets the held answers go, or only those to reads of one name. */
    release: async (only?: string) => {
      holding = only !== undefined;
      const going = waiting.filter(each => only === undefined || each.name === only);
      waiting = waiting.filter(each => !going.includes(each));
      going.forEach(each => each.answer());
      await settle();
    },
    refuse: (names: string) => { refusing = names; },
    /** What Google leaves out from now on, always the Team calendar. */
    lose: (lost: CalendarMeetingsDto['problems']) => { problems = lost; },
    rename: (to: string) => { title = to; },
    said: () => host.querySelector('[role="alert"]')?.textContent ?? '',
    dispose: () => { dispose(); window.bridge = previous; window.location.hash = hash; },
  };
}

const fades = (part: HTMLElement) => part.getAnimations().map(each => (each as CSSAnimation).animationName).join();
const comeBack = async () => { window.dispatchEvent(new Event('focus')); await settle(); };
const press = async (label: string, host: HTMLElement) => { button(label, host).click(); await settle(); };

async function keepsItsFrame(): Promise<void> {
  const page = open({ assistantOn: true });
  try {
    await until(() => page.all('.cal-ev').length === 2 && page.host.textContent?.includes(`Work of ${START}`) === true, 'The day opens with its meetings and work');
    assert(page.calls.join() === `days 2026-10-26 2026-12-06,meetings ${START} ${START} false,reminders ${START} ${START},sources`, `Opening reads what it shows, once: ${page.calls.join()}`);
    await press('Month', page.host);
    await until(() => page.all('.cal-mchip').length > 30, 'The month shows its meetings');
    const composer = element<HTMLTextAreaElement>('textarea[aria-label="Ask the Assistant"]', page.host);
    changeInput(composer, 'Am I free on Friday?');

    page.hold();
    page.calls.length = 0;
    await press('Previous month', page.host);
    assert(page.title() === 'October 2026' && page.all('.cal-mcell').length === 35, `The next month is there at once: ${page.title()}, ${page.all('.cal-mcell').length} days`);
    assert(page.all('.cal-mchip').length === 0 && element('.cal-tl', page.host).textContent?.includes('Loading…') === true && !page.host.textContent?.includes('Nothing in this month'),
      'and does not call itself empty before it is read');
    assert(page.all('.cal-mini__day').every(day => !day.title.includes('finished')), 'nor does the small month');
    const refresh = page.refresh();
    assert(refresh.ariaBusy === 'true' && refresh.querySelector('.is-turns') === null, 'Refresh keeps still for a moment');
    await until(() => refresh.querySelector('.is-turns') !== null, 'and turns once the read takes longer');
    assert(composer.isConnected && composer.value === 'Am I free on Friday?', 'The composer and its words are the same ones');
    assert(page.calls.join() === 'days 2026-09-28 2026-11-01,meetings 2026-09-28 2026-11-01 false,reminders 2026-09-28 2026-11-01', `One read each, and none ahead: ${page.calls.join()}`);
    await page.release();
    await until(() => page.all('.cal-mchip').length > 30 && page.all('.cal-tl [data-day]').length === 31, 'Its days fill in');
    assert(fades(page.all('.cal-mchip')[0]) === 'appear' && fades(page.all('.cal-mcell.is-h1')[0]) === 'cal-shade', `What came late fades in: ${fades(page.all('.cal-mchip')[0])}`);
    await until(() => refresh.querySelector('.is-turns') === null, 'Refresh comes to rest');
    assert(refresh.querySelector('.is-rest') !== null, 'without the check of a refresh the user asked for');

    page.hold();
    await press('Next month', page.host);
    assert(page.title() === 'November 2026' && page.all('.cal-mchip').length > 30 && page.all('.cal-tl [data-day]').length > 10, 'A month seen before is there at once');
    assert(fades(page.all('.cal-mchip')[0]) === '' && page.refresh().ariaBusy !== 'true', 'without a fade or a sign of waiting');
    await page.release();
  }
  finally { page.dispose(); }
}

async function keepsTodayInSight(): Promise<void> {
  const page = open({ day: TODAY, held: true });
  const stop = () => element(`.cal-tl [data-day="${TODAY}"]`, page.host).getBoundingClientRect();
  try {
    await press('Month', page.host);
    await page.release('meetings');
    await until(() => page.all('.cal-tl__row').length > 0, 'The meetings come first');
    assert(page.all('.cal-tl [data-day]')[0].dataset.day === TODAY, 'Before its work is read the month’s timeline begins today');
    await page.release();
    await until(() => page.all('.cal-tl [data-day]')[0].dataset.day === '2026-11-01', 'The days before it come in over it');
    const box = element('.cal-tl__days', page.host).getBoundingClientRect();
    assert(stop().top >= box.top && stop().top < box.bottom - 40, `and today stays in sight: ${Math.round(stop().top)} of ${Math.round(box.top)}–${Math.round(box.bottom)}`);
  }
  finally { page.dispose(); }
}

async function keepsTheHour(): Promise<void> {
  const page = open();
  const scroller = () => element('.cal-day__scroll', page.host);
  const opening = 8 * 52 - 8;
  try {
    await until(() => page.all('.cal-ev').length === 2, 'The day opens');
    assert(scroller().scrollTop === opening, `A day opens at eight: ${scroller().scrollTop}`);
    scroller().scrollTop = 500;
    page.hold();
    await press('Next day', page.host);
    assert(page.title() === 'Wednesday, Nov 18, 2026' && scroller().scrollTop === 500, `The next day shows the same hour: ${scroller().scrollTop}`);
    assert(page.host.textContent?.includes('Work of 2026-11-18') === true && fades(element('.cal-day__lane', page.host)) === '', 'with what the month already told, as it is');
    await page.release();
    await until(() => page.all('.cal-ev').length === 2, 'and its meetings when they come');
    assert(fades(page.all('.cal-ev')[0]) === 'appear', 'which fade in');
    page.hold();
    await press('Previous day', page.host);
    assert(page.all('.cal-ev').length === 2 && fades(page.all('.cal-ev')[0]) === '' && scroller().scrollTop === 500, 'Back on a day read before, its meetings stand there at once');
    await page.release();
    await press('Week', page.host);
    assert(scroller().scrollTop === opening, 'Another view opens at eight');
    scroller().scrollTop = 520;
    await press('Next week', page.host);
    assert(scroller().scrollTop === 520, `The next week shows the same hour: ${scroller().scrollTop}`);
  }
  finally { page.dispose(); }
}

async function staysQuiet(): Promise<void> {
  const page = open();
  const titles = () => page.all('.cal-ev__title').map(each => each.textContent).join();
  try {
    await until(() => page.all('.cal-ev').length === 2, 'The day opens');
    page.refuse('.');
    page.hold();
    await comeBack();
    await new Promise(done => { setTimeout(done, 380); });
    assert(page.refresh().ariaBusy !== 'true' && page.refresh().querySelector('.is-turns') === null, 'Coming back to the window reads without a sign');
    await page.release();
    assert(page.said() === '' && page.all('.cal-ev').length === 2, `and says nothing when that fails: ${page.said()}`);
    assert(page.refresh().title === 'Last updated 12:00', `Refresh tells from when the page is: ${page.refresh().title}`);

    const refresh = page.refresh();
    refresh.focus();
    await press('Refresh', page.host);
    await until(() => page.said().includes('Couldn’t refresh the calendar'), 'A refresh the user asked for says that it failed');
    assert(page.said().includes('Offline') && page.all('.cal-ev').length === 2 && document.activeElement === refresh, `with the reason, over the days as they were: ${page.said()}`);
    await comeBack();
    assert(page.said().includes('Offline'), 'A quiet read that fails too leaves that standing');
    page.refuse('');
    page.hold();
    await press('Try again', page.host);
    await until(() => button('Try again', page.host).dataset.shows === 'spinner', 'Try again waits in its own button');
    await page.release();
    await until(() => page.said() === '' && page.refresh().title === 'Refresh calendar', 'and clears the failure');

    page.lose([{ email: 'you@example.com', calendar: 'Team', message: 'Google did not answer.' }]);
    page.rename('Stand-up, later');
    await comeBack();
    assert(titles() === 'Stand-up, later,Team sync' && page.all('.cal-day__problem').length === 0, `A calendar Google leaves out on the way back keeps its meetings beside the others’ news: ${titles()}`);
    assert(page.refresh().title === 'Last updated 12:00', 'and Refresh tells from when they are');
    await press('Refresh', page.host);
    await until(() => page.all('.cal-day__problem').length === 1 && titles() === 'Stand-up, later', 'Asked for, it is named');
    page.lose([]);

    page.refuse('.');
    page.hold();
    await press('Refresh', page.host);
    await comeBack();
    await page.release();
    await until(() => page.said().includes('Couldn’t refresh the calendar'), 'A refresh overtaken by a quiet read still says that it failed');
    page.refuse('');
    await press('Try again', page.host);
    await until(() => page.said() === '', 'until one succeeds');

    page.refuse('days|meetings');
    await press('Month', page.host);
    await press('Previous month', page.host);
    await until(() => page.said().includes('Couldn’t load the calendar'), 'A month that can’t be read at all says so');
    assert(page.all('.cal-mcell').length === 35 && !/Nothing|Loading/.test(element('.cal-tl', page.host).textContent ?? ''), 'over its days, which claim nothing');
  }
  finally { page.dispose(); }
}

async function readsAgainAfterAChange(): Promise<void> {
  const page = open();
  const team = () => page.all('[role="checkbox"]').find(each => each.textContent === 'Team');
  const meetings = () => page.calls.filter(call => call.startsWith('meetings')).join();
  try {
    await until(() => page.all('.cal-ev').length === 2 && team() !== undefined, 'The day opens with both calendars');
    await press('Next day', page.host);
    await until(() => page.all('.cal-ev').length === 2, 'So does the next');
    team()?.click();
    await until(() => page.all('.cal-ev').length === 1, 'Hiding a calendar takes its meetings off the day');
    page.hold();
    await press('Previous day', page.host);
    assert(page.all('.cal-ev').length === 0, 'A day read while it still showed is not drawn from that');
    await page.release();
    await until(() => page.all('.cal-ev').length === 1, 'but read again');
    assert(!meetings().includes('true'), `None of this goes past what the backend remembers: ${meetings()}`);
    page.calls.length = 0;
    await press('Refresh', page.host);
    await until(() => page.refresh().ariaBusy !== 'true', 'Refresh reads');
    await until(() => page.refresh().querySelector('.is-done') !== null, 'and ends with a check');
    await press('Next day', page.host);
    await press('Previous day', page.host);
    assert(meetings() === `meetings ${START} ${START} true,meetings 2026-11-18 2026-11-18 true,meetings ${START} ${START} false`,
      `Refresh reads Google anew, for each day once: ${meetings()}`);
  }
  finally { page.dispose(); }
}

async function saysWhatItCouldNotRead(): Promise<void> {
  const page = open({ assistantOn: true, refused: 'sources' });
  const words = (selector: string) => page.host.querySelector(selector)?.textContent ?? '';
  const again = async (selector: string) => press('Try again', element(selector, page.host));
  try {
    await until(() => page.all('.cal-ev').length === 2 && page.said() !== '', 'The day opens without the list of its calendars');
    assert(page.said().startsWith('Couldn’t load the calendar'), `which was never there to refresh: ${page.said()}`);
    page.refuse('');
    await press('Try again', page.host);
    await until(() => page.said() === '' && page.all('[role="checkbox"]').some(each => each.textContent === 'Team'), 'Try again reads it');

    page.lose([{ email: 'you@example.com', calendar: `c_${'1f0b7d9e'.repeat(20)}@group.calendar.example.com`, message: 'Google did not answer.' }]);
    await press('Refresh', page.host);
    await until(() => page.all('.cal-day__problem').length === 1, 'A calendar with an endless name is named as well');
    assert(element('.cal-day__problem', page.host).scrollWidth <= element('.cal-day__problem', page.host).clientWidth, 'inside its line');
    page.lose([{ email: 'you@example.com', calendar: 'Team', message: 'Google did not answer.' }, { email: 'you@example.org', calendar: null, message: 'This sign-in ended.' }]);
    await press('Refresh', page.host);
    await until(() => page.all('.cal-day__problem').length === 1, 'What Google left out is told in one line over the grid');
    assert(words('.cal-day__problem').startsWith('Couldn’t read 2 calendarsTeam: Google did not answer. · you@example.org: This sign-in ended.'), `which names each: ${words('.cal-day__problem')}`);
    page.lose([]);
    await again('.cal-day__problem');
    await until(() => page.all('.cal-day__problem').length === 0 && page.all('.cal-ev').length === 2, 'Try again there reads them');

    page.refuse('report|history');
    await press('This week', page.host);
    await until(() => words('.cal-sum__card').includes('Couldn’t load the summary'), 'A summary that can’t be read says so in its place');
    assert(!words('.cal-sum').includes('No summary') && page.all('[role="alert"]').length === 1, 'once, and does not claim that there is none');
    page.refuse('write');
    await again('.cal-sum__card');
    await until(() => words('.cal-sum').includes('No summary of this week yet.'), 'Only once it is read does it say that there is none');
    page.hold();
    await press('Summarize', page.host);
    assert(button('Summarize', page.host).ariaBusy === 'true', 'Summarize waits in its place');
    await page.release();
    await until(() => page.said() === 'Offline' && button('Summarize', page.host).ariaBusy === null, 'and says why it could not begin');

    page.refuse('history');
    changeInput(element<HTMLTextAreaElement>('textarea[aria-label="Ask the Assistant"]', page.host), 'Am I free on Friday?');
    await press('Send to the Assistant', page.host);
    await until(() => page.all('[role="tab"]').some(tab => tab.textContent === 'History'), 'The Assistant answers in the column');
    await press('History', page.host);
    await until(() => words('.cal-history').includes('Couldn’t load the history'), 'A history that can’t be read says so');
    assert(!words('.cal-history').includes('No conversations'), 'and does not call itself empty');
    page.refuse('');
    await again('.cal-history');
    await until(() => words('.cal-history').includes('No conversations from the Calendar this last week.'), 'until it was read');
  }
  finally { page.dispose(); }
}

export function run(): Promise<{ name: string; error?: string }[]> {
  return runScenarios([['keeps its frame while another month is read', keepsItsFrame], ['keeps today in sight as a month fills in', keepsTodayInSight],
    ['keeps the hour from one day to the next', keepsTheHour],
    ['stays quiet on the way back to the window', staysQuiet], ['reads other days again after a change', readsAgainAfterAChange],
    ['says what it could not read, each in its place', saysWhatItCouldNotRead]]);
}
