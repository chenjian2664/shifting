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
import { Activity } from 'react';
import { flushSync } from 'react-dom';
import { assert, button, changeInput, element, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { AgentEventEnvelope } from '../../agents/events';
import type { GuideRequest, GuideSubject } from '../../pulls/guide/contracts';
import type { AgentPendingApprovalDto, Bridge, WorkspaceDto } from '../../types';
import { prDetail } from '../../pulls/fixtures/pullRequest';
import ArtifactsPage, { openArtifact } from '../ArtifactsPage';
import type { ArtifactViewDto } from '../contracts';
import '../../css/base.css';
import '../../css/agents.css';

const source: AgentEventEnvelope['source'] = { providerThreadId: null, parentProviderThreadId: null, logicalAgentPath: null, providerTurnId: null, providerItemId: null, providerEventId: null };
const occurredAt = '2026-10-20T00:00:00Z';
function turn(number: number, text = `Request ${number}`): AgentEventEnvelope[] {
  const first = (number - 1) * 4 + 1;
  const base = { schemaVersion: 2 as const, taskId: 'artifact', turnId: `turn-${number}`, occurredAt, source };
  return [
    { ...base, eventId: `event-${first}`, sequence: first, type: 'user_message', payload: { text, attachments: [], deliveryKind: 'TURN' } },
    { ...base, eventId: `event-${first + 1}`, sequence: first + 1, type: 'lifecycle', payload: { phase: 'TURN_STARTED', message: 'Started' } },
    { ...base, eventId: `event-${first + 2}`, sequence: first + 2, type: 'assistant_message', payload: { messageKind: 'ANSWER', phase: 'FINAL', text: `Answer ${number}` } },
    { ...base, eventId: `event-${first + 3}`, sequence: first + 3, type: 'lifecycle', payload: { phase: 'TURN_COMPLETED', message: 'Completed' } },
  ];
}

const library = { listGuides: async () => [], getModelSettings: () => new Promise<never>(() => {}) };

function openChats(root: ReturnType<typeof createFixtureRoot>['root'], host: HTMLElement) {
  flushSync(() => root.render(<ArtifactsPage workspaceId="workspace" />));
  flushSync(() => button('Pages & chats', host).click());
}

function controlPolls() {
  const originalSet = window.setInterval;
  const originalClear = window.clearInterval;
  const intervals = new Map<number, () => void>();
  let key = 1_000_000;
  window.setInterval = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
    if (delay !== 1000 || typeof handler !== 'function') return originalSet(handler, delay, ...args);
    const id = ++key;
    intervals.set(id, () => handler(...args));
    return id;
  }) as typeof window.setInterval;
  window.clearInterval = id => { if (typeof id === 'number' && intervals.delete(id)) return; originalClear(id); };
  return {
    tick: () => [...intervals.values()].forEach(callback => callback()),
    restore: () => { window.setInterval = originalSet; window.clearInterval = originalClear; intervals.clear(); },
  };
}

async function boundedHistory(): Promise<void> {
  const all = Array.from({ length: 1250 }, (_, index) => turn(index + 1)).flat();
  const requests: { before?: string; after?: string; size: number }[] = [];
  const sends: string[] = [];
  const initialRead = Promise.withResolvers<void>();
  let olderRead: PromiseWithResolvers<void> | null = null;
  const view: ArtifactViewDto = { artifact: { id: 'artifact', title: 'Long conversation', updatedAt: occurredAt, working: false, story: null },
    offers: [], pages: [], questions: [], pendingApprovals: [] };
  const bridge = {
    ...library,
    listArtifacts: async () => [{ artifact: view.artifact, pages: 0 }],
    onArtifactReading: () => () => undefined,
    viewArtifact: async () => view,
    artifactEvents: async (_workspace, _artifact, before, after) => {
      const events = before !== undefined ? all.filter(event => event.sequence < Number(before)).slice(-500)
        : after !== undefined ? all.filter(event => event.sequence > Number(after)).slice(0, 500) : all.slice(-500);
      const first = events[0]?.sequence ?? 1;
      const last = events.at(-1)?.sequence ?? 0;
      requests.push({ before, after, size: events.length });
      if (requests.length === 1) await initialRead.promise;
      if (before !== undefined && olderRead !== null) await olderRead.promise;
      return { events, firstSequence: events[0]?.sequence ?? null, lastSequence: events.at(-1)?.sequence ?? null, beforeCursor: first > 1 ? String(first) : null, afterCursor: last < all.length ? String(last) : null, latestSequence: all.length };
    },
    sendArtifact: async (_workspace, _artifact, text) => {
      sends.push(text); all.push(...turn(1251, text)); return view;
    },
  } satisfies Partial<Bridge>;
  window.bridge = bridge as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot();
  host.style.cssText = 'height:650px;width:950px';
  const turnCount = () => host.querySelectorAll('.agt-turn').length;
  const shown = (number: number) => host.querySelector(`[data-history-anchor="turn-${number}"]`) !== null;
  try {
    openChats(root, host);
    await until(() => host.querySelector('.artifacts-row') !== null, 'The conversation is listed');
    element<HTMLButtonElement>('.artifacts-row', host).click();
    await until(() => requests.length === 1, 'The initial history request stays in flight');
    await settle();
    assert(host.querySelector('.agt-history-edge') !== null, 'Opening a conversation shows history loading');
    initialRead.resolve();
    await until(() => shown(1250), 'The newest turn renders without draining the history');
    await settle();
    assert(Number(requests.length) === 1 && requests[0].size === 500 && requests[0].before === undefined && requests[0].after === undefined,
      'Opening reads the latest 500 of 5000 events once');
    assert(turnCount() === 125 && !shown(1125), 'Only the latest event page is retained initially');
    assert(element('[data-history-anchor="turn-1250"]', host).getAttribute('aria-label') === 'Turn',
      'A partial history does not invent turn numbers from its truncated first page');
    const transcript = element<HTMLDivElement>('.agt-transcript', host);
    const older = () => {
      transcript.scrollTop = 0;
      transcript.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
    };
    older();
    await until(() => shown(1001), 'Scrolling upward loads the adjacent older page');
    assert(Number(requests.length) === 2 && requests[1].before === '4501' && turnCount() === 250, 'An older read retains at most 1000 events');
    older();
    await until(() => shown(876), 'Scrolling up again reads one more page');
    assert(Number(requests.length) === 3 && requests[2].before === '4001' && turnCount() === 250 && !shown(1250),
      'Further paging evicts the newer edge instead of growing the retained history');
    await settle();
    assert(Number(requests.length) === 3, 'Reading older history does not automatically drain newer pages');

    olderRead = Promise.withResolvers<void>();
    older();
    await until(() => requests.length === 4, 'Another older-page request stays in flight');
    await settle();
    assert(host.querySelector('.agt-history-edge') !== null, 'An explicit older-page request shows history loading');
    const input = element<HTMLTextAreaElement>('[aria-label="Message the agent"]', host);
    changeInput(input, 'Continue from the latest answer');
    await until(() => !element<HTMLButtonElement>('[aria-label="Send message"]', host).disabled, 'The composer works while reading older history');
    element<HTMLButtonElement>('[aria-label="Send message"]', host).click();
    await until(() => host.querySelector('[data-history-anchor="pending-message"]')?.textContent?.includes('Continue from the latest answer') === true,
      'Sending shows its pending message while older history is loading');
    olderRead.resolve(); olderRead = null;
    await until(() => shown(1251) && host.textContent?.includes('Answer 1251') === true, 'Sending returns to the latest bounded history window');
    await settle();
    assert(sends.length === 1 && sends[0] === 'Continue from the latest answer', 'The message is sent once');
    assert(Number(requests.length) === 6 && requests[4].before === undefined && requests[4].after === undefined && requests[5].after === '5004',
      'Sending and resuming share one latest read, followed by a read after the completed send');
    assert(turnCount() <= 250 && requests.every(request => request.size <= 500), 'History and individual reads stay bounded after sending');
  }
  finally { initialRead.resolve(); olderRead?.resolve(); dispose(); }
}

async function approvalAuthority(): Promise<void> {
  const question = (approvalId: string, title: string): AgentPendingApprovalDto => ({
    approvalId, taskId: 'artifact', turnId: approvalId === 'old' ? 'turn-1000' : 'turn-1250', source, occurredAt,
    expiresAt: new Date(Date.parse(occurredAt) + 300_000).toISOString(), title, approvalKind: 'OTHER', scope: ['AskUserQuestion'], sandboxed: false, actionable: true,
    availableDecisions: ['ALLOW_ONCE', 'DENY'], detail: JSON.stringify({ questions: [{ question: title, header: 'Path', multiSelect: false,
      options: [{ label: 'Read path', description: 'Follow reads' }, { label: 'Write path', description: 'Follow writes' }] }] }),
  });
  const old = question('old', 'Already answered question');
  const current = question('current', 'Current question');
  const all = Array.from({ length: 1250 }, (_, index) => turn(index + 1)).flat();
  const requested = (sequence: number, approval: AgentPendingApprovalDto): AgentEventEnvelope => ({
    ...all[sequence - 1], turnId: approval.turnId, type: 'approval_requested', payload: {
      approvalId: approval.approvalId, title: approval.title, detail: approval.detail, approvalKind: 'OTHER',
      scope: approval.scope, sandboxed: false, actionable: true, availableDecisions: ['ALLOW_ONCE', 'DENY'],
    },
  });
  all[3998] = requested(3999, old);
  all[4997] = { ...all[4997], turnId: old.turnId, type: 'approval_resolved', payload: { approvalId: old.approvalId, outcome: 'ALLOWED', forTask: false } };
  all[4998] = requested(4999, current);
  // The latest turn is waiting for its answer, so it has not completed yet.
  all[4999] = { ...all[4999], type: 'lifecycle', payload: { phase: 'TURN_STARTED', message: 'Waiting for the answer' } };
  let view: ArtifactViewDto = { artifact: { id: 'artifact', title: 'Paged approvals', updatedAt: occurredAt, working: true, story: null },
    offers: [], pages: [], questions: [current.approvalId], pendingApprovals: [current] };
  const reads: { first: number; last: number }[] = [];
  const answers: { approvalId: string; allow: boolean; answers: Record<string, string> }[] = [];
  window.bridge = {
    ...library,
    listArtifacts: async () => [{ artifact: view.artifact, pages: 0 }],
    onArtifactReading: () => () => undefined,
    viewArtifact: async () => view,
    artifactEvents: async (_workspace, _artifact, before, after) => {
      const events = before !== undefined ? all.filter(event => event.sequence < Number(before)).slice(-500)
        : after !== undefined ? all.filter(event => event.sequence > Number(after)).slice(0, 500) : all.slice(-500);
      const first = events[0]?.sequence ?? 1;
      const last = events.at(-1)?.sequence ?? 0;
      reads.push({ first, last });
      return { events, firstSequence: events[0]?.sequence ?? null, lastSequence: events.at(-1)?.sequence ?? null, beforeCursor: first > 1 ? String(first) : null, afterCursor: last < all.length ? String(last) : null, latestSequence: all.length };
    },
    answerArtifactQuestion: async (_workspace, _artifact, approvalId, allow, selected) => {
      answers.push({ approvalId, allow, answers: selected });
      view = { ...view, artifact: { ...view.artifact, working: false }, questions: [], pendingApprovals: [] };
      return view;
    },
  } satisfies Partial<Bridge> as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot();
  const timers = controlPolls();
  host.style.cssText = 'height:650px;width:950px';
  try {
    openChats(root, host);
    await until(() => host.querySelector('.artifacts-row') !== null, 'The approval conversation is listed');
    element<HTMLButtonElement>('.artifacts-row', host).click();
    await until(() => host.querySelector('[aria-label="Question: Current question"]') !== null, 'The latest pending question renders');
    const transcript = element<HTMLDivElement>('.agt-transcript', host);
    const older = () => {
      transcript.scrollTop = 0;
      transcript.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
    };
    older();
    await until(() => host.querySelector('[data-history-anchor="turn-1001"]') !== null, 'The adjacent older page loads');
    older();
    await until(() => host.querySelector('[data-history-anchor="turn-876"]') !== null, 'The question request is loaded without its newer resolution');
    const historical = element('[aria-label="Approval: Already answered question"]', host);
    assert(historical.textContent?.startsWith('Settled —') === true && historical.querySelector('button') === null,
      'A resolved request stays non-actionable when its resolution is outside the retained history');
    assert(host.querySelector('[data-history-anchor="turn-1250"]') === null, 'The current question event is outside the retained history');
    assert(reads.length === 3 && reads[2].last === 4000, 'Approval authority does not require loading the rest of the event log');
    // The question is at the end of the log, which an older page does not hold; one press leads there.
    button('Needs your answer', host).click();
    await until(() => host.querySelector('[aria-label="Question: Current question"]') !== null, 'The way back to the end should lead to the question');
    const pending = element('[aria-label="Question: Current question"]', host);
    element<HTMLButtonElement>('[role="radio"]', pending).click();
    await until(() => !element<HTMLButtonElement>('[aria-label="Send answer: Current question"]', pending).disabled, 'The independent pending question accepts a choice');
    element<HTMLButtonElement>('[aria-label="Send answer: Current question"]', pending).click();
    await until(() => answers.length === 1 && host.querySelector('[aria-label="Question: Current question"]') === null, 'The answer resolves the current pending question');
    assert(answers[0].approvalId === 'current' && answers[0].allow && answers[0].answers['Current question'] === 'Read path',
      'Answering outside the history window sends the selected answer for the current approval only');
    assert(reads.slice(3).every(({ first, last }) => last === 0 || first > 4500), 'Leading back reads the latest page and nothing between');
  }
  finally { dispose(); timers.restore(); }
}

async function openFromNotice(): Promise<void> {
  const view = (id: string, title: string): ArtifactViewDto => ({ artifact: { id, title, updatedAt: occurredAt, working: false, story: null },
    offers: [], pages: [], questions: [], pendingApprovals: [] });
  const views = [view('first', 'First conversation'), view('missed', 'Missed question')];
  window.bridge = {
    ...library,
    listArtifacts: async () => views.map(each => ({ artifact: each.artifact, pages: 0 })),
    onArtifactReading: () => () => undefined,
    viewArtifact: async (_workspace, artifact) => views.find(each => each.artifact.id === artifact) ?? views[0],
    artifactEvents: async () => ({ events: [], firstSequence: null, lastSequence: null, beforeCursor: null, afterCursor: null, latestSequence: 0 }),
  } satisfies Partial<Bridge> as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot();
  host.style.cssText = 'height:650px;width:950px';
  try {
    openChats(root, host);
    await until(() => host.querySelector('.artifacts-row') !== null, 'The conversations are listed');
    openArtifact('other', 'missed');
    await settle();
    assert(host.querySelector('[aria-label="Missed question"]') === null, 'A notice for another workspace leaves this one alone');
    // The list is already showing, so the route does not change; the notice still opens its conversation.
    openArtifact('workspace', 'missed');
    await until(() => host.querySelector('[aria-label="Missed question"]') !== null, 'A notice opens its conversation over the showing list');
  }
  finally { dispose(); }
}

async function readsHealAndButtonsWait(): Promise<void> {
  const all = turn(1);
  let view: ArtifactViewDto = { artifact: { id: 'one', title: 'One conversation', updatedAt: occurredAt, working: true, story: null }, pages: [], questions: [], pendingApprovals: [],
    offers: [{ id: 'offer', turnId: 'turn-1', title: 'A page about it', covers: 'What it is', state: 'SHOWN' }] };
  let listed = false, read = false, answer = (): void => { throw new Error('Nothing waits'); };
  const failed = new Error('The backend is busy');
  window.bridge = {
    ...library,
    listArtifacts: async () => { if (!listed) throw failed; return [{ artifact: view.artifact, pages: 0 }]; },
    onArtifactReading: () => () => undefined,
    viewArtifact: async () => { if (!read) throw failed; return view; },
    artifactEvents: async (_workspace, _artifact, _before, after) => {
      const events = all.filter(event => event.sequence > Number(after ?? 0));
      return { events, firstSequence: events[0]?.sequence ?? null, lastSequence: events.at(-1)?.sequence ?? null, beforeCursor: null, afterCursor: null, latestSequence: all.length };
    },
    answerArtifactOffer: () => new Promise(resolve => { answer = () => resolve(view); }),
  } satisfies Partial<Bridge> as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot();
  const timers = controlPolls(), alert = () => host.querySelector('[role="alert"]')?.textContent ?? null;
  host.style.cssText = 'height:650px;width:950px';
  try {
    openChats(root, host);
    await until(() => alert() === 'Couldn’t load your conversationsThe backend is busyTry again', 'A list that could not be read says so');
    listed = true;
    button('Try again', host).click();
    await until(() => host.querySelector('.artifacts-row') !== null, 'Try again reads it');
    element<HTMLButtonElement>('.artifacts-row', host).click();
    await until(() => alert() === 'Couldn’t load this conversationThe backend is busyTry again', 'So does a conversation');
    assert(!host.textContent?.includes('No activity yet.'), 'It does not claim that there is nothing');
    read = true;
    button('Try again', host).click();
    await until(() => host.textContent?.includes('Answer 1') === true, 'And it reads again');
    read = false;
    timers.tick();
    await settle();
    assert(alert() === null && host.textContent?.includes('Answer 1') === true, 'A poll that fails says nothing');
    read = true;
    view = { ...view, artifact: { ...view.artifact, working: false } };
    timers.tick();
    await until(() => !button('Make the page', host).disabled, 'The next one goes on');
    button('Make the page', host).click();
    await settle();
    assert(button('Make the page', host).getAttribute('aria-busy') === 'true' && button('Not yet', host).disabled, 'The pressed button waits, and the other can not be pressed');
    answer();
    await until(() => button('Make the page', host).getAttribute('aria-busy') === null, 'It can be pressed again after the answer');
  }
  finally { dispose(); timers.restore(); }
}

async function olderPageWaitsForItsReader(): Promise<void> {
  const all = Array.from({ length: 300 }, (_, index) => turn(index + 1)).flat();
  const view: ArtifactViewDto = { artifact: { id: 'one', title: 'One conversation', updatedAt: occurredAt, working: true, story: null }, offers: [], pages: [], questions: [], pendingApprovals: [] };
  let busy = true, reads = 0;
  window.bridge = {
    ...library,
    listArtifacts: async () => [{ artifact: view.artifact, pages: 0 }],
    onArtifactReading: () => () => undefined,
    viewArtifact: async () => { reads++; return view; },
    artifactEvents: async (_workspace, _artifact, before, after) => {
      if (before !== undefined && busy) throw new Error('The backend is busy');
      const events = before !== undefined ? all.filter(event => event.sequence < Number(before)).slice(-400) : all.slice(-400).filter(event => event.sequence > Number(after ?? 0));
      return { events, firstSequence: events[0]?.sequence ?? null, lastSequence: events.at(-1)?.sequence ?? null, beforeCursor: null, afterCursor: null, latestSequence: all.length };
    },
  } satisfies Partial<Bridge> as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot();
  const timers = controlPolls(), alert = () => host.querySelector('[role="alert"]')?.textContent ?? null;
  host.style.cssText = 'height:650px;width:950px';
  try {
    openChats(root, host);
    await until(() => host.querySelector('.artifacts-row') !== null, 'The conversation is listed');
    element<HTMLButtonElement>('.artifacts-row', host).click();
    await until(() => host.textContent?.includes('Answer 300') === true, 'The newest part shows');
    const transcript = element<HTMLDivElement>('.agt-transcript', host);
    const older = async () => {
      transcript.scrollTop = 0;
      transcript.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
      await until(() => alert() === 'Couldn’t load more activityThe backend is busyTry again', 'An older part that could not be read says so');
    };
    await older();
    const before = reads;
    timers.tick();
    await until(() => reads > before, 'The poll goes on');
    await settle();
    assert(alert() !== null, 'A poll that works does not stand for what the reader asked for');
    busy = false;
    button('Try again', host).click();
    await until(() => host.querySelector('[data-history-anchor="turn-101"]') !== null && alert() === null, 'Try again reads it');
    busy = true;
    await older();
    button('Latest', host).click();
    await until(() => alert() === null, 'Back at the end nobody misses it');
  }
  finally { dispose(); timers.restore(); }
}

/** What fails while its page is not on screen: the words come back with it, and its buttons work again. */
async function wordsOutliveThePage(): Promise<void> {
  const question: AgentPendingApprovalDto = {
    approvalId: 'path', taskId: 'one', turnId: 'turn-1', source, occurredAt, title: 'Which path?', approvalKind: 'OTHER', expiresAt: '2027-10-20T00:05:00Z',
    scope: ['AskUserQuestion'], sandboxed: false, actionable: true, availableDecisions: ['ALLOW_ONCE', 'DENY'],
    detail: JSON.stringify({ questions: [{ question: 'Which path?', header: 'Path', multiSelect: false, options: [{ label: 'Read path', description: 'Follow reads' }] }] }),
  };
  const asked = { schemaVersion: 2 as const, taskId: 'one', turnId: 'turn-1', occurredAt, source };
  const all: AgentEventEnvelope[] = [...turn(1).slice(0, 2), { ...asked, eventId: 'question', sequence: 3, type: 'approval_requested', payload: { approvalId: 'path', title: question.title, detail: question.detail,
    approvalKind: 'OTHER', scope: question.scope, sandboxed: false, actionable: true, availableDecisions: ['ALLOW_ONCE', 'DENY'] } }];
  let view: ArtifactViewDto = { artifact: { id: 'one', title: 'One conversation', updatedAt: occurredAt, working: true, story: null }, offers: [], pages: [], questions: ['path'], pendingApprovals: [question] };
  let refuse = (): void => { throw new Error('Nothing waits'); };
  const fails = () => new Promise<never>((_resolve, reject) => { refuse = () => reject(new Error('The backend is busy')); });
  window.bridge = {
    ...library,
    listArtifacts: async () => [{ artifact: view.artifact, pages: 0 }],
    onArtifactReading: () => () => undefined,
    viewArtifact: async () => view,
    artifactEvents: async (_workspace, _artifact, _before, after) => {
      const events = all.filter(event => event.sequence > Number(after ?? 0));
      return { events, firstSequence: events[0]?.sequence ?? null, lastSequence: events.at(-1)?.sequence ?? null, beforeCursor: null, afterCursor: null, latestSequence: all.length };
    },
    startArtifact: fails, sendArtifact: fails, stopArtifact: fails,
  } satisfies Partial<Bridge> as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot();
  const timers = controlPolls(), box = () => element<HTMLTextAreaElement>('textarea[aria-label="Message the agent"]', host);
  const show = (shown: boolean) => flushSync(() => root.render(<Activity mode={shown ? 'visible' : 'hidden'}><ArtifactsPage workspaceId="workspace" /></Activity>));
  const away = async () => { show(false); await settle(); refuse(); await settle(); show(true); await settle(); };
  host.style.cssText = 'height:650px;width:950px';
  try {
    show(true);
    flushSync(() => button('Pages & chats', host).click());
    await until(() => host.querySelector('.artifacts-row') !== null, 'The conversation is listed');
    changeInput(box(), 'Where are filters applied?');
    await settle();
    flushSync(() => root.render(null));
    show(true);
    flushSync(() => button('Pages & chats', host).click());
    assert(box().value === 'Where are filters applied?', `Words not sent yet wait for the page to open again: ${box().value}`);
    button('Send message', host).click();
    await away();
    assert(box().value === 'Where are filters applied?' && !button('Send message', host).disabled && host.textContent?.includes('The backend is busy') === true, 'A start that failed meanwhile can be tried again, and says why');
    button('Send message', host).click();
    await settle();
    flushSync(() => root.render(null));
    show(true);
    flushSync(() => button('Pages & chats', host).click());
    await settle();
    assert(box().value === '' && host.querySelector('[role="alert"]') === null, `While it is on its way, a page opened anew offers it to nobody: ${box().value}`);
    changeInput(box(), 'And the joins?');
    await settle();
    refuse();
    await settle();
    assert(box().value === 'Where are filters applied?\n\nAnd the joins?' && host.textContent?.includes('The backend is busy') === true,
      `Refused by then, it is back there with its reason, above what was written since: ${box().value}`);

    element<HTMLButtonElement>('.artifacts-row', host).click();
    await until(() => host.querySelector('.agt-ask textarea') !== null, 'The question waits');
    button('Stop', host).click();
    await away();
    assert(!button('Stop', host).disabled && host.textContent?.includes('The backend is busy') === true, 'So can a Stop');

    changeInput(element<HTMLTextAreaElement>('.agt-ask textarea', host), 'The write path');
    await settle();
    all.push({ ...asked, eventId: 'resolved', sequence: 4, type: 'approval_resolved', payload: { approvalId: 'path', outcome: 'EXPIRED', forTask: false } },
      { ...asked, eventId: 'ended', sequence: 5, type: 'lifecycle', payload: { phase: 'TURN_COMPLETED', message: 'Completed' } });
    view = { ...view, artifact: { ...view.artifact, working: false }, questions: [], pendingApprovals: [] };
    timers.tick();
    await until(() => box().value === 'The write path', 'An answer whose time ran out goes on in the message box');

    button('Send message', host).click();
    await settle();
    assert(box().value === '', 'It is on its way');
    button('Back to Learn', host).click();
    await settle();
    refuse();
    await settle();
    element<HTMLButtonElement>('.artifacts-row', host).click();
    await until(() => host.querySelector('.agt-transcript') !== null && box().value === 'The write path', 'Words that did not get through wait for the conversation to open again');
    changeInput(box(), 'Only the write path');
    await settle();
    button('Back to Learn', host).click();
    await settle();
    element<HTMLButtonElement>('.artifacts-row', host).click();
    await until(() => host.querySelector('.agt-transcript') !== null && box().value === 'Only the write path', 'So do words that were not sent yet');
  }
  finally { dispose(); timers.restore(); }
}

async function keepsOrDiscardsAStoryDraft(): Promise<void> {
  const story = (state: 'DRAFT' | 'KEPT' | 'DISCARDED') => ({ key: 'change:owner/repo#41', kind: 'CHANGE' as const,
    items: [{ subject: 'owner/repo#41', title: 'Push down LIKE predicates' }], state });
  const views: ArtifactViewDto[] = ['kept', 'tossed'].map(id => ({
    artifact: { id, title: id === 'kept' ? 'Pushdown for the connector' : 'Retry snapshot commits', updatedAt: occurredAt, working: false, story: story('DRAFT') },
    offers: [], pages: [], questions: [], pendingApprovals: [] }));
  const decided: [string, boolean][] = [];
  window.bridge = {
    ...library,
    listArtifacts: async () => views.filter(each => each.artifact.story?.state !== 'DISCARDED').map(each => ({ artifact: each.artifact, pages: 1 })),
    onArtifactReading: () => () => undefined,
    viewArtifact: async (_workspace, artifact) => views.find(each => each.artifact.id === artifact) ?? views[0],
    artifactEvents: async () => ({ events: [], firstSequence: null, lastSequence: null, beforeCursor: null, afterCursor: null, latestSequence: 0 }),
    decideArtifactStory: async (_workspace, artifact, keep) => {
      decided.push([artifact, keep]);
      const index = views.findIndex(each => each.artifact.id === artifact);
      views[index] = { ...views[index], artifact: { ...views[index].artifact, story: story(keep ? 'KEPT' : 'DISCARDED') } };
      return views[index];
    },
  } satisfies Partial<Bridge> as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot();
  host.style.cssText = 'height:650px;width:950px';
  try {
    openChats(root, host);
    await until(() => host.querySelectorAll('.artifacts-row__draft').length === 2, 'A drafted story is listed as a draft');
    assert(host.querySelector('.artifacts-row [aria-label="Story"]') !== null, 'A story wears its own icon in the list');
    host.querySelectorAll<HTMLButtonElement>('.artifacts-row')[0].click();
    await until(() => host.querySelector('.artifacts-story') !== null, 'An opened draft offers Keep and Discard');
    [...host.querySelectorAll<HTMLButtonElement>('.artifacts-story button')].find(button => button.textContent === 'Keep')?.click();
    await until(() => host.querySelector('.artifacts-story') === null, 'A kept story is a draft no longer');
    host.querySelector<HTMLButtonElement>('[aria-label="Back to Learn"]')?.click();
    await until(() => host.querySelectorAll('.artifacts-row').length === 2 && host.querySelectorAll('.artifacts-row__draft').length === 1,
      'The kept story stays listed, without the draft mark');
    host.querySelectorAll<HTMLButtonElement>('.artifacts-row')[1].click();
    await until(() => host.querySelector('.artifacts-story') !== null, 'The other draft opens');
    [...host.querySelectorAll<HTMLButtonElement>('.artifacts-story button')].find(button => button.textContent === 'Discard')?.click();
    await until(() => host.querySelectorAll('.artifacts-row').length === 1, 'A discarded story closes and leaves the list');
    assert(JSON.stringify(decided) === JSON.stringify([['kept', true], ['tossed', false]]), `Each answer reaches the backend once: ${JSON.stringify(decided)}`);
  }
  finally { dispose(); }
}

async function resumeFollowing(): Promise<void> {
  const all = [...Array.from({ length: 50 }, (_, index) => turn(index + 1)).flat(), ...turn(51).slice(0, 2)];
  let view: ArtifactViewDto = { artifact: { id: 'artifact', title: 'Answer while reading', updatedAt: occurredAt, working: true, story: null },
    offers: [], pages: [], questions: [], pendingApprovals: [] };
  let viewReads = 0;
  const reads: { before?: string; after?: string }[] = [];
  window.bridge = {
    ...library,
    listArtifacts: async () => [{ artifact: view.artifact, pages: 0 }],
    onArtifactReading: () => () => undefined,
    viewArtifact: async () => { viewReads++; return view; },
    artifactEvents: async (_workspace, _artifact, before, after) => {
      reads.push({ before, after });
      const events = after === undefined ? [...all] : all.filter(event => event.sequence > Number(after));
      return { events, firstSequence: events[0]?.sequence ?? null, lastSequence: events.at(-1)?.sequence ?? null, beforeCursor: null, afterCursor: null, latestSequence: all.length };
    },
  } satisfies Partial<Bridge> as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot();
  const timers = controlPolls();
  host.style.cssText = 'height:650px;width:950px';
  try {
    openChats(root, host);
    await until(() => host.querySelector('.artifacts-row') !== null, 'The active conversation is listed');
    element<HTMLButtonElement>('.artifacts-row', host).click();
    await until(() => host.querySelector('[data-history-anchor="turn-51"]') !== null, 'The running latest turn renders');
    const transcript = element<HTMLDivElement>('.agt-transcript', host);
    transcript.scrollTop = transcript.scrollHeight - transcript.clientHeight - 300;
    transcript.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
    await settle();
    assert(reads.length === 1, 'Reading within the latest window does not fetch an older page');
    all.push(...turn(51).slice(2));
    view = { ...view, artifact: { ...view.artifact, working: false } };
    timers.tick();
    await until(() => viewReads === 2 && host.querySelector('[aria-label="Stop"]') === null, 'Polling learns that the agent finished while the user reads above');
    assert(Number(reads.length) === 1 && !host.textContent?.includes('Answer 51'), 'The paused transcript does not fetch terminal events during the view poll');
    transcript.scrollTop = transcript.scrollHeight;
    transcript.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true }));
    await until(() => host.textContent?.includes('Answer 51') === true, 'Returning to the bottom catches up the completed answer');
    assert(Number(reads.length) === 2 && reads[1].before === undefined && reads[1].after === undefined,
      'Resuming following reads the latest history even when the last known page had no newer cursor');
  }
  finally { dispose(); timers.restore(); }
}

async function answerDuringRead(): Promise<void> {
  const approval: AgentPendingApprovalDto = {
    approvalId: 'current', taskId: 'artifact', turnId: 'turn-1', source, occurredAt, title: 'Which path?', approvalKind: 'OTHER',
    expiresAt: new Date(Date.parse(occurredAt) + 300_000).toISOString(),
    scope: ['AskUserQuestion'], sandboxed: false, actionable: true, availableDecisions: ['ALLOW_ONCE', 'DENY'],
    detail: JSON.stringify({ questions: [{ question: 'Which path?', header: 'Path', multiSelect: false,
      options: [{ label: 'Read path', description: 'Follow reads' }] }] }),
  };
  const base = { schemaVersion: 2 as const, taskId: 'artifact', turnId: 'turn-1', occurredAt, source };
  const all: AgentEventEnvelope[] = [...turn(1).slice(0, 2), {
    ...base, eventId: 'question', sequence: 3, type: 'approval_requested', payload: {
      approvalId: approval.approvalId, title: approval.title, detail: approval.detail, approvalKind: 'OTHER', scope: approval.scope,
      sandboxed: false, actionable: true, availableDecisions: ['ALLOW_ONCE', 'DENY'],
    },
  }];
  let view: ArtifactViewDto = { artifact: { id: 'artifact', title: 'Answer during a read', updatedAt: occurredAt, working: true, story: null },
    offers: [], pages: [], questions: [approval.approvalId], pendingApprovals: [approval] };
  const reads: (string | undefined)[] = [];
  let pendingRead: PromiseWithResolvers<void> | null = null;
  window.bridge = {
    ...library,
    listArtifacts: async () => [{ artifact: view.artifact, pages: 0 }],
    onArtifactReading: () => () => undefined,
    viewArtifact: async () => view,
    artifactEvents: async (_workspace, _artifact, _before, after) => {
      const events = after === undefined ? [...all] : all.filter(event => event.sequence > Number(after));
      const latestSequence = all.length;
      reads.push(after);
      if (pendingRead !== null) await pendingRead.promise;
      return { events, firstSequence: events[0]?.sequence ?? null, lastSequence: events.at(-1)?.sequence ?? null, beforeCursor: null, afterCursor: null, latestSequence };
    },
    answerArtifactQuestion: async () => {
      all.push({ ...base, eventId: 'resolved', sequence: 4, type: 'approval_resolved',
        payload: { approvalId: approval.approvalId, outcome: 'ALLOWED', forTask: false } });
      all.push(...turn(1).slice(2).map(event => ({ ...event, sequence: event.sequence + 2 })));
      view = { ...view, artifact: { ...view.artifact, working: false }, questions: [], pendingApprovals: [] };
      return view;
    },
  } satisfies Partial<Bridge> as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot();
  const timers = controlPolls();
  host.style.cssText = 'height:650px;width:950px';
  try {
    openChats(root, host);
    await until(() => host.querySelector('.artifacts-row') !== null, 'The question conversation is listed');
    element<HTMLButtonElement>('.artifacts-row', host).click();
    await until(() => host.querySelector('[aria-label="Question: Which path?"]') !== null, 'The pending question renders');
    pendingRead = Promise.withResolvers<void>();
    timers.tick();
    await until(() => reads.length === 2, 'A poll holds an event response from before the answer');
    await settle();
    assert(host.querySelector('.agt-history-edge') === null, 'A background poll does not show history loading');
    const question = element('[aria-label="Question: Which path?"]', host);
    element<HTMLButtonElement>('[role="radio"]', question).click();
    await until(() => !element<HTMLButtonElement>('[aria-label="Send answer: Which path?"]', question).disabled, 'The question accepts a choice');
    element<HTMLButtonElement>('[aria-label="Send answer: Which path?"]', question).click();
    await until(() => host.querySelector('[aria-label="Stop"]') === null, 'The answer completes the turn while its old read remains in flight');
    assert(!host.textContent?.includes('Answer 1'), 'The held response does not contain the final answer');
    pendingRead.resolve(); pendingRead = null;
    await until(() => host.textContent?.includes('Answer 1') === true, 'The action reads again after the older request and loads the final answer');
    await settle();
    assert(Number(reads.length) === 3 && reads[1] === '3' && reads[2] === '3', 'An idle completed action gets exactly one subsequent event refresh');
    assert(host.querySelector('[aria-label="Question: Which path?"]')?.closest('[inert]') !== null, 'The completed question cannot be answered again');
    await until(() => host.querySelector('[aria-label="Question: Which path?"]') === null, 'The completed question closes');
  }
  finally { pendingRead?.resolve(); dispose(); timers.restore(); }
}

/** What is written while a conversation is being started is its next message. */
async function wordsGoOnInTheConversation(): Promise<void> {
  const view: ArtifactViewDto = { artifact: { id: 'new', title: 'What is a checkpoint?', updatedAt: occurredAt, working: false, story: null }, offers: [], pages: [], questions: [], pendingApprovals: [] };
  const started = Promise.withResolvers<ArtifactViewDto>();
  window.bridge = {
    ...library,
    listArtifacts: async () => [], onArtifactReading: () => () => undefined, viewArtifact: async () => view, startArtifact: () => started.promise,
    artifactEvents: async () => ({ events: [], firstSequence: null, lastSequence: null, beforeCursor: null, afterCursor: null, latestSequence: 0 }),
  } satisfies Partial<Bridge> as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot(), box = () => element<HTMLTextAreaElement>('textarea[aria-label="Message the agent"]', host);
  try {
    openChats(root, host); await settle();
    changeInput(box(), 'What is a checkpoint?'); await settle();
    button('Send message', host).click(); await settle();
    changeInput(box(), 'And when is it written?'); await settle();
    started.resolve(view);
    await until(() => host.querySelector('[aria-label="Back to Learn"]') !== null, 'The conversation opens');
    await settle();
    assert(box().value === 'And when is it written?' && document.activeElement === box(), `What came after the question waits in its box: ${box().value}`);
    button('Back to Learn', host).click(); await settle();
    assert(box().value === '', `and no longer in the one it was written in: ${box().value}`);
  }
  finally { dispose(); }
}

/** A question goes on its way, and its reader goes elsewhere: into an older conversation, or away and back to ask another one. */
async function questionsKeepTheirPlace(): Promise<void> {
  const view = (id: string): ArtifactViewDto => ({ artifact: { id, title: id, updatedAt: occurredAt, working: false, story: null }, offers: [], pages: [], questions: [], pendingApprovals: [] });
  let starts: PromiseWithResolvers<ArtifactViewDto>[] = [];
  window.bridge = {
    ...library,
    listArtifacts: async () => [{ artifact: view('older').artifact, pages: 0 }], onArtifactReading: () => () => undefined, viewArtifact: async (_workspace, id) => view(id),
    startArtifact: () => { const start = Promise.withResolvers<ArtifactViewDto>(); starts.push(start); return start.promise; },
    artifactEvents: async () => ({ events: [], firstSequence: null, lastSequence: null, beforeCursor: null, afterCursor: null, latestSequence: 0 }),
  } satisfies Partial<Bridge> as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot(), box = () => element<HTMLTextAreaElement>('textarea[aria-label="Message the agent"]', host);
  const title = () => host.querySelector('.artifacts-bar__title, h1')?.textContent;
  const open = async () => { flushSync(() => root.render(null)); openChats(root, host); await settle(); };
  const ask = async (question: string) => { changeInput(box(), question); await settle(); button('Send message', host).click(); await settle(); };
  const back = async () => { button('Back to Learn', host).click(); await settle(); };
  try {
    await open();
    await ask('What is a checkpoint?');
    changeInput(box(), 'And when is it written?'); await settle();
    element<HTMLButtonElement>('.artifacts-row', host).click(); await settle();
    await back();
    starts[0].resolve(view('begun')); await settle();
    assert(title() === 'begun' && box().value === 'And when is it written?', `Begun after its reader came back, it opens with what was written since: ${title()}, ${box().value}`);
    await back();
    assert(title() === 'Learn' && box().value === '', `and once only: ${title()}, ${box().value}`);

    await ask('And who reads it?');
    element<HTMLButtonElement>('.artifacts-row', host).click(); await settle();
    starts[1].resolve(view('newer')); await settle();
    assert(title() === 'older', `Whoever reads another conversation is not taken out of it: ${title()}`);
    openArtifact('workspace', 'newer'); await settle();
    await back();
    assert(title() === 'Learn', `One that was opened meanwhile is not opened again by the way back: ${title()}`);

    starts = [];
    await ask('First question');
    await open();
    await ask('Second question');
    starts[0].reject(new Error('The backend is busy')); await settle();
    starts[1].resolve(view('second')); await settle();
    assert(title() === 'second' && box().value === '', `A question that was refused is not put into another conversation: ${title()}, ${box().value}`);
    await back();
    assert(box().value === 'First question', `It waits where it was asked: ${box().value}`);
    changeInput(box(), ''); await settle();
  }
  finally { dispose(); }
}

async function learningFromTheWorkspace(): Promise<void> {
  const workspaceId = 'lesson-space';
  const pr = { workspaceId, repo: 'owner/repo', number: 17, head: 'a'.repeat(40), revision: 'b'.repeat(40) };
  const starts: { subject: GuideSubject; request: GuideRequest }[] = [];
  const opened: GuideSubject[] = [];
  const pages = [1, 2].map(version => ({ id: `page-${version}`, key: 'first', version, title: 'How a checkpoint works', commit: pr.head, writtenAt: occurredAt, turnId: null }));
  const view: ArtifactViewDto = { artifact: { id: 'checkpoint', title: 'A saved page', updatedAt: occurredAt, working: false, story: null }, offers: [], pages, questions: [], pendingApprovals: [] };
  const visible: (string | null)[] = [];
  let select: Parameters<Bridge['onArtifactReading']>[0] = () => {};
  const blank = { version: 0, lesson: null, running: null, failure: null };
  window.bridge = {
    listArtifacts: async () => [{ artifact: view.artifact, pages: 1 }],
    getWorkspace: async id => ({ id, monitoredOwner: 'owner', monitoredRepo: 'repo',
      hostingServer: { provider: 'GITHUB', webBaseUrl: 'https://github.com' } } as WorkspaceDto),
    fetchPullRequestDetailByRef: async (repo, number) => prDetail({ repo, number, headSha: pr.head }),
    viewArtifact: async () => view,
    showArtifact: async (target, bounds) => { visible.push(bounds ? target?.pageId ?? null : null); },
    onArtifactReading: listener => { select = listener; return () => {}; },
    getModelSettings: () => new Promise<never>(() => {}),
    artifactEvents: async () => ({ events: turn(1, 'What is saved in a checkpoint?'), firstSequence: 1, lastSequence: 4, beforeCursor: null, afterCursor: null, latestSequence: 4 }),
    listGuides: async id => {
      assert(id === workspaceId, 'Read only this workspace’s lessons');
      return [
        { subject: pr, title: 'A saved lesson', head: pr.head, updatedAt: occurredAt, questions: 2 },
        { subject: { workspaceId, artifactId: 'checkpoint', pageId: 'page-1' }, title: 'Checkpoint lesson', head: pr.head, updatedAt: occurredAt, questions: 0 },
      ];
    },
    getGuide: async subject => {
      opened.push(subject);
      return starts.some(start => 'topicId' in start.subject && 'topicId' in subject && start.subject.topicId === subject.topicId) ? { ...blank, running: 'first' } : blank;
    },
    startGuide: async (subject, request) => { starts.push({ subject, request }); return { ...blank, running: request.requestId }; },
  } satisfies Partial<Bridge> as unknown as Bridge;
  const { root, host, dispose } = createFixtureRoot();
  host.style.cssText = 'height:650px;width:950px';
  const click = async (label: string) => { button(label, host).click(); await settle(); };
  try {
    flushSync(() => root.render(<ArtifactsPage workspaceId={workspaceId} />)); await settle();
    await until(() => host.querySelector('[aria-label="2 saved questions"]') !== null, 'Saved questions appear in the library');
    element<HTMLButtonElement>('.artifacts-row', host).click(); await settle();
    assert(opened[0] === pr && !starts.length, 'Opening a missing revision never starts generation');
    await click('Back to lessons');
    const sourceLink = button('Source page for Checkpoint lesson', host);
    const bounds = sourceLink.getBoundingClientRect();
    assert(sourceLink.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)), 'The source page is a separate target from the lesson');
    await click('Source page for Checkpoint lesson');
    await until(() => visible.at(-1) === 'page-1', 'The library opens the exact page that the lesson used, even after a new save');
    await click('Back to Learn');
    assert(host.querySelector('[aria-label="Lesson topic"]') !== null, 'Back returns to the lessons that led here');
    openArtifact(workspaceId, view.artifact.id, null, 'page-1');
    await until(() => visible.at(-1) === 'page-1', 'Opening a chat from a brief retains the selected version');
    await click('Back to Learn');
    assert(host.querySelector('[aria-label="Message the agent"]') !== null, 'Back from a linked brief shows the pages and chats');
    await click('Lessons');
    const topic = 'How does the reader recover after a retry?';
    const goal = () => element<HTMLTextAreaElement>('[aria-label="Lesson topic"]', host);
    changeInput(goal(), `/learn ${topic}`); await settle();
    await click('Pages & chats');
    await click('Lessons');
    assert(goal().value === `/learn ${topic}`, 'Looking up a saved page keeps the draft lesson separate');
    await click('Start lesson');
    const first = starts[0];
    assert('topicId' in first.subject && first.request.action === 'open' && first.request.question === topic, 'The learner controls the topic');
    await click('Back to lessons');
    await click('View progress');
    assert(starts.length === 1, 'Reopening a running topic does not generate it twice');
    await click('Back to lessons');
    await click('Pages & chats');
    element<HTMLButtonElement>('.artifacts-row', host).click();
    await until(() => visible.at(-1) === 'page-2', 'Show the latest artifact');
    select({ workspaceId, artifactId: 'checkpoint', pageId: 'page-1' }); await settle();
    await click('Guide me');
    const page = starts[1].subject;
    assert('pageId' in page && page.pageId === 'page-1' && page.artifactId === 'checkpoint', 'Use the page selected inside the reader');
    assert(visible.at(-1) === null, 'No native view obscures the lesson');
    await click('Back to conversation');
    await until(() => visible.at(-1) === 'page-1', 'Reopen the same version after learning');
    const composer = () => element<HTMLTextAreaElement>('[aria-label="Message the agent"]', host);
    changeInput(composer(), '/learn the recovery path'); await settle();
    await click('Start lesson');
    await until(() => starts.length === 3 && visible.at(-1) === null, 'The lesson opens above the native artifact reader');
    const entry = starts[2];
    assert('pageId' in entry.subject && entry.subject.pageId === 'page-1' && entry.subject.artifactId === 'checkpoint' && !!entry.subject.lessonId,
      'A composer lesson stays on the chosen page version and has its own history');
    assert(entry.request.action === 'open' && entry.request.question === 'the recovery path' &&
      entry.request.context?.includes('What is saved in a checkpoint?') && entry.request.context.includes('Answer 1'), 'The visible conversation goes with the lesson');
    button('Back to conversation').click();
    await until(() => visible.at(-1) === 'page-1', 'Closing the lesson returns to the selected page');
    assert(composer().value === '/learn the recovery path', 'Closing before the lesson is saved keeps the draft');
    changeInput(composer(), ''); await settle();
    await click('Back to Learn');
    changeInput(composer(), 'Teach me how retries work'); await settle();
    await click('Start lesson');
    await until(() => starts.length === 4, 'A teaching request in the workspace starts Learn directly');
    assert('topicId' in starts[3].subject && starts[3].subject.workspaceId === workspaceId && starts[3].request.action === 'open'
      && starts[3].request.question === 'Teach me how retries work' && !starts[3].request.context, 'The new topic has no previous conversation attached');
    button('Back to conversation').click(); await settle();
    await click('Lessons');
    changeInput(element<HTMLTextAreaElement>('[aria-label="Lesson topic"]', host), 'Teach me PR #17'); await settle();
    await click('Start lesson');
    await until(() => starts.length === 5, 'A PR named in the library uses the shared resolver');
    const change = starts[4].subject;
    assert('number' in change && change.number === 17 && change.head === pr.head && !!change.lessonId, 'Start on the workspace PR revision');
    button('Back to lessons').click(); await settle();
  }
  finally { dispose(); }
}

export async function run(): Promise<boolean> {
  await boundedHistory();
  await approvalAuthority();
  await resumeFollowing();
  await answerDuringRead();
  await openFromNotice();
  await keepsOrDiscardsAStoryDraft();
  await readsHealAndButtonsWait();
  await olderPageWaitsForItsReader();
  await wordsOutliveThePage();
  await wordsGoOnInTheConversation();
  await questionsKeepTheirPlace();
  await learningFromTheWorkspace();
  return true;
}
