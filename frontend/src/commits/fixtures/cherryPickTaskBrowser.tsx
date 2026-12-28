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
import { assert, changeInput, element, settle, until } from '../../fixtures/harness';
import { CI_RUN } from '../../agents/fixtures/ciAutofix';
import { createPreviewBridge } from '../../agents/fixtures/previewBridge';
import type { AgentApprovalDecision, AgentApprovalDto, AgentHistoryPageDto, AgentPendingApprovalDto, AgentTurnDto, CherryPickExecution, CiAutofixRunDto, MergeResultDto, PullRequestDetailDto } from '../../types';
import { prDetail } from '../../pulls/fixtures/pullRequest';
import CherryPickTaskScreen from '../CherryPickTaskScreen';
import { lifecycle } from './lifecycle';
import { errorMessage } from '../../errorMessage';
import '../../css/tokens.css';
import '../../css/agents.css';
import '../../css/commits.css';

const SOURCE = '1'.repeat(40);
const COPY = '6'.repeat(40);
const FIXUP = '7'.repeat(40);

function execution(stage: CherryPickExecution['lifecycle']['stage'], fixups: boolean): CherryPickExecution {
  return {
    executionId: 'range-1', workspaceId: 'workspace-1', repository: 'acme/demo', sourceRepository: 'acme/upstream', workBranch: 'cp-work',
    localTargetBranch: 'release-target', targetBranch: 'release', status: 'RUNNING', initialTargetSha: 'a'.repeat(40),
    currentTargetSha: fixups ? FIXUP : COPY, agentTaskId: 'cp-task',
    pullRequestDraft: { title: 'Cherry-pick 1 commit into release', body: '' },
    delivery: { pushRemote: 'origin', head: 'cp-work', sha: COPY, pullRequestNumber: 17 },
    items: [{ position: 1, sourceSha: SOURCE, title: 'Port change', result: 'APPLIED', targetSha: COPY }],
    createdAt: '2026-01-01T12:00:00Z', updatedAt: '2026-01-01T12:05:00Z', terminalAt: null,
    lifecycle: lifecycle({
      delivers: true, stage, ciRunIds: ['run-1'],
      commits: [
        { sha: COPY, subject: 'Port change', sourceSha: SOURCE },
        ...fixups ? [{ sha: FIXUP, subject: 'fixup! Port change', fixupOf: SOURCE, origin: 'CI' as const }] : [],
      ],
    }),
  };
}

const APPROVAL: AgentPendingApprovalDto = {
  approvalId: 'ci-approval', taskId: 'ci-task', turnId: 'ci-turn', occurredAt: '2026-01-01T12:01:00Z', expiresAt: '2026-01-01T12:06:00Z',
  source: { providerThreadId: 'thread-1', parentProviderThreadId: null, logicalAgentPath: null,
    providerTurnId: 'ci-turn', providerItemId: 'ci-approval', providerEventId: null },
  title: 'Allow Codex command', detail: 'mvn test', approvalKind: 'COMMAND', scope: ['run: mvn test'],
  sandboxed: false, availableDecisions: ['ALLOW_ONCE', 'DENY'], actionable: true,
};

type Calls = { decisions: Array<[string, string]>; squash: Array<[string, string]>; cancels: number };

/** Installs a bridge for one execution: the cherry-pick agent is quiet, the CI agent has a live turn waiting on one approval. */
async function install(value: CherryPickExecution, run: CiAutofixRunDto, pull?: PullRequestDetailDto): Promise<Calls> {
  const preview = createPreviewBridge('workspace-1');
  const event = preview.events.find(entry => entry.turnId !== null);
  assert(event !== undefined && event.turnId !== null, 'The fixture needs an event in a turn');
  const ciEvent = { ...event, taskId: 'ci-task', turnId: 'ci-turn' };
  const turn: AgentTurnDto = { ...await preview.getAgentTurn(event.turnId), id: 'ci-turn', taskId: 'ci-task', state: 'RUNNING', endedAt: null };
  const calls: Calls = { decisions: [], squash: [], cancels: 0 };
  let approvals = [APPROVAL];
  Object.defineProperty(window, 'bridge', { configurable: true, value: {
    ...preview,
    getCherryPickExecution: async () => value,
    getCiAutofixRun: async () => run,
    readAgentHistory: async (taskId: string): Promise<AgentHistoryPageDto> => taskId === 'ci-task'
      ? { events: [ciEvent], firstSequence: ciEvent.sequence, lastSequence: ciEvent.sequence, beforeCursor: null, afterCursor: null, latestSequence: ciEvent.sequence }
      : { events: [], firstSequence: null, lastSequence: null, beforeCursor: null, afterCursor: null, latestSequence: 0 },
    subscribeAgentTask: async (taskId: string, _after: number, notify: (message: unknown) => void) => {
      notify({ subscriptionId: taskId, taskId, kind: 'state', state: 'open' });
      return () => {};
    },
    getAgentTurn: async () => turn,
    readAgentPendingApprovals: async (taskId: string, turnId: string) => {
      assert(taskId === 'ci-task' && turnId === 'ci-turn', 'Only the live CI turn may supply approvals');
      return approvals;
    },
    resolveAgentApproval: async (approvalId: string, decision: AgentApprovalDecision): Promise<AgentApprovalDto> => {
      calls.decisions.push([approvalId, decision]);
      approvals = [];
      return { approvalId, decision: decision === 'ALLOW_FOR_TASK' ? 'ALLOW' : decision, forTask: false, resolvedAt: '2026-01-01T12:02:00Z', timedOut: false };
    },
    approveCherryPickSquash: async (executionId: string, head: string) => { calls.squash.push([executionId, head]); return value; },
    cancelCherryPickExecution: async () => { calls.cancels++; return { ...value, status: 'FINISHED', finishReason: 'CANCELLED' }; },
    fetchPullRequestDetailByRef: async () => { if (pull === undefined) throw new Error('PR detail unavailable in this fixture'); return pull; },
    refreshPullRequestDetailByRef: async () => { if (pull === undefined) throw new Error('PR detail unavailable in this fixture'); return { full: true, detail: pull, status: null }; },
  } });
  return calls;
}

async function scenario(name: string, body: (host: HTMLElement, calls: Calls) => Promise<void>, value: CherryPickExecution, run: CiAutofixRunDto, pull?: PullRequestDetailDto)
  : Promise<{ name: string; error?: string }> {
  const original = Object.getOwnPropertyDescriptor(window, 'bridge');
  const calls = await install(value, run, pull);
  const { host, root, dispose } = createFixtureRoot();
  let backs = 0;
  flushSync(() => root.render(<div style={{ height: '760px', display: 'flex' }}><CherryPickTaskScreen executionId={value.executionId} onBack={() => { backs++; }} /></div>));
  const backButton = (): HTMLButtonElement => {
    const back = host.querySelector<HTMLButtonElement>('button[aria-label="Back to tasks"]');
    assert(back !== null && back.title === 'Back to tasks' && back.textContent === '' && back.querySelector('svg.lucide-arrow-left') !== null,
      'Cherry-pick task headers must expose an accessible back arrow');
    const header = back.closest<HTMLElement>('.agt-screen-head');
    assert(header !== null && getComputedStyle(header).gap === '4px' && getComputedStyle(header).paddingRight === '8px'
      && back.getBoundingClientRect().width === 28 && back.getBoundingClientRect().height === 26,
    'Loading and loaded cherry-pick headers must share compact spacing and button targets');
    return back;
  };
  try {
    backButton().click();
    assert(backs === 1, 'The loading header must return to tasks');
    await until(() => host.querySelector('[aria-label="Cherry-pick conversation"]') !== null, 'The cherry-pick task must finish loading');
    backButton().click();
    assert(Number(backs) === 2, 'The loaded header must retain the back action');
    await body(host, calls);
    return { name };
  }
  catch (failure) {
    return { name, error: errorMessage(failure) };
  }
  finally {
    dispose();
    if (original === undefined) delete (window as { bridge?: unknown }).bridge;
    else Object.defineProperty(window, 'bridge', original);
  }
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

const button = (host: HTMLElement, text: string): HTMLButtonElement | undefined =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(candidate => candidate.textContent?.trim() === text);

export async function run(): Promise<{ name: string; error?: string }[]> {
  const active: CiAutofixRunDto = { ...CI_RUN, id: 'run-1', parentTaskId: null, status: 'ACTIVE', agentTaskId: 'ci-task', currentTurnId: 'ci-turn' };
  const green: CiAutofixRunDto = { ...active, status: 'FINISHED', finishReason: 'GREEN', currentTurnId: null };
  return [
    await scenario('A CI agent’s approval is answerable in the cherry-pick conversation', async (host, calls) => {
      const allow = () => host.querySelector<HTMLButtonElement>('button[aria-label="Allow once: Allow Codex command"]');
      await until(() => allow() !== null, `The CI approval must appear in the feed: ${host.textContent}`);
      allow()?.click();
      await settle();
      assert(calls.decisions.length === 1 && calls.decisions[0][0] === APPROVAL.approvalId && calls.decisions[0][1] === 'ALLOW', 'The card sends the chosen decision');
    }, execution('CI_FIX', false), active),
    await scenario('A message leaves the box at the click and comes back above the next one when it is refused', async host => {
      const box = () => element<HTMLTextAreaElement>('[aria-label="Message the agent"]', host);
      let refuse = (_why: Error): void => { throw new Error('Nothing was sent'); };
      window.bridge.sendCherryPickMessage = () => new Promise((_resolve, reject) => { refuse = reject; });
      changeInput(box(), 'Keep the old name');
      await settle();
      box().focus();
      host.querySelector<HTMLButtonElement>('[aria-label="Send message"]')?.click();
      await settle();
      assert(box().value === '' && !box().disabled && document.activeElement === box(), 'The keyboard stays in the empty box');
      assert(host.textContent?.includes('1 message waits for the agent’s next step') === true, 'The message waits with the others from the click on');
      changeInput(box(), 'And add a test');
      await settle();
      refuse(new Error('The agent has finished'));
      await until(() => box().value === 'Keep the old name\n\nAnd add a test', `A refused message comes back above the next one: ${box().value}`);
      assert(host.textContent?.includes('message waits') === false && host.textContent?.includes('The agent has finished') === true, 'It no longer waits, and its reason shows');
      const { host: later, root, dispose } = createFixtureRoot();
      try {
        flushSync(() => root.render(<CherryPickTaskScreen executionId="range-1" onBack={() => {}} />));
        await until(() => later.querySelector<HTMLTextAreaElement>('[aria-label="Message the agent"]')?.value === box().value, 'Its page goes on with them when it opens again');
      }
      finally { dispose(); changeInput(box(), ''); }
    }, execution('CI_FIX', false), active),
    await scenario('Squash waits for the user and binds to the reviewed head', async (host, calls) => {
      await until(() => button(host, 'Approve squash') !== undefined, `Approve squash must be offered: ${host.textContent}`);
      assert(host.textContent?.includes('Squash 1 fixup') === true, 'The feed asks to squash the one fixup');
      const approve = window.bridge.approveCherryPickSquash;
      let answer = (): void => {};
      window.bridge.approveCherryPickSquash = async (...of) => { await new Promise<void>(resolve => { answer = resolve; }); return approve(...of); };
      button(host, 'Approve squash')?.click();
      await settle();
      const pressed = [...host.querySelectorAll<HTMLButtonElement>('button')].filter(each => each.textContent?.includes('Approve squash'));
      assert(pressed.length > 0 && pressed.every(each => each.getAttribute('aria-busy') === 'true') && button(host, 'Pause')?.disabled === true, 'The pressed button waits, and nothing else can be pressed');
      pressed[0].click();
      answer();
      await until(() => pressed.every(each => each.getAttribute('aria-busy') === null), 'It can be pressed again after the answer');
      assert(calls.squash.length === 1 && calls.squash[0][0] === 'range-1' && calls.squash[0][1] === FIXUP, 'Approval names the head the user saw, once');
      button(host, 'Review fixups')?.click();
      await settle();
      assert(host.querySelector('.cpt-row.is-fixup') !== null && host.textContent?.includes('Agent fixups · 1') === true, 'Review fixups opens the source and agent split');
    }, execution('SQUASH', true), green),
    await scenario('A cherry-pick that can’t be read says so once there is nothing to show, and heals in silence later', async host => {
      const read = window.bridge.getCherryPickExecution;
      window.bridge.getCherryPickExecution = async () => { throw new Error('The backend is busy'); };
      await sleep(3200);
      assert(host.querySelector('[role="alert"]') === null && host.querySelector('[aria-label="Cherry-pick conversation"]') !== null, 'A later read that fails says nothing');
      const { host: other, root, dispose } = createFixtureRoot();
      try {
        flushSync(() => root.render(<CherryPickTaskScreen executionId="range-1" onBack={() => {}} />));
        await until(() => other.querySelector('[role="alert"]')?.textContent === 'Couldn’t load this cherry-pickThe backend is busyTry again', 'The first read that fails says so');
        window.bridge.getCherryPickExecution = read;
        button(other, 'Try again')?.click();
        await until(() => other.querySelector('[aria-label="Cherry-pick conversation"]') !== null, 'Try again loads it');
      }
      finally { dispose(); }
      [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(tab => tab.textContent?.startsWith('CI checks'))?.click();
      await until(() => host.querySelector('.cpt-ci [role="alert"]')?.textContent === 'Couldn’t load the checksPR detail unavailable in this fixtureTry again', 'So do its checks');
      assert(!host.textContent?.includes('No checks reported yet'), 'They are not called none');
    }, execution('CI_FIX', false), active),
    await scenario('Merge waits in its place, and what GitHub answered ends the cherry-pick before the backend looks again', async host => {
      const merges: PromiseWithResolvers<MergeResultDto>[] = [];
      Object.assign(window.bridge, {
        findStoredPullRequest: async () => ({ id: 17 }),
        fetchMergeMode: async () => ({ mergeQueue: false }),
        mergePr: () => { merges.push(Promise.withResolvers()); return merges[merges.length - 1].promise; },
        refreshAllPullRequestDetailByRef: () => new Promise(() => {}),
      });
      await until(() => button(host, 'Merge pull request')?.disabled === false, `A green cherry-pick can be merged: ${host.textContent}`);
      const merge = element<HTMLButtonElement>('.cpt-actions button', host);
      const said: string[] = [], hear = (event: Event) => { said.push((event as CustomEvent<string>).detail); };
      window.addEventListener('shifting:said', hear, { once: true });
      window.bridge.fetchMergeMode = async () => ({ mergeQueue: true });
      merge.click();
      await until(() => merges.length === 1, 'It asks for a place in the queue');
      merges.pop()?.resolve({ merged: false, sha: null, queued: true, autoMergeEnabled: false, localQueued: false, message: '' });
      await until(() => said.join() === 'Merge requested' && merge.getAttribute('aria-busy') === null, `A place in the queue is said, as nothing else shows it: ${said.join()}`);
      window.bridge.fetchMergeMode = async () => ({ mergeQueue: false });
      merge.focus();
      merge.click();
      await settle();
      merge.click();
      await until(() => merges.length === 1, 'It asks GitHub');
      assert(merge.getAttribute('aria-busy') === 'true' && document.activeElement === merge && merge.textContent?.includes('Merge pull request') === true, 'The pressed button waits with its words and the keyboard');
      assert(button(host, 'Pause')?.disabled === true && button(host, 'Abort…')?.disabled === true, 'Nothing else can be pressed meanwhile');
      merges[0].reject(new Error('GitHub did not answer in time'));
      await until(() => host.querySelector('.agt-notice')?.textContent === 'GitHub did not answer in time', 'A merge that failed says why');
      assert(merge.getAttribute('aria-busy') === null && !merge.disabled && document.activeElement === merge, 'and can be asked for again');
      merge.click();
      await until(() => Number(merges.length) === 2, 'It asks again');
      merges[1].resolve({ merged: true, sha: null, queued: false, autoMergeEnabled: false, localQueued: false, message: '' });
      const told = () => `${host.querySelector('.cpt-hint')?.textContent}, ${host.querySelectorAll('.cpt-actions button').length} buttons`;
      await until(() => told() === 'Merged · PR #17, 0 buttons', `It says so at the answer: ${told()}`);
      assert(host.textContent?.includes('Merged into release') === true && host.querySelector('.agt-notice') === null, 'So does the end of the conversation');
      await sleep(3200);
      assert(told() === 'Merged · PR #17, 0 buttons', `A read from before the backend has looked changes nothing: ${told()}`);
    }, execution('MERGE', false), green, prDetail({ id: 17, repo: 'acme/demo', number: 17, headSha: COPY, baseRef: 'release', headRef: 'cp-work' })),
    await scenario('An answer from before the abort does not bring the cherry-pick back', async host => {
      const answers: PromiseWithResolvers<CherryPickExecution>[] = [];
      window.bridge.getCherryPickExecution = () => { answers.push(Promise.withResolvers()); return answers[answers.length - 1].promise; };
      await until(() => answers.length > 0, 'It is read again');
      button(host, 'Abort…')?.click();
      await settle();
      button(host, 'Abort task')?.click();
      await until(() => host.querySelector('.cpt-hint')?.textContent === 'Task aborted', `It is aborted: ${host.querySelector('.cpt-hint')?.textContent}`);
      answers[0].resolve(execution('CI_FIX', false));
      await settle();
      assert(host.querySelector('.cpt-hint')?.textContent === 'Task aborted', `And stays so: ${host.querySelector('.cpt-hint')?.textContent}`);
    }, execution('CI_FIX', false), active),
    await scenario('Abort asks before discarding the branch', async (host, calls) => {
      await until(() => button(host, 'Abort…') !== undefined, 'Abort must be offered while the task runs');
      button(host, 'Abort…')?.click();
      await settle();
      assert(host.querySelector('[role="dialog"][aria-label="Abort and discard branch?"]') !== null, 'Abort opens its confirmation');
      assert(calls.cancels === 0, 'Opening the confirmation aborts nothing');
      button(host, 'Keep running')?.click();
      await settle();
      assert(host.querySelector('[aria-label="Abort and discard branch?"]') === null && calls.cancels === 0, 'Keep running closes it');
      button(host, 'Abort…')?.click();
      await settle();
      button(host, 'Abort task')?.click();
      await settle();
      assert(Number(calls.cancels) === 1, 'Confirming aborts once');
    }, execution('CI_FIX', false), active),
    await scenario('a backport’s copying says copied, never merged, and leaves the rest to its pull request', async host => {
      await until(() => host.querySelector('.cpt-card.is-copied') !== null, 'A finished copy says so');
      assert(host.querySelector('.cpt-card.is-copied')?.textContent === 'Copied 1 commitOpened #17Copied', 'It names the pull request it opened');
      assert(host.textContent?.includes('Merged') === false, 'Copied commits are not merged ones');
      assert(host.querySelector('[aria-label="Cherry-pick progress"]') === null, 'Stages, commits and checks are in the pull request’s own details');
    }, { ...execution('APPLY', false), status: 'FINISHED', finishReason: 'COMPLETED', terminalAt: '2026-01-01T12:05:00Z',
      lifecycle: lifecycle({ stage: 'APPLY', delivers: false }) }, active),
  ];
}
