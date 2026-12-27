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
import { describe, expect, it } from 'vitest';
import { pr } from '../pulls/fixtures/pullRequest';
import type { PullRequestDto } from '../types';
import { pullRequestItem } from './attention';
import { myWorkItems, workRows, type WorkRow } from './work';
import { GROUPS, WorkGroups } from './WorkRows';

const DAY_MS = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
const rowsOf = (...pulls: Partial<PullRequestDto>[]): WorkRow[] => workRows(myWorkItems({ tasks: [], activity: {}, work: [], viewerLogin: 'me', ended: true,
  candidates: pulls.map((pull, index) => pullRequestItem(pr({ repo: 'owner/repository', number: index + 1, author: 'me', state: 'open', updatedAt: ago(0), ...pull }))) }));
const drawn = (rows: WorkRow[]) => renderToStaticMarkup(<WorkGroups list={{ current: null }} view="all" rows={rows} groups={GROUPS} only={null} onOnly={() => {}} finding={false}
  selected={null} onSelect={() => {}} stepOf={() => null} />);
const states = (html: string) => [...html.matchAll(/class="mw-row__state[^>]*>([^<]*)</g)].map(([, text]) => text);
const keys = (html: string) => [...html.matchAll(/class="mw-row__ref"[^>]*><span>([^<]*)<\/span><span>([^<]*)</g)].map(([, name, number]) => [name, number]);

describe('My work’s rows', () => {
  it('leave out what their heading says, but not where else they stand', () => {
    const [draft, running] = rowsOf({ draft: true }, { draft: true });
    expect(states(drawn([draft, { ...running, group: 'run' }]))).toEqual(['Draft', '']);
    expect(states(drawn([{ ...draft, group: 'nopr', state: { text: 'Open issue', tone: 'neutral' } }]))).toEqual(['Open issue']);
  });

  it('part a key where its name can go and its number stays', () => {
    const [row] = rowsOf({});
    expect(keys(drawn([row, { ...row, key: 'ticket', ref: 'ENG-12' }, { ...row, key: 'local', ref: 'reader-2' }]))).toEqual([['repository ', '#1'], ['', 'ENG-12'], ['reader-2', '']]);
  });

  it('say how much of the merged work is new only when some is older', () => {
    const merged = (days: number) => ({ state: 'merged', mergedAt: ago(days), updatedAt: ago(days) });
    expect(drawn(rowsOf(merged(0)))).not.toContain('this week');
    expect(drawn(rowsOf(merged(0), merged(40)))).toContain('1 this week');
  });
});
