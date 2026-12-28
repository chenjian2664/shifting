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
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import '../css/opening.css';
import '../index.css';
import Opening, { useLeaveOpening } from '../Opening';
import type { Bridge, OpeningState } from '../types';

let state: OpeningState = { ready: false, failure: null, busy: true };
let changed: () => void = () => {};
const pressed: string[] = [];
let drawn: () => void = () => {};
let mounts = 0;

/** The app: it reads the backend when it mounts, and has a page a moment later. */
function Work() {
  const leave = useLeaveOpening();
  useEffect(() => { mounts++; drawn = leave; }, [leave]);
  return <div className="app-content">Your work</div>;
}

const frames = (count = 2) => new Promise<void>(resolve => { const next = (left: number) => { if (left === 0) resolve(); else requestAnimationFrame(() => next(left - 1)); }; next(count); });
const wait = (ms: number) => new Promise<void>(resolve => { realTimeout(resolve, ms); });
const realTimeout = window.setTimeout.bind(window);
const show = async (next: Partial<OpeningState>) => { state = { ...state, ...next }; changed(); await wait(30); await frames(); };
const screen = () => document.getElementById('opening');
const look = () => ({ words: screen()?.querySelector('.opening__words')?.textContent ?? null, classes: screen()?.className ?? null, mounts });
const box = (selector: string) => { const { x, y, width, height } = document.querySelector(selector)?.getBoundingClientRect() ?? new DOMRect(); return [x, y, width, height]; };

/** Everything one start can show, from the markup index.html draws first. `updatedTo` is a first start after an update. */
export async function run(markup: string, updatedTo: string | null = null) {
  document.body.innerHTML = markup;
  // The lines come after 4 and 10 s; here a second lasts 100 ms, so a slow machine still sees the first of them.
  window.setTimeout = ((task: () => void, ms = 0) => realTimeout(task, ms >= 1000 ? ms / 10 : ms)) as typeof window.setTimeout;
  window.bridge = { titleBar: false, opening: {
    updatedTo, state: async () => state, onChanged: (callback: () => void) => { changed = callback; return () => {}; },
    tryAgain: async () => { pressed.push('again'); await show({ failure: null }); }, showLog: async () => { pressed.push('log'); },
  } } as unknown as Bridge;
  const mark = box('.opening__mark');
  const lights = box('.opening__lights i:nth-child(2)');
  const root = document.getElementById('root');
  if (root === null) throw new Error('No root');
  createRoot(root).render(<Opening drawnAtOnce={false}><Work /></Opening>);
  await wait(40);
  const first = look();
  const buttons = box('.opening__lights [aria-label="Minimize"]');
  /** The next words, or the same ones where nothing else is to be said. */
  const later = async (before: string | null, atMost: number) => { for (let waited = 0; waited < atMost && look().words === before; waited += 10) await wait(10); return look(); };
  const after4s = await later(first.words, updatedTo === null ? 5000 : 500);
  const after10s = await later(after4s.words, updatedTo === null ? 5000 : 700);
  const markWithWords = box('.opening__mark');
  await show({ failure: 'It stopped.' });
  const failed = look();
  const light = getComputedStyle(document.querySelector('.opening__light') as Element).animationName;
  [...document.querySelectorAll<HTMLButtonElement>('.opening__words button')].reverse().forEach(button => button.click());
  await wait(40);
  const again = look();
  await show({ ready: true });
  const ready = look();
  drawn();
  await frames();
  const leaving = look();
  await wait(500);
  return { mark, markWithWords, lights, buttons, first, after4s, after10s, failed, light, pressed, again, ready, leaving, gone: screen() === null, arriving: document.documentElement.className, text: root.textContent };
}
