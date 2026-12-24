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
import { SegmentedControl } from '@shifting/ui/slate';
import { watchHands } from '@shifting/ui/soft';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PanelExtraTab } from '../agents/TaskTopBar';
import PullRequestViews from '../pulls/PullRequestViews';
import { moveTab } from '../tabNavigation';
import { assert, element, runScenarios, until } from './harness';
import type { ScenarioResult } from './browserFixture';
import '../index.css';

const send = (command: string, params: object) => (window as unknown as { devtools: { send: (command: string, params: object) => Promise<void> } }).devtools.send(command, params);
const media = (features: Record<string, string>) => send('Emulation.setEmulatedMedia', { features: Object.entries(features).map(([name, value]) => ({ name, value })) });

/** Moves the real pointer there and presses, or leaves it in the window's corner. */
async function point(to?: HTMLElement): Promise<void> {
  const box = to?.getBoundingClientRect(), at = { x: box ? box.x + box.width / 2 : innerWidth - 2, y: box ? box.y + box.height / 2 : innerHeight - 2 };
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
  if (to !== undefined) for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
}
const key = async (name: string) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: name, code: name }); };

const VIEWS = ['All', 'Pull requests', 'Issues', 'Local'];
const LENGTHS = [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week', disabled: true }, { value: 'month', label: 'Month' }];
const saved: (() => void)[] = [];

/** As Settings' choices are: nothing else can be chosen until this one is saved. */
function Saving() {
  const [value, setValue] = useState('off'), [busy, setBusy] = useState(false);
  return <SegmentedControl aria-label="Saved slowly" options={['off', 'on'].map(each => ({ value: each, label: each, disabled: busy }))} value={value}
    onValueChange={next => { setBusy(true); saved.push(() => { setValue(next); setBusy(false); }); }} />;
}

function Strips() {
  const [view, setView] = useState('All'), [counted, setCounted] = useState(false), [length, setLength] = useState('day'), [saving, setSaving] = useState(false), [page, setPage] = useState(true);
  return <main style={{ width: 640 }}>
    <div className="views" data-tabs="page" role="tablist" aria-label="Views" onKeyDown={moveTab}>
      {counted && <button type="button" role="tab" aria-selected={false} tabIndex={-1}>Needs you</button>}
      {VIEWS.map(each => <button key={each} type="button" role="tab" aria-selected={view === each} tabIndex={view === each ? 0 : -1} onClick={() => setView(each)}>{each}{counted && ' 12'}</button>)}
    </div>
    <button type="button" aria-label="Count" onClick={() => setCounted(true)} />
    <SegmentedControl aria-label="Length" options={LENGTHS} value={length} onValueChange={setLength} />
    <SegmentedControl aria-label="Not chosen yet" options={LENGTHS} value="year" onValueChange={() => {}} />
    <Saving />
    <div className="saving" data-tabs="choice" role="group" aria-label="Saved at once">
      {['Off', 'On'].map(each => <button key={each} type="button" aria-pressed={each === 'On'} disabled={saving} onClick={() => setSaving(true)}>{each}</button>)}
    </div>
    <PullRequestViews tab={page ? null : 'overview'} changes="files" onTab={() => setPage(false)}>
      <PanelExtraTab extra={{ key: 'agents', label: 'Agents', onClose: () => {} }} active={page} onSelect={() => setPage(true)} />
    </PullRequestViews>
  </main>;
}

const strip = (name: string) => element(`[data-tabs][aria-label="${name}"]`);
const tab = (name: string, within = strip('Views')) => {
  const found = [...within.querySelectorAll<HTMLElement>(':scope > button')].find(each => each.textContent?.startsWith(name));
  assert(found !== undefined, `There is a tab ${name}`);
  return found;
};
/** Its mark, from the strip's own corner as the strip scrolls. */
const mark = (of: HTMLElement) => { const { left, top, width, height } = getComputedStyle(of, '::before'); return [left, top, width, height].map(parseFloat); };
const place = (of: HTMLElement, chosen: HTMLElement) => {
  const outer = of.getBoundingClientRect(), inner = chosen.getBoundingClientRect();
  return [inner.x - outer.x + of.scrollLeft, inner.y - outer.y, inner.width, inner.height];
};
const near = (some: number[], others: number[]) => some.every((each, at) => Math.abs(each - others[at]) < 0.6);
const slides = (of: HTMLElement) => of.getAnimations({ subtree: true }).filter(each => (each.effect as KeyframeEffect).pseudoElement === '::before');
const under = (of: HTMLElement, chosen: HTMLElement, when: string) => assert(near(mark(of), place(of, chosen)), `${when}, the mark lies under ${chosen.textContent}: ${mark(of).join()} for ${place(of, chosen).join()}`);

/** Strips of tabs in a window, pressed with its own pointer and keys: where the one mark is, and when it slides. */
export async function run(): Promise<ScenarioResult[]> {
  const host = document.createElement('div');
  document.body.append(host);
  const stop = watchHands();
  createRoot(host).render(<Strips />);
  await until(() => document.querySelector('.views') !== null, 'The strips are drawn');
  // Slow enough to be caught on the way, whatever the machine is busy with.
  const slow = document.createElement('style');
  slow.textContent = ':root[data-by="pointer"] [data-tabs]:hover::before { transition-duration: 60s !important; }';
  const views = strip('Views'), chosen = () => element('[aria-selected="true"]', views);

  const passed = await runScenarios([
    ['a press lets the mark slide', async () => {
      under(views, tab('All'), 'At first');
      const words = VIEWS.map(name => tab(name).getBoundingClientRect().x);
      await point(tab('Local'));
      await until(() => chosen() === tab('Local'), 'A press chooses');
      assert(getComputedStyle(views, '::before').transitionDuration === '0.16s', 'and the mark takes 160 ms');
      await until(() => slides(views).length === 0, 'It arrives'); under(views, tab('Local'), 'There');
      assert(VIEWS.every((name, at) => tab(name).getBoundingClientRect().x === words[at]), 'No word moved for it');
    }],
    ['turned round half way', async () => {
      document.head.append(slow);
      await point(tab('Pull requests'));
      await until(() => slides(views).length > 0, 'It is on its way');
      slides(views).forEach(each => { each.pause(); each.currentTime = 6_000; });
      const [half] = mark(views), from = place(views, tab('Local'))[0], to = place(views, tab('Pull requests'))[0];
      assert(half < from - 1 && half > to + 1, `It is between the two: ${half} from ${from} to ${to}`);
      await point(tab('Local'));
      await until(() => chosen() === tab('Local') && slides(views).some(each => each.playState === 'running'), 'It turns round');
      assert(Math.abs(mark(views)[0] - half) < 12, `and goes back from where it was: ${mark(views)[0]} for ${half}`);
      slides(views).forEach(each => each.finish()); under(views, tab('Local'), 'Back');
    }],
    ['the pointer leaves while it slides', async () => {
      await point(tab('Issues'));
      await until(() => slides(views).length > 0, 'It is on its way');
      slides(views).forEach(each => { each.pause(); each.currentTime = 6_000; });
      const [half] = mark(views);
      await point(); assert(!views.matches(':hover'), 'The pointer has left');
      slides(views).forEach(each => each.play());
      assert(slides(views).length > 0 && Math.abs(mark(views)[0] - half) < 12, `and it goes on from where it was: ${mark(views)[0]} for ${half}`);
      slides(views).forEach(each => each.finish()); under(views, tab('Issues'), 'There');
      await point(tab('Local')); await until(() => slides(views).length > 0, 'On its way again');
      await point(); await key('ArrowLeft'); await until(() => chosen() === tab('Issues'), 'A key chooses meanwhile');
      assert(slides(views).length === 0, 'and nothing slides any more'); under(views, tab('Issues'), 'At once');
      tab('Local').click(); await until(() => chosen() === tab('Local'), 'Back');
    }],
    ['a key takes it along at once', async () => {
      tab('Local').focus();
      await key('ArrowLeft'); await until(() => chosen() === tab('Issues'), 'The key chooses the tab before');
      assert(slides(views).length === 0, 'Nothing slides'); under(views, tab('Issues'), 'At once');
      const ring = getComputedStyle(tab('Issues'));
      assert(document.activeElement === tab('Issues') && ring.outlineStyle === 'solid' && ring.outlineWidth === '2px' && ring.outlineOffset === '2px', 'The keyboard’s place is ringed, off the tab');
    }],
    ['a narrower page takes it along', async () => {
      await point(tab('Issues')); await until(() => document.documentElement.dataset.by === 'pointer', 'A hand is on the pointer');
      await point();
      views.style.width = '150px';
      assert(place(views, tab('Issues'))[1] > 0, 'The strip wraps');
      assert(slides(views).length === 0, 'Nothing slides'); under(views, tab('Issues'), 'On its new line');
      views.style.width = '';
    }],
    ['scrolled, and with other tabs', async () => {
      Object.assign(views.style, { width: '150px', flexWrap: 'nowrap', overflowX: 'auto' });
      views.scrollLeft = 60; assert(views.scrollLeft === 60, 'The strip scrolls'); under(views, tab('Issues'), 'Scrolled');
      element<HTMLButtonElement>('[aria-label="Count"]').click();
      await until(() => views.childElementCount === VIEWS.length + 1, 'A tab comes before it and the words grow');
      assert(slides(views).length === 0, 'Nothing slides'); under(views, tab('Issues'), 'After that');
      views.removeAttribute('style');
    }],
    ['Reduce Motion', async () => {
      slow.remove();
      await media({ 'prefers-reduced-motion': 'reduce' });
      await point(tab('All')); await until(() => chosen() === tab('All'), 'A press chooses');
      assert(getComputedStyle(views, '::before').transitionDuration === '0s', 'and nothing slides'); under(views, tab('All'), 'At once');
      await media({});
    }],
    ['a choice from the keyboard', async () => {
      const lengths = strip('Length'), day = tab('Day', lengths), month = tab('Month', lengths);
      under(lengths, day, 'At first');
      day.focus(); await key('ArrowRight'); await until(() => month.ariaChecked === 'true', 'An arrow passes the one that is off');
      assert(document.activeElement === month && day.tabIndex === -1 && month.tabIndex === 0, 'and takes the focus with it');
      under(lengths, month, 'At once');
      await key('ArrowRight'); await until(() => day.ariaChecked === 'true', 'It goes round');
      assert([...strip('Not chosen yet').children].map(each => (each as HTMLElement).tabIndex).join() === '0,-1,-1', 'With nothing chosen yet, Tab still gets in');
      assert(mark(strip('Not chosen yet'))[2] === 0, 'and there is no mark');
    }],
    ['a choice saved slowly, from the keyboard', async () => {
      const slowly = strip('Saved slowly'), on = tab('on', slowly);
      tab('off', slowly).focus(); await key('ArrowRight'); await until(() => saved.length === 1, 'An arrow chooses');
      await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
      assert(document.activeElement === on && on.ariaDisabled === 'true' && getComputedStyle(on).outlineStyle === 'solid', 'The keyboard keeps its place while it is saved');
      await key('ArrowLeft'); await key('Enter'); on.click();
      assert(saved.length === 1, 'and nothing is chosen twice');
      saved.splice(0).forEach(done => done()); await until(() => on.ariaChecked === 'true' && on.ariaDisabled !== 'true', 'It is saved'); under(slowly, on, 'Then');
      await key('ArrowLeft'); assert(saved.length === 1 && document.activeElement === tab('off', slowly), 'and the arrows go on from there');
    }],
    ['a choice being saved', async () => {
      const saved = strip('Saved at once');
      tab('Off', saved).click(); await until(() => (tab('Off', saved) as HTMLButtonElement).disabled, 'It takes no other press');
      assert(getComputedStyle(tab('On', saved)).opacity === '1' && getComputedStyle(tab('On', saved)).transitionDelay === '0.4s', 'but only a longer wait dims it');
      under(saved, tab('On', saved), 'Meanwhile');
    }],
    ['a tab with its own ×', async () => {
      const pages = strip('Pull request views');
      under(pages, element('.tb-extra', pages), 'Under the view and its ×');
      await point(tab('Overview', pages)); await until(() => pages.querySelector('.tb-extra.is-active') === null, 'Another view is chosen');
      slides(pages).forEach(each => each.finish()); under(pages, tab('Overview', pages), 'There');
    }],
  ]);
  stop();
  return passed;
}
