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
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentUnitOfWork;
import io.github.shiftinglabs.shifting.app.items.HeldSources;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.app.service.epic.InMemoryEpicStore;
import io.github.shiftinglabs.shifting.app.steps.StepWork.Outcome;
import io.github.shiftinglabs.shifting.app.workitem.GoalItemState;
import io.github.shiftinglabs.shifting.app.workitem.GoalItemView;
import io.github.shiftinglabs.shifting.app.workitem.GoalReferenceReader;
import io.github.shiftinglabs.shifting.app.workitem.InMemoryWorkItemStore;
import io.github.shiftinglabs.shifting.app.workitem.UnifiedWorkItem;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemPublicationService;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemPublicationService.Publication;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceIssueService;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NewTicket;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.util.Optional;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

/** With the work items that decide whether there is a ticket. */
class TestNewTicketStep
{
    private static final Instant NOW = Instant.parse("2026-11-15T12:00:00Z");
    private static final NewTicket TICKET = new NewTicket("connection", "cloud", "DEMO", "10001", "Name the limit in the API docs", "Follows https://demo.example/40",
            Optional.of("DEMO-7"));
    private static final String CREATED = "https://demo.atlassian.net/browse/DEMO-12";

    private final InMemoryWorkItemStore items = new InMemoryWorkItemStore();
    private final JiraService jira = mock(JiraService.class);
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final GoalReferenceReader references = mock(GoalReferenceReader.class);
    private final HeldSources held = mock(HeldSources.class);
    private final Clock clock = mock(Clock.class);
    private final WorkItemService work = new WorkItemService(items, workspaces, references, mock(EpicSources.class), new InMemoryEpicStore(), mock(AgentTaskStore.class),
            new AgentUnitOfWork()
            {
                @Override
                public <T> T execute(Supplier<T> action)
                {
                    return action.get();
                }
            }, clock);
    private final WorkItemPublicationService publications = new WorkItemPublicationService(work, workspaces, mock(WorkspaceIssueService.class), jira, clock);
    private final WorkOrigins made = mock(WorkOrigins.class);
    private final NewTicketStep tickets = new NewTicketStep(jira, work, items, publications, held, made);

    @BeforeEach
    void setUp()
    {
        when(clock.instant()).thenReturn(NOW);
        when(workspaces.findById("workspace")).thenReturn(Optional.of(mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE))));
        when(references.view(eq("workspace"), any())).thenAnswer(call -> {
            GoalItem link = call.getArgument(1);
            return new GoalItemView(link.kind(), link.key(), link.label(), link.title(), GoalItemState.IDLE, "To do", false, Optional.empty(), Optional.empty(),
                    Optional.of(NOW), Optional.empty());
        });
        when(jira.publicationTypes("connection", "cloud", "DEMO")).thenReturn(ImmutableList.of(new JiraDtos.Choice("10001", "Task"), new JiraDtos.Choice("10002", "Bug")));
        when(jira.publishWorkItem(anyString(), anyString(), anyString(), anyString(), anyString(), anyString())).thenAnswer(call -> new JiraIssueSource("connection", "cloud",
                "10012", "DEMO-12", CREATED, call.getArgument(4), call.getArgument(5), NOW));
        when(jira.linkTypes("connection", "cloud")).thenReturn(ImmutableList.of(new JiraDtos.LinkType("1", "Blocks", "is blocked by", "blocks"),
                new JiraDtos.LinkType("2", "Relates", "relates to", "relates to")));
    }

    @Test
    void aTypeByItsNameBecomesItsIdAndWhatCannotWorkIsRefused()
    {
        assertThat(tickets.check("workspace", new NewTicket("connection", "cloud", "demo", "bug", " Name the limit ", "", Optional.of("demo-7"))))
                .isEqualTo(new NewTicket("connection", "cloud", "DEMO", "10002", "Name the limit", "", Optional.of("DEMO-7")));
        assertThatThrownBy(() -> tickets.check("workspace", new NewTicket("connection", "cloud", "DEMO", "Story", "Name the limit", "", Optional.empty())))
                .hasMessage("DEMO has no work type “Story”. Choose one of these: Task, Bug");
        assertThatThrownBy(() -> tickets.check("workspace", new NewTicket("connection", "cloud", "DEMO", "Bug", "Name\nthe limit", "", Optional.empty())))
                .hasMessage("Give the ticket a title on one line");
        assertThatThrownBy(() -> tickets.check("workspace", new NewTicket("connection", "cloud", "DEMO", "Bug", "Name the limit", "", Optional.of("the upload ticket"))))
                .hasMessageContaining("by its key");
        doThrow(new IllegalArgumentException("The sign-in to this Jira site ended.")).when(jira).requireSignedIn("connection", "cloud");
        assertThatThrownBy(() -> tickets.check("workspace", TICKET)).hasMessage("The sign-in to this Jira site ended.");
        doThrow(new IllegalArgumentException("demo.atlassian.net is not allowed in this repository")).when(jira).requireAllowed("workspace", "cloud");
        assertThatThrownBy(() -> tickets.check("workspace", TICKET)).hasMessage("demo.atlassian.net is not allowed in this repository");
        assertThat(items.list("workspace")).isEmpty();
    }

    @Test
    void theTicketIsMadeOnceFromAWorkItemOfItsOwnAndLinkedToTheOneItGoesOnFrom()
    {
        assertThat(run(1, TICKET)).isEqualTo(Outcome.done(Optional.of(CREATED)));
        verify(jira).publishWorkItem("connection", "cloud", "DEMO", "10001", TICKET.title(), TICKET.body());
        verify(jira).refreshIssue("connection", "cloud", "10012");
        verify(jira).link("connection", "cloud", "10012", "2", true, "DEMO-7");
        assertThat(items.list("workspace")).singleElement().satisfies(item -> {
            assertThat(item.title()).isEqualTo(TICKET.title());
            assertThat(WorkItemService.source(item).orElseThrow().reference().label()).isEqualTo("DEMO-12");
        });

        // Shifting stopped before it saved that the step was done.
        assertThat(tickets.repeatable()).isTrue();
        assertThat(run(2, TICKET)).isEqualTo(Outcome.done(Optional.of(CREATED)));
        created(1);
    }

    @Test
    void theTicketLeadsBackToTheTaskThatPlannedItAndItsWorkItemDoesNot()
    {
        PullRequestStep planned = step(1, TICKET).toBuilder().taskId(Optional.of("t1")).build();
        doThrow(new ResponseStatusException(HttpStatus.BAD_REQUEST, "No such type"))
                .doReturn(new JiraIssueSource("connection", "cloud", "10012", "DEMO-12", CREATED, "Name", "", NOW))
                .when(jira).publishWorkItem(anyString(), anyString(), anyString(), anyString(), anyString(), anyString());
        assertThat(tickets.run(planned, Optional.empty()).state()).isEqualTo(State.FAILED);
        verifyNoInteractions(made);

        assertThat(tickets.run(planned, Optional.empty()).state()).isEqualTo(State.DONE);
        // The user may have changed its words, and then they are not for that task to read.
        verify(made).made("t1", WorkLink.jira("cloud", "10012"), NOW);
        verifyNoMoreInteractions(made);
    }

    @Test
    void aLinkThatFailsDoesNotMakeTheTicketFail()
    {
        when(jira.link(anyString(), anyString(), anyString(), anyString(), anyBoolean(), anyString()))
                .thenThrow(new ResponseStatusException(HttpStatus.NOT_FOUND, "Jira request was rejected (HTTP 404)."))
                .thenThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Jira could not be reached."));
        assertThat(run(1, TICKET)).isEqualTo(new Outcome(State.DONE, Optional.of("It is not linked to DEMO-7: Jira request was rejected (HTTP 404)."), Optional.of(CREATED)));
        assertThat(run(2, TICKET).detail()).as("nobody knows whether Jira made the link").contains("It may lack the link to DEMO-7: Jira could not be reached.");
        when(jira.refreshIssue("connection", "cloud", "10012")).thenThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Jira could not be reached."));
        assertThat(run(3, TICKET).detail()).as("it was not asked for one").contains("It is not linked to DEMO-7: Jira could not be reached.");
        when(jira.linkTypes("connection", "cloud")).thenReturn(ImmutableList.of());
        assertThat(run(4, TICKET).detail()).contains("It is not linked to DEMO-7: This Jira site has no link “relates to”");
    }

    @Test
    void aSiteThatTheUserClosedSinceTheTicketWasMadeGetsNoLink()
    {
        // Shifting stopped before it saved that the step was done, so it runs again.
        run(1, TICKET);
        doThrow(new IllegalArgumentException("demo.atlassian.net is not allowed in this repository")).when(jira).requireAllowed("workspace", "cloud");
        assertThat(run(2, TICKET)).isEqualTo(new Outcome(State.DONE, Optional.of("It is not linked to DEMO-7: demo.atlassian.net is not allowed in this repository"),
                Optional.of(CREATED)));
        verify(jira, times(1)).linkTypes("connection", "cloud");
        verify(jira, times(1)).link(anyString(), anyString(), anyString(), anyString(), anyBoolean(), anyString());
    }

    @Test
    void afterALostAnswerNoSecondTicketIsMadeAndTheOneThatTheUserLinksIsTaken()
    {
        doThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Jira could not be reached.")).when(jira)
                .publishWorkItem(anyString(), anyString(), anyString(), anyString(), anyString(), anyString());
        Outcome unsure = run(1, TICKET);
        WorkItem item = items.list("workspace").getFirst();
        assertThat(unsure).isEqualTo(new Outcome(State.UNSURE, Optional.of("Jira did not answer, so the ticket may be there already. If it is, link it on its work item, "
                + "under Push to remote."), Optional.of("work:" + item.id())));
        assertThat(WorkItemService.pendingPublication(item)).isPresent();
        assertThat(run(2, new NewTicket("connection", "cloud", "DEMO", "10001", "Other words", "", Optional.empty()))).isEqualTo(unsure);
        created(1);
        assertThat(items.list("workspace")).containsExactly(item);

        JiraIssue found = mock(JiraIssue.class, withSettings().mockMaker(MockMakers.INLINE));
        when(found.connectionId()).thenReturn("connection");
        when(found.cloudId()).thenReturn("cloud");
        when(found.id()).thenReturn("10012");
        when(found.key()).thenReturn("DEMO-12");
        when(found.url()).thenReturn(CREATED);
        when(found.title()).thenReturn(TICKET.title());
        when(found.body()).thenReturn("");
        when(found.updatedAt()).thenReturn(NOW);
        when(jira.refreshIssueByKey("connection", "cloud", "DEMO-12")).thenReturn(found);
        publications.reconcile("workspace", item.id(), new Publication(UnifiedWorkItem.Source.JIRA, item.revision(), Optional.of("connection"), Optional.of("cloud"),
                Optional.of("DEMO"), Optional.of("10001")), "DEMO-12");
        assertThat(run(3, TICKET)).isEqualTo(Outcome.done(Optional.of(CREATED)));
        created(1);
    }

    @Test
    void onceTheUserLookedAndFoundNoTicketTheirClickAsksJiraOnceMore()
    {
        doThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Jira could not be reached.")).when(jira)
                .publishWorkItem(anyString(), anyString(), anyString(), anyString(), anyString(), anyString());
        run(1, TICKET);
        PullRequestStep clicked = step(2, TICKET).toBuilder().released(Optional.of(NOW.plusSeconds(60))).build();
        when(clock.instant()).thenReturn(NOW.plusSeconds(61));
        assertThat(tickets.run(clicked, Optional.empty()).state()).isEqualTo(State.UNSURE);
        created(2);
        // Their click was for that one try. Shifting stopped before it saved how it ended, and the step runs again by itself.
        assertThat(tickets.run(clicked.toBuilder().attempt(3).build(), Optional.empty()).state()).isEqualTo(State.UNSURE);
        created(2);

        doReturn(new JiraIssueSource("connection", "cloud", "10012", "DEMO-12", CREATED, TICKET.title(), TICKET.body(), NOW)).when(jira)
                .publishWorkItem(anyString(), anyString(), anyString(), anyString(), anyString(), anyString());
        assertThat(tickets.run(clicked.toBuilder().attempt(4).released(Optional.of(NOW.plusSeconds(120))).build(), Optional.empty()))
                .isEqualTo(Outcome.done(Optional.of(CREATED)));
        created(3);
        assertThat(items.list("workspace")).hasSize(1);
    }

    @Test
    void afterARefusalTheUserCanChangeTheWordsAndTryAgainFromTheSameWorkItem()
    {
        doThrow(new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Jira request was rejected (HTTP 400)."))
                .doReturn(new JiraIssueSource("connection", "cloud", "10012", "DEMO-12", CREATED, "Name the limit", "", NOW)).when(jira)
                .publishWorkItem(anyString(), anyString(), anyString(), anyString(), anyString(), anyString());
        assertThat(run(1, TICKET)).isEqualTo(Outcome.failed("Jira request was rejected (HTTP 400)."));

        NewTicket changed = new NewTicket("connection", "cloud", "DEMO", "10001", "Name the limit", "In the API docs.", Optional.empty());
        assertThat(run(2, changed)).isEqualTo(Outcome.done(Optional.of(CREATED)));
        verify(jira).publishWorkItem("connection", "cloud", "DEMO", "10001", "Name the limit", "In the API docs.");
        assertThat(items.list("workspace")).hasSize(1);
        verify(jira, never()).link(anyString(), anyString(), anyString(), anyString(), anyBoolean(), anyString());
    }

    @Test
    void whatFailsBeforeJiraIsAskedForATicketMadeNone()
    {
        when(jira.publicationTypes("connection", "cloud", "DEMO")).thenThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Jira could not be reached."));
        assertThat(run(1, TICKET)).isEqualTo(Outcome.failed("Jira could not be reached."));
        doThrow(new IllegalArgumentException("demo.atlassian.net is not allowed in this repository")).when(jira).requireAllowed("workspace", "cloud");
        assertThat(run(2, TICKET)).isEqualTo(Outcome.failed("demo.atlassian.net is not allowed in this repository"));
        created(0);
    }

    @Test
    void whatAnAgentPlannedGoesNoFurtherThanWhatItsTaskHadAlsoOnceTheUserChangedAWord()
    {
        PullRequestStep step = step(1, TICKET);
        tickets.run(step, Optional.empty());
        verifyNoInteractions(held);
        for (Author author : Author.values()) {
            tickets.run(step.toBuilder().id("by " + author).author(author).taskId(Optional.of("task")).build(), Optional.empty());
        }
        verify(held, times(2)).wrote(eq("task"), eq("workspace"), anyString());
    }

    private Outcome run(int attempt, NewTicket ticket)
    {
        return tickets.run(step(attempt, ticket), Optional.empty());
    }

    private void created(int times)
    {
        verify(jira, times(times)).publishWorkItem(anyString(), anyString(), anyString(), anyString(), anyString(), anyString());
    }

    private static PullRequestStep step(int attempt, NewTicket ticket)
    {
        return new PullRequestStep("step", "workspace", Optional.of("PULL:8:40"), Optional.empty(), Optional.empty(), Moment.MERGED, ticket, Author.USER, Optional.empty(),
                State.STARTED, Optional.empty(), attempt, Optional.empty(), Optional.empty(), 1, NOW, NOW);
    }
}
