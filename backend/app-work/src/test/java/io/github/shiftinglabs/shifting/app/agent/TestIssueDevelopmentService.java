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
package io.github.shiftinglabs.shifting.app.agent;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.agent.core.AgentConflictException;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskService;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskState;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentUnitOfWork;
import io.github.shiftinglabs.shifting.agent.core.store.QueuedInputStore;
import io.github.shiftinglabs.shifting.app.config.WriteVersion;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.app.service.epic.InMemoryEpicStore;
import io.github.shiftinglabs.shifting.app.workitem.GoalReferenceReader;
import io.github.shiftinglabs.shifting.app.workitem.InMemoryWorkItemStore;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.app.workspace.ManagedWorktreeService;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceIssueService;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.HostedIssueSource;
import io.github.shiftinglabs.shifting.core.domain.IssueEpic;
import io.github.shiftinglabs.shifting.core.domain.IssueTask;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueTask;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestIdentity;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.RepositoryIssue;
import io.github.shiftinglabs.shifting.core.domain.RepositoryIssuePage;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemEvent;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.IssueDevelopmentStore;
import io.github.shiftinglabs.shifting.core.store.JiraIssueTaskStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStepStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestTaskStore;
import io.github.shiftinglabs.shifting.core.store.RepositoryIssueStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.MockMakers;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestIssueDevelopmentService
{
    private static final Instant NOW = Instant.parse("2026-09-16T00:00:00Z");
    private static final RepoRef REPO = RepoRef.of("upstream", "repo");
    private static final HostedIssueSource SOURCE = new HostedIssueSource("github.com", 70, REPO.fullName(), 7,
            "https://github.com/upstream/repo/issues/7", "Fix selection", "Keep selection when switching tabs", NOW);
    private static final IssueSourceInput INPUT = new IssueSourceInput(70, 7, NOW, Optional.empty());
    private final IssueDevelopmentStore sources = mock(IssueDevelopmentStore.class);
    private final RepositoryIssueStore issues = mock(RepositoryIssueStore.class);
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final AgentTaskService tasks = mock(AgentTaskService.class);
    private final AgentTaskStore taskStore = mock(AgentTaskStore.class);
    private final AgentUnitOfWork unitOfWork = mock(AgentUnitOfWork.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final WorkspaceIssueService remote = mock(WorkspaceIssueService.class);
    private final AtomicReference<IssueTask> linked = new AtomicReference<>();
    private final AtomicReference<IssueEpic> epic = new AtomicReference<>();
    private final AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
    private final TaskId taskId = TaskId.random();
    private final InMemoryWorkItemStore store = new InMemoryWorkItemStore();
    private final WorkItemService workItems = mock(WorkItemService.class);
    private final JiraService jira = mock(JiraService.class);
    private final JiraIssueTaskStore tickets = mock(JiraIssueTaskStore.class);
    private final WriteVersion writes = new WriteVersion();
    private final PullRequestStore pullRequests = mock(PullRequestStore.class);
    private final WorkLinkStore links = mock(WorkLinkStore.class);
    private final TaskPullRequestOwnership ownership = new TaskPullRequestOwnership(workspaces, mock(PullRequestTaskStore.class), pullRequests,
            mock(ManagedWorktreeService.class, withSettings().mockMaker(MockMakers.INLINE)), taskStore, links, mock(HostingIdentityStore.class), turns,
            mock(QueuedInputStore.class), mock(PullRequestStepStore.class), Clock.fixed(NOW, ZoneOffset.UTC));
    private final IssueDevelopmentService service = new IssueDevelopmentService(sources, issues, workspaces, tasks, taskStore,
            unitOfWork, remote, Clock.fixed(NOW, ZoneOffset.UTC), turns, workItems, tickets, jira, writes, ownership);

    @BeforeEach
    void setUp()
    {
        Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(workspace.issueHost()).thenReturn("github.com");
        when(workspace.id()).thenReturn("workspace");
        when(workspaces.findHostingRepositoryId("workspace")).thenReturn(Optional.of(2L));
        when(workspace.monitoredRepository()).thenReturn(REPO);
        when(workspace.monitoredRepositoryId()).thenReturn(2L);
        when(workspaces.findById(anyString())).thenReturn(Optional.of(workspace));
        when(issues.find(any(), any(), eq(7))).thenReturn(Optional.of(new RepositoryIssue(70, 7, SOURCE.title(), SOURCE.body(), "alice", "", SOURCE.url(),
                ImmutableList.of(), ImmutableList.of("alice"), 0, NOW, NOW, Optional.empty())));
        when(sources.findEpic("github.com", 70)).thenAnswer(ignored -> Optional.ofNullable(epic.get()));
        when(sources.findTask("github.com", 70)).thenAnswer(ignored -> Optional.ofNullable(linked.get()));
        when(sources.findByTaskId(taskId.toString())).thenAnswer(ignored -> Optional.ofNullable(linked.get()));
        doAnswer(invocation -> {
            epic.set(invocation.getArgument(0));
            return null;
        }).when(sources).saveEpic(any());
        doAnswer(invocation -> {
            linked.set(invocation.getArgument(0));
            return null;
        }).when(sources).insertTask(any());
        when(unitOfWork.execute(any())).thenAnswer(invocation -> invocation.<Supplier<?>>getArgument(0).get());
        when(remote.source("workspace", 7, true)).thenReturn(SOURCE);
        when(task.id()).thenReturn(taskId);
        when(task.workspaceId()).thenReturn(Optional.of("workspace"));
        when(tasks.getInteractive("workspace", taskId)).thenReturn(task);
    }

    @Test
    void commentsOnlyOnTheAttachedIssueForThePublishedPullRequest()
    {
        String id = taskId.toString();
        linked.set(new IssueTask(id, "workspace", SOURCE, Optional.empty(), NOW));
        PullRequestIdentity pull = publication(Optional.of(SOURCE), Optional.empty(), true);
        service.pullRequestPublished(id, pull);
        service.pullRequestEnded("workspace", "work", "upstream/repo#9", pull.url(), false);
        service.pullRequestEnded("workspace", "work", "upstream/repo#8", pull.url(), true);
        linked.set(null);
        service.pullRequestEnded("workspace", "work", "upstream/repo#8", pull.url(), false);
        verify(remote).comment("workspace", 7, "Pull request published: " + pull.url());
        verify(remote).comment("workspace", 7, "Pull request merged: " + pull.url());
        verify(remote, never()).comment("workspace", 7, "Pull request closed without merging: " + pull.url());
        verifyNoInteractions(jira);
    }

    @Test
    void optingOutOfJiraPublicationStillAllowsOneClosureComment()
    {
        PullRequestIdentity pull = onATicket();
        service.pullRequestPublished(taskId.toString(), pull);
        verifyNoInteractions(jira);
        service.pullRequestEnded("workspace", "work", "upstream/repo#8", pull.url(), false);
        service.pullRequestEnded("workspace", "work", "upstream/repo#8", pull.url(), false);
        verify(jira).comment(eq("site"), eq("cloud"), eq("1"), eq("Pull request closed without merging: " + pull.url()), any(), anyString(), eq(Optional.empty()));
    }

    @Test
    void aMergeCommentThatWasNotPostedGoesOutAgainOnlyOnAClickAndNotToALimitedSite()
    {
        String id = taskId.toString();
        PullRequestIdentity pull = onATicket();
        String operation = WorkItemService.update(id, "merged", pull.url());
        doThrow(new IllegalArgumentException("Your settings keep this site out of owner/repo")).doNothing().when(jira).requireAllowed("workspace", "cloud");
        assertThatThrownBy(() -> service.pullRequestEnded("workspace", "work", "upstream/repo#8", pull.url(), true)).hasMessageContaining("keep this site out");
        assertThat(history()).last().extracting(WorkItemEvent::operationId, WorkItemEvent::detail)
                .containsExactly(operation + WorkItemService.NOT_POSTED, "The update was not posted: Your settings keep this site out of owner/repo");
        service.pullRequestEnded("workspace", "work", "upstream/repo#8", pull.url(), true);
        verify(jira, never()).comment(any(), any(), any(), any(), any(), any(), any());

        service.commentAgain("workspace", "work", id, pull.url(), true);
        verify(jira).comment(eq("site"), eq("cloud"), eq("1"), eq("Pull request merged: " + pull.url()), any(), anyString(), eq(Optional.empty()));
        assertThat(history()).last().extracting(WorkItemEvent::operationId).isEqualTo(operation + WorkItemService.POSTED);
        service.commentAgain("workspace", "work", id, pull.url(), true);
        verify(jira).comment(any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void aLostAnswerIsNoRefusalAndEachTryHasAnIdThatJiraTakes()
    {
        String id = taskId.toString();
        PullRequestIdentity pull = onATicket();
        String operation = WorkItemService.update(id, "closed without merging", pull.url());
        when(jira.comment(any(), any(), any(), any(), any(), any(), any())).thenThrow(new IllegalStateException("Connection reset"))
                .thenThrow(new ResponseStatusException(HttpStatus.FORBIDDEN, "Your Jira account cannot comment here"));
        assertThatThrownBy(() -> service.pullRequestEnded("workspace", "work", "upstream/repo#8", pull.url(), false)).hasMessage("Connection reset");
        assertThat(history()).last().satisfies(lost -> {
            assertThat(lost.operationId()).isEqualTo(operation + WorkItemService.UNCONFIRMED);
            assertThat(lost.detail()).startsWith("Could not confirm the update.");
        });

        assertThatThrownBy(() -> service.commentAgain("workspace", "work", id, pull.url(), false)).hasMessageContaining("cannot comment here");
        assertThat(history()).last().satisfies(refused -> {
            assertThat(refused.operationId()).startsWith(operation).endsWith(WorkItemService.NOT_POSTED);
            assertThat(refused.detail()).isEqualTo("The update was not posted: Your Jira account cannot comment here");
        });
        ArgumentCaptor<String> tries = ArgumentCaptor.captor();
        verify(jira, times(2)).comment(eq("site"), eq("cloud"), eq("1"), eq("Pull request closed without merging: " + pull.url()), any(), tries.capture(), any());
        assertThat(tries.getAllValues()).doesNotHaveDuplicates().allMatch(operationId -> operationId.matches("[A-Za-z0-9_-]{16,128}"));
    }

    @Test
    void aCommentThatTheUserFoundIsPosted()
    {
        String id = taskId.toString();
        PullRequestIdentity pull = onATicket();
        when(jira.comment(any(), any(), any(), any(), any(), any(), any())).thenThrow(new IllegalStateException("Connection reset"));
        assertThatThrownBy(() -> service.pullRequestEnded("workspace", "work", "upstream/repo#8", pull.url(), true)).hasMessage("Connection reset");
        service.commentFound("workspace", "work", id, pull.url(), true);
        assertThat(history()).last().extracting(WorkItemEvent::operationId, WorkItemEvent::detail)
                .containsExactly(WorkItemService.update(id, "merged", pull.url()) + WorkItemService.POSTED, "Posted an update. Pull request merged: " + pull.url());
    }

    /** A task whose start chose a comment for the end of its pull request on a Jira ticket. */
    private PullRequestIdentity onATicket()
    {
        JiraIssueSource ticket = new JiraIssueSource("site", "cloud", "1", "DEMO-1", "https://example.net/browse/DEMO-1", "Filters", "", NOW);
        when(tickets.findBySource("cloud", "1")).thenReturn(Optional.of(new JiraIssueTask(taskId.toString(), "workspace", ticket, "Implement", NOW)));
        return publication(Optional.empty(), Optional.of(ticket), false);
    }

    private PullRequestIdentity publication(Optional<HostedIssueSource> issue, Optional<JiraIssueSource> ticket, boolean publish)
    {
        String id = taskId.toString();
        PullRequestIdentity pull = new PullRequestIdentity(PullRequestRef.of("upstream", "repo", 8), "https://github.com/upstream/repo/pull/8",
                REPO, "feature", "head", REPO, "main", "base", PullRequestIdentity.State.OPEN, true, "author");
        WorkItemLink attempt = new WorkItemLink(WorkItemLink.taskIdentity(id), new GoalItem(GoalItemKind.TASK, id, "Task", "Filters", NOW),
                issue, ticket, Optional.of(new WorkItemLink.PullRequestUpdates(publish, true)));
        store.insert(new WorkItem("work", "workspace", "Filters", WorkItem.Kind.DEVELOP, "", WorkItem.CompletionRule.MERGED_DELIVERY, WorkItem.State.WORKING, 0,
                ImmutableList.of(attempt), ImmutableList.of(new WorkItemEvent(WorkItemService.publication(id, "upstream/repo#8"), "", "LINKED", "Published", NOW)), NOW, NOW,
                WorkItem.Priority.NORMAL, ImmutableList.of(), Optional.empty(), 0, ImmutableList.of(), Optional.empty()));
        when(workItems.forTask(id)).thenAnswer(_ -> store.find("work"));
        when(workItems.publishedPullRequest(id, pull)).thenReturn(Optional.of(attempt));
        // What is said once, and what became of it, is the work's to know.
        WorkItemService real = new WorkItemService(store, workspaces, mock(GoalReferenceReader.class), mock(EpicSources.class), new InMemoryEpicStore(), taskStore, unitOfWork,
                Clock.fixed(NOW, ZoneOffset.UTC));
        when(workItems.requireItem("workspace", "work")).thenAnswer(_ -> real.requireItem("workspace", "work"));
        when(workItems.sayOnce(any(), any(), any(), any(), any(), any())).thenAnswer(call ->
                real.sayOnce(call.getArgument(0), call.getArgument(1), call.getArgument(2), call.getArgument(3), call.getArgument(4), call.getArgument(5)));
        doAnswer(call -> {
            real.receipt(call.getArgument(0), call.getArgument(1), call.getArgument(2), call.getArgument(3));
            return null;
        }).when(workItems).receipt(any(), any(), any(), any());
        return pull;
    }

    /** What the work remembers. */
    private List<WorkItemEvent> history()
    {
        return store.find("work").orElseThrow().history();
    }

    @Test
    void observedSourceVersionRejectsMetadataChangesBeforeTaskPreparation()
    {
        when(remote.source("workspace", 7, true)).thenReturn(new HostedIssueSource(SOURCE.host(), SOURCE.issueId(), SOURCE.repo(), SOURCE.number(), SOURCE.url(),
                SOURCE.title(), SOURCE.body(), NOW.plusSeconds(1)));
        assertThatThrownBy(() -> service.start("workspace", taskId, INPUT, "Implement", accepted -> {
            throw new AssertionError("Changed source reached preparation");
        }, true)).hasMessageContaining("changed");
        verify(issues).updateContent(2L, 7, SOURCE.title(), SOURCE.body(), NOW.plusSeconds(1));
        verify(taskStore, never()).insert(any());
    }

    @Test
    void markingAnEpicChangesOnlyItsLocalClassificationAndUnmarkingRemovesItsEpicView()
    {
        assertThat(service.setEpic("workspace", 7, true).isEpic()).isTrue();
        verifyNoInteractions(workItems);
        assertThat(service.setEpic("workspace", 7, false).isEpic()).isFalse();
        verify(workItems).releaseEpic("workspace", "ISSUE:github.com:70");
        verifyNoInteractions(remote, tasks, taskStore);
    }

    @Test
    void sourceProvenanceUsesOldestRootTurnAndNeverInventsInstructions()
    {
        service.persistTask(task, SOURCE, "Use the existing selection model");
        AgentTurn first = mock(AgentTurn.class, withSettings().mockMaker(MockMakers.INLINE));
        AgentTurn followup = mock(AgentTurn.class, withSettings().mockMaker(MockMakers.INLINE));
        TurnId firstId = TurnId.random();
        when(first.id()).thenReturn(firstId);
        when(turns.list(taskId)).thenReturn(ImmutableList.of(first, followup));
        IssueDevelopmentService.Source<HostedIssueSource> source = service.source(taskId.toString()).orElseThrow();
        assertThat(source.initialTurnId()).contains(firstId.toString());
        assertThat(source.instructions()).isEqualTo("Use the existing selection model");
        linked.set(new IssueTask(taskId.toString(), "workspace", SOURCE, Optional.empty(), NOW));
        assertThat(service.source(taskId.toString()).orElseThrow().instructions()).isEmpty();
    }

    @Test
    void issueCreationCannotReuseAnUnrelatedTaskOrDropItsSourceOnRetry()
    {
        when(taskStore.find(taskId)).thenReturn(Optional.of(task));
        assertThatThrownBy(() -> service.start("workspace", taskId, INPUT, "Implement", ignored -> task, false))
                .isInstanceOf(AgentConflictException.class).hasMessageContaining("without this issue source");
        service.persistTask(task, SOURCE, "Implement");
        assertThatThrownBy(() -> service.requireAttachedSources(taskId, Optional.empty(), Optional.empty())).isInstanceOf(AgentConflictException.class);
    }

    @Test
    void epicRefusesStartBeforeRemoteReadOrTaskCreation()
    {
        service.setEpic("other-workspace", 7, true);
        assertThatThrownBy(() -> service.start("workspace", taskId, INPUT, "Implement", ignored -> {
            throw new AssertionError("must not create");
        }, false)).isInstanceOf(AgentConflictException.class).hasMessageContaining("Epic");
        verifyNoInteractions(remote, taskStore, tasks);
        verify(remote, never()).source(anyString(), anyInt(), anyBoolean());
    }

    @Test
    void changedDescriptionRefreshesCacheAndRequiresAcceptanceBeforeCreation()
    {
        HostedIssueSource changed = new HostedIssueSource("github.com", 70, REPO.fullName(), 7, SOURCE.url(), SOURCE.title(), "New scope", NOW.plusSeconds(1));
        when(remote.source("workspace", 7, true)).thenReturn(changed);
        assertThatThrownBy(() -> service.start("workspace", taskId, INPUT, "Implement", ignored -> {
            throw new AssertionError("must not create");
        }, false)).isInstanceOf(AgentConflictException.class).hasMessageStartingWith("Issue changed.");
        verify(issues).updateContent(2, 7, changed.title(), changed.body(), changed.updatedAt());
        verifyNoInteractions(taskStore);
    }

    @Test
    void commentOnlyUpdateAcceptsFreshSnapshotAndSuppliesSourceContext()
    {
        HostedIssueSource comment = new HostedIssueSource("github.com", 70, REPO.fullName(), 7, SOURCE.url(), SOURCE.title(), SOURCE.body(), NOW.plusSeconds(1));
        when(remote.source("workspace", 7, true)).thenReturn(comment);
        assertThat(service.start("workspace", taskId, INPUT, "Please add regression coverage", source -> {
            service.persistTask(task, source, "Please add regression coverage");
            return task;
        }, false)).isSameAs(task);
        assertThat(linked.get().source()).isEqualTo(comment);
        assertThat(linked.get().instructions()).contains("Please add regression coverage");
        verify(taskStore).insert(task);
    }

    @Test
    void commentOnlyUpdateDoesNotInvalidateRetryAfterProviderPreflightFailure()
    {
        HostedIssueSource comment = new HostedIssueSource("github.com", 70, REPO.fullName(), 7, SOURCE.url(), SOURCE.title(), SOURCE.body(), NOW.plusSeconds(1));
        when(remote.source("workspace", 7, true)).thenReturn(comment);
        assertThatThrownBy(() -> service.start("workspace", taskId, INPUT, "Implement", ignored -> {
            throw new IllegalStateException("provider not ready");
        }, false)).hasMessage("provider not ready");
        verify(issues, never()).updateContent(anyLong(), anyInt(), anyString(), anyString(), any());
        assertThat(service.start("workspace", taskId, INPUT, "Implement", ignored -> task, false)).isSameAs(task);
    }

    @Test
    void changedWorkspaceRepositoryRefusesPreparedTaskAndSourceWrite()
    {
        Workspace changed = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(changed.issueHost()).thenReturn("github.com");
        when(changed.monitoredRepository()).thenReturn(RepoRef.of("different", "upstream"));
        when(workspaces.findById("workspace")).thenReturn(Optional.of(changed));
        assertThatThrownBy(() -> service.persistTask(task, SOURCE, "Implement"))
                .isInstanceOf(AgentConflictException.class).hasMessageContaining("Workspace issue repository changed");
        verifyNoInteractions(taskStore);
        verify(sources, never()).insertTask(any());
    }

    @Test
    void duplicateAcrossWorkspacesReturnsExistingTaskWithoutNewAdmission()
    {
        service.persistTask(task, SOURCE, "Implement");
        assertThat(service.start("another-workspace", TaskId.random(), INPUT, "Different draft", ignored -> {
            throw new AssertionError("must reuse existing task");
        }, false)).isSameAs(task);
        verifyNoInteractions(remote);
        verify(tasks).getInteractive("workspace", taskId);
    }

    @Test
    void anotherAttemptReplacesOnlyAnEndedTaskAndTakesTheIssue()
    {
        service.persistTask(task, SOURCE, "Implement");
        TaskId next = TaskId.random();
        IssueSourceInput another = new IssueSourceInput(70, 7, NOW, Optional.of(taskId.toString()));
        assertThatThrownBy(() -> service.start("workspace", next, another, "Try again", ignored -> task, false))
                .isInstanceOf(AgentConflictException.class).hasMessageContaining("task is gone");
        when(taskStore.find(taskId)).thenReturn(Optional.of(task));
        when(task.state()).thenReturn(TaskState.OPEN);
        assertThatThrownBy(() -> service.start("workspace", next, another, "Try again", ignored -> {
            throw new AssertionError("an open task is still the attempt");
        }, false)).isInstanceOf(AgentConflictException.class).hasMessageContaining("has not ended");
        assertThat(service.start("workspace", next, INPUT, "Try again", ignored -> {
            throw new AssertionError("without Start another attempt the issue's task opens");
        }, false)).isSameAs(task);

        when(task.state()).thenReturn(TaskState.FAILED);
        assertThatThrownBy(() -> service.start("another-workspace", next, another, "Try again", ignored -> task, false))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("Task belongs to another workspace");
        AgentTask attempt = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        when(attempt.id()).thenReturn(next);
        when(attempt.workspaceId()).thenReturn(Optional.of("workspace"));
        assertThat(service.start("workspace", next, another, "Try again", accepted -> {
            service.persistTask(attempt, accepted, "Try again");
            return attempt;
        }, false)).isSameAs(attempt);
        verify(sources).retireTask(taskId.toString());
        assertThat(linked.get().taskId()).as("the new attempt is the issue's task").isEqualTo(next.toString());
    }

    @Test
    void aMergedPullRequestLetsTheNextTaskStartWhileTheOldOneIsStillOpen()
    {
        service.persistTask(task, SOURCE, "Implement");
        when(taskStore.find(taskId)).thenReturn(Optional.of(task));
        when(task.state()).thenReturn(TaskState.OPEN);
        when(links.from(WorkLink.task(taskId.toString()))).thenReturn(ImmutableList.of(new WorkLink(WorkLink.task(taskId.toString()), WorkLink.Kind.WORKS_ON,
                WorkLink.pullRequest(2, 40), "workspace", NOW, "upstream/repo#40", Optional.empty())));
        PullRequest pull = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(pull.state()).thenReturn("open");
        when(pull.updatedAt()).thenReturn(NOW);
        when(pullRequests.findByHostingRepository(2L, 40)).thenReturn(Optional.of(pull));
        assertThat(service.metadata("workspace", 70).developmentTask()).contains(new IssueDevelopmentService.TaskLink(taskId.toString(), "workspace", false));

        when(pull.state()).thenReturn("merged");
        assertThat(service.metadata("workspace", 70).developmentTask()).contains(new IssueDevelopmentService.TaskLink(taskId.toString(), "workspace", true));
        assertThat(service.metadata("another-workspace", 70).developmentTask()).as("another workspace cannot start in its place")
                .contains(new IssueDevelopmentService.TaskLink(taskId.toString(), "workspace", false));

        TaskId next = TaskId.random();
        AgentTask attempt = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        when(attempt.id()).thenReturn(next);
        when(attempt.workspaceId()).thenReturn(Optional.of("workspace"));
        IssueSourceInput another = new IssueSourceInput(70, 7, NOW, Optional.of(taskId.toString()));
        when(task.developmentContinuationUnfinished()).thenReturn(true);
        assertThatThrownBy(() -> service.start("workspace", next, another, "Try again", ignored -> attempt, false))
                .isInstanceOf(AgentConflictException.class).hasMessageContaining("has not ended");
        when(task.developmentContinuationUnfinished()).thenReturn(false);
        assertThat(service.start("workspace", next, another, "Try again", accepted -> {
            service.persistTask(attempt, accepted, "Try again");
            return attempt;
        }, false)).isSameAs(attempt);
        assertThat(linked.get().taskId()).isEqualTo(next.toString());
    }

    @Test
    void theListOfEndedTasksIsReadAgainOnceSomethingThatEndsOneIsWritten()
    {
        RepositoryIssue cached = issues.find(workspaces, workspaces.findById("workspace").orElseThrow(), 7).orElseThrow();
        when(issues.findPage(any(), any(), eq(0), eq(Integer.MAX_VALUE)))
                .thenReturn(new RepositoryIssuePage(2, REPO, ImmutableList.of(cached), 0, Integer.MAX_VALUE, 1, false, Optional.of(NOW)));
        IssueTask attempt = new IssueTask(taskId.toString(), "workspace", SOURCE, Optional.empty(), NOW);
        when(sources.findTasks("github.com", ImmutableList.of(70L))).thenReturn(ImmutableMap.of(70L, attempt));
        when(taskStore.find(taskId)).thenReturn(Optional.of(task));
        when(task.state()).thenReturn(TaskState.OPEN);
        assertThat(service.endedTasks("workspace")).isEmpty();

        when(task.state()).thenReturn(TaskState.COMPLETED);
        assertThat(service.endedTasks("workspace")).as("nothing was written").isEmpty();
        writes.written("agent_task");
        assertThat(service.endedTasks("workspace")).containsExactly(taskId.toString());
    }

    @Test
    void retryUsesAcceptedSourceAfterCacheEvictionAndRejectsChangedInstructions()
    {
        service.persistTask(task, SOURCE, "Implement");
        when(issues.find(any(), any(), eq(7))).thenReturn(Optional.empty());
        assertThat(service.start("workspace", taskId, INPUT, "Implement", accepted -> {
            assertThat(accepted).isEqualTo(SOURCE);
            return task;
        }, false)).isSameAs(task);
        assertThatThrownBy(() -> service.start("workspace", taskId, INPUT, "Changed", ignored -> task, false))
                .isInstanceOf(AgentConflictException.class).hasMessageContaining("request changed");
        verifyNoInteractions(remote);
        verify(issues, never()).find(anyLong(), anyInt());
    }

    @Test
    void attentionReturnsTheWholeCachedRepositoryWithoutCredentialsOrRemoteReads()
    {
        RepositoryIssue cached = issues.find(workspaces, workspaces.findById("workspace").orElseThrow(), 7).orElseThrow();
        RepositoryIssuePage page = new RepositoryIssuePage(2, REPO, ImmutableList.of(cached), 0, Integer.MAX_VALUE, 1, false, Optional.of(NOW));
        when(issues.findPage(any(), any(), eq(0), eq(Integer.MAX_VALUE))).thenReturn(page);
        assertThat(service.attention("workspace")).isSameAs(page);
        verifyNoInteractions(remote);
    }

    @Test
    void openIssuesLeaveOutTheirTextAndAreReadAgainOnlyAfterAWrite()
    {
        RepositoryIssue cached = issues.find(workspaces, workspaces.findById("workspace").orElseThrow(), 7).orElseThrow();
        RepositoryIssuePage page = new RepositoryIssuePage(2, REPO, ImmutableList.of(cached), 0, Integer.MAX_VALUE, 1, false, Optional.of(NOW));
        when(issues.findPage(any(), any(), eq(0), eq(Integer.MAX_VALUE))).thenReturn(page);
        assertThat(cached.body()).isNotEmpty();
        assertThat(service.attentionWithoutBodies("workspace").issues()).singleElement().satisfies(issue -> {
            assertThat(issue.title()).isEqualTo(cached.title());
            assertThat(issue.body()).isEmpty();
        });

        writes.written("agent_task");
        service.attentionWithoutBodies("workspace");
        verify(issues, times(1)).findPage(any(), any(), eq(0), eq(Integer.MAX_VALUE));

        when(issues.findPage(any(), any(), eq(0), eq(Integer.MAX_VALUE)))
                .thenReturn(new RepositoryIssuePage(2, REPO, ImmutableList.of(), 0, Integer.MAX_VALUE, 0, false, Optional.of(NOW)));
        writes.written("hosting_issue_rows");
        assertThat(service.attentionWithoutBodies("workspace").issues()).isEmpty();
    }

    @Test
    void concurrentStartsAcrossWorkspacesCreateOnce()
            throws Exception
    {
        AtomicInteger creations = new AtomicInteger();
        CountDownLatch creating = new CountDownLatch(1);
        CountDownLatch finish = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = executor.submit(() -> service.start("workspace", taskId, INPUT, "Implement", source -> {
                creations.incrementAndGet();
                creating.countDown();
                await(finish);
                service.persistTask(task, source, "Implement");
                return task;
            }, false));
            assertThat(creating.await(5, TimeUnit.SECONDS)).isTrue();
            var second = executor.submit(() -> service.start("another-workspace", TaskId.random(), INPUT, "Implement", ignored -> {
                creations.incrementAndGet();
                return task;
            }, false));
            finish.countDown();
            assertThat(first.get(5, TimeUnit.SECONDS)).isSameAs(task);
            assertThat(second.get(5, TimeUnit.SECONDS)).isSameAs(task);
        }
        assertThat(creations.get()).isEqualTo(1);
        verify(remote).source("workspace", 7, true);
    }

    @Test
    void epicUpdateAndStartShareCanonicalLock()
            throws Exception
    {
        CountDownLatch creating = new CountDownLatch(1);
        CountDownLatch finish = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = executor.submit(() -> service.start("workspace", taskId, INPUT, "Implement", source -> {
                creating.countDown();
                await(finish);
                assertThat(epic.get()).isNull();
                service.persistTask(task, source, "Implement");
                return task;
            }, false));
            assertThat(creating.await(5, TimeUnit.SECONDS)).isTrue();
            var mark = executor.submit(() -> service.setEpic("another-workspace", 7, true));
            finish.countDown();
            first.get(5, TimeUnit.SECONDS);
            assertThat(mark.get(5, TimeUnit.SECONDS).isEpic()).isTrue();
        }
        assertThat(service.start("workspace", taskId, INPUT, "Implement", ignored -> {
            throw new AssertionError("Epic must not admit a new turn");
        }, false)).isSameAs(task);
    }

    private static void await(CountDownLatch latch)
    {
        try {
            if (!latch.await(5, TimeUnit.SECONDS)) {
                throw new AssertionError("Timed out waiting for test operation");
            }
        }
        catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssertionError(e);
        }
    }
}
