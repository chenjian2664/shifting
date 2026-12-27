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
import EpicMenu from '../EpicMenu';
import { LayerCovered } from '../../Zoom';
import type { WorkItemDto } from '../../workitems/contracts';
import { issueAttentionItem, type AttentionItem } from '../../home/attention';
import { jiraAttentionItem } from '../../jira/attention';
import type { JiraRelatedIssue } from '../../jira/contracts';
import { jiraDetail, jiraIssue } from '../../jira/fixtures/jira';
import type { Bridge } from '../../types';
import { assert, settle, element } from '../../fixtures/harness';
import { epicIdentity, type EpicItem } from '../epics';
import '../../css/tailwind.css';
import '../../css/base.css';

declare global {
  interface Window { epicInput: (event: Record<string, unknown>) => Promise<void> }
}

const issue = (number: number, title: string, isEpic: boolean, updatedAt: string): AttentionItem => ({ ...issueAttentionItem({
  id: number, epicId: `ISSUE:github.com:${number}`, number, title, developmentTask: null, body: '', author: 'wren-d', authorAvatarUrl: '', htmlUrl: '', labels: [], assignees: [],
  commentCount: 0, createdAt: updatedAt, updatedAt }, 'owner/repository', 'workspace'), isEpic });
const ticket = (id: string, title: string, isEpic: boolean, hasChildren = false): AttentionItem => ({ ...jiraAttentionItem({
  ...jiraIssue, id, key: `ENG-${id}`, title, hasChildren, status: { id: 'progress', name: 'In Progress', category: 'indeterminate' } }), isEpic });
const LONG = 'Hive ACID v2 writes for partitioned and bucketed tables, preserving transactional properties through compaction and concurrent inserts';
const EPICS = [
  issue(24918, 'Iceberg REST catalog: cache metadata and invalidate across coordinators', true, '2026-10-02T08:00:00Z'),
  ticket('1184', 'Parquet reader: skip unselected values and decode dictionaries lazily', true, true),
  issue(23077, 'Pin every product-test container image', true, '2026-09-30T08:00:00Z'),
  ticket('1022', LONG, true),
  issue(22950, 'ORC writer memory accounting', true, '2026-09-21T08:00:00Z'),
  ticket('998', 'Delta Lake deletion vectors in the native reader', true),
];
const PLAIN = [issue(30303, 'Skip unselected values in Parquet projections', false, '2026-10-03T08:00:00Z'), ticket('1300', 'Not an Epic', false)];
const work = (id: string, epicId: string, state: WorkItemDto['state']): WorkItemDto => ({ id, workspaceId: 'workspace', isEpic: false, contextLinks: [], title: id, kind: 'DEVELOP',
  acceptanceCriteria: '', completionRule: 'MERGED_DELIVERY', state, revision: 0, links: [], history: [], createdAt: '2026-10-01T08:00:00Z',
  updatedAt: '2026-10-01T08:00:00Z', priority: 'NORMAL', blockedBy: [], epicId, epicRank: 0 });
const ICEBERG_WORK = ['DONE', 'WORKING', 'PLANNED', 'DROPPED'].map((state, index) => work(`iceberg-${index}`, 'ISSUE:github.com:24918', state as WorkItemDto['state']));


async function mouse(type: string, x: number, y: number): Promise<void> {
  await window.epicInput({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
  await settle();
}
async function click(x: number, y: number): Promise<void> {
  await mouse('mouseMove', x, y);
  await mouse('mouseDown', x, y);
  await mouse('mouseUp', x, y);
}
async function key(keyCode: string): Promise<void> {
  await window.epicInput({ type: 'keyDown', keyCode });
  if (keyCode === 'Enter') await window.epicInput({ type: 'char', keyCode: '\r' });
  await window.epicInput({ type: 'keyUp', keyCode });
  await settle();
}
const trigger = () => element<HTMLButtonElement>('.epic-menu__button');
const list = () => document.querySelector<HTMLElement>('.epic-menu__list:not([data-leaving])');
const named = (scope: ParentNode, label: string) => [...scope.querySelectorAll<HTMLElement>('button')].find(each => each.textContent === label) as HTMLElement;

export async function run(): Promise<boolean> {
  const { root, dispose: disposeRoot } = createFixtureRoot();
  const openedEpics: string[] = [];
  let created = 0;
  // Read through a call, so an assertion on one count never narrows the next one.
  const createdCount = (): number => created;
  const children = Array.from({ length: 6 }, (_, index): JiraRelatedIssue => ({ id: `c${index}`, key: `ENG-${2000 + index}`, title: 'Child', type: 'Story',
    status: { id: 'todo', name: 'To Do', category: 'new' }, priority: null, assignee: null }));
  window.bridge = {
    getJiraIssue: async ({ issueId }: { issueId: string }) => ({ ...jiraDetail(), children: issueId === '1184' ? children : [] }),
  } as unknown as Bridge;
  const render = (items: EpicItem[], covered = false, workItems: WorkItemDto[] = ICEBERG_WORK, concluded: ReadonlySet<string> = new Set()): void =>
    flushSync(() => root.render(<LayerCovered.Provider value={covered}>
      <div style={{ display: 'flex', width: 640, padding: 24 }}>
        <button type="button" id="before">Tasks</button><span style={{ flex: 1 }} />
        <EpicMenu items={items} concluded={concluded} work={workItems} onOpen={item => openedEpics.push(epicIdentity(item))} onCreate={() => { created++; }} />
      </div>
      <button type="button" id="page-control">Composer</button>
    </LayerCovered.Provider>));
  try {
    render(PLAIN); await settle();
    assert(trigger().textContent === 'Create Epic' && document.querySelector('.epic-menu') === null, 'A workspace without Epics offers to create one in their place');
    trigger().click(); await settle();
    assert(createdCount() === 1 && list() === null, 'and asks to create one at once');

    render([...PLAIN, ...EPICS]); await settle();
    assert(trigger().textContent === 'Epics6' && trigger().ariaExpanded === 'false' && list() === null, `The button counts the Epics: ${trigger().textContent}`);
    const control = JSON.stringify(element('#page-control').getBoundingClientRect());
    const at = trigger().getBoundingClientRect();
    await click(at.left + 10, at.top + 10);
    assert(list() !== null && trigger().ariaExpanded === 'true', 'A click opens their list');
    assert(JSON.stringify(element('#page-control').getBoundingClientRect()) === control, 'Opening never moves the page');
    const box = (list() as HTMLElement).getBoundingClientRect();
    assert(box.top >= at.bottom && Math.abs(box.right - at.right) <= 1, `It hangs under the button, at its right end: ${JSON.stringify(box.toJSON())}`);

    const cards = [...(list() as HTMLElement).querySelectorAll<HTMLElement>('.epic-card')];
    assert(!/\bRun\b/.test(list()?.textContent ?? ''), 'Epics never offer Run');
    assert(cards.length === 6 && cards[0].textContent?.includes('#24918') === true && cards[0].textContent.includes('Open'), 'An issue Epic shows its number and state');
    assert(cards[1].textContent?.includes('ENG-1184') === true && cards[1].textContent.includes('In Progress'), 'A Jira Epic shows its key and status');
    assert(cards[1].querySelector('.epic-card__children')?.getAttribute('title') === '6 child items', 'A Jira Epic counts its children from the saved detail');
    assert(cards[0].querySelector('.epic-card__children') === null && cards[3].querySelector('.epic-card__children') === null, 'No child count without child data');
    const title = cards[3].querySelector<HTMLElement>('.epic-card__title');
    assert(title !== null && title.getBoundingClientRect().height <= 2 * 20 + 1 && cards[3].title === LONG, 'Long titles clamp to two lines with the full title on hover');
    const progress = cards[0].querySelector<HTMLElement>('.epic-card__progress');
    assert(progress !== null && cards[0].querySelector('.epic-card__done')?.textContent === '1/3', 'A card counts its done work over the work in scope');
    const [done, working] = [...progress.children].map(child => (child as HTMLElement).getBoundingClientRect().width);
    const whole = progress.getBoundingClientRect().width;
    assert(Math.abs(done - whole / 3) < 1 && Math.abs(working - whole / 3) < 1, 'The bar draws done, then working, over the planned rest; dropped work is apart');
    assert(cards[1].querySelector('.epic-card__progress, .epic-card__done') === null, 'An Epic without work shows no progress');

    const page = element('#page-control').getBoundingClientRect();
    await click(page.left + 5, page.top + 5);
    assert(list() === null, 'A click outside closes it');
    trigger().click(); await settle(); trigger().click(); await settle();
    assert(list() === null, 'The button closes what it opened');

    // The keyboard opens it from the button, Tab moves inside, and Escape returns to the button.
    element('#before').focus(); await settle();
    await key('Tab');
    assert(document.activeElement === trigger() && list() === null, 'Focus alone does not open it');
    await key('Enter');
    assert(list() !== null, 'Return opens it');
    await key('Tab');
    assert(document.activeElement?.closest('.epic-card') !== null, 'Tab moves to the first Epic');
    await key('Escape');
    assert(list() === null && document.activeElement === trigger(), 'Escape closes it and gives the keyboard back to the button');

    trigger().click(); await settle();
    named(list() as HTMLElement, 'Create Epic').click(); await settle();
    assert(createdCount() === 2 && list() === null, 'Its end offers another Epic, which puts it away');
    for (const index of [1, 0]) {
      trigger().click(); await settle();
      (list() as HTMLElement).querySelectorAll<HTMLElement>('.epic-card')[index].click(); await settle();
      assert(list() === null, 'An Epic opened from it puts it away');
    }
    assert(JSON.stringify(openedEpics) === JSON.stringify(['JIRA:4:site:1184', 'ISSUE:github.com:24918']), `Epics open their own view: ${JSON.stringify(openedEpics)}`);
    trigger().click(); await settle();
    render([...PLAIN, ...EPICS], true); await settle();
    assert(list() === null, 'A layer over the page puts it away');
    render([...PLAIN, ...EPICS]); await settle();
    assert(list() === null, 'and it stays away');

    trigger().click(); await settle();
    render(PLAIN); await settle();
    assert(list() === null && trigger().textContent === 'Create Epic', 'Unmarking the last Epic leaves only the way to make one');
    render(EPICS.slice(0, 1)); await settle();
    assert(list() === null && trigger().textContent === 'Epics1', 'A first Epic marked again is counted, its list closed');
    render(EPICS.slice(0, 2), false, ICEBERG_WORK, new Set([epicIdentity(EPICS[0])])); await settle();
    assert(trigger().textContent === 'Epics1', 'A concluded Epic leaves the list');
    render(EPICS.slice(0, 1), false, ICEBERG_WORK, new Set([epicIdentity(EPICS[0])])); await settle();
    assert(trigger().textContent === 'Create Epic', 'With every Epic concluded only the way to make one is left');

    const localEpic: WorkItemDto = { ...work('local-parent', '', 'PLANNED'), isEpic: true, title: 'Private connector cleanup', epicId: null };
    render([localEpic], false, [work('child', 'LOCAL:local-parent', 'DONE')]); await settle();
    trigger().click(); await settle();
    const localCard = element<HTMLElement>('.epic-card');
    assert(localCard.querySelector('.card-local') !== null && localCard.querySelector('.epic-card__done')?.textContent === '1/1', 'A local Epic has a Local badge and its own progress');
    localCard.click(); await settle();
    assert(openedEpics.at(-1) === 'LOCAL:local-parent', 'A local Epic opens by its stable local identity');

    render([...EPICS, ...EPICS.map(item => ({ ...item, key: `${item.key}-again` }))]); await settle();
    trigger().click(); await settle();
    const long = list() as HTMLElement;
    assert(long.getBoundingClientRect().height <= 480 && long.scrollHeight > long.clientHeight, `Many Epics scroll in it: ${long.getBoundingClientRect().height}`);
    return true;
  }
  finally { disposeRoot(); }
}
