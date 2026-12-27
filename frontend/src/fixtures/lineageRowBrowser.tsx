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
import { TurnView } from '../agents/AgentConversation';
import { agentTurn } from '../agents/fixtures/previewBridge';
import type { TranscriptTurn } from '../agents/transcript';
import { ZOOM_REFERENCE } from '../githubReference';
import { HISTORY_CHANGED } from '../home/timelineEvent';
import { STORY, STORY_NOW, STORY_PULL, STORY_WITH_STEPS } from '../pulls/fixtures/pullStory';
import { reviewFixture } from '../pulls/agent-review/fixtures/review';
import { remotePullRequest } from '../pulls/model';
import PullOverview from '../pulls/PullOverview';
import { PullRequestWorkspaceProvider } from '../pulls/PullRequestWorkspace';
import type { Bridge, TimelineEntry, TurnStartDto } from '../types';
import { arrived, assert, button, element, runScenarios, settle, until } from './harness';
import { createFixtureRoot } from './reactFixture';
import { LONG_START, MAIL, TURN_START, workRef } from './workRefs';
import '../index.css';

declare global {
  interface Window { pressKey: (keyCode: string, modifiers?: string[]) => Promise<void> }
}

const WIDTHS = [396, 552, 848];
const WORK = 'pr:ws:owner/repo#40';
const opened: unknown[] = [];
let reads: string[] = [];
let answer: () => Promise<TimelineEntry[]> = async () => STORY;

Date.now = () => Date.parse(STORY_NOW);
window.addEventListener(ZOOM_REFERENCE, event => opened.push((event as CustomEvent).detail));
const review = reviewFixture();
const bridge = {
  decisionTimeline: async (work: string, story?: boolean) => { reads.push(`${work} ${story}`); return answer(); },
  openInAppBrowser: async (href: string) => { opened.push(href); },
  listJiraConnections: async () => [],
  getAgentReview: async (id: string) => ({ ...review, id }),
} satisfies Partial<Bridge>;
window.bridge = new Proxy(bridge, {
  get: (target, name) => name in target ? Reflect.get(target, name) : String(name).startsWith('on') ? () => () => undefined : async () => { throw new Error(`No ${String(name)}`); },
}) as unknown as Bridge;

const { host, root } = createFixtureRoot();
const show = (page: ReactNode) => flushSync(() => root.render(<PullRequestWorkspaceProvider workspaceId="ws" repository="owner/repo">{page}</PullRequestWorkspaceProvider>));

/** Opens a page as if for the first time. What the page keeps free stands beside the lines, so `width` is the lines'. */
function mount(width: number, page: ReactNode, beside = 48): void {
  host.style.cssText = `display:flex;width:${width + beside}px;height:900px;background:var(--background);color:var(--foreground);font-family:var(--font-sans)`;
  flushSync(() => root.render(null));
  show(page);
}

const turn: TranscriptTurn = { turnId: 'turn-1', ordinal: 1, blocks: [], startedAt: '2026-12-24T13:04:00Z', endedAt: '2026-12-24T13:08:12Z', outcome: 'completed',
  users: [{ id: 'request', text: 'Fix the upload limit this page describes', attachments: [], delivery: 'TURN', at: '2026-12-24T13:04:00Z' }],
  answer: { id: 'answer', text: 'The limit is read from the settings now, and an upload over it says why it failed.', complete: true } };

function showTask(width: number, start: TurnStartDto): void {
  mount(width, <div className="agt-transcript"><TurnView turn={turn} repository="owner/repo" first open={false} now={Date.now()} models={[]} durableTurns={{ 'turn-1': agentTurn('COMPLETED', { start }) }}
    activityChoice={{}} previews={{}} agentLabels={{}} onToggle={() => {}} onToggleActivity={() => {}} /></div>);
}

const pullPage = (detail = STORY_PULL, workspaceId?: string) => <div className="pull-columns"><div className="pull-columns__page"><div className="pull-detail__body">
  <PullOverview pr={remotePullRequest(detail)} detail={detail} workspaceId={workspaceId} onRefresh={async () => {}} /></div></div></div>;

async function showPull(width: number, detail = STORY_PULL): Promise<void> {
  mount(width, pullPage(detail, 'ws'));
  await settle();
}

const strip = () => element('.slate-lin-row');
const line = () => element('.slate-lin-row-items', strip());
const chips = () => [...line().querySelectorAll<HTMLElement>('.slate-lin-chip')];
const fold = () => element<HTMLButtonElement>('.slate-lin-row-fold', strip());
const inside = (inner: DOMRect, outer: DOMRect) => inner.left >= outer.left - 6.5 && inner.right <= outer.right + 6.5 && inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5;
const box = (part: Element) => part.getBoundingClientRect();

/** Everything a line shows is whole and apart from the rest, and nothing is wider than its place. */
function looksRight(): void {
  const row = box(line());
  const pieces = [...line().children].filter(piece => box(piece).top < row.bottom - 1);
  for (const piece of pieces) assert(inside(box(piece), row), `“${piece.textContent}” is cut off`);
  assert(pieces.length > 0 && box(pieces[0]).top < row.top + 1, 'The first piece leads the line');
  const apart = [...pieces, ...strip().querySelectorAll('.slate-lin-row-warning, .slate-lin-row-fold')];
  for (const [index, piece] of apart.entries()) {
    for (const other of apart.slice(index + 1)) {
      const [left, right] = [box(piece), box(other)];
      assert(left.right <= right.left + 0.5 || right.right <= left.left + 0.5 || left.bottom <= right.top + 0.5 || right.bottom <= left.top + 0.5, `“${piece.textContent}” lies over “${other.textContent}”`);
    }
  }
  for (const arrow of line().querySelectorAll('.slate-lin-row-arrow')) {
    const from = arrow.previousElementSibling;
    assert(from !== null && box(from).right <= box(arrow).left && Math.abs(box(arrow).top + box(arrow).height / 2 - box(from).top - box(from).height / 2) < 1, 'An arrow stands after what it leads from, so none starts a line');
  }
  const wide = [document.documentElement, ...host.querySelectorAll<HTMLElement>('.agt-transcript, .review-comment-scroll, .slate-lin-row, .slate-lin-row-body')].filter(part => part.scrollWidth > part.clientWidth);
  assert(wide.length === 0, `Something is wider than its place: ${wide.map(part => `${part.className} ${part.scrollWidth} > ${part.clientWidth}`).join()}`);
}

/** Tab goes to every chip and to the fold, each in sight while it has the focus; a chip's preview shows within the line's ends. */
async function reachable(names: string[]): Promise<void> {
  const before = document.createElement('button');
  host.prepend(before);
  before.focus();
  const seen: string[] = [];
  for (let press = 0; press < 40 && document.activeElement !== fold(); press++) {
    await window.pressKey('Tab');
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || !line().contains(focused)) continue;
    seen.push(focused.textContent ?? '');
    assert(inside(box(focused), box(line())), `“${focused.textContent}” has the focus out of sight`);
    const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(focused);
    assert(outlineStyle === 'solid' && (line().dataset.oneLine === undefined || parseFloat(outlineWidth) + parseFloat(outlineOffset) <= 0), `One line cuts the ring of “${focused.textContent}”`);
    if (focused.matches('.slate-lin-chip')) {
      await until(() => focused.parentElement?.querySelector('.slate-lin-card') != null, `“${focused.textContent}” has no preview`);
      const preview = element('.slate-lin-card', focused.parentElement ?? undefined);
      await arrived(preview);
      const card = box(preview);
      assert(card.left >= box(strip()).left - 0.5 && card.right <= box(strip()).right + 0.5 && Math.abs(card.top - box(focused).bottom - 6) < 1, `The preview of “${focused.textContent}” hangs under it, between the line's ends`);
    }
  }
  before.remove();
  assert(seen.join(' | ') === names.join(' | '), `Tab goes to ${seen.join(' | ')}`);
  assert(document.activeElement === fold() && line().scrollTop === 0, 'Then to the fold, with the first chips back in sight');
}

const words = (part: Element) => (part instanceof HTMLElement ? part.innerText : '').replace(/\s+/g, ' ').trim();
/** Each event as it reads; the dots before its time are the stylesheet's. */
const events = () => [...strip().querySelectorAll('.slate-tl-item')].map(event => words(event).replace(/ (just now|yesterday|\d+[dhm] ago)/, ' · $1').replaceAll(' ,', ','));

const scenarios: [string, () => Promise<void>][] = [
  ...WIDTHS.flatMap((width): [string, () => Promise<void>][] => [
    [`the context line at ${width}px`, async () => {
      showTask(width, TURN_START);
      assert(box(strip()).height === 36 && box(strip()).width === Math.min(width, 760), 'One line of 36px');
      assert(element('.agt-user').getBoundingClientRect().bottom + 12 === box(strip()).top && element('.agt-turn__head').getBoundingClientRect().top === box(strip()).bottom + 12, 'Between the message and the turn');
      looksRight();
      assert(words(element('.slate-lin-row-warning')) === 'DEMO-9 not read' && element('.slate-lin-row-warning').title === 'DEMO-9 was not read: Jira sign-in ended', 'The warning says what and why');
      await reachable(['Upload limits', 'DEMO-7', '#31', '#12', 'Why do uploads fail?', '+81']);
      showTask(width, LONG_START);
      assert(box(strip()).height === 36, 'Long names keep to one line');
      looksRight();
      flushSync(() => fold().click());
      looksRight();
    }],
    [`the history line at ${width}px`, async () => {
      await showPull(width);
      looksRight();
      assert(words(line()) === 'From Upload limits Codex merged after 2 days Limit by plan', words(line()));
      await reachable(['Upload limits', 'Limit by plan']);
      flushSync(() => fold().click());
      looksRight();
      assert(events().length === 8, `Seven events and the pill: ${events().join(' | ')}`);
      flushSync(() => button('9 more events', strip()).click());
      looksRight();
      flushSync(() => fold().click());
    }],
  ]),
  ['opens each thing where the app shows it', async () => {
    showTask(848, TURN_START);
    const places = ['https://wiki.demo.example/upload-limits', 'https://demo.atlassian.net/browse/DEMO-7', { repo: 'owner/repo', number: 31, workspaceId: 'ws', kind: 'issue' },
      { repo: 'owner/repo', number: 12, workspaceId: 'ws', kind: 'pull' }, { kind: 'task', workspaceId: 'ws', taskId: 'why' }];
    for (const [index, chip] of chips().entries()) {
      opened.length = 0;
      chip.click();
      await until(() => opened.length > 0, `“${chip.textContent}” opens`);
      assert(Object.entries(places[index]).every(([key, value]) => Reflect.get(Object(opened[0]), key) === value), `“${chip.textContent}” opens ${JSON.stringify(opened)}`);
    }
  }],
  ['lists what the agent got, with the sign-in that helps', async () => {
    showTask(848, TURN_START);
    flushSync(() => button('+81', line()).click());
    const list = element('.started-with__list');
    assert(words(list) === 'Started from 1 Upload limits wiki.demo.example read 14:02 · 84 links Links to 3 DEMO-7 Uploads fail over 10 MB In progress · 6 comments #31 Blank error on a large upload open · 14 comments '
      + '#12 Stream uploads to disk merged 2 Dec 81 more links Earlier work 1 Why do uploads fail? answered 3 Dec Not read 1 DEMO-9 Jira sign-in ended Sign in to Jira', words(list));
    const facts = () => element('.started-with__facts', list).getBoundingClientRect();
    assert(Math.abs(facts().right - box(list).right) < 1 && facts().top < box(element('.started-with__name', list)).bottom, 'The facts end the row');
    host.style.width = '444px';
    await settle();
    assert(facts().top >= box(element('.started-with__name', list)).bottom - 1, 'In a narrow list they go under the title');
    const settings = (service: string) => { button(`Sign in to ${service}`).click(); return window.location.hash; };
    assert(settings('Jira') === '#/settings/integrations/jira', window.location.hash);
    flushSync(() => fold().click());
    assert(document.querySelector('.started-with__list') === null, 'The fold closes it');
    // The host's own reason does not say whose sign-in it was, and one sign-in helps both.
    const closed = (name: string) => workRef('link', name, '', { facts: 'sign-in ended' });
    showTask(848, { ...TURN_START, unread: [closed('owner/service#9'), closed('owner/service#8')] });
    flushSync(() => fold().click());
    assert(words(element('.started-with__list section:last-child')) === 'Not read 2 service#9 sign-in ended Sign in to GitHub service#8 sign-in ended', words(element('.started-with__list section:last-child')));
    assert(settings('GitHub') === '#/settings/integrations/github', window.location.hash);
    showTask(848, { ...TURN_START, unread: [{ ...MAIL, facts: 'Google sign-in ended' }] });
    flushSync(() => fold().click());
    assert(words(element('.started-with__list section:last-child')) === 'Not read 1 Uploads fail over 10 MB Google sign-in ended Sign in to Google', words(element('.started-with__list section:last-child')));
    assert(settings('Google') === '#/settings/integrations/google', window.location.hash);
  }],
  ['tells the history oldest first, the rest behind one pill, and keeps it open', async () => {
    reads = [];
    await showPull(848);
    flushSync(() => fold().click());
    const shown = ['You started Read the upload limit from the settings from Upload limits · 4d ago Fix the upload limit this page describes',
      'Codex read DEMO-7, DEMO-3 and #31 · 4d ago DEMO-9 not read: Jira sign-in ended', '9 more events',
      'Codex answered · 3d ago The limit is read from the settings now, and an upload over it says why it failed.', 'Reviewer found 1 problem · 3d ago Show its comments',
      'CI Autofix repaired 1 failed check in Fix the upload test · 2d ago', 'ben merged it after 2 days · yesterday +214 −106 5 turns 1 more review 1 repair', 'You went on in Limit by plan · 2h ago'];
    assert(events().join('\n') === shown.join('\n'), events().join('\n'));
    flushSync(() => button('9 more events', strip()).click());
    assert(events().length === 17 && events()[2] === 'Hide 9 events' && events().some(event => event.startsWith('You asked Codex')), events().join('\n'));
    flushSync(() => button('Hide 9 events', strip()).click());
    assert(events().length === 8, 'The pill takes them back');
    flushSync(() => button('Show its comments', strip()).click());
    await until(() => strip().querySelector('.private-comments') !== null, 'The review shows its comments in place');
    assert(reads.join() === `${WORK} true`, `One read: ${reads.join()}`);
    window.dispatchEvent(new CustomEvent(HISTORY_CHANGED, { detail: new Set(['pr:ws:owner/repo#41']) }));
    window.dispatchEvent(new CustomEvent(HISTORY_CHANGED, { detail: new Set([WORK]) }));
    await until(() => reads.length === 2, 'A change of this history is read');
    await showPull(848);
    assert(fold().getAttribute('aria-expanded') === 'true', 'It is open again when the page comes back');
    flushSync(() => fold().click());
  }],
  ['says what went out for it, and opens each thing', async () => {
    answer = async () => STORY_WITH_STEPS;
    await showPull(396);
    flushSync(() => fold().click());
    looksRight();
    const sent = ['You let Codex comment on DEMO-7 · 3d ago Ready to test.', 'Shifting told ana in #uploads · yesterday An upload over the limit says why now.',
      'Shifting emailed cleo and 2 more · yesterday Upload limits 20 MB works now.', 'Shifting set DEMO-7 to Done · yesterday', 'Shifting started Limit by plan · yesterday'];
    assert(sent.every(event => events().includes(event)), events().join('\n'));
    for (const [index, name, place] of [[0, 'DEMO-7', 'https://demo.atlassian.net/browse/DEMO-7'], [1, 'ana in #uploads', 'https://demo.slack.com/archives/C1/p1'], [3, 'DEMO-7', 'https://demo.atlassian.net/browse/DEMO-7']] as const) {
      const row = [...strip().querySelectorAll('.slate-tl-item')].find(event => words(event).startsWith(sent[index].split(' · ')[0]));
      const link = element('a', row);
      assert(link.textContent === name && getComputedStyle(link).color === getComputedStyle(element('.slate-tl-actor', row)).color, `“${link.textContent}” stands out like who did it`);
      opened.length = 0;
      link.click();
      await until(() => opened.length > 0, `“${name}” opens`);
      assert(opened[0] === place, `“${name}” opens ${JSON.stringify(opened)}`);
    }
    flushSync(() => fold().click());
    answer = async () => STORY;
  }],
  ['reads its history again once the pull request has ended', async () => {
    reads = [];
    await showPull(848, { ...STORY_PULL, state: 'open', mergedAt: null, recentActivity: [] });
    assert(words(line()) === 'From Upload limits Codex Limit by plan', words(line()));
    show(pullPage(STORY_PULL, 'ws'));
    await until(() => reads.length === 2, 'The end is read');
    assert(words(line()).includes('Codex merged after 2 days'), words(line()));
  }],
  ['says that it is open where only a message went out', async () => {
    answer = async () => STORY_WITH_STEPS.filter(row => row.id.startsWith('step:slack'));
    await showPull(552, { ...STORY_PULL, state: 'open', mergedAt: null, recentActivity: [] });
    assert(words(line()) === 'open', `The line must not be empty beside its fold: “${words(line())}”`);
    looksRight();
    answer = async () => STORY;
  }],
  ['shows nothing without a history of its own', async () => {
    for (const rows of [async () => [], async () => { throw new Error('Offline'); }, async () => STORY.filter(row => /^(?:agenda|decision|discussion):/.test(row.id))]) {
      answer = rows;
      await showPull(552);
      await settle();
      assert(document.querySelector('.slate-lin-row') === null, 'No line');
    }
    answer = async () => STORY;
    reads = [];
    mount(552, pullPage());
    await settle();
    assert(reads.length === 0 && document.querySelector('.slate-lin-row') === null, 'A page beside a task has none');
  }],
];

export const run = () => runScenarios(scenarios);

/** For a picture: one of the lines closed, open, or with the preview of its last chip in sight. */
export async function draw(which: 'task' | 'long' | 'pull' | 'steps', width: number, how: 'closed' | 'open' | 'preview'): Promise<void> {
  answer = async () => which === 'steps' ? STORY_WITH_STEPS : STORY;
  if (which === 'pull' || which === 'steps') await showPull(width);
  else showTask(width, which === 'long' ? LONG_START : TURN_START);
  if ((fold().getAttribute('aria-expanded') === 'true') !== (how === 'open')) flushSync(() => fold().click());
  if (how === 'preview') {
    chips().findLast(chip => inside(box(chip), box(line())))?.focus();
    await until(() => document.querySelector('.slate-lin-card') !== null, 'The preview shows');
  }
  await settle();
}
