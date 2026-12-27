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
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pr } from '../pulls/fixtures/pullRequest';
import { previewTask } from './fixtures/previewBridge';
import { endedWith, TaskEndLine } from './TaskEnd';

describe('how an ended task ended', () => {
  beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-10T12:00:00Z') }); });
  afterEach(() => { vi.useRealTimers(); });
  const merged = pr({ number: 40, state: 'merged', mergedAt: '2026-12-09T10:00:00Z', updatedAt: '2026-12-10T11:00:00Z' });
  const closed = pr({ number: 41, state: 'closed', closedAt: '2026-12-03T12:00:00Z', updatedAt: '2026-12-10T11:30:00Z' });
  const task = { ...previewTask('ws', 'task'), laneId: 'codex', state: 'COMPLETED' as const, terminalAt: '2026-12-03T12:00:00Z', updatedAt: '2026-12-10T10:00:00Z' };
  const words = (pull: Parameters<typeof TaskEndLine>[0]['pull']) => renderToStaticMarkup(<TaskEndLine task={task} pull={pull} />).replace(/<title>[^<]*<\/title>|<[^>]+>/g, '');

  it('names the pull request that merged or closed last, and none while one is open', () => {
    expect(endedWith([closed, merged])).toBe(merged);
    expect(endedWith([closed])).toBe(closed);
    expect(endedWith([merged, pr({ number: 42, state: 'open' })])).toBeNull();
    expect(endedWith([])).toBeNull();
  });

  it('says how long ago within a week, then the day', () => {
    expect(words(merged)).toBe('#40 merged yesterday');
    expect(words(closed)).toBe('#41 closed Dec 3');
    expect(words(null)).toBe('Codex · ended Dec 3');
  });
});
