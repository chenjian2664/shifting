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
import '@shifting/ui/Composer';
import '@shifting/ui/slate';
import { assert, element, until } from './harness';
import type { ScenarioResult } from './browserFixture';
import '../index.css';
import '../css/agents.css';
import '../endlessMotion';
import '../scrollbarFade';

const PARTS = {
  light: '<div id="shell"><span class="slate-shimmer">Fix the connector</span></div>',
  plan: '<div id="shell"><span class="agt-plan-line is-running" style="display: block; --pieces: linear-gradient(gray, gray)"></span></div>',
  caret: '<textarea placeholder="Ask anything"></textarea>',
  scroller: '<div id="scroller" style="height: 100px; overflow: auto"><div style="height: 2000px"></div></div>',
};
const wait = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));
const light = () => element('.slate-shimmer');
const place = () => getComputedStyle(light()).backgroundPosition;
const thumb = () => Number(getComputedStyle(element('#scroller')).getPropertyValue('--scrollbar-thumb-shown'));

/** Puts one part on the page, going, for its style passes to be counted. */
export async function show(part: keyof typeof PARTS): Promise<void> {
  document.body.innerHTML = PARTS[part];
  if (part === 'scroller') element('#scroller').scrollTop = 40;
  document.querySelector('textarea')?.focus();
  await until(() => part === 'scroller' ? thumb() === 1 : document.getAnimations().some(each => each.playState === 'paused' && Number(each.currentTime) > 0), `The ${part} did not start`);
}

export async function run(): Promise<ScenarioResult[]> {
  await show('light');
  const first = place();
  await until(() => place() !== first, 'The light moves');
  const [motion] = light().getAnimations(), shell = element('#shell');
  shell.className = 'is-inactive';
  await wait(120);
  const held = place();
  await wait(200);
  assert(place() === held, 'Behind another app it stands still');
  shell.className = '';
  await until(() => place() !== held, 'In front again it moves on');
  shell.replaceChildren();
  await wait(150);
  assert(motion.playState === 'idle' && document.getAnimations().length === 0, 'A light that is gone stays gone');

  await show('caret');
  const lit = () => getComputedStyle(element('textarea')).backgroundSize.startsWith('2px');
  await until(() => !lit(), 'The caret goes out');
  await until(lit, 'And comes back');

  await show('scroller');
  await wait(1200);
  assert(thumb() === 1, 'The scrollbar stays while the hand rests');
  element('#scroller').scrollTop = 80;
  await wait(1200);
  assert(thumb() === 1, 'A new scroll starts the wait again');
  await until(() => thumb() > 0 && thumb() < 1, 'It fades');
  await until(() => thumb() === 0, 'And is gone');
  return [{ name: 'moves, holds still and ends' }];
}
