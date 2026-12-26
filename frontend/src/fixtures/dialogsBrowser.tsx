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
import { TWICE_MS } from '@shifting/ui/usePopoverDismiss';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfirmDialog } from '../ConfirmDialog';
import { Dialog, Segmented } from '../settings/primitives';
import { useAsyncAction } from '../useAsyncAction';
import { useModalDialog } from '../useModalDialog';
import type { ScenarioResult } from './browserFixture';
import { assert, button, changeInput, element, otherKey, runScenarios, settle, until } from './harness';
import '../index.css';
import '../css/settings-window.css';

declare global {
  interface Window {
    /** A key as the keyboard sends it, once the page has taken it. */
    pressKey: (keyCode: string, modifiers?: string[]) => Promise<void>;
    movePointer: (x: number, y: number) => Promise<void>;
    /** A double click where the pointer is. */
    pressTwice: () => Promise<void>;
    reduceMotion: (on: boolean) => Promise<void>;
  }
}

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const pictures = () => all('[data-leaving]');
const animation = (node: Element, pseudo?: string) => getComputedStyle(node, pseudo).animationName;
/** Until what arrives has arrived. */
const arrived = (node: Element) => Promise.all(node.getAnimations({ subtree: true }).map(each => each.finished));

let show: (dialog: ReactNode) => void;
let presses = 0;
let answer: { resolve: () => void; reject: (cause: Error) => void };
const work = () => new Promise<void>((resolve, reject) => { answer = { resolve, reject }; });
const close = () => show(null);
const shown = () => document.querySelector<HTMLDialogElement>('dialog:modal');
const open = async (dialog: ReactNode) => { button('Open').focus(); show(dialog); await until(() => shown() !== null, 'The dialog opens'); return element<HTMLDialogElement>('dialog:modal'); };
const gone = async () => { close(); await until(() => all('dialog, [data-soft]').length === 0, 'Nothing is left of it'); };

function Page() {
  const [dialog, setDialog] = useState<ReactNode>(null);
  show = setDialog;
  return <main style={{ position: 'relative', height: 500 }}><button type="button">Open</button>{dialog}<span className="after">After</span></main>;
}

function Rename({ label = 'Rename', shared = ConfirmDialog as typeof Dialog }: { label?: string; shared?: typeof Dialog }) {
  const [name, setName] = useState('Team chat');
  const { busy, error, run } = useAsyncAction();
  const Shared = shared;
  return <Shared title="Rename the group" confirmLabel={label} pending={busy} error={error} confirmDisabled={name === ''} onCancel={close}
    onConfirm={() => { presses += 1; void run(async () => { await work(); close(); }); }}>
    <label>Name <input aria-label="Name" value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label>
    <label>Address <input aria-label="Address" onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} /></label>
    <label>Note <textarea aria-label="Note" /></label>
  </Shared>;
}

/** One that waits closed while something else, such as the Assistant, lies over it. */
function Covered({ under = false }) {
  return <dialog ref={useModalDialog(undefined, !under)} data-soft="dialog" className="sh-confirm-dialog"><input aria-label="Title" defaultValue="Call the bank" /><textarea aria-label="Words" defaultValue="about the card" /></dialog>;
}

/** A sheet over the whole window, as a review's is. */
function Sheet({ onBeside }: { onBeside?: () => void }) {
  return <dialog ref={useModalDialog()} closedby="any" data-soft="sheet" className="pr-sheet-overlay" onMouseDown={onBeside}><section className="pr-review-sheet"><button type="button">Close</button></section></dialog>;
}

/** Something that gives way to a box, with a button where it was: a button itself, a name in a list, or a blank part as beside a card. */
function Desk({ as, onPost }: { as: 'button' | 'option' | undefined; onPost: () => void }) {
  const [writes, setWrites] = useState(false), box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => box.current?.focus(), [writes]);
  const write = { className: 'test-write', onClick: () => setWrites(true), children: 'Write' };
  return writes ? <span><button type="button" onClick={onPost}>Post</button><textarea ref={box} aria-label="More words" style={{ verticalAlign: 'top' }} /></span>
    : as === 'button' ? <button type="button" {...write} /> : <span role={as} {...write} />;
}

const question = (title: string, cancel = close) => <ConfirmDialog key={title} title={title} confirmLabel="Delete" destructive onConfirm={close} onCancel={cancel}><p>It goes for good.</p></ConfirmDialog>;

const scenarios: Record<string, () => Promise<void>> = {
  async 'starts in the field it asks for and gives the keyboard back'() {
    for (const shared of [ConfirmDialog as typeof Dialog, Dialog]) {
      await open(<Rename shared={shared} />);
      const field = element<HTMLInputElement>('[aria-label="Name"]');
      assert(document.activeElement === field && field.selectionStart === 0 && field.selectionEnd === field.value.length, 'The caret is in its first field, with what stands there selected');
      await window.pressKey('Escape');
      await until(() => shown() === null, 'Escape closes it');
      assert(document.activeElement === button('Open'), 'The keyboard is back on what opened it');
      await until(() => pictures().length === 0, 'Its picture goes');
    }
    await open(<Covered />);
    element('[aria-label="Words"]').focus();
    element<HTMLTextAreaElement>('[aria-label="Words"]').setSelectionRange(5, 5);
    show(<Covered under />);
    await until(() => shown() === null, 'Under something else it is closed');
    button('Open').blur();
    show(<Covered />);
    await until(() => shown() !== null, 'and back when that is gone');
    const words = element<HTMLTextAreaElement>('[aria-label="Words"]');
    assert(document.activeElement === words && words.selectionStart === 5 && words.selectionEnd === 5, `with the caret where it was, so nothing written is typed over: ${document.activeElement?.ariaLabel}`);
    await gone();
    assert(document.activeElement === button('Open'), 'It still knows what opened it');
    await open(question('Stop it?'));
    button('Open').disabled = true;
    await gone();
    button('Open').disabled = false; await settle();
    assert(document.activeElement === button('Open'), 'What is off until the dialog’s own action ended gets the keyboard then');
  },
  async 'starts on Cancel when it asks for nothing'() {
    // Another key, which ends what the last one may still hold back.
    await window.pressKey('Shift');
    await open(question('Delete it?'));
    assert(document.activeElement === button('Cancel'), 'A question starts on the safe answer');
    await window.pressKey('Enter', ['isAutoRepeat']);
    assert(shown() !== null, 'which the Return that opened it does not press while it stays down');
    await gone();
    await open(<Dialog title="Delete it?" confirmLabel="Delete" danger onConfirm={close} onCancel={close}><p>It goes for good.</p></Dialog>);
    assert(document.activeElement === button('Cancel'), 'So does one in Settings');
    await gone();
    await open(<ConfirmDialog title="Clear" confirmLabel="Clear data" onConfirm={close} onCancel={close}>
      <input type="checkbox" aria-label="History" /><input aria-label="Only this site" /></ConfirmDialog>);
    assert(document.activeElement === button('Cancel'), 'One that begins with a choice is not begun further down');
    await gone();
    await open(<Dialog title="Add API key" confirmLabel="Add key" onConfirm={close} onCancel={close}>
      <Segmented label="Provider" value="one" options={[{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }]} onChange={() => {}} /><input aria-label="Label" /></Dialog>);
    assert(document.activeElement === element('[aria-label="Label"]'), 'unless that one is made already');
    await gone();
  },
  async 'confirms with Return'() {
    const before = presses, confirmed = () => presses - before;
    await open(<Rename />);
    await window.pressKey('Enter', ['isAutoRepeat']);
    assert(confirmed() === 0, 'The Return that opened it confirms nothing while it stays down');
    await window.pressKey('Enter');
    assert(confirmed() === 1 && button('Rename').ariaBusy === 'true', 'Return in a field confirms');
    await window.pressKey('Enter');
    assert(confirmed() === 1, 'and not twice');
    answer.resolve();
    await until(() => shown() === null, 'Then it closes');
    await open(<Rename />); otherKey();
    element('[aria-label="Address"]').focus();
    await window.pressKey('Enter');
    await window.pressKey('Tab');
    assert(document.activeElement === element('[aria-label="Note"]'), 'Tab goes on to the note');
    await window.pressKey('Enter');
    assert(confirmed() === 1 && element<HTMLTextAreaElement>('[aria-label="Note"]').value === '\n', 'A field with a Return of its own keeps it, and a note gets a new line');
    changeInput(element<HTMLInputElement>('[aria-label="Name"]'), '');
    await settle();
    await window.pressKey('Enter', ['meta']);
    assert(confirmed() === 1, 'Nothing is confirmed before it can be');
    changeInput(element<HTMLInputElement>('[aria-label="Name"]'), 'Core');
    await settle();
    await window.pressKey('Enter', ['meta']);
    assert(confirmed() === 2, 'In a note it takes ⌘Return');
    answer.resolve();
    await until(() => all('[data-soft]').length === 0, 'It closes');
    let dropped = 0;
    const drop = () => { dropped += 1; };
    for (const red of [<ConfirmDialog key="one" title="Drop it?" confirmLabel="Drop" destructive onConfirm={drop} onCancel={close}><input aria-label="Reason" /></ConfirmDialog>,
      <Dialog key="two" title="Drop it?" confirmLabel="Drop" danger onConfirm={drop} onCancel={close}><input aria-label="Reason" /></Dialog>]) {
      dropped = 0;
      await open(red); otherKey();
      const reason = element<HTMLInputElement>('[aria-label="Reason"]');
      await window.pressKey('Enter');
      assert(document.activeElement === reason && dropped === 0, 'Return in a field nobody wrote in takes nothing away');
      changeInput(reason, 'Not needed');
      await window.pressKey('Enter');
      assert(Number(dropped) === 1, 'and with words in it it does');
      await gone();
    }
  },
  async 'keeps a name without a place to break inside'() {
    const name = 'a_repository_whose_name_goes_on_'.repeat(4);
    for (const Shared of [ConfirmDialog as typeof Dialog, Dialog]) {
      const dialog = await open(<Shared title={`Unwatch ${name}?`} confirmLabel="Unwatch" error={`${name} did not answer`} onConfirm={close} onCancel={close}><p>{name} stays on this Mac.</p></Shared>);
      const wide = [dialog, ...dialog.querySelectorAll('*')].filter(each => each.clientWidth > 0 && each.scrollWidth > each.clientWidth);
      assert(wide.length === 0, `Nothing runs out of it: ${wide.map(each => `${each.className} ${each.scrollWidth}/${each.clientWidth}`).join()}`);
      await gone();
    }
  },
  async 'waits, then says why it failed'() {
    for (const shared of [ConfirmDialog as typeof Dialog, Dialog]) {
      const before = presses, confirmed = () => presses - before;
      const dialog = await open(<Rename shared={shared} />);
      await arrived(dialog);
      const confirm = button('Rename'), { width } = confirm.getBoundingClientRect();
      confirm.focus();
      confirm.click(); await settle();
      confirm.click(); await settle();
      assert(confirmed() === 1 && button('Cancel').disabled && dialog.ariaBusy === 'true', 'While it runs there is nothing more to press');
      for (let times = 0; times < 3; times++) await window.pressKey('Escape');
      assert(shown() === dialog && document.activeElement === confirm, 'and Escape leaves it open, however often');
      await until(() => confirm.dataset.shows === 'spinner', 'A spinner stands in for the words');
      assert(confirm.getBoundingClientRect().width === width && document.activeElement === confirm, 'in the same button, which keeps the keyboard');
      answer.reject(new Error('The group is full'));
      await until(() => dialog.querySelector('[role="alert"]') !== null, 'It says why');
      const reason = element('[role="alert"]', dialog);
      assert(reason.textContent === 'The group is full' && reason.nextElementSibling === confirm.parentElement, 'right above the buttons');
      assert(document.activeElement === confirm && !button('Cancel').disabled, 'with the keyboard on the button that can try again');
      element('[aria-label="Name"]').focus();
      await window.pressKey('Enter');
      assert(confirmed() === 2 && dialog.querySelector('[role="alert"]') === null, 'Another try starts clean');
      answer.reject(new Error('The group is still full'));
      await until(() => dialog.querySelector('[role="alert"]') !== null, 'It says why again');
      assert(document.activeElement === confirm, 'The field was off meanwhile, so the keyboard is on the button');
      confirm.click(); await settle();
      // As a press on its words or beside them does.
      dialog.focus();
      answer.reject(new Error('The group is full again'));
      await until(() => dialog.querySelector('[role="alert"]') !== null, 'It says why once more');
      assert(document.activeElement === confirm, 'A press on its words meanwhile does not leave the keyboard nowhere');
      confirm.click(); await settle();
      answer.resolve();
      await until(() => all('[data-soft]').length === 0, 'It closes once it worked');
    }
  },
  async 'goes only when its owner takes it away'() {
    const dialog = await open(<Sheet />);
    for (let times = 0; times < 2; times++) await window.pressKey('Escape');
    await settle();
    assert(shown() === dialog, 'Escape asks the owner, who leaves this one open');
    assert(dialog.getAttribute('closedby') === 'any', 'and a press beside it still asks too');
    await gone();
  },
  async 'takes one press of Escape, however long it is held'() {
    const heard: string[] = [], hear = (event: KeyboardEvent) => { heard.push(event.key); };
    await open(question('Delete it?'));
    await window.pressKey('Escape');
    await until(() => shown() === null, 'Escape closes it');
    window.addEventListener('keydown', hear);
    try {
      await window.pressKey('Escape', ['isAutoRepeat']);
      assert(heard.length === 0, 'A card behind it does not hear the key that closed it while that stays down');
      await window.pressKey('Escape');
      assert(heard.join() === 'Escape', 'and hears the next one');
    }
    finally { window.removeEventListener('keydown', hear); }
  },
  async 'takes both presses of a double click'() {
    const before = presses, under = <button type="button" style={{ position: 'fixed', inset: 0 }} onClick={() => { presses += 1; }}>Close pull request</button>;
    await open(<>{under}{question('Delete it?', () => show(<>{under}</>))}</>);
    const { x, y } = button('Cancel').getBoundingClientRect();
    await window.movePointer(x + 5, y + 5);
    await window.pressTwice();
    await until(() => shown() === null, 'The first one closes it');
    assert(presses === before, 'and the second is not for what stood under it');
    button('Close pull request').click();
    assert(presses === before + 1, 'which hears a press of its own');
    await open(question('Delete it?'));
    const confirm = button('Delete').getBoundingClientRect();
    for (const [at, there, dialog] of [['its button', confirm, question('Delete it?')], ['what is dim beside it', { x: 5, y: 5 }, <Sheet key="sheet" onBeside={close} />]] as const) {
      await gone();
      // The one that just closed still spares a second press.
      await new Promise(done => setTimeout(done, TWICE_MS));
      show(<button type="button" style={{ position: 'fixed', inset: 0 }} onClick={() => show(dialog)}>Ask</button>);
      await until(() => document.querySelector('main > button + button') !== null, 'What opens it is there');
      await window.movePointer(there.x + 5, there.y + 5); await window.pressTwice();
      await until(() => document.querySelector('main > button + button') === null, 'The first press opens it');
      assert(shown() !== null, `and the second is not for ${at}`);
    }
    await gone();
  },
  async 'takes both presses of Return and of Space'() {
    // The clock stands, so a slow machine is not late with a second press.
    const clock = Date.now, did: string[] = [];
    let now = clock();
    Date.now = () => now;
    const said = () => did.splice(0).join();
    const Asks = ({ dialog }: { dialog: ReactNode }) => <button type="button" onClick={() => { did.push('asked'); show(dialog); }}>Ask</button>;
    const answer = (name: string) => () => { did.push(name); show(<Asks dialog={null} />); };
    const words = <ConfirmDialog title="Name it" confirmLabel="Save" onConfirm={answer('saved')} onCancel={answer('canceled')}><input aria-label="Name" defaultValue="Half a tho" /></ConfirmDialog>;
    /** Opens it with one key, from a button that was there before. */
    const ask = async (dialog: ReactNode, key: string) => {
      show(<Asks dialog={dialog} />);
      await until(() => document.querySelector('main > button + button') !== null, 'What opens it is there');
      button('Ask').focus(); otherKey();
      await window.pressKey(key);
      await until(() => shown() !== null, `${key} opens it`);
    };
    for (const key of ['Enter', 'Space']) {
      await ask(question('Delete it?', answer('canceled')), key);
      for (const later of [300, 300]) { now += later; await window.pressKey(key); }
      assert(shown() !== null && said() === 'asked', `The second ${key} is not for the button that has the keyboard then, nor a third one as soon after it`);
      now += TWICE_MS;
      await window.pressKey(key);
      assert(said() === 'canceled', 'and a later one is');
      button('Ask').focus();
      await window.pressKey(key);
      assert(said() === '', 'Nor is it for what has the keyboard once the dialog is gone');
    }
    await ask(words, 'Enter');
    await window.pressKey('Enter');
    assert(shown() !== null && said() === 'asked', 'It does not send the words that wait in a field');
    const field = element<HTMLInputElement>('dialog [aria-label="Name"]');
    field.setSelectionRange(10, 10);
    await window.pressKey('Space');
    assert(field.value === 'Half a tho ', `where a space is typed: “${field.value}”`);
    await window.pressKey('Enter');
    assert(said() === 'saved', 'and Return after it saves at once');
    await window.pressKey('k', ['meta']);
    show(words);
    await until(() => shown() !== null, 'One opened with a letter');
    await window.pressKey('Enter');
    assert(said() === 'saved', 'takes the first Return');
    Date.now = clock;
    await gone();
  },
  async 'sends nothing half written with the key that led to it'() {
    // The clock stands, so only what is pressed in between tells one press from another.
    const clock = Date.now, did: string[] = [];
    let now = clock();
    Date.now = () => now;
    const said = () => did.splice(0).join();
    const words = () => element<HTMLTextAreaElement>('main [aria-label="Words"]');
    show(<div style={{ paddingTop: 40 }}><button type="button" onClick={() => { did.push('reply'); words().focus(); }}>Reply</button>
      <textarea aria-label="Words" defaultValue="Half a tho" onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); did.push(event.metaKey ? 'sent with ⌘' : 'sent'); } }} /></div>);
    await until(() => document.querySelector('[aria-label="Words"]') !== null, 'A box with half a thought in it');
    const reply = button('Reply'), again = async (...presses: Parameters<typeof window.pressKey>[]) => { reply.focus(); otherKey(); for (const press of presses) await window.pressKey(...press); };
    await again(['Enter'], ['Enter'], ['Enter', ['isAutoRepeat']]);
    assert(said() === 'reply' && document.activeElement === words() && words().value === 'Half a tho', `Return leads to it, and neither pressed again nor held on does it send: ${words().value}`);
    await again(['Enter'], ['Enter', ['isAutoRepeat']]);
    assert(said() === 'reply', 'nor held on from the first press');
    await again(['Enter'], ['Enter', ['meta']]);
    assert(said() === 'reply,sent with ⌘', '⌘Return is another key');
    await again(['Enter'], ['Meta'], ['Enter']);
    assert(said() === 'reply,sent', 'After a shortcut, of which the app keeps the letter, Return counts at once');
    await again(['Enter']);
    window.dispatchEvent(new FocusEvent('focus'));
    await window.pressKey('Enter');
    assert(said() === 'reply,sent', 'So it does in a window that is in front again');
    await again(['Enter']);
    now += TWICE_MS;
    reply.focus();
    const at = reply.getBoundingClientRect();
    await window.movePointer(at.x + 5, at.y + 5); await window.pressTwice();
    await window.pressKey('Enter');
    assert(said() === 'reply,reply,reply,sent' && document.activeElement === words(), 'After a click that led there, Return counts at once, and a button that stays hears both clicks');
    for (const as of ['button', 'option', undefined] as const) {
      show(<Desk key={as} as={as} onPost={() => did.push('posted')} />);
      await until(() => document.querySelector('.test-write') !== null, 'Something that gives way to a box');
      const place = element('.test-write').getBoundingClientRect();
      await window.movePointer(place.x + 5, place.y + 10); await window.pressTwice();
      assert(document.elementFromPoint(place.x + 5, place.y + 10) === button('Post') && said() === '' && document.activeElement === element('[aria-label="More words"]'),
        `${as}: The second press of a double click neither presses what is there by then nor takes the keyboard out of the box`);
    }
    show(<><label htmlFor="test-box">Beside its box</label><input id="test-box" type="checkbox" onChange={event => did.push(event.target.checked ? 'on' : 'off')} /></>);
    await until(() => document.querySelector('#test-box') !== null, 'A box beside its label');
    const label = element('main label').getBoundingClientRect();
    await window.movePointer(label.x + 5, label.y + 5); await window.pressTwice();
    assert(said() === 'on,off', 'A double click on the label switches it twice');
    show(<p>Words to pick</p>);
    await until(() => document.querySelector('main p') !== null, 'Plain words');
    const line = element('main p').getBoundingClientRect();
    await window.movePointer(line.x + 5, line.y + 5); await window.pressTwice();
    assert(getSelection()?.toString().trim() === 'Words', `A double click still picks a word: ${getSelection()?.toString()}`);
    Date.now = clock;
    await gone();
  },
  async 'leaves a picture of itself, in its own shape'() {
    for (const dialog of [question('Delete it?'), <Dialog key="wide" wide title="Add a rule" confirmLabel="Save" onConfirm={close} onCancel={close}><p style={{ height: 200 }}>Words</p></Dialog>, <Sheet key="sheet" />]) {
      const box = await open(dialog), sheet = box.dataset.soft === 'sheet';
      assert(animation(box) === (sheet ? 'scrim-in' : 'arrive-up') && animation(box, '::backdrop') === (sheet ? 'none' : 'backdrop-in'), 'It arrives, and the scrim with it');
      await arrived(box);
      const before = box.getBoundingClientRect();
      assert(!sheet || before.width === window.innerWidth && before.height === window.innerHeight, 'A sheet dims the whole window');
      close();
      await until(() => pictures().length === 1, 'It leaves a picture');
      const [picture] = pictures(), after = picture.getBoundingClientRect();
      assert(shown() === null && picture.inert && picture.getAttribute('role') === null && picture.getAttribute('aria-modal') === null, 'which is no dialog any more');
      // On the way out a box only fades and a scrim stays put, so each is where it was.
      assert([after.x - before.x, after.y - before.y, after.width - before.width, after.height - before.height].every(each => Math.abs(each) < .5), `in the same place and size: ${JSON.stringify([before, after])}`);
      assert(animation(picture) === (sheet ? 'scrim-out' : 'leave') && animation(picture, '::backdrop') === (sheet ? 'none' : 'leave'), 'and goes with its scrim');
      await until(() => pictures().length === 0, 'Then it is gone');
    }
  },
  async 'leaves though nobody closed it first'() {
    const box = document.createElement('dialog');
    box.dataset.soft = 'dialog';
    box.append('Words');
    document.body.append(box);
    box.showModal();
    await settle();
    box.remove();
    await until(() => pictures().length === 1, 'One taken away while open leaves a picture too');
    assert(!box.open && shown() === null, 'and the page is free');
    await until(() => pictures().length === 0, 'that goes');
  },
  async 'goes to its next step without a blink'() {
    await open(question('Delete it?'));
    show(question('Really?'));
    await until(() => shown()?.textContent?.includes('Really?') === true, 'The next one opens');
    const next = element<HTMLDialogElement>('dialog:modal');
    assert(pictures().length === 0 && next.dataset.turned === '', 'The first leaves nothing behind');
    assert(animation(next) === 'none' && getComputedStyle(next, '::backdrop').opacity === '1', 'and the scrim stays as it was');
    await gone();
  },
  async 'turns round when it is opened again on its way out'() {
    await open(question('Delete it?'));
    await arrived(element('dialog:modal'));
    close();
    await until(() => pictures().length === 1, 'It is on its way out');
    show(question('Delete it?'));
    await until(() => shown() !== null && pictures().length === 0, 'Opened again there is one dialog');
    const back = element<HTMLDialogElement>('dialog:modal');
    const from = Number(back.style.getPropertyValue('--scrim-from'));
    assert(back.dataset.turned === '' && animation(back) === 'none' && back.getAnimations().length === 1, 'which goes on from where that was');
    assert(from > 0 && Number(getComputedStyle(back, '::backdrop').opacity) >= from, `and its scrim too: ${from}`);
    await gone();
  },
  async 'draws a page’s own dialog and a sheet the same way'() {
    show(<div data-soft="dialog" className="page-scrim"><div className="page-dialog" role="dialog">Words</div></div>);
    await until(() => document.querySelector('.page-dialog') !== null, 'It opens');
    const overlay = element('.page-scrim');
    assert(animation(overlay) === 'scrim-in' && animation(element('.page-dialog')) === 'arrive-up', 'Its scrim fades in and the box arrives');
    await arrived(overlay);
    const scrim = getComputedStyle(overlay).backgroundColor;
    close();
    await until(() => pictures().length === 1, 'It leaves a picture');
    assert(animation(overlay) === 'scrim-out' && animation(element('.page-dialog')) === 'leave' && overlay.nextElementSibling?.className === 'after', 'from where it stood');
    await until(() => pictures().length === 0, 'Then it is gone');
    show(<div data-soft="sheet" data-from="bottom" style={{ position: 'absolute', inset: 0 }} className="test-sheet"><section>Words</section></div>);
    await until(() => document.querySelector('.test-sheet') !== null, 'A sheet opens');
    assert(animation(element('.test-sheet > section')) === 'from-below', 'from the edge it belongs to');
    await arrived(element('.test-sheet'));
    assert(getComputedStyle(element('.test-sheet')).backgroundColor === scrim, 'over the same scrim');
    close();
    await until(() => pictures().length === 1 && animation(element('.test-sheet > section')) === 'to-below', 'and goes back there');
    await until(() => pictures().length === 0, 'Then it is gone');
  },
  async 'only fades with Reduce Motion'() {
    await window.reduceMotion(true);
    try {
      const box = await open(question('Delete it?'));
      assert(animation(box) === 'appear', 'It fades in');
      close();
      await until(() => pictures().length === 1, 'It leaves a picture');
      assert(animation(pictures()[0]) === 'leave' && animation(pictures()[0], '::backdrop') === 'leave', 'that fades out');
      await until(() => pictures().length === 0, 'Then it is gone');
      show(<div data-soft="sheet" className="test-sheet"><section>Words</section></div>);
      await until(() => document.querySelector('.test-sheet') !== null, 'A sheet opens');
      assert(animation(element('.test-sheet')) === 'appear' && animation(element('.test-sheet > section')) === 'none', 'It fades in where it stands');
      close();
      await until(() => pictures().length === 1, 'It leaves a picture');
      assert(animation(element('.test-sheet > section')) === 'none', 'that does not travel');
      await until(() => pictures().length === 0, 'Then it is gone');
    }
    finally { await window.reduceMotion(false); }
  },
};

/** What a dialog promises wherever it opens: where the keyboard is, how it waits and fails, and how it comes and goes. */
export async function run(): Promise<ScenarioResult[]> {
  const host = document.createElement('div');
  document.body.append(host);
  createRoot(host).render(<Page />);
  const stop = watchSoft();
  await until(() => document.querySelector('main') !== null, 'The page is drawn');
  const results = await runScenarios(Object.entries(scenarios), gone);
  stop();
  return results;
}
