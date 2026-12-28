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
import { assert, changeInput, element, press, runScenarios, settle, textButton, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { ZOOM_REFERENCE } from '../../githubReference';
import type { Bridge } from '../../types';
import { BackportList, OfferedBackport } from '../EarlyBackport';
import { PullBackport } from '../PullBackport';
import { prDetail } from './pullRequest';
import type { BackportQuestion, EarlyBackportDto, EarlyBackportPage } from '../earlyBackports';
import '../../index.css';

const HEAD = 'a'.repeat(40);
const choices = (name: string) => [{ ask: 'KEEP_BESIDE' as const, sentence: `Keep the old ${name} beside the new one` }, { ask: 'MAKE_PUBLIC' as const, sentence: `Make ${name} public again` }];
const CAUSES = [
  { id: 'c1', name: 'ManifestReader(Path)', what: 'Removed', files: ['TenantManifestReader.java', 'AuditManifestReader.java'], ask: 'KEEP_BESIDE' as const, suggested: true, choices: choices('ManifestReader(Path)') },
  { id: 'c2', name: 'Manifest.entries()', what: 'Returns a stream, was a list', files: ['TenantManifestIndex.java', 'ManifestExport.java'], ask: 'KEEP_BESIDE' as const, suggested: true, choices: choices('Manifest.entries()') },
  { id: 'c3', name: 'ManifestCache.MAX_SIZE', what: 'Not public any more', files: ['TenantCacheLimits.java'], ask: 'MAKE_PUBLIC' as const, suggested: false, choices: choices('ManifestCache.MAX_SIZE') },
];
const backport = (over: Partial<EarlyBackportDto> = {}): EarlyBackportDto => ({ id: 'early', source: true, state: 'ACTIVE', reason: null, sourceWorkspaceId: 'public', sourceRepository: 'owner/project', number: 7,
  merged: false, targetWorkspaceId: 'fork', targetRepository: 'company/project-internal', targetTaskId: 'copy', pullRequest: 61, draft: true, work: 'RESTING', open: 0, check: null, asked: [], waitsForAnswer: false, ...over });
const copied = (over: Partial<EarlyBackportDto> = {}) => backport({ source: false, open: 2, check: { head: HEAD, current: true, causes: CAUSES, own: 2 }, ...over });

let page: EarlyBackportPage, calls: unknown[][], refuses: string | null, fixture: ReturnType<typeof createFixtureRoot>, opened: unknown[];
window.addEventListener(ZOOM_REFERENCE, event => { opened.push((event as CustomEvent).detail); });
function start(kept: Partial<EarlyBackportPage>): void {
  page = { backports: [], destinations: [{ workspaceId: 'fork', repository: 'company/project-internal' }], ...kept };
  calls = []; refuses = null; opened = [];
  const told = (...call: unknown[]) => { calls.push(call); };
  Object.defineProperty(window, 'bridge', { configurable: true, value: {
    getEarlyBackports: async () => structuredClone(page),
    getBackportChains: async () => [],
    startEarlyBackport: async (...call) => { told('start', ...call); page = { ...page, backports: [backport({ work: 'CHECKING', pullRequest: null })] }; return page.backports[0]; },
    startBackportChain: async (...call) => { told('chain', ...call); return undefined as never; },
    stopEarlyBackport: async (...call) => { told('stop', ...call); page = { ...page, backports: page.backports.map(each => ({ ...each, state: 'STOPPED' as const })) }; return page.backports[0]; },
    askEarlyBackport: async (workspaceId: string, id: string, question: BackportQuestion) => {
      told('ask', workspaceId, id, question);
      if (refuses !== null) throw new Error(refuses);
      return copied({ open: 0 });
    },
  } satisfies Partial<Bridge> });
  fixture = createFixtureRoot();
  fixture.host.style.width = '320px';
}
const panel = async (open = true, number = 7) => {
  flushSync(() => fixture.root.render(<div className="pull-details"><PullBackport detail={prDetail({ repo: number === 7 ? 'owner/project' : 'company/project-internal', number, state: open ? 'open' : 'closed' })} workspaceId={number === 7 ? 'public' : 'fork'} onOpenList={() => opened.push('list')} /></div>));
  await settle(); await settle();
};
const list = async (value: EarlyBackportDto) => {
  fixture.host.style.width = '720px';
  flushSync(() => fixture.root.render(<BackportList backport={value} onChanged={async () => { calls.push(['changed']); }} />));
  await settle();
};
const text = () => fixture.host.textContent ?? '';
const lines = () => [...fixture.host.querySelectorAll('.backport-send > ul > li')].map(each => each.textContent).join(' | ');
const radio = (cause: number, label: string) => {
  const found = [...fixture.host.querySelectorAll<HTMLElement>('.backport-cause')][cause]?.querySelectorAll<HTMLElement>('[role="radio"]');
  const button = [...found ?? []].find(each => each.textContent === label);
  assert(button !== undefined, `Missing ${label} in cause ${cause}`);
  return button;
};

export const run = () => runScenarios([
  ['A pull request that goes nowhere has no such part', async () => {
    start({ destinations: [] }); await panel();
    assert(fixture.host.querySelector('.pull-details__section') === null, 'A repository without a fork says nothing');
    start({}); await panel(false);
    assert(fixture.host.querySelector('.pull-details__section') === null, 'and neither does one that is closed');
  }],
  ['Start copies it now, and only then', async () => {
    start({}); await panel();
    assert(text().includes('BackportNone'), `It is one line until something is there: ${text()}`);
    press(element('[aria-label="Backport this pull request"]', fixture.host)); await settle();
    assert(calls.length === 0 && text().includes('Opens a draft there with the commits as they are'), 'The form says what Start does and has done nothing');
    textButton('Start', fixture.host).click();
    await until(() => text().includes('Copying it and checking what it breaks'), 'Its copy stands in its place');
    assert(JSON.stringify(calls) === JSON.stringify([['start', 'public', 7, 'fork']]), `It asked for this one: ${JSON.stringify(calls)}`);
    assert(fixture.host.querySelector('form') === null, 'and the form is gone');
    press(element('.pull-details__row', fixture.host));
    assert(JSON.stringify(opened) === JSON.stringify([{ kind: 'task', workspaceId: 'fork', taskId: 'copy' }]), 'Without a pull request the row opens its task');
  }],
  ['After the merge is the other way', async () => {
    start({}); await panel();
    press(element('[aria-label="Backport this pull request"]', fixture.host)); await settle();
    textButton('After the merge', fixture.host).click(); await settle();
    textButton('Start', fixture.host).click(); await settle();
    assert(JSON.stringify(calls[0]) === JSON.stringify(['chain', 'public', { sourceWorkspaceId: 'public', number: 7, destinations: ['fork'], sourceHops: [-1] }]), `It waits for the merge: ${JSON.stringify(calls)}`);
  }],
  ['Two that are under way are told apart, and neither place is offered again', async () => {
    start({ backports: [backport({ id: 'one', open: 0 }), backport({ id: 'two', targetWorkspaceId: 'lts', targetRepository: 'company/project-lts', pullRequest: 9 })],
      destinations: [{ workspaceId: 'fork', repository: 'company/project-internal' }, { workspaceId: 'lts', repository: 'company/project-lts' }, { workspaceId: 'edge', repository: 'company/project-edge' }] });
    await panel();
    assert([...fixture.host.querySelectorAll('h3')].map(each => each.textContent).join(' | ') === 'Backport to project-internal | Backport to project-lts', `Each says where it goes: ${text()}`);
    const plus = fixture.host.querySelectorAll<HTMLElement>('[aria-label="Backport this pull request"]');
    assert(plus.length === 1, 'One way to a third'); press(plus[0]); await settle();
    assert([...fixture.host.querySelectorAll('option')].map(each => each.textContent).join() === 'company/project-edge', 'which leaves out where it goes already');
  }],
  ['The copied side hears how many, and never what', async () => {
    start({ backports: [backport({ open: 2 })] }); await panel();
    assert(text().includes('project-internal #61') && text().includes('2 changes to ask for here'), `It counts: ${text()}`);
    assert(!/Manifest|Tenant|files?/.test(text()), 'and names nothing');
    textButton('Stop', fixture.host).click(); await until(() => text().includes('Stopped'), 'Stop ends it');
  }],
  ['The copy says it on one line, without its own pull request', async () => {
    start({ backports: [copied()] }); await panel(true, 61);
    const rows = [...fixture.host.querySelectorAll('.pull-details__name')].map(row => [row.firstChild?.textContent, row.querySelector('small')?.textContent].join(': '));
    assert(rows.join(' | ') === 'project #7: Open · this stays a draft until it merges | 3 changes break 5 files: 2 to ask #7 for', `Two lines: ${rows.join(' | ')}`);
    press([...fixture.host.querySelectorAll<HTMLElement>('.pull-details__row')][1]);
    assert(opened.at(-1) === 'list', 'The second opens the list');
  }],
  ['One message goes for all of it, as the user chose', async () => {
    start({}); await list(copied());
    assert(lines() === 'Keep the old ManifestReader(Path) beside the new one | Keep the old Manifest.entries() beside the new one', `What several files need is asked for from the start: ${lines()}`);
    assert(!lines().includes('Tenant') && !text().includes('TenantManifestReader.java'), 'Its files are folded');
    press(element('.backport-cause__files', fixture.host)); await settle();
    assert(text().includes('TenantManifestReader.java'), 'and open here');
    radio(1, 'Fix here').click(); await settle(); radio(2, 'Ask #7').click(); await settle();
    assert(lines() === 'Keep the old ManifestReader(Path) beside the new one | Make ManifestCache.MAX_SIZE public again', `The message follows: ${lines()}`);
    flushSync(() => fixture.root.render(null)); await list(copied());
    assert(lines().includes('MAX_SIZE'), 'A choice stays while the page is away');
    assert(calls.length === 0, 'Nothing went so far');
    textButton('Send to #7', fixture.host).click(); await until(() => calls.length === 2, 'Send sends');
    assert(JSON.stringify(calls[0]) === JSON.stringify(['ask', 'fork', 'early', { head: HEAD, picks: [{ cause: 'c1', ask: 'KEEP_BESIDE' }, { cause: 'c3', ask: 'MAKE_PUBLIC' }], words: null }]), `Only the picks go: ${JSON.stringify(calls[0])}`);
  }],
  ['Own words that name something private stay, with the reason', async () => {
    start({}); await list(copied({ check: { head: 'b'.repeat(40), current: true, causes: CAUSES, own: 0 } }));
    const select = element<HTMLSelectElement>('.backport-cause select', fixture.host);
    select.value = 'OWN'; select.dispatchEvent(new Event('change', { bubbles: true })); await settle();
    const box = element<HTMLTextAreaElement>('.backport-send textarea', fixture.host);
    changeInput(box, 'Keep it, TenantManifestReader calls it'); await settle();
    refuses = '“TenantManifestReader” is not in the public code. Take it out to send this.';
    textButton('Send to #7', fixture.host).click();
    await until(() => fixture.host.querySelector('[role="alert"]')?.textContent?.includes('TenantManifestReader') === true, 'It says which word');
    assert(element<HTMLTextAreaElement>('.backport-send textarea', fixture.host).value.startsWith('Keep it'), 'and the words are still there');
  }],
  ['Asking for nothing is one press', async () => {
    start({}); await list(copied({ id: 'other' }));
    radio(0, 'Fix here').click(); await settle(); radio(1, 'Fix here').click(); await settle();
    assert(text().includes('Nothing. Everything is fixed here.'), 'It says that nothing goes');
    textButton('Ask nothing', fixture.host).click(); await until(() => calls.length === 2, 'It is kept');
    assert(JSON.stringify((calls[0] as [string, string, string, BackportQuestion])[3].picks) === '[]', 'as no request');
    await list(copied({ id: 'other', open: 0 }));
    assert(text().includes('#7 hears nothing') && fixture.host.querySelector('[role="radio"]') === null, 'Then nothing is left to choose');
  }],
  ['The form in a conversation starts nothing by itself', async () => {
    start({});
    flushSync(() => fixture.root.render(<OfferedBackport workspaceId="public" number={7} first="fork" />)); await settle(); await settle();
    assert(calls.length === 0 && fixture.host.querySelector('.backport-offer form') !== null, 'It waits for Start');
    textButton('Start', fixture.host).click();
    await until(() => text().includes('It is under way'), 'After it the form is done');
  }],
], () => fixture.dispose());
