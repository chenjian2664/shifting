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
import { assert, button, changeInput, element, settle, showPage, until } from './harness';
import type { ScenarioResult } from './browserFixture';
import { openWorkListApp } from './workListApp';
import type { RecentFilterQuery } from '../types';
import '../index.css';

declare global {
  interface Window { reduceMotion: (on: boolean) => Promise<void> }
}

const shell = () => element('.browser-workspace');
const list = () => element('.app-sidebar');
const toggle = () => element<HTMLButtonElement>('.work-toggle');
const edge = () => element('[aria-label="Resize the work list"]');
const left = (part: Element) => Math.round(part.getBoundingClientRect().left);
const right = (part: Element) => Math.round(part.getBoundingClientRect().right);
/** What is on its way, but the marks that turn as long as work runs. */
const motions = () => document.getAnimations().filter(each => each.playState !== 'finished' && each.effect?.getComputedTiming().iterations !== Infinity);
/** What the slide moves; the rest is up to the style sheets. */
const sliding = () => motions().filter(each => each.constructor === Animation);
/** Stops the slide after so many milliseconds. */
const stopAt = async (milliseconds: number) => { await settle(); motions().forEach(each => { each.pause(); each.currentTime = milliseconds; }); };
const finish = async () => { await settle(); motions().forEach(each => each.finish()); await settle(); await settle(); };
const atRest = () => shell().dataset.sliding === undefined && motions().length === 0;
const press = (key: string, target: EventTarget = window, init: KeyboardEventInit = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
const point = (type: string, clientX: number) => flushSync(() => edge().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY: 300 })));
const saved = () => window.localStorage.getItem('shifting.work-list-width');

/** The work list slides away and comes back as it was, and its edge gives it any width or none. */
export async function run(): Promise<ScenarioResult[]> {
  const app = openWorkListApp();
  const visible = showPage();
  const passed: ScenarioResult[] = [];
  let reads = 0;
  const { fetchRecent } = app.stubs;
  Object.assign(app.stubs, { fetchRecent: async (query: RecentFilterQuery) => { reads++; return fetchRecent(query); } });
  const readAgain = async () => { window.dispatchEvent(new Event('focus')); await settle(); };
  try {
    await until(() => document.querySelector('section[aria-label="Pinned"]') !== null && document.querySelector('section[aria-label="Working"]') !== null, 'The list is read');
    window.location.hash = '#/calendar'; await settle(); await settle();
    const tools = () => [...document.querySelectorAll('.cal-top button')].filter(each => each.checkVisibility()).at(-1) as HTMLElement;
    await until(() => document.querySelector('.cal-top button') !== null, 'The Calendar opens');
    const first = () => element('.cal-top button'), before = left(first()), end = right(tools()), width = Math.round(list().getBoundingClientRect().width);
    assert(width === 360 && right(list()) === left(element('.app-content')), `The list has its usual width: ${width}`);

    toggle().click(); await stopAt(0);
    assert(Math.abs(left(first()) - before) <= 1 && Math.abs(right(tools()) - end) <= 1 && left(list()) === 40, `The page sets out from where it was: ${left(first())} of ${before}`);
    const month = () => element('.cal-sources');
    assert(getComputedStyle(month()).opacity === '0' && left(month()) === left(element('.app-content')), `What the room brings in waits where the hours still stand: ${getComputedStyle(month()).opacity}`);
    assert(!element('.app-content').inert && list().closest('[inert]') !== null, 'and takes keys and clicks at once, which the list no longer does');
    press('/'); await settle();
    assert(document.querySelector('[aria-label="Filter work"]') === null, 'A list on its way out hears no keys');
    await stopAt(60);
    const half = left(first());
    assert(half < before - 20 && left(list()) < 0 && Math.abs(right(tools()) - end) <= 1, `Half way, the left of the page went along and the right stayed: ${half}, ${left(list())}, ${right(tools())}`);
    await finish();
    assert(atRest() && !list().checkVisibility() && left(element('.app-content')) === 40 && left(first()) < half && getComputedStyle(month()).opacity === '1', 'Then the page has all the room');
    const quiet = reads;
    await readAgain(); press('/'); await settle();
    assert(reads === quiet && document.querySelector('[aria-label="Filter work"]') === null, `Hidden, it reads nothing and hears nothing: ${reads - quiet} reads`);
    toggle().click(); await stopAt(0);
    assert(right(list()) <= 40 && left(first()) < half && list().closest('[inert]') === null, 'It comes from outside the window, and the page waits for it');
    await finish();
    assert(atRest() && right(list()) === 400 && Math.abs(left(first()) - before) <= 1 && reads > quiet, 'and all is as it was, and read again');
    passed.push({ name: 'slides away and back' });

    // Scrolled, filtered and folded, it is hidden for a while, for Settings and for a restart.
    const place = () => element('.slate-wnav-body');
    place().style.maxHeight = '120px'; place().scrollTop = 40;
    toggle().click(); await finish(); toggle().click(); await finish();
    assert(place().scrollTop === 40, `It comes back at the place it was scrolled to: ${place().scrollTop}`);
    window.location.hash = '#/settings/app/general'; await settle(); await settle();
    window.location.hash = '#/calendar'; await settle(); await settle();
    assert(place().scrollTop === 40, `also from Settings: ${place().scrollTop}`);
    place().style.maxHeight = '';
    button('Filter work (/)', list()).click(); await settle();
    changeInput(element<HTMLInputElement>('[aria-label="Filter work"]'), 'retry'); await settle();
    const fold = () => element<HTMLButtonElement>('section[aria-label="Working"] .slate-wnav-ghead');
    fold().click(); await finish();
    const rows = () => [...list().querySelectorAll('.slate-witem:not([data-leaving]) .slate-witem-text')].map(each => each.textContent).join(' | ');
    const shown = rows();
    assert(shown === app.titles[8], `Only the pinned pull request about it is left: ${shown}`);
    const asBefore = (when: string) => {
      const input = element<HTMLInputElement>('[aria-label="Filter work"]');
      assert(input.value === 'retry' && rows() === shown && fold().ariaExpanded === 'false', `${when} it has its filter, folds and rows: ${input.value}, ${rows()}`);
      assert(document.activeElement !== input, `${when} the filter does not take the keyboard`);
    };
    toggle().click(); await finish(); toggle().click();
    asBefore('Back at once');
    await finish();
    window.location.hash = '#/settings/app/general'; await settle(); await settle();
    assert(!list().querySelector('.work-list')?.checkVisibility() && list().querySelector('[aria-label="Settings navigation"]') !== null, 'Settings has its own list there');
    press('/'); await settle();
    window.location.hash = '#/calendar'; await settle(); await settle();
    asBefore('Behind Settings');
    assert(window.localStorage.getItem('shifting.work-nav-folds') === '["sec:working"]', 'Its folds outlast a restart');
    fold().click(); button('Close filter', list()).click(); await finish();
    passed.push({ name: 'as it was' });

    toggle().click(); await stopAt(60);
    const way = left(list()), page = left(first());
    toggle().click(); await stopAt(0);
    assert(Math.abs(left(list()) - way) <= 1 && Math.abs(left(first()) - page) <= 1, `Pressed again half way, it turns round from there: ${left(list())} of ${way}, ${left(first())} of ${page}`);
    await finish();
    assert(atRest() && left(list()) === 40 && Math.abs(left(first()) - before) <= 1, 'and ends where it was');
    for (let times = 0; times < 5; times++) toggle().click();
    await finish();
    assert(atRest() && !list().checkVisibility() && toggle().ariaExpanded === 'false', 'Five quick presses leave it hidden');
    toggle().click(); await finish();
    passed.push({ name: 'turned round half way' });

    edge().focus();
    press('ArrowRight', edge()); await settle();
    assert(Math.round(list().getBoundingClientRect().width) === 370 && saved() === '370' && left(element('.app-content')) === 410, 'The arrow keys move its edge');
    press('ArrowLeft', edge()); press('ArrowLeft', edge()); await settle();
    point('pointerdown', 400); point('pointermove', 460);
    assert(right(list()) >= 450 && sliding().length === 0, `The edge is under the pointer at once: ${right(list())}`);
    point('pointermove', 900);
    assert(Math.round(list().getBoundingClientRect().width) === 520, 'It stops where the list would take too much');
    point('pointermove', 330); point('pointerup', 330); await settle();
    const own = Math.round(list().getBoundingClientRect().width);
    assert(own < 340 && saved() === String(own), `The width is kept: ${own}, ${saved()}`);
    point('pointerdown', left(list()) + own); point('pointermove', 250);
    assert(Math.round(list().getBoundingClientRect().width) === 240, 'Pulled a little further it stays, at its smallest');
    point('pointermove', 90);
    assert(toggle().ariaExpanded === 'false', 'Pulled far to the left, the list goes away');
    await finish();
    point('pointermove', 300);
    assert(toggle().ariaExpanded === 'true', 'and the same press brings it back');
    await finish();
    point('pointermove', 90); await finish(); point('pointerup', 90); await settle();
    assert(toggle().ariaExpanded === 'false' && getComputedStyle(edge()).visibility === 'hidden' && saved() === String(own), 'Let go there, it stays away and keeps the width it had');
    toggle().click(); await finish();
    assert(Math.round(list().getBoundingClientRect().width) === own, 'which it comes back with');
    edge().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await settle();
    assert(Math.round(list().getBoundingClientRect().width) === 360 && saved() === '360', 'A double click gives it its usual width');
    window.location.hash = '#/settings/app/general'; await settle(); await settle();
    press('ArrowRight', edge()); await settle();
    assert(Math.round(list().getBoundingClientRect().width) === 370 && left(element('.app-content')) === 370, 'Settings has the same edge');
    toggle().click(); await finish();
    assert(!list().checkVisibility(), 'and hides its list the same way');
    window.location.hash = '#/calendar'; await settle(); await settle();
    assert(list().checkVisibility() && toggle().ariaExpanded === 'true', 'which leaves the work list alone');
    edge().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await settle();
    passed.push({ name: 'its edge' });

    // With a wide list its details have no room, so the pull request is laid out anew, and is narrower while it is still on its way.
    app.openPin(7); await until(() => document.querySelector('.zoom-card.is-page .work-heading .work-fact--branches') !== null, 'A pull request lies over the Calendar');
    point('pointerdown', 400); point('pointermove', 900); point('pointerup', 900); await settle();
    const card = element('.zoom-card.is-page'), more = button('More', card), stood = left(more);
    toggle().click(); await finish();
    assert(left(more) === stood, 'Its header ends at the window’s right edge, with the list and without');
    toggle().click(); await stopAt(0);
    const sheet = Number.parseFloat(/(-?[\d.]+)px/.exec(getComputedStyle(card).boxShadow)?.[1] ?? '0');
    assert(right(card) < window.innerWidth - 300 && right(card) + sheet >= window.innerWidth, `Where it does not reach yet its sheet does, so nothing of the page under it shows: ${right(card)} and ${sheet} of ${window.innerWidth}`);
    const { x, y, width: wide, height } = more.getBoundingClientRect();
    assert(left(more) === stood && more.contains(document.elementFromPoint(x + wide / 2, y + height / 2)), `and what stood on its right is still there: ${left(more)} of ${stood}`);
    await finish();
    await until(() => atRest() && getComputedStyle(card).boxShadow === 'none' && getComputedStyle(card).overflow === 'hidden', 'Once it is there it is a page like any other');
    edge().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); button('Back').click(); await settle(); await settle();
    passed.push({ name: 'over another page' });

    // A web page is drawn by macOS, which moves it at once or not at all.
    app.webPages.open(); await settle();
    toggle().click();
    assert(sliding().length === 0 && shell().dataset.sliding === undefined && left(element('.inapp-browser')) === 40, 'A web page over the app takes the room at once');
    await finish(); toggle().click(); await finish();
    button('Show beside the app').click(); await stopAt(60);
    const divider = left(element('.inapp-browser'));
    assert(left(list()) < 40 && right(list()) > 40 && left(element('.app-content')) === 40 && divider > 500, `Put beside the app, it is there at once, and the list slides off the page that takes its room: ${left(list())}`);
    assert(Number(getComputedStyle(list()).zIndex) > 0, 'over that page');
    await finish();
    assert(!list().checkVisibility() && left(element('.inapp-browser')) === divider, 'In a window this wide there is no room for all three');
    const pills = Object.assign(document.createElement('div'), { className: 'task-pills', textContent: '2' });
    element('.ask-dock').append(pills);
    assert(getComputedStyle(element('.cal-top')).paddingRight === '24px', `and the Assistant, out of sight, takes none: ${getComputedStyle(element('.cal-top')).paddingRight}`);
    pills.remove();
    button('Show over the app').click(); await stopAt(60);
    assert(left(list()) < 40 && left(element('.inapp-browser')) === 400, 'Back over the app, it leaves the list the room it comes back into');
    await finish();
    assert(right(list()) === 400, 'and the list is there again');
    button('Show beside the app').click(); await finish();
    toggle().click();
    assert(right(list()) === 400 && sliding().length === 0 && left(element('.inapp-browser')) > divider, 'Its button brings it back all the same, at once where the web page has to make room');
    button('Show over the app').click(); await settle(); button('Show beside the app').click(); await finish();
    assert(right(list()) === 400, 'and then it never leaves by itself again');
    const beside = left(element('.inapp-browser'));
    toggle().click(); await stopAt(60);
    assert(shell().dataset.sliding !== undefined && left(element('.inapp-browser')) === beside, 'Beside the app the page stays where it is while the list slides');
    await finish(); toggle().click(); await finish();
    app.webPages.close(); await settle();
    passed.push({ name: 'beside a web page' });

    await window.reduceMotion(true);
    toggle().click();
    assert(sliding().length === 0 && !list().checkVisibility() && left(element('.app-content')) === 40, 'With Reduce Motion it is gone at once');
    toggle().click();
    assert(list().checkVisibility() && left(list()) === 40, 'and there at once');
    passed.push({ name: 'with Reduce Motion' });
    return passed;
  }
  finally { visible(); app.dispose(); }
}
