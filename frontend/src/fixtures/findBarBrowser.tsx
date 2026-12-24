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
import { zoomReference } from '../githubReference';
import { assert, button, changeInput, element, settle, until } from './harness';
import type { ScenarioResult } from './browserFixture';
import { openWorkListApp } from './workListApp';
import '../index.css';

const bar = () => document.querySelector<HTMLElement>('.find-bar');
const press = (key: string, init: KeyboardEventInit = {}, target: EventTarget = document.activeElement ?? document.body) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
/** Whether the middle of a control takes the click meant for it. */
const inReach = (control: Element) => { const { left, top, width, height } = control.getBoundingClientRect(); return control.contains(document.elementFromPoint(left + width / 2, top + height / 2)); };

/** Find in page stands where its buttons, and the page's own, can be pressed, and gives the keyboard back. */
export async function run(): Promise<ScenarioResult[]> {
  const app = openWorkListApp();
  const passed: ScenarioResult[] = [];
  const searched: string[] = [];
  Object.assign(app.stubs, { findInPage: async (words: string) => { searched.push(words); } });
  const open = async () => { press('f', { metaKey: true }); await until(() => bar() !== null, '⌘F opens it'); };
  const buttons = () => ['Previous match', 'Next match', 'Close find'].map(name => button(name));
  try {
    await until(() => document.querySelector('section[aria-label="Pinned"]') !== null, 'The app opens');
    app.openPin(7);
    await until(() => document.querySelector('.zoom-card.is-page .work-heading .work-fact--branches') !== null, 'A pull request fills the app');
    const row = app.pinnedRow(8);
    row.focus(); await open();
    const box = () => bar()?.getBoundingClientRect() ?? new DOMRect();
    assert(box().top === 48 && box().right === window.innerWidth - 16, `It hangs under the window's row: ${box().top}, ${window.innerWidth - box().right} from the right`);
    assert(buttons().every(inReach), 'Its own buttons take their clicks');
    // The Ask bar rests as its mark once the page's header is there.
    await until(() => [...document.querySelectorAll('.zoom-card.is-page .work-head__row button, .ask-dock button')].filter(control => control.checkVisibility()).every(inReach), 'and so do those in the row, the page’s and the Ask bar’s');
    assert(document.activeElement === element('.find-bar__input'), 'The caret is in it');
    changeInput(element<HTMLInputElement>('.find-bar__input'), 'retry'); await settle();
    press('Enter', {}, element('.find-bar__input'));
    assert(searched.join() === 'retry', 'Enter looks for the words');
    // A search moves the page's selection, which takes the keyboard from the bar.
    element('.find-bar__input').blur();
    press('Escape'); await settle();
    assert(bar() === null && document.activeElement === row, `Escape closes it, and the keyboard is back where it was: ${document.activeElement?.className}`);
    await open(); button('Close find').click(); await settle();
    assert(bar() === null && document.activeElement === row, 'So does its button');
    await open(); const other = app.pinnedRow(9); other.focus();
    press('Escape'); await settle();
    assert(bar() === null && document.activeElement === other, 'A place picked meanwhile keeps it');
    passed.push({ name: 'under the window’s row' });

    zoomReference({ kind: 'pull', repo: app.repo, number: 8, workspaceId: app.workspace.id });
    await until(() => document.querySelector('.zoom-layer .work-heading .work-fact--branches') !== null, 'A card lies on it');
    document.getAnimations().forEach(each => { if (each.effect?.getComputedTiming().iterations !== Infinity) each.finish(); }); await settle();
    await open();
    assert(buttons().every(inReach) && [...document.querySelectorAll('.zoom-layer .work-head__row button')].filter(control => control.checkVisibility()).every(inReach), 'On a card it stands under the card’s own row');
    const card = element('.zoom-layer');
    // Typing draws the bar anew, and a search takes the keyboard from it.
    changeInput(element<HTMLInputElement>('.find-bar__input'), 'mirror'); await settle(); press('Enter'); element('.find-bar__input').blur();
    press('Escape'); await settle();
    assert(bar() === null && card.dataset.kept === undefined && card.contains(document.activeElement), `Escape closes the bar and leaves the card: ${card.dataset.kept}, ${document.activeElement?.className}`);
    await open(); (card.querySelector('textarea') as HTMLTextAreaElement).focus(); press('Escape'); await settle();
    assert(bar() === null && card.dataset.kept === undefined, 'also from a box on the card');
    press('Escape'); await until(() => document.querySelector('.zoom-layer') === null, 'and the next one closes the card');
    passed.push({ name: 'on a card' });

    app.webPages.open(); await until(() => document.querySelector('.inapp-browser') !== null, 'A web page opens');
    button('Show beside the app').click(); await settle(); await settle();
    press('f', { metaKey: true }); await until(() => document.querySelector('.app-surfaces > .find-bar') !== null, 'With the focus in the app, ⌘F is the app’s');
    assert(box().right === element('.inapp-browser-overlay').getBoundingClientRect().left - 16 && buttons().every(inReach), `Beside a web page it stays on the app’s side: ${box().right}`);
    passed.push({ name: 'beside a web page' });
    return passed;
  }
  finally { app.dispose(); }
}
