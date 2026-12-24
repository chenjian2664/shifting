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
import { useListMotion, useStillRows } from '@shifting/ui/lists';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { assert, element, settle, until } from './harness';
import { createFixtureRoot } from './reactFixture';
import type { ScenarioResult } from './browserFixture';
import '../index.css';

type Item = { key: string; says: string };
type Shown = { groups: { id: string; items: Item[] }[]; view?: string; hold?: boolean; /** A row that stands first, in an element of its own. */ lead?: string; /** Something else in the list's place. */ away?: boolean; room?: number };

/** Groups written as `'mine: 1 2 3'`, and what a row says as `2=merged`. */
const groups = (...lines: string[]): Shown['groups'] => lines.map(line => {
  const [id, rows] = line.split(': ');
  return { id, items: rows.split(' ').filter(row => row !== '').map(row => { const [key, says = key] = row.split('='); return { key, says }; }) };
});

let show: (next: Shown) => void = () => {};

/** Rows of 40 px under headings of 20 px that stick, in a list that scrolls when it has no room for them, in a box as tall as what is in it. */
function List({ start }: { start: Shown }) {
  const [{ groups, view, hold, lead, away, room = 400 }, set] = useState(start);
  show = next => flushSync(() => set(next));
  const list = useRef<HTMLDivElement>(null);
  const still = useStillRows(list, groups, { keyOf: item => item.key, view, hold });
  useListMotion(list, view);
  return <div id="box">{away !== true && <div ref={list} id="list" style={{ position: 'relative', maxHeight: room, overflow: 'auto' }}>
    {groups.length === 0 && <p>Nothing here right now.</p>}
    {lead !== undefined && <div data-row={lead} style={{ height: 40 }}>{lead}</div>}{still.map(({ id, items }) => <section key={id}>
      <button data-row={id} style={{ display: 'block', position: 'sticky', zIndex: 3, top: 0, height: 20, margin: 0, padding: 0 }}>{id}</button>
      {items.map(({ key, says }) => <div key={key} data-row={key} style={{ position: 'relative', height: 40 }}>{says}</div>)}
    </section>)}</div>}</div>;
}

const row = (key: string) => element(`[data-row="${key}"]`);
const gone = (key: string) => document.querySelector<HTMLElement>(`[data-leaving="${key}"]`);
const list = () => element('#list');
/** Where a row is seen, from the top of the list. */
const at = (key: string) => Math.round(row(key).getBoundingClientRect().top - list().getBoundingClientRect().top);
const order = () => [...document.querySelectorAll<HTMLElement>('[data-row]')].map(each => each.dataset.row).join(' ');
const moving = () => [...document.querySelectorAll('[data-row]')].filter(each => each.getAnimations().length > 0).map(each => (each as HTMLElement).dataset.row).join(' ');
const motions = () => element('#box').parentElement?.getAnimations({ subtree: true }) ?? [];
/** Stops everything on its way after so many milliseconds. */
const stopAt = (milliseconds: number) => motions().forEach(each => { each.pause(); each.currentTime = milliseconds; });
const finish = async () => { motions().forEach(each => each.finish()); await settle(); };
const same = (one: number, other: number) => Math.abs(one - other) <= 1;

/** Lists that change while somebody looks at them, where only a window shows it. */
export async function run(): Promise<ScenarioResult[]> {
  const passed: ScenarioResult[] = [];
  const begin = (start: Shown) => { const view = createFixtureRoot(); flushSync(() => view.root.render(<List start={start} />)); return view.dispose; };

  let end = begin({ groups: groups('mine: 1 2 3 4 5 6') });
  assert(motions().length === 0, 'The first rows stand at once');
  show({ groups: groups('mine: 2 3 4 5 1 6') });
  assert(at('1') === 20 && at('2') === 60 && at('5') === 180, `Rows set out from where they were: ${at('1')} ${at('2')} ${at('5')}`);
  assert(getComputedStyle(row('1')).zIndex === '2' && getComputedStyle(row('2')).zIndex === '1', 'The one that passes four others goes over them');
  assert(moving() === '2 3 4 5 1' && motions().every(each => each.effect?.getComputedTiming().duration === 180), `What stays where it is does not move: ${moving()}`);
  await finish();
  assert(order() === 'mine 2 3 4 5 1 6' && at('1') === 180 && row('1').getAttribute('style') === 'position: relative; height: 40px;', 'and they end in their places, with nothing left on them');
  passed.push({ name: 'rows slide to their places' });

  show({ groups: groups('mine: 7 2 3 5 1 6') });
  assert(getComputedStyle(row('7')).opacity === '0' && at('7') === 20, 'A new row fades in where it belongs');
  const left = gone('4');
  assert(left !== null && left.inert && same(left.getBoundingClientRect().top - list().getBoundingClientRect().top, 100), 'and one that is gone fades where it was');
  assert(getComputedStyle(left).zIndex === 'auto' && at('5') === 140, 'under those that close up over it');
  await finish();
  assert(gone('4') === null && at('5') === 140 && getComputedStyle(row('7')).opacity === '1', 'Then it is off the page');
  show({ groups: groups('mine: 7 2 3 5 1 6=merged') });
  assert(motions().length === 0 && row('6').textContent === 'merged', 'New words move nothing');
  passed.push({ name: 'one comes and one goes' });

  show({ groups: groups('mine: 2 3 5 1 6 7') });
  stopAt(60);
  const half = at('7'), other = at('3');
  assert(half > 20 && half < 220, `Half way down: ${half}`);
  show({ groups: groups('mine: 7 2 3 5 1 6') });
  assert(same(at('7'), half) && same(at('3'), other), `Turned round, rows go back from where they are: ${at('7')} of ${half}`);
  stopAt(60);
  const [way] = row('7').getAnimations(), there = at('7');
  show({ groups: groups('mine: 7 2 3 5 1 6 8') });
  assert(row('7').getAnimations()[0] === way && way.currentTime === 60 && at('7') === there, 'A slide to a place that has not changed goes on');
  await finish();
  passed.push({ name: 'turned round half way' });
  end();

  end = begin({ groups: groups('mine: 1 2 3', 'theirs: 4 5') });
  const was = row('2');
  show({ groups: groups('mine: 1 3', 'theirs: 4 2 5') });
  assert(row('2') !== was && at('2') === 60 && getComputedStyle(row('2')).zIndex === '2', 'A row goes from one group to another, over what is between them');
  assert(at('theirs') === 140 && moving() === '3 theirs 4 2', `and the heading in between closes up with its rows: ${moving()}`);
  await finish();
  show({ groups: groups('theirs: 4 2 5') });
  assert(gone('mine') !== null && gone('1') !== null && gone('3') !== null && at('theirs') === 100, 'A group that is gone fades with its rows');
  await finish();
  assert(at('theirs') === 0 && document.querySelectorAll('[data-row]').length === 4, 'and the next takes its place');
  passed.push({ name: 'in groups' });

  show({ groups: groups('theirs: 5 4 2') });
  show({ groups: groups('theirs: 2 5'), view: 'mine' });
  assert(motions().length === 0 && order() === 'theirs 2 5' && at('5') === 60 && gone('4') === null, 'Another view stands at once, and ends what was on its way');
  show({ groups: groups('theirs: 5'), view: 'mine', lead: '2' });
  const lead = row('2');
  await finish();
  show({ groups: groups('theirs: '), view: 'mine', lead: '5' });
  assert(row('5') === lead && lead.isConnected && gone('2') === null && at('5') === 60, 'A row whose element now stands for another one is left to the page');
  await finish();
  const many = [...Array(30).keys()].map(each => `n${each}`).join(' ');
  show({ groups: groups(`theirs: 2 5 ${many}`), view: 'mine' });
  assert(motions().length === 0, 'So does a whole new list');
  show({ groups: groups('theirs: 2'), view: 'mine' });
  show({ groups: [], view: 'mine' });
  assert(document.querySelector('[data-leaving]') === null, 'and what the page says for an empty one');
  passed.push({ name: 'another view' });
  end();

  end = begin({ groups: groups('mine: 1 2 3 4') });
  const height = () => Math.round(element('#box').getBoundingClientRect().height);
  const bar = () => list().offsetWidth - list().clientWidth;
  show({ groups: groups('mine: 1 3 4') });
  assert(height() === 180, `The list and the box around it set out from where they were: ${height()}`);
  stopAt(60);
  const closing = height();
  show({ groups: groups('mine: 1') });
  assert(closing > 140 && closing < 180 && same(height(), closing), `go on from where they are when more goes: ${height()} of ${closing}`);
  motions().forEach(each => { if (each.effect instanceof KeyframeEffect && each.effect.target === list()) { each.pause(); each.currentTime = 170; } });
  assert(gone('4') !== null && height() < 70 && bar() === 0, 'without a scroll bar for the rows that still fade below');
  await finish();
  assert(height() === 60, 'and end as tall as what is in them');
  passed.push({ name: 'the box around closes up' });
  end();

  end = begin({ groups: groups('mine: 1 2 3 4') });
  const measure = Element.prototype.getBoundingClientRect;
  let looks = 0;
  await new Promise<void>(done => requestAnimationFrame(() => {
    Element.prototype.getBoundingClientRect = function () { looks++; return measure.call(this); };
    for (const says of ['open', 'approved', 'merged']) show({ groups: groups(`mine: 1 2 3 4=${says}`) });
    Element.prototype.getBoundingClientRect = measure;
    done();
  }));
  assert(looks === 6 && row('4').textContent === 'merged', `The list and its five rows are measured once in a frame that moves none of them: ${looks}`);
  passed.push({ name: 'drawn again with the same rows' });
  end();

  const long = [...Array(40).keys()].map(String);
  end = begin({ groups: groups(`mine: ${long.join(' ')}`) });
  list().scrollTop = 220; await settle();
  assert(at('5') === 0 && at('mine') === 0, 'Row 5 is the first in view, under the heading');
  const seen = () => ['6', '7', '9'].map(at).join(' ');
  const first = seen();
  show({ groups: groups(`mine: new ${long.filter(each => each !== '1' && each !== '2').join(' ')}`) });
  assert(seen() === first && moving() === 'new', `What changes above what a scrolled list shows moves none of it: ${seen()} of ${first}, ${moving()}`);
  show({ groups: groups(`mine: 8 new ${long.filter(each => !['1', '2', '8'].includes(each)).join(' ')}`) });
  assert(same(at('8'), 120) && at('6') === 40 && at('7') === 80 && same(at('9'), 160), 'Nor does a row in view that goes to the top, which the browser would follow');
  assert(getComputedStyle(row('8')).zIndex === '2', 'It goes over the others');
  row('8').getAnimations().forEach(each => { each.pause(); each.currentTime = 179.9; });
  assert(same(at('8'), -40), `and just over the edge: ${at('8')}`);
  await finish();
  assert(at('6') === 40 && at('9') === 120, 'where those below close up');
  show({ groups: groups(`mine: 8 new ${long.filter(each => !['1', '2', '8', '20'].includes(each)).join(' ')}`), room: 300 });
  await settle();
  assert(at('6') === 40 && list().offsetHeight === 300, `It keeps its place with less room as well: ${at('6')}`);
  passed.push({ name: 'a scrolled list' });
  end();

  end = begin({ groups: groups('mine: 1 2 3', 'theirs: 4') });
  const hand = (type: string, target: Element) => target.dispatchEvent(type === 'keydown' ? new KeyboardEvent(type, { key: 'ArrowDown', bubbles: true }) : new PointerEvent(type, { bubbles: true }));
  const next = { groups: groups('mine: 5 3 1=merged', 'theirs: 2') };
  hand('pointermove', row('1'));
  let began = performance.now();
  show(next);
  assert(order() === 'mine 1 2 3 theirs 4' && row('1').textContent === 'merged' && motions().length === 0, `Under a hand rows keep their places and groups, and say what is new: ${order()}`);
  await until(() => order() === 'mine 5 3 1 theirs 2', 'Once it has rested they move');
  assert(performance.now() - began > 1_150, `after a moment: ${performance.now() - began}`);
  await finish();

  hand('pointermove', row('1'));
  show({ groups: groups('mine: 1 3 5', 'theirs: 2') });
  row('1').dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: null })); began = performance.now();
  assert(order() === 'mine 5 3 1 theirs 2', 'Just after it has left as well');
  await until(() => order() === 'mine 1 3 5 theirs 2', 'and then they move');
  assert(performance.now() - began > 250 && performance.now() - began < 1_100, `sooner than when it only rests: ${performance.now() - began}`);
  await finish();
  passed.push({ name: 'rows hold still under the pointer' });

  element<HTMLButtonElement>('[data-row="mine"]').focus();
  show({ groups: groups('mine: 3 1 5', 'theirs: 2') });
  assert(order() === 'mine 3 1 5 theirs 2', 'The keyboard being there holds nothing');
  await finish();
  hand('keydown', row('mine'));
  show(next);
  assert(order() === 'mine 3 1 5 theirs 2', 'but a key pressed there does');
  show({ ...next, view: 'mine' });
  assert(order() === 'mine 5 3 1 theirs 2' && motions().length === 0, 'What the user asked to see applies at once');
  show({ groups: groups('mine: 1'), view: 'mine', hold: false });
  assert(order() === 'mine 1', 'and so does what they changed there');
  await finish();
  show({ groups: groups('mine: 2 1'), view: 'mine', hold: true });
  assert(order() === 'mine 1', 'A menu holds the rows without a hand');
  show({ groups: groups('mine: 2 1'), view: 'mine' });
  await until(() => order() === 'mine 2 1', 'until it closes');
  passed.push({ name: 'with the keyboard, and what the user changes' });

  await finish();
  show({ groups: [], away: true });
  show({ groups: groups('mine: 1 2'), view: 'mine' });
  hand('pointermove', row('1'));
  show({ groups: groups('mine: 2 1'), view: 'mine' });
  assert(order() === 'mine 1 2', 'A list that was away holds its rows as before');
  passed.push({ name: 'a list that comes back' });
  end();
  return passed;
}

/** With Reduce Motion nothing slides: a new row fades in, and all else is where it belongs at once. */
export async function runReduced(): Promise<ScenarioResult[]> {
  const view = createFixtureRoot();
  flushSync(() => view.root.render(<List start={{ groups: groups('mine: 1 2 3 4') }} />));
  show({ groups: groups('mine: 5 4 1 3') });
  assert(order() === 'mine 5 4 1 3' && at('4') === 60 && at('1') === 100 && gone('2') === null, `Every row is where it belongs: ${at('4')} ${at('1')}`);
  assert(moving() === '5' && getComputedStyle(row('5')).opacity === '0' && motions().length === 1, `and only the new one fades in: ${moving()}`);
  view.dispose();
  return [{ name: 'with Reduce Motion' }];
}
