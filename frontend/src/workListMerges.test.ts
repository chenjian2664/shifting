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
import { expect, it } from 'vitest';
import { retireMerged, type WorkRow } from './workListMerges';

const HOUR = 3_600_000;
const merge = Date.parse('2026-01-02T10:00:00Z');
const pull = (id: string, fields: Partial<WorkRow> = {}): WorkRow => ({
  id, kind: 'pr', pullKey: id, title: id, state: 'merged', section: 'working', mergedAt: new Date(merge).toISOString(),
  tasks: [{ id: `task:${id}`, kind: 'code', title: 'Update the tests' }], ...fields,
});

it('uses the exact time of the merge, across both handoffs and a restart', () => {
  const row = pull('change');
  const at = (elapsed: number) => retireMerged([row], merge + elapsed, null);
  expect(at(HOUR - 1).visible).toMatchObject([{ section: 'working', muted: true }]);
  expect(at(HOUR - 1).next).toBe(merge + HOUR);
  expect(at(HOUR).visible).toMatchObject([{ section: 'merged', muted: true }]);
  expect(at(HOUR).next).toBe(merge + 24 * HOUR);
  expect(at(24 * HOUR - 1).visible).toHaveLength(1);
  expect(at(24 * HOUR).visible).toEqual([]);
  expect(at(24 * HOUR).next).toBe(Infinity);
});

it('leaves pins, live work, unmerged PRs and unknown merge times visible', () => {
  const items = [pull('pin', { section: 'pinned' }), pull('active', { live: true }), pull('closed', { state: 'closed', mergedAt: null }),
    pull('missing', { mergedAt: null }), pull('invalid', { mergedAt: 'unknown' }), pull('old')];
  const { visible, workingIds } = retireMerged(items, merge + 30 * HOUR, null);
  expect(visible.map(item => item.id)).toEqual(['pin', 'active', 'closed', 'missing', 'invalid']);
  expect(visible.filter(item => item.muted).map(item => item.id)).toEqual(['missing', 'invalid']);
  expect([...workingIds]).toEqual(['task:active', 'task:closed', 'task:missing', 'task:invalid']);
});

it('keeps the selected PR where it was at merge and at expiry without reviving an old PR opened from search', () => {
  const selected = pull('selected', { selected: true });
  const open = retireMerged([{ ...selected, state: 'open', mergedAt: null }], merge - 1, null);
  const held = retireMerged([{ ...selected, section: 'focus' }], merge + 24 * HOUR, open.current);
  expect(held.visible).toMatchObject([{ section: 'working', state: 'merged' }]);
  expect(held.visible[0].muted).toBeFalsy();
  expect(retireMerged([{ ...selected, selected: false }], merge + 24 * HOUR, held.current).visible).toEqual([]);
  expect(retireMerged([selected], merge + 24 * HOUR, null).visible).toEqual([]);
});

it('keeps a post-merge reply in Focus while it is unread, without restarting the clock', () => {
  const items = [pull('reply', { hasReply: true }), pull('read')];
  const { visible, workingIds, next } = retireMerged(items, merge + 30 * HOUR, null);
  expect(visible).toMatchObject([{ id: 'reply', section: 'focus' }]);
  expect(visible[0].muted).toBeFalsy();
  expect(workingIds.size).toBe(0);
  expect(next).toBe(Infinity);
});

it('retires a split PR independently and keeps its open work out of the retired group', () => {
  const split = pull('split', { children: [pull('open', { state: 'open', mergedAt: null })] });
  const parent = pull('parent', { state: 'open', mergedAt: null, children: [split] });
  const folded = retireMerged([parent], merge + HOUR, null);
  expect(folded.visible.map(item => [item.id, item.section])).toEqual([['parent', 'working'], ['split', 'merged'], ['open', 'working']]);
  expect(folded.workingIds).toEqual(new Set(['task:open', 'task:parent']));
  const retired = retireMerged([parent], merge + 24 * HOUR, null);
  expect(retired.visible.map(item => item.id)).toEqual(['parent', 'open']);
  expect(retired.visible[0].children).toEqual([]);
  expect(parent.children).toEqual([split]);
});
