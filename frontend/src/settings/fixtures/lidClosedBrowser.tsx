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
import { flushSync } from 'react-dom';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { assert, settle, until } from '../../fixtures/harness';
import type { Bridge, LidClosedMode, LidClosedStatus } from '../../types';
import { LidClosedCard } from '../LidClosedCard';
import '../../index.css';
import '../../css/settings-window.css';

export async function run(): Promise<{ name: string }[]> {
  let status: LidClosedStatus = { mode: 'SLEEP', permitted: false, holding: false, stoppedBy: 'NONE', batteryPercent: null, runningTasks: 0 };
  let declines = true;
  const password = Promise.withResolvers<void>();
  const asked: string[] = [];
  const saved: LidClosedMode[] = [];
  let answer = Promise.resolve();
  const bridge: Partial<Bridge> = {
    getLidClosed: async () => status,
    saveLidClosed: async mode => { saved.push(mode); await answer; status = { ...status, mode, holding: mode !== 'SLEEP' }; return status; },
    allowLidClosed: async mode => {
      asked.push(`allow ${mode}`);
      if (declines) throw new Error("macOS didn't change the sleep setting, so this Mac still sleeps when you close the lid.");
      await password.promise;
      status = { ...status, mode, permitted: true, holding: true };
      return status;
    },
    removeLidClosedPermission: async () => { asked.push('remove'); if (declines) throw new Error('macOS kept the permission.'); status = { ...status, mode: 'SLEEP', permitted: false, holding: false }; return status; },
  };
  window.bridge = bridge as Bridge;
  const { root, dispose } = createFixtureRoot();
  const button = (text: string) => Array.from(document.querySelectorAll('button')).find(candidate => candidate.textContent === text);
  const current = () => document.querySelector('[role="radio"][aria-checked="true"]')?.textContent;
  const dialog = () => document.querySelector('dialog[open]');
  const why = () => dialog()?.querySelector('[role="alert"]')?.textContent;
  flushSync(() => root.render(<div className="setw-page"><LidClosedCard /></div>));
  try {
    await until(() => current() === 'Sleep', 'The setting loads on Sleep');
    assert(button('Remove…') === undefined, 'No permission row before the permission exists');

    button('Stay awake')?.click();
    await until(() => dialog()?.textContent?.includes('Keep this Mac awake with the lid closed?') === true, 'The first pick asks before the password');
    assert(asked.length === 0, 'Nothing asks macOS before Continue');
    button('Cancel')?.click();
    await until(() => dialog() === null, 'Cancel closes the dialog');
    assert(current() === 'Sleep' && asked.length === 0, 'Cancel keeps Sleep');

    button('Finish tasks')?.click();
    await until(() => dialog() !== null, 'Each pick without the permission asks again');
    button('Continue')?.click();
    await until(() => why() === "macOS didn't change the sleep setting, so this Mac still sleeps when you close the lid.", 'A declined password shows the reason where it was asked');
    assert(current() === 'Sleep' && Number(asked.length) === 1, 'and keeps Sleep');

    declines = false;
    button('Continue')?.click(); await settle();
    button('Continue')?.click();
    await until(() => asked.length === 2, 'Another try asks macOS for the password');
    await settle();
    assert(why() === undefined && button('Continue')?.ariaBusy === 'true' && button('Cancel')?.disabled === true && asked.join() === 'allow FINISH_TASKS,allow FINISH_TASKS',
      'Meanwhile the dialog waits, and takes no second press');
    password.resolve();
    await until(() => dialog() === null && current() === 'Finish tasks' && button('Remove…') !== undefined, 'Allowing saves the pick and shows the permission');
    assert(document.body.textContent?.includes('No task running · sleeps when you close the lid') === true, 'Finish tasks with no task says so');

    button('Stay awake')?.click();
    await until(() => current() === 'Stay awake' && saved.join() === 'STAY_AWAKE', 'With the permission, a pick saves at once');
    assert(dialog() === null && Number(asked.length) === 2, 'No second password once allowed');

    const first = Promise.withResolvers<void>();
    answer = first.promise;
    button('Sleep')?.click(); await settle();
    button('Stay awake')?.click(); await settle();
    assert(current() === 'Stay awake' && saved.join() === 'STAY_AWAKE,SLEEP', 'Back to what holds while another pick is being saved waits for that one');
    first.resolve();
    await until(() => saved.join() === 'STAY_AWAKE,SLEEP,STAY_AWAKE' && status.mode === 'STAY_AWAKE', 'and is what holds in the end');
    await settle();
    assert(current() === 'Stay awake', 'The control shows it all along');

    button('Remove…')?.click();
    await until(() => dialog()?.textContent?.includes('Remove sleep permission?') === true, 'Remove asks first');
    declines = true;
    button('Remove permission')?.click();
    await until(() => why() === 'macOS kept the permission.' && current() === 'Stay awake', 'A failure shows in the dialog, and nothing has changed');
    declines = false;
    button('Remove permission')?.click();
    await until(() => dialog() === null && current() === 'Sleep' && button('Remove…') === undefined, 'Removing goes back to Sleep');
    assert(asked.at(-1) === 'remove', 'Remove asks the helper');
    assert(document.documentElement.scrollWidth <= window.innerWidth, 'The card has no sideways overflow');
    return [{ name: 'First pick asks once' }, { name: 'Declined password keeps Sleep' }, { name: 'Allowed picks save at once' }, { name: 'Remove goes back to Sleep' }];
  }
  finally { dispose(); }
}
