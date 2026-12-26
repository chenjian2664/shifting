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
import { watchSoft } from '@shifting/ui/soft';
import { useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfirmDialog } from '../ConfirmDialog';
import Said, { copied, say } from '../said';
import Toast from '../Toast';
import { useModalDialog } from '../useModalDialog';
import type { ScenarioResult } from './browserFixture';
import { assert, button, element, runScenarios, until } from './harness';
import '../index.css';

declare global {
  interface Window {
    /** The pointer goes there, as the hand moves it. */
    movePointer: (x: number, y: number) => Promise<void>;
    resizePage: (width: number) => Promise<void>;
    reduceMotion: (on: boolean) => Promise<void>;
  }
}

const wait = (milliseconds: number) => new Promise(done => setTimeout(done, milliseconds));
const toasts = () => [...document.querySelectorAll<HTMLElement>('.sh-toast:not([data-leaving])')];
const words = () => toasts().map(each => element('.sh-toast__text', each).textContent);
/** Its box, once it has come up. */
const settled = async (toast: HTMLElement) => { await Promise.all(toast.getAnimations().map(each => each.finished)); return toast.getBoundingClientRect(); };
const middle = (box: DOMRect) => box.left + box.width / 2;
/** How much of the ring is gone. */
const drained = () => Number.parseFloat(getComputedStyle(element('.sh-toast__ring circle:last-child')).strokeDashoffset);

let show: (page: ReactNode) => void;
function Page() {
  const [page, setPage] = useState<ReactNode>(null);
  show = setPage;
  return <div className="browser-workspace" style={{ height: '100vh' }}>{page}<Said /></div>;
}
const clear = async () => { show(null); await window.movePointer(5, 5); await until(() => document.querySelector('.sh-toast') === null, 'Nothing is left of it'); };
/** One that goes by itself, as an owner draws it. */
function Own({ text, ...rest }: { text: string; onUndo?: () => void; actionLabel?: string; durationMs?: number }) {
  const [there, setThere] = useState(true);
  return there && <Toast text={text} onDismiss={() => setThere(false)} {...rest} />;
}

function Sheet() { return <dialog ref={useModalDialog()} data-soft="sheet" className="pr-sheet-overlay"><section className="pr-review-sheet"><button type="button">Close</button></section></dialog>; }

const scenarios: Record<string, () => Promise<void>> = {
  async 'comes up in the middle, where it stays'() {
    await window.resizePage(1300);
    assert(element('.sh-toasts').ariaLive === 'polite' && toasts().length === 0, 'What a screen reader follows is there before the first words');
    show(<Own text="Cherry-pick started" />);
    await until(() => toasts().length === 1, 'It is there');
    const [toast] = toasts();
    assert(Math.abs(middle(toast.getBoundingClientRect()) - 650) < 1, `It stands in the middle from its first frame: ${middle(toast.getBoundingClientRect())}`);
    assert(getComputedStyle(toast).animationName === 'arrive-up', 'It comes up from below');
  },
  async 'waits while the pointer or the keyboard is on it'() {
    show(<Own text="Archived" onUndo={() => {}} durationMs={2400} />);
    await until(() => toasts().length === 1, 'It is there');
    await wait(1000);
    const undo = button('Undo').getBoundingClientRect(), before = drained();
    assert(before > .3 && before < .8, `The ring shows the time that is gone: ${before}`);
    await window.movePointer(undo.left + 5, undo.top + 5);
    const at = drained();
    await wait(1800);
    assert(toasts().length === 1 && drained() === at, `Its time and its ring stand still under the pointer: ${at} ${drained()}`);
    button('Undo').focus();
    await window.movePointer(5, 5);
    await wait(2300);
    assert(toasts().length === 1, 'The keyboard holds it too');
    button('Undo').blur();
    await wait(1600);
    assert(toasts().length === 1 && drained() < 1, 'After that it stays for two seconds more, and the ring says so');
    await wait(800);
    assert(toasts().length === 0, 'Then it goes');
  },
  async 'counts down in seconds with Reduce Motion'() {
    await window.reduceMotion(true);
    try {
      show(<Own text="Archived" onUndo={() => {}} durationMs={3000} />);
      await until(() => toasts().length === 1, 'It is there');
      const seen = new Set<number>(), from = performance.now();
      while (performance.now() - from < 1300) { seen.add(drained()); await wait(30); }
      assert(seen.size === 2, `The ring has gone down once in the first 1.3 seconds: ${[...seen].join(' ')}`);
    }
    finally { await window.reduceMotion(false); }
  },
  async 'stands above another one, and comes down when that goes'() {
    show(<><Own key="first" text="Archived" onUndo={() => {}} durationMs={600} /><Own key="second" text="Cherry-pick started" actionLabel="Open task" onUndo={() => {}} /></>);
    await until(() => toasts().length === 2, 'Both are there');
    const [first, second] = toasts(), { top, bottom } = await settled(first);
    assert((await settled(second)).bottom < top, 'The second one stands above the first');
    await until(() => toasts().length === 1, 'The first goes');
    await until(() => Math.abs(second.getBoundingClientRect().bottom - bottom) < 1, 'and the second comes down');

    const back: string[] = [];
    show(<><Own key="lower" text="Archived" onUndo={() => back.push('lower')} /><Own key="upper" text="Moved" onUndo={() => back.push('upper')} /></>);
    await until(() => words().join() === 'Archived,Moved', 'Two can be taken back');
    const [lower, upper] = toasts(), press = (toast: HTMLElement, detail: number) => button('Undo', toast).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
    const clock = Date.now;
    let now = clock();
    Date.now = () => now;
    try {
      // The third comes later than a second one could, and soon after it.
      for (const [toast, detail] of [[lower, 1], [upper, 2], [upper, 3]] as const) { press(toast, detail); now += 300; }
      assert(back.join() === 'lower', `Pressed in a hurry, it takes back no other: ${back.join()}`);
      press(upper, 1);
      assert(back.join() === 'lower,upper', `A press of its own does: ${back.join()}`);
    }
    finally { Date.now = clock; }
  },
  async 'wraps a long reason'() {
    const reason = 'Could not archive “Keep column order in the reader”: '.repeat(5);
    show(<Own text={reason} />);
    await until(() => toasts().length === 1, 'It is there');
    const [toast] = toasts(), box = toast.getBoundingClientRect();
    assert(box.width <= 480 && box.height > 60 && toast.scrollWidth <= toast.clientWidth && box.left > 0, `All of it shows: ${JSON.stringify(box)}`);
    await wait(4500);
    assert(toasts().length === 1, 'and long enough to read it');
  },
  async 'leaves the alerts, a composer and a web page alone'() {
    const reason = 'Could not archive “Keep column order in the reader”: '.repeat(3);
    const box = () => settled(toasts()[0]);
    await window.resizePage(1000);
    show(<Own text={reason} />);
    await until(() => toasts().length === 1, 'It is there');
    // An alert is 340 px wide and 8 px from the corner.
    assert((await box()).right <= 1000 - 348, `In the narrowest window it ends before the alerts: ${(await box()).right}`);
    // Zoomed in, that window is fewer pixels wide.
    await window.resizePage(660);
    assert((await box()).right <= 660 - 348 && (await box()).width > 240, `and with a zoomed page it can still be read: ${JSON.stringify(await box())}`);
    await window.resizePage(1000);
    show(<><div className="agt-compose" style={{ position: 'fixed', left: 40, right: 40, bottom: 12, height: 90 }} /><Own key="above" text="Restored" /></>);
    await until(() => words().join() === 'Restored', 'Another page');
    assert((await box()).bottom <= element('.agt-compose').getBoundingClientRect().top - 7, 'It stands above what is being written');
    show(<><div className="agt-bottom" style={{ position: 'fixed', left: 40, right: 40, bottom: 0 }}><button type="button">Changes</button><div className="agt-compose" style={{ height: 90 }} /></div><Own key="chips" text="Archived" /></>);
    await until(() => words().join() === 'Archived', 'A task');
    assert((await box()).bottom <= button('Changes').getBoundingClientRect().top, 'and above the chips over it');
    const page = <div data-native-view="" style={{ position: 'fixed', inset: '44px 0 0' }} />, said = <Own key="high" text="Link copied" />;
    show(<>{page}{said}</>);
    await until(() => words().join() === 'Link copied', 'A web page over the app');
    const high = await box();
    assert(high.top >= 0 && high.bottom <= 44, `It stands over the web page’s bar, where it shows: ${JSON.stringify(high)}`);
    show(<>{page}{said}<Sheet /></>);
    await until(() => toasts()[0].closest('dialog:modal') !== null, 'A dialog opens over both');
    show(<>{page}{said}</>);
    await until(() => toasts()[0].closest('dialog') === null, 'and closes again');
    assert((await box()).top === high.top, `The web page has not taken its place: ${JSON.stringify(await box())}`);
    show(<Own key="low" text="Saved" />);
    await until(() => words().join() === 'Saved', 'Another page');
    assert((await box()).bottom > 600, 'Back at the foot without one');
    element('.browser-workspace').style.setProperty('--page-beside-width', '500px');
    assert((await box()).right < 500, 'Beside a web page it stays with the app');
    element('.browser-workspace').style.removeProperty('--page-beside-width');
  },
  async 'stays in reach over a dialog'() {
    let undone = 0;
    const undo = <Own key="undo" text="Archived" onUndo={() => undone++} />;
    const ask = (title: string, more?: ReactNode) => <ConfirmDialog key={title} title={title} confirmLabel="Delete" onConfirm={() => {}} onCancel={() => {}}><p>It goes for good.</p>{more}</ConfirmDialog>;
    show(<>{undo}</>);
    await until(() => toasts().length === 1, 'It is there');
    const [toast] = toasts(), { left, top } = await settled(toast);
    /** It is the same toast in the same place, and a press on its button gets there. */
    const inReach = (when: string) => {
      const { x, y, width, height } = button('Undo').getBoundingClientRect(), now = toast.getBoundingClientRect(), hit = document.elementFromPoint(x + width / 2, y + height / 2);
      assert(toasts()[0] === toast && now.left === left && now.top === top && toast.getAnimations().length === 0, `${when} it stands where it stood: ${now.left} ${now.top}, not ${left} ${top}`);
      assert(hit === button('Undo') && toast.closest('[data-leaving]') === null, `${when} its button can be pressed, not ${hit?.className}`);
    };
    const open = (count: number, why: string) => until(() => document.querySelectorAll('dialog:modal').length === count, why);
    show(<>{undo}{ask('Delete a task?')}</>); await open(1, 'A dialog opens over it');
    inReach('Over a dialog');
    say('Link copied'); await until(() => words().join() === 'Archived,Link copied', 'What is said meanwhile stands there too');
    show(<>{undo}{ask('Delete a task?', ask('Really?'))}</>); await open(2, 'Another dialog opens on that one');
    inReach('Over two');
    show(<>{undo}</>); await open(0, 'Both close');
    inReach('Back in the window');
    // A sheet, whose own parts come in from the side.
    show(<>{undo}<Sheet /></>); await open(1, 'A sheet opens over it');
    inReach('Over a sheet');
    // Two that come at once, as they do from under something else: the inner one is on top.
    show(<>{undo}{ask('Delete a branch?', ask('For good?'))}</>); await open(2, 'Both at once');
    inReach('Over both');
    show(<>{undo}{ask('Delete a branch?')}</>); await open(1, 'The one on top closes');
    inReach('Over the one that is left');
    await until(() => document.querySelector('[data-leaving]') === null, 'and has left');
    const cancel = button('Cancel', element('dialog:modal')), { x, y } = button('Undo').getBoundingClientRect();
    cancel.focus();
    await window.movePointer(x + 5, y + 5); await window.pressPointer();
    assert(undone === 1 && document.activeElement === cancel, `and a press takes it back, with the keyboard where it was: ${undone}, ${document.activeElement?.tagName}`);
  },
  async 'says the last thing once'() {
    const written: string[] = [], real = Object.getOwnPropertyDescriptor(Navigator.prototype, 'clipboard');
    let fails = false;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { if (fails) throw new Error('Document is not focused.'); written.push(text); } } });
    try {
      await copied('https://github.com/owner/repo/pull/1');
      await until(() => words().join() === 'Link copied', 'A copied link says so');
      await copied('# Title', 'Markdown copied');
      await until(() => words().join() === 'Markdown copied', 'The next line takes its place');
      assert(written.join() === 'https://github.com/owner/repo/pull/1,# Title', 'Both were copied');
      fails = true;
      await copied('text');
      await until(() => words().join() === 'Couldn’t copy. Document is not focused.', 'One that failed says why');
      say('Approved #12');
      await until(() => words().join() === 'Approved #12', 'Anything asked for can say it is done');
      await until(() => toasts().length === 0, 'and it goes by itself').catch(() => wait(1500));
      assert(toasts().length === 0, 'Then it is gone');
    }
    finally { Reflect.deleteProperty(navigator, 'clipboard'); assert(real === undefined || navigator.clipboard !== undefined, 'The clipboard is back'); }
  },
  async 'leaves softly'() {
    show(<Own text="Saved" durationMs={300} />);
    await until(() => toasts().length === 1, 'It is there');
    await until(() => document.querySelector('.sh-toast[data-leaving]') !== null, 'It leaves a picture');
    const picture = element('.sh-toast[data-leaving]');
    assert(getComputedStyle(picture).animationName === 'leave-down' && picture.inert && picture.ariaHidden === 'true', 'that nobody can press or hear');
    await until(() => document.querySelector('.sh-toast') === null, 'Then it is gone');
  },
};

/** What a toast promises: where it stands, how long it waits, and what it leaves alone. */
export async function run(): Promise<ScenarioResult[]> {
  const host = document.createElement('div');
  document.body.append(host);
  createRoot(host).render(<Page />);
  const stop = watchSoft();
  await until(() => document.querySelector('.browser-workspace') !== null, 'The page is drawn');
  const results = await runScenarios(Object.entries(scenarios), clear);
  stop();
  return results;
}
