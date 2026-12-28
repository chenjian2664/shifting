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
import { zoomReference } from '../githubReference';
import { prDetail, timelineActivity } from '../pulls/fixtures/pullRequest';
import { assert, changeInput, element, settle, until } from './harness';
import type { ScenarioResult } from './browserFixture';
import { openWorkListApp } from './workListApp';
import '../index.css';

const press = (key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event;
};
const rest = () => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); };
const boxIn = (page: string) => element<HTMLTextAreaElement>(`${page} .pr-composer textarea`);
/** Whether the whole composer is inside the window, its buttons too, with room under them. */
const inSight = (box: Element) => { const { top, bottom } = element('.comment-box__actions', box.closest('.pr-composer') ?? document).getBoundingClientRect(); return top > 0 && bottom <= window.innerHeight - 8 && box.getBoundingClientRect().top > 0; };

/** I puts the caret in the main box of the page in front and shows it. */
export async function run(): Promise<ScenarioResult[]> {
  const passed: ScenarioResult[] = [];
  const comments = Array.from({ length: 30 }, (_, at) => timelineActivity({ eventType: 'commented', remoteId: 100 + at, body: `Comment ${at}\n\nwith a second paragraph` }));
  const repo = 'shifting/app', detail = (number: number) => prDetail({ repo, number, title: `Pull request ${number}`, htmlUrl: `https://github.com/${repo}/pull/${number}`, recentActivity: comments });
  const app = openWorkListApp({
    fetchPullRequestDetailByRef: async (_repo, number) => detail(number),
    refreshPullRequestDetailByRef: async (_repo, number) => ({ full: true as const, detail: detail(number), status: null }),
  });
  try {
    await until(() => document.querySelector('section[aria-label="Pinned"]') !== null, 'The app opens');
    rest();
    assert(!press('i').defaultPrevented, 'A page without a composer leaves the key alone');

    app.openPin(7);
    await until(() => document.querySelector('.zoom-card.is-page .pr-composer') !== null, 'A long pull request opens');
    const page = boxIn('.zoom-card.is-page');
    await settle();
    assert(!inSight(page), 'Its comment box is out of sight');
    for (const chord of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { repeat: true }]) assert(!press('i', chord).defaultPrevented, `${Object.keys(chord)[0]} makes it another key`);
    rest();
    assert(press('i').defaultPrevented, 'The key itself is not typed');
    assert(document.activeElement === page && inSight(page), `The caret is in the box, and all of it is in sight: ${document.activeElement?.className}, ${page.getBoundingClientRect().top}`);
    assert(press('i', { repeat: true }).defaultPrevented, 'Held down, it types nothing in there');
    assert(!press('i').defaultPrevented, 'Pressed again, it is a letter');
    changeInput(page, 'Looks right'); page.setSelectionRange(0, 0); rest();
    press('i');
    assert(page.selectionStart === page.value.length, 'What was written goes on from its end');
    passed.push({ name: 'on a long pull request' });

    const other = document.createElement('input'); page.before(other); other.focus();
    assert(!press('i').defaultPrevented && document.activeElement === other, 'Another field keeps its letters');
    other.type = 'checkbox'; other.focus(); press('i');
    assert(document.activeElement === page, 'A tick or a button that was pressed last has none');
    other.remove(); rest();
    const dialog = document.createElement('dialog'); document.body.append(dialog); dialog.showModal();
    assert(!press('i').defaultPrevented, 'Nothing under a dialog is written in');
    dialog.remove();
    passed.push({ name: 'while something else has the keys' });

    zoomReference({ kind: 'pull', repo: app.repo, number: 8, workspaceId: app.workspace.id });
    await until(() => document.querySelector('.zoom-layer .pr-composer') !== null, 'A card lies on it');
    document.getAnimations().forEach(each => { if (each.effect?.getComputedTiming().iterations !== Infinity) each.finish(); }); await settle();
    rest(); press('i');
    assert(document.activeElement === boxIn('.zoom-layer') && inSight(boxIn('.zoom-layer')), 'The card in front has it, not the page under it');
    passed.push({ name: 'on a card' });
    return passed;
  }
  finally { app.dispose(); }
}
