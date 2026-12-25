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
import { assert, button, changeInput, element, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { Bridge, DiffCommitDto, DiffFileContentDto, DiffFileDto, PullRequestDetailDto } from '../../types';
import PullChanges, { pullReviewThreads } from '../PullChanges';
import { usePullRequestChanges, type PullRequestChangesSource } from '../usePullRequestChanges';
import { pr, prDetail, timelineActivity, timelineComment } from './pullRequest';
import '../../css/base.css';
import '../../css/pulls.css';

const added = (name: string, from: number, count: number) => Array.from({ length: count }, (_, line) => `+const ${name}${from + line} = ${from + line};`);
/** One file with two parts; between them stands code that is not shown. */
const parts = (filename: string, first: string[], second: string[] = []): DiffFileDto => {
  const hunk = (at: number, lines: string[]) => lines.length === 0 ? [] : [`@@ -${at},0 +${at},${lines.length} @@`, ...lines];
  return { filename, status: 'modified', additions: first.length + second.length, deletions: 0, patch: [...hunk(1, first), ...hunk(200, second)].join('\n') };
};
const commit = (sha: string, parentSha: string): DiffCommitDto => ({ sha, parentSha, message: sha, author: 'dana-park', authoredAt: null });
const COMMITS = [commit('one', 'base'), commit('two', 'one')];
const PUSHED = [...COMMITS, commit('three', 'two'), commit('four', 'three'), commit('five', 'four')];

const top = parts('src/Alpha.ts', added('alpha', 1, 30));
const middle = parts('src/Middle.ts', added('middle', 1, 40), added('tail', 1, 40));
const last = parts('src/Zulu.ts', added('zulu', 1, 40));
/** Two lines came in over the ones that were there, and one of them is another now. */
const pushedMiddle = parts('src/Middle.ts', [...added('middle', 1, 10), '+const fresh = 1;', '+const fresher = 2;', ...added('middle', 11, 19), '+const middle30 = 300;', ...added('middle', 31, 10)], added('tail', 1, 40));

type World = { files: DiffFileDto[]; commits: DiffCommitDto[]; revision: string; ranges: Record<string, DiffFileDto[]>; text: () => Promise<DiffFileContentDto>; fails: string | null; threads: PullRequestDetailDto['recentActivity']; calls: string[] };
let world: World;
let changes: PullRequestChangesSource;
let page: ReturnType<typeof createFixtureRoot>;
/** Words that are not sent outlast a page, so each scenario has a pull request of its own. */
let number = 0;
let release: (() => void) | null = null;
/** Whether the page shows them, as the panel beside a task does until it is closed. */
let panel = true;
const answer = async <T,>(value: () => T): Promise<T> => {
  if (release !== null) await new Promise<void>(done => { const before = release; release = () => { before?.(); done(); }; });
  if (world.fails !== null) throw new Error(world.fails);
  return value();
};

function Page() {
  const target = pr({ repo: 'owner/repo', number, origin: 'REVIEW_REQUESTED' });
  changes = usePullRequestChanges(target, { revision: world.revision });
  const detail = prDetail({ repo: 'owner/repo', number, changedFiles: 12, additions: 345, deletions: 67, recentActivity: world.threads });
  return panel && <PullChanges changes={changes} counts={{ files: detail.changedFiles, additions: detail.additions, deletions: detail.deletions }}
    reviewThreads={pullReviewThreads(target, detail, undefined, async () => {}, () => {})}
    id={detail.id} repo="owner/repo" number={number} canReview pendingComments={[]} onPendingCommentsChange={() => {}} onDetailChange={() => {}} />;
}
const render = () => flushSync(() => page.root.render(<Page />));

async function open(over: Partial<World> = {}): Promise<void> {
  world = { files: [top, middle, last], commits: COMMITS, revision: 'first', ranges: {}, text: async () => ({ oldContent: null, newContent: null }), fails: null, threads: [], calls: [], ...over };
  release = null;
  panel = true;
  number++;
  const bridge = {
    fetchPrDiffFiles: () => answer(() => world.files),
    fetchPrDiffCommits: () => answer(() => world.commits),
    refreshPrDiffFiles: (_repo, _number, base, head) => { world.calls.push(`files ${base}..${head}`); return answer(() => world.ranges[`${base}..${head}`] ?? []); },
    refreshPrDiffFileContent: (_repo, _number, path, base, head) => { world.calls.push(`text ${path} ${base}..${head}`); return world.text(); },
    getUserProfile: async () => ({ login: 'jordan', avatarUrl: null }),
  } satisfies Pick<Bridge, 'fetchPrDiffFiles' | 'fetchPrDiffCommits' | 'refreshPrDiffFiles' | 'refreshPrDiffFileContent'> & Record<'getUserProfile', unknown>;
  Object.defineProperty(window, 'bridge', { configurable: true, value: bridge });
  page = createFixtureRoot();
  page.host.style.cssText = 'display: flex; flex-direction: column; width: 900px; height: 560px';
  render();
}
/** What the reader does is what makes newer files wait. */
async function opened(over: Partial<World> = {}): Promise<void> {
  await open(over);
  await until(() => page.host.querySelector('.pull-diff-code') !== null, 'The files must be drawn');
  page.host.querySelector('.pull-changes')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
}
async function push(files: DiffFileDto[], over: Partial<World> = {}): Promise<void> {
  world = { ...world, files, commits: PUSHED, revision: `${world.revision}+`, ...over };
  render();
  await until(() => newer() !== null, 'Newer files must be offered');
}

const scroller = () => element('.pull-changes__scroll', page.host);
const row = (path: string, line: number) => page.host.querySelector<HTMLElement>(`[data-diff-row="${path}:RIGHT:${line}"]`);
const topOf = (node: Element) => Math.round(node.getBoundingClientRect().top);
const newer = () => page.host.querySelector('.pull-changes__newer');
const show = async () => { button(newer()?.querySelector('button')?.getAttribute('aria-label') ?? 'Show', page.host).click(); await settle(); };
const words = () => page.host.querySelector<HTMLTextAreaElement>('.is-review-composer textarea, .pull-diff-adrift textarea');
const heading = () => page.host.querySelector('.is-review-composer .pull-diff-review__header strong')?.textContent;
/** Brings the line to the middle of the view and writes on it, with the caret inside the words. */
async function write(path: string, line: number, text: string): Promise<void> {
  const target = row(path, line);
  assert(target !== null, `Missing line ${line} of ${path}`);
  scroller().scrollTop += target.getBoundingClientRect().top - scroller().getBoundingClientRect().top - 220;
  await settle();
  button(`Add a comment on new line ${line}`, element(`[data-file-card="${path}"]`, page.host)).click();
  await until(() => words() !== null, 'The line’s box must open');
  const field = element<HTMLTextAreaElement>('.is-review-composer textarea', page.host);
  field.focus();
  changeInput(field, text);
  field.setSelectionRange(4, 4);
  await settle();
}

export const run = () => runScenarios([
  ['Newer files wait while you write, and come in around your words', async () => {
    await opened();
    button('src/Alpha.ts', page.host).click();
    await settle();
    await write('src/Middle.ts', 20, 'Could this name say more?');
    const field = words(), before = field === null ? 0 : topOf(field), at = scroller().scrollTop, reader = row('src/Middle.ts', 20);
    await push([top, pushedMiddle, last]);
    assert(newer()?.querySelector('.pull-changes__newer-what')?.textContent === '3 new commits', `The bar says what waits: ${newer()?.textContent}`);
    assert(words() === field && document.activeElement === field && field?.value === 'Could this name say more?' && scroller().scrollTop === at && row('src/Middle.ts', 20) === reader,
      'Nothing on the page may change by itself');
    const place = element('.pull-changes__toolbar', page.host).offsetHeight;
    await show(); await settle();
    assert(newer() === null && element('.pull-changes__toolbar', page.host).offsetHeight === place, 'Shown, nothing waits, and the bar keeps its height');
    assert(heading() === 'Add a comment on line R22' && row('src/Middle.ts', 22) === reader, `The comment goes along with its line: ${heading()}`);
    assert(words() === field && document.activeElement === field && field?.selectionStart === 4 && Math.abs(topOf(field) - before) <= 1,
      `The words, the caret and their height stay: ${field === null ? 'gone' : topOf(field)} against ${before}`);
    assert(element('[data-file-card="src/Alpha.ts"] .pull-diff-file__toggle', page.host).getAttribute('aria-expanded') === 'false', 'A folded file stays folded');
  }],
  ['Without words the line you read stays, and so does the page when a refresh brings nothing new', async () => {
    await opened();
    const reads = row('src/Middle.ts', 38);
    assert(reads !== null, 'The line must be there');
    scroller().scrollTop += reads.getBoundingClientRect().top - scroller().getBoundingClientRect().top - 60;
    await settle();
    const before = topOf(reads), at = scroller().scrollTop;
    const answered = changes.refresh();
    assert(await answered === null, 'A refresh must answer once it is done');
    await settle();
    assert(row('src/Middle.ts', 38) === reads && scroller().scrollTop === at && newer() === null, 'The same files must not be drawn again');
    world = { ...world, files: [top, pushedMiddle, last], commits: PUSHED, revision: 'second' };
    render();
    await changes.refresh();
    await settle(); await settle();
    assert(row('src/Middle.ts', 40) === reads && Math.abs(topOf(reads) - before) <= 1, `Asked for, new code comes in around the line you read: ${topOf(reads)} against ${before}`);
    await push([top, middle, last]);
    element('.pull-changes__newer button', page.host).focus();
    await show();
    const line = document.activeElement?.closest<HTMLElement>('[data-diff-row]');
    assert(line?.dataset.diffRow === 'src/Middle.ts:RIGHT:37', `Shown with a key, the keyboard is at the first line you see: ${document.activeElement?.outerHTML.slice(0, 120)}`);
  }],
  ['A comment on a line that changed keeps its words under the file, at the same height', async () => {
    await opened();
    await write('src/Middle.ts', 30, 'Why thirty?');
    const field = words(), before = field === null ? 0 : topOf(field);
    await push([top, pushedMiddle, last]);
    await show(); await settle();
    const kept = words();
    assert(kept !== null && kept.closest('.pull-diff-adrift') !== null && kept.value === 'Why thirty?', 'The words must stand in a card of their own');
    assert(document.activeElement === kept && kept.selectionStart === 4 && Math.abs(topOf(kept) - before) <= 1, `At the same height, with the caret: ${topOf(kept)} against ${before}`);
    const card = element('.pull-diff-adrift', page.host), section = element('.pull-diff-threads', page.host);
    assert(card.querySelector('.comment-excerpt, .is-excerpt')?.textContent?.includes('const middle30 = 30;') === true && section.textContent?.includes('This line changed.') === true,
      `The card shows the line as it was: ${section.textContent}`);
    changeInput(kept, ''); await settle();
    assert(words() === kept && document.activeElement === kept, 'Erasing the words for others must not close their box');
    changeInput(kept, 'Why three hundred?'); await settle();
    button('Add a comment on new line 33', element('[data-file-card="src/Middle.ts"]', page.host)).click();
    await settle();
    assert(page.host.querySelector('.pull-diff-adrift') === null && heading() === 'Add a comment on line R33' && words()?.value === 'Why three hundred?', 'Another line takes the words');
  }],
  ['An empty box goes with its line', async () => {
    await opened();
    await write('src/Middle.ts', 30, '');
    await push([top, pushedMiddle, last]);
    await show(); await settle();
    assert(words() === null && page.host.querySelector('.pull-diff-threads') === null, 'Nothing was written, so nothing stays');
  }],
  ['A file the push takes away stays for the words written on it', async () => {
    await opened();
    await write('src/Zulu.ts', 5, 'Is this still used?');
    await push([top, middle]);
    await show(); await settle();
    const ghost = page.host.querySelector('[data-file-card="src/Zulu.ts"]');
    const field = words();
    assert(ghost?.textContent?.includes('The new commits leave this file as it was before.') === true && field?.value === 'Is this still used?', 'The file must stay for the words');
    changeInput(field, ''); await settle();
    assert(words() === field, 'And while they are erased for others');
    changeInput(field, 'Is it?'); await settle();
    page.dispose(); page = createFixtureRoot(); render();
    await until(() => words()?.value === 'Is it?', 'It must be there again when you come back to the pull request');
    button('Cancel', element('[data-file-card="src/Zulu.ts"]', page.host)).click();
    await settle();
    assert(page.host.querySelector('[data-file-card="src/Zulu.ts"]') === null, 'Without words nothing keeps it');
  }],
  ['One file at a time, the open file and its line stay', async () => {
    const many = Array.from({ length: 25 }, (_, index) => parts(`src/File${String(index).padStart(2, '0')}.ts`, added(`file${index}of`, 1, 60)));
    await opened({ files: many });
    button('src/File12.ts', page.host).click();
    await until(() => row('src/File12.ts', 1) !== null, 'The file must open');
    await write('src/File12.ts', 40, 'Half a thought');
    const field = words(), before = field === null ? 0 : topOf(field);
    await push([parts('src/Another.ts', added('another', 1, 60)), ...many]);
    await show(); await settle();
    assert(page.host.querySelectorAll('.pull-diff-code').length === 1 && words() === field && field !== null && Math.abs(topOf(field) - before) <= 1,
      `A file more must not fold the open one or move it: ${field === null ? 'gone' : topOf(field)} against ${before}`);
    // Gone, it leaves the files around it where they are, and nothing opens in its place.
    button('Cancel', element('.is-review-composer', page.host)).click();
    await settle();
    const near = element('[data-file-card="src/File13.ts"]', page.host);
    near.scrollIntoView({ block: 'center' });
    await settle();
    const height = topOf(near);
    await push([...many.slice(0, 12), ...many.slice(13)]);
    await show(); await settle();
    assert(page.host.querySelector('.pull-diff-code') === null && Math.abs(topOf(near) - height) <= 1, `The next file stays in its place: ${topOf(near)} against ${height}`);
  }],
  ['Grown far too large, only the file you write in stays open', async () => {
    const small = Array.from({ length: 8 }, (_, index) => parts(`src/A${index}.ts`, added(`small${index}of`, 1, 5)));
    await opened({ files: [...small, top, middle] });
    await write('src/Middle.ts', 3, 'Half a thought');
    const field = words(), before = field === null ? 0 : topOf(field);
    assert(element('[data-file-card="src/Alpha.ts"]', page.host).getBoundingClientRect().bottom > scroller().getBoundingClientRect().top + 60, 'Another file must be in view above it');
    await push([...small, top, middle, parts('src/Zz.ts', added('zz', 1, 2_500))]);
    await show(); await settle();
    const open = [...page.host.querySelectorAll('.pull-diff-code')].map(code => code.closest<HTMLElement>('[data-file-card]')?.dataset.fileCard).join();
    assert(open === 'src/Middle.ts' && words() === field && field !== null && document.activeElement === field && Math.abs(topOf(field) - before) <= 1,
      `Your file and your words must stay: ${open}, ${field === null ? 'gone' : topOf(field)} against ${before}`);
  }],
  ['The keyboard on a button elsewhere does not choose that file', async () => {
    const small = Array.from({ length: 8 }, (_, index) => parts(`src/A${index}.ts`, added(`small${index}of`, 1, 5)));
    const grow = () => push([...small, top, middle, parts('src/Zz.ts', added('zz', 1, 2_500))]);
    const open = () => [...page.host.querySelectorAll('.pull-diff-code')].map(code => code.closest<HTMLElement>('[data-file-card]')?.dataset.fileCard).join();
    await opened({ files: [...small, top, middle] });
    element('.pull-diff-file__toggle', page.host).focus();
    scroller().scrollTop += topOf(element('[data-diff-row="src/Middle.ts:RIGHT:20"]', page.host)) - topOf(scroller()) - 60;
    await settle();
    await grow(); await show(); await settle();
    assert(open() === 'src/Middle.ts', `The file you read must stay open, not the one you pressed before: ${open()}`);
    page.dispose();
    await opened({ files: [...small, top, middle] });
    await write('src/Middle.ts', 3, 'Half a thought');
    await grow();
    element('.pull-changes__newer button', page.host).focus();
    await show(); await settle();
    assert(open() === 'src/Middle.ts' && words()?.value === 'Half a thought' && document.activeElement === words(), `So must the one you wrote in, when you go to the button with the keyboard, which is in your words again: ${open()}`);
  }],
  ['A bar that grows a line for the newer files leaves the code where it is', async () => {
    await opened();
    const reads = row('src/Middle.ts', 38), bar = () => element('.pull-changes__toolbar', page.host).offsetHeight, height = bar();
    assert(reads !== null, 'The line must be there');
    // Just as wide as the bar needs to stand in one line without the button.
    let width = 900;
    while (bar() === height) page.host.style.width = `${--width}px`;
    page.host.style.width = `${width + 1}px`;
    scroller().scrollTop += reads.getBoundingClientRect().top - scroller().getBoundingClientRect().top - 60;
    await settle(); await settle();
    const before = topOf(reads);
    await push([top, pushedMiddle, last]);
    assert(bar() > height && Math.abs(topOf(reads) - before) <= 1, `The line you read must stay where it is under a bar of ${bar()} px instead of ${height}: ${topOf(reads)} against ${before}`);
    await show(); await settle();
    assert(bar() === height && Math.abs(topOf(reads) - before) <= 1, `And when the bar shrinks again: ${topOf(reads)} against ${before}`);
  }],
  ['Chosen commits stay chosen, and Show keeps your line in the whole pull request', async () => {
    const chosen = parts('src/Middle.ts', added('middle', 1, 40));
    await opened({ ranges: { 'base..one': [chosen] } });
    flushSync(() => changes.changeCommitRange({ start: 0, end: 0 }));
    await until(() => page.host.querySelectorAll('.pull-diff-file').length === 1, 'The chosen commit’s one file must show');
    await write('src/Middle.ts', 20, 'Could this name say more?');
    const field = words(), before = field === null ? 0 : topOf(field);
    await push([top, pushedMiddle, last]);
    assert(words() === field && page.host.querySelectorAll('.pull-diff-file').length === 1, 'A push must leave the chosen commits alone');
    await changes.refresh();
    await settle();
    assert(words() === field && page.host.querySelectorAll('.pull-diff-file').length === 1 && newer() === null, 'So must a refresh, which knows the new commits from then on');
    assert(page.host.querySelector('.pull-commit-picker > button')?.textContent?.includes('1 of 5') === true, 'The picker lists them');
    world = { ...world, ranges: {}, commits: [...PUSHED, commit('six', 'five')], files: [top, pushedMiddle, last, parts('src/Zz.ts', added('zz', 1, 3))], revision: 'later' };
    render();
    await until(() => newer() !== null, 'One more must be offered');
    await show(); await settle();
    assert(page.host.querySelectorAll('.pull-diff-file').length === 4 && heading() === 'Add a comment on line R22' && words()?.value === 'Could this name say more?', 'Show must bring all of it');
    assert(field !== null && words() === field && document.activeElement === field && Math.abs(topOf(field) - before) <= 1, `Around your line: ${field === null ? 'gone' : topOf(field)} against ${before}`);
  }],
  ['The bar is true from the start, and a failed read offers another try', async () => {
    let answers = () => {};
    const waits = new Promise<void>(done => { answers = done; });
    await open();
    page.dispose();
    release = () => {};
    const wait = release;
    page = createFixtureRoot();
    assert(wait !== null, 'The host must be slow');
    world = { ...world, fails: 'GitHub did not answer in time.' };
    render();
    await settle();
    const says = () => page.host.querySelector('.pull-changes__files-toggle')?.textContent;
    assert(says() === '12 changed files' && page.host.querySelector('.pull-changes__totals')?.textContent === '+345−67', `The pull request’s own numbers show first: ${says()}`);
    assert(page.host.querySelector('.slate-loading')?.textContent === 'Loading files…', 'And what is being read');
    release?.(); release = null; answers(); await waits;
    await until(() => page.host.querySelector('.slate-state') !== null, 'A failure must say so');
    assert(page.host.textContent?.includes('GitHub did not answer in time.') === true && !page.host.textContent?.includes('No changed files') && says() === '12 changed files',
      `Nothing unread may be called empty: ${page.host.textContent}`);
    world = { ...world, fails: null };
    button('Try again', page.host).click();
    await until(() => page.host.querySelectorAll('.pull-diff-file').length === 3, 'Another try must bring the files');
    assert(says() === '3 changed files' && page.host.querySelector('.slate-state') === null, 'And take the failure away');
  }],
  ['Right after opening, newer files come in by themselves until you touch the page', async () => {
    await open();
    await until(() => page.host.querySelector('.pull-diff-code') !== null, 'The stored files must show');
    world = { ...world, files: [top, pushedMiddle, last], commits: PUSHED, revision: 'second' };
    render();
    await until(() => row('src/Middle.ts', 42) !== null, 'The newest must take their place');
    assert(newer() === null, 'Without a question');
    scroller().scrollTop = 200;
    await settle();
    world = { ...world, files: [top, pushedMiddle], revision: 'third' };
    render();
    await until(() => newer() !== null, 'From then on they wait');
    assert(newer()?.textContent?.includes('New changes') === true, `Also without a new commit: ${newer()?.textContent}`);
  }],
  ['While older files show, threads stay on their lines and text is read from those files', async () => {
    // Written on an older commit still, where it was line 12.
    const thread = (line: number | null) => timelineActivity({ remoteId: 5 }, { path: 'src/Middle.ts', line, originalLine: 12, startLine: null, side: 'RIGHT', resolved: false, comments: [timelineComment({ remoteId: 501 })] });
    await opened({ threads: [thread(20)] });
    const at = () => page.host.querySelector('[data-comment-key="thread:5"]')?.previousElementSibling?.getAttribute('data-diff-row');
    assert(at() === 'src/Middle.ts:RIGHT:20', `The thread stands at its line: ${at()}`);
    await push([top, pushedMiddle, last], { threads: [thread(22), timelineActivity({ remoteId: 6 }, { ...thread(27).payload, originalLine: 25, comments: [timelineComment({ remoteId: 601 })] })] });
    assert(at() === 'src/Middle.ts:RIGHT:20', `And stays there while the old files show: ${at()}`);
    panel = false; render();
    assert(page.host.querySelector('.pull-changes') === null, 'The panel must close');
    panel = true; render(); await settle();
    assert(newer() !== null && at() === 'src/Middle.ts:RIGHT:20', `Also when their panel is opened again: ${at()}`);
    assert(page.host.querySelector('[data-comment-key="thread:6"]')?.previousElementSibling?.getAttribute('data-diff-row') === 'src/Middle.ts:RIGHT:25', 'As does one written on them since');
    world.calls.length = 0;
    button('↕ 159 unmodified lines', element('[data-file-card="src/Middle.ts"]', page.host)).click();
    await settle();
    assert(world.calls.join() === 'files base..two,text src/Middle.ts base..two', `Their text is read by their own commits: ${world.calls.join()}`);
    await show();
    assert(at() === 'src/Middle.ts:RIGHT:22', `Shown, it moves with the code: ${at()}`);
  }],
  ['Text of the files before never lands in newer ones', async () => {
    let arrive: (text: string) => void = () => {};
    await opened({ text: () => new Promise(done => { arrive = text => done({ oldContent: text, newContent: text }); }) });
    const file = () => element('[data-file-card="src/Middle.ts"]', page.host), gap = () => button('↕ 159 unmodified lines', file());
    gap().click(); await settle();
    assert(gap().ariaBusy === 'true', 'The lines are on their way');
    await push([top, parts('src/Middle.ts', added('middle', 1, 40), added('tail', 1, 41)), last]);
    await show(); await settle();
    assert(gap().ariaBusy !== 'true', 'Nobody asked for the newer file’s');
    arrive(Array.from({ length: 300 }, (_, line) => `before ${line + 1}`).join('\n')); await settle();
    assert(!page.host.textContent?.includes('before 41') && gap() !== undefined, 'What comes late must stay away');
    gap().click(); await settle();
    arrive(Array.from({ length: 300 }, (_, line) => `now ${line + 1}`).join('\n')); await settle();
    assert(file().textContent?.includes('now 41') === true, 'Asked for again, the newer file’s own text must come');
  }],
], () => page.dispose());
