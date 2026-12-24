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
import FindBar, { FIND_TEXT } from '../../FindBar';
import type { Bridge, DiffFileContentDto, DiffFileDto } from '../../types';
import { DiffViewer, type ReviewThreads } from '../PullChanges';
import { pr, timelineActivity, timelineComment } from './pullRequest';
import '../../css/base.css';
import '../../css/pulls.css';

const FILES = 60;
const path = (file: number) => `File${file}.ts`;
/** A new file whose first line is discussed: with that comment in its place, the end of the file above still shows. */
const NEW = 37;
/** Files in a row, each with a discussion far higher than the room its file was given. */
const DISCUSSED = [30, 31, 32, 33, 34, 35, 36, NEW];
const files: DiffFileDto[] = Array.from({ length: FILES }, (_, file) => {
  const lines = Array.from({ length: 20 }, (_, line) => `+const value${file}of${line} = ${line};`).join('\n');
  return { filename: path(file), status: file === NEW ? 'added' : 'modified', additions: 20, deletions: 0,
    patch: file === NEW ? `@@ -0,0 +1,20 @@\n${lines}` : `@@ -12,2 +12,22 @@ export class File${file}\n before\n${lines}\n after` };
});
const reviewThreads: ReviewThreads = { pr: pr({}), unavailable: false, onRefresh: async () => {}, onDetailUpdate: () => {},
  activities: DISCUSSED.map(file => timelineActivity({ remoteId: file }, { path: path(file), line: file === NEW ? 1 : 20, startLine: null, side: 'RIGHT', resolved: false,
    comments: [timelineComment({ remoteId: file * 100, body: Array.from({ length: 12 }, (_, part) => `Paragraph ${part}.`).join('\n\n') })] })) };

let page: ReturnType<typeof createFixtureRoot>;
let onFind: (text: string) => void;
const scroller = () => element('.pull-changes__scroll', page.host);
const card = (file: number) => element(`[data-file-card="${path(file)}"]`, page.host);
const drawn = (file: number) => card(file).querySelector('.pull-diff-code') !== null;
const drawnFiles = () => files.filter((_, file) => drawn(file)).length;
const offset = (node: Element) => node.getBoundingClientRect().top - scroller().getBoundingClientRect().top;

/** Every file open, as the button leaves it. */
async function expandAll(shown = files, load = async (_path: string): Promise<DiffFileContentDto> => { throw new Error('Not read here'); }): Promise<void> {
  page = createFixtureRoot();
  page.host.style.cssText = 'display: flex; flex-direction: column; width: 900px; height: 600px';
  onFind = () => {};
  window.bridge = { getUserProfile: async () => ({ login: 'alex-kim', avatarUrl: null }), onFindResult: () => () => {}, stopFindInPage: async () => {},
    findInPage: async (text: string) => onFind(text) } as unknown as Bridge;
  flushSync(() => page.root.render(<><FindBar /><DiffViewer files={shown} reviewThreads={reviewThreads} loadFileContent={load}
    review={{ repo: 'owner/repo', number: 1, canReview: true, pendingComments: [], onPendingCommentsChange: () => {}, onDetailChange: () => {} }} /></>));
  button('Expand all file diffs', page.host).click();
  await until(() => drawn(1), 'The files in view must be drawn');
}

async function scrollTo(top: number): Promise<void> {
  scroller().scrollTo({ top, behavior: 'instant' });
  await settle();
}

export const run = () => runScenarios([
  ['Expanding all draws the files near the view and leaves the others their room', async () => {
    await expandAll();
    const height = scroller().scrollHeight;
    assert(drawnFiles() < 10, `Only the files near the view may be drawn: ${drawnFiles()}`);
    for (let part = 1; part <= 6; part++) {
      await scrollTo(height * part / 6 - 300);
      await until(() => files.every((_, file) => drawn(file) || offset(card(file)) > 600 || offset(card(file)) + card(file).offsetHeight < 0), 'Every file in view must be drawn');
    }
    assert(!drawn(1) && !drawn(20), 'A file far from the view must be taken off the page again');
    const discussions = DISCUSSED.reduce((sum, file) => sum + (drawn(file) ? element('.is-review-thread', card(file)).offsetHeight : 0), 0);
    assert(Math.abs(scroller().scrollHeight - discussions - height) < height / 100, `The room must match the rows: ${height} against ${scroller().scrollHeight - discussions}`);
    assert(files.every((_, file) => drawn(file) || card(file).offsetHeight > 400), 'A file off the page must keep its room');
  }],
  ['A jump lands on its comment or file, however high the files around it turn out to be', async () => {
    await expandAll();
    const landsOn = async (step: string, file: number) => {
      button(step, page.host).click();
      const target = () => page.host.querySelector(`[data-comment-key="thread:${file}"]`);
      await until(() => { const found = target(); return found !== null && Math.abs(offset(found) - 96) < 1.5; }, `${step} must bring the comment in file ${file} to its place`);
      await settle(); await settle();
      const at = target();
      assert(at !== null && Math.abs(offset(at) - 96) < 1.5, `The comment in file ${file} must stay in its place: ${at === null ? 'gone' : offset(at)}`);
    };
    await landsOn('Previous comment', NEW);
    await scrollTo(0);
    for (const file of [36, 35, 34, 33]) await landsOn('Previous comment', file);
    await scrollTo(0);
    for (const file of [34, 35, 36, NEW]) await landsOn('Next comment', file);
    element<HTMLButtonElement>('.pull-changes__files-toggle', page.host).click();
    await settle();
    element<HTMLButtonElement>('button[aria-label^="File50.ts,"]', page.host).click();
    await until(() => drawn(50) && Math.abs(offset(card(50)) - 12) < 1.5, 'Picking a file must draw it at the top');
    await settle(); await settle();
    assert(Math.abs(offset(card(50)) - 12) < 1.5, `The picked file must stay there: ${offset(card(50))}`);
  }],
  ['What the user typed or selected stays when its file is far away', async () => {
    await expandAll();
    button('Select new line 15', card(1)).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => card(1).querySelector('textarea') !== null, 'Choosing a line must open its comment box');
    changeInput(element<HTMLTextAreaElement>('textarea', card(1)), 'Half a thought');
    await scrollTo(offset(card(40)) + scroller().scrollTop);
    await until(() => drawn(40), 'The far file must be drawn');
    assert(element<HTMLTextAreaElement>('textarea', card(1)).value === 'Half a thought', 'A half-written comment must stay');
    getSelection()?.selectAllChildren(element('[data-diff-row="File40.ts:RIGHT:15"] code', card(40)));
    const words = String(getSelection());
    await scrollTo(offset(card(10)) + scroller().scrollTop);
    await until(() => drawn(10) && !drawn(42), 'The files left behind must go');
    assert(words.includes('value40of2') && String(getSelection()) === words, `The selected text must stay: ${getSelection()}`);
    getSelection()?.removeAllRanges();
  }],
  ['Find looks through every open file, drawn or not', async () => {
    await expandAll();
    let seen: boolean | null = null;
    onFind = () => { seen = drawn(55) && !drawn(56); };
    assert(!drawn(55), 'The file must start off the page');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, cancelable: true }));
    await settle();
    changeInput(element<HTMLInputElement>('.find-bar__input'), 'VALUE55of7 =');
    await settle();
    button('Next match').click();
    assert(seen === true, 'The one file that holds the words must be drawn when the search starts');
    button('Close find').click();
    await until(() => !drawn(55), 'Closing Find must take it off the page again');
    page.host.style.display = 'none';
    window.dispatchEvent(new CustomEvent(FIND_TEXT, { detail: 'value55of7' }));
    page.host.style.display = 'flex';
    assert(!drawn(55), 'A search in another tab must draw nothing here');
  }],
  ['A diff GitHub left out comes on a click, and is then like any other', async () => {
    const [plain, discussed] = [20, NEW];
    const asked: string[] = [];
    await expandAll(files.map((file, index) => index === plain || index === discussed ? { ...file, patch: null } : file), async asks => {
      asked.push(asks);
      if (asked.length === 1) {
        await new Promise(resolve => setTimeout(resolve, 400));
        throw new Error('GitHub did not answer');
      }
      return { oldContent: null, newContent: null, patch: files.find(file => file.filename === asks)?.patch };
    });
    const show = async (file: number, label: string) => {
      // The files above grow as they are drawn, and push it on.
      for (let turn = 0; turn < 3; turn++) await scrollTo(offset(card(file)) + scroller().scrollTop - 100);
      button(label, card(file)).click();
    };
    await show(plain, 'Show diff');
    await settle();
    button('Show diff', card(plain)).click();
    assert(button('Show diff', card(plain)).getAttribute('aria-busy') === 'true' && asked.length === 1, 'A diff on its way must not be asked for twice');
    await until(() => card(plain).textContent?.includes('GitHub did not answer') === true, 'A failure must say why');
    await show(plain, 'Try again');
    await until(() => drawn(plain) && card(plain).querySelectorAll('[data-diff-row]').length === 22, 'The diff must be drawn in full');
    const comment = `[data-comment-key="thread:${discussed}"]`;
    assert(card(discussed).querySelector(`table ${comment}`) === null && card(discussed).querySelector(comment) !== null, 'Without its line, a comment stands below its file');
    await show(discussed, 'Show diff');
    await until(() => card(discussed).querySelector(`table ${comment}`) !== null, 'With its line there, a comment stands at it');
    await scrollTo(scroller().scrollHeight);
    await until(() => !drawn(plain), 'Far from the view it must be taken off the page');
    window.dispatchEvent(new CustomEvent(FIND_TEXT, { detail: `value${plain}of7` }));
    assert(drawn(plain) && Number(asked.length) === 3, `Find must see it without asking again: ${asked}`);
  }],
  ['A file opens and folds under your hand', async () => {
    await expandAll();
    button('Collapse all file diffs', page.host).click();
    await settle();
    const press = async (file: number) => { element<HTMLButtonElement>('.pull-diff-file__toggle', card(file)).click(); await settle(); };
    const header = (file: number) => element('.pull-diff-file__header', card(file));
    const first = (file: number) => element('[data-diff-row]', card(file));
    await press(20);
    assert(offset(header(20)) === 0 && offset(card(20)) === -1 && first(20).getBoundingClientRect().top >= header(20).getBoundingClientRect().bottom, `A file without room below it must show from its first line, its header at the top: ${offset(card(20))}`);
    await scrollTo(offset(card(21)) + scroller().scrollTop - 420);
    const at = offset(header(21));
    await press(21);
    assert(!drawn(20) && offset(header(21)) === 0 && offset(card(21)) === -1, `Another file folds the open one, and must still show from its first line: ${offset(card(21))}, from ${at}`);
    await scrollTo(scroller().scrollTop + 250);
    assert(offset(card(21)) < 0 && Math.abs(offset(header(21))) < 1, 'The header of the open file must stay at the top');
    await press(21);
    assert(Math.abs(offset(header(21))) < 1 && !drawn(21), `Folded there, it must stay there: ${offset(header(21))}`);
    // The last one has nothing below it to keep it there.
    await scrollTo(scroller().scrollHeight);
    await press(FILES - 1); await scrollTo(scroller().scrollTop + 200);
    await press(FILES - 1);
    assert(Math.abs(offset(header(FILES - 1))) < 1, `So must the last one: ${offset(header(FILES - 1))}`);
    const height = scroller().scrollHeight;
    await scrollTo(scroller().scrollTop - 200);
    assert(height - scroller().scrollHeight >= 199, `The room that took must go as you scroll back: ${height} to ${scroller().scrollHeight}`);
    // One with room below it opens where it is.
    page.dispose();
    await expandAll([{ ...files[0], patch: '@@ -0,0 +1,2 @@\n+one\n+two' }, { ...files[1], patch: '@@ -0,0 +1,2 @@\n+one\n+two' }, files[2]]).catch(() => {});
    const place = offset(header(1));
    await press(1); await press(1);
    assert(offset(header(1)) === place, `With room below it, a file must open where it is: ${offset(header(1))} against ${place}`);
  }],
  ['A hidden tab comes back to the same place', async () => {
    await expandAll();
    await scrollTo(offset(card(45)) + scroller().scrollTop - 100);
    await until(() => drawn(45), 'The files in view must be drawn');
    for (let turn = 0; turn < 4; turn++) await settle();
    const [top, place] = [scroller().scrollTop, offset(card(45))];
    page.host.style.display = 'none';
    for (let turn = 0; turn < 4; turn++) await settle();
    page.host.style.display = 'flex';
    for (let turn = 0; turn < 4; turn++) await settle();
    assert(drawn(45) && Math.abs(scroller().scrollTop - top) < 1.5 && Math.abs(offset(card(45)) - place) < 1.5,
      `The page must be where it was: ${scroller().scrollTop} against ${top}, its file at ${offset(card(45))} against ${place}`);
  }],
], () => page.dispose());
