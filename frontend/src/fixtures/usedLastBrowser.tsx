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
import { openWorkListApp } from './workListApp';
import { assert, element, settle, until, workRow } from './harness';
import '../index.css';

const cards = () => [...document.querySelectorAll<HTMLElement>('.zoom-card')].filter(card => card.checkVisibility());
const numberOf = (card: HTMLElement) => /#(\d+)$/.exec(card.closest('[aria-label*="#"]')?.ariaLabel ?? '')?.[1] ?? card.ariaLabel;
const key = (type: 'keydown' | 'keyup', name: string, init: KeyboardEventInit = {}) =>
  window.dispatchEvent(new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true, ...init }));
const tab = (init: KeyboardEventInit = {}) => key('keydown', 'Tab', { ctrlKey: true, ...init });
const letGo = () => key('keyup', 'Control');
const list = () => document.querySelector<HTMLElement>('dialog[aria-label="Used last"]');
const switcher = () => document.querySelector<HTMLElement>('.browser-rail__last button');
const rows = () => [...list()?.querySelectorAll('.rc-item') ?? []].map(row =>
  `${row.classList.contains('is-active') ? '> ' : ''}${row.querySelector('.rc-item__title')?.textContent} | ${row.querySelector('.rc-item__meta')?.textContent} | ${row.querySelector('.rc-item__end')?.textContent}`);

/** ⌃Tab goes through what was used last: work and web pages in one list, open while ⌃ is held. */
export async function run(): Promise<{ name: string }[]> {
  const { webPages, openPin, titles, repo, workspace, stubs, dispose } = openWorkListApp();
  Object.assign(stubs, { fetchWorkspaceIssuePreview: stubs.fetchGitHubIssuePreview });
  const passed: { name: string }[] = [];
  const look = () => [window.location.hash.slice(2), ...cards().map(card => `${card.classList.contains('is-page') ? 'page' : 'card'} ${numberOf(card)}`),
    document.querySelector('.inapp-browser') !== null && webPages.active()].filter(Boolean).join(' · ');
  const shows = async (expected: string, why: string) => {
    for (let frame = 0; frame < 120 && look() !== expected; frame++) await settle();
    await settle();
    assert(look() === expected, `${why}: expected "${expected}", got "${look()}"`);
  };
  const lists = async (expected: string[], why: string) => {
    await until(() => list() !== null, `${why}: the list shows`);
    await until(() => rows().join('\n') === expected.join('\n'), `${why}: expected\n${expected.join('\n')}\ngot\n${rows().join('\n')}`);
  };
  const here = `${titles[7]} | ${repo}·#7·Open | Here`;
  try {
    await until(() => document.querySelector('section[aria-label="Pinned"]') !== null, 'The app opens on Recent');
    assert(switcher() === null, 'With nothing used, the column has no switch button');
    openPin(7); await shows('recent · page 7', 'A pull request opens');
    assert(switcher() === null, 'and none while the only thing used is on screen');
    tab();
    await until(() => document.querySelector('.rc-palette input') !== null, 'With one thing used, ⌃Tab opens the search');
    letGo(); await settle();
    key('keydown', 'Escape'); document.querySelector('.rc-palette')?.dispatchEvent(new Event('cancel', { cancelable: true }));
    await until(() => document.querySelector('.rc-palette') === null, 'The search closes');
    await shows('recent · page 7', 'And nothing else happened');
    passed.push({ name: 'nothing to go to' });

    openPin(8); await shows('recent · page 8', 'Another opens');
    await until(() => cards()[0]?.querySelector('h1') !== null, 'and names itself');
    tab(); assert(list() === null, 'A quick press shows no list'); letGo();
    await shows('recent · page 7', 'A quick press goes to the last one used');
    assert(list() === null, 'and the list never came');
    tab(); letGo(); await shows('recent · page 8', 'and back again');
    tab(); letGo(); await shows('recent · page 7', 'and again');
    passed.push({ name: 'quick press' });

    webPages.open('docs'); await shows('recent · page 7 · docs', 'A web page opens over the app');
    webPages.pressUsedLast(1); letGo();
    await shows('recent · page 7', 'From the web page it goes to the work under it');
    tab(); letGo(); await shows('recent · page 7 · docs', 'and back to the web page');
    webPages.pressUsedLast(1); letGo(); await shows('recent · page 7', 'and to the work');
    passed.push({ name: 'web page' });

    const switches = async (name: string, expected: string, why: string) => {
      assert(switcher()?.ariaLabel === `Switch to ${name}`, `${why}: the button names ${name}, not ${switcher()?.ariaLabel}`);
      switcher()?.click(); await shows(expected, why);
    };
    webPages.open('docs'); await shows('recent · page 7 · docs', 'The web page opens again');
    switcher()?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    await until(() => document.querySelector('.slate-tip') !== null, 'It says where it leads');
    const tip = element('.slate-tip'), { left, top } = tip.getBoundingClientRect();
    assert(tip.innerText === `${titles[7]}\nUsed last · ⌃Tab`, `Pointing at it names it: ${tip.innerText}`);
    tip.style.pointerEvents = 'auto';
    assert(tip.contains(document.elementFromPoint(left + 8, top + 8)), 'and the open work list does not cover the name');
    switcher()?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    assert(document.querySelector('.slate-tip') === null, 'The name goes with the press');
    await switches(titles[7], 'recent · page 7', 'The switch button goes from the web page to the work under it');
    await switches('docs', 'recent · page 7 · docs', 'and the same button comes back');
    webPages.open('wiki'); await shows('recent · page 7 · wiki', 'Another web page opens');
    await switches('docs', 'recent · page 7 · docs', 'It goes from one web page to the other');
    await switches('wiki', 'recent · page 7 · wiki', 'and comes back');
    webPages.close('docs'); await settle();
    assert(switcher()?.ariaLabel === `Switch to ${titles[7]}`, 'A closed page gives way to what was used before it');
    webPages.open('docs'); webPages.close('wiki'); await shows('recent · page 7 · docs', 'Back on the first web page');
    await switches(titles[7], 'recent · page 7', 'and on the pull request');
    passed.push({ name: 'switch button' });

    openPin(9); await shows('recent · page 9', 'An issue opens');
    await until(() => cards()[0]?.querySelector('h1') !== null, 'and names itself');
    openPin(7); await shows('recent · page 7', 'and the pull request again');
    webPages.open('secret'); webPages.change('secret', { private: true }); await shows('recent · page 7 · secret', 'A private page opens');
    webPages.pressUsedLast(1); letGo(); await shows('recent · page 7', 'and is left');
    const secret = 'secret | example.com·Private page | now', docs = 'docs | example.com·Open page | now';
    const issue = `${titles[9]} | ${repo}·#9 | now`, other = `${titles[8]} | ${repo}·#8·Open | now`;
    tab();
    await lists([here, `> ${secret}`, issue, docs, other], 'Holding ⌃');
    tab(); await lists([here, secret, `> ${issue}`, docs, other], 'Tab moves on');
    tab({ shiftKey: true }); tab({ shiftKey: true }); await lists([`> ${here}`, secret, issue, docs, other], '⇧Tab moves back');
    tab({ shiftKey: true }); await lists([here, secret, issue, docs, `> ${other}`], 'and round to the end');
    tab({ repeat: true }); await lists([here, secret, issue, docs, `> ${other}`], 'A key held down does not run on');
    letGo(); await shows('recent · page 8', 'Letting go opens the row');
    await until(() => list() === null, 'and closes the list');
    passed.push({ name: 'the list' });

    tab(); await until(() => list() !== null, 'The list shows');
    key('keydown', 'Escape', { ctrlKey: true }); await until(() => list() === null, 'Escape closes it');
    letGo(); await shows('recent · page 8', 'and stays here');
    tab(); await until(() => list() !== null, 'The list shows again');
    window.dispatchEvent(new Event('blur')); await until(() => list() === null, 'Leaving Shifting closes it');
    letGo(); await shows('recent · page 8', 'and stays here');
    tab({ shiftKey: true }); await until(() => list() !== null, 'The list shows from its end');
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, ctrlKey: false }));
    await shows('recent · page 8 · docs', 'A ⌃ let go unheard opens the row at the next move');
    passed.push({ name: 'staying and a lost key' });

    webPages.close('docs'); webPages.close('secret'); await shows('recent · page 8', 'The web pages close');
    tab(); await until(() => list() !== null, 'The list shows');
    assert(!rows().some(row => row.includes('example.com')), `A closed page is gone from the list: ${rows().join('\n')}`);
    const row = element(`dialog[aria-label="Used last"] .rc-item:nth-of-type(${rows().findIndex(each => each.includes(titles[9])) + 1})`);
    row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, ctrlKey: true }));
    await until(() => row.classList.contains('is-active'), 'The pointer picks a row');
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ctrlKey: true }));
    await shows('recent · page 9', 'A click with ⌃ held opens it');
    letGo(); await shows('recent · page 9', 'and letting go does nothing more');
    zoomReference({ kind: 'pull', repo, number: 7, workspaceId: workspace.id }); await shows('recent · page 9 · card 7', 'A card opens over it');
    tab(); letGo(); await shows('recent · page 9', 'The page under a card was used before it');
    tab(); letGo(); await shows('recent · page 7', 'and the card comes back as a page');
    element<HTMLButtonElement>('.window-bar [aria-label="Back"]').click(); await shows('recent · page 9', 'Back undoes it');
    passed.push({ name: 'closed pages, the pointer and cards' });

    workRow('Explain the overflow check', element('section[aria-label="Working"]')).click();
    const taskName = () => cards()[0]?.querySelector('.task-bar__title')?.textContent;
    await until(() => ![undefined, 'Agent task'].includes(taskName()), 'A task opens and names itself');
    const task = taskName();
    openPin(7); await shows('recent · page 7', 'and is left for a pull request');
    tab(); await until(() => rows()[1]?.startsWith(`> ${task} | ${repo}·Task`), `A task is in the list by its name: ${task}`);
    letGo(); await until(() => taskName() === task, 'and opens again');
    passed.push({ name: 'tasks' });
    return passed;
  }
  catch (error) { return [...passed, { name: 'what was used last', error: error instanceof Error ? error.message : String(error) } as { name: string }]; }
  finally { dispose(); }
}
