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
import { useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import HeatmapGrid, { formatHeatmapDate } from '../home/HeatmapGrid';
import { PullRequestStateIcon } from '../pulls/PullRequestStateIcon';
import { openTip, watchTips } from '../tips';
import type { ScenarioResult } from './browserFixture';
import { assert, button, element, runScenarios, settle, until } from './harness';
import '../index.css';

declare global {
  interface Window {
    movePointer: (x: number, y: number) => Promise<void>;
    /** Presses and lets go where the pointer is. */
    pressPointer: () => Promise<void>;
    pressKey: (keyCode: string, modifiers?: string[]) => Promise<void>;
  }
}

const wait = (milliseconds: number) => new Promise(done => setTimeout(done, milliseconds));
const tip = () => document.querySelector<HTMLElement>('.slate-tip');
const text = () => tip()?.textContent ?? null;
const titleOf = (part: Element) => part.getAttribute('title');
const pointAt = async (part: Element, inset = 6) => { const { left, top } = part.getBoundingClientRect(); await window.movePointer(left + inset, top + inset); };
const away = () => window.movePointer(450, 350);
const shows = (words: string, why: string) => until(() => text() === words, `${why}: ${text()}`);
/** Whether nothing comes in the time a tip takes, twice over. */
const quiet = async (why: string) => { await wait(900); assert(tip() === null, `${why}: ${text()}`); };

let show: (page: ReactNode) => void;
function Page() {
  const [page, setPage] = useState<ReactNode>(null);
  show = setPage;
  return <div className="app-shell" style={{ height: '100vh' }}>{page}</div>;
}
const draw = async (page: ReactNode) => { show(page); await settle(); };
const Icon = ({ label, title, ...rest }: { label: string; title: string; style?: React.CSSProperties } & React.ComponentProps<'button'>) =>
  <button type="button" aria-label={label} title={title} style={{ width: 28, height: 28, ...rest.style }} {...rest}>·</button>;
const ROW = <div style={{ padding: 20 }}><button type="button" aria-label="Start">Start</button><Icon label="Develop" title="Start development" /><Icon label="More" title="More actions (⌘K)" /><Icon label="Star" title="Star" /></div>;

const scenarios: Record<string, () => Promise<void>> = {
  async 'names an icon once the hand rests on it, and the next one at once'() {
    await draw(ROW);
    const develop = button('Develop'), more = button('More');
    await pointAt(develop);
    await wait(150);
    assert(tip() === null && titleOf(develop) === '', 'Passing over it shows nothing, and keeps the system’s own tip away');
    await shows('Start development', 'Resting on it names it');
    const box = element('.slate-tip').getBoundingClientRect(), at = develop.getBoundingClientRect();
    assert(box.top >= at.bottom && Math.abs(box.left + box.width / 2 - (at.left + at.width / 2)) < 1, `The name stands under it, around its middle: ${JSON.stringify([box, at])}`);
    assert(tip()?.classList.contains('is-next') === false && tip()?.ariaHidden === 'true', 'The first one fades in');
    await pointAt(more);
    assert(text() === 'More actions⌘K' && tip()?.classList.contains('is-next') === true, `The next one is there at once: ${text()}`);
    assert(element('.slate-tip > span').textContent === '⌘K', 'with its keys set apart');
    assert(titleOf(develop) === 'Start development' && titleOf(more) === '', 'The first has its title back');
    await away();
    assert(tip() === null && titleOf(more) === 'More actions (⌘K)', 'It goes with the hand, and the title is as it was');
    await draw(<div style={{ padding: 20 }}><Icon label="Discard" title="Discard the change(s)" /><Icon label="Blank" title=" " /></div>);
    await pointAt(button('Discard'));
    await shows('Discard the change(s)', 'Brackets without keys in them stay words');
    await pointAt(button('Blank'));
    assert(tip() === null, 'A title without words has no tip');
  },
  async 'leaves an icon that only its title names with that name'() {
    await draw(<button type="button" title="Checks" style={{ margin: 40, width: 28, height: 28 }} />);
    const checks = element<HTMLButtonElement>('.app-shell button');
    await pointAt(checks);
    await shows('Checks', 'It has a tip');
    assert(titleOf(checks) === '' && checks.ariaLabel === 'Checks', 'A screen reader finds its name while the pointer is on it');
    await away();
    assert(titleOf(checks) === 'Checks' && !checks.hasAttribute('aria-label'), 'and afterwards the part is as it was');
  },
  async 'names what the keyboard comes to'() {
    await draw(ROW);
    await wait(600);
    button('Start').focus();
    await window.pressKey('Tab');
    await shows('Start development', 'Tab names it too');
    assert(titleOf(button('Develop')) === 'Start development', 'Its title stays, as no pointer calls the system’s tip');
    await window.pressKey('Tab');
    assert(text() === 'More actions⌘K', `The next one at once: ${text()}`);
    await window.pressKey('Escape');
    assert(tip() === null, 'Any other key takes it down');
    button('Star').focus();
    await quiet('Focus that a page moves by itself names nothing');
  },
  async 'follows a title that changes and gives that one back'() {
    let star: (on: boolean) => void = () => {};
    function Star() { const [on, setOn] = useState(false); star = setOn; return <Icon label="Star" title={on ? 'Unstar (⌘D)' : 'Star (⌘D)'} style={{ margin: 40 }} />; }
    await draw(<Star />);
    await pointAt(button('Star'));
    await shows('Star⌘D', 'It has a name');
    star(true);
    await shows('Unstar⌘D', 'The tip says the new one');
    assert(titleOf(button('Star')) === '', 'and the system’s stays away');
    await away();
    assert(titleOf(button('Star')) === 'Unstar (⌘D)', 'The new title is given back');
  },
  async 'goes with a press, and not over the button’s own menu'() {
    function Menu() {
      const [open, setOpen] = useState(false);
      return <div style={{ margin: 40, position: 'relative' }}><Icon label="Sort" title="Sort by" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(true)} />
        <Icon label="Site" title="Site information" aria-expanded={open} onClick={() => {}} />
        {open && <div role="menu" style={{ position: 'absolute', top: 30, left: 0, width: 200, height: 100, background: 'white' }}>Newest</div>}</div>;
    }
    await draw(ROW);
    await pointAt(button('Develop'));
    await shows('Start development', 'It has a name');
    await window.pressPointer();
    assert(tip() === null, 'The name goes with the press');
    await pointAt(button('Develop'), 9);
    await quiet('It stays away while the hand is still there');
    assert(titleOf(button('Develop')) === '', 'and so does the system’s');
    await draw(<Menu />);
    const sort = button('Sort');
    await pointAt(sort);
    await shows('Sort by', 'It has a name');
    await window.pressPointer();
    assert(tip() === null && document.querySelector('[role="menu"]') !== null, 'The menu opens');
    await away();
    await pointAt(sort);
    await quiet('Nor does it come back over the open menu');
    await pointAt(button('Site'));
    await until(() => tip() !== null, 'The button beside it still has a name');
    assert(element('.slate-tip').getBoundingClientRect().bottom <= element('[role="menu"]').getBoundingClientRect().top, 'that stands clear of the menu');
  },
  async 'finds a place where it can be read'() {
    await draw(<>
      <Icon label="Low" title="At the foot of the window" style={{ position: 'fixed', left: 300, bottom: 4 }} />
      <Icon label="Edge" title="At the very edge of the window" style={{ position: 'fixed', right: 2, top: 60 }} />
      <div data-tips="beside" style={{ position: 'fixed', left: 4, top: 100 }}><Icon label="Home" title={'Home\nWhat waits for you'} /></div>
      <div title="A long row says its words where the hand is" style={{ position: 'fixed', left: 60, right: 60, top: 200, height: 30 }}>Row</div>
      <Icon label="Reload" title="Reload (⌘R)" style={{ position: 'fixed', left: 400, top: 2 }} />
      <div className="inapp-browser__slot" style={{ position: 'fixed', left: 380, width: 200, top: 31, height: 80 }} />
      <Icon label="Page menu" title="Page menu" style={{ position: 'fixed', left: 660, top: 35, height: 28 }} />
      <Icon label="Leave" title="Back to Pull requests (Esc). Your pages stay open." style={{ position: 'fixed', left: 700, top: 35, height: 28 }} />
      <div className="inapp-browser__slot" style={{ position: 'fixed', left: 600, width: 200, top: 69, height: 80 }} />
      <div role="menu" style={{ position: 'fixed', right: 8, top: 300, width: 160 }}><Icon label="Merge" title="Checks still run" style={{ display: 'block', width: 150 }} /><Icon label="Close" title="Close it" /></div>
    </>);
    await pointAt(button('Low'));
    await shows('At the foot of the window', 'Low');
    assert(element('.slate-tip').getBoundingClientRect().bottom <= button('Low').getBoundingClientRect().top, 'Over a part at the foot of the window');
    await pointAt(button('Edge'));
    await shows('At the very edge of the window', 'Edge');
    assert(element('.slate-tip').getBoundingClientRect().right <= window.innerWidth - 4, 'Inside the window');
    await pointAt(button('Home'));
    await shows('HomeWhat waits for you', 'Home');
    const beside = element('.slate-tip').getBoundingClientRect(), home = button('Home').getBoundingClientRect();
    assert(beside.left >= home.right && beside.top < home.bottom, 'Beside an icon of the rail');
    await window.movePointer(700, 215);
    await until(() => text()?.startsWith('A long row') === true, 'The row');
    const row = element('.slate-tip').getBoundingClientRect();
    assert(row.left < 700 && row.right > 700, `A wide part has it at the pointer: ${JSON.stringify(row)}`);
    await pointAt(button('Merge'));
    await until(() => text() === 'Checks still run', 'A menu’s choice');
    const choice = element('.slate-tip').getBoundingClientRect(), menu = element('[role="menu"]').getBoundingClientRect();
    assert(choice.right <= menu.left && choice.bottom > menu.top, 'Beside the menu, not over its next choice');
    await pointAt(button('Page menu'));
    await until(() => text() === 'Page menu', 'An icon of a floating page’s toolbar');
    assert(element('.slate-tip').getBoundingClientRect().bottom <= button('Page menu').getBoundingClientRect().top, 'Over it, since macOS draws the page above what is under it');
    await pointAt(button('Reload'));
    assert(titleOf(button('Reload')) === 'Reload (⌘R)' && tip() === null, 'Where there is no room over it either, the title is left to the system');
    await away();
    await pointAt(button('Leave'));
    await until(() => titleOf(button('Leave')) !== '', 'and given back to it where only one line of two had room');
    assert(tip() === null, 'It says both itself');
  },
  async 'names what is drawn: a pull request’s mark and a day of the contribution graph'() {
    await draw(<div title="Keep column order in the reader" style={{ margin: 40, width: 240, height: 80 }}><PullRequestStateIcon pullRequest={{ state: 'open', draft: true }} size={16} /> #12</div>);
    await pointAt(element('.agt-pr-icon'), 4);
    await shows('Draft pull request', 'The mark says its own');
    const row = element('.app-shell > div');
    assert(document.querySelector('svg title') === null && titleOf(row) === '', 'and the system says neither that nor the row it is in');
    await pointAt(row, 60);
    assert(text() === 'Keep column order in the reader', `Beside the mark it is the row’s: ${text()}`);
    await away();
    assert(titleOf(row) === 'Keep column order in the reader', 'The row has its title back');
    await draw(<div style={{ width: 300, padding: 40 }}><HeatmapGrid tone="github" total={3} weeks={[[{ date: '2026-01-04', count: 0, level: 0 }, { date: '2026-01-05', count: 1, level: 1 }]]} /></div>);
    const [first, second] = document.querySelectorAll('.home-heatmap__cell');
    await pointAt(first, 2);
    await shows(`0 contributions${formatHeatmapDate('2026-01-04')}`, 'Its squares have no title, and yet a name');
    await pointAt(second, 2);
    assert(text() === `1 contribution${formatHeatmapDate('2026-01-05')}`, `The next day is there at once: ${text()}`);
  },
  async 'goes when its part goes, and waits for the hand after a scroll'() {
    await draw(<><Icon label="Close" title="Close" style={{ margin: 40 }} /></>);
    await pointAt(button('Close'));
    await shows('Close', 'It has a name');
    await draw(null);
    await until(() => tip() === null, 'The name goes with its part');
    await window.movePointer(100, 120);
    await draw(<div className="list" style={{ position: 'fixed', left: 60, top: 60, width: 200, height: 120, overflow: 'auto' }}>
      {Array.from({ length: 30 }, (_, index) => <Icon key={index} label={`Row ${index}`} title={`Row ${index}`} style={{ display: 'block', width: 180, height: 40 }} />)}</div>);
    await window.movePointer(101, 121);
    await until(() => tip() !== null, 'A row has a name');
    element('.list').dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
    element('.list').scrollTop = 200;
    await quiet('A row that comes under a still hand names nothing');
    await window.movePointer(103, 123);
    await until(() => tip() !== null, 'until the hand moves');
  },
  async 'opens by itself for a while'() {
    await draw(ROW);
    openTip(button('Develop'), 700);
    assert(text() === 'Start development', 'It is there without a hand');
    await window.pressKey('A');
    await window.movePointer(500, 400);
    assert(text() === 'Start development', 'and stays through what the user does elsewhere');
    await wait(900);
    assert(tip() === null, 'until its time is over');
  },
};

/** What a tip promises: when it comes, where it stands, and that the title it came from is as it was. */
export async function run(): Promise<ScenarioResult[]> {
  const host = document.createElement('div');
  document.body.append(host);
  createRoot(host).render(<Page />);
  const stop = watchTips();
  await until(() => document.querySelector('.app-shell') !== null, 'The page is drawn');
  const results = await runScenarios(Object.entries(scenarios), async () => { show(null); await away(); await wait(600); });
  stop();
  return results;
}
