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
import { Dialog, Segmented } from '../settings/primitives';
import { useModalDialog } from '../useModalDialog';
import type { ScenarioResult } from './browserFixture';
import { assert, button, element, runScenarios, until } from './harness';
import '../index.css';
import '../css/settings-window.css';

declare global {
  interface Window {
    /** A key as the keyboard sends it, once the page has taken it. */
    pressKey: (keyCode: string, modifiers?: string[]) => Promise<void>;
    reduceMotion: (on: boolean) => Promise<void>;
  }
}

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const pictures = () => all('[data-leaving]');

let show: (dialog: ReactNode) => void;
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
  const Shared = shared;
  return <Shared title="Rename the group" confirmLabel={label} confirmDisabled={name === ''} onCancel={close}
    onConfirm={close}>
    <label>Name <input aria-label="Name" value={name} onChange={event => setName(event.target.value)} /></label>
    <label>Address <input aria-label="Address" onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} /></label>
    <label>Note <textarea aria-label="Note" /></label>
  </Shared>;
}

/** One that waits closed while something else, such as the Assistant, lies over it. */
function Covered({ under = false }) { return <dialog ref={useModalDialog(undefined, !under)} data-soft="dialog" className="sh-confirm-dialog"><button type="button">Inside</button></dialog>; }

const question = (title: string) => <ConfirmDialog title={title} confirmLabel="Delete" destructive onConfirm={close} onCancel={close}><p>It goes for good.</p></ConfirmDialog>;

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
    show(<Covered under />);
    await until(() => shown() === null, 'Under something else it is closed');
    button('Open').blur();
    show(<Covered />);
    await until(() => shown() !== null, 'and back when that is gone');
    await gone();
    assert(document.activeElement === button('Open'), 'It still knows what opened it');
  },
  async 'starts on Cancel when it asks for nothing'() {
    await open(question('Delete it?'));
    assert(document.activeElement === button('Cancel'), 'A question starts on the safe answer');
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
