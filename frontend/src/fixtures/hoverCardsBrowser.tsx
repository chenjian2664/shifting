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
import { Activity } from 'react';
import { flushSync } from 'react-dom';
import { LineageChip } from '@shifting/ui/slate';
import ReferenceCard, { useHoverCard, type ReferenceCardItem } from '../ReferenceCard';
import UserAvatar from '../UserAvatar';
import type { ScenarioResult } from './browserFixture';
import { assert, button, element, until } from './harness';
import { createFixtureRoot } from './reactFixture';
import '../index.css';

declare global {
  interface Window { movePointer: (x: number, y: number) => Promise<void>; pressPointer: () => Promise<void> }
}

const pressed: string[] = [];
const itemOf = (name: string): ReferenceCardItem => ({ type: 'issue', repo: 'owner/repo', number: Number(name), title: `Issue ${name}`, author: null, url: null });

/** Something with a card. The card of row 9 has another one in it, and that one again; row 5 has one in itself and is slower. */
function Row({ name, small = false }: { name: string; small?: boolean }) {
  const hover = useHoverCard(name === '5' ? 700 : undefined);
  return <>
    <div id={`row-${name}`} tabIndex={0} style={{ height: small ? 20 : 40, width: small ? 120 : 700 }} onMouseEnter={event => hover.show(event.currentTarget)} onMouseLeave={() => hover.hide()}
      onFocus={event => hover.show(event.currentTarget, 0)} onBlur={() => hover.hide()}>Row {name}{name === '5' && <Row name="51" small />}</div>
    <ReferenceCard hover={hover} item={itemOf(name)} body={name.startsWith('9') && name.length < 3 ? <Row name={`${name}1`} small /> : `About ${name}`}
      actions={<button type="button" onClick={() => pressed.push(`in ${name}`)}>Open {name}</button>} />
  </>;
}

const cards = () => [...document.querySelectorAll<HTMLElement>('.ref-card:not([data-leaving]), .user-profile-card:not([data-leaving]), .slate-lin-card:not([data-leaving])')]
  .map(card => /Issue (\d+)/.exec(card.textContent ?? '')?.[1] ?? card.ariaLabel ?? 'lineage').join(' ');
const shows = (wanted: string, why: string) => until(() => cards() === wanted, why).catch(() => { throw new Error(`${why}: ${cards()}`); });
const wait = (milliseconds: number) => new Promise(done => setTimeout(done, milliseconds));
const middle = (part: Element) => { const { left, top, width, height } = part.getBoundingClientRect(); return [left + width / 2, top + height / 2] as const; };
const row = (name: string) => element(`#row-${name}`);
/** Goes to a row by its left end, which the card of another leaves free. */
const pointAt = (name: string) => { const { left, top, height } = row(name).getBoundingClientRect(); return window.movePointer(left + 20, top + height / 2); };
const nowhere = () => window.movePointer(950, 20);
const pressNowhere = async () => { await nowhere(); await window.pressPointer(); await shows('', 'A press on nothing closes it'); };

/** Going from one thing with a card to the next, the first card makes way. */
export async function run(): Promise<ScenarioResult[]> {
  window.bridge = { getGitHubUserProfile: async (login: string) => ({ login, name: null, avatarUrl: '', bio: null, location: null, company: null, followers: 1, following: 2, publicRepos: 3, htmlUrl: '' }) } as unknown as typeof window.bridge;
  const { root, dispose } = createFixtureRoot();
  const passed: ScenarioResult[] = [];
  try {
    const page = (mode: 'visible' | 'hidden') => flushSync(() => root.render(<Activity mode={mode}><div style={{ padding: 20 }}>
      {['1', '2', '3', '4', '5', '9'].map(name => <Row key={name} name={name} />)}
      <span id="person"><UserAvatar login="dana-park" /></span> <button type="button" style={{ marginLeft: 700 }} onClick={() => pressed.push('elsewhere')}>Elsewhere</button>
      <div style={{ position: 'absolute', left: 760, top: 500 }}><LineageChip node={{ kind: 'issue', label: '#77', preview: { title: 'Where it came from' } }} /></div>
    </div></Activity>));
    page('visible');
    await nowhere();
    await pointAt('3'); await shows('3', 'Resting on a row opens its card');
    const at = performance.now();
    await pointAt('1'); await shows('', 'On another row the first card goes');
    assert(performance.now() - at < 1200, `soon, not after its 1.5 seconds: ${Math.round(performance.now() - at)} ms`);
    await shows('1', 'and the new one comes after its own wait');
    assert(performance.now() - at >= 330, 'which is as long as ever');
    await nowhere(); await wait(700);
    assert(cards() === '1', 'Over nothing it stays, so a slip does not close it');
    await shows('', 'for a second and a half');
    await pointAt('2'); await shows('2', 'A card is open as its page goes');
    await nowhere(); page('hidden'); page('visible'); await wait(100);
    assert(cards() === '', 'and is not there when the page comes back');
    passed.push({ name: 'the next row' });

    // The card of 3 lies on 4 but for its left end. The moves are told from here, so a slow machine puts no more time between them.
    await pointAt('3'); await shows('3', 'The card opens again');
    const told = (type: string, init: PointerEventInit) => row('4').dispatchEvent(new PointerEvent(type, { bubbles: true, ...init }));
    told('mouseover', { relatedTarget: row('3') });
    for (let step = 0; step <= 10; step++) { told('pointermove', { clientX: 40 + step, clientY: middle(row('4'))[1] }); await wait(50); }
    assert(cards() === '3', `A pointer on its way to the card crosses another row for half a second, and neither card changes: ${cards()}`);
    await window.movePointer(...middle(element('.ref-card')));
    await wait(1_700);
    assert(cards() === '3', 'In the card it holds it open');
    await pointAt('4'); await shows('4', 'One that rests on that row wants the row');
    told('mouseover', { relatedTarget: document.body });
    await pressNowhere();
    passed.push({ name: 'on the way to the card' });

    await pointAt('2'); await shows('2', 'The next one opens');
    await window.movePointer(...middle(button('Open 2'))); await window.pressPointer();
    assert(pressed.at(-1) === 'in 2' && cards() === '2', 'A press in the card is the card’s');
    await window.movePointer(...middle(button('Elsewhere'))); await window.pressPointer();
    assert(cards() === '' && pressed.at(-1) === 'elsewhere', `One elsewhere closes it and does what it was meant for: ${cards()} ${pressed.join()}`);
    passed.push({ name: 'a press elsewhere' });

    const escape = () => { const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }); document.body.dispatchEvent(key); return key.defaultPrevented; };
    // It hears the key from the moment it is there.
    const heard = Promise.withResolvers<boolean>(), coming = new MutationObserver(() => { if (cards() === '3') { coming.disconnect(); heard.resolve(escape()); } });
    coming.observe(document.body, { childList: true, subtree: true });
    await pointAt('3');
    assert(await heard.promise, 'Escape is spent on it, so what else is open stays'); await shows('', 'and it closes');
    const spent = (event: Event) => event.preventDefault();
    await nowhere(); await pointAt('3'); await shows('3', 'It opens again');
    window.addEventListener('keydown', spent, true); escape(); window.removeEventListener('keydown', spent, true); await wait(60);
    assert(cards() === '3', 'A key that closed something over it already is not for the card');
    await pressNowhere();
    passed.push({ name: 'Escape' });

    await pointAt('9'); await shows('9', 'A card with another thing in it opens');
    await window.movePointer(...middle(row('91'))); await shows('9 91', 'Something in a card opens its own over it');
    await window.movePointer(...middle(row('911'))); await shows('9 91 911', 'and something in that one too');
    await wait(300);
    await window.movePointer(...middle(button('Open 911'))); await window.pressPointer();
    assert(pressed.at(-1) === 'in 911' && cards() === '9 91 911', `A press there leaves all three: ${cards()}`);
    await pressNowhere();
    passed.push({ name: 'a card in a card' });

    await window.movePointer(...middle(row('51'))); await shows('51', 'What is in a row and has a card shows it');
    await wait(700);
    assert(cards() === '51', `and the slower row around it does not take its place: ${cards()}`);
    await pressNowhere();
    passed.push({ name: 'a row in a row' });

    row('1').focus(); await shows('1', 'The keyboard opens one at once');
    row('2').focus(); await shows('2', 'and the next takes its place');
    row('2').blur();
    await pointAt('3'); await shows('3', 'So does the pointer after it');
    await window.movePointer(...middle(element('#person button'))); await shows('', 'A person’s picture is another thing with a card');
    await shows('dana-park profile', 'whose own comes after its wait');
    await window.movePointer(...middle(element('.slate-lin-chip'))); await shows('', 'So is what work came from');
    await shows('lineage', 'which shows it soon');
    const preview = element('.slate-lin-card');
    assert(preview.dataset.from === 'top right' && preview.getBoundingClientRect().right <= window.innerWidth, 'near the window’s edge toward the left, from its chip’s other corner');
    await nowhere(); await wait(400);
    assert(cards() === '', 'and closes as the pointer leaves it');
    passed.push({ name: 'with the keyboard, people and work' });
    return passed;
  }
  finally { dispose(); }
}
