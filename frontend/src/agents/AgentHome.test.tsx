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
import { useMemo } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { setCached } from '../dataCache';
import { ATTENTION_SEED, type AttentionItem } from '../home/attention';
import { reviewFixture, runningReviewFixture } from '../pulls/agent-review/fixtures/review';
import { pr } from '../pulls/fixtures/pullRequest';
import type { AgentTaskDto, PullRequestDto } from '../types';
import { useWorkspaceAttention } from '../workspaces/workspaceAttention';
import AgentHome from './AgentHome';
import AgentTasksView from './AgentTasksView';
import { useTaskAttention } from './attention';
import { parseAgentEventSequence } from './events';
import fixture from './fixtures/agent-events-v2.json';
import { createPreviewBridge, previewTask } from './fixtures/previewBridge';
import { initialAgentTaskState } from './model';
import { keepTaskPreview, TaskWindows } from './TaskCard';

/** Home as its workspace shows it: with the attention the workspace reads once for all its pages. */
function WorkspaceHome({ workspaceId }: { workspaceId: string }) {
  const taskAttention = useTaskAttention(useMemo(() => [{ id: workspaceId, name: '', repository: 'octo/app' }], [workspaceId]));
  const attention = useWorkspaceAttention(workspaceId, 'octo/app', taskAttention);
  return (
    <AgentHome workspaceId={workspaceId} repository="octo/app" taskAttention={taskAttention} attention={attention}
      bridge={createPreviewBridge(workspaceId)} onOpenTask={() => {}} onOpenReview={() => {}} onShowAll={() => {}} onStartIssue={() => {}} />
  );
}

function home(workspaceId: string): string {
  return renderToStaticMarkup(<WorkspaceHome workspaceId={workspaceId} />);
}

describe('agent home on a return visit', () => {
  it('paints the attention cards Home last read for this repository, ranked as its own reads will rank them', () => {
    const unread = home('workspace-attention');
    expect(unread).toContain('Loading what needs you…');
    expect(unread).not.toContain('Nothing needs you right now.');
    expect(unread).not.toContain('No pull requests to show right now.');

    setCached('workspace-attention:workspace-attention', { login: 'me', pullRequests: [
      pullRequest('octo/app', 7, 'Retry flaky upload'),
      pullRequest('octo/other', 8, 'Elsewhere'),
      // Only the login makes this one review work.
      { ...pullRequest('octo/app', 9, 'Reviewer named by login'), origin: 'OTHER', requestedReviewers: ['me'] },
    ] });
    setCached(ATTENTION_SEED.profile, { login: 'me' });
    setCached(ATTENTION_SEED.issues, [issue('workspace-attention', 3, 'Assigned in this workspace'), issue('workspace-other', 4, 'Assigned in another workspace')]);
    const seeded = home('workspace-attention');
    expect(seeded).toContain('Needs attention');
    expect(seeded).toContain('Retry flaky upload');
    expect(seeded).toContain('Reviewer named by login');
    expect(seeded).toContain('Assigned in this workspace');
    expect(seeded).toContain('Start task for #3');
    expect(seeded.match(/class="[^"]*\batn-row\b/g)).toHaveLength(3);
    expect(seeded).not.toContain('All issues');
    expect(seeded).not.toContain('All pull requests');
    expect(seeded).not.toContain('Elsewhere');
    expect(seeded).not.toContain('Assigned in another workspace');
  });

  it('always separates up to two own PRs from workspace attention, without acknowledge controls', () => {
    setCached(ATTENTION_SEED.profile, { login: 'me' });
    setCached('workspace-attention:workspace-own-prs', { login: 'me', pullRequests: [
      ...[1, 2, 3].map(number => ({ ...pullRequest('octo/app', number, `My change ${number}`), author: 'Me' })),
      pullRequest('octo/app', 4, 'Someone else needs review'),
      { ...pullRequest('octo/other', 5, 'My change elsewhere'), author: 'me' },
    ] });
    const markup = home('workspace-own-prs');
    const attention = markup.split('aria-label="Needs attention"')[1].split('</section>')[0];
    const mine = markup.split('aria-label="My PRs"')[1].split('</section>')[0];
    expect(attention).not.toContain('My change');
    expect(attention).toContain('Someone else needs review');
    expect(mine.match(/class="[^"]*\batn-row\b/g)).toHaveLength(2);
    expect(mine).not.toContain('Acknowledge');
    expect(mine).toContain('Snooze #1');
    expect(mine).toContain('Open #1');
    expect(mine).not.toContain('My change elsewhere');
    setCached('workspace-attention:workspace-own-prs', {login: 'me', pullRequests: []});
    expect(home('workspace-own-prs')).toContain('aria-label="My PRs"');
  });

  it('paints the last open tasks before the list read answers', () => {
    // How many there are is said once they were read.
    expect(home('workspace-tasks')).not.toContain('Open tasks · ');

    setCached('agent-tasks:workspace-tasks', [
      { ...previewTask('workspace-tasks', 'open-1'), title: 'Audit storage' },
      { ...previewTask('workspace-tasks', 'done-1'), title: 'Finished work', state: 'COMPLETED' },
    ]);
    const seeded = home('workspace-tasks');
    expect(seeded).toContain('Open tasks · 1');
    expect(seeded).toContain('aria-label="Open task: Audit storage"');
    expect(seeded).not.toContain('Finished work');
  });

  it('paints task rows with their pull request and their checkout\'s last known changes', () => {
    setCached('agent-tasks:workspace-rows', [
      { ...previewTask('workspace-rows', 'row-1'), title: 'Refactor nits', pullRequest: { number: 42, title: 'Clean up nits', state: 'open', draft: true } },
      { ...previewTask('workspace-rows', 'row-2'), title: 'Another nit' },
    ]);
    setCached('agent-task-changes:workspace-rows', { 'row-2': { uncommitted: false, commits: 2 } });
    const markup = renderToStaticMarkup(
      <AgentTasksView workspaceId="workspace-rows" bridge={createPreviewBridge('workspace-rows')} onOpenTask={() => {}} onOpenReview={() => {}} />);

    expect(markup).toMatch(/title="[^"]*Clean up nits"><span class="card-src is-pr(?: is-draft)?"><svg[^>]*>.*?<\/svg><\/span><span[^>]*>#42<\/span>/);
    expect(markup).toContain('2 commits');
  });

  it('puts running development and review cards first and keeps reviews needing the user visible', () => {
    const workspaceId = 'workspace-running';
    const idle: AgentTaskDto = { ...previewTask(workspaceId, 'idle'), title: 'Newer idle task', mutationClaim: null };
    const running = { ...idle, id: 'running', title: 'Older running task', updatedAt: '2026-08-01T00:00:00Z',
      mutationClaim: { kind: 'TURN', ownerId: 'turn', acquiredAt: '2026-08-01T00:00:00Z' } };
    setCached(`agent-tasks:${workspaceId}`, [
      idle, running, { ...idle, id: 'automation', title: 'Delivery running', developmentContinuationUnfinished: true },
      { ...running, id: 'archived', title: 'Archived task', archivedAt: '2026-08-02T00:00:00Z' },
    ]);
    const review = { ...runningReviewFixture(), workspaceId, pullRequest: { title: 'Running PR review', state: 'open', draft: false, htmlUrl: 'https://github.com/owner/repository/pull/3' } };
    setCached(`task-work:${workspaceId}`, {
      reviews: [
        reviewFixture({ id: 'finished', number: 1 }),
        { ...review, id: 'stopped', number: 2, followUpPaused: true, activeTurn: null, task: { ...review.task, mutationClaim: null } },
        { ...review, id: 'closed', number: 3, state: 'CLOSED' },
        { ...review, id: 'approval', number: 4, pendingApprovals: 1, pullRequest: { ...review.pullRequest, title: 'Approval review' } },
        review,
        // Between review assignments there may be no live turn, but the review still runs.
        { ...review, id: 'local', number: null, activeTurn: null, task: { ...review.task, mutationClaim: null } },
        { ...review, id: 'recovery', number: 5, activeTurn: null, task: { ...review.task, mutationClaim: 'RECOVERY' },
          pullRequest: { ...review.pullRequest, title: 'Recovery review' } },
      ],
      executions: [], runs: [], why: { review: null, cherry: null, ci: null },
    });

    const markup = home(workspaceId);
    expect(markup).toContain('Open tasks · 7');
    expect([...markup.matchAll(/aria-label="Open (?:task|review): ([^"]+)"/g)].map(match => match[1])).toEqual([
      'Older running task', 'Delivery running', '#30304 Running PR review', 'owner/repository · Local changes',
      'Newer idle task', '#4 Approval review', '#5 Recovery review',
    ]);
    expect(markup.match(/>Running<\/span>/g)).toHaveLength(4);
    expect(markup.match(/>Needs you<\/span>/g)).toHaveLength(2);
    expect(markup).toContain('Review · Codex');
    expect(markup).toContain('Approval needed');
    expect(markup).toContain('Could not be shown to have stopped');
    expect(markup).not.toContain('Rename task: #30304');
  });

  it('paints the last five refreshed task previews and lets older histories go', () => {
    const tasks = Array.from({ length: 6 }, (_, index) => previewTask('workspace-windows', `window-${index}`));
    const preview = (task: AgentTaskDto) => renderToStaticMarkup(
      <TaskWindows tasks={[task]} providers={[]} width={250} bridge={() => createPreviewBridge('workspace-windows')} onOpen={() => {}} />);
    expect(preview(tasks[0])).not.toContain('class="agt-turn');

    const events = parseAgentEventSequence(fixture.events);
    for (const index of [0, 1, 2, 3, 4, 0, 5]) keepTaskPreview({ ...initialAgentTaskState(), task: tasks[index], events });
    keepTaskPreview(initialAgentTaskState());
    expect(preview(tasks[1])).not.toContain('class="agt-turn');
    for (const index of [0, 2, 3, 4, 5]) expect(preview(tasks[index])).toContain('I found one authentication regression.');
  });
});

function pullRequest(repo: string, number: number, title: string): PullRequestDto {
  return pr({
    id: number, repo, number, title, author: 'alice', htmlUrl: `https://github.com/${repo}/pull/${number}`,
    createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-09-11T00:00:00Z', origin: 'REVIEW_REQUESTED',
    ciStatus: null, additions: 0, mergeable: null, mergeableState: null,
  });
}

function issue(workspaceId: string, number: number, title: string): AttentionItem {
  return {
    key: `octo/app#${number}`, type: 'issue', kind: 'assigned', repo: 'octo/app', number, title, author: 'alice', authorAvatarUrl: null,
    createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-09-11T00:00:00Z', labels: [], pr: null, body: '', commentCount: 0, workspaceId,
  };
}
