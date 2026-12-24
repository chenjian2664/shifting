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
import CommitsTab from '../../commits/CommitsTab';
import FlowView from '../../commits/FlowView';
import { assert, runScenarios, settle, textButton, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import { prDetail } from '../../pulls/fixtures/pullRequest';
import { remotePullRequest } from '../../pulls/model';
import type { Bridge, CherryPickPreview } from '../../types';
import { workspaceFixture } from '../../workspaces/fixtures/workspace';
import { AgentTaskBody } from '../AgentTaskBody';
import { AgentAvailabilityProvider } from '../availability';
import { DiscussionsPanel } from '../discussions/DiscussionsPanel';
import { useTaskDiscussions } from '../discussions/useTaskDiscussions';
import { LinkedWorkList, useLinkedWorkspaceWork } from '../LinkedWorkspaceWork';
import McpServerPicker from '../McpServerPicker';
import { initialAgentTaskState } from '../model';
import RelatedPrView from '../RelatedPrView';
import RepositoryPicker from '../RepositoryPicker';
import ReviewTaskScreen from '../ReviewTaskScreen';
import { LaunchFields, useLaunchChoice } from '../StartDevelopmentDialog';
import { StartItemDialog } from '../StartItemDialog';
import TaskOverview from '../TaskOverview';
import { previewTask, TASK_BODY_NOOPS } from './previewBridge';
import '../../css/tailwind.css';
import '../../css/base.css';
import '../../css/agents.css';

const noop = () => {};
const preview: CherryPickPreview = { previewId: 'preview', repository: 'owner/repo', sourceRemote: 'upstream', targetRemote: 'origin', targetBranch: 'main', localTargetBranch: 'main',
  sourceBaseSha: 'a'.repeat(40), sourceTipSha: 'b'.repeat(40), targetSha: 'c'.repeat(40), commits: [], warnings: [], expiresAt: '2026-08-20T10:00:00Z' };

function Discussions(): React.JSX.Element {
  return <DiscussionsPanel discussions={useTaskDiscussions({ taskId: 'task', workspaceId: 'workspace' })} />;
}

function Linked(): React.JSX.Element {
  const { again, ...linked } = useLinkedWorkspaceWork('workspace');
  return <LinkedWorkList {...linked} onRetry={again} />;
}

function Agents(): React.JSX.Element {
  return <LaunchFields {...useLaunchChoice('workspace')} fieldClassName="" />;
}

/** Beside a cherry-pick or a CI fix stands the review of its pull request. */
function ReviewBeside(): React.JSX.Element {
  return <AgentTaskBody {...TASK_BODY_NOOPS} models={[]} state={{ ...initialAgentTaskState(), task: { ...previewTask('workspace', 'task'), interactive: false }, connection: 'open' }}
    panelOpen panelTab="review" repository="owner/repo" pullRequests={[remotePullRequest(prDetail({}), 'jordan')]} />;
}

/** What a surface reads first, what it says when that fails, and the words that would claim there is nothing. */
const FIRST_READS: { reads: (keyof Bridge)[]; says: string; never?: string; shows: () => ReactNode }[] = [
  { reads: ['listAgentTasks'], says: 'Couldn’t load your tasks', never: '0 open',
    shows: () => <TaskOverview workspaceId="workspace" activeTaskId={null} onOpenTask={noop} onNewTask={noop} onDismiss={noop} /> },
  { reads: ['getAgentReview'], says: 'Couldn’t load this review', shows: () => <ReviewTaskScreen workspaceId="workspace" reviewId="review" browserOpen={false} onBack={noop} /> },
  { reads: ['findAgentReview'], says: 'Couldn’t load the review', never: 'No review yet', shows: () => <ReviewBeside /> },
  { reads: ['fetchPullRequestDetailByRef', 'refreshPullRequestDetailByRef', 'refreshAllPullRequestDetailByRef'], says: 'Couldn’t load #12',
    shows: () => <RelatedPrView repo="owner/repo" number={12} work={{ tasks: [], start: [], task: null, related: { items: [] }, onPick: noop }} /> },
  { reads: ['listTaskDiscussions'], says: 'Couldn’t load the discussions', never: 'No discussions yet', shows: () => <Discussions /> },
  { reads: ['getLinkedWorkspaceWork'], says: 'Couldn’t load linked work', never: 'No linked work yet', shows: () => <Linked /> },
  { reads: ['getMcpServers'], says: 'Couldn’t load the servers', never: 'No servers available',
    shows: () => <McpServerPicker workspaceId="workspace" laneId="codex" selected={[]} disabled={false} onChange={noop} open /> },
  { reads: ['listWorkspaces'], says: 'Couldn’t load the repositories', never: 'No watched repositories',
    shows: () => <div ref={part => { part?.querySelector('button')?.click(); }}><RepositoryPicker selected="owner/repo" onSelect={noop} /></div> },
  { reads: ['itemStartOptions'], says: 'Couldn’t load the task settings', shows: () => <StartItemDialog itemRef="issue:1" title="An issue" onStart={noop} onCancel={noop} /> },
  { reads: ['getModelSettings'], says: 'Couldn’t load the agents', shows: () => <AgentAvailabilityProvider><FlowView preview={preview} workspaceId="workspace" upstreamLabel="owner/upstream" onStarted={noop} onCancel={noop} /></AgentAvailabilityProvider> },
  { reads: ['getModelSettings'], says: 'Couldn’t load the agents', never: 'No agent provider is available', shows: () => <Agents /> },
  { reads: ['getWorkspaceSettings'], says: 'Couldn’t load the commits target',
    shows: () => <CommitsTab workspace={workspaceFixture({ id: 'workspace' })} onSourceSelectionChange={noop} onOpenPullRequest={noop} onOpenSettings={noop} /> },
];

async function tellsAndTriesAgain({ reads, says, never, shows }: (typeof FIRST_READS)[number]): Promise<void> {
  const previous = window.bridge;
  let answer = Promise.withResolvers<never>(), asked = 0;
  const waiting = new Promise<never>(() => {}), ask = () => { asked++; return answer.promise; };
  Object.defineProperty(window, 'bridge', { configurable: true, value: new Proxy<Record<string, () => unknown>>(Object.fromEntries(reads.map(name => [name, ask])), {
    get: (bridge, name: string) => bridge[name] ?? (/^on[A-Z]/.test(name) ? () => noop : () => waiting),
  }) });
  const { root, dispose } = createFixtureRoot();
  const alert = () => document.querySelector('[role="alert"]')?.textContent;
  try {
    flushSync(() => root.render(shows()));
    await until(() => asked > 0, 'It is read');
    assert(alert() === undefined && (never === undefined || !document.body.textContent?.includes(never)), 'It says nothing before the answer');
    answer.reject(new Error('The backend is busy'));
    await until(() => alert()?.startsWith(`${says}The backend is busy`) === true, 'It says what could not be read');
    assert(never === undefined || !document.body.textContent?.includes(never), 'Nor after a failure');
    assert(document.querySelectorAll('[role="alert"]').length === 1, `And says it once: ${[...document.querySelectorAll('[role="alert"]')].map(each => each.textContent).join(' | ')}`);
    answer = Promise.withResolvers<never>();
    const first = asked, again = textButton('Try again');
    assert(getComputedStyle(again).color === getComputedStyle(document.body).color, `Try again is no warning itself: ${getComputedStyle(again).color}`);
    again.focus();
    again.click();
    await until(() => asked === first + 1 && again.getAttribute('aria-busy') === 'true', 'Try again reads it once more and waits in its place');
    again.click();
    answer.reject(new Error('It is still busy'));
    await until(() => again.getAttribute('aria-busy') === null && alert()?.includes('It is still busy') === true, 'And says why it failed again');
    await settle();
    assert(asked === first + 1 && document.activeElement === again, 'A second press meanwhile does nothing, and the keyboard stays on the button');
  }
  finally {
    dispose();
    Object.defineProperty(window, 'bridge', { configurable: true, value: previous });
  }
}

export const run = () => runScenarios(FIRST_READS.map(each => [`${each.says} and tries again`, () => tellsAndTriesAgain(each)]));
