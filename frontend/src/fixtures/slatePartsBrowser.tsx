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
import { Button, Failure, Loading } from '@shifting/ui/slate';
import { watchHands, watchSoft } from '@shifting/ui/soft';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { assert, element, until } from './harness';
import type { ScenarioResult } from './browserFixture';
import '../index.css';

const wait = (milliseconds: number) => new Promise(done => setTimeout(done, milliseconds));
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const pictures = () => all('[data-leaving]');
/** What a press leaves for only 80 ms is there before the next frame, which a slow machine may draw later than that. */
const atOnce = async (condition: () => boolean, message: string) => { for (let step = 0; step < 50 && !condition(); step++) await Promise.resolve(); await until(condition, message); };
const press = (label: string) => element<HTMLButtonElement>(`button[aria-label="${label}"]`).click();

function Sheet({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const shown = dialog.current; shown?.showModal(); return () => shown?.close(); }, []);
  return <dialog ref={dialog} data-soft="sheet" className="test-sheet" style={{ width: 600, height: 400 }}>
    <section style={{ display: 'block', height: 120, overflow: 'auto' }}><div style={{ height: 900 }}>A long sheet</div><button aria-label="Close sheet" onClick={onClose}>Close</button></section>
  </dialog>;
}

function Parts({ answer }: { answer: { run: () => Promise<void> } }) {
  const [menu, setMenu] = useState(false), [sheet, setSheet] = useState(false), [pending, setPending] = useState(false), [presses, setPresses] = useState(0);
  return <main>
    <button aria-label="Menu" onClick={() => setMenu(open => !open)}>Menu</button>
    <div className="holder">{menu && <div data-soft="menu" className="test-menu" role="menu" tabIndex={-1}><button role="menuitem">Copy link</button></div>}<span className="after">After</span></div>
    <button aria-label="Sheet" onClick={() => setSheet(true)}>Sheet</button>
    {sheet && <Sheet onClose={() => setSheet(false)} />}
    <Button pending={pending} aria-label="Send" onClick={() => { setPresses(count => count + 1); setPending(true); void answer.run().finally(() => setPending(false)); }}>Send reply</Button>
    <output>{presses}</output>
    <Failure title="Couldn’t load your work" why="GitHub did not answer in time" onRetry={() => answer.run()} />
    <Loading>Loading…</Loading>
  </main>;
}

/** Slate's parts where only a window shows them: what leaves softly, a button that waits, and a read that failed. */
export async function run(): Promise<ScenarioResult[]> {
  const passed: ScenarioResult[] = [];
  const host = document.createElement('div');
  document.body.append(host);
  const stops = [watchHands(), watchSoft()];
  let finish = () => {};
  const answer = { run: () => new Promise<void>(done => { finish = done; }) };
  createRoot(host).render(<Parts answer={answer} />);
  await until(() => document.querySelector('[aria-label="Menu"]') !== null, 'The parts are drawn');

  press('Menu'); await until(() => all('.test-menu').length === 1, 'The menu opens');
  press('Menu'); await atOnce(() => pictures().length === 1, 'A closed menu leaves its picture');
  const [picture] = pictures();
  assert(picture.inert && picture.ariaHidden === 'true', 'which nobody can reach');
  assert(picture.nextElementSibling?.className === 'after', 'where the menu stood');
  await until(() => pictures().length === 0, 'and which goes by itself');
  passed.push({ name: 'a menu leaves' });

  press('Menu'); await until(() => all('.test-menu').length === 1, 'It opens again'); press('Menu');
  await atOnce(() => pictures().length === 1, 'It is on its way out'); press('Menu');
  await until(() => all('.test-menu').length === 1 && pictures().length === 0, 'Opened again half way, there is one menu');
  assert(element('.test-menu').dataset.turned === '', 'and it turned round instead of starting over');
  press('Menu'); await until(() => all('.test-menu').length === 0, 'It leaves after that as well');
  passed.push({ name: 'turned round half way' });

  press('Sheet'); await until(() => document.querySelector('.test-sheet[open]') !== null, 'The sheet opens');
  await wait(260);
  element('.test-sheet > section').scrollTop = 300; await wait(40);
  press('Close sheet'); await until(() => pictures().length === 1, 'The sheet leaves its picture');
  assert(element('.test-sheet > section').scrollTop === 300, 'at the place it was scrolled to');
  assert(document.querySelector(':modal') === null, 'while the page under it can be used');
  await until(() => pictures().length === 0, 'and is gone');
  passed.push({ name: 'a sheet leaves' });

  const send = element<HTMLButtonElement>('[aria-label="Send"]'), { width, height } = send.getBoundingClientRect();
  send.focus();
  for (let presses = 0; presses < 3; presses++) { send.click(); await wait(20); }
  assert(element('output').textContent === '1', 'A waiting button takes no second press');
  assert(send.ariaBusy === 'true' && send.dataset.shows === 'label', 'and says nothing yet');
  await until(() => send.dataset.shows === 'spinner', 'After a moment a spinner stands in for the words');
  assert(send.getBoundingClientRect().width === width && send.getBoundingClientRect().height === height, 'in the same box');
  assert(document.activeElement === send, 'with the focus still on it');
  finish(); await until(() => send.dataset.shows === 'label' && send.ariaBusy === null, 'Then the words are back');
  send.click(); await wait(30); finish(); await wait(260);
  assert(send.dataset.shows === 'label', 'A quick answer shows no spinner at all');
  passed.push({ name: 'a button waits' });

  const again = all('.slate-state button').find(each => each.textContent === 'Try again');
  again?.click(); await until(() => again?.ariaBusy === 'true', 'Try again waits in its own button');
  assert(element('.slate-state').textContent?.includes('GitHub did not answer in time') === true, 'and the reason stays meanwhile');
  finish(); await until(() => again?.ariaBusy === null, 'until there is an answer');
  passed.push({ name: 'a failed read' });

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  assert(document.documentElement.dataset.by === 'keys', 'The page knows that a key was pressed last');
  press('Menu'); await until(() => all('.test-menu').length === 1, 'A menu a key opened');
  assert(getComputedStyle(element('.test-menu')).animationDuration === '0s', 'stands there at once');
  passed.push({ name: 'opened with a key' });
  stops.forEach(stop => stop());
  return passed;
}
