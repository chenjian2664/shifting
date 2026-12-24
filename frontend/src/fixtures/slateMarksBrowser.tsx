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
import { Button, Loading, RefreshButton, RefreshMark, WaitMark, WaitSeconds, type WaitPhase } from '@shifting/ui/slate';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { assert, button, element, settle, until } from './harness';
import { createFixtureRoot } from './reactFixture';
import type { ScenarioResult } from './browserFixture';
import '../index.css';

const wait = (milliseconds: number) => new Promise(done => setTimeout(done, milliseconds));
const DRAWING = { held: '.slate-wait-mark__ring', running: '.slate-spinner svg', done: '.lucide-check' };

function Marks({ since, ms, phase }: { since: number; ms: number; phase: WaitPhase }) {
  return <>
    <p id="words"><WaitMark phase={phase} since={since} ms={ms} /> Merges in <WaitSeconds since={since} ms={ms} /></p>
    <Button id="undo" size="sm" variant="outline"><WaitMark phase={phase} since={since} ms={ms} />Undo</Button>
  </>;
}

/** The marks of an action that waits and of a refresh, where only a window shows them. */
export async function run(): Promise<ScenarioResult[]> {
  const passed: ScenarioResult[] = [];
  const view = createFixtureRoot();
  const draw = (phase: WaitPhase, since: number, ms: number) => flushSync(() => view.root.render(<Marks {...{ phase, since, ms }} />));

  const since = Date.now() - 2_000;
  draw('held', since, 5_000); await settle();
  const gone = () => Number(getComputedStyle(element('#undo .slate-wait-mark__ring > circle:last-child')).strokeDashoffset.replace('px', ''));
  const now = () => (Date.now() - since) / 5_000;
  assert(Math.abs(gone() - now()) < 0.05, `A ring drawn late starts where the wait is by now: ${gone()} of ${now()}`);
  await wait(600);
  // As the toasts go into a dialog that opens.
  document.body.append(view.host); await settle();
  assert(Math.abs(gone() - now()) < 0.05, `and does not start over in another place of the page: ${gone()} of ${now()}`);
  for (const phase of ['held', 'running', 'done'] as const) {
    draw(phase, since, 5_000); await settle();
    for (const place of ['#words', '#undo']) {
      const { width, height } = element(`${place} ${DRAWING[phase]}`).getBoundingClientRect(), box = element(`${place} .slate-wait-mark`).getBoundingClientRect();
      // A drawing that turns is measured by its corners.
      const size = phase === 'running' ? (element(`${place} .slate-spinner`).getBoundingClientRect().width) : Math.max(width, height);
      assert(Math.round(size) === 14 && box.width === 14 && box.height === 14, `Its ${phase} drawing is 14 px in ${place}: ${size} in ${box.width}`);
    }
  }
  passed.push({ name: 'a wait and what became of it' });

  const began = Date.now(), seconds = () => element('.slate-wait-seconds').textContent;
  draw('held', began, 1_500); await settle();
  assert(seconds() === '2s', 'A wait of a second and a half says two');
  await until(() => seconds() === '1s', 'Then one');
  assert(Math.abs(Date.now() - began - 500) < 200, `as soon as one is left: ${Date.now() - began}`);
  await wait(1_200);
  assert(seconds() === '1s', 'and never less, for what comes next says itself');
  passed.push({ name: 'the seconds left' });

  let answer = Promise.withResolvers<unknown>(), asked = 0;
  flushSync(() => view.root.render(<RefreshButton aria-label="Refresh" title="Refresh usage" onRefresh={() => { asked++; return answer.promise; }} />));
  const refresh = button('Refresh'), shows = (icon: string) => refresh.querySelector(`.lucide-${icon}`) !== null, turns = () => refresh.querySelector('.slate-refresh.is-turns') !== null, tip = () => refresh.title;
  assert(shows('refresh-cw') && !turns(), 'A refresh button shows its icon');
  refresh.focus(); refresh.click(); await settle(); refresh.click(); await settle();
  assert(turns() && asked === 1 && refresh.ariaDisabled === 'true' && document.activeElement === refresh && getComputedStyle(refresh).opacity === '1',
    'Pressed, it turns, takes no second press, and keeps its strength and the focus');
  const pressed = performance.now();
  answer.resolve(null); await wait(200);
  assert(turns() && refresh.ariaDisabled === null, 'A quick answer lets it end its turn, and it can be pressed again');
  await until(() => shows('check'), 'Then a check says that it is done');
  assert(performance.now() - pressed > 700, `at the end of the turn: ${performance.now() - pressed}`);
  await until(() => !shows('check') && shows('refresh-cw'), 'and gives way to the icon again');

  answer = Promise.withResolvers();
  refresh.click(); answer.reject(new Error('GitHub did not answer in time'));
  await until(() => shows('circle-alert'), 'One that failed shows so');
  const read = () => document.querySelector('[role="alert"]')?.textContent;
  assert(tip() === 'GitHub did not answer in time' && read() === tip(), 'with the reason in its tip, which is read out as well');
  answer = Promise.withResolvers(); refresh.click(); await settle();
  assert(turns() && tip() === 'Refresh usage' && read() === undefined, 'until the next');
  answer.resolve(false);
  await until(() => shows('circle-alert'), 'which may also only say that it failed');
  assert(tip() === 'Refresh usage', 'where the page gives the reason itself');
  answer = Promise.withResolvers(); refresh.click(); answer.resolve(null);
  await until(() => shows('check'), 'and one that works ends with the check again');
  passed.push({ name: 'a refresh button' });

  function Sign() {
    const [reading, setReading] = useState(false);
    return <><button aria-label="Read" onClick={() => setReading(true)} /><button aria-label="Fail" onClick={() => setReading(false)} />
      <p id="sign"><RefreshMark reading={reading} failed={reading ? null : 'No answer'} /></p></>;
  }
  flushSync(() => view.root.render(<Sign />));
  const sign = () => element('#sign').childElementCount;
  assert(sign() === 0, 'A mark that does not rest is not there until there is something to say, not even about an old failure');
  button('Read').click(); await until(() => sign() === 1, 'It is while it reads');
  button('Fail').click(); await until(() => element('#sign > span').title === 'No answer', 'and while the last one failed');
  passed.push({ name: 'a mark in place of another icon' });

  flushSync(() => view.root.render(<div style={{ fontSize: 12 }}><Loading className="p-0">Loading history…</Loading></div>));
  const line = getComputedStyle(element('[role="status"]'));
  assert(line.opacity === '0' && line.fontSize === '12px', 'What loads says nothing at first, in the size of the words around it');
  await until(() => getComputedStyle(element('[role="status"]')).opacity === '1', 'and speaks up when it lasts');
  passed.push({ name: 'a first read' });
  view.dispose();
  return passed;
}

/** With Reduce Motion the ring steps down with the seconds, and a refresh still ends its turn without turning. */
export async function runReduced(): Promise<ScenarioResult[]> {
  const view = createFixtureRoot();
  flushSync(() => view.root.render(<><Marks phase="held" since={Date.now()} ms={5_000} /><RefreshButton aria-label="Refresh" onRefresh={async () => {}} /></>));
  await settle();
  const circle = element('#words .slate-wait-mark__ring > circle:last-child'), ring = getComputedStyle(circle), steps = circle.getAnimations()[0].effect?.getTiming().easing;
  assert(steps === 'steps(5)', `The ring steps: ${steps}`);
  await wait(400);
  assert(ring.strokeDashoffset === '0px' || ring.strokeDashoffset === '0', `and stands still between two seconds: ${ring.strokeDashoffset}`);
  button('Refresh').click(); await settle();
  assert(getComputedStyle(element('.slate-refresh')).transform === 'none', 'Nothing turns');
  await until(() => document.querySelector('.slate-refresh .lucide-check') !== null, 'and the check comes all the same');
  view.dispose();
  return [{ name: 'with Reduce Motion' }];
}
