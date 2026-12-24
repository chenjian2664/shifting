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
import { pr, prDetail } from './pullRequest';
import type { Bridge, PullRequestDetailDto, PullRequestDetailRefreshDto } from '../../types';
import { assert, settle, until } from '../../fixtures/harness';
import { ZOOM_REFERENCE } from '../../githubReference';
import { FOCUS_REFRESH_GAP, REOPEN_AFTER_HIDDEN, usePullRequestDetail, type PullRequestDetailSource } from '../usePullRequestDetail';

const cached = prDetail({
  id: 7, repo: 'owner/repo', number: 7, title: 'Cached PR', htmlUrl: null,
  mergeable: null, mergeableState: null, author: 'alice', updatedAt: '2026-01-01T00:00:00Z',
  body: '',
  ciStatus: 'PENDING',
  viewerCanWrite: false,
});

export async function run(): Promise<string> {
  const originalBridge = window.bridge;
  const originalTimeout = window.setTimeout;
  const originalClearTimeout = window.clearTimeout;
  const originalNow = Date.now;
  const hidden = Object.getOwnPropertyDescriptor(document, 'hidden');
  let invisible = false;
  let now = Date.parse('2026-01-02T00:00:00Z');
  let timerId = 0;
  const timers = new Map<number, { at: number; call: () => void }>();
  window.setTimeout = ((handler: TimerHandler, delay = 0) => {
    assert(typeof handler === 'function', 'Timers must use functions');
    const id = ++timerId;
    timers.set(id, { at: now + delay, call: () => handler() });
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = id => { if (typeof id === 'number') timers.delete(id); };
  Date.now = () => now;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => invisible });
  const firstRead = Promise.withResolvers<PullRequestDetailDto>();
  const calls: { checksOnly: boolean; opened: boolean; answer: ReturnType<typeof Promise.withResolvers<PullRequestDetailRefreshDto>> }[] = [];
  let manualCalls = 0;
  const bridge = {
    fetchPullRequestDetailByRef: async () => firstRead.promise,
    refreshPullRequestDetailByRef: (_repo, _number, checksOnly, opened) => {
      const answer = Promise.withResolvers<PullRequestDetailRefreshDto>();
      calls.push({ checksOnly: checksOnly === true, opened: opened === true, answer });
      return answer.promise;
    },
    refreshAllPullRequestDetailByRef: async () => { manualCalls++; return cached; },
  } satisfies Pick<Bridge, 'fetchPullRequestDetailByRef' | 'refreshPullRequestDetailByRef' | 'refreshAllPullRequestDetailByRef'>;
  Object.assign(window, { bridge });
  const { host, root, dispose } = createFixtureRoot();
  let source: PullRequestDetailSource | undefined;
  function Probe({ active }: { active: boolean }) {
    source = usePullRequestDetail({ repo: cached.repo, number: cached.number }, { active });
    return <div>{source.detail?.title}</div>;
  }
  const settle = async () => {
    await new Promise<void>(resolve => originalTimeout(resolve, 0));
    await new Promise<void>(resolve => originalTimeout(resolve, 0));
  };
  const advance = async (milliseconds: number) => {
    now += milliseconds;
    for (const [id, timer] of [...timers]) {
      if (timer.at <= now) { timers.delete(id); timer.call(); }
    }
    await settle();
  };
  const complete = async (index: number, ciStatus: PullRequestDetailDto['ciStatus'] = 'PENDING') => {
    calls[index].answer.resolve({ full: true, detail: { ...cached, title: 'Refreshed PR', ciStatus }, status: null });
    await settle();
  };
  const activity = (version: number, requestedReviewers: string[] = []) => window.dispatchEvent(new CustomEvent('shifting:pr-attention-updated', {
    detail: [pr({ id: cached.id, repo: cached.repo, number: 7, updatedAt: cached.updatedAt ?? '', activityAt: String(version), ciStatus: 'PENDING',
      commentCount: version, headPushedAt: null, reviewDecision: null, requestedReviewers })],
  }));
  try {
    flushSync(() => root.render(<Probe active />));
    await settle();
    assert(Number(calls.length) === 0, 'The stored snapshot must load before any foreground refresh');
    firstRead.resolve(cached);
    await settle();
    assert(host.textContent === 'Cached PR', 'Cached detail must render before the remote response');
    await advance(0);
    assert(Number(calls.length) === 1 && !calls[0].checksOnly && calls[0].opened, 'Opening must request fresh discussion after showing cached detail');
    await advance(60_000);
    assert(Number(calls.length) === 1, 'A slow refresh must not overlap another poll');
    await complete(0);
    assert(String(host.textContent) === 'Refreshed PR', 'The opening response must replace the cached detail without another click');
    await advance(29_999);
    assert(Number(calls.length) === 1, 'Pending CI must wait thirty seconds');
    await advance(1);
    assert(Number(calls.length) === 2 && calls[1].checksOnly && !calls[1].opened, 'Pending CI must use the checks-only path');
    await complete(1);
    await advance(30_000);
    assert(Number(calls.length) === 3 && !calls[2].checksOnly && !calls[2].opened, 'Periodic metadata refresh must keep the slower discussion freshness');
    await complete(2, 'PASSING');
    await advance(30_000);
    assert(Number(calls.length) === 3, 'Settled CI must stop thirty-second checks');
    await advance(30_000);
    assert(Number(calls.length) === 4 && !calls[3].checksOnly && !calls[3].opened, 'Settled PRs keep polling without repeatedly requesting opening freshness');
    await complete(3);
    activity(1);
    await advance(0);
    assert(Number(calls.length) === 4, 'An unchanged initial attention snapshot must not refresh again');
    activity(2);
    await advance(0);
    assert(Number(calls.length) === 5 && !calls[4].checksOnly, 'Known activity must refresh discussion immediately');
    activity(3);
    await advance(0);
    assert(Number(calls.length) === 5, 'Activity arriving during a refresh must wait for it');
    await complete(4);
    await advance(0);
    assert(Number(calls.length) === 6, 'One newer activity observed in flight must be checked afterward');
    const manual = source?.refresh();
    await settle();
    assert(Number(manualCalls) === 0, 'Manual refresh must join the foreground request boundary');
    await complete(5);
    await manual;
    assert(Number(manualCalls) === 1, 'Explicit full refresh must run after the in-flight request');
    flushSync(() => root.render(<Probe active={false} />));
    await advance(120_000);
    assert(Number(calls.length) === 6, 'A hidden PR surface must stop polling');
    flushSync(() => root.render(<Probe active />));
    await settle(); await advance(0);
    assert(Number(calls.length) === 7 && calls[6].opened, 'Returning to the PR must request fresh discussion again');
    await complete(6);
    invisible = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(120_000);
    assert(Number(calls.length) === 7, 'An invisible window must make no foreground calls');
    invisible = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(0);
    assert(Number(calls.length) === 8 && !calls[7].opened, 'A short switch away and back must ask only for what changed');
    await complete(7);
    invisible = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(REOPEN_AFTER_HIDDEN);
    invisible = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(0);
    assert(Number(calls.length) === 9 && calls[8].opened, 'Returning after a long absence must request fresh discussion again');
    const resetAt = now + 120_000;
    calls[8].answer.reject(new Error(`GitHub core API rate limit reached; retry after ${new Date(resetAt).toISOString()}`));
    await settle();
    assert(source?.error === null, 'A failed background poll must not report over the detail on screen');
    activity(4); activity(5);
    await advance(60_000);
    assert(Number(calls.length) === 9, 'Known updates must respect the reported rate-limit pause');
    await advance(61_000);
    assert(Number(calls.length) === 10 && calls[9].opened, 'Opening freshness must survive a failed request and the rate-limit pause');
    await complete(9);
    window.dispatchEvent(new CustomEvent(ZOOM_REFERENCE, { detail: { kind: 'pull', repo: cached.repo, number: 8 } }));
    await advance(0);
    assert(Number(calls.length) === 10, 'Opening a different PR must not refresh this one');
    window.dispatchEvent(new CustomEvent(ZOOM_REFERENCE, { detail: { kind: 'pull', repo: cached.repo, number: cached.number } }));
    await advance(0);
    assert(Number(calls.length) === 11 && calls[10].opened, 'Clicking a notification for an already visible PR must request opening freshness');
    await complete(10);
    window.dispatchEvent(new Event('focus'));
    await advance(0);
    assert(Number(calls.length) === 11, 'Focus soon after a discussion read must not read it again');
    await advance(FOCUS_REFRESH_GAP);
    window.dispatchEvent(new Event('focus'));
    await advance(0);
    assert(Number(calls.length) === 12 && !calls[11].checksOnly && !calls[11].opened,
      'Focus after the gap must read the pull request again, asking only for what changed');
    await complete(11);
    activity(5, ['alice', 'team/reviewers']);
    await advance(0);
    assert(Number(calls.length) === 13 && calls[12].opened, 'A reviewer-only update must read the full detail even when another view already refreshed it');
    calls[12].answer.resolve({ full: true, status: null, detail: { ...cached, reviewers: [
      { login: 'alice', state: 'PENDING', avatarUrl: null }, { login: 'team/reviewers', state: 'PENDING', avatarUrl: null },
    ] } });
    await settle();
    activity(5, ['team/reviewers', 'Alice']);
    await advance(0);
    assert(Number(calls.length) === 13, 'Reviewer order and capitalization alone must not trigger another read');
    activity(5, []);
    await advance(0);
    assert(Number(calls.length) === 14 && calls[13].opened, 'Removing the last reviewer must re-read the full detail');
    await complete(13);
    assert(source?.detail?.reviewers.length === 0, 'The removal must reach the open detail');

    // Beside or under it another page of the same pull request reads and changes the one detail.
    let other: PullRequestDetailSource | undefined;
    const Other = () => { other = usePullRequestDetail({ repo: cached.repo, number: cached.number }); return null; };
    const edited = Promise.withResolvers<PullRequestDetailDto>();
    bridge.refreshAllPullRequestDetailByRef = () => edited.promise;
    const answered = source?.refresh(); await settle();
    flushSync(() => root.render(<><Probe active={false} /><Other /></>)); await settle();
    flushSync(() => other?.update(cached.repo, cached.number, current => ({ ...current, title: 'Edited there' })));
    edited.resolve(cached); await answered;
    flushSync(() => root.render(<Probe active />));
    assert(String(host.textContent) === 'Edited there', 'What was changed on another page of it must be here at once, and a read that left before must not take it back');
    bridge.refreshAllPullRequestDetailByRef = async () => { manualCalls++; return cached; };
    return 'Cached-first detail, separate CI/discussion cadence, immediate changes, focus re-reads, no overlap, and visibility/backoff guards';
  }
  finally {
    dispose();
    window.setTimeout = originalTimeout;
    window.clearTimeout = originalClearTimeout;
    Date.now = originalNow;
    if (hidden) Object.defineProperty(document, 'hidden', hidden);
    else Reflect.deleteProperty(document, 'hidden');
    Object.assign(window, { bridge: originalBridge });
  }
}

/** What stays in memory of a pull request, and what a page shows before and without an answer. */
export async function runMemory(): Promise<string> {
  const originalBridge = window.bridge;
  const calls: string[] = [];
  let held: ReturnType<typeof Promise.withResolvers<void>> | null = null, fails = false, strays = false;
  const answer = async (call: string, repo: string, number: number): Promise<PullRequestDetailDto> => {
    calls.push(`${call} ${number}`);
    await held?.promise;
    if (fails) throw new Error(`No answer to ${call}`);
    if (strays) return cached;
    // A repository that moved answers under its new name.
    return { ...cached, id: number, number, repo: repo.startsWith('old-owner/') ? cached.repo : repo, title: `Pull request ${number}` };
  };
  const bridge = {
    fetchPullRequestDetailByRef: (repo, number) => answer('stored', repo, number),
    refreshPullRequestDetailByRef: async (repo, number) => ({ full: true as const, status: null, detail: await answer('poll', repo, number) }),
    refreshAllPullRequestDetailByRef: (repo, number) => answer('refresh', repo, number),
  } satisfies Pick<Bridge, 'fetchPullRequestDetailByRef' | 'refreshPullRequestDetailByRef' | 'refreshAllPullRequestDetailByRef'>;
  Object.assign(window, { bridge });
  const { host, root, dispose } = createFixtureRoot();
  let source: PullRequestDetailSource | undefined;
  const drawn: string[] = [];
  function Page({ repo = cached.repo, number }: { repo?: string; number: number }) {
    source = usePullRequestDetail({ repo, number });
    drawn.push(source.detail?.title ?? (source.error === null ? 'empty' : source.error));
    return <div>{drawn.at(-1)}</div>;
  }
  const open = (number: number, repo?: string) => { drawn.length = 0; flushSync(() => root.render(<Page number={number} repo={repo} />)); };
  const said = (text: string) => until(() => host.textContent === text, `Expected ${text}`);
  try {
    for (const number of [1, 2, 3, 4, 5]) { open(number); await said(`Pull request ${number}`); await until(() => calls.at(-1) === `poll ${number}`, 'Each is asked for news'); }
    open(1);
    assert(drawn[0] === 'Pull request 1' && !drawn.includes('empty') && !drawn.includes('Pull request 5'), `One of the last five is there in the first frame: ${drawn.join()}`);
    await until(() => calls.slice(-2).join() === 'stored 1,poll 1', 'It counts as opened, and is asked for news');
    open(6); await said('Pull request 6');
    open(2);
    assert(String(drawn[0]) === 'empty', `An older one is read again, and never drawn as the last: ${drawn.join()}`);
    await said('Pull request 2');

    held = Promise.withResolvers<void>();
    open(7); open(6);
    held.resolve(); held = null;
    await settle(); await settle();
    open(7);
    assert(String(drawn[0]) === 'Pull request 7', 'An answer that came after the reader had moved on is there when they return');

    source?.update(cached.repo, 7, current => ({ ...current, title: 'Renamed' }));
    const { update } = source ?? { update: () => {} };
    open(6);
    update(cached.repo, 7, current => ({ ...current, title: 'Renamed later' }));
    await settle();
    assert(host.textContent === 'Pull request 6', 'A change to one that was left is not drawn under another');
    open(7);
    assert(String(drawn[0]) === 'Renamed later', 'but shows when the reader returns');

    fails = true;
    calls.length = 0;
    open(8);
    await said('No answer to poll');
    assert(calls.join() === 'stored 8,poll 8' && drawn.slice(0, -1).every(each => each === 'empty') && source?.loading === false, `One that cannot be read says why after both ways to it failed: ${calls.join()} ${drawn.join()}`);
    assert(await source?.refresh() === 'No answer to refresh', 'A refresh answers with its own reason');
    open(6); open(8);
    await until(() => calls.filter(call => call === 'poll 8').length === 2, 'Coming back to it asks again');
    fails = false;
    assert(await source?.refresh() === null, 'And with nothing once it works');
    await said('Pull request 8');

    // A link can have the path from before its repository moved; the answer names the new one.
    open(9, 'old-owner/old-repo'); await said('Pull request 9');
    assert(source?.detail?.repo === cached.repo, 'It shows under the new name of its repository');
    flushSync(() => source?.update(cached.repo, 9, current => ({ ...current, title: 'Edited' })));
    assert(String(host.textContent) === 'Edited', 'An edit must reach a pull request opened by its old path');
    flushSync(() => source?.replace({ ...cached, id: 9, number: 9, approvalCount: 1 }));
    assert(source?.detail?.approvalCount === 1 && String(host.textContent) === 'Edited', 'A write must reach it too, and keep the local edit');
    flushSync(() => source?.replace({ ...cached, id: 10, number: 10, approvalCount: 2 }));
    assert(source?.detail?.approvalCount === 1, 'A write to another pull request must not replace it');
    strays = true;
    open(11); await until(() => calls.at(-1) === 'poll 11', 'It is read'); await settle();
    assert(source?.detail === null, 'An answer for another number is not the pull request asked for');
    return 'The last five pull requests stay in memory for every page of them';
  }
  finally {
    dispose();
    Object.assign(window, { bridge: originalBridge });
  }
}
