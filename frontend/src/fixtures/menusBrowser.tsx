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
import { watchHands, watchSoft } from '@shifting/ui/soft';
import { useMenu } from '@shifting/ui/useMenu';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import FindBar from '../FindBar';
import { arrived, assert, element, runScenarios, settle, until } from './harness';
import type { ScenarioResult } from './browserFixture';
import '@shifting/ui/slate';
import '../index.css';

declare global {
  interface Window {
    /** A real key press or pointer move of the window's own, which the browser acts on as well. */
    input: (event: { type: string; keyCode?: string; modifiers?: string[]; x?: number; y?: number; button?: string; clickCount?: number }) => Promise<void>;
    /** Letters an input method has not made a word of yet. */
    compose: (text: string) => Promise<void>;
  }
}

const picked: string[] = [];
/** What the page behind the menus heard: a card that closes on Escape, and a list that moves with the arrows. */
const heard: string[] = [];

function Rows({ onClose, chosen, role = 'menuitem' }: { onClose: () => void; chosen?: string; role?: 'menuitem' | 'option' | 'menuitemradio' }) {
  return <>{['Copy link', 'Rename', 'Refresh', 'Remove', 'Archive'].map(name => <button key={name} type="button" role={role} className="slate-menu__item" disabled={name === 'Remove'}
    aria-selected={role === 'option' ? name === chosen : undefined} aria-checked={role === 'menuitemradio' ? name === chosen : undefined}
    onClick={() => { picked.push(name); onClose(); }}>{name}</button>)}</>;
}

function InPlace({ onClose }: { onClose: () => void }) {
  return <div ref={useMenu(onClose, true)} className="test-menu slate-menu" data-soft="menu" role="menu"><div className="slate-menu__heading">Heading</div><Rows onClose={onClose} /></div>;
}
function InPortal({ onClose }: { onClose: () => void }) {
  return createPortal(<div ref={useMenu(onClose)} className="test-menu slate-menu" data-soft="menu" role="menu" style={{ position: 'fixed', top: 300, left: 300, width: 200 }}><Rows onClose={onClose} role="menuitemradio" chosen="Refresh" /></div>, document.body);
}
function OnTop({ onClose }: { onClose: () => void }) {
  return <div ref={useMenu(onClose, true)} className="test-menu slate-menu" data-soft="menu" role="menu" popover="manual" style={{ position: 'fixed', inset: '300px auto auto 300px', margin: 0, width: 200 }}><Rows onClose={onClose} /></div>;
}
function List({ onClose, chosen = 'Refresh' }: { onClose: () => void; chosen?: string }) {
  return <div ref={useMenu(onClose, true)} className="test-menu slate-menu" data-soft="menu" role="listbox"><Rows onClose={onClose} role="option" chosen={chosen} /></div>;
}
function Finder({ onClose }: { onClose: () => void }) {
  const [words, setWords] = useState('');
  return <div ref={useMenu(onClose, true)} className="test-menu slate-menu" data-soft="menu" role="dialog"><input autoFocus aria-label="Find" value={words} onChange={event => setWords(event.target.value)} />
    {['Ada', 'Alan', 'Grace'].filter(name => name.toLowerCase().includes(words.toLowerCase())).map(name => <button key={name} type="button" className="slate-menu__item" onClick={() => picked.push(name)}>{name}</button>)}
    <button type="button" onClick={onClose}>Save</button></div>;
}
/** Rows over a field with a form of its own, as Open a page has. */
function Pages({ onClose }: { onClose: () => void }) {
  return <div ref={useMenu(onClose, true)} className="test-menu slate-menu" data-soft="menu" role="dialog"><button type="button" className="slate-menu__item" onClick={() => picked.push('Summary')}>Summary</button>
    <form onSubmit={event => { event.preventDefault(); picked.push('sent'); }}><input type="text" aria-label="Link" /></form></div>;
}
function Outer({ onClose }: { onClose: () => void }) {
  const [inner, setInner] = useState(false);
  return <div ref={useMenu(onClose, true)} className="test-outer slate-menu" data-soft="menu" role="menu"><button type="button" className="slate-menu__item" aria-haspopup="menu" aria-expanded={inner} onClick={() => setInner(!inner)}>More of it</button>
    <a className="slate-menu__item" role="menuitem" href="#linked">A link</a><span>{inner && <InPlace onClose={() => setInner(false)} />}</span></div>;
}
function Card({ onClose, children }: { onClose: () => void; children?: ReactNode }) {
  return <div ref={usePopoverDismiss(onClose, true)} className="test-card" data-soft="popover" role="dialog"><button type="button">Inside</button>{children}</div>;
}
/** What it could not read, with a button that goes once that worked. */
function Unread({ onClose }: { onClose: () => void }) {
  const [read, setRead] = useState(false);
  return createPortal(<div ref={usePopoverDismiss(onClose)} className="test-card" data-soft="popover" role="dialog" style={{ position: 'fixed', top: 300, left: 300, padding: 20 }}>
    {read ? 'What it says' : <button type="button" onClick={() => setRead(true)}>Try again</button>}</div>, document.body);
}
/** A press beside it leaves it open, as it does the plan. */
function Plan({ onClose }: { onClose: () => void }) {
  return <div ref={usePopoverDismiss(event => event.type === 'keydown' && onClose(), true)} className="test-plan" data-soft="popover" role="group">Its steps</div>;
}

function Opener({ name, children }: { name: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return <span className="holder" style={{ position: 'relative' }}><button type="button" aria-label={name} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{name}</button>
    {open && children(() => setOpen(false))}</span>;
}

/** A row that opens a card in its menu's place, as a task in the list of tasks does. */
function Chain() {
  const [open, setOpen] = useState<'menu' | 'card' | null>(null), close = () => setOpen(null), menu = useMenu(close, true);
  return <span><button type="button" aria-label="Chain" aria-expanded={open !== null} onClick={() => setOpen(open === null ? 'menu' : null)}>Chain</button>
    {open === 'menu' && <div ref={menu} className="test-menu slate-menu" data-soft="menu" role="menu"><button type="button" className="slate-menu__item" onClick={() => setOpen('card')}>The card</button></div>}
    {open === 'card' && <Card onClose={close}><input autoFocus aria-label="Its field" /></Card>}</span>;
}

/** A row that puts another list in its place, as Model does. */
function Steps({ onClose }: { onClose: () => void }) {
  const [deeper, setDeeper] = useState(false);
  return <div ref={useMenu(onClose, true)} className="test-menu slate-menu" data-soft="menu" role="menu">
    {deeper ? <Rows key="next" onClose={onClose} role="menuitemradio" chosen="Refresh" /> : <button type="button" className="slate-menu__item" onClick={() => setDeeper(true)}>Model</button>}</div>;
}

/** A field that lists what fits what is typed in it, as a time does. */
function Suggests() {
  const [words, setWords] = useState(''), menu = useMenu(() => setWords(''), true);
  return <span><input aria-label="Suggests" value={words} onChange={event => setWords(event.target.value)} />
    {words !== '' && <div ref={menu} className="test-menu slate-menu" data-soft="menu" role="listbox"><Rows onClose={() => setWords('')} role="option" /></div>}</span>;
}

/** Stays on the page while it is closed, as the merge box does. */
function Hidden() {
  const [open, setOpen] = useState(false), dismiss = usePopoverDismiss(() => setOpen(false), true);
  return <span><button type="button" aria-label="Hidden" aria-expanded={open} onClick={() => setOpen(!open)}>Hidden</button>
    <div ref={open ? dismiss : undefined} className="test-hidden" data-soft="popover" hidden={!open}><button type="button">In the box</button></div></span>;
}

let makeRoom = (_there: boolean) => {};
/** Lies over the page only without room beside it, as a pull request's details do. */
function Beside({ onClose }: { onClose: () => void }) {
  const [room, setRoom] = useState(true), dismiss = usePopoverDismiss(onClose);
  makeRoom = setRoom;
  return <div ref={room ? undefined : dismiss} className="test-card" data-soft={room ? undefined : 'popover'} style={{ position: 'fixed', top: 300, left: 300 }}><Opener name="Its list">{shut => <Finder onClose={shut} />}</Opener></div>;
}

let answer = () => {}, redraw = () => {};
/** Its button is off while a choice is sent, and a choice that fails opens it again, as a reaction does. */
function Sends() {
  const [open, setOpen] = useState(false), [sending, setSending] = useState(false), menu = useMenu(() => setOpen(false), true);
  const send = (fails: boolean) => { setOpen(false); setSending(true); answer = () => { setSending(false); setOpen(fails); }; };
  return <span><button type="button" aria-label="Sends" aria-expanded={open} disabled={sending} onClick={() => setOpen(!open)}>Sends</button>
    <div ref={open ? menu : undefined} className="test-sends slate-menu" data-soft="menu" role="menu" hidden={!open}>
      {['Works', 'Fails'].map(name => <button key={name} type="button" className="slate-menu__item" disabled={sending} onClick={() => send(name === 'Fails')}>{name}</button>)}</div></span>;
}

/** Its rows are off while a tick is saved, and it stays open for the next. */
function Ticks({ onClose }: { onClose: () => void }) {
  const [on, setOn] = useState(['Core']), [saving, setSaving] = useState(false), [, again] = useState(0);
  redraw = () => again(now => now + 1);
  const tick = (name: string) => { setSaving(true); answer = () => { setSaving(false); setOn(now => [...now, name]); }; };
  return <div ref={useMenu(onClose, true)} className="test-menu slate-menu" data-soft="menu" role="menu">
    {['Core', 'Docs', 'Release'].map((name, index) => <button key={name} type="button" role="menuitemcheckbox" aria-checked={on.includes(name)} className="slate-menu__item" disabled={saving} onClick={() => tick(name)}>
      <span>{index}</span><span className="slate-menu__label">{name}</span></button>)}</div>;
}

/** What it holds now is read after the row that empties it, and by a part of the menu that is drawn again alone, as a ticket's sprint is. */
function Late({ onClose }: { onClose: () => void }) {
  return <div ref={useMenu(onClose, true)} className="test-menu slate-menu" data-soft="menu" role="menu"><LateRows onClose={onClose} /></div>;
}
function LateRows({ onClose }: { onClose: () => void }) {
  const [read, setRead] = useState(false);
  answer = () => setRead(true);
  return <>{read && <Rows onClose={onClose} role="menuitemradio" chosen="Refresh" />}
    <button type="button" className="slate-menu__item" onClick={() => { picked.push('None'); onClose(); }}>None</button></>;
}

/** ⌘K opens it over everything, as it does the app's search. */
function Search() {
  const dialog = useRef<HTMLDialogElement>(null), [open, setOpen] = useState(false);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => { if (event.metaKey && event.key === 'k') setOpen(true); };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, []);
  useEffect(() => { if (open) dialog.current?.showModal(); }, [open]);
  return open && <dialog ref={dialog} className="test-search" onClose={() => setOpen(false)}><input autoFocus aria-label="Search" /></dialog>;
}

function Page() {
  const dialog = useRef<HTMLDialogElement>(null), [modal, setModal] = useState(false);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => { heard.push(event.key); };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, []);
  useEffect(() => { if (modal) dialog.current?.showModal(); }, [modal]);
  return <main onKeyDown={event => heard.push(`page ${event.key}`)}>
    <Opener name="In place">{close => <InPlace onClose={close} />}</Opener>
    <Opener name="Portal">{close => <InPortal onClose={close} />}</Opener>
    <Opener name="Top layer">{close => <OnTop onClose={close} />}</Opener>
    <Opener name="List">{close => <List onClose={close} />}</Opener>
    <Opener name="Off">{close => <List onClose={close} chosen="Remove" />}</Opener>
    <Opener name="Finder">{close => <Finder onClose={close} />}</Opener>
    <Opener name="Pages">{close => <Pages onClose={close} />}</Opener>
    <Opener name="Nested">{close => <Outer onClose={close} />}</Opener>
    <Opener name="Card">{close => <Card onClose={close} />}</Opener>
    <Opener name="Unread">{close => <Unread onClose={close} />}</Opener>
    <Opener name="Ticks">{close => <Ticks onClose={close} />}</Opener>
    <Opener name="Holds">{close => <Card onClose={close}><Opener name="Its menu">{shut => <InPlace onClose={shut} />}</Opener><Opener name="Its other">{shut => <InPortal onClose={shut} />}</Opener></Card>}</Opener>
    <Opener name="Beside">{close => <Beside onClose={close} />}</Opener>
    <Opener name="Plan">{close => <Plan onClose={close} />}</Opener>
    <Opener name="Steps">{close => <Steps onClose={close} />}</Opener>
    <Opener name="Late">{close => <Late onClose={close} />}</Opener>
    <Chain />
    <Suggests />
    <Hidden />
    <Sends />
    <Search />
    <FindBar />
    <button type="button" aria-label="After" onClick={() => picked.push('After')}>After</button>
    <button type="button" aria-label="Open dialog" onClick={() => setModal(true)}>Open dialog</button>
    <div className="test-scrim" data-dismiss="" style={{ position: 'fixed', inset: 'auto 0 0', height: 40 }} onMouseDown={() => heard.push('card closed')} />
    {modal && <dialog ref={dialog} className="test-dialog" onClose={() => setModal(false)}><Opener name="In a dialog">{close => <List onClose={close} />}</Opener></dialog>}
  </main>;
}

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const live = () => all('.test-menu:not([data-leaving])');
const lit = () => all('.test-menu:not([data-leaving]) [data-lit]').map(each => each.textContent);
const named = (name: string) => element<HTMLButtonElement>(`button[aria-label="${name}"]`);
const row = (name: string) => live()[0].querySelectorAll<HTMLElement>('.slate-menu__item').values().find(each => each.textContent === name) as HTMLElement;
const isAt = (name: string) => document.activeElement === named(name);

const key = async (keyCode: string, ...modifiers: string[]) => {
  await window.input({ type: 'keyDown', keyCode, modifiers });
  const char = keyCode === 'Enter' ? '\r' : keyCode === 'Space' ? ' ' : keyCode.length === 1 ? keyCode : null;
  if (char !== null) await window.input({ type: 'char', keyCode: char, modifiers });
  await window.input({ type: 'keyUp', keyCode, modifiers });
  await settle();
};
/** Holds a key down until it repeats. */
const hold = async (keyCode: string) => {
  const down = async (...modifiers: string[]) => {
    await window.input({ type: 'keyDown', keyCode, modifiers });
    if (keyCode === 'Enter') await window.input({ type: 'char', keyCode: '\r', modifiers });
    await settle();
  };
  await down(); await down('isAutoRepeat'); await down('isAutoRepeat');
  await window.input({ type: 'keyUp', keyCode });
  await settle();
};
const spot = (at: Element) => { const { left, top, width, height } = at.getBoundingClientRect(); return { x: Math.round(left + width / 2), y: Math.round(top + height / 2) }; };
const moveTo = async (at: Element) => { await window.input({ type: 'mouseMove', ...spot(at) }); await settle(); };
const press = async (at: Element) => {
  await window.input({ type: 'mouseMove', ...spot(at) });
  await window.input({ type: 'mouseDown', ...spot(at), button: 'left', clickCount: 1 });
  await window.input({ type: 'mouseUp', ...spot(at), button: 'left', clickCount: 1 });
  await settle();
};
const said = (list: string[]) => list.splice(0).join();

/** What holds for a menu wherever it is drawn. */
async function everyMenu(name: string, first: string): Promise<void> {
  await press(named(name));
  await until(() => live().length === 1, `${name}: a press opens it`);
  assert(document.activeElement === live()[0] && said(lit() as string[]) === '', `${name}: it has the keyboard, and nothing is lit yet`);
  await moveTo(row('Rename'));
  assert(lit().join() === 'Rename' && document.activeElement === row('Rename'), `${name}: the row pointed at is lit and has the keyboard: ${lit().join()}`);
  await key('Down');
  assert(lit().join() === 'Refresh', `${name}: a key goes on from it, though the pointer rests on the other: ${lit().join()}`);
  await key('Down');
  assert(lit().join() === 'Archive', `${name}: a row that is off is passed over: ${lit().join()}`);
  await key('Down');
  assert(lit().join() === 'Copy link', `${name}: past the last comes the first`);
  await key('Up');
  assert(lit().join() === 'Archive', `${name}: and back`);
  await key('Home');
  assert(lit().join() === 'Copy link', `${name}: Home`);
  await key('End');
  assert(lit().join() === 'Archive', `${name}: End`);
  await key('r');
  assert(lit().join() === 'Rename', `${name}: a first letter`);
  await key('R', 'shift');
  assert(lit().join() === 'Refresh', `${name}: the same letter goes to the next: ${lit().join()}`);
  await key('x');
  assert(lit().join() === 'Refresh' && live().length === 1, `${name}: a letter nothing starts with changes nothing`);
  assert(said(heard) === '', `${name}: the page behind heard none of them`);
  await key('Escape');
  assert(live().length === 0 && isAt(name), `${name}: Escape closes it, and the keyboard is back on its button`);
  assert(said(heard) === '', `${name}: and nothing else hears that Escape`);

  await key('Enter');
  await until(() => live().length === 1, `${name}: a key opens it`);
  assert(lit().join() === first && document.activeElement === row(first), `${name}: with the first or the chosen row lit: ${lit().join()}`);
  assert(getComputedStyle(live()[0]).animationDuration === '0s', `${name}: standing there at once`);
  await key('Enter');
  assert(said(picked) === first && live().length === 0, `${name}: ↵ picks the lit row, once`);
  assert(isAt(name), `${name}: and the keyboard is back on the button`);
  heard.length = 0;

  await press(named(name));
  await press(named(name));
  await until(() => live().length === 0, `${name}: its own button closes it`);
}

const root = document.createElement('div');

export async function run(): Promise<ScenarioResult[]> {
  document.body.append(root);
  Object.assign(window, { bridge: { onFindResult: () => () => {}, stopFindInPage: async () => {} } });
  const stops = [watchHands(), watchSoft()];
  createRoot(root).render(<Page />);
  await until(() => document.querySelector('[aria-label="After"]') !== null, 'The page is drawn');
  const results = await runScenarios([
    ['in place', () => everyMenu('In place', 'Copy link')],
    ['in a portal, with a chosen row', () => everyMenu('Portal', 'Refresh')],
    ['in the top layer', () => everyMenu('Top layer', 'Copy link')],
    ['a list with a chosen row', async () => {
      await everyMenu('List', 'Refresh');
      named('Off').focus();
      await key('Enter'); await until(() => live().length === 1, 'The list is open');
      assert(lit().join() === 'Copy link', `Where the chosen row is off, the first is lit: ${lit().join()}`);
      await key('Escape');
      heard.length = 0;
    }],
    ['inside a dialog', async () => {
      await press(named('Open dialog'));
      await until(() => document.querySelector('.test-dialog[open]') !== null, 'The dialog is open');
      await everyMenu('In a dialog', 'Refresh');
      assert(document.querySelector('.test-dialog[open]') !== null, 'Escape in the menu left the dialog open');
      await key('Escape');
      await until(() => document.querySelector('.test-dialog') === null, 'The next Escape is the dialog’s');
      heard.length = 0;
    }],
    ['Tab leaves', async () => {
      for (const name of ['Portal', 'Top layer']) {
        named(name).focus();
        await key('Enter'); await until(() => live().length === 1, `${name} is open`);
        await key('Tab');
        assert(live().length === 0 && isAt(name === 'Portal' ? 'Top layer' : 'List'), `${name}: Tab closes it and goes on to what follows its button: ${document.activeElement?.ariaLabel}`);
      }
      heard.length = 0;
    }],
    ['its picture on the way out', async () => {
      await press(named('Top layer')); await until(() => live().length === 1, 'The menu is open');
      const at = live()[0].getBoundingClientRect().top;
      await key('Escape');
      const picture = element('.test-menu[data-leaving]');
      assert(picture.matches(':popover-open') && picture.inert && Math.abs(picture.getBoundingClientRect().top - at) < 1, 'It fades in the top layer, where it was, out of reach');
      await until(() => document.querySelector('.test-menu') === null, 'and is gone');
    }],
    ['the corner it hangs from', async () => {
      const holder = named('Top layer').parentElement as HTMLElement;
      for (const [left, top, corner] of [[300, 260, 'top left'], [420, 260, 'top right'], [300, 480, 'bottom left'], [220, 300, 'top left']] as const) {
        holder.style.cssText = `position: fixed; left: ${left}px; top: ${top}px`;
        await press(named('Top layer')); await until(() => live().length === 1, 'The menu is open');
        assert(live()[0].dataset.from === corner, `With its button at ${left}, ${top}: ${corner}, not ${live()[0].dataset.from}`);
        await key('Escape');
      }
      holder.style.cssText = 'position: relative';
    }],
    ['a press outside', async () => {
      await press(named('Portal')); await until(() => live().length === 1, 'The menu is open');
      await press(named('After'));
      assert(live().length === 0 && said(picked) === 'After', 'It closes, and what was pressed is pressed');
      assert(isAt('After'), 'which has the keyboard then');
      const beside = element('.test-scrim');
      await press(named('Nested')); await until(() => document.querySelector('.test-outer') !== null, 'A menu is open');
      await press(element('.test-outer > .slate-menu__item')); await until(() => live().length === 1, 'and one from its row');
      await press(beside);
      assert(document.querySelector('.test-outer:not([data-leaving])') === null, 'Both go together'); await until(() => live().length === 0, 'in one picture');
      for (const name of ['Its menu', 'Its other']) {
        await press(named('Holds')); await until(() => document.querySelector('.test-card') !== null, 'A box is open');
        await press(named(name)); await until(() => live().length === 1, `with ${name}`);
        await press(beside);
        assert(live().length === 0 && document.querySelector('.test-card:not([data-leaving])') !== null, `${name} goes alone`);
        await press(beside);
        assert(document.querySelector('.test-card:not([data-leaving])') === null, 'and the box with the next press');
      }
      await press(named('Card')); await until(() => document.querySelector('.test-card') !== null, 'A box is open');
      element('.test-card > button').focus();
      await key('f', 'meta'); await until(() => document.querySelector('.find-bar') !== null, 'and Find in page, asked for from in it');
      await press(beside);
      assert(document.querySelector('.test-card:not([data-leaving])') === null && document.querySelector('.find-bar') !== null, 'Find stays, and the box goes all the same');
      await key('Escape');
      heard.length = 0;
    }],
    ['a double click on a row', async () => {
      await press(named('Portal')); await until(() => live().length === 1, 'The menu is open');
      const after = named('After'), at = spot(row('Rename'));
      after.style.cssText = `position: fixed; left: ${at.x - 20}px; top: ${at.y - 10}px`;
      let twice = 0;
      after.ondblclick = () => { twice++; };
      await moveTo(row('Rename'));
      for (const clickCount of [1, 2]) for (const type of ['mouseDown', 'mouseUp']) await window.input({ type, ...at, button: 'left', clickCount });
      await settle();
      assert(said(picked) === 'Rename' && twice === 0, `Its second press is not for what stands under the menu, nor is it a double click there: ${twice}`);
      after.ondblclick = null;
      await until(() => document.querySelector('.test-menu') === null, 'The menu is gone');
      await press(after);
      assert(said(picked) === 'After', 'which hears a press of its own');
      after.style.cssText = '';
      heard.length = 0;
    }],
    ['a list in a box that comes to lie over the page, or beside it again', async () => {
      const box = () => document.querySelector('.test-card:not([data-leaving])'), away = { Escape: () => key('Escape'), 'A press beside it': () => press(element('.test-scrim')) };
      const openList = async () => { await press(named('Its list')); await until(() => live().length === 1, 'The list is open'); };
      for (const [name, leave] of Object.entries(away)) {
        await press(named('Beside')); await openList();
        makeRoom(false); await settle();
        await leave();
        assert(live().length === 0 && box() !== null, `${name} closes the list alone`);
        await leave();
        assert(box() === null, 'and the box the next time');
      }
      await press(named('Beside')); makeRoom(false); await settle(); await openList();
      makeRoom(true); await settle();
      assert(document.activeElement === element('.test-menu input'), `Beside the page again, the list still has the keyboard: ${document.activeElement?.outerHTML.slice(0, 80)}`);
      await key('Escape'); await press(named('Beside'));
      heard.length = 0;
    }],
    ['a press beside the card it is in', async () => {
      const scrim = element('.test-scrim');
      for (const name of ['In place', 'Card']) {
        await press(named(name)); await until(() => document.querySelector('.test-menu, .test-card') !== null, `${name} is open`);
        await press(scrim);
        assert(document.querySelector(':is(.test-menu, .test-card):not([data-leaving])') === null && said(heard) === '' && isAt(name), `${name} closes alone, and the keyboard is back on its button`);
      }
      await press(scrim);
      assert(said(heard) === 'card closed', 'The next press closes the card');
      await press(named('Plan')); await until(() => document.querySelector('.test-plan') !== null, 'One that stays is open');
      await press(scrim);
      assert(document.querySelector('.test-plan:not([data-leaving])') !== null && said(heard) === 'card closed', 'One that stays open does not hold the card open');
      await key('Escape');
      heard.length = 0;
    }],
    ['its own search field', async () => {
      named('Finder').focus();
      await key('Enter'); await until(() => live().length === 1, 'The list is open');
      const field = element<HTMLInputElement>('.test-menu input');
      assert(document.activeElement === field && lit().join() === '', 'The field has the caret, and no row is lit');
      await key('a'); await key('l');
      assert(field.value === 'al' && live()[0].querySelectorAll('.slate-menu__item').length === 1, `Letters are the field’s: ${field.value}`);
      await key('Backspace'); await key('Down'); await key('Down');
      assert(lit().join() === 'Alan' && document.activeElement === field, `↓ goes through the rows while the caret stays: ${lit().join()}`);
      assert(field.getAttribute('aria-activedescendant') === row('Alan').id && row('Alan').id !== '', 'and the field says which one is lit');
      await moveTo(row('Ada'));
      assert(lit().join() === 'Ada' && document.activeElement === field, 'So does the pointer');
      await key('Enter');
      assert(said(picked) === 'Ada' && live().length === 1, '↵ picks it');
      await key('Down');
      await key('Tab');
      assert(document.activeElement === row('Alan') && lit().join() === 'Alan', `Tab goes to the lit row: ${document.activeElement?.textContent}, ${lit().join()}`);
      await key('Tab');
      assert(document.activeElement?.textContent === 'Save' && lit().join() === '', `and past the others, with no row lit: ${document.activeElement?.textContent}, ${lit().join()}`);
      await key('Tab', 'shift');
      assert(document.activeElement === row('Ada') && lit().join() === 'Ada', `Back in the rows, the one with the keyboard is lit: ${document.activeElement?.textContent}, ${lit().join()}`);
      await key('Tab', 'shift'); await key('Enter');
      assert(document.activeElement === field && lit().join() === '' && !field.hasAttribute('aria-activedescendant') && said(picked) === '', `Back in the field, ↵ picks nothing: ${lit().join()}`);
      await key('Tab'); await key('Tab'); await key('Tab');
      await until(() => live().length === 0, 'Past its last control it is left, and closes');
      heard.length = 0;
    }],
    ['a field with a form of its own', async () => {
      named('Pages').focus();
      await key('Enter'); await until(() => live().length === 1, 'The list is open');
      await key('Tab'); await key('a'); await key('Enter');
      assert(said(picked) === 'sent' && lit().join() === '', `↵ sends what is typed: ${lit().join()}`);
      await moveTo(row('Summary')); await key('Enter');
      assert(lit().join() === 'Summary' && said(picked) === 'sent', 'also while the pointer rests on a row');
      await key('Down'); await key('Enter');
      assert(said(picked) === 'Summary', 'but a row the arrows went to is picked');
      await key('Escape');
      heard.length = 0;
    }],
    ['an input method at work', async () => {
      await press(named('Finder')); await until(() => live().length === 1, 'The list is open');
      heard.length = 0;
      await window.compose('al'); await settle();
      await key('Escape');
      assert(live().length === 1 && !said(heard).split(',').includes('Escape'), 'Escape drops the word being made, and neither the list nor the window behind takes it');
      await window.compose(''); await key('Escape');
      assert(live().length === 0 && isAt('Finder'), 'The next one closes the list');
    }],
    ['one inside another', async () => {
      await press(named('Nested')); await until(() => document.querySelector('.test-outer') !== null, 'The outer one is open');
      await press(element('.test-outer > .slate-menu__item')); await until(() => live().length === 1, 'and the one in it');
      await key('Down');
      assert(lit().join() === 'Copy link' && all('.test-outer > [data-lit]').length === 1, `The keys belong to the inner one: ${lit().join()}`);
      await moveTo(row('Archive'));
      assert(lit().join() === 'Archive' && element('.test-outer > [data-lit]').textContent === 'More of it', `The pointer lights its rows too, and the row it hangs from stays lit: ${lit().join()}`);
      await key('Escape');
      assert(live().length === 0 && document.querySelector('.test-outer:not([data-leaving])') !== null, 'Escape closes it and leaves the outer one');
      assert(document.activeElement === element('.test-outer > .slate-menu__item'), 'with the keyboard on the row that opened it');
      await key('Escape');
      assert(document.querySelector('.test-outer:not([data-leaving])') === null && isAt('Nested'), 'and the next closes that');
      assert(said(heard) === '', 'The page heard neither');
      await key('Enter'); await until(() => document.querySelector('.test-outer:not([data-leaving])') !== null, 'It opens again');
      await key('a'); await key('Space');
      assert(window.location.hash === '#linked', 'Space follows a row that is a link');
      await key('Escape');
      heard.length = 0;
    }],
    ['a key held down', async () => {
      named('In place').focus();
      await hold('Enter');
      assert(live().length === 1 && said(picked) === '', 'The key that opens it picks nothing while it stays down');
      await hold('Enter');
      assert(live().length === 0 && said(picked) === 'Copy link', 'The one that picks a row neither picks nor opens again');
      await key('Enter'); await until(() => live().length === 1, 'It opens again');
      heard.length = 0;
      await hold('Escape');
      assert(live().length === 0 && said(heard) === '', 'and the Escape that closes it closes nothing behind it');
    }],
    ['a shortcut and what it opens', async () => {
      const search = () => document.querySelector('.test-search[open]');
      await press(named('Top layer')); await until(() => live().length === 1, 'The menu is open');
      await key('k', 'meta'); await until(() => search() !== null, '⌘K opens the search');
      assert(live().length === 0, 'over no menu');
      await key('Escape'); await until(() => search() === null, 'Escape closes the search');
      assert(isAt('Top layer'), 'and the keyboard is back on the button');
      for (const name of ['Card', 'Finder']) {
        await press(named(name)); await until(() => document.querySelector('.test-card, .test-menu') !== null, `${name} is open`);
        await key('k', 'meta'); await until(() => search() !== null, '⌘K opens the search over it');
        await key('Escape'); await until(() => search() === null, 'Escape is the search’s first');
        assert(document.querySelector(':is(.test-card, .test-menu):not([data-leaving])') !== null, `${name} waits under it`);
        await key('Escape');
        assert(document.querySelector(':is(.test-card, .test-menu):not([data-leaving])') === null && isAt(name), `and the next closes ${name}`);
      }
      heard.length = 0;
    }],
    ['a button that is off while it sends', async () => {
      const open = () => !element('.test-sends').hidden, choose = async (letter: string) => { await key('Enter'); await until(open, 'It is open'); await key(letter); await key('Enter'); };
      named('Sends').focus();
      await choose('w');
      assert(!open() && named('Sends').disabled, 'The choice is sent, and the button is off');
      answer(); await until(() => isAt('Sends'), 'Once it is on again it has the keyboard');
      await choose('f'); answer();
      await until(open, 'A choice that failed is offered again');
      await key('Escape');
      assert(!open() && isAt('Sends'), `and Escape still leads back to the button: ${document.activeElement?.textContent}`);
      await choose('w'); named('After').focus(); answer(); await until(() => !named('Sends').disabled, 'It is on again');
      assert(isAt('After'), 'It takes the keyboard from nothing else');
      heard.length = 0;
    }],
    ['a list that stays open while a tick is saved', async () => {
      const lights = () => live()[0].querySelector('[data-lit] .slate-menu__label')?.textContent;
      named('Ticks').focus();
      await key('Enter'); await until(() => live().length === 1, 'The list is open');
      await key('r');
      assert(lights() === 'Release', `A first letter goes by the words of a row: ${lights()}`);
      await key('Enter');
      assert(live()[0].querySelectorAll(':disabled').length === 3, 'Its rows are off');
      await settle(); redraw(); await settle();
      answer(); await until(() => live()[0].querySelector(':disabled') === null, 'and on again');
      assert(lights() === 'Release' && document.activeElement?.ariaChecked === 'true', `The row just ticked still has the keyboard: ${lights()}`);
      await key('Escape');
      assert(live().length === 0 && isAt('Ticks'), 'and Escape leads back to the button');
      heard.length = 0;
    }],
    ['words that do not fit', async () => {
      const box = document.createElement('div');
      box.className = 'slate-menu';
      box.style.width = '256px';
      box.innerHTML = [['alexandra-konstantinou', 'Alexandra Konstantinou-Papadopoulos'], ['Model', 'A model with a name that is longer than its row'], ['A very long name for a filter in this list', '1,204']]
        .map(([label, note]) => `<button class="slate-menu__item"><span class="slate-menu__label">${label}</span><span class="slate-menu__note">${note}</span></button>`).join('');
      document.body.append(box);
      const cut = all('.slate-menu__item').filter(each => box.contains(each)).map(each => [...each.children].map(part => part.scrollWidth > part.clientWidth ? part.clientWidth >= 60 ? 'cut' : 'gone' : 'whole').join());
      box.remove();
      assert(cut.join('|') === 'cut,cut|whole,cut|cut,whole', `A name keeps its first words beside a long note, a short one all of them, and a count is never cut: ${cut.join('|')}`);
    }],
    ['a popover that holds more than rows', async () => {
      await press(named('Card')); await until(() => document.querySelector('.test-card') !== null, 'The card is open');
      await press(element('.test-card > button'));
      await key('Escape');
      assert(document.querySelector('.test-card:not([data-leaving])') === null && isAt('Card'), 'Escape closes it, and the keyboard is back');
      assert(!said(heard).split(',').includes('Escape'), 'The window behind never hears the key');
    }],
    ['a popover whose focused part goes', async () => {
      named('Unread').focus();
      await key('Enter'); await until(() => document.querySelector('.test-card') !== null, 'The card is open');
      element('.test-card > button').focus();
      await key('Enter');
      assert(element('.test-card').textContent === 'What it says' && document.activeElement === document.body, 'Try again worked, and went with the keyboard on it');
      await key('Escape');
      assert(isAt('Unread'), `Escape still leads back to the button: ${document.activeElement?.tagName}`);
      await key('Enter'); await until(() => document.querySelector('.test-card:not([data-leaving])') !== null, 'It is open again');
      await press(element('.test-card:not([data-leaving])'));
      await key('Escape');
      assert(isAt('Unread'), `So it does after a press on a blank part: ${document.activeElement?.tagName}`);
      heard.length = 0;
    }],
    ['a list in the place of another', async () => {
      named('Steps').focus();
      await key('Enter'); await until(() => live().length === 1, 'The first list is open');
      await key('Enter'); await until(() => live()[0].querySelectorAll('.slate-menu__item').length === 5, 'Its row leads to the next');
      assert(lit().join() === 'Refresh' && document.activeElement === row('Refresh'), `whose chosen row is lit for the keys: ${lit().join()}`);
      await key('Escape');
      assert(live().length === 0 && isAt('Steps'), 'Escape closes it as a whole');

      await press(named('Steps')); await until(() => live().length === 1, 'The pointer opens it');
      await key('Space'); await key('Enter');
      assert(lit().join() === '' && live()[0].querySelectorAll('.slate-menu__item').length === 1, 'With no row lit, Space and ↵ press nothing');
      await key('Escape');
      heard.length = 0;
    }],
    ['a chosen row that comes after the first', async () => {
      const read = async () => { answer(); await until(() => live()[0].querySelectorAll('.slate-menu__item').length === 6, 'The others are read'); };
      named('Late').focus();
      for (const opens of [key, hold]) {
        await opens('Enter'); await until(() => lit().join() === 'None', 'A key opens it, with its only row lit');
        await read();
        assert(lit().join() === 'Refresh' && document.activeElement === row('Refresh'), `The light goes on to the chosen one: ${lit().join()}`);
        await key('Enter');
        assert(said(picked) === 'Refresh', 'which ↵ picks');
      }
      await key('Enter'); await until(() => live().length === 1, 'It is open again');
      await key('Down'); await read();
      assert(lit().join() === 'None', `Once a key moved the light, it stays: ${lit().join()}`);
      await key('Escape');
      await key('Enter'); await until(() => live().length === 1, 'And once more');
      await read();
      // VoiceOver gives a row the keyboard with no key and no pointer.
      row('Archive').focus();
      live()[0].append(document.createElement('span')); await settle();
      assert(lit().join() === 'Archive' && document.activeElement === row('Archive'), `Where VoiceOver is, it stays when more is drawn: ${lit().join()}`);
      await key('Escape');
      await press(named('Late')); await until(() => live().length === 1, 'The pointer opens it');
      await read();
      assert(lit().join() === '', `and for the pointer nothing is lit: ${lit().join()}`);
      await key('Escape');
      heard.length = 0;
    }],
    ['a row that opens a card in its place', async () => {
      await press(named('Chain')); await until(() => live().length === 1, 'The menu is open');
      await press(row('The card')); await until(() => document.querySelector('.test-card') !== null, 'The card took its place');
      assert(document.activeElement?.ariaLabel === 'Its field', 'Its field has the caret');
      await key('Escape');
      assert(document.querySelector('.test-card:not([data-leaving])') === null && isAt('Chain'), `The keyboard goes back to the menu’s own button: ${document.activeElement?.textContent}`);
      heard.length = 0;
    }],
    ['a field that lists what fits', async () => {
      const field = element<HTMLInputElement>('[aria-label="Suggests"]');
      await press(field);
      await key('r'); await until(() => live().length === 1, 'The list is open');
      assert(document.activeElement === field && lit().join() === '', 'The caret stays in the field');
      await key('e');
      assert(field.value === 're', `and so do the letters: ${field.value}`);
      await moveTo(row('Rename'));
      assert(lit().join() === 'Rename' && document.activeElement === field, 'The pointer lights a row and leaves the caret');
      heard.length = 0;
      await key('Escape');
      assert(live().length === 0 && document.activeElement === field && said(heard) === '', 'Escape closes the list alone');
    }],
    ['one that is hidden while it is closed', async () => {
      await press(named('Hidden')); const box = element('.test-hidden');
      await until(() => !box.hidden, 'The box is open');
      await press(element('.test-hidden > button'));
      await arrived(box);
      await key('Escape');
      assert(box.hidden && isAt('Hidden'), `It closes, and the keyboard is back: ${document.activeElement?.textContent}`);
      assert(box.checkVisibility() && box.getAnimations().length === 2, `It fades by itself: ${box.getAnimations().length}`);
      box.getAnimations().forEach(each => { each.playbackRate = 0.01; });
      named('Hidden').click();
      await until(() => !box.hidden, 'Pressed again half way');
      assert(getComputedStyle(box).opacity === '1', `it is there at once: ${getComputedStyle(box).opacity}`);
      box.getAnimations().forEach(each => { each.playbackRate = 1; });
      await key('Escape');
      await until(() => !box.checkVisibility(), 'and is gone');
      heard.length = 0;
    }],
    ['a pointer after a key', async () => {
      named('In place').focus();
      await key('Enter'); await until(() => live().length === 1, 'A key opened it');
      await new Promise(done => setTimeout(done, 200));
      await window.input({ type: 'mouseDown', ...spot(row('Rename')), button: 'left', clickCount: 1 });
      assert(live()[0].getAnimations().every(each => each.playState === 'finished'), 'A press in it does not make it arrive a second time');
      await window.input({ type: 'mouseUp', ...spot(row('Rename')), button: 'left', clickCount: 1 });
      await settle();
      assert(said(picked) === 'Rename', 'and picks its row');
      const [picture] = all('.test-menu[data-leaving]');
      assert(picture === undefined || picture.querySelector('[data-lit]')?.textContent === 'Rename', 'which stays lit while the menu goes');
    }],
  ]);
  stops.forEach(stop => stop());
  return results;
}
