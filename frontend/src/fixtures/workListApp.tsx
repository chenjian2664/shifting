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
import { createFixtureRoot } from './reactFixture';
import App from '../App';
import { createPreviewBridge } from '../agents/fixtures/previewBridge';
import type { RunningTask } from '../agents/runningTaskModel';
import { setPinned } from '../home/pinned';
import { prDetail } from '../pulls/fixtures/pullRequest';
import type { Bridge, InAppBrowserState, InAppBrowserTab } from '../types';
import { workspaceFixture } from '../workspaces/fixtures/workspace';
import { element, workRow } from './harness';

/** The whole app over a made-up backend, on Recent, with two pull requests and an issue pinned, three tasks at work and web pages to open. `answers` replaces some of the backend's. */
export function openWorkListApp(answers: Partial<Bridge> = {}) {
  window.localStorage.clear();
  const workspace = workspaceFixture();
  const preview = createPreviewBridge(workspace.id);
  const repo = `${workspace.monitoredOwner}/${workspace.monitoredRepo}`;
  const titles: Record<number, string> = { 7: 'Cache parsed manifests between builds', 8: 'Retry slow mirror downloads', 9: 'Mirror downloads time out' };
  const detail = (number: number) => prDetail({ repo, number, title: titles[number], htmlUrl: `https://github.com/${repo}/pull/${number}` });
  const web: InAppBrowserTab = { id: 'docs', url: 'https://example.com/docs', title: 'Docs', name: null, favicon: null, pinned: false, canGoBack: false,
    canGoForward: false, loading: false, error: null, audible: false, muted: false, spaceId: 'default', type: 'plain', history: false, zoom: 1 };
  let browser: InAppBrowserState = { tabs: [], activeTabId: null, spaces: [{ id: 'default', name: 'Work' }], linksSpace: null };
  let browserChanged: (state: InAppBrowserState) => void = () => {};
  /** Tells the app about its web pages, as the main process does. */
  const setBrowser = (next: Partial<InAppBrowserState>) => { browser = { ...browser, ...next }; browserChanged(browser); };
  const place = (id: string, step: number, last: number) => setBrowser({ tabs: browser.tabs.map(tab => tab.id === id
    ? { ...tab, step, url: `${web.url}/${step}`, canGoBack: step > 0, canGoForward: step < last } : tab) });
  const lengths = new Map<string, number>();
  const stepOf = (id: string) => browser.tabs.find(tab => tab.id === id)?.step ?? 0;
  const webPages = {
    open: (id = web.id) => setBrowser({ tabs: browser.tabs.some(tab => tab.id === id) ? browser.tabs : [...browser.tabs, { ...web, id, title: id }], activeTabId: id }),
    follow: (id = web.id) => { lengths.set(id, stepOf(id) + 1); place(id, stepOf(id) + 1, stepOf(id) + 1); },
    close: (id = web.id) => {
      if (browser.activeTabId === id) setBrowser({ activeTabId: null });
      setBrowser({ tabs: browser.tabs.filter(tab => tab.id !== id) });
    },
    active: () => browser.activeTabId,
    change: (id: string, next: Partial<InAppBrowserTab>) => setBrowser({ tabs: browser.tabs.map(tab => tab.id === id ? { ...tab, ...next } : tab) }),
    /** ⌃Tab pressed in the page, as the main process passes it on. */
    pressUsedLast: (direction: -1 | 1) => usedLast(direction),
    stepOf,
  };
  const taskId = preview.events[0].taskId;
  const running = (id: string, title: string, kind: RunningTask['kind'], pullRequestNumber: number | null): RunningTask => ({ id, targetId: id, title, kind, pullRequestNumber,
    workspaceId: workspace.id, repository: repo, status: 'RUNNING', startedAt: new Date().toISOString(), endedAt: null, expiresAt: null, branch: null, parentId: null,
    model: null, issueNumber: null, jiraKey: null, waiting: false });
  let usedLast: (direction: -1 | 1) => void = () => {};
  const stubs = {
    ...preview,
    onUsedLast: (listener: (direction: -1 | 1) => void) => { usedLast = listener; return () => {}; },
    listRunningTasks: async () => [running(taskId, 'Explain the overflow check', 'TASK', null), running('review-1', 'Check the retry limits', 'REVIEW', 12),
      running('pick-1', 'Backport the retry fix', 'CHERRY_PICK', null)],
    listHostingAccounts: async () => [],
    hasPat: async () => true,
    getSetupPreferences: async () => ({ step: 'COMPLETE' as const, assistantEnabled: false }),
    getInAppBrowserState: async () => browser,
    onInAppBrowserState: (listener: (state: InAppBrowserState) => void) => { browserChanged = listener; return () => {}; },
    mountInAppBrowser: async () => {},
    setInAppBrowserBounds: async () => {},
    unmountInAppBrowser: async () => {},
    setInAppBrowserAppFocus: async () => {},
    getWindowState: async () => ({ fullScreen: false, focused: true }),
    hideInAppBrowser: async () => setBrowser({ activeTabId: null }),
    selectInAppBrowserTab: async (id: string) => setBrowser({ activeTabId: id }),
    inAppGoBack: async (id: string) => place(id, stepOf(id) - 1, lengths.get(id) ?? 0),
    inAppGoForward: async (id: string) => place(id, stepOf(id) + 1, lengths.get(id) ?? 0),
    setPrAttentionHandled: async () => {},
    setPrAttentionPinned: async () => {},
    stopFindInPage: async () => {},
    listJiraConnections: async () => [],
    listJiraAttention: async () => [],
    listWorkspaces: async () => [workspace],
    getWorkspace: async () => workspace,
    fetchRecentChanges: async () => [],
    fetchRecent: async () => ({ day: null, rows: [], nextCursor: null, endOfWindow: true, activeDays: [], retentionDays: 14 }),
    fetchAttentionPrs: async () => ({ etag: null, prs: [] }),
    getUserProfile: async () => { throw new Error('No profile in this fixture'); },
    getWorkspaceHostingViewer: async () => null,
    fetchWorkspaceHostingAttention: async () => ({ login: null, pullRequests: [] }),
    fetchPrs: async () => ({ pullRequests: [], page: 0, pageSize: 50, totalPullRequests: 0, openPullRequests: 0, hasMore: false }),
    findStoredPullRequest: async () => null,
    findAgentReview: async () => null,
    findPullRequestTask: async () => null,
    listAgentReviews: async () => [],
    listLocalReviewComments: async () => [],
    fetchPullRequestDetailByRef: async (_repo: string, number: number) => detail(number),
    refreshPullRequestDetailByRef: async (_repo: string, number: number) => ({ full: true as const, detail: detail(number), status: null }),
    refreshAllPullRequestDetailByRef: async (_repo: string, number: number) => detail(number),
    fetchPrDiffFiles: async () => [],
    fetchPrDiffCommits: async () => [],
    recordRecentTouch: async () => {},
    fetchGitHubIssuePreview: async () => ({ title: titles[9], body: '', author: 'carol', labels: [], updatedAt: '2026-09-21T00:00:00Z', state: 'open', pullRequest: false,
      htmlUrl: `https://github.com/${repo}/issues/9`, authorAvatarUrl: '' }),
    ...answers,
  };
  // Anything else the App asks for on the way: listeners subscribe to nothing, reads fail as an offline backend's would.
  window.bridge = new Proxy(stubs, {
    get: (target, key) => key in target ? target[key as keyof typeof target]
      : typeof key === 'string' && key.startsWith('on') ? () => () => {} : async () => { throw new Error(`No ${String(key)} in this fixture`); },
  }) as unknown as Bridge;
  for (const number of [7, 8]) {
    setPinned({ key: `${repo}#${number}`, title: titles[number], reference: `#${number}`, target: { kind: 'pull', repo, number, workspaceId: workspace.id } }, true);
  }
  setPinned({ key: `${repo}#9`, title: titles[9], reference: '#9', target: { kind: 'issue', repo, number: 9, workspaceId: workspace.id } }, true);
  window.history.replaceState(null, '', '#/recent');
  const { root, dispose } = createFixtureRoot();
  flushSync(() => root.render(<App />));
  const pinnedRow = (number: number) => workRow(titles[number], element('section[aria-label="Pinned"]'));
  return { workspace, preview, repo, titles, taskId, stubs, webPages, dispose, pinnedRow, openPin: (number: number) => pinnedRow(number).click() };
}
