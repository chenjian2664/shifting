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
import { afterEach, expect, it, vi } from 'vitest';
import { keepPictures, showPictures } from '../pulls/wordsPictures';
import type { Bridge } from '../types';
import { changeDraft, createWork, openDraft } from './workDrafts';

afterEach(() => { vi.unstubAllGlobals(); });

const at = 'https://github.com/user-attachments/assets/a-b';
function start(destination: 'GITHUB' | 'JIRA') {
  const [name] = keepPictures([new File(['x'], 'new-issue.png', { type: 'image/png' })]).names;
  const id = openDraft({ scope: null, byHand: true, destination, owner: 'w1' });
  showPictures(`See ![](${name})`);
  changeDraft(id, { title: 'Cut off', description: `See ![](${name})` });
  const work = { id: 'item', workspaceId: 'w1', revision: 1, links: [], title: 'Cut off', acceptanceCriteria: '' };
  const created = vi.fn(async (_workspace: string, request: { acceptanceCriteria: string }) => ({ ...work, acceptanceCriteria: request.acceptanceCriteria }));
  const bridge = { addPicture: vi.fn(async () => at), createWorkItem: created, publishWorkItem: vi.fn(async () => work), setWorkItemCloseRule: vi.fn(async () => work) };
  vi.stubGlobal('window', Object.assign(new EventTarget(), { bridge: bridge as unknown as Bridge }));
  return { id, bridge };
}

it('keeps the pictures of a new issue with its repository before the issue is made', async () => {
  const { id, bridge } = start('GITHUB'), done = vi.fn(async () => {});
  await createWork(id, done, 'owner/repo');
  expect(bridge.addPicture).toHaveBeenCalledWith('owner/repo', 1, expect.objectContaining({ mediaType: 'image/png' }), 'w1');
  expect(bridge.createWorkItem.mock.calls[0][1].acceptanceCriteria).toBe(`See ![](${at})`);
  expect(done).toHaveBeenCalledWith('item');
});

it('makes no Jira ticket whose pictures would be missing', async () => {
  const { id, bridge } = start('JIRA');
  await createWork(id, async () => {});
  expect(bridge.createWorkItem).not.toHaveBeenCalled();
  expect(bridge.addPicture).not.toHaveBeenCalled();
});
