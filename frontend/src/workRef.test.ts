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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOSED_TICKET, EARLIER, ISSUE, MAIL, PAGE, PULL, TICKET, workRef } from './fixtures/workRefs';
import { ZOOM_REFERENCE } from './githubReference';
import type { WorkRefDto } from './types';
import { workRefNode, type RefPage } from './workRef';

const HERE: RefPage = { repo: 'Owner/Repo', workspaceId: 'ws' };
const label = (ref: WorkRefDto, page?: RefPage) => workRefNode(ref, page).label;

describe('workRefNode', () => {
  it('names a thing in short, and the rest in its preview', () => {
    expect([PAGE, TICKET, ISSUE, PULL, EARLIER].map(ref => label(ref, HERE))).toEqual(['Upload limits', 'DEMO-7', '#31', '#12', 'Why do uploads fail?']);
    expect([label(ISSUE), label(workRef('pull', 'group/team/service!7'), HERE), label(workRef('pull', 'Owner/repo!7'), HERE)]).toEqual(['repo#31', 'service!7', '!7']);
    // Without a title it goes by its name, which is an address for a page.
    expect([workRef('page', 'https://wiki.demo.example/limits/'), workRef('slack', 'Slack, #support', '', { address: 'https://demo.slack.example/archives/C1/p1' }), CLOSED_TICKET].map(ref => label(ref)))
      .toEqual(['wiki.demo.example/limits', 'Slack, #support', 'DEMO-9']);
    // The name of an email says nothing.
    expect([label(MAIL), label(workRef('mail', 'mail:p1:t1', '', { facts: 'Google sign-in ended' }))]).toEqual(['Uploads fail over 10 MB', 'An email']);
    // With several Jira sites a ticket goes by its address, and GitHub's numbers do not say what they are.
    expect([workRef('jira', 'https://demo.atlassian.net/browse/DEMO-7', 'Uploads fail'), workRef('link', 'owner/repo#31'), workRef('link', 'https://wiki.demo.example/a#12')].map(ref => label(ref, HERE)))
      .toEqual(['DEMO-7', '#31', 'wiki.demo.example/a#12']);
    expect(workRefNode(ISSUE, HERE).preview).toEqual({ title: 'Blank error on a large upload', meta: 'owner/repo · open · 14 comments', opens: 'Opens the issue' });
    expect(workRefNode(PAGE).preview).toEqual({ title: 'Upload limits', meta: 'wiki.demo.example · read 14:02 · 84 links', opens: 'Opens in the browser' });
  });

  it('takes its icon from its kind and state, and shows a kind it does not know as a link', () => {
    expect([PAGE, TICKET, PULL, EARLIER, workRef('work', 'work:1'), workRef('epic', 'epic:LOCAL:1'), workRef('slack', 'slack:1'), MAIL, workRef('board', 'board:1')].map(ref => workRefNode(ref).kind))
      .toEqual(['page', 'jira', 'pr', 'task', 'workitem', 'epic', 'slack', 'mail', 'link']);
    expect([workRefNode(PULL).state, workRefNode(ISSUE).state, workRefNode(TICKET).state, workRefNode(workRef('pull', 'owner/repo#1', '', { state: 'locked' })).state]).toEqual(['merged', 'open', undefined, undefined]);
  });

  describe('opens', () => {
    const opened: unknown[] = [];
    const openInAppBrowser = vi.fn(async (href: string) => { opened.push(href); });
    beforeEach(() => {
      opened.length = 0;
      vi.stubGlobal('window', { dispatchEvent: (event: CustomEvent) => { if (event.type === ZOOM_REFERENCE) opened.push(event.detail); }, bridge: { openInAppBrowser, listJiraConnections: async () => [],
        listWorkspaces: async () => [], fetchPullRequestDetailByRef: async () => ({ title: 'Stream uploads to disk', repo: 'owner/repo' }) } });
    });
    afterEach(() => { vi.unstubAllGlobals(); });
    const open = async (ref: WorkRefDto, page: RefPage = HERE) => {
      const { onOpen } = workRefNode(ref, page);
      if (onOpen === undefined) return undefined;
      opened.length = 0;
      onOpen();
      await vi.waitFor(() => { expect(opened).toHaveLength(1); });
      return opened[0];
    };

    it('what Shifting has over the page', async () => {
      expect(await open(EARLIER)).toEqual({ kind: 'task', workspaceId: 'ws', taskId: 'why' });
      expect(await open(workRef('work', 'work:limit', '', { workspaceId: 'ws' }))).toEqual({ kind: 'work', workspaceId: 'ws', itemId: 'limit' });
      expect(await open(workRef('epic', 'epic:LOCAL:limit', '', { workspaceId: 'ws' }))).toEqual({ kind: 'work', workspaceId: 'ws', itemId: 'limit' });
    });

    it('the page’s own repository without asking the host, and others by their address', async () => {
      expect(await open(ISSUE)).toEqual({ kind: 'issue', repo: 'owner/repo', number: 31, workspaceId: 'ws' });
      expect(await open(workRef('pull', 'owner/repo!12', '', { address: 'https://gitlab.demo.example/owner/repo/-/merge_requests/12' }))).toEqual({ kind: 'pull', repo: 'owner/repo', number: 12, workspaceId: 'ws' });
      expect(await open(PULL, {})).toEqual({ kind: 'pull', repo: 'owner/repo', number: 12 });
      expect(await open(workRef('pull', 'owner/service!12', '', { address: 'https://gitlab.demo.example/owner/service/-/merge_requests/12' }))).toBe('https://gitlab.demo.example/owner/service/-/merge_requests/12');
    });

    it('a number of another repository on the page’s host, though it was saved without an address', async () => {
      const service = workRef('issue', 'owner/service#9');
      const gitlab: RefPage = { ...HERE, server: { provider: 'GITLAB', webBaseUrl: 'https://gitlab.demo.example' } };
      expect([workRefNode(service, HERE).href, workRefNode(service, gitlab).href, workRefNode(workRef('pull', 'group/team/service!7'), gitlab).href, workRefNode(workRef('pull', 'group/team/service!7'), HERE).href])
        .toEqual(['https://github.com/owner/service/issues/9', 'https://gitlab.demo.example/owner/service/-/issues/9', 'https://gitlab.demo.example/group/team/service/-/merge_requests/7', undefined]);
      expect(await open(service, gitlab)).toBe('https://gitlab.demo.example/owner/service/-/issues/9');
    });

    it('a number that is an issue or a pull request as what GitHub says it is', async () => {
      const either = workRef('link', 'owner/repo#12');
      expect([workRefNode(either, HERE).href, workRefNode(either, HERE).preview?.opens]).toEqual(['https://github.com/owner/repo/issues/12', undefined]);
      expect(await open(either)).toEqual({ kind: 'pull', repo: 'owner/repo', number: 12 });
    });

    it('a page, an email, a ticket no connected site has and an Epic that is one in the browser', async () => {
      expect(await open(PAGE)).toBe('https://wiki.demo.example/upload-limits');
      expect(await open(MAIL)).toBe('https://mail.google.com/mail/?authuser=ana%40demo.example#all/t1');
      expect(await open(TICKET)).toBe('https://demo.atlassian.net/browse/DEMO-7');
      expect(await open(workRef('epic', 'epic:JIRA:4:demo:7', '', { workspaceId: 'ws', address: 'https://demo.atlassian.net/browse/DEMO-1' }))).toBe('https://demo.atlassian.net/browse/DEMO-1');
    });

    it('nothing by an address that is no web page, or without one', async () => {
      expect([workRefNode(workRef('page', 'x', 'x', { address: 'javascript:alert(1)' })), workRefNode(workRef('slack', 'slack:card', '#support'))].map(({ href, onOpen }) => [href, onOpen]))
        .toEqual([[undefined, undefined], [undefined, undefined]]);
    });
  });
});
