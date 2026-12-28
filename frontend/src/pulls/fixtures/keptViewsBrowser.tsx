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
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { AgentTaskBody } from '../../agents/AgentTaskBody';
import { previewTask, TASK_BODY_NOOPS } from '../../agents/fixtures/previewBridge';
import { initialAgentTaskState } from '../../agents/model';
import type { PanelTab } from '../../agents/TaskSidePanel';
import { assert, button, changeInput, controlTimers, element, headerChoice, runScenarios, settle, textButton, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { HISTORY_CHANGED } from '../../home/timelineEvent';
import type { Bridge, DiffCommitDto, DiffFileDto, PullRequestDetailDto } from '../../types';
import { workspaceFixture } from '../../workspaces/fixtures/workspace';
import { remotePullRequest } from '../model';
import PullsScreen, { SubmitReviewButton } from '../PullsScreen';
import { LayerCovered } from '../../Zoom';
import { usePullRequestChanges } from '../usePullRequestChanges';
import { reviewDraftFixture } from '../agent-review/fixtures/review';
import { prDetail, timelineActivity, timelineComment } from './pullRequest';
import '../../css/base.css';
import '../../css/agents.css';
import '../../css/assistant.css';

const AT = '2026-10-01T00:00:00Z';
const filenames = ['src/First.ts', 'src/Second.ts', 'src/Third.ts'];
const fileOf = (filename: string): DiffFileDto => ({ filename, status: 'added', additions: 60, deletions: 0,
  patch: `@@ -0,0 +1,60 @@\n${Array.from({ length: 60 }, (_, line) => `+line ${line + 1} of ${filename}`).join('\n')}` });
const commits: DiffCommitDto[] = [{ sha: 'head', parentSha: 'base', message: 'All of it', author: 'dana-park', authoredAt: AT }];
const comment = (remoteId: number, actor: string, body: string) => timelineActivity({ actor, eventType: 'commented', timestamp: AT, body, remoteId }, { htmlUrl: `https://github.com/owner/repo/pull/7#issuecomment-${remoteId}` });
const detailOf = (number: number, title: string, author: string): PullRequestDetailDto => prDetail({
  id: number, repo: 'owner/repo', number, title, htmlUrl: `https://github.com/owner/repo/pull/${number}`, author, body: `About ${title}.`, updatedAt: `2026-10-0${number}T00:00:00Z`,
  changedFiles: 3, additions: 180, viewerCanWrite: true, reviewers: [{ login: 'jordan', avatarUrl: null, state: 'PENDING' }],
  recentActivity: [comment(number * 100, 'jordan', 'My own words.'),
    timelineActivity({ remoteId: number * 100 + 1 }, { path: filenames[0], line: 5, originalLine: 5, side: 'RIGHT', resolved: false, comments: [timelineComment({ remoteId: number * 100 + 2, body: 'Is this line needed?' })] }),
    ...Array.from({ length: 12 }, (_, index) => comment(number * 100 + 10 + index, 'dana-park', `Comment ${index} on ${title}.\n\nIt has a second part.`))],
});

let details: PullRequestDetailDto[];
let reads: string[];
let refuse: (why: Error) => void;
let page: ReturnType<typeof createFixtureRoot>;
let number = 0, replies = 90_000;

/** A pull request of its own for each scenario: what is written on one stays until the app quits. */
function world(files = filenames.map(fileOf), author = 'dana-park'): PullRequestDetailDto[] {
  details = [detailOf(++number, `Pull request ${number}`, author), detailOf(++number, `Pull request ${number}`, author)];
  reads = [];
  const found = (wanted: number) => details.find(detail => detail.number === wanted) ?? details[0];
  const bridge = {
    getUserProfile: async () => ({ login: 'jordan', name: null, avatarUrl: '', htmlUrl: '', publicRepos: 0, followers: 0, following: 0, bio: null, location: null, company: null, email: null }),
    getWorkspaceHostingViewer: async () => 'jordan',
    fetchWorkspaceHostingAttention: async () => ({ login: 'jordan', pullRequests: [] }),
    fetchAttentionPrs: async () => ({ etag: null, prs: [] }),
    fetchPrs: async () => ({ pullRequests: details.map(detail => ({ ...remotePullRequest(detail, 'jordan'), origin: author === 'jordan' ? 'AUTHORED' as const : 'REVIEW_REQUESTED' as const })), page: 0, pageSize: 50, totalPullRequests: 2, openPullRequests: 2, hasMore: false }),
    onPullRequestsSynced: () => () => {},
    listWorkspaces: async () => [],
    findAgentReview: async () => null,
    findTaskAgentReview: async () => null,
    findPullRequestTask: async () => null,
    listAgentReviews: async () => [],
    listLocalReviewComments: async () => [],
    getRelatedPullRequests: async () => [],
    getReviewDraft: async (repo, wanted) => reviewDraftFixture({ repo, number: wanted, version: 0 }),
    saveReviewDraft: async (repo, wanted, version, body, event) => { reads.push(`save ${wanted} ${body}`); return reviewDraftFixture({ repo, number: wanted, version: version + 1, body, event }); },
    fetchPullRequestDetailByRef: async (_repo, wanted) => found(wanted),
    refreshPullRequestDetailByRef: async (_repo, wanted) => ({ full: true as const, detail: found(wanted), status: null }),
    refreshAllPullRequestDetailByRef: async (_repo, wanted) => found(wanted),
    fetchPrDiffFiles: async () => { reads.push('files'); return files; },
    fetchPrDiffCommits: async () => commits,
    recordRecentTouch: async () => {},
    saveRecentDraft: async () => {},
    updatePrDescription: () => new Promise((_resolve, reject) => { refuse = reject; }),
    replyToReviewComment: async (_repo, wanted, _root, body) => { answer(body, 'jordan'); return found(wanted); },
  } satisfies Partial<Bridge>;
  Object.defineProperty(window, 'bridge', { configurable: true, value: bridge });
  page = createFixtureRoot();
  page.host.style.cssText = 'width: 1250px; height: 700px; display: grid; grid-template: 100% / 100%';
  return details;
}

const shown = <T extends HTMLElement>(selector: string): T => {
  const found = [...page.host.querySelectorAll<T>(selector)].find(each => each.checkVisibility());
  assert(found !== undefined, `Nothing shown matches ${selector}`);
  return found;
};
const show = async (label: 'Overview' | 'Changes' | 'Agent review') => { shown<HTMLButtonElement>(`[role="tab"][aria-label^="${label}"]`).click(); await settle(); await settle(); };
const scroller = (view: 'Overview' | 'Changes') => shown(view === 'Overview' ? '.review-comment-scroll' : '.pull-changes__scroll');
const scrollTo = async (view: 'Overview' | 'Changes', top: number) => { scroller(view).scrollTop = top; for (let frame = 0; frame < 4; frame++) await settle(); };
const box = () => shown<HTMLTextAreaElement>('textarea[aria-label="Add a comment"]');

/** Puts a reply into the first pull request's thread, which stands near its top. */
function answer(body: string, actor: string): void {
  details = details.map((detail, index) => index !== 0 ? detail : { ...detail, recentActivity: detail.recentActivity.map(each => each.eventType !== 'review_thread' ? each
    : { ...each, payload: { ...each.payload, comments: [...each.payload.comments, timelineComment({ remoteId: ++replies, actor, body, inReplyToId: each.payload.comments[0].remoteId })] } }) });
}

async function openPage(files?: DiffFileDto[], author?: string): Promise<void> {
  world(files, author);
  flushSync(() => page.root.render(<PullsScreen />));
  await openPull(0);
}
async function openPull(index: number): Promise<void> {
  const row = [...page.host.querySelectorAll<HTMLElement>('.pull-row')].find(each => each.textContent?.includes(details[index].title ?? ''));
  if (row === undefined) {
    await until(() => page.host.querySelector('.pull-row') !== null, 'The list must show');
    return openPull(index);
  }
  row.click();
  await until(() => [...page.host.querySelectorAll('.pr-timeline')].some(each => each.checkVisibility() && each.textContent?.includes(`Comment 3 on ${details[index].title}.`)), 'The pull request must open');
}

/** Beside a task's conversation, the same views of its own pull request. */
function Task({ detail }: { detail: PullRequestDetailDto }) {
  const [tab, setTab] = useState<PanelTab>('pr');
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const pull = { ...remotePullRequest(detail, 'jordan'), origin: 'REVIEW_REQUESTED' as const };
  const changes = usePullRequestChanges(pull, { active: tab === 'files' });
  return <AgentTaskBody {...TASK_BODY_NOOPS} models={[]} state={{ ...initialAgentTaskState(), task: { ...previewTask('workspace-1', 'task-1'), checkoutRemovedAt: null }, connection: 'open' }}
    panelOpen panelTab={tab} onSelectPanelTab={setTab} repository="owner/repo" pullRequests={[pull]}
    pullRequestDetail={{ detail, loading: false, error: null, refresh: async () => null, update: () => {}, replace: () => {} }}
    pullRequestChanges={changes} pullRequestCommitRange={range} onPullRequestCommitRangeChange={setRange} />;
}

async function stays(): Promise<void> {
  await until(() => box() !== null, 'The conversation must show');
  changeInput(box(), 'This reads much better. Before I approve:');
  await scrollTo('Overview', 220);
  const conversation = { box: box(), top: scroller('Overview').scrollTop, head: shown('.work-head').offsetHeight };
  assert(conversation.top > 150, `The conversation must be long enough to scroll: ${conversation.top}`);
  await show('Changes');
  await until(() => page.host.querySelectorAll('.pull-diff-file').length === 3, 'The files must show');
  assert(scroller('Changes').scrollTop === 0, 'Changes must start at its own top');
  button(filenames[0], page.host).click();
  await settle();
  await scrollTo('Changes', 300);
  const top = scroller('Changes').scrollTop, line = shown('[data-diff-row="src/Second.ts:RIGHT:20"]');
  await show('Overview');
  assert(box() === conversation.box && box().value === 'This reads much better. Before I approve:' && scroller('Overview').scrollTop === conversation.top,
    `The words and the place must stay: ${scroller('Overview').scrollTop} against ${conversation.top}`);
  assert(shown('.work-head').offsetHeight === conversation.head, `The header must be as it was left: ${shown('.work-head').offsetHeight} against ${conversation.head}`);
  await show('Changes');
  assert(shown('[data-diff-row="src/Second.ts:RIGHT:20"]') === line && scroller('Changes').scrollTop === top
    && element('[data-file-card="src/First.ts"] .pull-diff-file__toggle', page.host).getAttribute('aria-expanded') === 'false',
    `The code must be where it was left, with its folds: ${scroller('Changes').scrollTop} against ${top}`);
}

export const run = () => runScenarios([
  ['Overview and Changes stay as you left them', async () => { await openPage(); await stays(); }],
  ['Beside a task they stay too', async () => {
    const [detail] = world();
    flushSync(() => page.root.render(<Task detail={detail} />));
    await stays();
  }],
  ['So do the lines of a long diff, which are drawn only where you are', async () => {
    await openPage(Array.from({ length: 30 }, (_, index) => fileOf(`src/File${String(index).padStart(2, '0')}.ts`)));
    await show('Changes');
    await until(() => page.host.querySelector('.pull-diff-code') !== null, 'The files must show');
    button('Expand all file diffs', page.host).click(); await settle();
    await scrollTo('Changes', 10_000);
    const line = () => [...page.host.querySelectorAll('[data-diff-row]')].find(row => row.getBoundingClientRect().top > scroller('Changes').getBoundingClientRect().top + 100);
    await until(() => line() !== undefined, 'The lines there must be drawn');
    const before = line(), top = scroller('Changes').scrollTop;
    await show('Overview'); await show('Changes');
    assert(line() === before && scroller('Changes').scrollTop === top, `They must not be drawn anew, which would show an empty page first: ${scroller('Changes').scrollTop} against ${top}`);
  }],
  ['A hidden view does no work', async () => {
    const poll = controlTimers(60_000);
    try {
      await openPage();
      await show('Changes');
      await until(() => page.host.querySelectorAll('.pull-diff-file').length === 3, 'The files must show');
      await show('Overview');
      const hidden = element('.pull-detail__changes', page.host), before = reads.length;
      assert(!hidden.checkVisibility(), 'Changes must be out of sight');
      const changed: string[] = [];
      const watch = new MutationObserver(records => records.forEach(record => changed.push(`${record.type} ${record.target.nodeName}`)));
      watch.observe(hidden, { subtree: true, childList: true, attributes: true, characterData: true });
      details = [{ ...details[0], updatedAt: '2026-11-01T00:00:00Z', recentActivity: [...details[0].recentActivity, comment(9_999, 'dana-park', 'One more thing.')] }, details[1]];
      poll.tick();
      await until(() => shown('.pr-timeline').textContent?.includes('One more thing.') === true, 'The view in front must show what came');
      // Both views step through their comments with the same key; the one in front answers alone.
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', cancelable: true }));
      for (let frame = 0; frame < 30; frame++) await settle();
      watch.disconnect();
      assert(changed.length === 0 && reads.length === before, `Nothing may be drawn or read behind it: ${[...changed.slice(0, 5), reads.length - before].join()}`);
      assert(scroller('Overview').scrollTop > 0, 'The key must step through the conversation');
      await show('Changes');
      assert(page.host.querySelector('.is-current-comment') === null, 'And must not have picked a comment in the code');
    }
    finally { poll.restore(); }
  }],
  ['Nor does it hear that the history changed, which it reads when it shows again', async () => {
    const [detail] = world();
    let read = 0;
    Object.assign(window.bridge, { decisionTimeline: async () => { read++; return []; },
      listWorkspaces: async () => [workspaceFixture({ id: 'workspace-1', monitoredOwner: 'owner', monitoredRepo: 'repo' })] });
    flushSync(() => page.root.render(<PullsScreen />));
    await openPull(0);
    await until(() => read === 1, 'Overview must read what the pull request came from');
    await show('Changes');
    window.dispatchEvent(new CustomEvent(HISTORY_CHANGED, { detail: new Set([`pr:workspace-1:owner/repo#${detail.number}`]) }));
    await settle();
    assert(Number(read) === 1, `Nothing may be read behind the other view: ${read}`);
    await show('Overview');
    await until(() => Number(read) === 2, 'It must be read again once it shows');
  }],
  ['A quote goes in once, however often the view comes back', async () => {
    await openPage();
    shown<HTMLButtonElement>('.pr-comment-card .pr-card-actions__trigger').click();
    await settle();
    textButton('Quote reply', shown('.pr-card-actions.is-open')).click();
    await settle();
    const quoted = box().value;
    assert(quoted === '> My own words.\n\n', `The quote must stand in the box: ${quoted}`);
    await show('Changes'); await show('Overview');
    assert(box().value === quoted, `It must not be quoted again: ${box().value}`);
  }],
  ['Words stay while you look at another pull request', async () => {
    await openPage();
    changeInput(box(), 'To be continued');
    shown<HTMLButtonElement>('.pr-comment-card .pr-card-actions__trigger').click(); await settle();
    textButton('Edit', shown('.pr-card-actions.is-open')).click(); await settle();
    const edited = shown<HTMLTextAreaElement>('textarea[aria-label="Edit comment"]');
    assert(document.activeElement === edited, 'An edit that was asked for takes the keyboard');
    changeInput(edited, 'My own words, better.');
    shown<HTMLButtonElement>('.pr-description .pr-card-actions__trigger').click(); await settle();
    textButton('Edit description', shown('.pr-card-actions.is-open')).click(); await settle();
    changeInput(shown<HTMLTextAreaElement>('textarea[aria-label="Pull request description"]'), 'About more than that.');
    shown<HTMLButtonElement>('.pr-inline-thread .lrc__ask').click(); await settle();
    changeInput(shown<HTMLTextAreaElement>('textarea[aria-label="Reply to review thread"]'), 'It is, because');
    await show('Changes');
    await until(() => page.host.querySelectorAll('.pull-diff-file').length === 3, 'The files must show');
    assert(shown<HTMLTextAreaElement>('.pull-diff-file textarea[aria-label="Reply to review thread"]').value === 'It is, because', 'The same thread in the code must show the same words');
    assert(scroller('Changes').scrollTop === 0 && !(document.activeElement instanceof HTMLTextAreaElement), 'Words that were there already must not take the keyboard or move the page');
    button('Add a comment on new line 40', element('[data-file-card="src/First.ts"]', page.host)).click(); await settle();
    changeInput(element<HTMLTextAreaElement>('.is-review-composer textarea', page.host), 'Half a thought');
    await show('Overview');
    await openPull(1);
    assert(box().value === '' && page.host.querySelector('textarea[aria-label="Edit comment"]') === null, 'The other pull request must have none of them');
    await openPull(0);
    const values = () => [...page.host.querySelectorAll<HTMLTextAreaElement>('textarea')].filter(field => field.checkVisibility()).map(field => field.value).join(' | ');
    assert(values() === 'About more than that. | It is, because | My own words, better. | To be continued', `All words must be back: ${values()}`);
    assert(!(document.activeElement instanceof HTMLTextAreaElement), 'None of them may take the keyboard');
    // Erasing a reply that came back does not close its box under the hand.
    changeInput(shown<HTMLTextAreaElement>('textarea[aria-label="Reply to review thread"]'), ''); await settle();
    assert(shown<HTMLTextAreaElement>('textarea[aria-label="Reply to review thread"]').value === '', 'The box must stay for other words');
    await show('Changes');
    await until(() => page.host.querySelector('.is-review-composer textarea') !== null, 'The comment on the line must be back too');
    assert(element<HTMLTextAreaElement>('.is-review-composer textarea', page.host).value === 'Half a thought', 'With its words');
    for (const cancel of page.host.querySelectorAll<HTMLElement>('.is-review-composer')) button('Cancel', cancel).click();
    await settle();
    assert(page.host.querySelector('.is-review-composer') === null, 'Cancel lets them go');
  }],
  ['What comes in above leaves you where you read, also while you look at the code', async () => {
    await openPage();
    await scrollTo('Overview', 520);
    const card = [...page.host.querySelectorAll<HTMLElement>('.pr-comment-card')].find(each => each.getBoundingClientRect().top > scroller('Overview').getBoundingClientRect().top);
    assert(card !== undefined, 'A comment must be in view');
    const topOf = () => Math.round(card.getBoundingClientRect().top), before = topOf();
    answer('Somebody says yes.', 'dana-park');
    (await headerChoice('Refresh', page.host)).click();
    await until(() => page.host.textContent?.includes('Somebody says yes.') === true, 'The reply must come');
    assert(Math.abs(topOf() - before) <= 1, `A reply further up must not move what you read: ${topOf()} against ${before}`);
    await show('Changes');
    await until(() => page.host.querySelectorAll('.pull-diff-file').length === 3, 'The files must show');
    shown<HTMLButtonElement>('.pull-diff-file .lrc__ask').click(); await settle();
    changeInput(shown<HTMLTextAreaElement>('.pull-diff-file textarea[aria-label="Reply to review thread"]'), 'And so do I.'); await settle();
    textButton('Reply', shown('.is-composing')).click();
    await until(() => shown('.pull-diff-file .lrc').querySelectorAll('.lrc-message__menu').length === 3, 'It must arrive');
    await show('Overview');
    assert(shown('.pr-timeline').textContent?.includes('And so do I.') === true && Math.abs(topOf() - before) <= 1, `Nor what you left for the code: ${topOf()} against ${before}`);
  }],
  ['A folded thread is not measured when the page is left, which can end the whole window in Chromium', async () => {
    await openPage();
    shown<HTMLElement>('.pr-inline-thread .lrc__head').click(); await scrollTo('Overview', 40);
    const measure = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect'), folded: string[] = [];
    let measured = 0;
    Element.prototype.getBoundingClientRect = function () { measured++; if (this.closest('.lrc:not([open]) > :not(summary)') !== null) folded.push(this.className); return measure?.value.call(this); };
    try { await show('Changes'); }
    finally { if (measure !== undefined) Object.defineProperty(Element.prototype, 'getBoundingClientRect', measure); }
    assert(measured > 0 && folded.length === 0, `Only what shows tells where the reader is: ${folded.join()} of ${measured}`);
  }],
  ['A review being written goes with its own pull request when another is chosen', async () => {
    await openPage(undefined, 'jordan');
    // Both are known by now, so the page shows the one chosen at once.
    await openPull(1); await openPull(0);
    (await headerChoice('Submit review', page.host)).click(); await settle();
    changeInput(shown<HTMLTextAreaElement>('textarea[aria-label="Review comment"]'), 'About the first.'); await settle();
    reads = [];
    await openPull(1);
    assert(page.host.querySelector('.pr-review-sheet') === null && reads.join() === `save ${details[0].number} About the first.`,
      `Its words must be kept for it, and not go over to the other one: ${page.host.querySelector('#pr-review-title')?.textContent ?? 'closed'}, ${reads.join() || 'nothing saved'}`);
    // Beside a task the button stays while the pull request changes.
    const beside = (detail: PullRequestDetailDto) => flushSync(() => page.root.render(<SubmitReviewButton pr={remotePullRequest(detail, 'sam-reyes')} detail={detail} pendingComments={[]} onReviewSubmitted={() => {}} />));
    beside(details[0]); shown<HTMLButtonElement>('.submit-review').click(); await settle();
    changeInput(shown<HTMLTextAreaElement>('textarea[aria-label="Review comment"]'), 'More about it.'); await settle();
    reads = [];
    beside(details[1]); await settle();
    assert(page.host.querySelector('.pr-review-sheet') === null && reads.join() === `save ${details[0].number} More about it.`, `So must they beside a task: ${reads.join() || 'nothing saved'}`);
  }],
  ['A review being written gives way to a card that opens over its page', async () => {
    await openPage(undefined, 'jordan');
    const draw = (covered: boolean) => flushSync(() => page.root.render(<LayerCovered.Provider value={covered}><div className="browser-workspace">
      <SubmitReviewButton pr={remotePullRequest(details[0], 'sam-reyes')} detail={details[0]} pendingComments={[]} onReviewSubmitted={() => {}} /><div className="ask-dock" /></div></LayerCovered.Provider>));
    const bar = () => getComputedStyle(element('.ask-dock')).visibility;
    draw(false); shown<HTMLButtonElement>('.submit-review').click(); await settle();
    changeInput(shown<HTMLTextAreaElement>('textarea[aria-label="Review comment"]'), 'Half a review'); await settle();
    assert(bar() === 'hidden', 'The sheet stands where the Assistant’s bar was');
    draw(true); await settle();
    assert(document.querySelector('dialog:modal') === null && bar() === 'visible', `Nothing should lie over the card, and the bar should be back: ${bar()}`);
    draw(false); await settle();
    const box = shown<HTMLTextAreaElement>('dialog:modal textarea[aria-label="Review comment"]');
    assert(box.value === 'Half a review' && document.activeElement === box, 'and the sheet should be back after it, with its words and the keyboard');
  }],
  ['A file folded and opened again brings its comment box back, and leaves the keyboard on its header', async () => {
    await openPage(); await show('Changes'); await until(() => page.host.querySelectorAll('.pull-diff-file').length === 3, 'The files must show');
    button('Add a comment on new line 50', element('[data-file-card="src/Second.ts"]', page.host)).click(); await settle();
    changeInput(shown<HTMLTextAreaElement>('.is-review-composer textarea'), 'Half a comment'); await settle();
    const header = element<HTMLButtonElement>('[data-file-card="src/Second.ts"] .pull-diff-file__toggle', page.host);
    header.focus(); header.click(); await settle(); header.click(); await settle();
    assert(shown<HTMLTextAreaElement>('.is-review-composer textarea').value === 'Half a comment' && document.activeElement === header, `What is pressed next is not for a box further down: ${document.activeElement?.className}`);
  }],
  ['Lines chosen with the button still down when another view comes stay chosen, and no longer follow the pointer', async () => {
    await openPage();
    await show('Changes');
    await until(() => page.host.querySelectorAll('.pull-diff-file').length === 3, 'The files must show');
    const first = element('[data-file-card="src/First.ts"]', page.host);
    button('Select new line 5', first).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); await settle();
    await show('Overview');
    window.dispatchEvent(new MouseEvent('mouseup'));
    await show('Changes');
    first.querySelector('[data-diff-row="src/First.ts:RIGHT:9"]')?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 90, clientY: 90 })); await settle();
    assert(first.querySelectorAll('tr.is-selected').length === 1 && element('.is-review-composer strong', first).textContent === 'Add a comment on line R5',
      `The box must open at the line: ${first.querySelectorAll('tr.is-selected').length} lines chosen`);
  }],
  ['A description that was not saved leaves newer words alone', async () => {
    await openPage();
    const field = () => shown<HTMLTextAreaElement>('textarea[aria-label="Pull request description"]');
    const edit = async (words: string) => {
      shown<HTMLButtonElement>('.pr-description .pr-card-actions__trigger').click(); await settle();
      textButton('Edit description', shown('.pr-card-actions.is-open')).click(); await settle();
      changeInput(field(), words); await settle();
    };
    await edit('Older words');
    textButton('Save', shown('.pr-description')).click(); await settle();
    await openPull(1); await openPull(0);
    await edit('Newer words');
    refuse(new Error('No.')); await settle();
    assert(field().value === 'Newer words', `They must stay: ${field().value}`);
    textButton('Save', shown('.pr-description')).click(); await settle();
    assert(page.host.querySelector('.pr-description-editor') === null, `And must still be saved: ${shown('.pr-description').textContent}`);
    box().focus(); changeInput(box(), 'Half a thought');
    refuse(new Error('No.')); await settle();
    assert(field().value === 'Newer words' && document.activeElement === box(), 'Not saved either, they must come back and leave the caret where you write by now');
  }],
  ['A failure on another tab takes nothing away', async () => {
    await openPage();
    changeInput(box(), 'To be continued');
    const before = box();
    await show('Agent review');
    await show('Overview');
    assert(box() === before && before.value === 'To be continued', 'The conversation must be the one that was left');
  }],
], () => page.dispose());
