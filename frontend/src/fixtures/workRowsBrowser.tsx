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
import { assert, button, element, press, settle, showPage, until, workRow } from './harness';
import type { ScenarioResult } from './browserFixture';
import type { RunningTask } from '../agents/runningTaskModel';
import { openWorkListApp } from './workListApp';
import '../index.css';

const working = () => element('section[aria-label="Working"]');
const row = (title: string) => workRow(title, working()).closest('.slate-witem-row') as HTMLElement;
const titles = (group: ParentNode = working()) => [...group.querySelectorAll('.slate-witem:not([data-leaving]) .slate-witem-text')].map(each => each.textContent).join(' | ');
const markOf = (title: string) => row(title).querySelector<HTMLElement>('.slate-wstatus')?.dataset.status;
const top = (title: string) => Math.round(row(title).getBoundingClientRect().top);
const aim = (target: Element) => target.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
const leave = (target: Element) => target.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: element('.app-content') }));

/** The work list holds its rows still under a hand, and slides them to their places once it lets go. */
export async function run(): Promise<ScenarioResult[]> {
  const app = openWorkListApp();
  const visible = showPage();
  const passed: ScenarioResult[] = [];
  const [first, second, third] = ['Explain the overflow check', 'Cache the parsed manifests', 'Split the slow test'];
  const [sample] = await app.stubs.listRunningTasks();
  let tasks = [first, second, third].map((title, index): RunningTask => ({ ...sample, id: `task-${index}`, targetId: `task-${index}`, title, startedAt: new Date(Date.now() - index * 60_000).toISOString() }));
  Object.assign(app.stubs, { listRunningTasks: async () => tasks });
  const read = async () => { window.dispatchEvent(new Event('focus')); await settle(); await settle(); };
  const end = (title: string) => {
    const now = Date.now();
    tasks = tasks.map(task => task.title === title ? { ...task, status: 'COMPLETED', endedAt: new Date(now).toISOString(), expiresAt: new Date(now + 3_600_000).toISOString() } : task);
  };
  try {
    await until(() => document.querySelector('section[aria-label="Working"]') !== null, 'Tasks run');
    await read();
    await until(() => titles() === [first, second, third].join(' | '), `Three tasks run: ${titles()}`);
    const place = top(second);
    aim(row(second)); end(first); await read();
    assert(markOf(first) === 'unseen', `The task says at once that it is done: ${markOf(first)}`);
    assert(titles() === [first, second, third].join(' | ') && top(second) === place, `but no row moves under the pointer: ${titles()}`);
    leave(row(second));
    await until(() => titles() === [second, third, first].join(' | '), 'Once the pointer has left, the rows go to their places');
    assert(row(first).closest('.slate-witem')?.getAnimations().some(each => each.id === 'list-slide') === true && top(first) < top(third) + 60, 'sliding there');
    await until(() => document.getAnimations().every(each => each.id !== 'list-slide'), 'They arrive');
    passed.push({ name: 'rows hold still under the pointer' });

    const more = button(`More actions for ${third}`), says = () => more.getAttribute('aria-expanded');
    assert(says() === 'false' && getComputedStyle(more).opacity === '0', 'A row shows its … button only under the pointer');
    press(more); await settle();
    const menu = () => document.querySelector<HTMLElement>('.work-menu:not([data-leaving])');
    assert(menu() !== null && says() === 'true' && getComputedStyle(more).opacity === '1', 'While its menu is open the button stays and says so');
    end(second); await read();
    await new Promise(done => setTimeout(done, 1_500));
    assert(titles() === [second, third, first].join(' | '), `The rows wait for as long as the menu is open: ${titles()}`);
    menu()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await settle();
    assert(menu() === null && says() === 'false', 'Escape closes it');
    await until(() => titles().startsWith(third), `Then they move: ${titles()}`);
    passed.push({ name: 'and while a menu is open' });

    // What the user does there is no surprise to them, so it applies at once.
    aim(row(first)); press(button(`More actions for ${first}`)); await settle();
    [...document.querySelectorAll<HTMLButtonElement>('.work-menu [role="menuitem"]')].find(item => item.textContent === 'Pin')?.click();
    aim(row(second)); await settle(); await settle();
    assert(titles(element('section[aria-label="Pinned"]')).includes(first) && !titles().includes(first), `A pinned row goes at once: ${titles()}`);
    passed.push({ name: 'what the user picks applies at once' });
    return passed;
  }
  finally { visible(); app.dispose(); }
}
