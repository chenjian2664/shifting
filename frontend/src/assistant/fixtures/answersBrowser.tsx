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
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { assert, button, changeInput, controlTimers, element, runScenarios, settle, showPage, takeBack, until } from '../../fixtures/harness';
import { HOLD_MS } from '../../home/hold';
import type { AppNotice } from '../../notices/contracts';
import type { AnswerFixDto, AnswersClickDto, Bridge, ReviewAnswerDto, ReviewAnswersDto } from '../../types';
import { NoticesOnPage } from '../../pulls/NoticesOnPage';
import { BUILT_IN, ruleNotice } from '../../rules/fixtures/builtInRules';
import { NoticeCard } from '../Cards';
import { SmallCard } from '../SmallCard';
import '../../index.css';
import '../../css/assistant.css';

const answer = (commentId: number, comment: string, reply: string, fields: Partial<ReviewAnswerDto> = {}): ReviewAnswerDto => ({ commentId, threadId: commentId, author: 'riley', comment,
  at: '2026-11-04T08:00:00Z', url: `https://github.com/acme/warehouse/pull/482#discussion_r${commentId}`, path: 'src/main/java/mirror/Backoff.java', line: 41,
  code: '    return base.multipliedBy(1L << attempt);', ready: true, reply, changed: false, test: null, change: null, decision: null, ...fields });

const CHANGED = answer(11, 'Can the wait stop at 30 seconds?', 'done', { changed: true, test: 'stopsAtThirtySeconds', change: { path: 'src/main/java/mirror/Backoff.java', additions: 1, deletions: 1, cut: false,
  patch: '@@ -41,1 +41,1 @@\n-    return base.multipliedBy(1L << attempt);\n+    return LIMIT;' } });
/** A comment as reviewers write them: a paragraph, then the code they ask for; its change starts at the imports, far from its line. */
const LONG = answer(15, ['Add a test for a refused reservation, like `TestMirrorClient.stopsAtTheLimit`, and one for closing before the end of the file. The current test still passes with the '
  + '`LimitException` branch of `MirrorPageSource.handleException` removed, and also without the `reader.close()` call. Each test below catches one of these.', '', '```java', '@Test',
'void testLimitDuringRead()', '        throws IOException', '{', '    LimitException exceeded = new LimitException("Test limit exceeded");',
'    try (PageSource pageSource = createPageSource(bytes -> { throw exceeded; })) {', '        assertThatThrownBy(() -> pageSource.next().getBlock(0)).isSameAs(exceeded);', '    }', '}', '```'].join('\r\n'),
'done', { line: 99, path: 'src/test/java/mirror/TestMirrorPageSource.java', changed: true, test: 'testLimitDuringRead', change: { path: 'src/test/java/mirror/TestMirrorPageSource.java', additions: 26, deletions: 1, cut: false,
  patch: ['@@ -24,12 +24,13 @@', ...Array.from({ length: 6 }, (_, index) => ` import mirror.spi.Part${index};`), '+import mirror.LimitException;', ...Array.from({ length: 6 }, (_, index) => ` import mirror.spi.Later${index};`),
    '@@ -96,4 +97,28 @@ void testMemory()', '     {', '-        read(source);', ...Array.from({ length: 25 }, (_, index) => `+        assertThat(source.next(${index})).isSameAs(exceeded);`), '     }', ' '].join('\n') } });
const ANSWERED = answer(12, 'Why not use the client’s own retry?', 'it can’t cap the wait');
const ASKS = answer(13, 'Should we retry a 404 too?', 'no, a 404 means the file is gone', { decision: { question: 'should we retry a 404 too?', choices: [
  { label: 'No, only reply', reason: 'A 404 means the file is gone.', reply: 'no, a 404 means the file is gone', change: false },
  { label: 'Yes, retry it once', reason: 'Some mirrors answer 404 while they sync.', reply: 'yes, it tries a 404 once more now', change: true }] } });

const FIX: AnswerFixDto = { id: 1793001600, chore: 'FAILING_CHECKS', ready: true, said: 'The new test read the `clock` twice, so I pass it in.' };
const MENDED = [{ path: 'src/main/java/mirror/Clocked.java', additions: 3, deletions: 1, patch: '@@ -12,1 +12,1 @@\n-    this.clock = clock;\n+    this.clock = requireNonNull(clock);', cut: false },
  { path: 'src/test/java/mirror/TestClocked.java', additions: 9, deletions: 0, patch: '@@ -40,0 +41,1 @@\n+    void readsTheClockOnce()', cut: false }];

const view = (taskId: string, fields: Partial<ReviewAnswersDto> = {}): ReviewAnswersDto => ({ taskId, workspaceId: 'ws1', repo: 'acme/warehouse', number: 482, url: 'https://github.com/acme/warehouse/pull/482',
  state: 'READY', since: '2026-11-04T08:30:00Z', head: 'abc1234', commits: 1, onto: null, additions: 7, deletions: 1, tests: { result: 'PASSED', failing: null }, problem: null, moved: null, fix: null, answers: [CHANGED, ANSWERED],
  otherFiles: [{ path: 'src/test/java/mirror/TestBackoff.java', additions: 6, deletions: 0, patch: '@@ -60,0 +61,1 @@\n+    void stopsAtThirtySeconds()', cut: false }], ...fields });

const notice = (taskId: string, state: ReviewAnswersDto['state'] = 'READY'): AppNotice => ({ delivery: 'INTERRUPT', deliveryReason: 'A decision needs your attention.', report: null,
  id: `answers:${taskId}:${state}:1793001600000`, kind: 'APPROVAL', taskId, workspaceId: 'ws1', turnId: 'turn-9', reviewId: null, title: 'Cap the backoff', pullRequest: 'acme/warehouse#482',
  pullRequestTitle: 'Cap the backoff', changes: null, message: '2 answers to reviewers are ready. Nothing is sent before you click.', repository: 'acme/warehouse', laneId: 'codex', occurredAt: '2026-11-04T08:30:00Z' });

/** A pull request of the user's whose checks failed, with nothing but the fix prepared. */
const mended = (taskId: string, fields: Partial<ReviewAnswersDto> = {}): ReviewAnswersDto => view(taskId, { fix: FIX, answers: [], otherFiles: MENDED, additions: 12, deletions: 1, ...fields });

/** The bridge of one card, with every write written down. */
function stub(read: () => ReviewAnswersDto | null, shown: AppNotice[] = [], replies = 2): { calls: string[]; clicks: AnswersClickDto[] } {
  const calls: string[] = [];
  const clicks: AnswersClickDto[] = [];
  const write = (name: string) => async (taskId: string) => { calls.push(`${name} ${taskId}`); };
  window.bridge = {
    readReviewAnswers: async () => read(), keepReviewAnswers: write('keep'), stopReviewAnswers: write('stop'), againReviewAnswers: write('again'),
    turnOnAgentRule: async (id: string) => { calls.push(`on ${id}`); return []; }, notNowAgentRule: async (id: string) => { calls.push(`not now ${id}`); return []; },
    sendReviewAnswers: async (taskId: string, _workspaceId: string, click: AnswersClickDto) => { calls.push(`send ${taskId}`); clicks.push(click); return { commits: 1, replies, failed: 0, changing: false }; },
    changeReviewAnswer: async (taskId: string, _workspaceId: string, commentId: number, said: string) => { calls.push(`change ${taskId} ${commentId} ${said}`); },
    readAppNotices: async () => ({ notices: shown, popupIds: [], viewedIds: [], active: true, maxHeight: 0 }), onAppNotices: () => () => {},
    removeAppNotice: async (id: string) => { calls.push(`remove ${id}`); }, openAppNotice: async (id: string) => { calls.push(`open ${id}`); }, accountViewer: async () => null, findStoredPullRequest: async () => null, onPullRequestsSynced: () => () => {},
  } as unknown as Bridge;
  return { calls, clicks };
}

async function render(node: ReactNode) {
  const { host, root, dispose } = createFixtureRoot();
  flushSync(() => root.render(node));
  await settle();
  const text = () => host.textContent ?? '';
  return { host, text, dispose, labels: () => [...host.querySelectorAll('button')].map(each => (each.getAttribute('aria-label') ?? each.textContent ?? '').trim()),
    reply: (author: string, index = 0) => host.querySelectorAll<HTMLTextAreaElement>(`textarea[aria-label="Your reply to ${author}"]`)[index],
    /** Opens the row whose comment starts so. */
    open: async (comment: string) => {
      const row = [...host.querySelectorAll<HTMLButtonElement>('.answer-row__head')].find(each => each.textContent?.includes(comment));
      assert(row !== undefined, `A row shows “${comment}”: ${text()}`);
      row.click();
      await settle();
      return element<HTMLElement>('.answer-row.is-open', host, 'The row opens');
    } };
}

const card = (id: string, read: ReviewAnswersDto | null, state?: ReviewAnswersDto['state']) => {
  let cleared = 0;
  const sent = stub(() => read);
  return render(<NoticeCard notice={notice(id, state)} onOpen={() => {}} onClear={() => { cleared++; }} />).then(shown => ({ ...shown, ...sent, cleared: () => cleared }));
};

async function sendsWhatTheCardShows(): Promise<void> {
  const shown = await card('task-send', view('task-send'));
  try {
    assert(shown.text().includes('Push 1 commit and reply to riley?') && shown.text().includes('Tests pass') && shown.text().includes('Only on this Mac'), `The question is what its button answers: ${shown.text()}`);
    assert(shown.text().includes('1 more file in this commit'), 'What else a click pushes is said');
    const row = await shown.open('Can the wait stop');
    assert(row.querySelector('.comment-excerpt')?.textContent?.includes('return LIMIT;') === true && row.textContent?.includes('New test passes: stopsAtThirtySeconds') === true,
      `An open row shows its change and its test: ${row.textContent}`);
    changeInput(shown.reply('riley'), ' done, 30 seconds ');
    await settle();
    button('Push and reply', shown.host).click();
    await settle();
    assert(JSON.stringify(shown.clicks) === JSON.stringify([{ head: 'abc1234', replies: { 11: 'done, 30 seconds', 12: 'it can’t cap the wait' }, picked: {} }]),
      `A click sends the commit the card showed and each reply as it stands: ${JSON.stringify(shown.clicks)}`);
    assert(shown.cleared() === 1, 'The card goes with its answers');
  }
  finally { shown.dispose(); }
}

/** Closed, a comment is one line of its words; open, it reads as the reviewer wrote it, and its change starts at its line. */
async function readsAsTheReviewerWroteIt(): Promise<void> {
  const shown = await card('task-long', view('task-long', { answers: [LONG], otherFiles: [] }));
  try {
    const line = element('.answer-row__comment', shown.host).textContent ?? '';
    assert(line.startsWith('Add a test for a refused reservation') && line.endsWith('catches one of these.'), `The line has the words and not the code: ${line}`);
    const row = await shown.open('Add a test');
    assert(element('.answer-row__comment', row).textContent?.startsWith('riley commented') === true, `An open row says who wrote: ${element('.answer-row__comment', row).textContent}`);
    const code = element('.slate-tl-quote pre', row, 'The code of the comment is code').textContent ?? '';
    assert(code.includes('void testLimitDuringRead()\n        throws IOException\n{') && !row.textContent?.includes('``'), `It keeps its lines: ${code}`);
    assert(row.textContent?.includes('What the agent changed') === true, 'What the agent did is told from what the reviewer wrote');
    const box = element('.comment-excerpt', row);
    const parts = [...box.querySelectorAll('tr.is-hunk')];
    assert(parts.map(part => part.textContent).join('|') === 'Lines 24–36|Lines 97–124', `Each part says its lines: ${parts.map(part => part.textContent).join('|')}`);
    const away = parts[1].getBoundingClientRect().top - box.getBoundingClientRect().top;
    assert(Math.abs(away) < 3, `The change starts at the comment’s line and not at the imports: ${away}`);
  }
  finally { shown.dispose(); }
}

async function holdsAnEmptyReplyBack(): Promise<void> {
  const shown = await card('task-empty', view('task-empty', { answers: [ANSWERED], commits: 0, tests: null, otherFiles: [] }));
  try {
    assert(shown.text().includes('Reply to riley?') && !shown.text().includes('Tests') && shown.labels().includes('Post reply'), `Without a change there is nothing to push: ${shown.text()}`);
    await shown.open('Why not use');
    changeInput(shown.reply('riley'), '  ');
    await settle();
    assert(button('Post reply', shown.host).disabled, 'An empty reply is not sent');
  }
  finally { shown.dispose(); }
}

async function asksWhatOnlyTheUserCanAnswer(): Promise<void> {
  const shown = await card('task-asks', view('task-asks', { answers: [ASKS, CHANGED] }));
  try {
    assert(shown.text().includes('riley asks: should we retry a 404 too?') && shown.text().includes('1 more is ready'), `Its question leads and the others follow: ${shown.text()}`);
    assert(shown.reply('riley').value === 'no, a 404 means the file is gone' && shown.labels().includes('Push and reply'), 'The recommended answer is picked, with its reply');
    const second = [...shown.host.querySelectorAll<HTMLElement>('[role="radio"]')][1];
    second.click();
    await settle();
    assert(shown.reply('riley').value === 'yes, it tries a 404 once more now' && shown.labels().includes('Change, push and reply'), `The other answer has its own reply and says it changes the code: ${shown.labels().join('|')}`);
    button('Change, push and reply', shown.host).click();
    await settle();
    assert(shown.clicks[0]?.picked[13] === 1 && shown.clicks[0]?.replies[13] === 'yes, it tries a 404 once more now', `The pick goes with the click: ${JSON.stringify(shown.clicks)}`);
  }
  finally { shown.dispose(); }
}

async function asksForAnotherChange(): Promise<void> {
  const shown = await card('task-change', view('task-change'));
  try {
    await shown.open('Can the wait stop');
    changeInput(shown.reply('riley'), 'my own words');
    await settle();
    button('Ask for a change', shown.host).click();
    await settle();
    changeInput(element<HTMLTextAreaElement>('textarea[aria-label="What should change?"]', shown.host, 'The field for the change opens'), 'make it 20 seconds');
    await settle();
    button('Tell the agent', shown.host).click();
    await settle();
    assert(shown.calls.join('|') === 'change task-change 11 make it 20 seconds', `The agent gets the user’s words, and nothing is sent: ${shown.calls.join('|')}`);
    assert(shown.reply('riley').value === 'done', 'The reply is the agent’s again, since it writes a new one');
  }
  finally { shown.dispose(); }
}

/** A click stays where it was pressed until it went, and one that could not go leaves the words to send again. */
async function waitsWhereItWasPressed(): Promise<void> {
  const shown = await card('task-waits', view('task-waits'));
  const push = () => button('Push and reply', shown.host);
  const answer = Promise.withResolvers<never>();
  let asked = 0;
  window.bridge.sendReviewAnswers = () => { asked++; return answer.promise; };
  try {
    await shown.open('Can the wait stop');
    changeInput(shown.reply('riley'), 'my own words');
    await settle();
    push().click();
    await settle();
    push().click();
    await settle();
    assert(asked === 1 && push().ariaBusy === 'true' && !push().disabled, 'It waits in its place, and a second press sends nothing');
    assert(button('Don’t send', shown.host).disabled && shown.reply('riley').readOnly, 'The other answer is off, and the words stand still');
    answer.reject(new Error('The branch moved'));
    await until(() => shown.host.querySelector('[role="alert"]')?.textContent === 'The branch moved', `It says why it did not go: ${shown.text()}`);
    assert(push().ariaBusy === null && shown.reply('riley').value === 'my own words' && !shown.reply('riley').readOnly, 'The words are there to send again');
  }
  finally { shown.dispose(); }
}

/** Neither a failed test nor a push by someone else leaves anything a click could send. */
async function offersNoPushWhileNothingFits(): Promise<void> {
  const failed = await card('task-failed', view('task-failed', { state: 'FAILED', head: null, tests: { result: 'FAILED', failing: 'TestMirrorClient.retriesOnce' } }), 'FAILED');
  try {
    assert(failed.text().includes('A test fails after the change. Try again?') && failed.text().includes('TestMirrorClient.retriesOnce'), `It says which test: ${failed.text()}`);
    assert(!failed.labels().some(label => /push|reply/i.test(label)), `Nothing pushes: ${failed.labels().join('|')}`);
    button('Try again', failed.host).click();
    await settle();
    assert(failed.calls.join('|') === 'again task-failed', `The agent starts again: ${failed.calls.join('|')}`);
  }
  finally { failed.dispose(); }
  const moved = await card('task-moved', view('task-moved', { state: 'MOVED', head: null, moved: { by: 'ana', commits: 2 } }), 'MOVED');
  try {
    assert(moved.text().includes('ana pushed to this branch. Prepare the answers again?') && moved.text().includes('2 new commits') && !moved.labels().some(label => /push|reply/i.test(label)),
      `Someone else’s commits stop the push: ${moved.text()}`);
    button('Don’t send', moved.host).click();
    await settle();
    assert(moved.calls.join('|') === 'keep task-moved', `Don’t send gives the answers up: ${moved.calls.join('|')}`);
  }
  finally { moved.dispose(); }
  const outdated = await card('task-outdated', mended('task-outdated', { state: 'MOVED', head: null, commits: 0, moved: { by: 'ana', commits: 1 } }), 'MOVED');
  try {
    assert(outdated.text().includes('ana pushed to this branch. Prepare the fix again?') && outdated.text().includes('Nothing was pushed') && !outdated.labels().includes('Push') && outdated.labels().includes('Don’t push'),
      `A fix that no longer fits is not pushed: ${outdated.text()}`);
  }
  finally { outdated.dispose(); }
}

/** Only code waits: one row in the agent's words opens to what it changed, and one click pushes it. */
async function pushesAPreparedFix(): Promise<void> {
  const shown = await card('task-fix', mended('task-fix'));
  try {
    assert(shown.text().includes('Push the fix for the failing checks?') && shown.text().includes('Tests pass') && shown.text().includes('Only on this Mac'), `The question is what its button does: ${shown.text()}`);
    assert(!shown.text().includes('repl') && !shown.text().includes('more file'), `Nobody is answered, and its row has all of its files: ${shown.text()}`);
    const row = await shown.open('The new test read the clock twice');
    assert(row.querySelectorAll('.answer-row__code').length === 2 && row.textContent?.includes('requireNonNull(clock)') === true, `The row opens to what it changed: ${row.textContent}`);
    button('Ask for a change', shown.host).click();
    await settle();
    changeInput(element<HTMLTextAreaElement>('textarea[aria-label="What should change?"]', shown.host, 'The field for the change opens'), 'keep the old constructor');
    await settle();
    button('Tell the agent', shown.host).click();
    await settle();
    assert(shown.calls.join('|') === `change task-fix ${FIX.id} keep the old constructor`, `The agent gets the user’s words about the fix: ${shown.calls.join('|')}`);
    button('Push', shown.host).click();
    await settle();
    assert(JSON.stringify(shown.clicks) === JSON.stringify([{ head: 'abc1234', replies: {}, picked: {} }]), `A click pushes the commit the card showed: ${JSON.stringify(shown.clicks)}`);
    button('Don’t push', shown.host).click();
    await settle();
    assert(shown.calls.at(-1) === 'keep task-fix', `Don’t push gives the fix up: ${shown.calls.join('|')}`);
  }
  finally { shown.dispose(); }
}

/** A solved conflict beside answers goes out with them, and the card says that the branch was moved. */
async function sendsAFixWithTheAnswers(): Promise<void> {
  const shown = await card('task-both', view('task-both', { fix: { ...FIX, chore: 'CONFLICT', said: 'Main named the same target. I kept your name.' }, onto: 'main', commits: 5, otherFiles: MENDED }));
  try {
    assert(shown.text().includes('Push the fix and reply to riley?') && shown.text().includes('Rebased onto main'), `One question for both, and what the push does to the branch: ${shown.text()}`);
    assert(shown.host.querySelectorAll('.answer-row').length === 3 && shown.labels().includes('Push and reply') && shown.labels().includes('Don’t send'), `A row each and one click: ${shown.labels().join('|')}`);
  }
  finally { shown.dispose(); }
  const early = await card('task-early', mended('task-early', { fix: { ...FIX, ready: false, said: null }, answers: [ANSWERED], commits: 0, tests: null, otherFiles: [] }));
  try {
    assert(early.text().includes('Being fixed, ready in a few minutes') && early.labels().includes('Post reply'), `What is ready can go out before the fix: ${early.text()}`);
  }
  finally { early.dispose(); }
}

/** While the agent answers a newer comment, what is ready can go out, but nothing more is asked of the agent. */
async function asksNothingMoreOfABusyAgent(): Promise<void> {
  const newer = answer(14, 'And the docs?', '', { ready: false, reply: null });
  const shown = await card('task-busy', view('task-busy', { answers: [ASKS, CHANGED, newer] }));
  try {
    assert(shown.text().includes('Being answered, ready in a few minutes') && !button('Push and reply', shown.host).disabled, `What is ready can go out: ${shown.text()}`);
    await shown.open('Can the wait stop');
    assert(button('Ask for a change', shown.host).disabled, 'Another change waits');
    [...shown.host.querySelectorAll<HTMLElement>('[role="radio"]')][1].click();
    await settle();
    assert(button('Change, push and reply', shown.host).disabled, 'So does the answer that needs one');
  }
  finally { shown.dispose(); }
}

async function saysWhenTheyNoLongerWait(): Promise<void> {
  for (const read of [null, view('task-gone', { state: 'WORKING', head: null, answers: [{ ...CHANGED, ready: false }] })]) {
    const shown = await card('task-gone', read);
    try {
      assert(shown.text().includes('This no longer waits for you.') && !shown.labels().some(label => /push|reply/i.test(label)), `What was settled elsewhere leaves nothing to send: ${shown.text()}`);
    }
    finally { shown.dispose(); }
  }
}

/** Beside My work, the question leads and a comment's words have the room of its place. */
async function leadsWithTheQuestionInASmallCard(): Promise<void> {
  stub(() => view('task-small'));
  const small = notice('task-small');
  const shown = await render(<SmallCard notice={small}><NoticeCard notice={small} onOpen={() => {}} onClear={() => {}} /></SmallCard>);
  try {
    await until(() => shown.labels().includes('Push and reply'), 'The small card shows');
    assert(shown.host.querySelector('.small-card__words')?.textContent === 'Push 1 commit and reply to riley?' && shown.host.querySelector('.small-card__line')?.textContent?.startsWith('riley left 2 comments') === true,
      `The question leads, under what it is about: ${shown.text()}`);
    assert(getComputedStyle(element('.answer-row__place > code', shown.host, 'A row knows its place')).display === 'none', 'The place gives way to the comment');
  }
  finally { shown.dispose(); }
  for (const [answers, about] of [[[], 'Its checks fail'], [[CHANGED, ANSWERED], 'Its checks fail, and riley left 2 comments']] as const) {
    const fixed = notice('task-small-fix');
    stub(() => mended('task-small-fix', { answers: [...answers] }));
    const both = await render(<SmallCard notice={fixed}><NoticeCard notice={fixed} onOpen={() => {}} onClear={() => {}} /></SmallCard>);
    try {
      await until(() => both.labels().includes(answers.length === 0 ? 'Push' : 'Push and reply'), `The small card of a fix shows: ${both.text()}`);
      assert(both.host.querySelector('.small-card__line')?.textContent?.startsWith(about) === true, `Above it stands what is wrong: ${both.host.querySelector('.small-card__line')?.textContent}`);
    }
    finally { both.dispose(); }
  }
}

/** Merged by hand once more, its page asks whether Shifting does it from now on; the pages of those merged earlier no longer do. */
async function asksAboutARuleOnThePage(): Promise<void> {
  const { calls } = stub(() => null, [ruleNotice(BUILT_IN.merge, 5)]);
  const clock = Date.now;
  const now = clock();
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  for (const [number, updatedAt] of [[4529, ago(120)], [482, ago(1)]] as const) {
    const quiet = await render(<NoticesOnPage repo="acme/warehouse" number={number} updatedAt={updatedAt} />);
    assert(quiet.text() === '', `Only where the user just did it: ${quiet.text()}`);
    quiet.dispose();
  }
  Date.now = () => now;
  const timers = controlTimers(HOLD_MS);
  const shown = await render(<NoticesOnPage repo="Acme/Warehouse" number={4528} updatedAt={ago(1)} />);
  try {
    await until(() => shown.labels().includes('Yes, from now on'), 'The page asks where the merge was made');
    assert(shown.text().startsWith('Merge your approved pull requests for you from now on?') && shown.labels().includes('Not now'), `The question leads: ${shown.text()}`);
    button('Yes, from now on', shown.host).click();
    await settle();
    assert(calls.length === 0 && shown.text().includes('Turning it on'), `The yes can still be undone: ${calls.join('|')}`);
    assert(timers.tick() === 1, 'It turns on after five seconds');
    await until(() => shown.text() === 'From now on Shifting merges yours once they are approved and checks pass', `The page says what is so from now on: ${shown.text()}`);
    assert(calls.join('|') === `on builtin-merge-when-ready|remove ${ruleNotice(BUILT_IN.merge, 5).id}`, `One click turns it on once: ${calls.join('|')}`);
  }
  finally {
    shown.dispose();
    timers.restore();
    Date.now = clock;
  }
}

/** On the pull request’s own page a click waits five seconds with Undo, and what it sent shows although its notice is gone. */
async function holdsTheClickOnThePage(): Promise<void> {
  const { calls, clicks } = stub(() => view('task-page'), [notice('task-page')]);
  const other = await render(<NoticesOnPage repo="acme/warehouse" number={483} updatedAt={null} />);
  assert(other.text() === '', 'Another pull request shows nothing');
  other.dispose();
  const clock = Date.now;
  const now = clock();
  Date.now = () => now;
  const timers = controlTimers(HOLD_MS);
  const shown = await render(<NoticesOnPage repo="Acme/Warehouse" number={482} updatedAt={null} />);
  try {
    await until(() => shown.labels().includes('Push and reply'), 'The box shows on its pull request');
    button('Push and reply', shown.host).click();
    await settle();
    assert(calls.length === 0 && shown.text().includes('Pushing 1 commit and posting 2 replies'), `Nothing is sent yet: ${calls.join('|')}`);
    await takeBack(shown.host.querySelector<HTMLButtonElement>('.hold-undo'));
    assert(timers.tick() === 0 && calls.length === 0 && !shown.text().includes('Pushing'), 'Undo sends nothing');
    // Home's own card lies under the page meanwhile, and is what the user goes back to.
    const home = await render(<NoticeCard notice={notice('task-page')} onOpen={() => {}} onClear={() => {}} />);
    await until(() => home.labels().includes('Push and reply'), 'The card on Home offers the same');
    await shown.open('Can the wait stop');
    changeInput(shown.reply('riley'), 'done, 30 seconds');
    await settle();
    await home.open('Can the wait stop');
    assert(home.reply('riley').value === 'done, 30 seconds', `What was written on the page is what Home sends: ${home.reply('riley').value}`);
    changeInput(home.reply('riley'), 'done, it stops at 30');
    await settle();
    assert(shown.reply('riley').value === 'done, it stops at 30', `And the other way round: ${shown.reply('riley').value}`);
    button('Push and reply', shown.host).click();
    await settle();
    assert(timers.tick() === 1, 'The click goes out after five seconds');
    await until(() => shown.text().includes('1 commit pushed and 2 replies posted'), 'What was sent is said');
    assert(clicks[0].replies[11] === 'done, it stops at 30', `In the words that stood there last: ${clicks[0].replies[11]}`);
    assert(calls.join('|') === `send task-page|remove ${notice('task-page').id}`, `One click sends once: ${calls.join('|')}`);
    home.dispose();
  }
  finally {
    shown.dispose();
    timers.restore();
    Date.now = clock;
  }
}

async function approvesReviewFixesOnThePage(): Promise<void> {
  const review = { ...notice('task-fix'), id: 'review-fix:task-fix:one', message: 'Let Auto-Review fix handle @riley’s comment?' };
  const { calls } = stub(() => null, [review]);
  window.bridge.readReviewFixApproval = async () => ({ requestId: 'one', repo: 'acme/warehouse', number: 482, author: 'riley',
    comments: [{ commentId: 11, path: 'Backoff.java', line: 41, comment: 'Can the wait stop at 30 seconds?', url: null }] });
  window.bridge.decideReviewFix = async (...args) => { calls.push(args.join(' ')); };
  const other = await render(<NoticesOnPage repo="acme/warehouse" number={482} workspaceId="ws2" updatedAt={null} />);
  assert(other.text() === '', 'Another workspace does not authorize this task');
  other.dispose();
  const small = await render(<SmallCard notice={review}><NoticeCard notice={review} onOpen={() => {}} onClear={() => {}} /></SmallCard>);
  try {
    const yes = button('Approve and fix', small.host);
    yes.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', metaKey: true }));
    await settle();
    assert(small.labels().includes('Approve and fix') && calls.length === 0, 'The card shortcut does not start approval');
  }
  finally { small.dispose(); }
  const timers = controlTimers(HOLD_MS);
  const shown = await render(<NoticesOnPage repo="Acme/Warehouse" number={482} workspaceId="ws1" updatedAt={null} />);
  try {
    await until(() => shown.labels().includes('Approve and fix'), 'The review fix asks on this pull request');
    assert(shown.text().includes(review.message) && shown.text().includes('Can the wait stop at 30 seconds?'), 'The card includes the comment that needs approval');
    button('Approve and fix', shown.host).click(); await settle();
    assert(calls.length === 0 && shown.text().includes('Approving'), 'Approval waits for Undo');
    await takeBack(shown.host.querySelector<HTMLButtonElement>('.hold-undo'));
    assert(timers.tick() === 0 && calls.length === 0, 'Undo leaves it pending');
    button('Approve and fix', shown.host).click(); await settle();
    assert(timers.tick() === 1, 'Confirmation is sent once');
    await until(() => shown.text().includes('Approved this review fix'), 'The receipt confirms just this fix');
    assert(calls.join('|') === `task-fix ws1 one true|remove ${review.id}`, 'The click approved this request and cleared its notice');
  }
  finally { shown.dispose(); timers.restore(); }
}

async function readsAgainWhatItCouldNot(): Promise<void> {
  let failing = true;
  stub(() => { if (failing) throw new Error('The backend is starting'); return view('task-unread'); });
  const shown = await render(<NoticeCard notice={notice('task-unread')} onOpen={() => {}} onClear={() => {}} />);
  try {
    assert(shown.text().includes('Couldn’t load what the agent preparedThe backend is starting') && !shown.text().includes('no longer waits') && !shown.labels().includes('Push and reply'),
      `It says what it could not read, and why: ${shown.text()}`);
    failing = false;
    button('Try again', shown.host).click();
    await settle();
    assert(shown.text().includes('Push 1 commit and reply to riley?') && !shown.text().includes('Couldn’t load'), `Read again, it asks: ${shown.text()}`);
    // Coming back to the app reads it anew.
    failing = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    assert(shown.text().includes('Push 1 commit and reply to riley?') && !shown.text().includes('The backend is starting'), `A later read that fails leaves what is there: ${shown.text()}`);
  }
  finally { shown.dispose(); }
}

const SCENARIOS: Parameters<typeof runScenarios>[0] = [
  ['a click sends the commit the card showed and each reply as the user left it', sendsWhatTheCardShows],
  ['a long comment is one line of words, and opens as its reviewer wrote it', readsAsTheReviewerWroteIt],
  ['an empty reply is held back', holdsAnEmptyReplyBack],
  ['a question only the user can answer leads, and its answers each have their own reply', asksWhatOnlyTheUserCanAnswer],
  ['another change goes to the agent in the user’s words', asksForAnotherChange],
  ['a pressed button waits in its place, and a failure leaves the words', waitsWhereItWasPressed],
  ['a prepared fix is one row in the agent’s words and one click', pushesAPreparedFix],
  ['a fix goes out with the answers beside it, and the card says that the branch was moved', sendsAFixWithTheAnswers],
  ['a failed test or a push by someone else leaves nothing to push', offersNoPushWhileNothingFits],
  ['while the agent answers a newer comment, nothing more is asked of it', asksNothingMoreOfABusyAgent],
  ['what was settled elsewhere says so', saysWhenTheyNoLongerWait],
  ['what could not be read says why, and is read again when asked', readsAgainWhatItCouldNot],
  ['a small card leads with the question', leadsWithTheQuestionInASmallCard],
  ['on the pull request’s page a click waits with Undo and then says what it sent', holdsTheClickOnThePage],
  ['an Auto-Review fix approval for the pull request waits with Undo and the card shortcut cannot grant it', approvesReviewFixesOnThePage],
  ['the page of a pull request asks about the rule whose job the user did there last', asksAboutARuleOnThePage],
];

export async function run(): Promise<{ name: string; error?: string }[]> {
  const restore = showPage();
  try { return await runScenarios(SCENARIOS); }
  finally { restore(); }
}

/** One card on a page of its own, for a picture; `opened` unfolds its first row. */
export async function showPreview(which: 'fix' | 'both' | 'moved' | 'comment', opened = false): Promise<void> {
  document.body.replaceChildren();
  const both = { fix: { ...FIX, chore: 'CONFLICT' as const, said: 'Main named the same target. I kept your name.' }, onto: 'main', commits: 5, additions: 19, otherFiles: MENDED };
  const read = which === 'fix' ? mended('task-look') : which === 'both' ? view('task-look', both) : which === 'comment' ? view('task-look', { answers: [LONG], otherFiles: [], additions: 26 })
    : mended('task-look', { state: 'MOVED', head: null, commits: 0, moved: { by: 'ana', commits: 1 }, otherFiles: [] });
  stub(() => read, [notice('task-look', read.state)]);
  const shown = await render(<NoticesOnPage repo="acme/warehouse" number={482} updatedAt={null} />);
  await until(() => shown.labels().includes('Open task'), 'The box shows');
  if (opened) element<HTMLButtonElement>('button.answer-row__head', shown.host).click();
  await settle();
}
