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
import { assert, button, element, runScenarios, settle, showPage, until } from '../../fixtures/harness';
import { NO_CHAT, type ChatMessage, type ChatState } from '@shifting/remote/contracts';
import { ZOOM_REFERENCE } from '../../githubReference';
import { prDetail, timelineActivity, timelineComment } from '../../pulls/fixtures/pullRequest';
import type { LocalMergeDto, MergeResultDto, PullRequestDetailDto } from '../../types';
import { LayerCovered } from '../../Zoom';
import ChatsPage from '../ChatsPage';
import { readChat } from '../chatStore';
import '../../index.css';

const SAM = { id: 1001, login: 'sam-example' };
const JANE = { id: 1002, login: 'jane-example' };
const TWO = new Date('2026-12-22T14:00').getTime();
const at = (minutes: number) => new Date(TWO + minutes * 60_000).toISOString();

type Check = PullRequestDetailDto['checkRuns'][number];
const checks = (passed: number, pending: number, failing = 0): Check[] => [...Array(passed).fill('successful'), ...Array(pending).fill('pending'), ...Array(failing).fill('failing')]
  .map((category: Check['category'], index) => ({ remoteId: index + 1, name: `check ${index + 1}`, status: null, conclusion: null, detailsUrl: null, source: null, startedAt: null, completedAt: null, category }));
const did = (actor: string, eventType: string, minutes: number, state: string | null = null, authorCanPush = true) =>
  timelineActivity({ actor, eventType, timestamp: at(minutes), remoteId: minutes }, { state, authorCanPush });
const approved = did('jane-example', 'reviewed', 14, 'APPROVED');
const auto = did('sam-example', 'auto_squash_enabled', 15);
const comment = (resolved = false, remoteId = 42) => timelineActivity({ actor: 'jane-example', timestamp: at(2), remoteId }, { path: 'src/payments.ts', line: null, originalLine: remoteId, resolved,
  comments: [timelineComment({ remoteId, actor: 'jane-example', timestamp: at(2) })] });
const merged = (activity: PullRequestDetailDto['recentActivity']): Partial<PullRequestDetailDto> => ({ state: 'merged', mergedAt: at(18), recentActivity: [...activity, did('sam-example', 'merged', 18)] });

let next = 100;
/** One chat about one pull request, as GitHub has it at first; what it does and hears is kept. */
async function chat(first: Partial<PullRequestDetailDto>, answers: { merge?: (strategy: string) => Promise<Partial<MergeResultDto>>; local?: LocalMergeDto | null; queue?: boolean;
  /** Takes a Resolve, and says what else that changes. */ resolve?: () => Promise<Partial<PullRequestDetailDto>> } = {}) {
  // Each its own number, as what was read of one is kept for the next chat.
  const number = next++;
  let pull = prDetail({ id: number, repo: 'owner/repo', number, title: 'Retry failed payments', author: 'sam-example', headRef: 'payment-retries', approvalCount: 1, checkRuns: checks(8, 4), recentActivity: [approved], ...first });
  let local = answers.local ?? null;
  const calls: string[] = [], reads: string[] = [], ticks: (() => void)[] = [], opened: unknown[] = [];
  const message: ChatMessage = { id: 'first', number: 1, change: 1, from: SAM, text: `Payments try again by themselves now: https://github.com/owner/repo/pull/${number}`, sentAt: TWO, deleted: false, reaches: [], reactions: [] };
  const state: ChatState = { ...NO_CHAT, link: 'connected', conversations: { talk: { id: 'talk', status: 'open', members: [{ github: SAM, read: 1 }, { github: JANE, read: 1 }], unread: 0, mentions: 0, muted: false, pinned: false,
    pins: [], messages: [message], whole: true, loading: false, past: null, threads: {}, latest: 1, change: 1, heard: 0, listed: true } },
  people: { privacy: { messages: 'shared', requests: 'anyone', findable: true, receipts: true }, notifications: { direct: true, mentions: true, groups: false, showText: false }, friends: [{ github: JANE, shared: 3 }],
    incoming: [], outgoing: [], blocked: [] } };
  const bridge: Record<string, unknown> = {
    getChat: async () => ({ number: 1, state }), chat: async () => undefined, listWorkspaces: async () => [], getGitHubUserProfile: async () => null,
    getDesktopGitHubViewer: async () => ({ accountId: 10, login: 'dana-example' }),
    fetchPullRequestDetailByRef: async () => pull,
    refreshPullRequestDetailByRef: async (_repo: string, _number: number, checksOnly: boolean, comments: boolean) => {
      reads.push(checksOnly ? 'checks' : comments ? 'comments' : 'all');
      const { mergeable, mergeableState, ciStatus, checkRuns, unavailableSections, viewerCanWrite } = pull;
      return checksOnly ? { full: false, detail: null, status: { mergeable, mergeableState, ciStatus, checkRuns, unavailableSections, viewerCanWrite } } : { full: true, detail: pull, status: null };
    },
    fetchMergeMode: async () => ({ mergeQueue: answers.queue ?? false }), fetchLocalMerge: async () => local,
    setReviewThreadResolved: async (_repo: string, _number: number, id: number, resolved: boolean) => {
      calls.push(`${resolved ? 'resolve' : 'unresolve'} ${id}`);
      pull = { ...pull, ...await answers.resolve?.(), recentActivity: pull.recentActivity.map(item => item.remoteId === id ? { ...item, payload: { ...item.payload, resolved } } : item) };
    },
    mergePr: async (_id: number, _repo: string, _number: number, strategy: string, headSha: string, route?: { accountId: number }) => {
      assert(route?.accountId === 10, 'Merge uses the account that read the preview');
      calls.push(`merge ${strategy} ${headSha}`);
      return { merged: false, sha: null, queued: false, autoMergeEnabled: false, localQueued: false, message: '', ...await answers.merge?.(strategy) };
    },
    cancelLocalMerge: async () => { calls.push('stop waiting'); local = null; }, removePrFromMergeQueue: async (_repo: string, _number: number, autoMerge: boolean) => { calls.push(autoMerge ? 'auto-merge off' : 'leave the queue'); },
  };
  Object.assign(window, { bridge: new Proxy(bridge, { get: (known, name) => name in known ? known[name as string]
    : String(name).startsWith('on') ? () => () => undefined : async () => { throw new Error(`No ${String(name)}`); } }) });
  await readChat();
  const [setInterval, now] = [window.setInterval, Date.now];
  let clock = TWO + 20 * 60_000;
  Date.now = () => clock;
  window.setInterval = ((run: () => void, delay: number) => delay === 30_000 ? ticks.push(run) : setInterval(run, delay)) as typeof window.setInterval;
  const seen = (event: Event) => { opened.push((event as CustomEvent).detail); };
  window.addEventListener(ZOOM_REFERENCE, seen);
  window.location.hash = `#/chats/${JANE.id}`;
  const visible = showPage(), { host, root, dispose } = createFixtureRoot('main');
  host.style.cssText = 'position:fixed;inset:0;display:block';
  const cover = (by: boolean) => flushSync(() => root.render(<LayerCovered.Provider value={by}><ChatsPage key={number} /></LayerCovered.Provider>));
  cover(false);
  await until(() => host.querySelector('.chat-embed:not(:empty)') !== null, 'The pull request is read');
  await settle();
  const card = () => host.querySelector<HTMLElement>('.chat-next');
  return {
    number, calls, reads, opened, card, host,
    /** A page opens over the chat, or closes. */
    cover,
    says: () => [...card()?.querySelectorAll('.chat-two > span') ?? []].map(line => line.textContent).join(' | '),
    buttons: () => [...card()?.querySelectorAll('button') ?? []].map(each => each.textContent),
    /** GitHub has it so from now on. */
    turns: (change: Partial<PullRequestDetailDto>) => { pull = { ...pull, ...change }; },
    turnsLocal: (entry: LocalMergeDto | null) => { local = entry; },
    /** Half a minute goes by. */
    tick: async (half = 30_000) => { clock += half; for (const run of ticks.slice(-1)) run(); await settle(); await settle(); },
    lines: () => [...host.querySelectorAll('.slate-sysmsg')].map(line => line.querySelector('.slate-sysmsg-text')?.textContent?.replace(/\s+/g, ' ').trim()),
    leave: () => { dispose(); visible(); window.setInterval = setInterval; Date.now = now; window.removeEventListener(ZOOM_REFERENCE, seen); },
  };
}

/** The button that has the keyboard. */
const focused = (): string | null | undefined => document.activeElement?.textContent;

/** A double click: its second press hears whatever stands there by then. */
async function pressTwice(target: HTMLElement): Promise<void> {
  const { left, top, width, height } = target.getBoundingClientRect();
  for (const detail of [1, 2]) {
    document.elementFromPoint(left + width / 2, top + height / 2)?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
    await settle();
  }
}

export const run = () => runScenarios([
  ['After an approval it says how far CI is, and one press lets it merge once CI passes', async () => {
    let answer: (() => void) | undefined;
    const it = await chat({}, { merge: () => new Promise(done => { answer = () => done({ autoMergeEnabled: true }); }) });
    try {
      await until(() => it.buttons().join() === 'Merge when ready', 'The button comes once Shifting knows how this repository merges');
      assert(it.says() === 'CI is running | 8 of 12 checks', `It says how far CI is: ${it.says()}`);
      assert(it.lines().join().includes(`jane-example approved #${it.number}`) && it.card()?.previousElementSibling?.textContent?.includes('approved') === true, 'It stands right under the approval');
      await pressTwice(button('Merge when ready'));
      assert(it.calls.join() === 'merge when-ready head' && button('Merge when ready').getAttribute('aria-busy') === 'true', `It asks once, and the button keeps its words: ${it.calls.join()}`);
      it.turns({ recentActivity: [approved, auto], checkRuns: checks(10, 2) });
      answer?.();
      await until(() => it.says() === 'Merges when CI passes | 10 of 12 checks', `It waits for CI: ${it.says()}`);
      assert(it.buttons().join() === 'Cancel', 'It can be taken back');
      it.turns({ checkRuns: checks(12, 0) });
      await it.tick();
      assert(it.says() === 'CI passed | 12 of 12 checks', `CI is done: ${it.says()}`);
      it.turns(merged([approved, auto]));
      await it.tick(60_000);
      await until(() => it.card() === null, 'Merged, it goes');
      assert(it.lines().at(-1) === `You merged #${it.number}`, `And the chat says who merged: ${it.lines().join(', ')}`);
    }
    finally { it.leave(); }
  }],
  ['Cancel turns auto-merge off, and the button is back', async () => {
    const it = await chat({ recentActivity: [approved, auto] });
    try {
      assert(it.says() === 'Merges when CI passes | 8 of 12 checks', `Someone turned it on: ${it.says()}`);
      it.turns({ recentActivity: [approved, auto, did('sam-example', 'auto_merge_disabled', 16)] });
      button('Cancel').click();
      await until(() => it.buttons().join() === 'Merge when ready', 'It can be asked for again');
      assert(it.calls.join() === 'auto-merge off', `Off at GitHub: ${it.calls.join()}`);
    }
    finally { it.leave(); }
  }],
  ['Where the host can’t wait, Shifting does, and says that it has to stay open', async () => {
    const it = await chat({}, { merge: async () => ({ localQueued: true, message: 'Waiting for 4 checks' }) });
    try {
      await until(() => it.buttons().length === 1, 'The button');
      button('Merge when ready').click();
      await until(() => it.says() === 'Merges when CI passes | 8 of 12 checks · Keep Shifting open', `It waits here: ${it.says()}`);
      button('Cancel').click();
      await until(() => it.buttons().join() === 'Merge when ready', 'Taken back');
      assert(it.calls.join() === 'merge when-ready head,stop waiting', it.calls.join());
    }
    finally { it.leave(); }
  }],
  ['With CI passed it asks once more before it merges, with the focus on Cancel', async () => {
    const it = await chat({ checkRuns: checks(12, 0) }, { merge: async () => ({ merged: true }) });
    try {
      await until(() => it.buttons().join() === 'Merge', 'It can merge at once');
      await pressTwice(button('Merge'));
      assert(it.says() === `Merge #${it.number} into main? | owner/repo · 12 of 12 checks` && focused() === 'Cancel' && it.calls.length === 0, `It asks first: ${it.says()} ${it.calls.join()}`);
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await settle();
      assert(it.says().startsWith('CI passed') && focused() === 'Merge', `Escape takes it back, and the keyboard stays: ${focused()}`);
      button('Merge').click();
      await settle();
      it.turns(merged([approved]));
      element<HTMLButtonElement>('.chat-next button:last-child').click();
      await until(() => it.card() === null && it.lines().at(-1) === `You merged #${it.number}`, 'Merged');
      assert(it.calls.join() === 'merge default head', it.calls.join());
    }
    finally { it.leave(); }
  }],
  ['A merge that fails says why, and can be asked for again', async () => {
    let tries = 0;
    const it = await chat({}, { merge: async () => { if (tries++ === 0) throw new Error('Auto-merge is off in this repository'); return { autoMergeEnabled: true }; } });
    try {
      await until(() => it.buttons().length === 1, 'The button');
      button('Merge when ready').click();
      await until(() => it.says().endsWith('Auto-merge is off in this repository'), `Why: ${it.says()}`);
      it.turns({ recentActivity: [approved, auto] });
      await new Promise(done => setTimeout(done, 450));
      button('Merge when ready').click();
      await until(() => it.says() === 'Merges when CI passes | 8 of 12 checks', `The next one goes: ${it.says()}`);
    }
    finally { it.leave(); }
  }],
  ['Whoever can’t merge sees how it goes, without a button', async () => {
    const it = await chat({ viewerCanWrite: false });
    try {
      assert(it.says() === 'CI is running | 8 of 12 checks' && it.buttons().length === 0, `${it.says()} ${it.buttons().join()}`);
      it.turns({ recentActivity: [approved, auto] });
      await it.tick(60_000);
      assert(it.says() === 'Merges when CI passes | 8 of 12 checks' && it.buttons().length === 0, `The author asked for the merge: ${it.says()} ${it.buttons().join()}`);
    }
    finally { it.leave(); }
  }],
  ['What stops a merge is said, with a way to the pull request', async () => {
    const stops: [Partial<PullRequestDetailDto>, string][] = [[{ checkRuns: checks(10, 0, 2), recentActivity: [approved, auto] }, 'CI failed | 2 of 12 checks failed'],
      [{ checkRuns: checks(12, 0), recentActivity: [comment(), comment(false, 77), approved] }, '2 unresolved comments | Resolve them to merge'],
      [{ checkRuns: checks(12, 0), mergeableState: 'dirty' }, 'Resolve conflicts first | 12 of 12 checks']];
    for (const [change, says] of stops) {
      const it = await chat(change);
      try {
        await until(() => it.says() === says, `Expected ${says}: ${it.says()}`);
        assert(it.buttons().join() === 'Open', `Only a way there: ${it.buttons().join()}`);
        button('Open', it.card() ?? undefined).click();
        assert(JSON.stringify(it.opened) === JSON.stringify([{ kind: 'pull', repo: 'owner/repo', number: it.number }]), JSON.stringify(it.opened));
      }
      finally { it.leave(); }
    }
  }],
  ['The one comment left can be resolved right there, and what comes next waits for GitHub', async () => {
    let answer: ((refused?: Error) => void) | undefined;
    // This repository merges nothing before every comment is resolved.
    const it = await chat({ checkRuns: checks(12, 0), mergeableState: 'blocked', recentActivity: [comment(), approved] },
      { resolve: () => new Promise((done, fail) => { answer = refused => refused === undefined ? done({ mergeableState: 'clean' }) : fail(refused); }) });
    const said = new Set<string>(), watch = new MutationObserver(() => said.add(it.says()));
    watch.observe(it.host, { subtree: true, childList: true, characterData: true });
    try {
      assert(it.says() === '1 unresolved comment | jane-example on payments.ts:42' && it.buttons().join() === 'Open,Resolve', `Whose it is and where: ${it.says()} ${it.buttons().join()}`);
      button('Resolve').click();
      await until(() => answer !== undefined, 'GitHub is asked');
      answer?.(new Error('GitHub did not answer'));
      await until(() => it.says() === '1 unresolved comment | Not resolved. GitHub did not answer', `Why it’s still there: ${it.says()}`);
      await new Promise(done => setTimeout(done, 450));
      button('Resolve').focus();
      await pressTwice(button('Resolve'));
      assert(it.calls.join() === 'resolve 42,resolve 42' && button('Resolve').getAttribute('aria-busy') === 'true', `Once each time: ${it.calls.join()}`);
      answer?.();
      await until(() => it.buttons().join() === 'Merge', `The merge is next: ${it.says()} ${it.buttons().join()}`);
      assert(it.says() === 'CI passed | 12 of 12 checks' && focused() === 'Merge', `The keyboard stays where it was: ${it.says()} ${focused()}`);
      assert(![...said].some(words => words.includes('blocks')), `And nothing else was said on the way: ${[...said].join(' / ')}`);
    }
    finally { watch.disconnect(); it.leave(); }
  }],
  ['It goes on by itself once someone else resolved it, and asks no more then', async () => {
    const it = await chat({ checkRuns: checks(12, 0), recentActivity: [comment(), approved] });
    try {
      await until(() => it.reads.includes('comments'), `It asks for the comments at once: ${it.reads.join()}`);
      const long = comment();
      it.turns({ recentActivity: [{ ...long, payload: { ...long.payload, path: `src/${'PaymentRetriesWithExponentialBackoff'.repeat(3)}.integration.test.ts` } }, approved] });
      await it.tick(121_000);
      await until(() => it.says().includes('integration.test.ts:42'), `A long name: ${it.says()}`);
      const [words, first] = [element('.chat-next > .chat-two', it.host), button('Open')].map(each => each.getBoundingClientRect());
      assert(words.right <= first.left && element('.chat-next > .chat-two', it.host).scrollWidth <= Math.ceil(words.width), `It goes on another line instead of under the buttons: ${words.right} ${first.left}`);
      it.turns({ recentActivity: [comment(true), approved] });
      await it.tick(121_000);
      await until(() => it.says() === 'CI passed | 12 of 12 checks', `Two minutes later: ${it.says()}`);
      it.reads.length = 0;
      await it.tick(121_000);
      assert(!it.reads.includes('comments'), `Nothing waits for a comment: ${it.reads.join()}`);
    }
    finally { it.leave(); }
  }],
  ['What was done on its page shows as that closes, and nothing is asked after another page', async () => {
    const it = await chat({ recentActivity: [] });
    try {
      assert(it.card() === null && it.lines().length === 0, 'Nobody approved it yet');
      element('.slate-prs-title', it.host).click();
      assert(it.opened.length === 1, 'Its page opens over the chat');
      it.cover(true);
      it.turns({ recentActivity: [approved] });
      await settle();
      assert(it.card() === null, 'The chat waits');
      it.cover(false);
      await until(() => it.buttons().join() === 'Merge when ready', `The approval and the next step are there: ${it.lines().join()} ${it.says()}`);
      it.reads.length = 0;
      window.dispatchEvent(new CustomEvent(ZOOM_REFERENCE, { detail: { kind: 'task', workspaceId: 'repo', taskId: 'task' } }));
      it.cover(true);
      it.cover(false);
      await settle();
      assert(!it.reads.includes('comments'), `A task says nothing new about it: ${it.reads.join()}`);
    }
    finally { it.leave(); }
  }],
  ['It says what was pushed after the approval, whatever date the commits give themselves', async () => {
    const pushed = (commitSha: string, minutes: number) => timelineActivity({ actor: 'sam-example', eventType: 'committed', timestamp: at(minutes) }, { commitSha, commitMessage: commitSha });
    const read = (commitSha: string) => timelineActivity({ ...approved }, { ...approved.payload, commitSha });
    // Someone who only commented after their approval still approved no more than they did.
    const commented = timelineActivity({ actor: 'jane-example', eventType: 'reviewed', timestamp: at(16), body: 'And this?', remoteId: 16 }, { state: 'COMMENTED', commitSha: 'two' });
    const forced = did('sam-example', 'head_ref_force_pushed', 15);
    const cases: [PullRequestDetailDto['recentActivity'], string][] = [[[pushed('one', 1), read('one')], '12 of 12 checks'], [[pushed('one', 1), pushed('two', 2), read('one'), commented], '12 of 12 checks · 1 commit since the approval'],
      [[pushed('new', 1), read('one'), forced], '12 of 12 checks · force-pushed since the approval'], [[did('sam-example', 'head_ref_force_pushed', 13), pushed('new', 1), read('new')], '12 of 12 checks']];
    for (const [recentActivity, says] of cases) {
      const it = await chat({ checkRuns: checks(12, 0), recentActivity });
      try { assert(it.says() === `CI passed | ${says}`, `Expected ${says}: ${it.says()}`); }
      finally { it.leave(); }
    }
  }],
  ['It stands under the last approval that counts, and nowhere after someone asked for changes', async () => {
    const two = await chat({ recentActivity: [approved, did('kim-example', 'reviewed', 16, 'APPROVED'), did('lee-example', 'reviewed', 17, 'APPROVED', false)] });
    try { assert(two.host.querySelectorAll('.chat-next').length === 1 && two.card()?.previousElementSibling?.textContent?.includes('kim-example') === true, 'Under the last one by someone who can push'); }
    finally { two.leave(); }
    for (const recentActivity of [[approved, did('kim-example', 'reviewed', 16, 'CHANGES_REQUESTED')], [did('jane-example', 'reviewed', 14, 'APPROVED', false)]]) {
      const none = await chat({ recentActivity });
      try { assert(none.card() === null, `Nothing after ${recentActivity.at(-1)?.payload.state}`); }
      finally { none.leave(); }
    }
    const draft = await chat({ draft: true });
    try { assert(draft.card() === null, 'A draft can’t merge'); }
    finally { draft.leave(); }
  }],
  ['It reads only the checks while they run, and all of it when they are done', async () => {
    const it = await chat({});
    try {
      await until(() => it.reads.length > 0, 'It reads at once');
      it.reads.length = 0;
      await it.tick();
      assert(it.reads.join() === 'checks', `Half a minute later: ${it.reads.join()}`);
      await it.tick();
      assert(it.reads.join() === 'checks,all', `A minute later: ${it.reads.join()}`);
      it.turns({ checkRuns: checks(12, 0) });
      await it.tick();
      it.reads.length = 0;
      await it.tick(60_000);
      assert(it.reads.length === 0, `CI is done and nothing waits, so nothing is asked: ${it.reads.join()}`);
    }
    finally { it.leave(); }
  }],
]);
