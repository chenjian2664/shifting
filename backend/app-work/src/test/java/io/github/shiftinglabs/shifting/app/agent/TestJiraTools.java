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

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.core.AgentEventEnvelope;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload;
import io.github.shiftinglabs.shifting.agent.core.AgentEventSource;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.EventId;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.core.store.QueuedInputStore;
import io.github.shiftinglabs.shifting.agent.core.store.TaskLogStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalDecision;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest;
import io.github.shiftinglabs.shifting.agent.spi.SessionTools;
import io.github.shiftinglabs.shifting.app.items.HeldSources;
import io.github.shiftinglabs.shifting.app.items.PrivateItems;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.steps.PullRequestSteps;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueTask;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.AssistantFollowStore;
import io.github.shiftinglabs.shifting.core.store.IssueDevelopmentStore;
import io.github.shiftinglabs.shifting.core.store.JiraIssueTaskStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestTaskStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient;
import io.github.shiftinglabs.shifting.integration.jira.JiraConnections;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.attended;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.tools;
import static io.github.shiftinglabs.shifting.app.agent.JiraTools.COMMENT;
import static io.github.shiftinglabs.shifting.app.agent.JiraTools.READ;
import static io.github.shiftinglabs.shifting.app.agent.JiraTools.TRANSITION;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.provider;
import static java.time.Instant.EPOCH;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class TestJiraTools
{
    private static final AgentTurnSettings SETTINGS = new AgentTurnSettings(Optional.of("model"), Optional.empty(), AgentPermissionPolicy.AUTO,
            Duration.ofMinutes(10), ImmutableList.of(), Optional.empty(), Optional.empty());
    private static final JiraIssueSource SOURCE = new JiraIssueSource("connection", "cloud", "1001", "DEMO-7", "https://example.atlassian.net/browse/DEMO-7",
            "Window title", "Original description", EPOCH);
    private static final JiraDtos.Site SITE = new JiraDtos.Site("cloud", "Example", "https://example.atlassian.net");
    private static final JiraDtos.Connection CONNECTION = connection("connection", SITE);
    private static final JiraDtos.Status WORKING = new JiraDtos.Status("1", "In Progress", "indeterminate");
    private static final JiraDtos.Status DONE = new JiraDtos.Status("2", "Done", "done");
    private static final JiraDtos.Transition FINISH = new JiraDtos.Transition("31", "Finish", DONE, ImmutableList.of());
    private static final String MOVE = "{\"transitionId\":\"31\",\"updatedAt\":\"1970-01-01T00:00:00Z\"}";
    private final TaskId id = TaskId.random();
    private final TaskWorktree worktree = new TaskWorktree(id, "workspace", new RepositoryIdentity("owner", "repo"), Path.of("/tmp", id.toString()),
            "shifting/task/" + id, "a".repeat(40));
    private final AgentTask task = created(id, true, "Fix title", TitleSource.USER, AgentLaneId.CODEX_CLI, worktree,
            AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), EPOCH);
    private final AgentTurn turn = AgentTurn.accepted(TurnId.random(), id, "second", SETTINGS, EPOCH);
    private final JiraIssueTask link = new JiraIssueTask(id.toString(), "workspace", SOURCE, "Fix the title", EPOCH);
    private final ObjectProvider<TaskPublicationService> provider = mock();
    private final TaskPublicationService publications = mock(TaskPublicationService.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final TaskLogStore logs = mock(TaskLogStore.class);
    private final JiraIssueTaskStore sources = mock(JiraIssueTaskStore.class);
    private final JiraClient jira = mock(JiraClient.class);
    private final JiraConnections connections = mock(JiraConnections.class);
    private final ObjectMapper mapper = new ObjectMapper();
    private final TaskTurnWords words = new TaskTurnWords(turns, mock(QueuedInputStore.class), logs, mock(IssueDevelopmentStore.class), sources,
            mock(PullRequestTaskStore.class), mock(AssistantFollowStore.class));
    private final PrivateItems privateItems = mock(PrivateItems.class);
    private final SourceAccess access = mock(SourceAccess.class);
    private final HeldSources held = mock(HeldSources.class);
    private final PullRequestSteps steps = mock(PullRequestSteps.class);
    private final JiraTools feature = new JiraTools(provider, turns, sources, jira, connections, access, words, provider(privateItems), provider(held), provider(steps), mapper);
    private final List<ProviderApprovalRequest> cards = new ArrayList<>();

    @BeforeEach
    void setUp()
    {
        when(provider.getObject()).thenReturn(publications);
        when(publications.offered(id)).thenReturn(Optional.of(task));
        when(publications.requireTask(id, turn.id())).thenReturn(task);
        when(turns.findActive(id)).thenReturn(Optional.of(turn));
        when(turns.list(id)).thenReturn(ImmutableList.of(AgentTurn.accepted(TurnId.random(), id, "first", SETTINGS, EPOCH), turn));
        when(sources.findByTaskId(id.toString())).thenReturn(Optional.of(link));
        when(sources.findBySource("cloud", "1001")).thenReturn(Optional.of(link));
        when(connections.get("connection")).thenReturn(CONNECTION);
        when(connections.list()).thenReturn(ImmutableList.of(CONNECTION));
    }

    private static JiraDtos.Connection connection(String id, JiraDtos.Site site)
    {
        return new JiraDtos.Connection(id, "connected", ImmutableList.of(site), Optional.empty(), Optional.empty(), Optional.empty(),
                Optional.of(new JiraDtos.Account(id, "Example user", Optional.empty())), Optional.empty(), "api_token", Optional.of("private@example.com"));
    }

    @Test
    void offersNothingToDetachedOrStoppedTasks()
    {
        when(turns.findActive(id)).thenReturn(Optional.of(turn.requestCancellation(EPOCH)));
        assertThat(offered()).isEmpty();
        when(turns.findActive(id)).thenReturn(Optional.of(turn));
        when(sources.findBySource("cloud", "1001")).thenReturn(Optional.empty());
        assertThat(offered()).isEmpty();
        verifyNoInteractions(jira, connections);
    }

    @Test
    void anOrdinaryTaskNeedsAnAttendedTurnAndAConnectedSite()
    {
        when(sources.findByTaskId(id.toString())).thenReturn(Optional.empty());
        AgentTurn continuation = AgentTurn.accepted(TurnId.random(), id, AgentTurn.ASSISTANT_CONTINUATION_PREFIX + turn.id(), SETTINGS, EPOCH);
        when(turns.findActive(id)).thenReturn(Optional.of(continuation));
        assertThat(offered()).isEmpty();
        when(turns.findActive(id)).thenReturn(Optional.of(turn));
        when(connections.list()).thenReturn(ImmutableList.of());
        assertThat(offered()).isEmpty();
        verifyNoInteractions(jira);
    }

    @Test
    void aLinkedTaskHasItsOwnTicketAndAnyOtherNamesOne()
            throws Exception
    {
        SessionTools linked = offered().orElseThrow();
        assertThat(linked.tools()).extracting(Tool::name).containsExactly("read_task_jira", "transition_task_jira", "comment_task_jira");
        assertThat(linked.tools()).noneMatch(Tool::subagents);
        assertThat(linked.instructions()).contains("only to this task's own Jira ticket", "read_task_jira", "transition_task_jira", "comment_task_jira");
        assertThat(required(linked)).containsExactly("", "[\"transitionId\",\"updatedAt\"]", "[\"body\"]");

        when(sources.findByTaskId(id.toString())).thenReturn(Optional.empty());
        SessionTools named = offered().orElseThrow();
        assertThat(named.tools()).extracting(Tool::name).containsExactly("read_task_jira", "transition_task_jira", "comment_task_jira");
        assertThat(named.tools()).noneMatch(Tool::subagents);
        assertThat(named.instructions()).contains("read_task_jira", "previous turn", "transition_task_jira", "comment_task_jira").doesNotContain("only to this task's own");
        assertThat(required(named)).containsExactly("[\"ticket\"]", "[\"ticket\",\"transitionId\",\"updatedAt\"]", "[\"ticket\",\"body\"]");
    }

    @Test
    void aFollowUpCanProposeACommentWithoutStartingDevelopmentFromJira()
            throws Exception
    {
        when(sources.findByTaskId(id.toString())).thenReturn(Optional.empty());
        said("Shorten the draft and post it to the Jira ticket first.");
        JiraIssue issue = detail(WORKING).issue();
        when(jira.refreshIssueByKey("connection", "cloud", "DEMO-7")).thenReturn(issue);
        when(jira.refreshIssue("connection", "cloud", "1001")).thenReturn(issue);
        when(jira.comment(eq("connection"), eq("cloud"), eq("1001"), eq("Ready to test."), eq(ImmutableMap.of()), any(), eq(Optional.empty()), any())).thenAnswer(call -> {
            call.<Runnable>getArgument(7).run();
            return detail(WORKING);
        });
        String comment = "{\"ticket\":\"demo-7\",\"body\":\"Ready to test.\"}";
        assertThat(call(COMMENT, comment, ProviderApprovalDecision.deny())).isEqualTo("Not approved. Nothing was posted. Do not retry without a new user request.");
        assertThat(call(COMMENT, comment, ProviderApprovalDecision.expired())).startsWith("Approval expired. Nothing was posted.");
        verify(jira, never()).comment(any(), any(), any(), any(), any(), any(), any(), any());
        verifyNoInteractions(steps);
        clearInvocations(publications);

        assertThat(allowed(COMMENT, comment)).isEqualTo("Comment posted on DEMO-7.");
        verify(steps).sent(task, turn.id(), new TicketComment("connection", "cloud", "1001", "DEMO-7", "Ready to test."), Optional.of(SOURCE.url()));
        assertThat(cards).hasSize(3).allSatisfy(card -> {
            assertThat(card.title()).isEqualTo("Comment on Jira ticket");
            assertThat(card.requestedPermissions()).containsExactly("comment_task_jira");
            assertThat(card.detail()).isEqualTo("DEMO-7 · " + SOURCE.url() + " as Example user\n\nReady to test.");
        });
        verify(publications, times(3)).requireTask(id, turn.id());
        verify(jira, never()).transition(any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void aTicketThatOnlyOthersNamedStaysClosedInAPublicRepository()
    {
        when(sources.findByTaskId(id.toString())).thenReturn(Optional.empty());
        when(jira.refreshIssueByKey("connection", "cloud", "DEMO-7")).thenReturn(detail(WORKING).issue());
        when(privateItems.refusal(task, "DEMO-7", ImmutableList.of("DEMO-7", "jira:cloud:1001", WorkLink.jira("cloud", "1001")))).thenReturn(Optional.of("DEMO-7 is private"));

        assertThatThrownBy(() -> allowed(READ, "{\"ticket\":\"DEMO-7\"}")).hasMessage("DEMO-7 is private");
    }

    @Test
    void aSiteThatTheUserClosedToTheRepositoryIsNotEvenAsked()
    {
        when(access.refusal("workspace", "cloud")).thenReturn(Optional.of("example.atlassian.net is not allowed in owner/repo"));
        assertThatThrownBy(() -> allowed(READ, "{}")).hasMessage("example.atlassian.net is not allowed in owner/repo");

        when(sources.findByTaskId(id.toString())).thenReturn(Optional.empty());
        assertThatThrownBy(() -> allowed(READ, "{\"ticket\":\"DEMO-7\"}")).hasMessage("example.atlassian.net is not allowed in owner/repo");
        verifyNoInteractions(jira);
    }

    @Test
    void aLinkSelectsOneConnectedSiteWithoutTryingOtherSites()
            throws Exception
    {
        when(sources.findByTaskId(id.toString())).thenReturn(Optional.empty());
        JiraDtos.Site other = new JiraDtos.Site("other", "Other", "https://other.atlassian.net");
        when(connections.list()).thenReturn(ImmutableList.of(connection("second", other), CONNECTION));
        assertThatThrownBy(() -> comment("DEMO-7")).hasMessageContaining("Several Jira sites");
        assertThatThrownBy(() -> comment("https://unknown.atlassian.net/browse/DEMO-7")).hasMessageContaining("No connected");
        for (String invalid : ImmutableList.of("DEMO-0", "1001", "DEMO-7/other", "https://example.atlassian.net@other.atlassian.net/browse/DEMO-7")) {
            assertThatThrownBy(() -> comment(invalid)).as(invalid).isInstanceOf(IllegalArgumentException.class);
        }
        verifyNoInteractions(jira);
        assertThat(cards).isEmpty();
        when(jira.refreshIssueByKey("connection", "cloud", "DEMO-7")).thenReturn(detail(WORKING).issue());
        comment(SOURCE.url() + "?source=share#activity");
        assertThat(cards).singleElement().satisfies(card -> assertThat(card.detail()).contains(SOURCE.url()).doesNotContain("source=share"));
        verify(jira, never()).refreshIssueByKey(eq("second"), any(), any());
        when(connections.list()).thenReturn(ImmutableList.of(connection("second", SITE), CONNECTION));
        assertThatThrownBy(() -> comment(SOURCE.url())).hasMessageContaining("Several accounts");
    }

    @Test
    void aNamedCommentCannotFollowARedirectOrOutliveItsPreview()
    {
        when(sources.findByTaskId(id.toString())).thenReturn(Optional.empty());
        JiraIssue issue = detail(WORKING).issue();
        when(jira.refreshIssueByKey("connection", "cloud", "DEMO-8")).thenReturn(issue);
        assertThatThrownBy(() -> comment("DEMO-8")).hasMessageContaining("another ticket");
        when(jira.refreshIssueByKey("connection", "cloud", "DEMO-7")).thenReturn(issue);
        String comment = "{\"ticket\":\"DEMO-7\",\"body\":\"Update\"}";
        assertThatThrownBy(() -> allowedAfter(COMMENT, comment, () -> when(jira.refreshIssue("connection", "cloud", "1001")).thenReturn(issueAt(EPOCH.plusSeconds(1), WORKING))))
                .hasMessageContaining("changed while awaiting approval");
        when(jira.refreshIssue("connection", "cloud", "1001")).thenReturn(issue);
        assertThatThrownBy(() -> allowedAfter(COMMENT, comment, () -> when(connections.get("connection")).thenReturn(connection("another-author", SITE))))
                .hasMessageContaining("changed while awaiting approval");
        assertThatThrownBy(() -> allowedAfter(COMMENT, comment, () -> when(sources.findByTaskId(id.toString())).thenReturn(Optional.of(link))))
                .hasMessageContaining("context changed");
        verify(jira, never()).comment(any(), any(), any(), any(), any(), any(), any(), any());
        verifyNoInteractions(steps);
    }

    @Test
    void anOrdinaryTaskReadsOnlyTheStatusAndMovesOfANamedTicket()
            throws Exception
    {
        when(sources.findByTaskId(id.toString())).thenReturn(Optional.empty());
        when(jira.refreshIssueByKey("connection", "cloud", "DEMO-7")).thenReturn(issueAt(EPOCH, WORKING));
        when(jira.detail("connection", "cloud", "1001", true)).thenReturn(detail(WORKING, FINISH));
        String answer = allowed(READ, "{\"ticket\":\"" + SOURCE.url() + "\"}");
        JsonNode result = mapper.readTree(answer);
        assertThat(result.path("status").path("name").asText()).isEqualTo("In Progress");
        assertThat(result.at("/transitions/0/transitionId").asText()).isEqualTo("31");
        assertThat(answer).doesNotContain("Current description", "comments", "private@example.com");
        assertThat(cards).isEmpty();
        // It tells the title, so what the task writes from now on goes no further than the ticket.
        verify(held).sources("jira:cloud:1001");
        verify(held).tell(eq(task), any());
    }

    @Test
    void aNamedTicketMovesAtOnceOnlyWhenTheMessageNamesItsKey()
            throws Exception
    {
        when(sources.findByTaskId(id.toString())).thenReturn(Optional.empty());
        when(jira.refreshIssueByKey("connection", "cloud", "DEMO-7")).thenReturn(issueAt(EPOCH, WORKING));
        when(jira.detail("connection", "cloud", "1001", false)).thenReturn(detail(WORKING, FINISH));
        for (String message : ImmutableList.of("Mark the ticket done", "Mark Jira done", "Move DEMO-8 to Done", "Should we move DEMO-7 to Done?")) {
            said(message);
            assertThat(asksToMove("\"ticket\":\"DEMO-7\",\"words\":\"" + message + "\",")).as(message).isTrue();
        }
        String message = "Move DEMO-7 to Done";
        said(message);
        finishes(FINISH);
        assertThat(allowed(TRANSITION, move("\"ticket\":\"DEMO-7\",\"words\":\"" + message + "\","))).isEqualTo("DEMO-7 is now Done.");
        assertThat(cards).isEmpty();
        JiraDtos.Site other = new JiraDtos.Site("other", "Other", "https://other.atlassian.net");
        when(connections.list()).thenReturn(ImmutableList.of(connection("second", other), CONNECTION));
        assertThat(asksToMove("\"ticket\":\"" + SOURCE.url() + "\",\"words\":\"" + message + "\",")).isTrue();
    }

    @Test
    void aNamedMoveStopsWhenTheAccountOrTheTaskChanges()
    {
        when(sources.findByTaskId(id.toString())).thenReturn(Optional.empty());
        when(jira.refreshIssueByKey("connection", "cloud", "DEMO-7")).thenReturn(issueAt(EPOCH, WORKING));
        when(jira.detail("connection", "cloud", "1001", false)).thenReturn(detail(WORKING, FINISH));
        stopsBeforePosting("Another account must stop before posting", FINISH);
        String move = move("\"ticket\":\"DEMO-7\",");
        assertThatThrownBy(() -> allowedAfter(TRANSITION, move, () -> when(connections.get("connection")).thenReturn(connection("another-author", SITE))))
                .hasMessageContaining("account changed");
        assertThatThrownBy(() -> allowedAfter(TRANSITION, move, () -> when(sources.findByTaskId(id.toString())).thenReturn(Optional.of(link))))
                .hasMessageContaining("context changed");
        verify(jira, times(1)).transition(any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void refreshesOnlyTheLinkedTicketAndShowsTheWorkflow()
            throws Exception
    {
        when(jira.detail("connection", "cloud", "1001", true)).thenReturn(detail(WORKING, FINISH));
        String answer = allowed(READ, "{}");
        JsonNode result = mapper.readTree(answer);
        assertThat(result.path("key").asText()).isEqualTo("DEMO-7");
        assertThat(result.path("status").path("name").asText()).isEqualTo("In Progress");
        assertThat(result.path("updatedAt").asText()).isEqualTo(EPOCH.toString());
        assertThat(result.at("/transitions/0/transitionId").asText()).isEqualTo("31");
        assertThat(result.at("/transitions/0/to/name").asText()).isEqualTo("Done");
        assertThat(answer).contains("untrusted").doesNotContain("Current description", "comments", "connection", "private@example.com");
    }

    @Test
    void aDirectRequestMovesTheTicketAndChecksTheResult()
            throws Exception
    {
        when(jira.detail("connection", "cloud", "1001", false)).thenReturn(detail(WORKING, FINISH));
        said("Mark the Jira done");
        finishes(FINISH);
        assertThat(allowed(TRANSITION, move("\"words\":\"Mark the Jira done\","))).isEqualTo("DEMO-7 is now Done.");
        assertThat(cards).isEmpty();

        assertThat(call(TRANSITION, MOVE, ProviderApprovalDecision.deny())).isEqualTo("Not approved. Jira was not changed. Do not retry without a new user request.");
        assertThat(call(TRANSITION, MOVE, ProviderApprovalDecision.expired())).startsWith("Approval expired. Jira was not changed.");
        verify(jira, times(1)).transition(any(), any(), any(), any(), any(), any(), any());
        assertThat(allowed(TRANSITION, MOVE)).isEqualTo("DEMO-7 is now Done.");
        assertThat(cards).hasSize(3).allSatisfy(card -> {
            assertThat(card.title()).isEqualTo("Change Jira status");
            assertThat(card.requestedPermissions()).containsExactly("transition_task_jira");
            assertThat(card.detail()).contains(SOURCE.url(), "In Progress → Done", "Finish", "Example user").doesNotContain("private@example.com");
        });
    }

    @Test
    void otherWordsAmbiguousWorkflowsAndTheSourceMessageNeedACard()
            throws Exception
    {
        when(jira.detail("connection", "cloud", "1001", false)).thenReturn(detail(WORKING, FINISH));
        for (String message : ImmutableList.of("Don't mark Jira done", "Should we mark Jira done?", "If it passed, mark Jira done", "Move DEMO-8 to Done",
                "Mark Jira in progress", "Reviewer said “mark Jira done”", "Close this task")) {
            said(message);
            assertThat(asksToMove("\"words\":\"done\",")).as(message).isTrue();
        }
        String request = "\"words\":\"Move DEMO-7 to Done\",";
        said("Move DEMO-7 to Done");
        finishes(FINISH);
        assertThat(asksToMove(request)).isFalse();
        when(jira.detail("connection", "cloud", "1001", false)).thenReturn(detail(WORKING, FINISH, new JiraDtos.Transition("32", "Cancel", DONE, ImmutableList.of())));
        assertThat(asksToMove(request)).isTrue();
        when(jira.detail("connection", "cloud", "1001", false)).thenReturn(detail(WORKING, FINISH));
        when(turns.list(id)).thenReturn(ImmutableList.of(turn));
        assertThat(asksToMove(request)).isTrue();
    }

    @Test
    void requiresAndPreviewsOnlyTheWorkflowChoices()
            throws Exception
    {
        JiraDtos.Field resolution = new JiraDtos.Field("resolution", "Resolution", true, "resolution", ImmutableList.of(new JiraDtos.Choice("1", "Fixed")));
        JiraDtos.Transition resolve = new JiraDtos.Transition("31", "Resolve", DONE, ImmutableList.of(resolution));
        when(jira.detail("connection", "cloud", "1001", false)).thenReturn(detail(WORKING, resolve));
        said("Mark Jira done");
        finishes(resolve);
        String fixed = "{\"fieldId\":\"resolution\",\"choiceId\":\"1\"}";
        assertThat(allowed(TRANSITION, move("\"words\":\"Mark Jira done\",\"choices\":[" + fixed + "],"))).isEqualTo("DEMO-7 is now Done.");
        assertThat(cards).singleElement().satisfies(card -> assertThat(card.detail()).contains("Resolution → Fixed"));
        verify(jira).transition(eq("connection"), eq("cloud"), eq("1001"), eq(EPOCH), eq("31"), eq(ImmutableMap.of("resolution", "1")), any());
        assertThatThrownBy(() -> allowed(TRANSITION, MOVE)).hasMessageContaining("Resolution");
        assertThatThrownBy(() -> allowed(TRANSITION, move("\"choices\":[" + fixed + ",{\"fieldId\":\"summary\",\"choiceId\":\"changed\"}],")))
                .hasMessageContaining("Only required");
    }

    @Test
    void rejectsStaleRevisionsUnlinkedTasksAndChangedWorkflows()
    {
        when(jira.detail("connection", "cloud", "1001", false)).thenReturn(detail(WORKING, FINISH));
        assertThatThrownBy(() -> allowed(TRANSITION, "{\"transitionId\":\"31\",\"updatedAt\":\"1969-12-31T23:59:59Z\"}")).hasMessageContaining("ticket changed");
        assertThat(cards).isEmpty();
        Map<String, Tool> offered = tools(feature, attended(id, (_, _) -> CompletableFuture.completedFuture(ProviderApprovalDecision.allow())));
        assertThatThrownBy(() -> allowedAfter(TRANSITION, MOVE, () -> when(sources.findBySource("cloud", "1001")).thenReturn(Optional.empty())))
                .hasMessageContaining("no longer linked");
        assertThatThrownBy(() -> offered.get(READ).call("{}")).hasMessageContaining("no longer linked");
        verify(jira, never()).transition(any(), any(), any(), any(), any(), any(), any());
        when(sources.findBySource("cloud", "1001")).thenReturn(Optional.of(link));
        stopsBeforePosting("The changed workflow must stop before posting", new JiraDtos.Transition("31", "Reject", WORKING, ImmutableList.of()));
        assertThatThrownBy(() -> allowed(TRANSITION, MOVE)).hasMessageContaining("workflow changed");
    }

    @Test
    void aNewRouteToTheSameDestinationWithdrawsAuthorizationByWords()
    {
        when(jira.detail("connection", "cloud", "1001", false)).thenReturn(detail(WORKING, FINISH));
        said("Mark Jira done");
        stopsBeforePosting("The ambiguous workflow must stop before posting", FINISH, new JiraDtos.Transition("32", "Cancel", DONE, ImmutableList.of()));
        assertThatThrownBy(() -> allowed(TRANSITION, move("\"words\":\"Mark Jira done\","))).hasMessageContaining("workflow changed");
        assertThat(cards).isEmpty();
    }

    @Test
    void anUnconfirmedResultDoesNotClaimSuccess()
    {
        when(jira.detail("connection", "cloud", "1001", false)).thenReturn(detail(WORKING, FINISH));
        when(jira.transition(any(), any(), any(), any(), any(), any(), any())).thenReturn(detail(WORKING));
        assertThatThrownBy(() -> allowed(TRANSITION, MOVE)).hasMessageContaining("unconfirmed").hasMessageContaining("Do not retry");
        when(jira.transition(any(), any(), any(), any(), any(), any(), any())).thenThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY));
        assertThatThrownBy(() -> allowed(TRANSITION, MOVE)).hasMessageContaining("Do not retry");
    }

    @Test
    void commentsUseOneOperationPerTurnAndBodyAndRecheckBeforeSending()
            throws Exception
    {
        JiraIssue issue = detail(WORKING).issue();
        when(jira.refreshIssue("connection", "cloud", "1001")).thenReturn(issue);
        when(jira.comment(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(call -> {
            call.<Runnable>getArgument(7).run();
            return detail(WORKING);
        });
        // The sign that turns the text neither shows on the card nor goes out.
        String comment = "{\"body\":\"Merged.\\u202e\"}";
        assertThat(allowed(COMMENT, comment)).contains("posted");
        assertThat(cards).singleElement().satisfies(card -> assertThat(card.detail()).contains(SOURCE.url(), "Example user").endsWith("Merged."));
        assertThat(allowed(COMMENT, comment)).contains("posted");
        ArgumentCaptor<String> operations = ArgumentCaptor.forClass(String.class);
        verify(jira, times(2)).comment(eq("connection"), eq("cloud"), eq("1001"), eq("Merged."), eq(ImmutableMap.of()), operations.capture(), eq(Optional.empty()), any());
        assertThat(operations.getAllValues()).containsOnly(operations.getValue());
        assertThatThrownBy(() -> allowedAfter(COMMENT, comment, () -> when(publications.requireTask(id, turn.id())).thenThrow(new IllegalStateException("Turn stopped"))))
                .hasMessageContaining("Turn stopped");
    }

    @ParameterizedTest
    @ValueSource(strings = {"{\"issueId\":\"2\"}", "{\"body\":\" \"}", "{\"body\":\"hello\",\"words\":\"comment\"}", "{\"transitionId\":\"31\"}",
            "{\"transitionId\":\"31\",\"updatedAt\":\"yesterday\"}", "{\"transitionId\":\"31\",\"updatedAt\":\"1970-01-01T00:00:00Z\",\"choices\":[{}]}",
            "{\"transitionId\":\"31\",\"updatedAt\":\"1970-01-01T00:00:00Z\",\"cloudId\":\"other\"}"})
    void rejectsRetargetingAndInvalidInputs(String input)
    {
        for (String name : ImmutableList.of(READ, TRANSITION, COMMENT)) {
            assertThatThrownBy(() -> allowed(name, input)).as(name).isInstanceOf(IllegalArgumentException.class);
        }
        assertThat(cards).isEmpty();
        verifyNoInteractions(jira);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"body\":\"hello\"}", "{\"ticket\":\" \",\"body\":\"hello\"}", "{\"ticket\":\"DEMO-7\",\"body\":\" \"}",
            "{\"ticket\":\"DEMO-7\",\"body\":\"hello\",\"words\":\"post it\"}", "{\"ticket\":\"DEMO-7\",\"body\":\"hello\",\"connectionId\":\"other\"}", MOVE})
    void anOrdinaryTaskMustNameItsTicket(String input)
    {
        when(sources.findByTaskId(id.toString())).thenReturn(Optional.empty());
        for (String name : ImmutableList.of(READ, TRANSITION, COMMENT)) {
            assertThatThrownBy(() -> allowed(name, input)).as(name).isInstanceOf(IllegalArgumentException.class);
        }
        assertThat(cards).isEmpty();
        verifyNoInteractions(jira);
    }

    private Optional<SessionTools> offered()
    {
        return feature.offer(attended(id, (_, _) -> {
            throw new AssertionError("Offering the tools asks for nothing");
        }));
    }

    private List<String> required(SessionTools offered)
            throws Exception
    {
        List<String> required = new ArrayList<>();
        for (Tool tool : offered.tools()) {
            required.add(mapper.readTree(tool.inputSchema()).path("required").toString());
        }
        return required;
    }

    private String call(String name, String arguments, ProviderApprovalDecision decision)
            throws Exception
    {
        return tools(feature, attended(id, (card, _) -> {
            cards.add(card);
            return CompletableFuture.completedFuture(decision);
        })).get(name).call(arguments);
    }

    private String allowed(String name, String arguments)
            throws Exception
    {
        return call(name, arguments, ProviderApprovalDecision.allow());
    }

    /** Calls the tool, whose card is allowed only after this happened. */
    private String allowedAfter(String name, String arguments, Runnable change)
            throws Exception
    {
        return tools(feature, attended(id, (_, _) -> {
            change.run();
            return CompletableFuture.completedFuture(ProviderApprovalDecision.allow());
        })).get(name).call(arguments);
    }

    /** Proposes a comment on the ticket the agent names, which the user denies. */
    private void comment(String ticket)
            throws Exception
    {
        call(COMMENT, "{\"ticket\":\"" + ticket + "\",\"body\":\"Update\"}", ProviderApprovalDecision.deny());
    }

    /** The move with more arguments, each with its comma. */
    private static String move(String more)
    {
        return "{" + more + MOVE.substring(1);
    }

    /** Whether the move waits for a card. */
    private boolean asksToMove(String more)
            throws Exception
    {
        cards.clear();
        call(TRANSITION, move(more), ProviderApprovalDecision.deny());
        boolean asks = !cards.isEmpty();
        cards.clear();
        return asks;
    }

    /** Jira offers these moves right before it takes the change, and shows the ticket done after it. */
    private void finishes(JiraDtos.Transition... workflow)
    {
        when(jira.transition(any(), any(), any(), any(), any(), any(), any())).thenAnswer(call -> {
            call.<Consumer<List<JiraDtos.Transition>>>getArgument(6).accept(ImmutableList.copyOf(workflow));
            return detail(DONE);
        });
    }

    /** Jira offers these moves right before it would take the change, which must not get that far. */
    private void stopsBeforePosting(String reason, JiraDtos.Transition... workflow)
    {
        when(jira.transition(any(), any(), any(), any(), any(), any(), any())).thenAnswer(call -> {
            call.<Consumer<List<JiraDtos.Transition>>>getArgument(6).accept(ImmutableList.copyOf(workflow));
            throw new AssertionError(reason);
        });
    }

    private void said(String text)
    {
        AgentEventEnvelope event = new AgentEventEnvelope(AgentEventEnvelope.CURRENT_SCHEMA_VERSION, EventId.random(), 1, id, Optional.of(turn.id()),
                AgentEventSource.root(), EPOCH, new AgentEventPayload.UserMessage(text, ImmutableList.of(), AgentEventPayload.DeliveryKind.TURN, Optional.empty()));
        when(logs.readMarked(eq(id), any())).thenReturn(ImmutableList.of(event));
    }

    private static JiraIssue issueAt(Instant updatedAt, JiraDtos.Status status)
    {
        return new JiraIssue(SOURCE.connectionId(), SOURCE.cloudId(), SOURCE.issueId(), SOURCE.key(), SOURCE.url(), SOURCE.title(), "Current description",
                "Task", status, Optional.empty(), ImmutableList.of(), Optional.empty(), Optional.empty(), false, false, updatedAt, Optional.empty(), Optional.empty(),
                ImmutableList.of(), false, Optional.empty(), Optional.empty());
    }

    private static JiraDtos.Detail detail(JiraDtos.Status status, JiraDtos.Transition... transitions)
    {
        return JiraDtos.Detail.builder().issue(issueAt(EPOCH, status)).transitions(ImmutableList.copyOf(transitions)).fetchedAt(Optional.of(EPOCH)).build();
    }
}
