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
import { assert, button, controlTimers, runScenarios, settle, takeBack, until } from '../../fixtures/harness';
import type { Bridge } from '../../types';
import { GOALS_CHANGED } from '../../workitems/changes';
import type { WorkItemDto } from '../../workitems/contracts';
import { CloseDecideCard } from '../CloseDecideCard';
import { HOLD_MS, actingOf, forgetHolds, hold, useHolds } from '../hold';

const WORK: WorkItemDto = {
  id: 'work-1', workspaceId: 'ws1', isEpic: false, title: 'Cache parsed manifests between builds', kind: 'DEVELOP', acceptanceCriteria: '', completionRule: 'MERGED_DELIVERY',
  state: 'DONE', revision: 3, contextLinks: [], history: [], createdAt: '2026-12-10T08:00:00Z', updatedAt: '2026-12-10T09:00:00Z', priority: 'NORMAL', blockedBy: [],
  links: [{ kind: 'ISSUE', key: 'owner/project#6311', label: '#6311', title: 'Manifests parse twice', state: 'IDLE', status: 'Open', blocked: false, url: null, activity: null, addedAt: null }],
  closing: { rule: { mode: 'ASK', status: null, comment: true, includeUnmerged: false }, source: '#6311', stage: 'READY', detail: 'All linked work is done.', dismissed: false },
};

/** The card with the window's own list of what waits, as Decide gives it. */
function Card() {
  const held = useHolds().find(({ key }) => key === `close:${WORK.id}`);
  return <CloseDecideCard work={WORK} hold={hold} acting={held && actingOf(held)} failed={held?.phase === 'failed' ? held.error ?? undefined : undefined} />;
}

function show(stubs: Partial<Bridge>) {
  forgetHolds();
  window.bridge = { ...window.bridge, ...stubs } as Bridge;
  const timers = controlTimers(HOLD_MS), fixture = createFixtureRoot(), { host } = fixture;
  flushSync(() => fixture.root.render(<section className="upfront"><Card /></section>));
  return {
    host,
    /** What the card says in place of its buttons. */
    says: () => host.querySelector('.card-acting')?.textContent ?? null,
    pass: async () => { assert(timers.tick() === 1, 'One action waits'); await settle(); },
    dispose: () => { timers.restore(); fixture.dispose(); },
  };
}

export async function run(): Promise<{ name: string; error?: string }[]> {
  return runScenarios([
    ['Close closes the issue and Not now puts the card off, each after its wait and reading the work again', async () => {
      const calls: string[] = [];
      const changed: unknown[] = [];
      const listen = (event: Event) => changed.push((event as CustomEvent).detail);
      window.addEventListener(GOALS_CHANGED, listen);
      const { host, says, pass, dispose } = show({
        closeWorkItemSource: async (workspaceId: string, id: string) => { calls.push(`close ${workspaceId} ${id}`); return WORK; },
        dismissWorkItemClose: async (workspaceId: string, id: string) => { calls.push(`dismiss ${workspaceId} ${id}`); return WORK; },
      });
      try {
        button('Close #6311', host).click();
        await settle();
        assert(says() === 'Closing #63115sUndo' && button('Close #6311', host).matches(':disabled'), `It waits, with its buttons off: ${says()}`);
        await takeBack(button('Undo', host));
        assert(says() === null && calls.join() === '' && !button('Close #6311', host).matches(':disabled'), `Undo takes it back: ${says()} ${calls.join()}`);
        button('Close #6311', host).click();
        await settle();
        await pass();
        await until(() => changed.length === 1 && says()?.startsWith('Closed #6311') === true, 'It closes, and the work is read again');
        forgetHolds();
        await settle();
        button('Not now', host).click();
        await settle();
        assert(says() === 'Leaving #6311 open5sUndo' && calls.join() === 'close ws1 work-1', `Not now waits too: ${says()}`);
        await pass();
        await until(() => changed.length === 2 && says()?.startsWith('#6311 stays open') === true, 'Then the work is read again');
        assert(calls.join(', ') === 'close ws1 work-1, dismiss ws1 work-1' && changed.every(detail => detail === 'ws1'), `What each did: ${calls.join(', ')}`);
      }
      finally {
        window.removeEventListener(GOALS_CHANGED, listen);
        dispose();
      }
    }],
    ['says why a close was refused, over buttons that work again', async () => {
      const { host, pass, dispose } = show({ closeWorkItemSource: async () => { throw new Error('Resource not accessible by personal access token.'); } });
      try {
        button('Close #6311', host).click();
        await settle();
        await pass();
        await until(() => host.querySelector('[role="alert"]')?.textContent === 'Resource not accessible by personal access token.', 'The refusal shows');
        assert(!button('Close #6311', host).matches(':disabled') && !button('Not now', host).matches(':disabled'), 'Both buttons work again');
      }
      finally { dispose(); }
    }],
  ]);
}
