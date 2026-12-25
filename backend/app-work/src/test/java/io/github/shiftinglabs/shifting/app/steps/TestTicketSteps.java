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
package io.github.shiftinglabs.shifting.app.steps;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agent.IssueDevelopmentService;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.steps.TicketSteps.EndComment;
import io.github.shiftinglabs.shifting.app.steps.TicketSteps.Ticket;
import io.github.shiftinglabs.shifting.app.workitem.GoalItemState;
import io.github.shiftinglabs.shifting.app.workitem.GoalItemView;
import io.github.shiftinglabs.shifting.app.workitem.GoalReferenceReader;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemClosing;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemView;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.CloseRule;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemEvent;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestTicketSteps
{
    private static final Instant NOW = Instant.parse("2026-11-15T12:00:00Z");
    private static final TurnId TURN = TurnId.random();
    private static final String TASK = TaskId.random().toString();
    private static final String URL = "https://github.com/owner/repo/pull/40";
    private static final CloseRule DONE = new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true);

    private final WorkItemService work = mock(WorkItemService.class);
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final WorkOrigins origins = mock(WorkOrigins.class);
    private final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    private final JiraService jira = mock(JiraService.class);
    private final IssueDevelopmentService development = mock(IssueDevelopmentService.class);
    private final TicketSteps tickets = new TicketSteps(work, workspaces, origins, ownership, jira, development, Clock.fixed(NOW, ZoneOffset.UTC));
    private final WorkItemLink ticket = GoalReferenceReader.jiraLink(new JiraIssueSource("connection", "cloud", "7", "DEMO-7", "https://demo.example/browse/DEMO-7",
            "Uploads fail over 10 MB", "", NOW), NOW);
    private final WorkItem item = mock(WorkItem.class, withSettings().mockMaker(MockMakers.INLINE));

    @BeforeEach
    void setUp()
    {
        Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(workspace.monitoredRepository()).thenReturn(RepoRef.of("Owner", "Repo"));
        when(workspaces.findById("workspace")).thenReturn(Optional.of(workspace));
        when(ownership.makers("workspace", 40)).thenReturn(ImmutableSet.of(TASK));
        when(jira.cachedIssues()).thenReturn(ImmutableList.of());
    }

    @Test
    void theTicketOfTheWorkShowsItsRuleAndTheCommentThatItsStartChose()
    {
        delivers(ImmutableList.of());
        assertThat(tickets.list("workspace", 40)).singleElement().satisfies(shown -> {
            assertThat(shown.label()).isEqualTo("DEMO-7");
            assertThat(shown.status()).isEqualTo("In Progress");
            assertThat(shown.workItemId()).contains("w1");
            assertThat(shown.closing()).map(WorkItemClosing::detail).contains("Waiting on owner/repo#40.");
            assertThat(shown.waitsFor()).containsExactly("#41", "owner/docs#5");
            assertThat(shown.closedAt()).isEmpty();
            assertThat(shown.comment()).contains(new EndComment(TASK, State.PLANNED, Optional.empty()));
        });

        String operation = WorkItemService.update(TASK, "merged", URL);
        delivers(ImmutableList.of(event(operation, "Posting")));
        assertThat(comment()).isEqualTo(State.UNSURE);
        delivers(ImmutableList.of(event(operation, "Posting"), event(operation + WorkItemService.NOT_POSTED, "The update was not posted: Jira sign-in ended")));
        assertThat(comment()).isEqualTo(State.FAILED);
        assertThat(tickets.list("workspace", 40).getFirst().comment().orElseThrow().detail()).contains("The update was not posted: Jira sign-in ended");
        delivers(ImmutableList.of(event(operation, "Posting"), event(operation + WorkItemService.NOT_POSTED, "No"), event(operation + WorkItemService.POSTED, "Posted")));
        assertThat(comment()).isEqualTo(State.DONE);
        delivers(ImmutableList.of(event(WorkItemService.CLOSED + "DEMO-7", "Moved DEMO-7 to Done")));
        assertThat(tickets.list("workspace", 40).getFirst().closedAt()).contains(NOW);

        tickets.commentAgain("workspace", 40, "w1", TASK);
        verify(development).commentAgain("workspace", "w1", TASK, URL);
    }

    @Test
    void aTicketBehindAPageCanGetARuleAndThenWorkTakesIt()
    {
        when(work.forPullRequest("workspace", "owner/repo#40")).thenReturn(ImmutableList.of());
        when(work.forTask(TASK)).thenReturn(Optional.empty());
        String page = WorkLink.page("https://wiki.demo.example/upload-limits");
        when(origins.of(eq(WorkLink.task(TASK)), any())).thenReturn(ImmutableList.of(
                new WorkLink(WorkLink.task(TASK), WorkLink.Kind.CAME_FROM, page, "workspace", NOW, "Upload limits", Optional.empty()),
                new WorkLink(page, WorkLink.Kind.CAME_FROM, WorkLink.jira("cloud", "7"), "workspace", NOW, "DEMO-7 Uploads fail over 10 MB", Optional.empty())));
        JiraIssue issue = issue();
        when(jira.cachedIssues()).thenReturn(ImmutableList.of(issue));
        Ticket shown = tickets.list("workspace", 40).getFirst();
        assertThat(shown).extracting(Ticket::key, Ticket::label, Ticket::workItemId, Ticket::closing)
                .containsExactly("connection:cloud:7", "DEMO-7", Optional.empty(), Optional.empty());

        when(jira.issue("connection", "cloud", "7")).thenReturn(issue);
        tickets.set("workspace", 40, GoalItemKind.JIRA, shown.key(), 0, Optional.of(DONE));
        verify(work).closeWith("workspace", ticket, GoalItemKind.PULL_REQUEST, "owner/repo#40", DONE, Optional.empty());

        doThrow(new IllegalArgumentException("Your settings keep this site out of owner/repo")).when(jira).requireAllowed("workspace", "cloud");
        assertThatThrownBy(() -> tickets.set("workspace", 40, GoalItemKind.JIRA, shown.key(), 0, Optional.of(DONE))).hasMessageContaining("keep this site out");
        assertThatThrownBy(() -> tickets.set("workspace", 40, GoalItemKind.JIRA, "connection:cloud:8", 0, Optional.of(DONE))).hasMessageContaining("no such ticket");
    }

    @Test
    void takingARuleAwayNeedsNoSignInAndMakesNoWork()
    {
        delivers(ImmutableList.of());
        tickets.set("workspace", 40, GoalItemKind.JIRA, ticket.reference().key(), 3, Optional.empty());
        verify(work).setCloseRule("workspace", "w1", 3, Optional.empty());
        verify(work, never()).closeWith(anyString(), any(), any(), anyString(), any(), any());
        verify(jira, never()).requireAllowed(anyString(), anyString());
    }

    @Test
    void theAgentOfATaskSetsTheRuleByItsPullRequestOrByTheTaskBeforeThereIsOne()
    {
        AgentTask task = created(TaskId.valueOf(TASK), Optional.of("workspace"), true, "Read the limit", AgentLaneId.CODEX_CLI, RepositoryIdentity.valueOf("owner/repo"),
                Path.of("/tmp/task"), AgentPermissionPolicy.AUTO, NOW);
        when(ownership.linkedPullRequest(task)).thenReturn(Optional.empty());
        tickets.set(task, TURN, issue(), DONE);
        verify(work).closeWith("workspace", ticket, GoalItemKind.TASK, TASK, DONE, Optional.of(TURN.toString()));

        PullRequest pull = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(pull.number()).thenReturn(40);
        when(ownership.linkedPullRequest(task)).thenReturn(Optional.of(pull));
        tickets.set(task, TURN, issue(), DONE);
        verify(work).closeWith("workspace", ticket, GoalItemKind.PULL_REQUEST, "owner/repo#40", DONE, Optional.of(TURN.toString()));

        delivers(ImmutableList.of(event("turn:" + TURN + ":1", "Closes DEMO-7 by itself")));
        assertThat(tickets.ruledInTurns(task)).singleElement().satisfies(ruled -> {
            assertThat(ruled.turnId()).isEqualTo(TURN.toString());
            assertThat(ruled.ticket().label()).isEqualTo("DEMO-7");
        });
        WorkItemView ruled = tickets.ruled(task).getFirst();
        assertThat(tickets.ruled(task)).as("the work of both is one").hasSize(1);
        when(ruled.workspaceId()).thenReturn("workspace");
        tickets.drop(ruled);
        verify(work).setCloseRule("workspace", "w1", 3, Optional.empty());
    }

    @Test
    void aMergeSetsATicketOnlyToADoneStatus()
    {
        AgentTask task = created(TaskId.valueOf(TASK), Optional.of("workspace"), true, "Read the limit", AgentLaneId.CODEX_CLI, RepositoryIdentity.valueOf("owner/repo"),
                Path.of("/tmp/task"), AgentPermissionPolicy.AUTO, NOW);
        JiraIssue issue = issue();
        when(ownership.linkedPullRequest(task)).thenReturn(Optional.empty());
        when(jira.detail("connection", "cloud", "7", true)).thenReturn(JiraDtos.Detail.builder().issue(issue).transitions(ImmutableList.of(
                new JiraDtos.Transition("41", "Test", new JiraDtos.Status("4", "In QA", "indeterminate"), ImmutableList.of()),
                new JiraDtos.Transition("51", "Release", new JiraDtos.Status("5", "Released", "done"), ImmutableList.of()))).build());
        for (String status : ImmutableList.of("in qa", "In Progress")) {
            CloseRule rule = new CloseRule(CloseRule.Mode.AUTO, Optional.of(status), true);
            assertThatThrownBy(() -> tickets.set(task, TURN, issue, rule)).hasMessageContaining(status + " is not a done status");
        }
        verify(work, never()).closeWith(anyString(), any(), any(), anyString(), any(), any());
        CloseRule released = new CloseRule(CloseRule.Mode.AUTO, Optional.of("released"), true);
        tickets.set(task, TURN, issue, released);
        verify(work).closeWith("workspace", ticket, GoalItemKind.TASK, TASK, released, Optional.of(TURN.toString()));
    }

    private State comment()
    {
        return tickets.list("workspace", 40).getFirst().comment().orElseThrow().state();
    }

    private void delivers(ImmutableList<WorkItemEvent> since)
    {
        GoalItem pull = new GoalItem(GoalItemKind.PULL_REQUEST, "owner/repo#40", "#40", "Read the limit from the settings", NOW);
        WorkItemLink attempt = new WorkItemLink(WorkItemLink.taskIdentity(TASK), new GoalItem(GoalItemKind.TASK, TASK, "Task", "Read the limit", NOW), Optional.empty(),
                ticket.jiraSource(), Optional.of(new WorkItemLink.PullRequestUpdates(true, true)));
        ImmutableList<WorkItemEvent> history = ImmutableList.<WorkItemEvent>builder()
                .add(event(WorkItemService.publication(TASK, "owner/repo#40"), "Published")).addAll(since).build();
        when(item.id()).thenReturn("w1");
        when(item.workspaceId()).thenReturn("workspace");
        when(item.links()).thenReturn(ImmutableList.of(ticket, attempt, new WorkItemLink("PULL_REQUEST:github.com:owner/repo#40", pull)));
        when(item.history()).thenReturn(history);
        WorkItemView view = mock(WorkItemView.class, withSettings().mockMaker(MockMakers.INLINE));
        when(view.id()).thenReturn("w1");
        when(view.state()).thenReturn(WorkItem.State.WORKING);
        when(view.revision()).thenReturn(3L);
        when(view.closing()).thenReturn(Optional.of(new WorkItemClosing(DONE, "DEMO-7", WorkItemClosing.Stage.WAITING, "Waiting on owner/repo#40.", false)));
        when(view.links()).thenReturn(ImmutableList.of(view(ticket.reference(), "In Progress", "https://demo.example/browse/DEMO-7"), view(pull, "Open", URL),
                view(new GoalItem(GoalItemKind.PULL_REQUEST, "owner/repo#41", "#41", "Docs", NOW), "Open", URL),
                view(new GoalItem(GoalItemKind.PULL_REQUEST, "owner/docs#5", "#5", "Docs", NOW), "Open", URL)));
        when(work.forPullRequest("workspace", "owner/repo#40")).thenReturn(ImmutableList.of(view));
        when(work.forTask(TASK)).thenReturn(Optional.of(item));
        when(work.view(item)).thenReturn(view);
        when(work.requireItem("workspace", "w1")).thenReturn(item);
    }

    private static GoalItemView view(GoalItem item, String status, String url)
    {
        return new GoalItemView(item.kind(), item.key(), item.label(), item.title(), GoalItemState.WORKING, status, false, Optional.of(url), Optional.empty(), Optional.of(NOW),
                Optional.empty());
    }

    private static WorkItemEvent event(String operation, String detail)
    {
        return new WorkItemEvent(operation, "", "RECEIPT", detail, NOW);
    }

    private static JiraIssue issue()
    {
        JiraIssue issue = mock(JiraIssue.class, withSettings().mockMaker(MockMakers.INLINE));
        when(issue.connectionId()).thenReturn("connection");
        when(issue.cloudId()).thenReturn("cloud");
        when(issue.id()).thenReturn("7");
        when(issue.key()).thenReturn("DEMO-7");
        when(issue.url()).thenReturn("https://demo.example/browse/DEMO-7");
        when(issue.title()).thenReturn("Uploads fail over 10 MB");
        when(issue.body()).thenReturn("");
        when(issue.updatedAt()).thenReturn(NOW);
        when(issue.status()).thenReturn(new JiraDtos.Status("3", "In Progress", "indeterminate"));
        return issue;
    }
}
