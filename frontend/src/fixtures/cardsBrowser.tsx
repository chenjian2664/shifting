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
import { zoomReference } from '../githubReference';
import { assert, button, changeInput, element, settle, until } from './harness';
import type { ScenarioResult } from './browserFixture';
import { openWorkListApp } from './workListApp';
import '../index.css';

const all = () => [...document.querySelectorAll<HTMLElement>('.zoom-layer .zoom-card')];
const layerOf = (card: HTMLElement) => card.closest('.zoom-layer') as HTMLElement;
const open = () => all().filter(card => layerOf(card).dataset.kept === undefined);
const leaving = () => all().filter(card => layerOf(card).dataset.kept !== undefined);
const top = () => { const card = open().at(-1); assert(card !== undefined, 'A card is open'); return card; };
const motions = () => document.getAnimations().filter(each => each.playState !== 'finished' && each.effect?.getComputedTiming().iterations !== Infinity);
const stopAt = (milliseconds: number) => motions().forEach(each => { each.pause(); each.currentTime = milliseconds; });
const finish = async () => { motions().forEach(each => each.finish()); await settle(); await settle(); };
const escape = () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); };
const look = (part: Element, pseudo?: string) => getComputedStyle(part, pseudo);
const round = (box: DOMRect) => [box.left, box.top, box.width, box.height].map(Math.round).join(' ');
const near = (one: number, other: number) => Math.abs(one - other) <= 1.5;

/** Cards come over the page, lie on each other, fill the window and go back, and nothing of them is lost on the way. */
export async function run(): Promise<ScenarioResult[]> {
  const app = openWorkListApp();
  const passed: ScenarioResult[] = [];
  const pull = (number: number) => flushSync(() => zoomReference({ kind: 'pull', repo: app.repo, number, workspaceId: app.workspace.id }));
  const loaded = () => until(() => top().querySelector('.work-heading .work-fact--branches') !== null, 'The pull request is read');
  try {
    await until(() => document.querySelector('section[aria-label="Pinned"]') !== null, 'The app opens');
    app.openPin(9);
    await until(() => document.querySelector('.zoom-card.is-page') !== null, 'A page is under the cards');
    assert(document.querySelector('.zoom-layer') === null && motions().every(each => (each.effect as KeyframeEffect).target !== element('.zoom-card.is-page')), 'A page stands there at once');
    const from = app.pinnedRow(9);
    from.focus();

    pull(7); stopAt(0);
    const card = top(), scrim = element('.zoom-scrim', layerOf(card));
    assert(look(card).opacity === '0' && look(card).translate === '0px 12px' && look(card, '::after').opacity === '1' && look(scrim).backgroundColor === 'rgba(0, 0, 0, 0)',
      `It sets out 12 px lower, unseen, its words under a sheet: ${look(card).opacity} ${look(card).translate} ${look(card, '::after').opacity}`);
    stopAt(50);
    assert(look(card).opacity === '1' && Number(look(card, '::after').opacity) > 0.6 && look(card).translate !== 'none', 'After 50 ms it is solid, and its words come last');
    await until(() => card.contains(document.activeElement) || layerOf(card).contains(document.activeElement), 'It has the keyboard from the start');
    await finish(); await loaded();
    assert(top() === card && look(card).translate === 'none' && look(card, '::after').opacity === '0', 'What it reads comes into the same card, which does not arrive again');
    const dim = look(scrim).backgroundColor;
    assert(dim === 'rgba(0, 0, 0, 0.5)' && look(scrim, '::before').opacity === '1', `The page behind is dimmed, but for the window's row: ${dim}`);
    passed.push({ name: 'it rises into place' });

    const scroller = element('.pull-detail__body, .review-comment-scroll', card);
    const box = card.querySelector('textarea') as HTMLTextAreaElement;
    changeInput(box, 'Not sent yet'); box.focus(); box.setSelectionRange(3, 3); await settle();
    const title = element('.work-heading', card).textContent;
    escape(); await settle();
    assert(open().length === 0 && leaving()[0] === card && layerOf(card).inert && document.activeElement === from, `Escape closes it, and the keyboard is back where it was: ${document.activeElement?.className}`);
    stopAt(50);
    assert(look(card).translate === 'none' && look(card, '::after').opacity === '1' && Number(look(card).opacity) > 0.6, 'Its words go first, and it does not move');
    assert(element('.work-heading', card).checkVisibility() && element('.work-heading', card).textContent === title, 'Nothing on it changes meanwhile');
    assert(!element('.zoom-card.is-page').closest('[inert]'), 'The page under it is in use again');
    pull(7); await settle();
    assert(top() === card && leaving().length === 0 && box.isConnected && box.value === 'Not sent yet' && scroller.isConnected, 'Opened again on its way out it is the same card, with the words typed in it');
    assert(document.activeElement === box && box.selectionStart === 3, `and the caret is where it was: ${document.activeElement?.className} ${box.selectionStart}`);
    await finish();
    assert(look(card).opacity === '1' && look(card, '::after').opacity === '0' && look(scrim).backgroundColor === dim, 'It turns round and stands as before');
    escape(); await settle(); await finish();
    await until(() => all().length === 0, 'Once it has left it is gone');
    pull(7); await finish(); await loaded();
    assert(top() !== card, 'and the next one is a new card');
    assert(top().querySelector('textarea')?.value === 'Not sent yet', `which still has the words that were not sent: ${top().querySelector('textarea')?.value}`);
    passed.push({ name: 'closed and opened again' });

    const first = top();
    pull(8); await finish(); await loaded();
    const second = top();
    assert(open().length === 2 && near(second.getBoundingClientRect().top - first.getBoundingClientRect().top, 12), `A card on a card lies a step lower: ${second.getBoundingClientRect().top} on ${first.getBoundingClientRect().top}`);
    assert(look(first, '::after').opacity === '1' && layerOf(first).inert && look(element('.zoom-scrim', layerOf(second))).backgroundColor === 'rgba(0, 0, 0, 0)', 'The one under it waits in the shade, and the page is no darker');
    pull(9999); await finish();
    assert(near(top().getBoundingClientRect().top - second.getBoundingClientRect().top, 12), 'and a third one more');
    escape(); await settle(); await finish();
    await until(() => all().length === 2, 'Escape closes the top one alone');
    // Two quick ones: the first is still leaving when the second goes.
    escape(); await settle(); escape(); await settle();
    assert(open().length === 0 && leaving().length === 2, 'Two quick Escapes close both');
    await finish(); await until(() => all().length === 0, 'and both leave');
    pull(7); await finish(); escape(); pull(8); await settle();
    const [left] = leaving(), next = top();
    assert(left !== undefined && layerOf(left).compareDocumentPosition(layerOf(next)) === Node.DOCUMENT_POSITION_FOLLOWING, 'What opens while one leaves lies over it');
    assert(look(element('.zoom-scrim', layerOf(next))).transitionProperty.includes('background-color') && near(next.getBoundingClientRect().height, left.getBoundingClientRect().height), 'and is the first of its own stack');
    await finish(); await loaded();
    passed.push({ name: 'a card on a card' });

    const small = round(top().getBoundingClientRect());
    button('Enter full screen', top()).click();
    const sizing = () => top().getAnimations().find(each => each.id === 'card-size');
    const shown = () => { const { left, top: above, width, height } = top().getBoundingClientRect(), [, right, below] = /inset\(0px (-?[\d.]+)px (-?[\d.]+)px/.exec(look(top()).clipPath) ?? ['', '0', '0'];
      return round(new DOMRect(left, above, width - Number(right), height - Number(below))); };
    const at = (milliseconds: number) => { const way = sizing(); assert(way !== undefined, 'It is on its way'); way.pause(); way.currentTime = milliseconds; };
    at(0);
    assert(shown() === small, `Full screen sets out from the card's edges: ${shown()} of ${small}`);
    assert(top().classList.contains('is-full') && look(element('.zoom-scrim', layerOf(top()))).backgroundColor === dim, 'over a page that stays dimmed until it is covered');
    at(70);
    const half = shown();
    button('Exit full screen', top()).click(); at(0);
    assert(shown() === half, `Pressed again half way, it turns round from there: ${shown()} of ${half}`);
    sizing()?.finish(); await settle();
    assert(round(top().getBoundingClientRect()) === small && look(top()).clipPath === 'none', 'and is the card it was');
    button('Enter full screen', top()).click(); sizing()?.finish(); await settle();
    pull(7); await finish(); await loaded();
    assert(look(element('.zoom-scrim', layerOf(top()))).backgroundColor === dim && look(open()[0], '::after').opacity === '0', 'One in full screen is a page to the card on it, dimmed with its words');
    escape(); await settle(); await finish();
    escape(); await settle(); await finish();
    await until(() => all().length === 0, 'Escape closes one in full screen too');
    passed.push({ name: 'full screen and back' });

    pull(7); await finish();
    const press = (at: Element, detail: number) => at.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail }));
    press(element('.zoom-scrim', layerOf(top())), 1); await settle();
    assert(open().length === 0 && !press(element('.zoom-card.is-page'), 2), 'A press beside it closes it, and the second one of a double click is not for the page that was under it');
    await finish(); await until(() => all().length === 0, 'and it leaves');

    zoomReference({ kind: 'task', workspaceId: app.workspace.id, taskId: app.taskId }); await settle(); await settle();
    assert(top().ariaLabel === 'Task' && top().contains(document.activeElement) && look(top()).outlineStyle === 'none', 'A task takes the keyboard like the others');
    await finish();
    const view = document.createElement('div');
    view.dataset.nativeView = '';
    top().append(view);
    const task = top();
    escape(); await settle();
    await until(() => !task.isConnected, 'A card with an editor in it is gone at once');
    passed.push({ name: 'a task, and a view of macOS’s own' });

    await window.reduceMotion(true);
    pull(7);
    assert(look(top()).translate === 'none' && motions().some(each => (each as CSSTransition).transitionProperty === 'opacity'), 'With Reduce Motion it only fades in');
    await finish(); await loaded();
    button('Enter full screen', top()).click();
    assert(sizing() === undefined && top().getBoundingClientRect().top === 0, 'and fills the window at once');
    passed.push({ name: 'with Reduce Motion' });
    escape(); await settle(); await finish();

    app.pinnedRow(8).focus();
    app.openPin(8);
    await until(() => document.activeElement?.ariaLabel?.endsWith('#8') === true && document.activeElement.role === 'dialog', 'A page opened from a row has the keyboard');
    const place = button('Recent', element('.browser-rail__places'));
    place.focus(); place.click();
    await until(() => [...document.querySelectorAll('.pulls-page--overlay')].every(each => !each.checkVisibility()), 'A place in the column closes it');
    assert(document.activeElement === place, `and keeps the keyboard, so the next Return does not open that row again: ${document.activeElement?.className}`);
    passed.push({ name: 'left by the column' });
    return passed;
  }
  finally { app.dispose(); }
}
