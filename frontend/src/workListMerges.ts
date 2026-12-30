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
import type { WorkItemData } from '@shifting/ui/slate';
import { DAY, HOUR } from './recent/focus';

export interface WorkRow extends WorkItemData {
  pullKey?: string;
  mergedAt?: string | null;
  hasReply?: boolean;
  live?: boolean;
  children?: WorkRow[];
}

export type SelectedPull = { pullKey: string; section?: string; muted?: boolean };

/** Keep the selected PR in its group across a merge or deadline, until the user leaves it. */
export function retireMerged(items: WorkRow[], now: number, selected: SelectedPull | null) {
  let current: SelectedPull | null = null;
  let next = Infinity;
  const visible: WorkRow[] = [];
  const workingIds = new Set<string>();

  function place(item: WorkRow, reading = false): WorkRow | null {
    if (item.state !== 'merged' || item.live || item.section === 'pinned') return item;
    if (reading && selected && item.pullKey === selected.pullKey) return { ...item, ...selected };
    if (item.hasReply) return { ...item, section: 'focus' };

    const merged = Date.parse(item.mergedAt ?? '');
    // Without a merge time we can dim the title, but cannot schedule retirement.
    if (!Number.isFinite(merged)) return { ...item, muted: true };
    if (now >= merged + DAY) return null;
    const folded = now >= merged + HOUR;
    next = Math.min(next, merged + (folded ? DAY : HOUR));
    return { ...item, muted: true, section: folded ? 'merged' : item.section };
  }

  function visit(item: WorkRow, parent?: WorkRow | null) {
    const reading = item.selected || item.tasks?.some(task => task.selected);
    // A task follows its parent. A split with its own PR retires independently.
    const placed = parent !== undefined && item.kind !== 'pr'
      ? parent && { ...item, section: parent.section }
      : place(item, reading);
    const row: WorkRow | null = placed && { ...placed, children: [] };
    if (row) {
      if (parent && row.section === parent.section) parent.children?.push(row);
      else visible.push(row);
      if (reading && row.pullKey && row.state) current = { pullKey: row.pullKey, section: row.section, muted: row.muted };
      if (row.section === 'working') {
        if (row.kind === 'task') workingIds.add(row.id);
        for (const task of row.tasks ?? []) if (task.id) workingIds.add(task.id);
      }
    }
    for (const child of item.children ?? []) visit(child, row);
  }

  for (const item of items) visit(item);
  return { visible, workingIds, next, current };
}
