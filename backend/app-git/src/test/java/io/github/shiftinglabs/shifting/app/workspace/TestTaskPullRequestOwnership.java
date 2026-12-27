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
package io.github.shiftinglabs.shifting.app.workspace;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.QueuedAgentInput;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.WorktreeMutationClaim;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.core.store.QueuedInputStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickExecution;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickExecutionId;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickItem;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickItem.Disposition;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickItem.PullRequestRefView;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickLifecycle.Stage;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.PullRequestTask;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStepStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestTaskStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.net.URI;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.WORKS_ON;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestTaskPullRequestOwnership
{
    private static final Instant NOW = Instant.parse("2026-09-17T00:00:00Z");

    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final PullRequestTaskStore assignments = mock(PullRequestTaskStore.class);
    private final PullRequestStore pullRequests = mock(PullRequestStore.class);
    private final ManagedWorktreeService worktrees = mock(ManagedWorktreeService.class, withSettings().mockMaker(MockMakers.INLINE));
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final HostingIdentityStore identities = mock(HostingIdentityStore.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final QueuedInputStore queue = mock(QueuedInputStore.class);
    private final List<WorkLink> saved = new ArrayList<>();
    private final PullRequestStepStore steps = mock(PullRequestStepStore.class);
    private final TaskPullRequestOwnership ownership = new TaskPullRequestOwnership(workspaces, assignments, pullRequests, worktrees, tasks, new WorkLinkStore()
    {
        @Override
        public void save(WorkLink link)
        {
            saved.add(link);
        }

        @Override
        public void renew(WorkLink link)
        {
            throw new AssertionError("Nothing here comes true again");
        }

        @Override
        public List<WorkLink> from(String key)
        {
            return saved.stream().filter(link -> link.from().equals(key)).toList();
        }

        @Override
        public List<WorkLink> to(String key)
        {
            return saved.stream().filter(link -> link.to().equals(key)).toList();
        }
    }, identities, turns, queue, steps, Clock.fixed(NOW, ZoneOffset.UTC));
    private final TaskId taskId = TaskId.random();
    private final TaskWorktree worktree = new TaskWorktree(taskId, "workspace", new RepositoryIdentity("owner", "repo"), Path.of("/managed/worktrees", taskId.toString()),
            "shifting/task/" + taskId, "a".repeat(40));
    private final AgentTask task = created(taskId, true, "Task", TitleSource.USER, AgentLaneId.CODEX_CLI, worktree,
            AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), NOW);

    @BeforeEach
    void setUp()
    {
        Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(workspace.id()).thenReturn("workspace");
        when(workspace.monitoredRepository()).thenReturn(RepoRef.of("owner", "repo"));
        when(workspace.server()).thenReturn(HostingServer.GITHUB_COM);
        when(workspaces.findById("workspace")).thenReturn(Optional.of(workspace));
        when(workspaces.findHostingRepositoryId("workspace")).thenReturn(Optional.of(42L));
        when(worktrees.currentBranch(worktree)).thenReturn(Optional.of("renamed"));
    }

    @Test
    void tasksUseTheirRepositoryIdentityForAssignedAndBranchRequests()
    {
        PullRequest hosted = pullRequest(7, "open", PullRequest.Origin.AUTHORED);
        when(pullRequests.findByHostingHeadRef(42L, worktree.generatedBranch())).thenReturn(ImmutableList.of(hosted));
        assertThat(ownership.linkedPullRequest(task)).contains(hosted);
        when(assignments.findByTaskId(taskId.toString())).thenReturn(Optional.of(new PullRequestTask(taskId.toString(), "workspace", "owner/repo", 7, "context")));
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(hosted));
        assertThat(ownership.owns(task, "owner/repo", 7, true)).isTrue();
        verify(pullRequests, never()).findIdByRepoAndNumber("owner/repo", 7);
        verify(pullRequests, never()).findByHeadRef("owner/repo", worktree.generatedBranch());
    }

    @Test
    void theTaskOwnsItsAssignedPullRequestOpenOnlyWhenAsked()
    {
        when(assignments.findByTaskId(taskId.toString())).thenReturn(Optional.of(new PullRequestTask(taskId.toString(), "workspace", "owner/repo", 7, "context")));
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(pullRequest(7, "open", PullRequest.Origin.AUTHORED)));

        assertThat(ownership.owns(task, "Owner/Repo", 7, true)).isTrue();
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(pullRequest(7, "closed", PullRequest.Origin.AUTHORED)));
        assertThat(ownership.owns(task, "Owner/Repo", 7, true)).isFalse();
        assertThat(ownership.owns(task, "Owner/Repo", 7, false)).isTrue();
        assertThat(ownership.owns(task, "owner/repo", 8, false)).isFalse();
        assertThat(ownership.owns(task, "other/repo", 7, false)).isFalse();
    }

    @Test
    void theTaskOwnsAPullRequestFromItsGeneratedOrCurrentBranchOpenOnlyWhenAsked()
    {
        when(pullRequests.findByHostingHeadRef(42L, worktree.generatedBranch())).thenReturn(ImmutableList.of(pullRequest(7, "closed", PullRequest.Origin.OTHER)));
        when(pullRequests.findByHostingHeadRef(42L, "renamed")).thenReturn(ImmutableList.of(pullRequest(9, "open", PullRequest.Origin.AUTHORED),
                pullRequest(11, "open", PullRequest.Origin.OTHER)));

        assertThat(ownership.owns(task, "owner/repo", 7, false)).isTrue();
        assertThat(ownership.owns(task, "owner/repo", 7, true)).isFalse();
        assertThat(ownership.owns(task, "owner/repo", 9, true)).isTrue();
        assertThat(ownership.owns(task, "owner/repo", 10, false)).isFalse();
        // Another author's fork on the same common branch name is not the task's pull request.
        assertThat(ownership.owns(task, "owner/repo", 11, false)).isFalse();
        // A repository the workspace does not monitor never matches, whatever its branches.
        assertThat(ownership.owns(task, "other/repo", 7, false)).isFalse();
        verify(pullRequests, never()).findByHeadRef(anyString(), anyString());
    }

    @Test
    void theTaskPullRequestsAreTheAssignedOneElseItsBranchesNewestFirst()
    {
        when(pullRequests.findByHostingHeadRef(42L, worktree.generatedBranch())).thenReturn(ImmutableList.of(pullRequest(7, "closed", PullRequest.Origin.OTHER)));
        when(pullRequests.findByHostingHeadRef(42L, "renamed")).thenReturn(ImmutableList.of(pullRequest(9, "open", PullRequest.Origin.AUTHORED),
                pullRequest(11, "open", PullRequest.Origin.OTHER)));

        // Another author's pull request on the current branch is left out; the generated branch keeps any origin.
        assertThat(ownership.pullRequests(task)).extracting(PullRequest::number).containsExactly(9, 7);

        when(assignments.findByTaskId(taskId.toString())).thenReturn(Optional.of(new PullRequestTask(taskId.toString(), "workspace", "owner/repo", 3, "context")));
        when(pullRequests.findByHostingRepository(42L, 3)).thenReturn(Optional.of(pullRequest(3, "open", PullRequest.Origin.OTHER)));

        assertThat(ownership.pullRequests(task)).extracting(PullRequest::number).containsExactly(3);
    }

    @Test
    void aPullRequestKeepsEveryTaskThatWorkedOnItAfterRenamesAndRemovedWorktrees()
    {
        String assigned = TaskId.random().toString();
        String opened = TaskId.random().toString();
        PullRequest pull = pullRequest(7, "open", PullRequest.Origin.AUTHORED);
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(pull));
        when(assignments.findAll("workspace", 7)).thenReturn(ImmutableList.of(new PullRequestTask(assigned, "workspace", "owner/repo", 7, "context")));
        when(tasks.findIdsByGeneratedBranch("workspace", worktree.generatedBranch())).thenReturn(ImmutableSet.of(opened));
        ownership.found(task, ImmutableList.of(pull));

        assertThat(ownership.taskIds("workspace", 7)).containsExactlyInAnyOrder(taskId.toString(), assigned, opened);
        assertThat(ownership.taskIds("workspace", 8)).isEmpty();
        assertThat(saved).containsExactly(new WorkLink(WorkLink.task(taskId.toString()), WORKS_ON, WorkLink.pullRequest(42, 7), "workspace", NOW, "owner/repo#7 Task",
                Optional.of("https://github.com/owner/repo/pull/7")));
        // Nothing of the task's branches matches any more, and what a task acts on never comes from a saved link.
        assertThat(ownership.pullRequests(task)).isEmpty();
        assertThat(ownership.linkedPullRequest(task)).isEmpty();
        assertThat(ownership.workLinks(task)).containsExactlyElementsOf(saved);

        // The one it goes on with stands before what it worked on.
        PullRequest next = pullRequest(9, "open", PullRequest.Origin.AUTHORED);
        when(pullRequests.findByHostingHeadRef(42L, worktree.generatedBranch())).thenReturn(ImmutableList.of(next));
        when(pullRequests.findByHostingRepository(42L, 9)).thenReturn(Optional.of(next));
        assertThat(ownership.ownPullRequests(task)).extracting(PullRequest::number).containsExactly(9, 7);
    }

    @Test
    void aCopiedBranchNameMakesNobodysWorkOfAStrangersPullRequest()
    {
        String assigned = TaskId.random().toString();
        when(assignments.findAll("workspace", 7)).thenReturn(ImmutableList.of(new PullRequestTask(assigned, "workspace", "owner/repo", 7, "context")));
        when(tasks.findIdsByGeneratedBranch("workspace", worktree.generatedBranch())).thenReturn(ImmutableSet.of(taskId.toString()));
        PullRequest strangers = pullRequest(7, "closed", PullRequest.Origin.OTHER);
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(strangers));
        // A refresh saves it for the task all the same.
        ownership.found(task, ImmutableList.of(strangers));
        assertThat(ownership.taskIds("workspace", 7)).containsExactlyInAnyOrder(assigned, taskId.toString());
        assertThat(ownership.makers("workspace", 7)).containsExactly(assigned);
        // Whose this one is, nobody knows yet.
        saved.add(new WorkLink(WorkLink.task(taskId.toString()), WORKS_ON, WorkLink.pullRequest(42, 8), "workspace", NOW, "owner/repo#8 Task", Optional.empty()));
        assertThat(ownership.makers("workspace", 8)).isEmpty();

        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(pullRequest(7, "closed", PullRequest.Origin.AUTHORED)));
        assertThat(ownership.makers("workspace", 7)).containsExactlyInAnyOrder(assigned, taskId.toString());
    }

    @Test
    void anAssignmentCountsUnderTheRepositorysEarlierNameButNotUnderAnotherRepositorys()
    {
        String renamed = TaskId.random().toString();
        String upstream = TaskId.random().toString();
        when(assignments.findAll("workspace", 7)).thenReturn(ImmutableList.of(new PullRequestTask(renamed, "workspace", "owner/before", 7, "context"),
                new PullRequestTask(upstream, "workspace", "upstream/repo", 7, "context")));
        // The fork watched its upstream until it was unlinked; both have a pull request #7.
        unlinkedUpstream();

        assertThat(ownership.taskIds("workspace", 7)).containsExactly(renamed);
        assertThat(ownership.names("workspace", "Owner/Repo")).isTrue();
        assertThat(ownership.names("removed", "owner/repo")).isFalse();
    }

    @Test
    void aPullRequestTheCheckoutOnlyLooksAtIsNotTheTasksOwn()
    {
        Instant start = task.createdAt();
        ownership.found(task, ImmutableList.of(onBranch(5, "renamed", start.minusSeconds(60))));
        assertThat(saved).isEmpty();

        // Another task opened it.
        PullRequest theirs = onBranch(6, "renamed", start.plusSeconds(60));
        when(pullRequests.findByHostingRepository(42L, 6)).thenReturn(Optional.of(theirs));
        when(tasks.findIdsByGeneratedBranch("workspace", "renamed")).thenReturn(ImmutableSet.of(TaskId.random().toString()));
        ownership.found(task, ImmutableList.of(theirs));
        assertThat(saved).isEmpty();

        // The agent opened it on a branch it named itself, also again with the next refresh.
        PullRequest own = onBranch(8, "part-2", start.plusSeconds(60));
        ownership.found(task, ImmutableList.of(own));
        ownership.found(task, ImmutableList.of(own));
        assertThat(saved).extracting(WorkLink::to).containsOnly(WorkLink.pullRequest(42, 8));
    }

    @Test
    void aTaskStartedFromAPullRequestKeepsItAndTheOneItOpenedSince()
    {
        PullRequest assigned = onBranch(5, "someone-elses", task.createdAt().minusSeconds(60));
        when(assignments.findByTaskId(taskId.toString())).thenReturn(Optional.of(new PullRequestTask(taskId.toString(), "workspace", "owner/repo", 5, "context")));
        when(pullRequests.findByHostingRepository(42L, 5)).thenReturn(Optional.of(assigned));
        when(pullRequests.findByHostingHeadRef(42L, worktree.generatedBranch())).thenReturn(ImmutableList.of(pullRequest(9, "open", PullRequest.Origin.AUTHORED)));

        assertThat(ownership.workLinks(task)).extracting(WorkLink::to).containsExactly(WorkLink.pullRequest(42, 5), WorkLink.pullRequest(42, 9));
        assertThat(saved).isEmpty();
        ownership.found(task, ownership.pullRequests(task));

        assertThat(ownership.pullRequests(task)).containsExactly(assigned);
        assertThat(saved).extracting(WorkLink::to).containsExactly(WorkLink.pullRequest(42, 5), WorkLink.pullRequest(42, 9));
        assertThat(ownership.workLinks(task)).containsExactlyElementsOf(saved);
    }

    @Test
    void anAssignedPullRequestThatClosedWithoutAMergeGivesWayToTheNextOne()
    {
        PullRequest assigned = onBranch(5, "fix-limit", task.createdAt().plusSeconds(60));
        when(assignments.findByTaskId(taskId.toString())).thenReturn(Optional.of(new PullRequestTask(taskId.toString(), "workspace", "owner/repo", 5, "context")));
        when(pullRequests.findByHostingRepository(42L, 5)).thenReturn(Optional.of(assigned));
        PullRequest next = pullRequest(9, "open", PullRequest.Origin.AUTHORED);
        when(pullRequests.findByHostingHeadRef(42L, worktree.generatedBranch())).thenReturn(ImmutableList.of(next));
        assertThat(ownership.ownPullRequest(task)).contains(assigned);

        PullRequest closed = pullRequest(5, "closed", PullRequest.Origin.AUTHORED);
        when(pullRequests.findByHostingRepository(42L, 5)).thenReturn(Optional.of(closed));
        assertThat(ownership.ownPullRequest(task)).contains(next);
        when(pullRequests.findByHostingHeadRef(42L, worktree.generatedBranch())).thenReturn(ImmutableList.of());
        assertThat(ownership.ownPullRequest(task)).as("until there is another").contains(closed);
    }

    @Test
    void anOpenedPullRequestIsSavedBeforeShiftingHasReadIt()
    {
        ownership.opened(task, 7);

        assertThat(saved).containsExactly(new WorkLink(WorkLink.task(taskId.toString()), WORKS_ON, WorkLink.pullRequest(42, 7), "workspace", NOW, "owner/repo#7",
                Optional.of("https://github.com/owner/repo/pull/7")));
        assertThat(ownership.taskIds("workspace", 7)).containsExactly(taskId.toString());
    }

    @Test
    void aReplacementKeepsEveryTaskOfThePullRequestWhosePlaceItTook()
    {
        String maker = TaskId.random().toString();
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(pullRequest(7, "closed", PullRequest.Origin.AUTHORED)));
        when(tasks.findIdsByGeneratedBranch("workspace", worktree.generatedBranch())).thenReturn(ImmutableSet.of(maker));

        ownership.replaced(Optional.of(task), "workspace", 7, 9);

        assertThat(ownership.taskIds("workspace", 9)).containsExactlyInAnyOrder(taskId.toString(), maker);
        assertThat(ownership.taskIds("workspace", 7)).containsExactlyInAnyOrder(taskId.toString(), maker);
        assertThat(saved).filteredOn(link -> link.kind() == CAME_FROM).extracting(WorkLink::from, WorkLink::to, WorkLink::title)
                .containsExactly(tuple(WorkLink.pullRequest(42, 9), WorkLink.pullRequest(42, 7), "owner/repo#7 Task"));
        verify(steps).move(WorkLink.pullRequest(42, 7), WorkLink.pullRequest(42, 9));

        // The Assistant moves one that no task is at work on.
        ownership.replaced(Optional.empty(), "workspace", 9, 11);
        assertThat(ownership.taskIds("workspace", 11)).containsExactlyInAnyOrder(taskId.toString(), maker);
    }

    @Test
    void aBackportComesFromAPullRequestOfAnotherWorkspace()
    {
        when(workspaces.findHostingRepositoryId("fork")).thenReturn(Optional.of(50L));
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(pullRequest(7, "merged", PullRequest.Origin.AUTHORED)));

        ownership.cameFrom("fork", 19, "workspace", 7);

        // It goes when the fork is removed, not when its source is.
        assertThat(saved).containsExactly(new WorkLink(WorkLink.pullRequest(50, 19), CAME_FROM, WorkLink.pullRequest(42, 7), "fork", NOW, "owner/repo#7 Task",
                Optional.of("https://github.com/owner/repo/pull/7")));
        ownership.cameFrom("removed", 19, "workspace", 7);
        assertThat(saved).hasSize(1);
    }

    @Test
    void aNewTaskGoesOnFromThePullRequestThatItsBoxNames()
    {
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(pullRequest(7, "merged", PullRequest.Origin.AUTHORED)));

        ownership.cameFrom(taskId, "workspace", "Owner/Repo", 7);

        assertThat(saved).containsExactly(new WorkLink(WorkLink.task(taskId.toString()), CAME_FROM, WorkLink.pullRequest(42, 7), "workspace", NOW, "owner/repo#7 Task",
                Optional.of("https://github.com/owner/repo/pull/7")));
        // It is a new round: the pull request keeps the tasks that worked on it.
        assertThat(ownership.taskIds("workspace", 7)).isEmpty();
    }

    @Test
    void anyOtherNameInTheBoxIsLeftOut()
    {
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(pullRequest(7, "merged", PullRequest.Origin.AUTHORED)));

        for (String repo : ImmutableList.of("upstream/repo", "nobody/knows", "no path", "../..", "", "owner/repo#7")) {
            ownership.cameFrom(taskId, "workspace", repo, 7);
        }
        ownership.cameFrom(taskId, "workspace", null, 7);
        ownership.cameFrom(taskId, "workspace", "owner/repo", 8);
        ownership.cameFrom(taskId, "workspace", "owner/repo", 0);
        ownership.cameFrom(taskId, "removed", "owner/repo", 7);

        assertThat(saved).isEmpty();
    }

    @Test
    void onlyAnAssignedPullRequestOlderThanTheTaskIsWhatItStartedFrom()
    {
        when(assignments.findByTaskId(taskId.toString())).thenReturn(Optional.of(new PullRequestTask(taskId.toString(), "workspace", "owner/repo", 7, "context")));
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(pullRequest(7, "open", PullRequest.Origin.AUTHORED)));
        assertThat(ownership.startedFrom(task)).map(WorkLink::to).contains(WorkLink.pullRequest(42, 7));

        AgentTask older = created(taskId, true, "Task", TitleSource.USER, AgentLaneId.CODEX_CLI, worktree, AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO),
                NOW.minusSeconds(60));
        assertThat(ownership.startedFrom(older)).isEmpty();

        // The assignment is of the upstream that the workspace watched before.
        when(assignments.findByTaskId(taskId.toString())).thenReturn(Optional.of(new PullRequestTask(taskId.toString(), "workspace", "upstream/repo", 7, "context")));
        unlinkedUpstream();
        assertThat(ownership.startedFrom(task)).isEmpty();
    }

    @Test
    void aNewTaskCanComeFromAPullRequestOfAnotherWorkspace()
    {
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(pullRequest(7, "open", PullRequest.Origin.AUTHORED)));

        assertThat(ownership.origin(taskId, "other", "workspace", "owner/repo", 7)).get().extracting(WorkLink::from, WorkLink::to, WorkLink::workspaceId, WorkLink::title)
                .containsExactly(WorkLink.task(taskId.toString()), WorkLink.pullRequest(42, 7), "other", "owner/repo#7 Task");
    }

    @Test
    void whatACherryPickOpenedComesFromThePullRequestsThatItBringsOver()
    {
        unlinkedUpstream();
        CherryPickExecution execution = cherryPick("upstream").recordEmptySkipped("4".repeat(40), NOW).withLifecycle(lifecycle -> lifecycle.inStage(Stage.PUBLISH), NOW)
                .recordPush("origin", "pick", "c".repeat(40), NOW).recordPullRequest(40, "https://github.com/owner/repo/pull/40", NOW);
        when(pullRequests.findByHostingRepository(43L, 15)).thenReturn(Optional.of(pullRequest(15, "merged", PullRequest.Origin.OTHER)));

        ownership.broughtOver(execution);

        // Two commits of one, one that the user left out, one of which nothing was left, and one without a pull request.
        assertThat(saved).extracting(WorkLink::from, WorkLink::kind, WorkLink::to, WorkLink::title).containsExactly(
                tuple(WorkLink.pullRequest(42, 40), CAME_FROM, WorkLink.pullRequest(43, 12), "upstream/repo#12 PR #12"),
                tuple(WorkLink.pullRequest(42, 40), CAME_FROM, WorkLink.pullRequest(43, 15), "upstream/repo#15 Task"));

        // One that opened nothing yet, and one whose source nobody knows.
        saved.clear();
        ownership.broughtOver(cherryPick("upstream"));
        ownership.broughtOver(cherryPick("nobody").withLifecycle(lifecycle -> lifecycle.inStage(Stage.PUBLISH), NOW).recordPush("origin", "pick", "c".repeat(40), NOW)
                .recordPullRequest(40, "https://github.com/owner/repo/pull/40", NOW));
        assertThat(saved).isEmpty();
    }

    private static CherryPickExecution cherryPick(String source)
    {
        return CherryPickExecution.create(CherryPickExecutionId.random(), "key", new CherryPickExecution.Workspace("workspace", RepoRef.of("owner", "repo"),
                        RepoRef.of("owner", "repo"), "upstream", "origin", "main", "shifting-base", "pick", Path.of("/tmp/pick"), "codex", Optional.of(RepoRef.of(source, "repo")),
                        Optional.empty(), Optional.empty()), Optional.of(new CherryPickExecution.PullRequestDraft("Cherry-pick", "Body")),
                new CherryPickExecution.Range("a".repeat(40), "b".repeat(40), "c".repeat(40)),
                ImmutableList.of(picked(1, Optional.of(12), Disposition.TO_CHERRY_PICK), picked(2, Optional.of(12), Disposition.TO_CHERRY_PICK),
                        picked(3, Optional.of(13), Disposition.USER_SKIPPED), picked(4, Optional.of(14), Disposition.TO_CHERRY_PICK),
                        picked(5, Optional.empty(), Disposition.TO_CHERRY_PICK), picked(6, Optional.of(15), Disposition.TO_CHERRY_PICK)), true, NOW);
    }

    private static CherryPickItem picked(int position, Optional<Integer> number, Disposition disposition)
    {
        return CherryPickItem.planned(position, Integer.toString(position).repeat(40), "d".repeat(40), "Commit " + position,
                number.map(pull -> new PullRequestRefView(pull, "PR #" + pull, "https://github.com/upstream/repo/pull/" + pull)), disposition);
    }

    @Test
    void theLinkedPullRequestIsTheOneTheGeneratedBranchDeliveredEvenWhenANewerAuthoredOneIsOpen()
    {
        when(pullRequests.findByHostingHeadRef(42L, worktree.generatedBranch())).thenReturn(ImmutableList.of(pullRequest(10, "merged", PullRequest.Origin.OTHER)));
        when(pullRequests.findByHostingHeadRef(42L, "renamed")).thenReturn(ImmutableList.of(pullRequest(11, "open", PullRequest.Origin.AUTHORED)));

        // The tab lists #11 first, but the task links the pull request its generated branch delivered.
        assertThat(ownership.pullRequests(task)).extracting(PullRequest::number).containsExactly(11, 10);
        assertThat(ownership.linkedPullRequest(task)).map(PullRequest::number).contains(10);

        // With only a closed row on the generated branch nothing is linked.
        when(pullRequests.findByHostingHeadRef(42L, worktree.generatedBranch())).thenReturn(ImmutableList.of(pullRequest(10, "closed", PullRequest.Origin.OTHER)));
        assertThat(ownership.linkedPullRequest(task)).isEmpty();

        when(assignments.findByTaskId(taskId.toString())).thenReturn(Optional.of(new PullRequestTask(taskId.toString(), "workspace", "owner/repo", 3, "context")));
        when(pullRequests.findByHostingRepository(42L, 3)).thenReturn(Optional.of(pullRequest(3, "closed", PullRequest.Origin.OTHER)));
        assertThat(ownership.linkedPullRequest(task)).map(PullRequest::number).contains(3);
    }

    @Test
    void aStrangersPullRequestWithTheCopiedBranchNameNeverTakesThePlaceOfTheUsersOwn()
    {
        PullRequest copied = pullRequest(99, "open", PullRequest.Origin.OTHER);
        for (String state : ImmutableList.of("open", "merged")) {
            PullRequest own = pullRequest(12, state, PullRequest.Origin.AUTHORED);
            when(pullRequests.findByHostingHeadRef(42L, worktree.generatedBranch())).thenReturn(ImmutableList.of(own, copied));
            when(pullRequests.findByHostingHeadRefs(42L, ImmutableSet.of(worktree.generatedBranch()))).thenReturn(ImmutableList.of(own, copied));
            assertThat(ownership.linkedPullRequest(task)).contains(own);
            assertThat(ownership.linkedPullRequests("workspace", ImmutableList.of(task))).isEqualTo(ImmutableMap.of(taskId.toString(), own));
        }

        // Nor once the user closed their own.
        when(pullRequests.findByHostingHeadRef(42L, worktree.generatedBranch())).thenReturn(ImmutableList.of(pullRequest(12, "closed", PullRequest.Origin.AUTHORED), copied));
        assertThat(ownership.linkedPullRequest(task)).isEmpty();
    }

    @Test
    void whatIsPlannedForATasksOwnPullRequestGoesByTheOneThatTheUserOpenedForItsWork()
    {
        Instant start = task.createdAt();
        // Anybody can copy the name of its branch, and its checkout can be on another branch just for a look.
        PullRequest copied = pullRequest(7, "open", PullRequest.Origin.OTHER);
        when(pullRequests.findByHostingHeadRef(42L, worktree.generatedBranch())).thenReturn(ImmutableList.of(copied));
        when(pullRequests.findByHostingHeadRef(42L, "renamed")).thenReturn(ImmutableList.of(onBranch(5, "renamed", start.minusSeconds(60))));
        assertThat(ownership.linkedPullRequest(task)).contains(copied);
        assertThat(ownership.ownPullRequest(task)).isEmpty();

        PullRequest opened = onBranch(9, "renamed", start.plusSeconds(60));
        when(pullRequests.findByHostingHeadRef(42L, "renamed")).thenReturn(ImmutableList.of(opened));
        assertThat(ownership.ownPullRequest(task)).contains(opened);
        when(pullRequests.findByHostingRepository(42L, 9)).thenReturn(Optional.of(opened));
        when(tasks.findIdsByGeneratedBranch("workspace", "renamed")).thenReturn(ImmutableSet.of(TaskId.random().toString()));
        assertThat(ownership.ownPullRequest(task)).as("another task opened it").isEmpty();

        PullRequest generated = pullRequest(3, "merged", PullRequest.Origin.AUTHORED);
        when(pullRequests.findByHostingHeadRef(42L, worktree.generatedBranch())).thenReturn(ImmutableList.of(copied, generated));
        assertThat(ownership.ownPullRequest(task)).contains(generated);

        PullRequest assigned = pullRequest(2, "open", PullRequest.Origin.OTHER);
        when(assignments.findByTaskId(taskId.toString())).thenReturn(Optional.of(new PullRequestTask(taskId.toString(), "workspace", "owner/repo", 2, "context")));
        when(pullRequests.findByHostingRepository(42L, 2)).thenReturn(Optional.of(assigned));
        assertThat(ownership.ownPullRequest(task)).contains(assigned);
    }

    @Test
    void aTaskIsOverOnceItEndedOrEveryPullRequestItWorksOnDid()
    {
        assertThat(ownership.over(task)).as("nothing came of it yet").isFalse();
        assertThat(ownership.over(task.fail("Stopped", NOW, NOW.plusSeconds(60)))).isTrue();

        ownership.opened(task, 7);
        ownership.opened(task, 9);
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(pullRequest(7, "closed", PullRequest.Origin.AUTHORED)));
        assertThat(ownership.over(task)).as("#9 is not stored, so it may still be open").isFalse();
        when(pullRequests.findByHostingRepository(42L, 9)).thenReturn(Optional.of(pullRequest(9, "open", PullRequest.Origin.AUTHORED)));
        assertThat(ownership.over(task)).isFalse();
        when(pullRequests.findByHostingRepository(42L, 9)).thenReturn(Optional.of(pullRequest(9, "merged", PullRequest.Origin.AUTHORED)));
        assertThat(ownership.over(task)).isTrue();

        // The one it was started from counts like those it opened.
        when(assignments.findByTaskId(taskId.toString())).thenReturn(Optional.of(new PullRequestTask(taskId.toString(), "workspace", "owner/repo", 3, "context")));
        assertThat(ownership.over(task)).isFalse();
        when(pullRequests.findByHostingRepository(42L, 3)).thenReturn(Optional.of(pullRequest(3, "merged", PullRequest.Origin.OTHER)));
        assertThat(ownership.over(task)).isTrue();

        assertThat(ownership.over(taskId.toString())).as("the task is gone").isFalse();
        when(tasks.find(taskId)).thenReturn(Optional.of(task));
        assertThat(ownership.over(taskId.toString())).isTrue();
        verify(worktrees, never()).currentBranch(any());
    }

    @Test
    void aTaskIsNotOverWhileSomethingOfItRunsWaitsOrIsQueued()
    {
        ownership.opened(task, 7);
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(pullRequest(7, "merged", PullRequest.Origin.AUTHORED)));
        assertThat(ownership.over(task)).isTrue();

        assertThat(ownership.over(task.claimWorktreeMutation(WorktreeMutationClaim.localRun("run", NOW), NOW))).isFalse();
        assertThat(ownership.over(task.withDevelopmentContinuation(true, NOW))).isFalse();
        assertThat(ownership.over(task.withSettledDevelopmentContinuation(true, NOW))).as("its last change waits to be delivered").isFalse();
        AgentTurn turn = mock(AgentTurn.class, withSettings().mockMaker(MockMakers.INLINE));
        when(turns.findActive(taskId)).thenReturn(Optional.of(turn));
        assertThat(ownership.over(task)).isFalse();
        when(turns.findActive(taskId)).thenReturn(Optional.empty());
        QueuedAgentInput waiting = mock(QueuedAgentInput.class, withSettings().mockMaker(MockMakers.INLINE));
        when(queue.pending(taskId, 1)).thenReturn(ImmutableList.of(waiting));
        assertThat(ownership.over(task)).isFalse();
    }

    @Test
    void thePageOfATaskThatIsOverStillListsThePullRequestsOfABranchItsAgentRenamed()
    {
        ownership.opened(task, 7);
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(pullRequest(7, "open", PullRequest.Origin.AUTHORED)));
        assertThat(ownership.listed(task)).as("its worktree is on another branch for now").isEmpty();

        PullRequest merged = pullRequest(7, "merged", PullRequest.Origin.AUTHORED);
        when(pullRequests.findByHostingRepository(42L, 7)).thenReturn(Optional.of(merged));
        assertThat(ownership.listed(task)).containsExactly(merged);
        AgentTask cleaned = task.fail("Stopped", NOW, NOW.plusSeconds(60)).withWorktreeRemovedAt(NOW);
        assertThat(ownership.listed(cleaned)).containsExactly(merged);
        assertThat(ownership.pullRequests(cleaned)).as("nothing acts on a saved link").isEmpty();
    }

    @Test
    void taskListLinksAssignedPullRequestsAndFallsBackWhenAnAssignmentHasNoCachedRow()
    {
        TaskId otherId = TaskId.random();
        AgentTask other = created(otherId, Optional.of("workspace"), true, "Released task", AgentLaneId.CODEX_CLI, new RepositoryIdentity("owner", "repo"),
                Path.of("/managed/worktrees", otherId.toString()), AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), NOW);
        PullRequest closed = pullRequest(4, "closed", PullRequest.Origin.OTHER);
        PullRequest open = pullRequest(5, "open", PullRequest.Origin.OTHER);
        var page = ImmutableList.of(task, other);
        when(assignments.findAssigned("workspace", ImmutableSet.of(taskId.toString(), otherId.toString())))
                .thenReturn(ImmutableMap.of(taskId.toString(), PullRequestRef.of("owner", "repo", 3), otherId.toString(), PullRequestRef.of("owner", "before", 4)));
        when(pullRequests.findByHostingRepository(42L, ImmutableSet.of(3, 4))).thenReturn(ImmutableMap.of(4, closed));
        when(pullRequests.findByHostingHeadRefs(42L, ImmutableSet.of(worktree.generatedBranch()))).thenReturn(ImmutableList.of(closed, open));

        assertThat(ownership.linkedPullRequests("workspace", page)).isEqualTo(ImmutableMap.of(taskId.toString(), open, otherId.toString(), closed));
        PullRequest assigned = pullRequest(3, "merged", PullRequest.Origin.OTHER);
        when(pullRequests.findByHostingRepository(42L, ImmutableSet.of(3, 4))).thenReturn(ImmutableMap.of(3, assigned));
        assertThat(ownership.linkedPullRequests("workspace", page)).isEqualTo(ImmutableMap.of(taskId.toString(), assigned));
    }

    @Test
    void anAssignmentOfTheUnlinkedUpstreamIsNotTheForksPullRequestWithItsNumber()
    {
        // The task was started on upstream/repo#12, which merged. Its workspace has watched the fork since.
        unlinkedUpstream();
        when(assignments.findByTaskId(taskId.toString())).thenReturn(Optional.of(new PullRequestTask(taskId.toString(), "workspace", "upstream/repo", 12, "context")));
        WorkLink worked = new WorkLink(WorkLink.task(taskId.toString()), WORKS_ON, WorkLink.pullRequest(43, 12), "workspace", NOW, "upstream/repo#12 Task", Optional.empty());
        saved.add(worked);
        when(pullRequests.findByHostingRepository(43L, 12)).thenReturn(Optional.of(pullRequest(12, "merged", PullRequest.Origin.OTHER)));

        assertThat(ownership.over(task)).as("the fork has no #12").isTrue();
        PullRequest forks = onBranch(12, "someone-elses", NOW.minusSeconds(60));
        when(pullRequests.findByHostingRepository(42L, 12)).thenReturn(Optional.of(forks));
        when(pullRequests.findByHostingRepository(42L, ImmutableSet.of(12))).thenReturn(ImmutableMap.of(12, forks));
        when(assignments.findAssigned("workspace", ImmutableSet.of(taskId.toString()))).thenReturn(ImmutableMap.of(taskId.toString(), PullRequestRef.of("upstream", "repo", 12)));

        assertThat(ownership.over(task)).isTrue();
        assertThat(ownership.assignedPullRequests(task)).isEmpty();
        assertThat(ownership.linkedPullRequest(task)).isEmpty();
        assertThat(ownership.linkedPullRequests("workspace", ImmutableList.of(task))).isEmpty();
        assertThat(ownership.workLinks(task)).containsExactly(worked);
        ownership.found(task, ImmutableList.of(forks));
        assertThat(saved).containsExactly(worked);
    }

    @Test
    void theTaskStillOwnsItsAssignedPullRequestAfterTheRepositoryWasRenamed()
    {
        when(assignments.findByTaskId(taskId.toString())).thenReturn(Optional.of(new PullRequestTask(taskId.toString(), "workspace", "owner/before", 7, "context")));
        assertThat(ownership.owns(task, "owner/repo", 7, false)).isTrue();
        unlinkedUpstream();
        when(assignments.findByTaskId(taskId.toString())).thenReturn(Optional.of(new PullRequestTask(taskId.toString(), "workspace", "upstream/repo", 7, "context")));
        assertThat(ownership.owns(task, "owner/repo", 7, false)).isFalse();
    }

    @Test
    void theNextTaskTakesNoIdUnderWhichSomethingOfADeletedOneStayed()
    {
        String seed = "assigned-pr:workspace:owner/repo#12";
        TaskId first = ownership.startedId(seed, _ -> true);
        // A click that is repeated finds the task the first one began.
        assertThat(ownership.startedId(seed, _ -> true)).isEqualTo(first);
        when(tasks.find(first)).thenReturn(Optional.of(task));
        // One that no longer belongs to it goes on under its id.
        assertThat(ownership.startedId(seed, id -> !id.equals(first))).isNotEqualTo(first);
        saved.add(new WorkLink(WorkLink.task(first.toString()), WORKS_ON, WorkLink.pullRequest(42, 12), "workspace", NOW, "owner/repo#12 Raise the limit", Optional.empty()));
        assertThat(ownership.startedId(seed, _ -> true)).isEqualTo(first);

        when(tasks.find(first)).thenReturn(Optional.empty());
        TaskId second = ownership.startedId(seed, _ -> true);
        assertThat(second).isNotEqualTo(first);
        saved.add(new WorkLink(WorkLink.task(second.toString()), WORKS_ON, WorkLink.pullRequest(42, 12), "workspace", NOW, "owner/repo#12 Raise the limit", Optional.empty()));
        assertThat(ownership.startedId(seed, _ -> true)).isNotIn(first, second);
    }

    /** Shifting knows upstream/repo as another repository than the one that the workspace watches. */
    private void unlinkedUpstream()
    {
        when(identities.findRepositories(HostingServer.GITHUB_COM, "upstream/repo")).thenReturn(ImmutableList.of(new HostingRepository(43, 1, "43", "upstream/repo",
                URI.create("https://github.com/upstream/repo"), URI.create("https://github.com/upstream/repo.git"), Optional.empty(), Optional.empty())));
    }

    @Test
    void theNewestLivePullRequestIsTheOpenOneElseTheMergedOneAndNeverAClosedOne()
    {
        PullRequest merged = pullRequest(40, "merged", PullRequest.Origin.AUTHORED);
        PullRequest olderOpen = pullRequest(41, "open", PullRequest.Origin.AUTHORED);
        PullRequest open = pullRequest(43, "open", PullRequest.Origin.AUTHORED);
        PullRequest closed = pullRequest(44, "closed", PullRequest.Origin.AUTHORED);

        assertThat(TaskPullRequestOwnership.newestLive(ImmutableList.of(merged, olderOpen, open, closed))).contains(open);
        assertThat(TaskPullRequestOwnership.newestLive(ImmutableList.of(closed, merged))).contains(merged);
        assertThat(TaskPullRequestOwnership.newestLive(ImmutableList.of(closed))).isEmpty();
    }

    @Test
    void aTaskWithoutAWorktreeHasNoBranchPullRequests()
    {
        AgentTask released = created(taskId, Optional.of("workspace"), true, "Task", AgentLaneId.CODEX_CLI, new RepositoryIdentity("owner", "repo"),
                Path.of("/managed/worktrees", taskId.toString()), AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), NOW);

        assertThat(ownership.pullRequests(released)).isEmpty();
    }

    private PullRequest pullRequest(int number, String state, PullRequest.Origin origin)
    {
        return pullRequest(number, state, origin, worktree.generatedBranch(), NOW);
    }

    private static PullRequest onBranch(int number, String branch, Instant createdAt)
    {
        return pullRequest(number, "open", PullRequest.Origin.AUTHORED, branch, createdAt);
    }

    private static PullRequest pullRequest(int number, String state, PullRequest.Origin origin, String branch, Instant createdAt)
    {
        return new PullRequest(number, "owner/repo", number, "Task", "owner", "https://github.com/owner/repo/pull/" + number, createdAt, NOW, origin,
                ImmutableList.of(), ImmutableMap.of(), false, null, null, null, ImmutableList.of(), null, 1, 1, 0, state, null, null, null, null, NOW,
                branch, null, null, null, null);
    }
}
