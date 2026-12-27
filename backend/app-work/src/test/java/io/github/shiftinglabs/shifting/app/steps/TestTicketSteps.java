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
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentUnitOfWork;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agent.IssueDevelopmentService;
import io.github.shiftinglabs.shifting.app.items.PullRequestTickets;
import io.github.shiftinglabs.shifting.app.items.PullRequestTickets.News;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.service.epic.EpicNextWork;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.app.service.epic.InMemoryEpicStore;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestDetailRefreshed;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRefreshService;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestsRefreshed;
import io.github.shiftinglabs.shifting.app.steps.TicketSteps.EndComment;
import io.github.shiftinglabs.shifting.app.steps.TicketSteps.Ticket;
import io.github.shiftinglabs.shifting.app.utils.BackgroundWorker;
import io.github.shiftinglabs.shifting.app.workitem.GoalActivity;
import io.github.shiftinglabs.shifting.app.workitem.GoalDeliveries;
import io.github.shiftinglabs.shifting.app.workitem.GoalItemState;
import io.github.shiftinglabs.shifting.app.workitem.GoalItemView;
import io.github.shiftinglabs.shifting.app.workitem.GoalReferenceReader;
import io.github.shiftinglabs.shifting.app.workitem.InMemoryWorkItemStore;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemCloser;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemClosing;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemCommand;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService.InTurn;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemView;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceIssueService;
import io.github.shiftinglabs.shifting.core.domain.CloseRule;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.HostedIssueSource;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestIdentity;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink.PullRequestUpdates;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.MockMakers;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Consumer;
import java.util.function.Supplier;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.provider;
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
    private static final String KEY = "connection:cloud:7";
    private static final CloseRule DONE = new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true);
    private static final CloseRule WITHOUT_COMMENT = new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), false);

    private final InMemoryWorkItemStore store = new InMemoryWorkItemStore();
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final GoalReferenceReader references = mock(GoalReferenceReader.class);
    private final PullRequestTickets behind = mock(PullRequestTickets.class);
    private final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    private final JiraService jira = mock(JiraService.class);
    private final IssueDevelopmentService development = mock(IssueDevelopmentService.class);
    /** The work as each unit saved it. One inside another is a part of that. */
    private final List<WorkItem> saved = new ArrayList<>();
    private final AgentUnitOfWork unitOfWork = new AgentUnitOfWork()
    {
        private int depth;

        @Override
        public <T> T execute(Supplier<T> work)
        {
            depth++;
            try {
                return work.get();
            }
            finally {
                depth--;
                if (depth == 0) {
                    saved.addAll(store.list("workspace"));
                }
            }
        }
    };
    /** Each look at it is a moment later than the one before. */
    private final Clock clock = new Clock()
    {
        private Instant now = NOW;

        @Override
        public ZoneId getZone()
        {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone)
        {
            return this;
        }

        @Override
        public Instant instant()
        {
            now = now.plusMillis(1);
            return now;
        }
    };
    private final WorkItemService work = new WorkItemService(store, workspaces, references, mock(EpicSources.class), new InMemoryEpicStore(), mock(AgentTaskStore.class),
            unitOfWork, clock);
    private final WorkItemCloser closer = new WorkItemCloser(work, workspaces, jira, mock(WorkspaceIssueService.class), mock(HostingIdentityStore.class));
    private final TicketSteps tickets = new TicketSteps(work, closer, workspaces, behind, ownership, jira, development, unitOfWork, clock);
    private final PullRequestRefreshService refresh = mock(PullRequestRefreshService.class);
    private final GoalDeliveries deliveries = new GoalDeliveries(workspaces, provider(work), provider(refresh), mock(PullRequestStore.class), mock(PrDetailStore.class),
            provider(mock(EpicNextWork.class)), provider(closer), provider(development), new BackgroundWorker(Runnable::run, LoggerFactory.getLogger(TestTicketSteps.class)));
    private final WorkItemLink ticket = GoalReferenceReader.jiraLink(new JiraIssueSource("connection", "cloud", "7", "DEMO-7", "https://demo.example/browse/DEMO-7",
            "Uploads fail over 10 MB", "", NOW), NOW);
    private final AgentTask task = created(TaskId.valueOf(TASK), Optional.of("workspace"), true, "Read the limit", AgentLaneId.CODEX_CLI, RepositoryIdentity.valueOf("owner/repo"),
            Path.of("/tmp/task"), AgentPermissionPolicy.AUTO, NOW);
    private GoalItemState taskState = GoalItemState.IDLE;
    /** How the pull requests stand, by their keys; one that is not here is open. */
    private final Map<String, GoalItemState> pulls = new HashMap<>();
    /** When each of them ended, as its host has it. */
    private final Map<String, Instant> ends = new HashMap<>();

    @BeforeEach
    void setUp()
    {
        Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(workspace.id()).thenReturn("workspace");
        when(workspace.issueHost()).thenReturn("github.com");
        when(workspace.monitoredRepository()).thenReturn(RepoRef.of("Owner", "Repo"));
        when(workspaces.findById("workspace")).thenReturn(Optional.of(workspace));
        when(workspaces.findAll()).thenReturn(ImmutableList.of(workspace));
        when(ownership.makers("workspace", 40)).thenReturn(ImmutableSet.of(TASK));
        when(references.requireLink(eq("workspace"), any(), anyString())).thenAnswer(call -> link(call.getArgument(1), call.getArgument(2)));
        when(references.view(eq("workspace"), any())).thenAnswer(call -> view(call.getArgument(1)));
        JiraIssue issue = issue("In Progress");
        when(jira.cachedIssue("cloud", "7")).thenReturn(Optional.of(issue));
        JiraIssue moved = issue("Done");
        when(jira.canCloseWork(any(), any())).thenReturn(true);
        when(jira.closeWork(any(), any())).thenReturn(Optional.of(moved));
    }

    @Test
    void theTicketOfTheWorkShowsItsRuleAndTheCommentThatItsStartChose()
    {
        String id = started(Optional.of(WITHOUT_COMMENT));
        Ticket shown = only();
        assertThat(shown).extracting(Ticket::kind, Ticket::key, Ticket::label, Ticket::status).containsExactly(GoalItemKind.JIRA, KEY, "DEMO-7", "In Progress");
        assertThat(shown.workItemId()).contains(id);
        assertThat(shown.closing()).map(WorkItemClosing::detail).contains("Waiting on owner/repo#40.");
        assertThat(shown.waitsFor()).isEmpty();
        assertThat(shown.closedAt()).isEmpty();
        assertThat(shown.comment()).contains(new EndComment(TASK, State.PLANNED, Optional.empty()));
        assertThat(shown.says()).as("what the start chose is what goes out").isEqualTo("Pull request merged: " + URL);

        links(id, "owner/repo#41", "owner/docs#5");
        assertThat(only().waitsFor()).containsExactly("#41", "owner/docs#5");
        assertThat(only().says()).isEqualTo("Pull request merged: " + URL);
        tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, only().revision(), Optional.of(DONE));
        assertThat(only().says()).as("the rule tells of all of them, once the last one ends").isEqualTo("The work is done:\n- owner/repo#40 merged: " + URL
                + "\n- owner/repo#41 merged: https://github.com/owner/repo/pull/41\n- owner/docs#5 merged: https://github.com/owner/docs/pull/5");
    }

    @Test
    void whatIsSaidIsWhatGoesOut()
    {
        ownership();
        when(behind.newComments("workspace", 40)).thenReturn(ImmutableList.of(news()));
        String before = only().says();
        assertThat(before).as("already in the form that offers it").isEqualTo("The work is done:\n- owner/repo#40 merged: " + URL);
        tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, 0, Optional.of(DONE));
        Ticket ruled = only();
        assertThat(ruled.says()).isEqualTo(before);
        merges(40);
        verify(jira).comment(any(), any(), any(), eq(before), any(), anyString(), any());
        verify(jira).closeWork(any(), any());
        assertThat(only().closing()).map(WorkItemClosing::detail).contains("Set DEMO-7 to Done, with a comment");
        assertThat(only().closedAt()).hasValueSatisfying(at -> assertThat(at).isAfter(NOW));
    }

    @Test
    void theCommentIsFailedOnlyWhenItIsSurelyNotThere()
    {
        String id = started(Optional.empty());
        assertThatThrownBy(() -> tickets.commentAgain("workspace", 40, id, TASK)).as("nothing merged yet").hasMessage("This comment needs no other try");
        String operation = WorkItemService.update(TASK, "merged", URL);
        work.receipt("workspace", id, operation, "Posting an update.");
        assertThat(only().comment()).as("Shifting may have stopped after it went out").contains(new EndComment(TASK, State.UNSURE, Optional.empty()));
        work.receipt("workspace", id, operation + WorkItemService.NOT_POSTED, "The update was not posted: Jira sign-in ended");
        assertThat(only().comment()).contains(new EndComment(TASK, State.FAILED, Optional.of("The update was not posted: Jira sign-in ended")));
        assertThatThrownBy(() -> tickets.commentFound("workspace", 40, id, TASK)).hasMessage("Nobody has to look for this comment");

        tickets.commentAgain("workspace", 40, id, TASK);
        verify(development).commentAgain("workspace", id, TASK, URL, true);
        work.receipt("workspace", id, operation + "-2", "Posting an update.");
        assertThat(only().comment()).map(EndComment::state).as("the second try counts").contains(State.UNSURE);
        work.receipt("workspace", id, operation + "-2" + WorkItemService.UNCONFIRMED, "Could not confirm the update.");
        assertThat(only().comment()).contains(new EndComment(TASK, State.UNSURE, Optional.of("Could not confirm the update.")));

        tickets.commentFound("workspace", 40, id, TASK);
        verify(development).commentFound("workspace", id, TASK, URL, true);
        work.receipt("workspace", id, operation + WorkItemService.POSTED, "Posted");
        assertThat(only().comment()).contains(new EndComment(TASK, State.DONE, Optional.empty()));
    }

    @Test
    void aCommentThatFailedSaysWhatAnotherTryPostsAlsoBesideARuleThatTellsOfAll()
    {
        String id = started(Optional.of(DONE));
        links(id, "owner/repo#41");
        String all = "The work is done:\n- owner/repo#40 merged: " + URL + "\n- owner/repo#41 merged: https://github.com/owner/repo/pull/41";
        assertThat(only()).extracting(Ticket::says, Ticket::ruleSays).containsExactly(all, all);
        for (String end : ImmutableList.of(WorkItemService.NOT_POSTED, WorkItemService.UNCONFIRMED)) {
            work.receipt("workspace", id, WorkItemService.update(TASK, "merged", URL) + end, "The update was not posted: Jira sign-in ended");
            assertThat(only()).as(end).extracting(Ticket::says, Ticket::ruleSays).containsExactly("Pull request merged: " + URL, all);
        }
    }

    @Test
    void aPullRequestThatClosedHasTheCommentAboutThat()
    {
        String id = started(Optional.empty());
        pulls.put("owner/repo#40", GoalItemState.ENDED);
        assertThat(only().comment()).map(EndComment::state).contains(State.PLANNED);
        assertThat(only().says()).isEqualTo("Pull request closed without merging: " + URL);
        String operation = WorkItemService.update(TASK, "closed without merging", URL);
        work.receipt("workspace", id, operation, "Posting an update.");
        tickets.commentAgain("workspace", 40, id, TASK);
        verify(development).commentAgain("workspace", id, TASK, URL, false);
        work.receipt("workspace", id, operation + WorkItemService.POSTED, "Posted");
        assertThat(only().comment()).map(EndComment::state).contains(State.DONE);

        // Reopened, it can still merge, and that is another comment.
        pulls.remove("owner/repo#40");
        assertThat(only().comment()).map(EndComment::state).contains(State.PLANNED);
        assertThat(only().says()).isEqualTo("Pull request merged: " + URL);
    }

    @Test
    void takingTheRuleAwayTakesTheCommentOfTheStartAlong()
    {
        String id = started(Optional.of(DONE));
        saved.clear();
        tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, only().revision(), Optional.empty());
        assertThat(saved).as("never one without the other").allMatch(item -> item.closeRule().isEmpty()
                && item.links().stream().noneMatch(link -> link.updates().filter(PullRequestUpdates::commentOnClose).isPresent()));
        assertThat(only().closing()).isEmpty();
        assertThat(only().comment()).isEmpty();
        assertThat(only().workItemId()).contains(id);
        verify(jira, never()).requireAllowed(anyString(), anyString());
        merges(40);
        verify(jira, never()).closeWork(any(), any());
        verify(jira, never()).comment(any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void theRuleThatTheUserSetsOwnsTheComment()
    {
        CloseRule asks = new CloseRule(CloseRule.Mode.ASK, Optional.empty(), true);
        started(Optional.of(WITHOUT_COMMENT));
        assertThat(only().comment()).map(EndComment::state).contains(State.PLANNED);
        tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, only().revision(), Optional.of(asks));
        assertThat(only().comment()).as("that of the start would go out without asking").isEmpty();
        assertThat(only().says()).isEqualTo("The work is done:\n- owner/repo#40 merged: " + URL);
        merges(40);
        verify(jira, never()).comment(any(), any(), any(), any(), any(), any(), any());
        assertThat(only().closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.READY);
    }

    @Test
    void whatTheAgentSetsOrTakesAwayForTheUserCoversTheCommentOfTheStartToo()
    {
        JiraIssue issue = issue("In Progress");
        String id = started(Optional.empty());
        PullRequest pull = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(pull.number()).thenReturn(40);
        when(pull.state()).thenReturn("open");
        own(pull);
        tickets.set(task, said(TURN), issue, WITHOUT_COMMENT);
        assertThat(only().comment()).isEmpty();
        assertThat(tickets.ruledInTurns(task)).singleElement().satisfies(ruled -> assertThat(ruled.first()).as("the start had chosen something").isFalse());
        assertThat(work.requireItem("workspace", id).links()).noneMatch(link -> link.updates().filter(PullRequestUpdates::commentOnClose).isPresent());

        when(pull.state()).thenReturn("merged");
        assertThatThrownBy(() -> tickets.set(task, said(TURN), issue, DONE)).hasMessageContaining("has merged already, so that is no moment to wait for");
    }

    @Test
    void workThatClosesSomethingElseGivesItsTicketNoRule()
    {
        ownership();
        WorkItemLink issue = GoalReferenceReader.issueLink(new HostedIssueSource("github.com", 12, "owner/repo", 12, "https://github.com/owner/repo/issues/12", "Uploads fail", "",
                NOW), NOW);
        String id = "0f2b5c1e-7f55-4a5c-9f43-0a4d8d2a7c11";
        work.create("workspace", id, "Uploads fail", WorkItem.Kind.DEVELOP, "", WorkItem.CompletionRule.ACCEPTED_RESULT);
        work.published("workspace", id, issue, "publish-issue");
        work.published("workspace", id, ticket, "publish-ticket");
        links(id, "owner/repo#40");
        when(behind.newComments("workspace", 40)).thenReturn(ImmutableList.of(news()));
        assertThat(tickets.list("workspace", 40)).singleElement().satisfies(shown -> {
            assertThat(shown.label()).isEqualTo("#12");
            assertThat(shown.waitsFor()).containsExactly("your yes to the result");
        });
        assertThatThrownBy(() -> work.closeWith("workspace", ticket, GoalItemKind.PULL_REQUEST, "owner/repo#40", DONE, Optional.empty()))
                .hasMessage("The work on DEMO-7 closes #12, so it cannot close this too");
    }

    @Test
    void aCommentThatIsThereStaysWhenTheRuleGoes()
    {
        String id = started(Optional.of(DONE));
        work.receipt("workspace", id, WorkItemService.update(TASK, "merged", URL) + WorkItemService.POSTED, "Posted");
        tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, only().revision(), Optional.empty());
        assertThat(only().closing()).isEmpty();
        assertThat(only().comment()).map(EndComment::state).contains(State.DONE);
    }

    @Test
    void whatChangedMeanwhileIsNotOverwritten()
    {
        String id = started(Optional.of(DONE));
        long shown = only().revision();
        CloseRule newer = new CloseRule(CloseRule.Mode.ASK, Optional.empty(), true);
        tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, shown, Optional.of(newer));
        WorkItem saved = work.requireItem("workspace", id);
        for (Optional<CloseRule> stale : ImmutableList.of(Optional.of(WITHOUT_COMMENT), Optional.<CloseRule>empty())) {
            assertThatThrownBy(() -> tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, shown, stale)).isInstanceOfSatisfying(ResponseStatusException.class, refused -> {
                assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
                assertThat(refused.getReason()).isEqualTo("DEMO-7 changed meanwhile. Look at it again.");
            });
        }
        assertThat(work.requireItem("workspace", id)).isEqualTo(saved);
        assertThatThrownBy(() -> tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, 0, Optional.of(DONE))).as("shown before it had work")
                .hasMessageContaining("changed meanwhile");
    }

    @Test
    void aStatusThatTheTicketCannotCloseIntoIsRefusedBeforeAnythingIsSaved()
    {
        String id = started(Optional.empty());
        WorkItem saved = work.requireItem("workspace", id);
        doThrow(new IllegalArgumentException("Releasd is not a done status of DEMO-7, which has: Done, Released")).when(jira).requireDoneStatus(any(), eq("Releasd"));
        CloseRule mistyped = new CloseRule(CloseRule.Mode.AUTO, Optional.of("Releasd"), true);
        assertThatThrownBy(() -> tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, saved.revision(), Optional.of(mistyped))).hasMessageContaining("Done, Released");
        when(ownership.ownPullRequest(task)).thenReturn(Optional.empty());
        JiraIssue issue = issue("In Progress");
        assertThatThrownBy(() -> tickets.set(task, said(TURN), issue, mistyped)).as("an agent names one as well").hasMessageContaining("Done, Released");
        assertThat(work.requireItem("workspace", id)).isEqualTo(saved);

        CloseRule released = new CloseRule(CloseRule.Mode.AUTO, Optional.of("released"), true);
        tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, saved.revision(), Optional.of(released));
        assertThat(only().closing()).map(WorkItemClosing::rule).contains(released);
    }

    @Test
    void aTicketBehindAnEarlierRoundCanGetARuleAndThenWorkTakesIt()
    {
        ownership();
        when(behind.newComments("workspace", 40)).thenReturn(ImmutableList.of(news()));
        Ticket shown = only();
        assertThat(shown).extracting(Ticket::key, Ticket::label, Ticket::title, Ticket::status, Ticket::url, Ticket::workItemId, Ticket::closing).containsExactly(KEY, "DEMO-7",
                "Uploads fail over 10 MB", "In Progress", Optional.of("https://demo.example/browse/DEMO-7"), Optional.empty(), Optional.empty());
        verify(jira, never()).cachedIssues();

        doThrow(new IllegalArgumentException("Your settings keep this site out of owner/repo")).when(jira).requireAllowed("workspace", "cloud");
        assertThatThrownBy(() -> tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, 0, Optional.of(DONE))).hasMessageContaining("keep this site out");
        doThrow(new AssertionError("Nothing is written")).when(jira).requireAllowed("workspace", "cloud");
        tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, 0, Optional.empty());
        assertThat(store.list("workspace")).as("taking nothing away makes no work").isEmpty();
        assertThatThrownBy(() -> tickets.set("workspace", 40, GoalItemKind.JIRA, "connection:cloud:8", 0, Optional.of(DONE))).hasMessageContaining("no such ticket");
    }

    @Test
    void aTicketWhoseWorkGoesOnElsewhereIsToldOfThatTooOnceThisOneClosesIt()
    {
        ownership();
        JiraIssue issue = issue("In Progress");
        when(jira.refreshIssue("second", "cloud", "7")).thenReturn(issue);
        when(behind.newComments("workspace", 40)).thenReturn(ImmutableList.of(new News("DEMO-7", 0, "Uploads fail over 10 MB", "In Progress", "second", "cloud", "7")));
        work.closeWith("workspace", ticket, GoalItemKind.PULL_REQUEST, "owner/repo#41", WITHOUT_COMMENT, Optional.empty());
        assertThat(only().workItemId()).as("that rule is not for this pull request").isEmpty();
        String says = only().says();
        assertThat(says).isEqualTo("The work is done:\n- owner/repo#41 merged: https://github.com/owner/repo/pull/41\n- owner/repo#40 merged: " + URL);
        tickets.set("workspace", 40, GoalItemKind.JIRA, "second:cloud:7", 0, Optional.of(DONE));
        assertThat(only().says()).isEqualTo(says);
        assertThat(only().waitsFor()).containsExactly("#41");
        verify(jira).refreshIssue("second", "cloud", "7");
    }

    @Test
    void aMergeKeepsWhatItDidOnItsPageWhileTheTicketGoesOnWithAnotherPullRequest()
    {
        String id = started(Optional.of(DONE));
        tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, only().revision(), Optional.of(DONE));
        merges(40);
        assertThat(only().closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.CLOSED);

        when(ownership.makers("workspace", 45)).thenReturn(ImmutableSet.of());
        when(behind.newComments("workspace", 45)).thenReturn(ImmutableList.of(news()));
        tickets.set("workspace", 45, GoalItemKind.JIRA, KEY, 0, Optional.of(WITHOUT_COMMENT));
        assertThat(tickets.list("workspace", 45)).singleElement().satisfies(shown -> {
            assertThat(shown.workItemId()).contains(id);
            assertThat(shown.closing()).map(WorkItemClosing::detail).contains("Waiting on owner/repo#45.");
            assertThat(shown.closedAt()).isEmpty();
        });
        assertThat(only().closing()).map(WorkItemClosing::detail).contains("Set DEMO-7 to Done, with a comment");
        assertThat(only().closedAt()).hasValueSatisfying(at -> assertThat(at).isAfter(NOW));
    }

    @Test
    void theRuleOfALaterRoundDoesNotStandOnAPullRequestThatMergedBefore()
    {
        started(Optional.empty());
        merges(40);
        work.closeWith("workspace", ticket, GoalItemKind.PULL_REQUEST, "owner/repo#45", DONE, Optional.empty());
        assertThat(only().closing()).isEmpty();
    }

    @Test
    void whatOnePullRequestClosedIsNotSaidOnTheNextOneOfItsTask()
    {
        started(Optional.of(DONE));
        merges(40);
        assertThat(only().closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.CLOSED);
        when(ownership.makers("workspace", 41)).thenReturn(ImmutableSet.of(TASK));
        assertThat(tickets.list("workspace", 41)).singleElement().satisfies(next -> {
            assertThat(next.closing()).as("the plus can offer it").isEmpty();
            assertThat(next.closedAt()).isEmpty();
        });
    }

    @Test
    void theAnswerThatSetARuleKeepsWhatCameOfItWhenTheTaskGoesOnWithAnotherPullRequest()
    {
        PullRequest pull = pull(40, "open");
        own(pull);
        tickets.set(task, said(TURN), issue("In Progress"), DONE);
        assertThat(tickets.ruledInTurns(task)).singleElement().satisfies(ruled -> assertThat(ruled.pull()).map(StepPull::stands).contains(StepPull.Stands.OPEN));
        when(pull.state()).thenReturn("merged");
        merges(40);
        assertThat(tickets.ruledInTurns(task)).singleElement().satisfies(ruled -> assertThat(ruled.pull()).map(StepPull::stands).contains(StepPull.Stands.MERGED));

        PullRequest next = pull(41, "open");
        own(next, pull);
        Consumer<TicketSteps.Ruled> stays = ruled -> {
            assertThat(ruled.turnId()).isEqualTo(TURN.toString());
            assertThat(ruled.pull()).as("the next one has nothing to do with it").map(StepPull::number).contains(40);
            assertThat(ruled.ticket().closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.CLOSED);
            assertThat(ruled.ticket().closedAt()).isPresent();
        };
        assertThat(tickets.ruledInTurns(task)).singleElement().satisfies(stays);

        // The user's own rule for the next one is no answer's.
        when(behind.newComments("workspace", 41)).thenReturn(ImmutableList.of(news()));
        tickets.set("workspace", 41, GoalItemKind.JIRA, KEY, tickets.list("workspace", 41).getFirst().revision(), Optional.of(DONE));
        assertThat(tickets.list("workspace", 41)).singleElement()
                .satisfies(shown -> assertThat(shown.closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.WAITING));
        assertThat(tickets.ruledInTurns(task)).singleElement().satisfies(stays);
        tickets.set("workspace", 41, GoalItemKind.JIRA, KEY, tickets.list("workspace", 41).getFirst().revision(), Optional.empty());
        assertThat(tickets.ruledInTurns(task)).as("also when they take that away again").singleElement().satisfies(stays);

        TurnId later = TurnId.random();
        tickets.set(task, said(later), issue("In Progress"), WITHOUT_COMMENT);
        assertThat(tickets.ruledInTurns(task)).hasSize(2).anySatisfy(stays).anySatisfy(ruled -> {
            assertThat(ruled.turnId()).isEqualTo(later.toString());
            assertThat(ruled.pull()).map(StepPull::number).contains(41);
            assertThat(ruled.ticket().closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.WAITING);
        });
    }

    @Test
    void afterAPullRequestThatClosedWithoutAMergeTheRuleWaitsForTheNextOneOfTheTask()
    {
        PullRequest pull = pull(40, "open");
        String id = started(Optional.empty());
        own(pull);
        tickets.set(task, said(TURN), issue("In Progress"), WITHOUT_COMMENT);
        when(pull.state()).thenReturn("closed");
        pulls.put("owner/repo#40", GoalItemState.ENDED);
        assertThat(tickets.ruledInTurns(task)).singleElement().satisfies(ruled -> {
            assertThat(ruled.pull()).isEmpty();
            assertThat(ruled.ticket().closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.WAITING);
        });
        assertThat(tickets.ruled(task)).extracting(WorkItemView::id).containsExactly(id);
    }

    @Test
    void theCommentOfTheStartCanBeTakenBackAlsoAfterAnEarlierOneIsThere()
    {
        String id = started(Optional.empty());
        pulls.put("owner/repo#40", GoalItemState.ENDED);
        work.receipt("workspace", id, WorkItemService.update(TASK, WorkItemService.ended(false), URL) + WorkItemService.POSTED, "Posted");
        RepoRef repository = RepoRef.of("owner", "repo");
        work.publishedPullRequest(TASK, new PullRequestIdentity(PullRequestRef.of("owner", "repo", 41), "https://github.com/owner/repo/pull/41", repository, "upload-limit", "head",
                repository, "main", "base", PullRequestIdentity.State.OPEN, true, "ana"));
        when(ownership.makers("workspace", 41)).thenReturn(ImmutableSet.of(TASK));
        assertThat(tickets.list("workspace", 41)).singleElement().satisfies(shown -> {
            assertThat(shown.comment()).map(EndComment::state).contains(State.PLANNED);
            assertThat(shown.ruleSays()).as("a rule has words of its own").isNotEqualTo(shown.says());
        });

        tickets.dropComment("workspace", id);
        assertThat(tickets.list("workspace", 41)).allSatisfy(shown -> assertThat(shown.comment()).isEmpty());
        assertThat(only().comment()).as("the one on the first is there").map(EndComment::state).contains(State.DONE);
        assertThat(work.requireItem("workspace", id).links()).noneMatch(link -> link.updates().filter(PullRequestUpdates::commentOnClose).isPresent());
    }

    @Test
    void theRuleStaysOnThePageAfterTheUserAcceptedTheResult()
    {
        String id = started(Optional.empty());
        change(id, WorkItemCommand.Action.EDIT, Optional.of(WorkItem.CompletionRule.ACCEPTED_RESULT));
        tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, only().revision(), Optional.of(DONE));
        assertThat(only().waitsFor()).containsExactly("your yes to the result");

        finish(id);
        assertThat(only().closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.WAITING);
        assertThat(only().waitsFor()).as("they said yes").isEmpty();
        tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, only().revision(), Optional.of(WITHOUT_COMMENT));
        assertThat(work.requireItem("workspace", id).state()).as("that yes counts on").isEqualTo(WorkItem.State.DONE);
        deliveries.listsRefreshed(new PullRequestsRefreshed());
        verify(refresh).refreshDetail("owner/repo", 40);
        verify(jira, never()).closeWork(any(), any());
        merges(40);
        assertThat(only().closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.CLOSED);
        verify(jira).closeWork(any(), any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"finish, rule", "rule, finish", "accept, rule"})
    void aPullRequestThatClosesWithoutAMergeEndsNoTicketAlsoWhenTheWorkWasFinishedBefore(String order)
    {
        String id = started(Optional.empty());
        for (String what : order.split(", ")) {
            switch (what) {
                case "rule" -> tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, only().revision(), Optional.of(WITHOUT_COMMENT));
                case "accept" -> {
                    change(id, WorkItemCommand.Action.EDIT, Optional.of(WorkItem.CompletionRule.ACCEPTED_RESULT));
                    change(id, WorkItemCommand.Action.ACCEPT, Optional.empty());
                }
                default -> finish(id);
            }
        }
        ends(40, GoalItemState.ENDED);
        deliveries.listsRefreshed(new PullRequestsRefreshed());
        verify(jira, never()).closeWork(any(), any());
        assertThat(only().closing()).hasValueSatisfying(closing -> {
            assertThat(closing.stage()).isEqualTo(WorkItemClosing.Stage.WAITING);
            assertThat(closing.detail()).isEqualTo("Waiting for a pull request that merges.");
        });

        // It is opened again, and merges after all.
        pulls.put("owner/repo#40", GoalItemState.WORKING);
        merges(40);
        verify(jira).closeWork(any(), any());
    }

    @Test
    void aSecondCloseCountsLikeTheFirst()
    {
        String id = started(Optional.empty());
        tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, only().revision(), Optional.of(WITHOUT_COMMENT));
        ends(40, GoalItemState.ENDED);
        ends(40, GoalItemState.WORKING);
        finish(id);
        ends(40, GoalItemState.ENDED);
        deliveries.listsRefreshed(new PullRequestsRefreshed());
        verify(jira, never()).closeWork(any(), any());
    }

    @Test
    void finishedWorkWaitsForTheNextPullRequestOfItsTaskAndForOneThatReplacesIt()
    {
        String id = started(Optional.of(WITHOUT_COMMENT));
        finish(id);
        ends(40, GoalItemState.ENDED);
        when(references.related(eq("workspace"), any())).thenReturn(ImmutableList.of(link(GoalItemKind.PULL_REQUEST, "owner/repo#41")));
        deliveries.listsRefreshed(new PullRequestsRefreshed());
        verify(refresh).refreshDetail("owner/repo", 41);
        ends(41, GoalItemState.ENDED);
        work.pullRequestReplaced("workspace", "owner/repo#41", "owner/repo#42");
        verify(jira, never()).closeWork(any(), any());
        merges(42);
        verify(jira).closeWork(any(), any());
    }

    @Test
    void whatTheUserSaysOnceThePullRequestHasClosedCounts()
    {
        String id = started(Optional.empty());
        tickets.set("workspace", 40, GoalItemKind.JIRA, KEY, only().revision(), Optional.of(WITHOUT_COMMENT));
        ends(40, GoalItemState.ENDED);
        finish(id);
        deliveries.listsRefreshed(new PullRequestsRefreshed());
        verify(jira).closeWork(any(), any());
    }

    @Test
    void aRuleThatTheUserSetsOnWorkThatIsAllOverClosesTheTicket()
    {
        String id = started(Optional.empty());
        finish(id);
        // Nobody follows the pull request of finished work without a rule.
        ends(40, GoalItemState.ENDED);
        work.setCloseRule("workspace", id, work.requireItem("workspace", id).revision(), Optional.of(WITHOUT_COMMENT));
        deliveries.listsRefreshed(new PullRequestsRefreshed());
        verify(jira).closeWork(any(), any());
    }

    @Test
    void theAgentOfATaskSetsTheRuleByItsPullRequestOrByTheTaskBeforeThereIsOne()
    {
        JiraIssue issue = issue("In Progress");
        when(ownership.ownPullRequest(task)).thenReturn(Optional.empty());
        assertThat(tickets.set(task, said(TURN), issue, DONE).links()).extracting(GoalItemView::key).containsExactly(KEY, TASK);
        assertThat(tickets.ruledInTurns(task)).singleElement().satisfies(ruled -> {
            assertThat(ruled.ticket().says()).isEqualTo("The work is done:\n- {pull request}");
            assertThat(ruled.first()).isTrue();
        });

        PullRequest pull = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(pull.number()).thenReturn(40);
        when(pull.state()).thenReturn("open");
        own(pull);
        assertThat(only().says()).as("its pull request joins the work").isEqualTo("The work is done:\n- owner/repo#40 merged: " + URL);
        assertThat(tickets.set(task, said(TURN), issue, DONE).links()).extracting(GoalItemView::key).containsExactly(KEY, TASK, "owner/repo#40");

        assertThat(tickets.ruledInTurns(task)).singleElement().satisfies(ruled -> {
            assertThat(ruled.turnId()).isEqualTo(TURN.toString());
            assertThat(ruled.ticket().label()).isEqualTo("DEMO-7");
            assertThat(ruled.ticket().says()).isEqualTo("The work is done:\n- owner/repo#40 merged: " + URL);
        });
        assertThat(tickets.ruled(task)).as("the work of both is one").hasSize(1);
        tickets.drop(tickets.ruled(task).getFirst(), said(TURN));
        assertThat(tickets.ruled(task)).isEmpty();
        assertThat(tickets.ruledInTurns(task)).isEmpty();
    }

    @Test
    void aStatusThatJiraDoesNotOfferNowIsSaidAtOnce()
    {
        JiraIssue issue = issue("In Progress");
        when(jira.detail("connection", "cloud", "7", false)).thenReturn(JiraDtos.Detail.builder().issue(issue).transitions(ImmutableList.of(
                new JiraDtos.Transition("51", "Release", new JiraDtos.Status("5", "Released", "done"), ImmutableList.of()))).build());
        assertThat(tickets.notOffered(issue, "released")).isEmpty();
        assertThat(tickets.notOffered(issue, "Shipped").orElseThrow()).contains("Jira does not offer Shipped for DEMO-7 now", "Shifting asks the user");
    }

    @Test
    void olderWordsDoNotChangeWhatTheUserSettledSince()
    {
        String id = started(Optional.empty());
        own(pull(40, "open"));
        CloseRule asks = new CloseRule(CloseRule.Mode.ASK, Optional.empty(), false);
        JiraIssue issue = issue("In Progress");
        InTurn first = said(TURN);
        InTurn newer = said(TurnId.random());
        assertThat(tickets.isSettled(issue, WITHOUT_COMMENT, first)).as("nobody said anything yet").isFalse();
        tickets.set(task, first, issue, asks);
        assertThat(tickets.isSettled(issue, asks, first)).as("the same again").isFalse();
        assertThat(tickets.isSettled(issue, WITHOUT_COMMENT, first)).as("they want to be asked, whatever a second call says").isTrue();
        assertThat(tickets.isSettled(issue, WITHOUT_COMMENT, newer)).as("written before the agent acted on the first").isFalse();
        tickets.set(task, newer, issue, WITHOUT_COMMENT);
        assertThat(tickets.isSettled(issue, DONE, first)).isTrue();
        assertThat(tickets.isSettled(issue, asks, first)).as("they may always be asked").isFalse();

        InTurn back = said(TURN);
        tickets.drop(tickets.ruled(task).getFirst(), back);
        assertThat(tickets.isSettled(issue, WITHOUT_COMMENT, newer)).as("they took it back after that").isTrue();
        assertThat(tickets.isSettled(issue, DONE, back)).as("an agent plans it anew on the same words").isFalse();
        tickets.set(task, back, issue, asks);
        tickets.drop(tickets.ruled(task).getFirst(), back);
        assertThat(tickets.isSettled(issue, DONE, back)).as("but not past the wish to be asked").isTrue();

        // By hand, which counts also behind what an agent put right on newer words, and in a later round.
        InTurn before = said(TURN);
        work.setCloseRule("workspace", id, work.requireItem("workspace", id).revision(), Optional.of(DONE));
        assertThat(TicketSteps.isSettled(work.view(work.requireItem("workspace", id)), before)).isTrue();
        tickets.set(task, said(TURN), issue, WITHOUT_COMMENT);
        finish(id);
        change(id, WorkItemCommand.Action.REOPEN, Optional.empty());
        assertThat(tickets.isSettled(issue, DONE, before)).isTrue();
        assertThat(tickets.isSettled(issue, asks, before)).as("not even to be asked").isTrue();
        assertThat(tickets.isSettled(issue, DONE, said(TURN))).as("a new message").isFalse();
    }

    @Test
    void whoSaysAgainThatTheyWantToBeAskedIsAsked()
    {
        started(Optional.of(new CloseRule(CloseRule.Mode.ASK, Optional.empty(), false)));
        own(pull(40, "open"));
        JiraIssue issue = issue("In Progress");
        InTurn first = said(TURN);
        assertThat(tickets.isSettled(issue, WITHOUT_COMMENT, new InTurn(TASK, TURN.toString(), NOW))).as("the start of their own task is from before").isFalse();
        assertThat(tickets.isSettled(issue, WITHOUT_COMMENT, new InTurn(TaskId.random().toString(), TURN.toString(), NOW))).as("that of another task").isTrue();
        tickets.set(task, said(TURN), issue, new CloseRule(CloseRule.Mode.ASK, Optional.empty(), false));
        assertThat(tickets.isSettled(issue, WITHOUT_COMMENT, first)).isTrue();
    }

    @Test
    void workThatAMergeDeliveredClosesItsTicketWhateverClosesLater()
    {
        String id = started(Optional.of(WITHOUT_COMMENT));
        links(id, "owner/repo#41");
        merges(40);
        assertThat(work.requireItem("workspace", id).state()).as("#41 is still open").isEqualTo(WorkItem.State.WORKING);
        work.recordAttempt(created(TaskId.random(), Optional.of("workspace"), true, "Read the limit again", AgentLaneId.CODEX_CLI, RepositoryIdentity.valueOf("owner/repo"),
                Path.of("/tmp/again"), AgentPermissionPolicy.AUTO, NOW), ticket);
        ends(41, GoalItemState.ENDED);
        assertThat(work.requireItem("workspace", id).state()).isEqualTo(WorkItem.State.DONE);
        assertThat(work.view(work.requireItem("workspace", id)).closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.CLOSED);
    }

    @Test
    void theQuestionWhetherToCloseATicketStaysWhenItsTaskOpensAnotherPullRequest()
    {
        String id = started(Optional.of(new CloseRule(CloseRule.Mode.ASK, Optional.empty(), false)));
        merges(40);
        when(references.related(eq("workspace"), any())).thenReturn(ImmutableList.of(link(GoalItemKind.PULL_REQUEST, "owner/repo#41")));
        for (GoalItemState state : ImmutableList.of(GoalItemState.WORKING, GoalItemState.IDLE)) {
            taskState = state;
            deliveries.listsRefreshed(new PullRequestsRefreshed());
        }
        assertThat(closer.waiting()).extracting(WorkItemView::id).containsExactly(id);
    }

    @Test
    void finishedWorkWaitsForAPullRequestThatNobodyLinkedYet()
    {
        String id = started(Optional.of(WITHOUT_COMMENT));
        finish(id);
        pulls.put("owner/repo#40", GoalItemState.ENDED);
        work.setCloseRule("workspace", id, work.requireItem("workspace", id).revision(), Optional.of(DONE));
        when(references.related(eq("workspace"), any())).thenReturn(ImmutableList.of(link(GoalItemKind.PULL_REQUEST, "owner/repo#41")));
        deliveries.listsRefreshed(new PullRequestsRefreshed());
        verify(jira, never()).closeWork(any(), any());
        merges(41);
        assertThat(work.view(work.requireItem("workspace", id)).closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.CLOSED);
    }

    @Test
    void aRuleSetOnThePageOfTheWorkCoversTheCommentOfTheStart()
    {
        String id = started(Optional.empty());
        finish(id);
        merges(40);
        work.setCloseRule("workspace", id, work.requireItem("workspace", id).revision(), Optional.of(new CloseRule(CloseRule.Mode.ASK, Optional.empty(), true)));
        assertThat(work.requireItem("workspace", id).links()).noneMatch(link -> link.updates().filter(PullRequestUpdates::commentOnClose).isPresent());
        deliveries.listsRefreshed(new PullRequestsRefreshed());
        verify(jira, never()).closeWork(any(), any());
        assertThat(closer.waiting()).extracting(WorkItemView::id).containsExactly(id);
    }

    /** What an agent goes by that acts on words of now. */
    private InTurn said(TurnId turn)
    {
        return new InTurn(TASK, turn.toString(), clock.instant());
    }

    private Ticket only()
    {
        assertThat(tickets.list("workspace", 40)).hasSize(1);
        return tickets.list("workspace", 40).getFirst();
    }

    /** Has a task work on the ticket and publish #40. Its start chose a comment for the end of that, and this rule. */
    private String started(Optional<CloseRule> rule)
    {
        work.admitConfiguredAttempt(task.id(), ticket.identity(), Optional.empty(), WorkItem.CompletionRule.MERGED_DELIVERY, Optional.of(new PullRequestUpdates(true, true)), rule,
                () -> work.recordAttempt(task, ticket));
        RepoRef repository = RepoRef.of("owner", "repo");
        work.publishedPullRequest(TASK, new PullRequestIdentity(PullRequestRef.of("owner", "repo", 40), URL, repository, "upload-limit", "head", repository, "main", "base",
                PullRequestIdentity.State.OPEN, true, "ana"));
        return work.forTask(TASK).orElseThrow().id();
    }

    /** No work has the pull request or a task of it. */
    private void ownership()
    {
        when(ownership.makers("workspace", 40)).thenReturn(ImmutableSet.of());
    }

    private void links(String id, String... keys)
    {
        for (String key : keys) {
            work.link("workspace", id, work.requireItem("workspace", id).revision(), GoalItemKind.PULL_REQUEST, key);
        }
    }

    /** The pull requests of the task, the one that it works on first. */
    private void own(PullRequest... pulls)
    {
        when(ownership.ownPullRequest(task)).thenReturn(Optional.of(pulls[0]));
        when(ownership.ownPullRequests(task)).thenReturn(ImmutableList.copyOf(pulls));
    }

    private static PullRequest pull(int number, String state)
    {
        PullRequest pull = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(pull.number()).thenReturn(number);
        when(pull.state()).thenReturn(state);
        return pull;
    }

    private void merges(int number)
    {
        ends(number, GoalItemState.MERGED);
    }

    /** What follows once Shifting reads how a pull request stands. */
    private void ends(int number, GoalItemState state)
    {
        pulls.put("owner/repo#" + number, state);
        ends.put("owner/repo#" + number, clock.instant());
        deliveries.detailRefreshed(new PullRequestDetailRefreshed(1L, "owner/repo", number, Optional.empty()));
    }

    /** The user finishes the work by hand. */
    private void finish(String id)
    {
        change(id, WorkItemCommand.Action.FINISH, Optional.empty());
    }

    private void change(String id, WorkItemCommand.Action action, Optional<WorkItem.CompletionRule> rule)
    {
        WorkItem item = work.requireItem("workspace", id);
        work.change("workspace", id, new WorkItemCommand(action + "-" + item.revision(), item.revision(), action, Optional.empty(), Optional.of("20 MB work"), rule,
                "It works", Optional.empty(), Optional.empty(), false));
    }

    private static News news()
    {
        return new News("DEMO-7", 2, "Uploads fail over 10 MB", "In Progress", "connection", "cloud", "7");
    }

    private WorkItemLink link(GoalItemKind kind, String key)
    {
        return kind == GoalItemKind.TASK ? GoalReferenceReader.taskLink(task)
                : new WorkItemLink("PULL_REQUEST:github.com:" + key, new GoalItem(kind, key, key.substring(key.indexOf('#')), "Read the limit from the settings", NOW));
    }

    private GoalItemView view(GoalItem item)
    {
        return switch (item.kind()) {
            case JIRA, ISSUE -> view(item, GoalItemState.WORKING, "In Progress", Optional.of("https://demo.example/browse/DEMO-7"));
            case TASK -> view(item, taskState, "Idle", Optional.empty());
            case PULL_REQUEST -> {
                GoalItemState state = pulls.getOrDefault(item.key(), GoalItemState.WORKING);
                GoalItemView view = view(item, state, state == GoalItemState.WORKING ? "Open" : state == GoalItemState.MERGED ? "Merged" : "Closed",
                        Optional.of("https://github.com/" + item.key().replace("#", "/pull/")));
                yield new GoalItemView(view.kind(), view.key(), view.label(), view.title(), view.state(), view.status(), view.blocked(), view.url(),
                        Optional.of(new GoalActivity(item.label() + " " + view.status(), ends.getOrDefault(item.key(), NOW))), view.addedAt(), view.priority());
            }
        };
    }

    private static GoalItemView view(GoalItem item, GoalItemState state, String status, Optional<String> url)
    {
        return new GoalItemView(item.kind(), item.key(), item.label(), item.title(), state, status, false, url, Optional.empty(), Optional.of(item.addedAt()), Optional.empty());
    }

    private static JiraIssue issue(String status)
    {
        return new JiraIssue("connection", "cloud", "7", "DEMO-7", "https://demo.example/browse/DEMO-7", "Uploads fail over 10 MB", "", "Bug",
                new JiraDtos.Status("3", status, status.equals("Done") ? "done" : "indeterminate"), Optional.empty(), ImmutableList.of(), Optional.empty(), Optional.empty(), false,
                false, NOW, Optional.empty(), Optional.empty(), ImmutableList.of(), false, Optional.empty(), Optional.empty());
    }
}
