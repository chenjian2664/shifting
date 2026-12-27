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
import { expect, it } from 'vitest';
import type { GoalItemDto, WorkItemDto } from './contracts';
import { LinkedWork } from './LinkedWork';

it('draws a linked pull request with the icon of where it stands', () => {
  const pull = (status: string): GoalItemDto => ({ kind: 'PULL_REQUEST', key: 'owner/repository#7', label: '#7', title: 'Fix the reader', state: status === 'Merged' ? 'MERGED' : 'WORKING', status,
    blocked: false, url: null, activity: null, addedAt: '2026-09-20T00:00:00Z' });
  const mark = (status: string) => /card-src is-pr[^"]*"><svg[^>]*class="lucide (lucide-[\w-]+)/.exec(renderToStaticMarkup(<LinkedWork work={{ links: [pull(status)] } as WorkItemDto} onChanged={async () => {}} />))?.[1];
  expect(['Open', 'Draft', 'Merged', 'Closed'].map(mark)).toEqual(['lucide-git-pull-request', 'lucide-git-pull-request-draft', 'lucide-git-merge', 'lucide-git-pull-request-closed']);
});
