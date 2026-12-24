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

import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { JiraLocation, JiraQuery } from './contracts';
import { registerJiraIpc, type JiraMainHost } from './main';
import { createJiraBridge } from './preload';

function connect() {
  const handlers = new Map<string, Parameters<JiraMainHost['ipc']['handle']>[1]>();
  const requests = vi.fn<[path: string, init?: RequestInit], unknown>(() => ({ ok: true }));
  registerJiraIpc({
    ipc: { handle: (channel, handler) => { handlers.set(channel, handler); } },
    backend: async <T,>(path: string, init?: RequestInit): Promise<T> => requests(path, init) as T,
  });
  const bridge = createJiraBridge({ invoke: async (channel, ...args: unknown[]) => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`Unregistered Jira channel: ${channel}`);
    return handler({} as IpcMainInvokeEvent, ...args);
  } });
  return { bridge, requests };
}

const location: JiraLocation = { connectionId: 'account / one', cloudId: 'site?two', issueId: 'issue#3' };
const place = { connectionId: location.connectionId, cloudId: location.cloudId };
const sitePath = '/api/jira/connections/account%20%2F%20one/sites/site%3Ftwo';
const issuePath = `${sitePath}/issues/issue%233`;

describe('Jira desktop boundary', () => {
  it('keeps encoded identity and cache/automatic refresh semantics through preload and main', async () => {
    const { bridge, requests } = connect();
    await bridge.getJiraIssue(location);
    expect(requests).toHaveBeenLastCalledWith(issuePath, { method: 'GET' });
    await bridge.getJiraIssue(location, true, true);
    expect(requests).toHaveBeenLastCalledWith(`${issuePath}/refresh?automatic=true`, { method: 'POST' });
    const query: JiraQuery = { boardId: 7, sprintIds: [8, 9], sprints: 'ACTIVE', mine: false, people: ['712020:dana'], team: null, completed: true };
    await bridge.listJiraIssues(place, query, true, 'a+b / c');
    const [path, init] = requests.mock.calls[requests.mock.calls.length - 1];
    expect(path).toBe(`${sitePath}/issues/refresh`);
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify({ query, nextPageToken: 'a+b / c' }), signal: expect.any(AbortSignal) });
    await bridge.listJiraIssues(place, query);
    expect(requests).toHaveBeenLastCalledWith(`${sitePath}/issues`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, nextPageToken: null }) });
  });

  it('reads news from what is saved unless asked to refresh, and marks tickets as seen', async () => {
    const { bridge, requests } = connect();
    const body = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ issueIds: ['1', '2'] }) };
    await bridge.readJiraNews(place, ['1', '2']);
    expect(requests).toHaveBeenLastCalledWith(`${sitePath}/news`, body);
    await bridge.readJiraNews(place, ['1', '2'], true);
    expect(requests).toHaveBeenLastCalledWith(`${sitePath}/news?refresh=true`, { ...body, signal: expect.any(AbortSignal) });
    await bridge.markJiraSeen(place, ['1', '2']);
    expect(requests).toHaveBeenLastCalledWith(`${sitePath}/looks`, body);
  });

  it('preserves stale-write and retry identity across comment and transition requests', async () => {
    const { bridge, requests } = connect();
    await bridge.transitionJiraIssue(location, 'done', { resolution: { id: 'fixed' } }, 'version-1');
    expect(requests).toHaveBeenLastCalledWith(`${issuePath}/transitions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transitionId: 'done', fields: { resolution: { id: 'fixed' } }, expectedUpdatedAt: 'version-1' }),
    });
    await bridge.commentJiraIssue(location, '@Sam Lee reply', 'stable-operation', 'comment/parent', { '@Sam Lee': 'sam' });
    expect(requests).toHaveBeenLastCalledWith(`${issuePath}/comments`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: '@Sam Lee reply', mentions: { '@Sam Lee': 'sam' }, operationId: 'stable-operation', parentId: 'comment/parent' }),
    });
    await bridge.editJiraComment(location, 'comment/one', 'Edited', 'version-2', {});
    expect(requests).toHaveBeenLastCalledWith(`${issuePath}/comments/comment%2Fone`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'Edited', mentions: {}, expectedUpdated: 'version-2' }),
    });
  });

  it('reads assigned workspace tickets independently of board filters', async () => {
    const { bridge, requests } = connect();
    await bridge.listWorkspaceJiraIssues('workspace / one');
    expect(requests).toHaveBeenLastCalledWith('/api/jira/workspaces/workspace%20%2F%20one/issues', { method: 'GET' });
    await bridge.listWorkspaceJiraIssues('workspace / one', true);
    expect(requests).toHaveBeenLastCalledWith('/api/jira/workspaces/workspace%20%2F%20one/issues/refresh', { method: 'POST', signal: expect.any(AbortSignal) });
  });

  it('finds sprints, boards, people and tickets on the chosen site', async () => {
    const { bridge, requests } = connect();
    await bridge.findJiraBoards(place, 'pro & co');
    expect(requests).toHaveBeenLastCalledWith(`${sitePath}/boards?name=pro+%26+co`, undefined);
    await bridge.findJiraPeople(place, 'dana');
    expect(requests).toHaveBeenLastCalledWith(`${sitePath}/people?name=dana`, undefined);
    await bridge.listJiraSprints(place, null);
    expect(requests).toHaveBeenLastCalledWith(`${sitePath}/sprints`, { method: 'GET' });
    await bridge.listJiraSprints(place, 7, true);
    expect(requests).toHaveBeenLastCalledWith(`${sitePath}/sprints/refresh?boardId=7`, { method: 'POST' });
    await bridge.refreshJiraIssueByKey(location.connectionId, location.cloudId, 'ENG-999');
    expect(requests).toHaveBeenLastCalledWith(`${sitePath}/keys/ENG-999/refresh`, { method: 'POST' });
  });

  it('unlinks only the task displayed on the selected ticket', async () => {
    const { bridge, requests } = connect();
    await bridge.unlinkJiraTask(location, 'task / one');
    expect(requests).toHaveBeenLastCalledWith(`${issuePath}/task/task%20%2F%20one`, { method: 'DELETE' });
  });
});
