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
import { element as fixtureElement, assert, changeInput, controlTimers, settle } from '../../fixtures/harness';
import '../../css/base.css';
import '../../css/markdown-editor.css';
import '../../css/pulls.css';
import type { Bridge } from '../../types';
import { DiscussionComposer } from '../PullOverview';

export async function run(): Promise<string> {
  const { host, root, dispose } = createFixtureRoot('main');
  const previous = window.bridge;
  Object.assign(window, { bridge: { fetchRepoUsers: async () => [] } satisfies Pick<Bridge, 'fetchRepoUsers'> });
  const posted: string[] = [];
  let taken = false;
  let rejectClose = true;
  let closes = 0;
  const unhandled: unknown[] = [];
  const rejected = (event: PromiseRejectionEvent) => { event.preventDefault(); unhandled.push(event.reason); };
  window.addEventListener('unhandledrejection', rejected);
  const editor = () => {
    const input = fixtureElement<HTMLTextAreaElement>('textarea', host, 'The comment draft must be visible');
    return input;
  };
  const click = async (label: string) => {
    const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
    assert(button !== undefined && !button.disabled, `${label} must be available`);
    button.click();
    await settle();
  };
  const alert = () => host.querySelector('[role="alert"]')?.textContent;
  try {
    flushSync(() => root.render(<DiscussionComposer repository="owner/repo" pullRequestNumber={42} betterWords candidates={[{ login: 'alice', avatarUrl: null }]}
      onSend={async body => { posted.push(body); return taken; }}
      onClose={async () => {
        closes++;
        if (rejectClose) throw new Error('GitHub refused to close this pull request.');
      }} />));
    const frame = fixtureElement<HTMLElement>('.comment-box__frame', host), row = fixtureElement('.comment-box__foot', host);
    for (const [pulled, text] of [['300px', ''], ['300px', 'Line\n'.repeat(60)], ['20px', 'Line\n'.repeat(60)]]) {
      frame.style.height = pulled;
      changeInput(editor(), text); await settle();
      const [box, words, foot] = [frame, editor(), row].map(each => each.getBoundingClientRect());
      assert(getComputedStyle(frame).resize === 'vertical' && getComputedStyle(editor()).resize === 'none' && Math.abs(words.bottom - foot.top) < 1 && Math.abs(box.bottom - foot.bottom) <= 1
        && words.height >= 56 && (pulled === '20px' || box.height === 300), `Pulled to ${pulled}, the words fill the box down to the row with its grip: ${JSON.stringify([box, words, foot])}`);
    }
    frame.removeAttribute('style');
    const tool = async (label: string) => { fixtureElement<HTMLButtonElement>(`[aria-label="${label}"]`, host).click(); await settle(); };
    changeInput(editor(), 'Thanks'); await settle();
    await tool('Mention someone');
    assert(editor().value === 'Thanks @' && host.querySelector('.pr-mention-list')?.textContent?.includes('alice') === true, 'The @ tool types one and opens the people');
    const press = (at: Element | undefined, type: string, detail: number) => at?.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail }));
    press(fixtureElement('.pr-mention-list [role="option"]', host), 'mousedown', 1); await settle();
    press([...host.querySelectorAll('[data-slot="button"]')].at(-1), 'click', 2); await settle();
    assert(editor().value === 'Thanks @alice ' && posted.length === 0, 'A double click on a name picks it, and is not for Comment, which was under the list');
    const write = fixtureElement<HTMLButtonElement>('[role="tab"]', host);
    write.focus();
    write.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })); await settle();
    assert(document.activeElement?.textContent === 'Preview' && !editor().checkVisibility() && host.querySelector('[role="toolbar"]') === null, 'An arrow key moves to Preview, which needs no tools');
    await click('Write');
    assert([...host.querySelectorAll('[data-slot="button"]')].map(button => button.textContent).join() === 'Close with comment,Comment', 'Comment comes last, as on GitHub');
    changeInput(editor(), 'Please fix this'); await settle();
    await click('Preview');
    await click('Comment');
    assert(posted.join() === 'Please fix this' && editor().value === '' && document.activeElement === editor(), 'A sent comment leaves the box ready for the next one, also from its preview');
    changeInput(editor(), 'Not this way'); await settle();
    await click('Close with comment');
    assert(closes === 0 && Number(posted.length) === 2 && alert() === undefined, 'A comment that was not taken must leave the pull request open, and says so itself');
    taken = true;

    changeInput(editor(), 'Closing explanation'); await settle();
    await click('Close with comment');
    assert(alert() === 'GitHub refused to close this pull request.' && editor().value === '', 'A failed close must explain the failure without restoring an already posted comment');
    assert(Number(closes) === 1 && posted.at(-1) === 'Closing explanation', 'Close with comment must post once before closing');
    rejectClose = false;
    await click('Close pull request');
    assert(Number(closes) === 2 && Number(posted.length) === 3 && alert() === undefined, 'Retrying close must not post the comment again');
    changeInput(editor(), 'Sent from the keyboard'); await settle();
    editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }));
    await settle();
    assert(posted.at(-1) === 'Sent from the keyboard' && editor().value === '', 'Cmd+Enter must post the comment');
    await settle();
    assert(unhandled.length === 0, 'Handled action failures must not leak rejected promises');
    const timers = controlTimers(1200);
    const drafts: string[] = [];
    const renderDraft = (key: string) => flushSync(() => root.render(<DiscussionComposer key={key}
      repository="owner/repo" pullRequestNumber={42} candidates={[]} onSend={async () => true}
      onDraftChange={() => drafts.push(editor().value)} />));
    try {
      renderDraft('first'); await settle(); timers.tick();
      assert(drafts.length === 0, 'An untouched composer must not delete a draft saved on an earlier visit');
      changeInput(editor(), 'Remember this unsent comment'); await settle(); timers.tick();
      assert(drafts.join() === 'Remember this unsent comment', 'Typing must still save an unsent draft');
      renderDraft('reopened'); await settle(); timers.tick();
      assert(Number(drafts.length) === 1, 'Reopening must preserve the saved unsent text');
      changeInput(editor(), 'Temporary text'); await settle(); timers.tick();
      changeInput(editor(), ''); await settle(); timers.tick();
      assert(drafts.at(-1) === '', 'Explicitly clearing a changed draft must remove it');
      changeInput(editor(), 'Ready to post'); await settle(); timers.tick();
      await click('Comment'); timers.tick();
      assert(drafts.at(-1) === '', 'A successful post must clear the saved draft');
    }
    finally { timers.restore(); }
    return 'Comment and close recovery passed';
  }
  finally {
    window.removeEventListener('unhandledrejection', rejected);
    window.bridge = previous;
    dispose();
  }
}
