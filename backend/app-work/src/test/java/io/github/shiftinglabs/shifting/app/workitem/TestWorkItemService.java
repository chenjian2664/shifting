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
package io.github.shiftinglabs.shifting.app.workitem;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskState;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentUnitOfWork;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.service.epic.EpicBreakdowns;
import io.github.shiftinglabs.shifting.app.service.epic.EpicService;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.app.service.epic.InMemoryEpicStore;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingIntegrations;
import io.github.shiftinglabs.shifting.app.story.StoryDrafter;
import io.github.shiftinglabs.shifting.app.story.StoryLinks;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceIssueService;
import io.github.shiftinglabs.shifting.core.domain.CloseRule;
import io.github.shiftinglabs.shifting.core.domain.Epic;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.HostedIssuePreview;
import io.github.shiftinglabs.shifting.core.domain.HostedIssueSource;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.PullRequestIdentity;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemContextLink;
import io.github.shiftinglabs.shifting.core.domain.WorkItemEvent;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingFailure;
import io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.IssueDevelopmentStore;
import io.github.shiftinglabs.shifting.core.store.RepositoryIssueStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.ArgumentCaptor;
import org.mockito.MockMakers;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeast;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestWorkItemService
{
    private static final Instant NOW = Instant.EPOCH;
    private static final String EPIC = "ISSUE:github.com:1";
    private static final String OTHER_EPIC = "JIRA:5:cloud:10";
    private static final String TASK_KEY = UUID.randomUUID().toString();
    private final InMemoryWorkItemStore store = new InMemoryWorkItemStore();
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final GoalReferenceReader references = mock(GoalReferenceReader.class);
    private final AgentUnitOfWork transactions = new AgentUnitOfWork()
    {
        @Override
        public <T> T execute(Supplier<T> work)
        {
            return work.get();
        }
    };
    private final EpicSources epics = mock(EpicSources.class);
    private final InMemoryEpicStore epicRecords = new InMemoryEpicStore();
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final JiraService jira = mock(JiraService.class);
    private final WorkspaceIssueService issues = mock(WorkspaceIssueService.class);
    private final HostingIdentityStore identities = mock(HostingIdentityStore.class);
    private final WorkItemService service = new WorkItemService(store, workspaces, references, epics, epicRecords, tasks, transactions, Clock.fixed(NOW, ZoneOffset.UTC));

    @BeforeEach
    void setUp()
    {
        when(workspaces.findById("workspace")).thenReturn(Optional.of(mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE))));
        when(references.related(eq("workspace"), any())).thenAnswer(call -> ImmutableList.of(call.getArgument(1)));
        when(references.view(eq("workspace"), any())).thenAnswer(call -> {
            GoalItem link = call.getArgument(1);
            return new GoalItemView(link.kind(), link.key(), link.label(), link.title(), GoalItemState.UNKNOWN, "Evidence unavailable", false,
                    Optional.empty(), Optional.empty(), Optional.of(NOW), Optional.empty());
        });
    }

    @Test
    void publicationClaimsThePreviewAndRetainsLocalContextAcrossAttemptsAndExposure()
    {
        String id = UUID.randomUUID().toString();
        String body = "Reproduction and acceptance criteria\n" + "evidence\n".repeat(4000);
        WorkItemView created = service.create("workspace", id, "Private investigation", WorkItem.Kind.DEVELOP, body, WorkItem.CompletionRule.MERGED_DELIVERY);
        assertThat(created.acceptanceCriteria()).isEqualTo(body);
        assertThat(created.links()).isEmpty();
        assertThatThrownBy(() -> service.beginPublication("workspace", id, 9, "publish-1", "GITHUB:org/repo")).hasMessageContaining("changed");
        service.beginPublication("workspace", id, created.revision(), "publish-1", "GITHUB:org/repo");
        assertThatThrownBy(() -> service.beginPublication("workspace", id, find(id).revision(), "publish-2", "GITHUB:org/repo"))
                .hasMessageContaining("may already have succeeded");
        WorkItemLink published = GoalReferenceReader.issueLink(new HostedIssueSource("github.com", 43, "org/repo", 7,
                "https://github.com/org/repo/issues/7", "Private investigation", body, NOW), NOW);
        WorkItemView exposed = service.published("workspace", id, published, "publish-1");
        assertThat(exposed.id()).isEqualTo(created.id());
        assertThat(exposed.acceptanceCriteria()).isEqualTo(body);
        assertThat(exposed.links()).extracting(GoalItemView::key).containsExactly("org/repo#7");
        assertThat(service.list("workspace")).hasSize(1);
        assertThat(exposed.history()).anyMatch(event -> event.operationId().equals("publish-1:settled"));
        service.beginPublication("workspace", id, exposed.revision(), "publish-jira", "JIRA:cloud:ENG");
        service.publicationRejected("workspace", id, "publish-jira");
        service.beginPublication("workspace", id, find(id).revision(), "publish-jira-retry", "JIRA:cloud:ENG");
    }

    @Test
    void linksPullRequestsAndTasksOfOtherRepositoriesAndUnlinksThem()
    {
        WorkItemView item = service.create("workspace", UUID.randomUUID().toString(), "Fix the timestamp filter", WorkItem.Kind.DEVELOP,
                "Done when every repository has the fix", WorkItem.CompletionRule.MERGED_DELIVERY);
        WorkItemLink engine = link(GoalItemKind.PULL_REQUEST, "acme/engine#3127", "PULL_REQUEST:github.com:acme/engine#3127");
        WorkItemLink console = link(GoalItemKind.PULL_REQUEST, "internal/console#219", "PULL_REQUEST:gitlab.example.com:internal/console#219");
        WorkItemLink backport = link(GoalItemKind.TASK, UUID.randomUUID().toString(), "TASK:backport");
        for (WorkItemLink link : ImmutableList.of(engine, console, backport)) {
            when(references.requireLink("workspace", link.reference().kind(), link.reference().key())).thenReturn(link);
        }

        WorkItemView linked = service.link("workspace", item.id(), item.revision(), GoalItemKind.PULL_REQUEST, engine.reference().key());
        linked = service.link("workspace", item.id(), linked.revision(), GoalItemKind.PULL_REQUEST, console.reference().key());
        linked = service.link("workspace", item.id(), linked.revision(), GoalItemKind.TASK, backport.reference().key());

        assertThat(linked.links()).extracting(GoalItemView::key).containsExactly(engine.reference().key(), console.reference().key(), backport.reference().key());
        assertThat(linked.state()).as("a linked task starts the work").isEqualTo(WorkItem.State.WORKING);
        assertThat(service.link("workspace", item.id(), item.revision(), GoalItemKind.PULL_REQUEST, engine.reference().key())).isEqualTo(linked);
        assertThat(store.linkingRepository("Internal/Console")).extracting(WorkItem::id).containsExactly(item.id());

        WorkItemView other = service.create("workspace", UUID.randomUUID().toString(), "Ship the console change", WorkItem.Kind.DEVELOP,
                "Console explains the error", WorkItem.CompletionRule.MERGED_DELIVERY);
        assertThatThrownBy(() -> service.link("workspace", other.id(), other.revision(), GoalItemKind.TASK, backport.reference().key()))
                .hasMessageContaining("This task is the work of Fix the timestamp filter");
        WorkItemView shared = service.link("workspace", other.id(), other.revision(), GoalItemKind.PULL_REQUEST, console.reference().key());
        assertThat(shared.links()).extracting(GoalItemView::key).as("a pull request can cover several work items").containsExactly(console.reference().key());

        WorkItemView unlinked = service.unlink("workspace", item.id(), linked.revision(), GoalItemKind.TASK, backport.reference().key());
        assertThat(unlinked.links()).extracting(GoalItemView::key).containsExactly(engine.reference().key(), console.reference().key());
        assertThat(unlinked.history().getLast().action()).isEqualTo("UNLINKED");
        assertThat(service.unlink("workspace", item.id(), linked.revision(), GoalItemKind.TASK, backport.reference().key())).isEqualTo(unlinked);
        assertThat(service.link("workspace", other.id(), shared.revision(), GoalItemKind.TASK, backport.reference().key()).links()).hasSize(2);
        assertThatThrownBy(() -> service.link("workspace", item.id(), unlinked.revision(), GoalItemKind.ISSUE, "org/repo#5")).hasMessageContaining("Only a pull request or a task");
    }

    @Test
    void aCloseRuleWaitsForTheWorkAndItsRunningTasksAndAFailureWaitsForTheRuleAgain()
    {
        WorkItemLink ticket = ticket();
        WorkItemView item = sourced(ticket);
        assertThat(item.closing()).isEmpty();

        WorkItemView asking = service.setCloseRule("workspace", item.id(), item.revision(), Optional.of(new CloseRule(CloseRule.Mode.ASK, Optional.empty(), true)));
        assertThat(asking.closing()).map(WorkItemClosing::detail).contains("Waiting until the work is done.");
        assertThat(asking.history().getLast().detail()).isEqualTo("Asks before closing DEMO-412 once the work is done");

        WorkItemLink backport = task("Backport the fix", GoalItemState.WORKING);
        WorkItemView linked = service.link("workspace", item.id(), asking.revision(), GoalItemKind.TASK, backport.reference().key());
        WorkItemView done = service.change("workspace", item.id(), decision(linked, WorkItemCommand.Action.FINISH, ""));
        assertThat(done.closing()).map(WorkItemClosing::detail).contains("Waiting on the task Backport the fix.");
        task("Backport the fix", GoalItemState.IDLE);
        assertThat(find(item.id()).closing()).map(WorkItemClosing::stage).as("an idle task has finished its turn").contains(WorkItemClosing.Stage.READY);

        service.receipt("workspace", item.id(), WorkItemService.CLOSE_FAILED + "1", "Could not close DEMO-412: Jira needs a status choice");
        assertThat(find(item.id()).closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.FAILED);
        WorkItemView auto = service.setCloseRule("workspace", item.id(), find(item.id()).revision(), Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.of("Done"), false)));
        assertThat(auto.closing()).map(WorkItemClosing::stage).as("setting the rule again tries again").contains(WorkItemClosing.Stage.READY);
        service.receipt("workspace", item.id(), WorkItemService.CLOSED + ticket.identity(), "Set DEMO-412 to Done");
        assertThat(find(item.id()).closing()).map(WorkItemClosing::detail).contains("Set DEMO-412 to Done");

        WorkItemView local = service.create("workspace", UUID.randomUUID().toString(), "Local only", WorkItem.Kind.DEVELOP, "", WorkItem.CompletionRule.ACCEPTED_RESULT);
        assertThatThrownBy(() -> service.setCloseRule("workspace", local.id(), local.revision(), Optional.of(new CloseRule(CloseRule.Mode.ASK, Optional.empty(), false))))
                .hasMessageContaining("Only work with an issue or ticket can close it");
    }

    @Test
    void askingFirstNeverWritesAndAFailedCloseWaitsForTheUsersClick()
    {
        WorkItemCloser closer = closer();
        WorkItemLink ticket = ticket();
        WorkItemView item = sourced(ticket);
        item = service.setCloseRule("workspace", item.id(), item.revision(), Optional.of(new CloseRule(CloseRule.Mode.ASK, Optional.empty(), true)));
        String id = service.change("workspace", item.id(), decision(item, WorkItemCommand.Action.FINISH, "")).id();
        assertThat(closer.waiting()).extracting(WorkItemView::id).containsExactly(id);
        closer.closeReady();
        verifyNoInteractions(jira);

        JiraIssue moved = mock(JiraIssue.class, withSettings().mockMaker(MockMakers.INLINE));
        when(moved.status()).thenReturn(new JiraDtos.Status("5", "Done", "done"));
        when(jira.canCloseWork(ticket.jiraSource().orElseThrow(), Optional.empty()))
                .thenThrow(new ResponseStatusException(HttpStatus.CONFLICT, "Jira does not offer Done for DEMO-412 now.")).thenReturn(true);
        when(jira.closeWork(ticket.jiraSource().orElseThrow(), Optional.empty())).thenThrow(new IllegalStateException("Jira did not answer")).thenReturn(Optional.of(moved));
        assertThatThrownBy(() -> closer.close("workspace", id)).hasMessageContaining("Jira does not offer Done");
        assertThat(find(id).closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.FAILED);
        assertThat(find(id).closing()).map(WorkItemClosing::detail).contains("Could not close DEMO-412: Jira does not offer Done for DEMO-412 now.");
        assertThat(saidOnTheTicket()).as("nothing is said on one that cannot move").isEmpty();
        assertThatThrownBy(() -> closer.close("workspace", id)).hasMessage("Jira did not answer");
        assertThat(closer.waiting()).hasSize(1);

        assertThat(closer.close("workspace", id).closing()).map(WorkItemClosing::detail).contains("Set DEMO-412 to Done, with a comment");
        assertThat(closer.waiting()).isEmpty();
        closer.close("workspace", id);
        assertThat(saidOnTheTicket()).as("the second try only moves it").containsExactly("The work is done.");
    }

    @Test
    void aTicketGetsNoSecondCommentAfterALostAnswerAndCloses()
    {
        WorkItemCloser closer = closer();
        jiraMoves();
        WorkItemView item = sourced(ticket());
        item = service.setCloseRule("workspace", item.id(), item.revision(), Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true)));
        String id = service.change("workspace", item.id(), decision(item, WorkItemCommand.Action.FINISH, "")).id();
        when(jira.comment(any(), any(), any(), any(), any(), any(), any())).thenThrow(new ResponseStatusException(HttpStatus.GATEWAY_TIMEOUT, "Jira did not answer in time"));
        closer.closeReady();
        assertThat(find(id).closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.FAILED);
        assertThat(closer.close("workspace", id).closing()).map(WorkItemClosing::detail).as("nobody knows of the comment").contains("Set DEMO-412 to Done");
        assertThat(saidOnTheTicket()).hasSize(1);
    }

    @Test
    void nothingIsSaidTwiceWhenShiftingStopsRightAfterIt()
    {
        WorkItemCloser closer = closer();
        WorkItemView item = sourced(issue(7));
        item = service.setCloseRule("workspace", item.id(), item.revision(), Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true)));
        String id = service.change("workspace", item.id(), decision(item, WorkItemCommand.Action.FINISH, "")).id();
        when(issues.comment("workspace", 7, "The work is done.")).thenThrow(new StoppedError());
        assertThatThrownBy(closer::closeReady).isInstanceOf(StoppedError.class);
        closer.closeReady();
        assertThat(find(id).closing()).map(WorkItemClosing::detail).contains("Closed #7");
        verify(issues, times(1)).comment(any(), anyInt(), any());
    }

    /** What a process that is killed never gets to answer. */
    private static class StoppedError
            extends Error {}

    /** The comments on tickets, in their order. */
    private List<String> saidOnTheTicket()
    {
        ArgumentCaptor<String> said = ArgumentCaptor.captor();
        verify(jira, atLeast(0)).comment(any(), any(), any(), said.capture(), any(), any(), any());
        return said.getAllValues();
    }

    @Test
    void closingByItselfTriesOnceAndCommentsOnAnIssueOnlyOnce()
    {
        WorkItemCloser closer = closer();
        WorkItemLink issue = GoalReferenceReader.issueLink(new HostedIssueSource("github.com", 43, "org/repo", 7, "https://github.com/org/repo/issues/7",
                "Flaky storage format test", "", NOW), NOW);
        WorkItemView item = sourced(issue);
        item = service.setCloseRule("workspace", item.id(), item.revision(), Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true)));
        String id = service.change("workspace", item.id(), decision(item, WorkItemCommand.Action.FINISH, "")).id();
        doThrow(new IllegalStateException("GitHub is unavailable")).doNothing().when(issues).close("workspace", 7);

        closer.closeReady();
        closer.closeReady();
        verify(issues, times(1)).close("workspace", 7);
        assertThat(closer.waiting()).extracting(WorkItemView::id).containsExactly(id);
        closer.dismiss("workspace", id);
        assertThat(closer.waiting()).isEmpty();

        assertThat(closer.close("workspace", id).closing()).map(WorkItemClosing::detail).contains("Closed #7, with a comment");
        verify(issues, times(2)).close("workspace", 7);
        verify(issues, times(1)).comment(eq("workspace"), eq(7), anyString());
    }

    @Test
    void finishedWorkStartsAgainAndMayCloseItsIssueOnceMore()
    {
        WorkItemCloser closer = closer();
        WorkItemLink issue = GoalReferenceReader.issueLink(new HostedIssueSource("github.com", 43, "org/repo", 7, "https://github.com/org/repo/issues/7",
                "Flaky storage format test", "", NOW), NOW);
        String id = attempted(issue, task());
        service.setCloseRule("workspace", id, find(id).revision(), Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true)));
        ended(id, 40, GoalItemState.MERGED);
        settle(closer, id);
        assertThat(find(id).state()).isEqualTo(WorkItem.State.DONE);
        assertThat(find(id).closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.CLOSED);

        // The issue was opened again on its page.
        service.requireStartable("workspace", issue.identity());
        assertThat(attempted(issue, task())).isEqualTo(id);
        assertThat(find(id).state()).isEqualTo(WorkItem.State.WORKING);
        assertThat(find(id).history()).filteredOn(event -> event.action().equals("REOPEN")).extracting(WorkItemEvent::detail).containsExactly("Started again");
        settle(closer, id);
        assertThat(find(id).state()).as("the old merge does not finish it again").isEqualTo(WorkItem.State.WORKING);
        assertThat(find(id).closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.WAITING);

        ended(id, 41, GoalItemState.MERGED);
        settle(closer, id);
        settle(closer, id);
        assertThat(find(id).state()).isEqualTo(WorkItem.State.DONE);
        verify(issues, times(2)).close("workspace", 7);
        verify(issues).comment("workspace", 7, "The work is done:\n- org/repo#40 merged: https://github.com/org/repo/pull/40");
        verify(issues).comment("workspace", 7, "The work is done:\n- org/repo#41 merged: https://github.com/org/repo/pull/41");
    }

    @Test
    void aStoppedStartLeavesTheWorkAsItStood()
    {
        WorkItemLink source = ticket();
        WorkItemLink.PullRequestUpdates updates = new WorkItemLink.PullRequestUpdates(true, false);
        AgentTask first = task();
        AgentTask stopped = task();
        String id = attempted(source, first);
        ended(id, 40, GoalItemState.MERGED);
        settle(closer(), id);
        WorkItem finished = store.find(id).orElseThrow();
        assertThat(finished.state()).isEqualTo(WorkItem.State.DONE);

        service.admitConfiguredAttempt(stopped.id(), source.identity(), Optional.of(finished.revision()), WorkItem.CompletionRule.MERGED_DELIVERY, Optional.of(updates),
                Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true)), () -> service.recordAttempt(stopped, source));
        assertThat(store.find(id).orElseThrow().state()).isEqualTo(WorkItem.State.WORKING);
        service.takeBack(stopped.id().toString());

        // Also with its revision, by which the words that came back are sent again.
        assertThat(store.find(id)).contains(finished);
        assertThat(service.forTask(stopped.id().toString())).isEmpty();
        assertThat(service.forTask(first.id().toString())).isPresent();

        // Something else was saved meanwhile, and that stays. What the start changed does not, or a merge from before would close the ticket by its rule.
        AgentTask again = task();
        service.admitConfiguredAttempt(again.id(), source.identity(), Optional.of(finished.revision()), WorkItem.CompletionRule.MERGED_DELIVERY, Optional.of(updates),
                Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true)), () -> service.recordAttempt(again, source));
        service.receipt("workspace", id, "note", "Seen on Home");
        service.takeBack(again.id().toString());
        WorkItem left = store.find(id).orElseThrow();
        assertThat(left.history()).last().extracting(WorkItemEvent::operationId).isEqualTo("note");
        assertThat(left.history().subList(0, finished.history().size())).isEqualTo(finished.history());
        assertThat(left.history()).hasSize(finished.history().size() + 1);
        assertThat(left).usingRecursiveComparison().ignoringFields("revision", "updatedAt", "history").isEqualTo(finished);
        assertThat(left.revision()).isGreaterThan(finished.revision());
        assertThat(service.forTask(again.id().toString())).isEmpty();
        service.takeBack(again.id().toString());
        assertThat(store.find(id)).contains(left);
    }

    @Test
    void workThatAStoppedStartMadeIsGoneAgainSoAnyRepositoryCanStartIt()
    {
        WorkItemLink source = ticket();
        AgentTask stopped = task();
        service.recordAttempt(stopped, source);
        service.takeBack(stopped.id().toString());
        assertThat(store.findByIdentity(source.identity())).isEmpty();
        assertThat(service.forTask(stopped.id().toString())).isEmpty();

        // The user did something with it meanwhile.
        AgentTask again = task();
        String id = attempted(source, again);
        service.receipt("workspace", id, "note", "Seen on Home");
        service.takeBack(again.id().toString());
        assertThat(store.find(id)).hasValueSatisfying(left -> {
            assertThat(left.state()).isEqualTo(WorkItem.State.PLANNED);
            assertThat(left.links()).containsExactly(source);
            assertThat(left.history()).extracting(WorkItemEvent::action).containsExactly("CREATED", left.history().getLast().action());
        });
    }

    @Test
    void anEarlierAttemptsMergeNeitherFinishesTheWorkNorClosesItsTicketWhileTheNextOneGoesOn()
    {
        WorkItemCloser closer = closer();
        WorkItemLink ticket = ticket();
        String id = attempted(ticket, task());
        service.setCloseRule("workspace", id, find(id).revision(), Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), false)));
        AgentTask next = task();
        attempted(ticket, next);
        when(references.goesOnWithout("workspace", next.id().toString(), ImmutableList.of("org/repo#40"))).thenReturn(true);

        // Shifting recorded the merge only after the next attempt began.
        ended(id, 40, GoalItemState.MERGED);
        settle(closer, id);
        assertThat(find(id).state()).isEqualTo(WorkItem.State.WORKING);
        verifyNoInteractions(jira);
        assertThat(service.goesOnWithout("workspace", id, "org/repo#40")).isTrue();
        assertThat(service.goesOnWithout("workspace", id, "org/repo#41")).isFalse();

        // What the next attempt merges finishes the work, and the ticket closes for it.
        jiraMoves();
        ended(id, 41, GoalItemState.MERGED);
        settle(closer, id);
        assertThat(find(id).state()).isEqualTo(WorkItem.State.DONE);
        verify(jira, times(1)).closeWork(any(), any());
    }

    @Test
    void onlyTheNewestAttemptsUnmergedPullRequestsCloseTheSource()
    {
        WorkItemCloser closer = closer();
        WorkItemLink ticket = ticket();
        String id = attempted(ticket, task());
        service.setCloseRule("workspace", id, find(id).revision(), Optional.of(new CloseRule(CloseRule.Mode.ASK, Optional.empty(), true, true)));
        AgentTask next = task();
        attempted(ticket, next);
        when(references.goesOnWithout("workspace", next.id().toString(), ImmutableList.of("org/repo#40"))).thenReturn(true);
        ended(id, 40, GoalItemState.ENDED);
        assertThat(find(id).closing()).map(WorkItemClosing::stage).as("the earlier attempt gave up, the next one goes on").contains(WorkItemClosing.Stage.WAITING);

        attempted(ticket, task());
        assertThat(find(id).closing()).map(WorkItemClosing::stage).as("what ended before an attempt began says nothing about it").contains(WorkItemClosing.Stage.WAITING);
        ended(id, 41, GoalItemState.ENDED);
        assertThat(find(id).closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.READY);
        jiraMoves();
        assertThat(closer.close("workspace", id).closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.CLOSED);
        assertThat(saidOnTheTicket()).containsExactly("The pull requests closed without merging:\n- org/repo#41 ended: https://github.com/org/repo/pull/41");

        // Nothing merged, so the work goes on. The next pull request may close the ticket once more.
        pull("org/repo#42", GoalItemState.WORKING);
        CloseRule rule = new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), false);
        assertThat(service.closeWith("workspace", ticket, GoalItemKind.PULL_REQUEST, "org/repo#42", rule, Optional.empty()).closing()).map(WorkItemClosing::detail)
                .contains("Waiting on org/repo#42.");
    }

    @Test
    void aCloseBelongsToThePullRequestWhoseEndLedToIt()
    {
        WorkItemLink ticket = ticket();
        String id = attempted(ticket, task());
        ended(id, 40, GoalItemState.MERGED);
        assertThat(closedAfter(id, 40)).isEmpty();
        service.receipt("workspace", id, WorkItemService.CLOSED + "first", "Set DEMO-412 to Done");
        assertThat(closedAfter(id, 40)).contains("closed:first");

        attempted(ticket, task());
        ended(id, 41, GoalItemState.ENDED);
        assertThat(closedAfter(id, 41)).as("the earlier close was not of this attempt").isEmpty();
        ended(id, 42, GoalItemState.MERGED);
        service.receipt("workspace", id, WorkItemService.CLOSED + "second", "Set DEMO-412 to Done");
        assertThat(closedAfter(id, 40)).contains("closed:first");
        assertThat(closedAfter(id, 41)).as("it had to wait for the next one").isEmpty();
        assertThat(closedAfter(id, 42)).contains("closed:second");

        attempted(ticket, task());
        service.receipt("workspace", id, WorkItemService.CLOSED + "third", "Set DEMO-412 to Done");
        assertThat(closedAfter(id, 42)).contains("closed:second");
        assertThat(closedAfter(id, 43)).as("one that merged after the work was finished by hand").isEmpty();
    }

    @Test
    void whatEndedBeforeTheWorkWasOpenedAgainNeitherFinishesItNorClosesItsTicket()
    {
        WorkItemCloser closer = closer();
        jiraMoves();
        WorkItemLink ticket = ticket();
        pull("org/repo#39", GoalItemState.ENDED);
        pull("org/repo#40", GoalItemState.MERGED);
        String id = with(sourced(ticket), "org/repo#39", "org/repo#40");
        // Nobody follows the pull requests of work that the user finished by hand.
        service.change("workspace", id, decision(find(id), WorkItemCommand.Action.FINISH, ""));

        // The task has no pull request yet.
        task("Limit by plan", GoalItemState.IDLE);
        service.closeWith("workspace", ticket, GoalItemKind.TASK, TASK_KEY, new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true, true), Optional.empty());
        for (int round = 0; round < 2; round++) {
            service.receipt("workspace", id, "unmerged:org/repo#39", "Pull request #39 closed without merging");
            service.receipt("workspace", id, "merged:org/repo#40", "Pull request #40 merged");
            settle(closer, id);
            assertThat(find(id).state()).isEqualTo(WorkItem.State.WORKING);
            assertThat(find(id).closing()).map(WorkItemClosing::detail).contains("Waiting until the work is done.");
            verify(jira, times(round)).closeWork(any(), any());

            ended(id, 41 + round, GoalItemState.MERGED);
            settle(closer, id);
            assertThat(find(id).state()).isEqualTo(WorkItem.State.DONE);
            // The user opens it again themselves.
            service.change("workspace", id, decision(find(id), WorkItemCommand.Action.REOPEN, "Fails again"));
        }
        for (int number : ImmutableList.of(41, 42)) {
            String comment = "The work is done:\n- org/repo#%1$s merged: https://github.com/org/repo/pull/%1$s".formatted(number);
            assertThat(saidOnTheTicket()).contains(comment);
        }
    }

    @Test
    void anIssueThatItsPullRequestClosedIsNotCalledADoingOfShiftings()
    {
        WorkItemCloser closer = closer();
        when(issues.preview(eq("workspace"), anyInt())).thenReturn(preview("closed"));
        assertThat(closer.close("workspace", finished(issue(7), false)).closing()).map(WorkItemClosing::detail).contains("#7 is already done");
        assertThat(closer.close("workspace", finished(issue(8), true)).closing()).map(WorkItemClosing::detail).contains("Commented on #8, which was closed already");
        verify(issues, never()).close(anyString(), anyInt());
    }

    /** Finished work with a rule that closes its source. */
    private String finished(WorkItemLink source, boolean comment)
    {
        WorkItemView item = sourced(source);
        item = service.setCloseRule("workspace", item.id(), item.revision(), Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), comment)));
        return service.change("workspace", item.id(), decision(item, WorkItemCommand.Action.FINISH, "")).id();
    }

    private Optional<String> closedAfter(String id, int number)
    {
        return WorkItemService.closedAfter(store.find(id).orElseThrow(), "org/repo#" + number).map(WorkItemEvent::operationId);
    }

    /** Starts {@code task} for the source and returns the work it is an attempt of. */
    private String attempted(WorkItemLink source, AgentTask task)
    {
        service.recordAttempt(task, source);
        return store.findByIdentity(source.identity()).orElseThrow().id();
    }

    /** A pull request of the work that merged or closed, as a refresh links it and records its end. */
    private void ended(String id, int number, GoalItemState state)
    {
        WorkItemLink pull = pull(number, state);
        service.link("workspace", id, find(id).revision(), GoalItemKind.PULL_REQUEST, pull.reference().key());
        service.receipt("workspace", id, (state == GoalItemState.MERGED ? "merged:" : "unmerged:") + pull.reference().key(), "Pull request #" + number + " ended");
    }

    private void settle(WorkItemCloser closer, String id)
    {
        service.deliver("workspace", id);
        closer.closeIfReady("workspace", id);
    }

    @Test
    void aPullRequestGivesItsTicketARuleAndClosesItAlsoAfterAnEarlierOneDid()
    {
        WorkItemCloser closer = closer();
        jiraMoves();
        WorkItemLink ticket = ticket();
        pull("org/repo#40", GoalItemState.WORKING);
        CloseRule rule = new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true);
        WorkItemView made = service.closeWith("workspace", ticket, GoalItemKind.PULL_REQUEST, "org/repo#40", rule, Optional.empty());
        assertThat(made.title()).isEqualTo("Timestamp filter fails");
        assertThat(made.links()).extracting(GoalItemView::key).containsExactly(ticket.reference().key(), "org/repo#40");
        assertThat(made.closing()).map(WorkItemClosing::detail).contains("Waiting on org/repo#40.");
        assertThat(service.closeWith("workspace", ticket, GoalItemKind.PULL_REQUEST, "org/repo#40", rule, Optional.empty())).as("The same again changes nothing").isEqualTo(made);
        String id = made.id();
        merged(id, "org/repo#40");
        settle(closer, id);
        assertThat(find(id).closing()).map(WorkItemClosing::detail).contains("Set DEMO-412 to Done, with a comment");

        // The ticket was opened again, and a task that did not start from it works on it.
        pull("org/repo#41", GoalItemState.WORKING);
        WorkItemView again = service.closeWith("workspace", ticket, GoalItemKind.PULL_REQUEST, "org/repo#41", rule,
                Optional.of(new WorkItemService.InTurn("task", "t1", Instant.EPOCH)));
        assertThat(again.id()).isEqualTo(id);
        assertThat(again.state()).isEqualTo(WorkItem.State.WORKING);
        assertThat(again.closing()).map(WorkItemClosing::detail).contains("Waiting on org/repo#41.");
        assertThat(again.history().getLast().operationId()).as("the same rule is a new one here, which its conversation shows").startsWith("turn:t1:");
        settle(closer, id);
        verify(jira, times(1)).closeWork(any(), any());

        merged(id, "org/repo#41");
        settle(closer, id);
        settle(closer, id);
        assertThat(find(id).closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.CLOSED);
        verify(jira, times(2)).closeWork(any(), any());
        assertThat(saidOnTheTicket()).containsExactly("The work is done:\n- org/repo#40 merged: https://github.com/org/repo/pull/40",
                "The work is done:\n- org/repo#41 merged: https://github.com/org/repo/pull/41");
        assertThat(closedAfter(id, 40)).isPresent().isNotEqualTo(closedAfter(id, 41));
    }

    @Test
    void whatWaitedForAPullRequestWaitsForTheOneThatTookItsPlace()
    {
        WorkItemCloser closer = closer();
        jiraMoves();
        pull("org/repo#40", GoalItemState.WORKING);
        String id = service.closeWith("workspace", ticket(), GoalItemKind.PULL_REQUEST, "org/repo#40", new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), false),
                Optional.empty()).id();
        pull("org/repo#41", GoalItemState.WORKING);
        service.pullRequestReplaced("workspace", "org/repo#40", "org/repo#41");
        service.pullRequestReplaced("workspace", "org/repo#40", "org/repo#41");
        ended(id, 40, GoalItemState.ENDED);
        settle(closer, id);
        assertThat(find(id).closing()).map(WorkItemClosing::detail).contains("Waiting on org/repo#41.");
        merged(id, "org/repo#41");
        settle(closer, id);
        assertThat(find(id).closing()).map(WorkItemClosing::detail).contains("Set DEMO-412 to Done");
    }

    @Test
    void aRuleThatComesAfterTheMergeActsOnIt()
    {
        WorkItemCloser closer = closer();
        jiraMoves();
        WorkItemLink ticket = ticket();
        String id = attempted(ticket, task());
        ended(id, 40, GoalItemState.MERGED);
        settle(closer, id);
        verifyNoInteractions(jira);

        CloseRule rule = new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), false);
        WorkItemView ruled = service.closeWith("workspace", ticket, GoalItemKind.PULL_REQUEST, "org/repo#40", rule, Optional.empty());
        assertThat(ruled.state()).isEqualTo(WorkItem.State.DONE);
        assertThat(ruled.closing()).map(WorkItemClosing::detail).contains("All linked work is done. Shifting closes DEMO-412 the next time it reads your pull requests.");
        closer.closeReady();
        assertThat(find(id).closing()).map(WorkItemClosing::detail).contains("Set DEMO-412 to Done");
    }

    @Test
    void aTicketThatSomebodyElseFinishedSaysSoAndClaimsNoComment()
    {
        WorkItemCloser closer = closer();
        WorkItemLink ticket = ticket();
        WorkItemView item = sourced(ticket);
        item = service.setCloseRule("workspace", item.id(), item.revision(), Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true)));
        String id = service.change("workspace", item.id(), decision(item, WorkItemCommand.Action.FINISH, "")).id();
        when(jira.canCloseWork(any(), any())).thenThrow(new IllegalStateException("Jira did not answer")).thenReturn(false);
        closer.closeReady();
        assertThat(find(id).closing()).map(WorkItemClosing::stage).contains(WorkItemClosing.Stage.FAILED);

        // Shifting reads it again after the user moved it by hand.
        jiraSays(ticket, GoalItemState.ENDED);
        assertThat(find(id).closing()).hasValueSatisfying(closing -> {
            assertThat(closing.stage()).isEqualTo(WorkItemClosing.Stage.CLOSED);
            assertThat(closing.detail()).isEqualTo("DEMO-412 is already done");
        });
        assertThat(closer.waiting()).isEmpty();

        // Or only Jira knows it by now.
        jiraSays(ticket, GoalItemState.WORKING);
        assertThat(closer.close("workspace", id).closing()).map(WorkItemClosing::detail).contains("DEMO-412 is already done");
    }

    @Test
    void aTicketThatWasDoneAtTheMergeStaysOpenOnceSomebodyOpensItAgain()
    {
        WorkItemCloser closer = closer();
        WorkItemLink ticket = ticket();
        String id = attempted(ticket, task());
        service.setCloseRule("workspace", id, find(id).revision(), Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true)));
        jiraSays(ticket, GoalItemState.ENDED);
        ended(id, 40, GoalItemState.MERGED);
        settle(closer, id);

        jiraSays(ticket, GoalItemState.WORKING);
        closer.closeReady();
        assertThat(find(id).closing()).map(WorkItemClosing::detail).contains("DEMO-412 is already done");
        verifyNoInteractions(jira);
    }

    @Test
    void aCommentThatEveryoneReadsNamesNoPrivatePullRequest()
    {
        WorkItemCloser closer = closer();
        Workspace internal = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(internal.id()).thenReturn("internal");
        RepoRef repository = RepoRef.of("org", "internal");
        when(internal.monitoredRepository()).thenReturn(repository);
        Workspace open = workspaces.findById("workspace").orElseThrow();
        when(workspaces.findAll()).thenReturn(ImmutableList.of(open, internal));
        when(workspaces.findHostingRepositoryId("workspace")).thenReturn(Optional.of(1L));
        when(workspaces.findHostingRepositoryId("internal")).thenReturn(Optional.of(2L));
        when(identities.visibility(1)).thenReturn(RepositoryVisibility.PUBLIC);
        when(identities.visibility(2)).thenReturn(RepositoryVisibility.PRIVATE);
        pull("org/repo#40", GoalItemState.WORKING);
        pull("org/internal#5", GoalItemState.MERGED);
        pull("org/gone#6", GoalItemState.MERGED);
        WorkItemLink issue = issue(7);
        String here = "The work is done:\n- org/repo#40 merged: https://github.com/org/repo/pull/40";
        String all = here + "\n- org/internal#5 merged: https://github.com/org/internal/pull/5\n- org/gone#6 merged: https://github.com/org/gone/pull/6";
        String id = with(sourced(issue), "org/repo#40", "org/internal#5", "org/gone#6");

        assertThat(says(closer, id)).as("an open one reads as it will, and nobody knows who can read the last one's repository").isEqualTo(here);
        when(identities.visibility(2)).thenReturn(RepositoryVisibility.INTERNAL);
        when(identities.visibility(1)).thenReturn(RepositoryVisibility.UNKNOWN);
        assertThat(says(closer, id)).isEqualTo(here);
        when(identities.visibility(1)).thenReturn(RepositoryVisibility.PRIVATE);
        assertThat(says(closer, id)).as("only those who can read the issue read it").isEqualTo(all);
        assertThat(says(closer, with(sourced(ticket()), "org/repo#40", "org/internal#5", "org/gone#6"))).as("a ticket is for the people of its site").isEqualTo(all);
        when(identities.visibility(1)).thenReturn(RepositoryVisibility.PUBLIC);
        when(identities.visibility(2)).thenReturn(RepositoryVisibility.PUBLIC);
        assertThat(says(closer, id)).isEqualTo(here + "\n- org/internal#5 merged: https://github.com/org/internal/pull/5");

        String only = with(sourced(issue(8)), "org/gone#6");
        service.setCloseRule("workspace", only, find(only).revision(), Optional.of(new CloseRule(CloseRule.Mode.ASK, Optional.empty(), true)));
        service.change("workspace", only, decision(find(only), WorkItemCommand.Action.FINISH, ""));
        assertThat(closer.close("workspace", only).closing()).map(WorkItemClosing::detail).contains("Closed #8, with a comment");
        verify(issues).comment("workspace", 8, "The work is done.");
    }

    @Test
    void anIssueGetsNoSecondCommentAfterALostAnswer()
    {
        WorkItemCloser closer = closer();
        WorkItemView item = sourced(issue(7));
        item = service.setCloseRule("workspace", item.id(), item.revision(), Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true)));
        String id = service.change("workspace", item.id(), decision(item, WorkItemCommand.Action.FINISH, "")).id();
        when(issues.comment("workspace", 7, "The work is done.")).thenThrow(new HostingFailure(HostingFailure.Kind.RATE_LIMITED, "Too many requests"))
                .thenThrow(new HostingFailure(HostingFailure.Kind.UNAVAILABLE, "GitHub did not answer"));

        closer.closeReady();
        assertThatThrownBy(() -> closer.close("workspace", id)).as("nothing was posted, so it goes out").hasMessage("GitHub did not answer");
        assertThat(closer.close("workspace", id).closing()).map(WorkItemClosing::detail).as("it may be there").contains("Closed #7");
        verify(issues, times(2)).comment("workspace", 7, "The work is done.");
    }

    @Test
    void aTaskGivesItsTicketARuleUnlessItIsTheWorkOfAnother()
    {
        WorkItemLink ticket = ticket();
        task("Fix the filter", GoalItemState.IDLE);
        CloseRule rule = new CloseRule(CloseRule.Mode.AUTO, Optional.of("Done"), false);
        WorkItemView made = service.closeWith("workspace", ticket, GoalItemKind.TASK, TASK_KEY, rule, Optional.empty());
        assertThat(made.links()).extracting(GoalItemView::key).containsExactly(ticket.reference().key(), TASK_KEY);
        assertThat(made.closing()).map(WorkItemClosing::detail).contains("Waiting until the work is done.");

        WorkItemLink other = GoalReferenceReader.jiraLink(new JiraIssueSource("connection", "cloud", "11", "DEMO-413", "https://example.atlassian.net/browse/DEMO-413",
                "Another ticket", "", NOW), NOW);
        assertThatThrownBy(() -> service.closeWith("workspace", other, GoalItemKind.TASK, TASK_KEY, rule, Optional.empty()))
                .hasMessageContaining("This task is the work of Timestamp filter fails. Link its pull request instead.");
    }

    @Test
    void oneMergeTellsTheTicketOnceWhenBothTheStartAndTheRuleComment()
    {
        WorkItemCloser closer = closer();
        WorkItemLink ticket = ticket();
        String url = "https://github.com/org/repo/pull/40";
        WorkItemLink attempt = task("Fix the filter", GoalItemState.IDLE);
        pull("org/repo#40", GoalItemState.MERGED);
        WorkItemView item = sourced(ticket);
        item = service.link("workspace", item.id(), item.revision(), GoalItemKind.TASK, TASK_KEY);
        item = service.link("workspace", item.id(), item.revision(), GoalItemKind.PULL_REQUEST, "org/repo#40");
        item = service.setCloseRule("workspace", item.id(), item.revision(), Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), true)));
        service.receipt("workspace", item.id(), WorkItemService.update(attempt.reference().key(), "merged", url) + WorkItemService.POSTED, "Posted an update.");
        String id = service.change("workspace", item.id(), decision(find(item.id()), WorkItemCommand.Action.FINISH, "")).id();
        jiraMoves();

        closer.closeReady();
        verify(jira).closeWork(ticket.jiraSource().orElseThrow(), Optional.empty());
        assertThat(saidOnTheTicket()).isEmpty();
        assertThat(find(id).closing()).map(WorkItemClosing::detail).as("the ticket has that comment").contains("Set DEMO-412 to Done, with a comment");
    }

    @Test
    void aTicketOfASiteThatTheUserLimitedIsNotClosedAndSaysWhy()
    {
        WorkItemCloser closer = closer();
        WorkItemView item = sourced(ticket());
        item = service.setCloseRule("workspace", item.id(), item.revision(), Optional.of(new CloseRule(CloseRule.Mode.AUTO, Optional.empty(), false)));
        String id = service.change("workspace", item.id(), decision(item, WorkItemCommand.Action.FINISH, "")).id();
        doThrow(new IllegalArgumentException("Your settings keep this site out of org/repo")).when(jira).requireAllowed("workspace", "cloud");
        closer.closeReady();
        verify(jira, never()).closeWork(any(), any());
        assertThat(find(id).closing()).map(WorkItemClosing::detail).contains("Could not close DEMO-412: Your settings keep this site out of org/repo");
    }

    private void pull(String key, GoalItemState state)
    {
        WorkItemLink link = link(GoalItemKind.PULL_REQUEST, key, "PULL_REQUEST:github.com:" + key);
        when(references.requireLink("workspace", GoalItemKind.PULL_REQUEST, key)).thenReturn(link);
        when(references.view("workspace", link.reference())).thenReturn(new GoalItemView(GoalItemKind.PULL_REQUEST, key, key.substring(key.indexOf('#')), "Fix bug", state,
                state.name(), false, Optional.of("https://github.com/" + key.replace("#", "/pull/")), Optional.empty(), Optional.of(NOW), Optional.empty()));
    }

    /** A pull request that merged, as a refresh records it. */
    private void merged(String id, String key)
    {
        pull(key, GoalItemState.MERGED);
        service.receipt("workspace", id, "merged:" + key, "Pull request merged");
    }

    private String with(WorkItemView item, String... pulls)
    {
        for (String pull : pulls) {
            service.link("workspace", item.id(), find(item.id()).revision(), GoalItemKind.PULL_REQUEST, pull);
        }
        return item.id();
    }

    private String says(WorkItemCloser closer, String id)
    {
        WorkItemView item = find(id);
        return closer.comment(item, WorkItemService.currentPulls(item.links(), item.history()));
    }

    /** What is saved of a ticket. */
    private void jiraSays(WorkItemLink ticket, GoalItemState state)
    {
        when(references.view("workspace", ticket.reference())).thenReturn(new GoalItemView(GoalItemKind.JIRA, ticket.reference().key(), "DEMO-412", "Timestamp filter fails",
                state, state.name(), false, Optional.empty(), Optional.empty(), Optional.of(NOW), Optional.empty()));
    }

    /** Work whose issue or ticket is its source, as publishing local work makes it. */
    private WorkItemView sourced(WorkItemLink source)
    {
        String id = UUID.randomUUID().toString();
        service.create("workspace", id, source.reference().title(), WorkItem.Kind.DEVELOP, "", WorkItem.CompletionRule.MERGED_DELIVERY);
        return service.published("workspace", id, source, "publish-" + id);
    }

    private WorkItemCloser closer()
    {
        Workspace workspace = workspaces.findById("workspace").orElseThrow();
        when(workspace.id()).thenReturn("workspace");
        RepoRef repository = RepoRef.of("org", "repo");
        when(workspace.monitoredRepository()).thenReturn(repository);
        when(workspaces.findAll()).thenReturn(ImmutableList.of(workspace));
        when(issues.preview(eq("workspace"), anyInt())).thenReturn(preview("open"));
        return new WorkItemCloser(service, workspaces, jira, issues, identities);
    }

    private static HostedIssuePreview preview(String state)
    {
        return new HostedIssuePreview(43, "Flaky test", "", "ana", ImmutableList.of(), NOW, state, false, "https://github.com/org/repo/issues/7", "", false);
    }

    /** Has Jira move a ticket to Done, as {@link JiraService#closeWork} tells it. */
    private void jiraMoves()
    {
        JiraIssue moved = mock(JiraIssue.class, withSettings().mockMaker(MockMakers.INLINE));
        when(moved.status()).thenReturn(new JiraDtos.Status("5", "Done", "done"));
        when(jira.canCloseWork(any(), any())).thenReturn(true);
        when(jira.closeWork(any(), any())).thenReturn(Optional.of(moved));
    }

    private static WorkItemLink issue(int number)
    {
        return GoalReferenceReader.issueLink(new HostedIssueSource("github.com", 40 + number, "org/repo", number, "https://github.com/org/repo/issues/" + number, "Flaky test",
                "", NOW), NOW);
    }

    private WorkItemLink ticket()
    {
        WorkItemLink ticket = GoalReferenceReader.jiraLink(new JiraIssueSource("connection", "cloud", "10", "DEMO-412", "https://example.atlassian.net/browse/DEMO-412",
                "Timestamp filter fails", "", NOW), NOW);
        when(references.requireLink("workspace", GoalItemKind.JIRA, ticket.reference().key())).thenReturn(ticket);
        return ticket;
    }

    /** A task link whose view reads in {@code state}; the same key each call, so a test can change its state. */
    private WorkItemLink task(String title, GoalItemState state)
    {
        WorkItemLink link = link(GoalItemKind.TASK, TASK_KEY, "TASK:" + TASK_KEY);
        when(references.requireLink("workspace", GoalItemKind.TASK, TASK_KEY)).thenReturn(link);
        when(references.view("workspace", link.reference())).thenReturn(new GoalItemView(GoalItemKind.TASK, TASK_KEY, "Task", title, state,
                state == GoalItemState.WORKING ? "Running" : "Idle", false, Optional.empty(), Optional.empty(), Optional.of(NOW), Optional.empty()));
        return link;
    }

    @Test
    void contextualReferencesRecordOnlyActualChangesAndKeepSourcesAndPlanningIndependent()
    {
        WorkItemLink source = link(GoalItemKind.ISSUE, "org/repo#5", "ISSUE:github.com:5");
        when(references.requireLink("workspace", GoalItemKind.ISSUE, source.reference().key())).thenReturn(source);
        WorkItemView item = service.joinEpic("workspace", EPIC, GoalItemKind.ISSUE, source.reference().key()).item();
        WorkItemView assigned = service.joinLocalEpic("workspace", EPIC, item.id()).item();
        WorkItemView blocker = epicWork(EPIC, "Related preparation");
        service.change("workspace", item.id(), arrange(assigned, WorkItemCommand.Action.BLOCK, Optional.empty(), blocker.id()));
        WorkItem before = service.requireItem("workspace", item.id());
        List<WorkItemContextLink> links = ImmutableList.of(new WorkItemContextLink(blocker.id(), blocker.title()),
                new WorkItemContextLink("ISSUE:github.com:9", "Related report"));

        WorkItemView linked = service.changeContextLinks("workspace", item.id(), before.revision(), links, "Linked related reports");

        assertThat(linked.contextLinks()).containsExactlyElementsOf(links);
        assertThat(linked.history().getLast().action()).isEqualTo("CONTEXT_UPDATED");
        assertThat(linked.history().getLast().detail()).isEqualTo("Linked related reports");
        assertThat(service.requireItem("workspace", item.id())).usingRecursiveComparison().ignoringFields("revision", "history", "updatedAt", "contextLinks")
                .isEqualTo(before);
        assertThat(store.findByIdentity(source.identity())).map(WorkItem::id).contains(item.id());
        assertThat(store.findByIdentity("ISSUE:github.com:9")).as("contextual references do not own sources").isEmpty();
        assertThat(service.changeContextLinks("workspace", item.id(), before.revision(), links, "Retried")).isEqualTo(linked);
        assertThatThrownBy(() -> service.changeContextLinks("workspace", item.id(), before.revision(), ImmutableList.of(), "Unlink"))
                .hasMessageContaining("Work item changed");
        assertThatThrownBy(() -> service.changeContextLinks("other", item.id(), linked.revision(), links, "Elsewhere"))
                .hasMessageContaining("belongs to workspace workspace");

        WorkItemView unlinked = service.changeContextLinks("workspace", item.id(), linked.revision(), ImmutableList.of(), "Unlinked related reports");
        assertThat(unlinked.contextLinks()).isEmpty();
        assertThat(unlinked.history()).hasSize(before.history().size() + 2);
        assertThat(unlinked.links()).isEqualTo(linked.links());
        assertThat(unlinked.epicId()).isEqualTo(linked.epicId());
        assertThat(unlinked.blockedBy()).isEqualTo(linked.blockedBy());
        assertThat(service.changeContextLinks("workspace", item.id(), linked.revision(), ImmutableList.of(), "Retried")).isEqualTo(unlinked);
    }

    @Test
    void contextualReferencesSurviveOrdinaryDecisionsMembershipChangesAndPublication()
    {
        WorkItemView item = service.create("workspace", UUID.randomUUID().toString(), "Private work", WorkItem.Kind.DEVELOP,
                "Retain all context", WorkItem.CompletionRule.MERGED_DELIVERY);
        List<WorkItemContextLink> links = ImmutableList.of(new WorkItemContextLink("ISSUE:github.com:9", "Related report"));
        WorkItemView linked = service.changeContextLinks("workspace", item.id(), item.revision(), links, "Linked related report");
        service.change("workspace", item.id(), arrange(linked, WorkItemCommand.Action.PRIORITIZE, Optional.of(WorkItem.Priority.HIGH), ""));
        service.receipt("workspace", item.id(), "receipt-1", "Useful investigation");
        service.joinLocalEpic("workspace", EPIC, item.id());
        WorkItemView sibling = epicWork(EPIC, "Another piece");
        service.orderEpic("workspace", EPIC, ImmutableList.of(sibling.id(), item.id()));
        service.removeFromEpic("workspace", item.id());
        WorkItemLink source = GoalReferenceReader.issueLink(new HostedIssueSource("github.com", 43, "org/repo", 7,
                "https://github.com/org/repo/issues/7", item.title(), item.acceptanceCriteria(), NOW), NOW);
        service.beginPublication("workspace", item.id(), find(item.id()).revision(), "publication-1", "GITHUB:org/repo");

        assertThat(service.published("workspace", item.id(), source, "publication-1").contextLinks()).containsExactlyElementsOf(links);
        assertThat(store.findByIdentity(source.identity())).map(WorkItem::contextLinks).contains(links);
    }

    @Test
    void oneSourceTaskAndPullRemainOneOutcomeAndMissingEvidenceNeverCompletesIt()
    {
        WorkItemLink issue = link(GoalItemKind.ISSUE, "org/repo#1", "ISSUE:github.com:42");
        WorkItemLink task = link(GoalItemKind.TASK, UUID.randomUUID().toString(), "TASK:attempt");
        WorkItemLink pull = link(GoalItemKind.PULL_REQUEST, "org/repo#2", "PULL_REQUEST:github.com:org/repo#2");
        for (WorkItemLink link : ImmutableList.of(issue, task, pull)) {
            when(references.requireLink("workspace", link.reference().kind(), link.reference().key())).thenReturn(link);
            when(references.related("workspace", link)).thenReturn(ImmutableList.of(issue, task, pull));
        }
        WorkItemView first = service.joinEpic("workspace", EPIC, GoalItemKind.ISSUE, issue.reference().key()).item();
        WorkItemView retry = service.joinEpic("workspace", EPIC, GoalItemKind.TASK, task.reference().key()).item();
        service.joinEpic("workspace", EPIC, GoalItemKind.PULL_REQUEST, pull.reference().key());
        assertThat(retry.id()).isEqualTo(first.id());
        assertThat(service.list("workspace")).hasSize(1);
        assertThat(retry.links()).hasSize(3);
        assertThat(retry.state()).isEqualTo(WorkItem.State.WORKING);
        assertThat(retry.revision()).isEqualTo(first.revision());
    }

    @Test
    void theWorkPicksUpThePullRequestItsTaskPublishedUntilItIsConcluded()
    {
        WorkItemLink issue = link(GoalItemKind.ISSUE, "org/repo#31252", "ISSUE:github.com:42");
        WorkItemLink task = link(GoalItemKind.TASK, "task-1", "TASK:task-1");
        WorkItemLink pull = link(GoalItemKind.PULL_REQUEST, "org/repo#31260", "PULL_REQUEST:github.com:org/repo#31260");
        when(references.requireLink("workspace", GoalItemKind.ISSUE, "org/repo#31252")).thenReturn(issue);
        when(references.related("workspace", issue)).thenReturn(ImmutableList.of(issue, task));
        WorkItemView working = service.joinEpic("workspace", EPIC, GoalItemKind.ISSUE, "org/repo#31252").item();
        String id = working.id();
        assertThat(working.links()).hasSize(2);

        when(references.related("workspace", task)).thenReturn(ImmutableList.of(task, issue));
        assertThat(service.linkRelated("workspace", id)).as("nothing new was published").isEqualTo(working);
        when(references.related("workspace", task)).thenReturn(ImmutableList.of(task, issue, pull));
        WorkItemView published = service.linkRelated("workspace", id);
        assertThat(published.links()).extracting(GoalItemView::key).containsExactly("org/repo#31252", "task-1", "org/repo#31260");
        assertThat(service.linkRelated("workspace", id)).isEqualTo(published);

        WorkItemView dropped = service.change("workspace", id, decision(published, WorkItemCommand.Action.DROP, "Not now"));
        WorkItemLink later = link(GoalItemKind.PULL_REQUEST, "org/repo#31270", "PULL_REQUEST:github.com:org/repo#31270");
        when(references.related("workspace", task)).thenReturn(ImmutableList.of(task, issue, pull, later));
        assertThat(service.linkRelated("workspace", id)).as("concluded work keeps the evidence it was decided on").isEqualTo(dropped);
    }

    @Test
    void aTaskResultIsRecordedOncePerTurnAndLeavesTheStateToTheUser()
    {
        String id = UUID.randomUUID().toString();
        service.create("workspace", id, "Fix the checkpoint", WorkItem.Kind.DEVELOP, "Rows survive", WorkItem.CompletionRule.MERGED_DELIVERY);
        service.receipt("workspace", id, "turn:1", "Task turn finished: the new test passes");
        service.receipt("workspace", id, "turn:1", "Task turn finished: the new test passes");
        WorkItemView item = service.list("workspace").getFirst();
        assertThat(item.history()).filteredOn(event -> event.action().equals("RECEIPT")).singleElement()
                .satisfies(event -> assertThat(event.detail()).isEqualTo("Task turn finished: the new test passes"));
        assertThat(item.state()).isEqualTo(WorkItem.State.PLANNED);
    }

    @Test
    void acceptsLearningOnceRejectsStaleEditsAndRetainsHistoryOnReopen()
    {
        String id = UUID.randomUUID().toString();
        WorkItemView created = service.create("workspace", id, "Learn the code", WorkItem.Kind.LEARN, "Explain the call path", WorkItem.CompletionRule.ACCEPTED_RESULT);
        assertThat(service.create("workspace", id, "Learn the code", WorkItem.Kind.LEARN, "Explain the call path", WorkItem.CompletionRule.ACCEPTED_RESULT))
                .isEqualTo(created);
        WorkItemCommand accept = decision(created, WorkItemCommand.Action.ACCEPT, "Reviewed the saved call-path notes");
        WorkItemView done = service.change("workspace", id, accept);
        assertThat(done.state()).isEqualTo(WorkItem.State.DONE);
        assertThat(service.change("workspace", id, accept)).isEqualTo(done);
        assertThatThrownBy(() -> service.change("workspace", id, decision(created, WorkItemCommand.Action.DROP, "stale"))).hasMessageContaining("changed");
        WorkItemView reopened = service.change("workspace", id, decision(done, WorkItemCommand.Action.REOPEN, "Investigate another path"));
        assertThat(reopened.history()).hasSize(3);
        assertThat(reopened.history().get(1).detail()).contains("Reviewed the saved call-path notes");
        assertThatThrownBy(() -> service.change("other", id, decision(reopened, WorkItemCommand.Action.DROP, "wrong workspace")))
                .hasMessageContaining("belongs to workspace");
    }

    @ParameterizedTest
    @EnumSource(value = WorkItem.State.class, names = {"PLANNED", "WORKING", "DROPPED"})
    void explicitlyFinishesOpenOrClosedWorkWithoutChangingItsScope(WorkItem.State state)
    {
        WorkItemView item = epicWork(EPIC, "Fix the reader");
        if (state != WorkItem.State.PLANNED) {
            WorkItemCommand.Action action = state == WorkItem.State.WORKING ? WorkItemCommand.Action.BEGIN : WorkItemCommand.Action.DROP;
            item = service.change("workspace", item.id(), decision(item, action, "Closed by user"));
        }

        WorkItemView finished = service.change("workspace", item.id(), decision(item, WorkItemCommand.Action.FINISH, ""));

        assertThat(finished.state()).isEqualTo(WorkItem.State.DONE);
        assertThat(finished.revision()).isEqualTo(item.revision() + 1);
        assertThat(finished.title()).isEqualTo(item.title());
        assertThat(finished.acceptanceCriteria()).isEmpty();
        assertThat(finished.completionRule()).isEqualTo(WorkItem.CompletionRule.MERGED_DELIVERY);
        assertThat(finished.epicId()).isEqualTo(item.epicId());
        assertThat(finished.history()).startsWith(item.history().toArray(WorkItemEvent[]::new));
        assertThat(finished.history().getLast().action()).isEqualTo("FINISH");
        assertThat(finished.history().getLast().detail()).isEqualTo("Marked finished by user");
    }

    @Test
    void finishingRetainsAttemptsAndUsesTheExistingRevisionAndReplayGuards()
    {
        WorkItemView created = service.create("workspace", UUID.randomUUID().toString(), "Learn the code", WorkItem.Kind.LEARN, "Explain the call path",
                WorkItem.CompletionRule.ACCEPTED_RESULT);
        service.persistAttempt(task(), created.id());
        WorkItemView working = find(created.id());
        WorkItemCommand finish = decision(working, WorkItemCommand.Action.FINISH, "Marked finished by user");
        assertThatThrownBy(() -> service.change("other", created.id(), finish)).hasMessageContaining("belongs to workspace");
        assertThatThrownBy(() -> service.change("workspace", created.id(), decision(created, WorkItemCommand.Action.FINISH, ""))).hasMessageContaining("changed");

        WorkItemView finished = service.change("workspace", created.id(), finish);

        assertThat(finished.links()).isEqualTo(working.links());
        assertThat(finished.acceptanceCriteria()).isEqualTo(working.acceptanceCriteria());
        assertThat(finished.completionRule()).isEqualTo(WorkItem.CompletionRule.ACCEPTED_RESULT);
        assertThat(service.change("workspace", created.id(), finish)).isEqualTo(finished);
        assertThatThrownBy(() -> service.change("workspace", created.id(), decision(finished, WorkItemCommand.Action.FINISH, "")))
                .hasMessageContaining("already finished");
        WorkItemView reopened = service.change("workspace", created.id(), decision(finished, WorkItemCommand.Action.REOPEN, "Investigate another path"));
        assertThat(reopened.state()).isEqualTo(WorkItem.State.WORKING);
        assertThat(reopened.history().get(reopened.history().size() - 2).action()).isEqualTo("FINISH");
    }

    @Test
    void anAbandonedPullRequestNeitherDeliversNorBlocksTheOneThatReplacedIt()
    {
        WorkItemView created = service.createInEpic("workspace", UUID.randomUUID().toString(), EPIC, "Fix bug", WorkItem.Kind.DEVELOP, "Fix the bug",
                WorkItem.CompletionRule.MERGED_DELIVERY);
        AgentTask attempt = task();
        service.persistAttempt(attempt, created.id());
        WorkItemLink taskLink = GoalReferenceReader.taskLink(attempt);
        WorkItemLink closed = pull(2, GoalItemState.ENDED);
        when(references.related("workspace", taskLink)).thenReturn(ImmutableList.of(taskLink, closed));
        WorkItemView abandoned = service.linkRelated("workspace", created.id());
        assertThatThrownBy(() -> service.change("workspace", created.id(), decision(abandoned, WorkItemCommand.Action.ACCEPT, "Fixed")))
                .hasMessageContaining("Link a merged PR");
        WorkItemLink merged = pull(3, GoalItemState.MERGED);
        WorkItemLink stillOpen = pull(4, GoalItemState.WORKING);
        when(references.related("workspace", taskLink)).thenReturn(ImmutableList.of(taskLink, closed, merged, stillOpen));
        WorkItemView open = service.linkRelated("workspace", created.id());
        assertThatThrownBy(() -> service.change("workspace", created.id(), decision(open, WorkItemCommand.Action.ACCEPT, "Fixed")))
                .hasMessageContaining("refresh the others");
        pull(4, GoalItemState.ENDED);
        WorkItemView done = service.change("workspace", created.id(), decision(open, WorkItemCommand.Action.ACCEPT, "Fixed"));
        assertThat(done.state()).isEqualTo(WorkItem.State.DONE);
        assertThat(done.history().getLast().detail()).contains("Observed merged PRs: https://github.com/org/repo/pull/3",
                "Abandoned PRs, closed without merging: https://github.com/org/repo/pull/2, https://github.com/org/repo/pull/4");
    }

    @Test
    void aRecordedMergeConcludesMergedDeliveryUntilTheUserReopensIt()
    {
        WorkItemView created = service.create("workspace", UUID.randomUUID().toString(), "Fix bug", WorkItem.Kind.DEVELOP, "", WorkItem.CompletionRule.MERGED_DELIVERY);
        AgentTask attempt = task();
        service.persistAttempt(attempt, created.id());
        WorkItemLink taskLink = GoalReferenceReader.taskLink(attempt);
        WorkItemLink merged = pull(3, GoalItemState.MERGED);
        WorkItemLink stillOpen = pull(4, GoalItemState.WORKING);
        when(references.related("workspace", taskLink)).thenReturn(ImmutableList.of(taskLink, merged, stillOpen));
        service.linkRelated("workspace", created.id());
        service.deliver("workspace", created.id());
        assertThat(service.requireItem("workspace", created.id()).state()).as("no merge is recorded yet").isEqualTo(WorkItem.State.WORKING);

        service.receipt("workspace", created.id(), "merged:org/repo#3", "Pull request #3 merged: Fix");
        service.deliver("workspace", created.id());
        assertThat(service.requireItem("workspace", created.id()).state()).as("#4 is still open").isEqualTo(WorkItem.State.WORKING);

        pull(4, GoalItemState.ENDED);
        service.deliver("workspace", created.id());
        WorkItemView done = service.list("workspace").getFirst();
        assertThat(done.state()).isEqualTo(WorkItem.State.DONE);
        assertThat(done.history().getLast().action()).isEqualTo("DELIVERED");
        assertThat(done.history().getLast().detail()).contains("Observed merged PRs: https://github.com/org/repo/pull/3",
                "Abandoned PRs, closed without merging: https://github.com/org/repo/pull/4");

        service.change("workspace", created.id(), decision(done, WorkItemCommand.Action.REOPEN, "One more fix"));
        service.deliver("workspace", created.id());
        assertThat(service.requireItem("workspace", created.id()).state()).isEqualTo(WorkItem.State.WORKING);

        service.receipt("workspace", created.id(), "merged:org/repo#5", "Pull request #5 merged: Fix");
        service.deliver("workspace", created.id());
        assertThat(service.requireItem("workspace", created.id()).state()).isEqualTo(WorkItem.State.DONE);
    }

    @Test
    void aRecordedMergeLeavesAcceptedResultWorkToTheUser()
    {
        WorkItemView created = service.create("workspace", UUID.randomUUID().toString(), "Fix bug", WorkItem.Kind.DEVELOP, "Fixed", WorkItem.CompletionRule.ACCEPTED_RESULT);
        AgentTask attempt = task();
        service.persistAttempt(attempt, created.id());
        WorkItemLink taskLink = GoalReferenceReader.taskLink(attempt);
        WorkItemLink merged = pull(3, GoalItemState.MERGED);
        when(references.related("workspace", taskLink)).thenReturn(ImmutableList.of(taskLink, merged));
        service.linkRelated("workspace", created.id());
        service.receipt("workspace", created.id(), "merged:org/repo#3", "Pull request #3 merged: Fix");
        service.deliver("workspace", created.id());
        assertThat(service.requireItem("workspace", created.id()).state()).isEqualTo(WorkItem.State.WORKING);
    }

    @Test
    void configuredStartKeepsItsChoicesAndOnlyClosesAnUnmergedSourceOnRequest()
    {
        WorkItemLink source = ticket();
        AgentTask task = task();
        String id = task.id().toString();
        WorkItemLink.PullRequestUpdates updates = new WorkItemLink.PullRequestUpdates(false, true);
        CloseRule rule = new CloseRule(CloseRule.Mode.ASK, Optional.empty(), false, true);
        service.admitConfiguredAttempt(task.id(), source.identity(), Optional.empty(), WorkItem.CompletionRule.MERGED_DELIVERY,
                Optional.of(updates), Optional.of(rule), () -> service.recordAttempt(task, source));
        WorkItem work = service.forTask(id).orElseThrow();
        assertThat(work.closeRule()).contains(rule);
        assertThat(work.links().getLast().updates()).contains(updates);
        assertThatThrownBy(() -> service.admitConfiguredAttempt(TaskId.random(), source.identity(), Optional.empty(), work.completionRule(),
                Optional.of(updates), Optional.empty(), () -> {
                    throw new AssertionError("Stale settings were admitted");
                })).hasMessageContaining("work changed");
        Workspace workspace = workspaces.findById("workspace").orElseThrow();
        RepoRef repo = RepoRef.of("org", "repo");
        when(workspace.monitoredRepository()).thenReturn(repo);
        when(workspace.issueHost()).thenReturn("github.com");
        PullRequestIdentity pr = new PullRequestIdentity(PullRequestRef.of("org", "repo", 7), "https://github.com/org/repo/pull/7", repo, "feature", "head",
                repo, "main", "base", PullRequestIdentity.State.OPEN, true, "author");
        service.publishedPullRequest(id, pr);
        service.publishedPullRequest(id, pr);
        WorkItem published = service.forTask(id).orElseThrow();
        assertThat(published.links()).hasSize(3);
        assertThat(published.history()).filteredOn(event -> event.operationId().equals(WorkItemService.publication(id, "org/repo#7"))).hasSize(1);
        GoalItem link = published.links().getLast().reference();
        when(references.view("workspace", link)).thenReturn(new GoalItemView(link.kind(), link.key(), link.label(), link.title(), GoalItemState.ENDED,
                "Closed", false, Optional.of(pr.url()), Optional.empty(), Optional.of(NOW), Optional.empty()));
        service.receipt("workspace", work.id(), "unmerged:" + link.key(), "Closed without merging");
        assertThat(find(work.id()).closing().orElseThrow().stage()).isEqualTo(WorkItemClosing.Stage.READY);
        assertThat(find(work.id()).state()).isEqualTo(WorkItem.State.WORKING);
        service.setCloseRule("workspace", work.id(), find(work.id()).revision(), Optional.of(new CloseRule(CloseRule.Mode.ASK, Optional.empty(), false)));
        assertThat(find(work.id()).closing().orElseThrow().stage()).isEqualTo(WorkItemClosing.Stage.WAITING);
    }

    @Test
    void attemptsOnOneSourceStayOneOutcomeAndConcludedOrForeignWorkRefusesAnother()
    {
        WorkItemLink source = GoalReferenceReader.issueLink(new HostedIssueSource("github.com", 42, "org/repo", 1, "https://github.com/org/repo/issues/1",
                "Fix bug", "Accepted description", NOW), NOW);
        service.requireStartable("workspace", source.identity());
        service.recordAttempt(task(), source);
        service.recordAttempt(task(), source);
        WorkItemView item = service.list("workspace").getFirst();
        assertThat(service.list("workspace")).hasSize(1);
        assertThat(item.state()).isEqualTo(WorkItem.State.WORKING);
        assertThat(item.links()).extracting(GoalItemView::kind).containsExactly(GoalItemKind.ISSUE, GoalItemKind.TASK, GoalItemKind.TASK);
        assertThat(store.find(item.id()).orElseThrow().links()).allSatisfy(link -> assertThat(link.issueSource()).contains(source.issueSource().orElseThrow()));
        assertThatThrownBy(() -> service.requireStartable("other", source.identity())).hasMessageContaining("belongs to workspace workspace");
        service.change("workspace", item.id(), decision(item, WorkItemCommand.Action.DROP, "Not needed now"));
        assertThatThrownBy(() -> service.requireStartable("workspace", source.identity())).hasMessageContaining("Reopen the work item");
        assertThatThrownBy(() -> service.recordAttempt(task(), source)).hasMessageContaining("Reopen the work item");
        assertThat(store.find(item.id()).orElseThrow().links()).hasSize(3);
    }

    @Test
    void rejectsChangedRetryContent()
    {
        WorkItemView first = service.create("workspace", UUID.randomUUID().toString(), "First", WorkItem.Kind.LEARN, "Read", WorkItem.CompletionRule.ACCEPTED_RESULT);
        WorkItemCommand accept = decision(first, WorkItemCommand.Action.ACCEPT, "Accepted notes");
        service.change("workspace", first.id(), accept);
        WorkItemCommand changed = new WorkItemCommand(accept.operationId(), accept.expectedRevision(), accept.action(), Optional.empty(), Optional.empty(), Optional.empty(),
                "Different evidence", Optional.empty(), Optional.empty(), false);
        assertThatThrownBy(() -> service.change("workspace", first.id(), changed)).hasMessageContaining("content changed");
    }

    @Test
    void workWaitsOnlyOnItsEpicsWorkWithoutCyclesAndADroppedBlockerReleasesItsDependentsOnlyWhenAsked()
    {
        WorkItemView reading = epicWork(EPIC, "Read the checkpoint code");
        WorkItemView fixing = epicWork(EPIC, "Fix the checkpoint");
        WorkItemView loose = service.create("workspace", UUID.randomUUID().toString(), "Unrelated", WorkItem.Kind.DEVELOP, "Other", WorkItem.CompletionRule.ACCEPTED_RESULT);
        assertThat(reading.priority()).isEqualTo(WorkItem.Priority.NORMAL);

        WorkItemView high = service.change("workspace", fixing.id(), arrange(fixing, WorkItemCommand.Action.PRIORITIZE, Optional.of(WorkItem.Priority.HIGH), ""));
        assertThat(high.priority()).isEqualTo(WorkItem.Priority.HIGH);
        WorkItemView waiting = service.change("workspace", fixing.id(), arrange(high, WorkItemCommand.Action.BLOCK, Optional.empty(), reading.id()));
        assertThat(waiting.blockedBy()).containsExactly(reading.id());
        assertThat(waiting.history().getLast().detail()).isEqualTo("Waits on Read the checkpoint code");
        assertThatThrownBy(() -> service.change("workspace", reading.id(), arrange(reading, WorkItemCommand.Action.BLOCK, Optional.empty(), fixing.id())))
                .hasMessageContaining("already waits on this work");
        assertThatThrownBy(() -> service.change("workspace", reading.id(), arrange(reading, WorkItemCommand.Action.BLOCK, Optional.empty(), reading.id())))
                .hasMessageContaining("itself");
        assertThatThrownBy(() -> service.change("workspace", reading.id(), arrange(reading, WorkItemCommand.Action.BLOCK, Optional.empty(), loose.id())))
                .hasMessageContaining("its own Epic");

        WorkItemView blocker = find(reading.id());
        assertThatThrownBy(() -> service.change("workspace", reading.id(), decision(blocker, WorkItemCommand.Action.DROP, "Not needed")))
                .as("dropped work is not done").hasMessageContaining("Waiting on this work: Fix the checkpoint");
        WorkItemCommand dropAndRelease = new WorkItemCommand(UUID.randomUUID().toString(), blocker.revision(), WorkItemCommand.Action.DROP, Optional.empty(),
                Optional.empty(), Optional.empty(), "Not needed", Optional.empty(), Optional.empty(), true);
        assertThat(service.change("workspace", reading.id(), dropAndRelease).state()).isEqualTo(WorkItem.State.DROPPED);
        WorkItemView released = find(fixing.id());
        assertThat(released.blockedBy()).isEmpty();
        assertThat(released.history().getLast().detail()).isEqualTo("No longer waits on Read the checkpoint code, which was dropped: Not needed");
    }

    @Test
    void epicWorkKeepsAnOrderOfItsOwnAndOnlyAMarkedEpicTakesWork()
    {
        WorkItemView cache = epicWork(EPIC, "Cache table metadata");
        WorkItemView invalidate = epicWork(EPIC, "Invalidate on DDL");
        assertThat(ImmutableList.of(cache.epicRank(), invalidate.epicRank())).as("new work joins the end of the Epic").containsExactly(0L, 1L);
        assertThat(cache.epicId()).contains(EPIC);
        assertThat(cache.kind()).isEqualTo(WorkItem.Kind.DEVELOP);
        assertThat(epicWork(EPIC, "Cache table metadata", cache.id())).as("a retried quick add creates nothing new").isEqualTo(cache);

        assertThat(service.orderEpic("workspace", EPIC, ImmutableList.of(invalidate.id(), cache.id()))).extracting(WorkItemView::id, WorkItemView::epicRank)
                .containsExactly(tuple(invalidate.id(), 0L), tuple(cache.id(), 1L));
        assertThatThrownBy(() -> service.orderEpic("workspace", EPIC, ImmutableList.of(cache.id()))).hasMessageContaining("Order it again");

        doThrow(new ResponseStatusException(HttpStatus.NOT_FOUND, "Epic not found")).when(epics).require("workspace", "ISSUE:github.com:7");
        assertThatThrownBy(() -> epicWork("ISSUE:github.com:7", "Elsewhere")).hasMessageContaining("Epic not found");
    }

    @Test
    void addingExistingWorkToAnEpicReusesItsItemAndMovesItFromAnotherEpic()
    {
        WorkItemLink issue = link(GoalItemKind.ISSUE, "org/repo#5", "ISSUE:github.com:5");
        when(references.requireLink("workspace", GoalItemKind.ISSUE, "org/repo#5")).thenReturn(issue);
        WorkItemService.EpicJoin joined = service.joinEpic("workspace", EPIC, GoalItemKind.ISSUE, "org/repo#5");
        assertThat(joined.movedFrom()).isEmpty();
        assertThat(joined.item().epicId()).contains(EPIC);
        assertThat(joined.item().title()).as("new work takes its source's title").isEqualTo("Fix bug");
        assertThat(service.joinEpic("workspace", EPIC, GoalItemKind.ISSUE, "org/repo#5")).as("joining again changes nothing").isEqualTo(joined);

        WorkItemService.EpicJoin moved = service.joinEpic("workspace", OTHER_EPIC, GoalItemKind.ISSUE, "org/repo#5");
        assertThat(moved.item().id()).isEqualTo(joined.item().id());
        assertThat(moved.item().epicId()).contains(OTHER_EPIC);
        assertThat(moved.movedFrom()).contains(EPIC);
        assertThat(service.list("workspace")).hasSize(1);

        WorkItemLink epicIssue = link(GoalItemKind.ISSUE, "org/repo#1", EPIC);
        when(references.requireLink("workspace", GoalItemKind.ISSUE, "org/repo#1")).thenReturn(epicIssue);
        assertThatThrownBy(() -> service.joinEpic("workspace", EPIC, GoalItemKind.ISSUE, "org/repo#1")).hasMessageContaining("its own work");
    }

    @Test
    void workWaitsOnWorkOfItsOwnEpicButNotOfAnother()
    {
        WorkItemView reading = epicWork(EPIC, "Read the reader");
        WorkItemView fixing = epicWork(EPIC, "Fix the reader");
        WorkItemView elsewhere = epicWork(OTHER_EPIC, "Another Epic's work");
        assertThat(service.change("workspace", fixing.id(), arrange(fixing, WorkItemCommand.Action.BLOCK, Optional.empty(), reading.id())).blockedBy())
                .containsExactly(reading.id());
        assertThatThrownBy(() -> service.change("workspace", reading.id(), arrange(reading, WorkItemCommand.Action.BLOCK, Optional.empty(), elsewhere.id())))
                .hasMessageContaining("its own Epic");
    }

    @Test
    void takingWorkOutOfItsEpicKeepsItsIdentityAndContext()
    {
        WorkItemView planned = epicWork(EPIC, "Benchmark the cache");
        WorkItemView waiting = epicWork(EPIC, "Publish the numbers");
        service.change("workspace", waiting.id(), arrange(waiting, WorkItemCommand.Action.BLOCK, Optional.empty(), planned.id()));
        assertThat(service.removeFromEpic("workspace", planned.id()).orElseThrow().epicId()).isEmpty();
        assertThat(service.list("workspace")).extracting(WorkItemView::id).containsExactly(planned.id(), waiting.id());
        WorkItemView released = find(waiting.id());
        assertThat(released.blockedBy()).as("nothing waits across unrelated work").isEmpty();
        assertThat(released.history().getLast().detail()).isEqualTo("No longer waits on Benchmark the cache, which left the Epic");

        WorkItemLink issue = link(GoalItemKind.ISSUE, "org/repo#9", "ISSUE:github.com:9");
        when(references.requireLink("workspace", GoalItemKind.ISSUE, "org/repo#9")).thenReturn(issue);
        when(references.related("workspace", issue)).thenReturn(ImmutableList.of(issue));
        WorkItemView shared = service.joinEpic("workspace", EPIC, GoalItemKind.ISSUE, "org/repo#9").item();
        WorkItemView kept = service.removeFromEpic("workspace", shared.id()).orElseThrow();
        assertThat(kept.epicId()).isEmpty();
        assertThat(kept.history().getLast().action()).isEqualTo("LEFT_EPIC");
        assertThat(service.list("workspace")).extracting(WorkItemView::id).contains(shared.id());
    }

    @Test
    void unmarkingAnEpicKeepsAllWorkAndEndsWaitingOnlyTheEpicAllowed()
    {
        WorkItemView quick = epicWork(EPIC, "Quick idea");
        WorkItemLink issue = link(GoalItemKind.ISSUE, "org/repo#3", "ISSUE:github.com:3");
        WorkItemLink task = link(GoalItemKind.TASK, "task-3", "TASK:task-3");
        when(references.requireLink("workspace", GoalItemKind.ISSUE, "org/repo#3")).thenReturn(issue);
        when(references.related("workspace", issue)).thenReturn(ImmutableList.of(issue, task));
        WorkItemView attempted = service.joinEpic("workspace", EPIC, GoalItemKind.ISSUE, "org/repo#3").item();
        service.change("workspace", attempted.id(), arrange(attempted, WorkItemCommand.Action.BLOCK, Optional.empty(), quick.id()));
        WorkItemView unrelated = epicWork(OTHER_EPIC, "Another Epic's work");
        epicRecords.save(Epic.of(EPIC, "workspace"));

        service.releaseEpic("workspace", EPIC);

        assertThat(service.list("workspace")).extracting(WorkItemView::id).containsExactlyInAnyOrder(quick.id(), attempted.id(), unrelated.id());
        WorkItemView stayed = find(attempted.id());
        assertThat(stayed.epicId()).isEmpty();
        assertThat(stayed.blockedBy()).isEmpty();
        assertThat(stayed.history().getLast().detail())
                .isEqualTo("Left its Epic, which was unmarked; work and history retained\nNo longer waits on Quick idea, which left the Epic");
        assertThat(find(unrelated.id()).epicId()).as("other Epics keep their work").contains(OTHER_EPIC);
        assertThat(epicRecords.find(EPIC)).as("its children and what the user did with them go too").isEmpty();
    }

    @Test
    void localEpicsHoldNewAndExistingWorkAndUnmarkingRetainsEverything()
    {
        IssueDevelopmentStore markers = mock(IssueDevelopmentStore.class);
        @SuppressWarnings("unchecked")
        ObjectProvider<JiraService> jira = mock(ObjectProvider.class);
        @SuppressWarnings("unchecked")
        ObjectProvider<StoryDrafter> stories = mock(ObjectProvider.class);
        EpicSources sources = new EpicSources(markers, workspaces, jira, store, epicRecords);
        WorkItemService localWork = new WorkItemService(store, workspaces, references, sources, epicRecords, tasks, transactions, Clock.fixed(NOW, ZoneOffset.UTC));
        EpicService localEpics = new EpicService(epicRecords, sources, localWork, markers, mock(WorkspaceHostingService.class), mock(HostingIntegrations.class), jira,
                transactions, mock(RepositoryIssueStore.class), workspaces, mock(EpicBreakdowns.class), stories, mock(StoryLinks.class),
                Clock.fixed(NOW, ZoneOffset.UTC));
        WorkItemView parent = localWork.create("workspace", UUID.randomUUID().toString(), "Nested field names", WorkItem.Kind.DEVELOP,
                "Support slash characters across connectors", WorkItem.CompletionRule.MERGED_DELIVERY);
        String epicId = EpicSources.localEpicId(parent.id());
        assertThat(parent.isEpic()).isFalse();
        localEpics.setLocalEpic("workspace", parent.id(), true);
        assertThat(localWork.list("workspace").getFirst().isEpic()).isTrue();
        assertThatThrownBy(() -> localEpics.setLocalEpic("other", parent.id(), false)).hasMessageContaining("belongs to workspace workspace");

        WorkItemView child = localWork.createInEpic("workspace", UUID.randomUUID().toString(), epicId, "Fix Warehouse", WorkItem.Kind.DEVELOP,
                "Read slash fields", WorkItem.CompletionRule.MERGED_DELIVERY);
        WorkItemView existing = localWork.create("workspace", UUID.randomUUID().toString(), "Fix the writer", WorkItem.Kind.DEVELOP,
                "The writer reads slash fields", WorkItem.CompletionRule.MERGED_DELIVERY);
        WorkItemService.EpicJoin joined = localWork.joinLocalEpic("workspace", epicId, existing.id());
        assertThat(joined.item().id()).isEqualTo(existing.id());
        assertThat(joined.item().epicId()).contains(epicId);
        assertThat(joined.item().acceptanceCriteria()).isEqualTo(existing.acceptanceCriteria());
        assertThat(localWork.joinLocalEpic("workspace", epicId, existing.id())).as("assigning again changes nothing").isEqualTo(joined);
        localWork.change("workspace", existing.id(), arrange(joined.item(), WorkItemCommand.Action.BLOCK, Optional.empty(), child.id()));

        assertThatThrownBy(() -> localWork.createInEpic("workspace", parent.id(), epicId, parent.title(), parent.kind(), parent.acceptanceCriteria(),
                parent.completionRule())).hasMessageContaining("its own work");
        assertThatThrownBy(() -> localWork.joinLocalEpic("workspace", epicId, parent.id())).hasMessageContaining("its own work");
        assertThatThrownBy(() -> localEpics.setLocalEpic("workspace", child.id(), true)).hasMessageContaining("Remove this work item");
        assertThatThrownBy(() -> localWork.requireAttemptable("workspace", parent.id())).hasMessageContaining("Epic");
        AgentTask attempt = task();
        assertThatThrownBy(() -> localWork.persistAttempt(attempt, parent.id())).hasMessageContaining("Epic");
        verify(tasks, never()).insert(attempt);

        localEpics.setLocalEpic("workspace", parent.id(), false);
        assertThat(sources.marked("workspace", epicId)).isFalse();
        assertThat(localWork.list("workspace")).extracting(WorkItemView::id).containsExactly(parent.id(), child.id(), existing.id());
        assertThat(localWork.list("workspace")).allMatch(item -> !item.isEpic() && item.epicId().isEmpty());
        WorkItem retained = localWork.requireItem("workspace", existing.id());
        assertThat(retained.acceptanceCriteria()).isEqualTo(existing.acceptanceCriteria());
        assertThat(retained.blockedBy()).isEmpty();
        assertThat(retained.history()).anyMatch(event -> event.action().equals("LEFT_EPIC"));
        assertThat(localWork.requireItem("workspace", parent.id()).acceptanceCriteria()).isEqualTo(parent.acceptanceCriteria());
        localWork.requireAttemptable("workspace", parent.id());
    }

    @Test
    void publishingALocalEpicKeepsItsIdentityAndCannotBypassItsParentGuards()
    {
        WorkItemView parent = service.create("workspace", UUID.randomUUID().toString(), "Nested field names", WorkItem.Kind.DEVELOP,
                "Support slash characters", WorkItem.CompletionRule.MERGED_DELIVERY);
        String epicId = EpicSources.localEpicId(parent.id());
        epicRecords.save(Epic.of(epicId, "workspace"));
        WorkItemLink issue = GoalReferenceReader.issueLink(new HostedIssueSource("github.com", 43, "org/repo", 7,
                "https://github.com/org/repo/issues/7", parent.title(), parent.acceptanceCriteria(), NOW), NOW);
        service.beginPublication("workspace", parent.id(), parent.revision(), "publish-1", "GITHUB:org/repo");
        WorkItemView exposed = service.published("workspace", parent.id(), issue, "publish-1");
        assertThat(exposed.id()).isEqualTo(parent.id());
        assertThat(exposed.isEpic()).isTrue();
        assertThat(epicRecords.find(epicId)).isPresent();
        assertThat(service.list("workspace")).hasSize(1);

        assertThatThrownBy(() -> service.requireStartable("workspace", issue.identity())).hasMessageContaining("Epic organizes work");
        assertThatThrownBy(() -> service.recordAttempt(task(), issue)).hasMessageContaining("Epic organizes work");
        when(references.requireLink("workspace", GoalItemKind.ISSUE, issue.reference().key())).thenReturn(issue);
        assertThatThrownBy(() -> service.joinEpic("workspace", epicId, GoalItemKind.ISSUE, issue.reference().key())).hasMessageContaining("its own work");
        assertThatThrownBy(() -> service.joinEpic("workspace", epicId, issue)).hasMessageContaining("its own work");
        assertThatThrownBy(() -> service.joinLocalEpic("workspace", EPIC, parent.id())).as("Epics cannot be nested").hasMessageContaining("Epic");
        assertThat(service.list("workspace").getFirst().epicId()).isEmpty();
    }

    @Test
    void aSyncedChildBecomesEpicWorkUnderItsTitleOrBringsTheWorkThatOwnsIt()
    {
        WorkItemLink child = new WorkItemLink("ISSUE:github.com:8", new GoalItem(GoalItemKind.ISSUE, "org/repo#8", "#8", "Parse the plan", NOW));
        WorkItemView created = service.joinEpic("workspace", EPIC, child);
        assertThat(created.title()).isEqualTo("Parse the plan");
        assertThat(created.epicId()).contains(EPIC);
        assertThat(service.joinEpic("workspace", EPIC, child)).as("syncing again changes nothing").isEqualTo(created);

        WorkItemLink owned = link(GoalItemKind.ISSUE, "org/repo#9", "ISSUE:github.com:9");
        when(references.requireLink("workspace", GoalItemKind.ISSUE, "org/repo#9")).thenReturn(owned);
        WorkItemView owner = service.joinEpic("workspace", OTHER_EPIC, GoalItemKind.ISSUE, "org/repo#9").item();
        WorkItemView joined = service.joinEpic("workspace", EPIC, owned);
        assertThat(joined.id()).isEqualTo(owner.id());
        assertThat(joined.epicId()).contains(EPIC);
        assertThat(service.list("workspace")).hasSize(2);

        List<String> epicOrder = ImmutableList.of(joined.id(), created.id());
        List<WorkItemView> orderedEpic = service.orderEpic("workspace", EPIC, epicOrder);
        assertThat(find(joined.id()).epicRank()).isZero();
        assertThat(service.orderEpic("workspace", EPIC, epicOrder)).as("unchanged order preserves revisions and timestamps").isEqualTo(orderedEpic);
        List<WorkItemView> beforeRejectedOrder = service.list("workspace");
        assertThatThrownBy(() -> service.orderEpic("workspace", EPIC, ImmutableList.of(joined.id(), joined.id()))).hasMessageContaining("The Epic's work changed");
        assertThat(service.list("workspace")).as("rejected orders update no items").isEqualTo(beforeRejectedOrder);
    }

    @Test
    void aTaskStartedForWorkWithoutASourceBecomesItsAttemptAndSourcedOrConcludedWorkRefusesOne()
    {
        WorkItemView quick = epicWork(EPIC, "Profile the reader");
        service.requireAttemptable("workspace", quick.id());
        AgentTask task = task();
        service.persistAttempt(task, quick.id());
        verify(tasks).insert(task);
        WorkItemView working = find(quick.id());
        assertThat(working.state()).isEqualTo(WorkItem.State.WORKING);
        assertThat(working.links()).extracting(GoalItemView::kind, GoalItemView::key).containsExactly(tuple(GoalItemKind.TASK, task.id().toString()));
        assertThatThrownBy(() -> service.requireAttemptable("other", quick.id())).hasMessageContaining("belongs to workspace workspace");

        WorkItemLink issue = link(GoalItemKind.ISSUE, "org/repo#5", "ISSUE:github.com:5");
        when(references.requireLink("workspace", GoalItemKind.ISSUE, "org/repo#5")).thenReturn(issue);
        WorkItemView sourced = service.joinEpic("workspace", EPIC, GoalItemKind.ISSUE, "org/repo#5").item();
        assertThatThrownBy(() -> service.requireAttemptable("workspace", sourced.id())).hasMessageContaining("from its source");

        service.change("workspace", quick.id(), decision(working, WorkItemCommand.Action.DROP, "Not needed"));
        assertThatThrownBy(() -> service.requireAttemptable("workspace", quick.id())).hasMessageContaining("Reopen the work item");
        AgentTask late = task();
        assertThatThrownBy(() -> service.persistAttempt(late, quick.id())).as("the transaction checks again").hasMessageContaining("Reopen the work item");
        verify(tasks, never()).insert(late);
    }

    @Test
    void guardedAdmissionRechecksRevisionAndOpenAttemptsBeforeWriting()
    {
        WorkItemView item = epicWork(EPIC, "Guard this work");
        service.requireNewAttempt("workspace", item.id(), item.revision());
        service.change("workspace", item.id(), arrange(item, WorkItemCommand.Action.PRIORITIZE, Optional.of(WorkItem.Priority.HIGH), ""));
        assertThatThrownBy(() -> service.admitAttempt("workspace", item.id(), item.revision(), () -> {
            throw new AssertionError("Stale revision reached persistence");
        })).hasMessageContaining("changed");
        WorkItemView current = find(item.id());
        AgentTask attempt = task();
        when(attempt.state()).thenReturn(TaskState.OPEN);
        when(tasks.find(attempt.id())).thenReturn(Optional.of(attempt));
        service.admitAttempt("workspace", item.id(), current.revision(), () -> service.persistAttempt(attempt, item.id()));
        WorkItemView working = find(item.id());
        assertThatThrownBy(() -> service.requireNewAttempt("workspace", item.id(), working.revision())).hasMessageContaining("existing task");
        when(attempt.state()).thenReturn(TaskState.COMPLETED);
        service.requireNewAttempt("workspace", item.id(), working.revision());
        assertThatThrownBy(() -> service.requireNewAttempt("other", item.id(), working.revision())).hasMessageContaining("belongs to workspace");
    }

    @Test
    void acceptingQuickAddedWorkSettlesItsCriteriaAndRuleInTheSameDecision()
    {
        WorkItemView quick = epicWork(EPIC, "Close the stale ticket");
        WorkItemCommand accept = new WorkItemCommand(UUID.randomUUID().toString(), quick.revision(), WorkItemCommand.Action.ACCEPT, Optional.empty(),
                Optional.of("Close the stale ticket"), Optional.of(WorkItem.CompletionRule.ACCEPTED_RESULT), "Closed in Jira as Done",
                Optional.empty(), Optional.empty(), false);
        WorkItemView done = service.change("workspace", quick.id(), accept);
        assertThat(done.state()).isEqualTo(WorkItem.State.DONE);
        assertThat(done.acceptanceCriteria()).isEqualTo("Close the stale ticket");
        assertThat(done.completionRule()).isEqualTo(WorkItem.CompletionRule.ACCEPTED_RESULT);
        assertThat(done.history().getLast().detail()).isEqualTo("User accepted all criteria: Close the stale ticket\nClosed in Jira as Done");
    }

    @Test
    void anEpicIsDoneOnlyWithWorkAllDoneAndDroppedWorkCountedApart()
    {
        assertThatThrownBy(() -> service.requireEpicDone("workspace", EPIC)).as("no work yet").hasMessageContaining("all its work is done");
        WorkItemView cache = epicWork(EPIC, "Cache metadata");
        WorkItemView spike = epicWork(EPIC, "Old spike");
        epicWork(OTHER_EPIC, "Another Epic's work");
        service.change("workspace", spike.id(), decision(spike, WorkItemCommand.Action.DROP, "Not needed"));
        assertThatThrownBy(() -> service.requireEpicDone("workspace", EPIC)).hasMessageContaining("all its work is done");
        service.change("workspace", cache.id(), new WorkItemCommand(UUID.randomUUID().toString(), cache.revision(), WorkItemCommand.Action.ACCEPT, Optional.empty(),
                Optional.of("Cache metadata"), Optional.of(WorkItem.CompletionRule.ACCEPTED_RESULT), "Shipped", Optional.empty(), Optional.empty(), false));
        service.requireEpicDone("workspace", EPIC);
    }

    private WorkItemView epicWork(String epicId, String title)
    {
        return epicWork(epicId, title, UUID.randomUUID().toString());
    }

    private WorkItemView epicWork(String epicId, String title, String id)
    {
        return service.createInEpic("workspace", id, epicId, title, WorkItem.Kind.DEVELOP, "", WorkItem.CompletionRule.MERGED_DELIVERY);
    }

    private WorkItemView find(String id)
    {
        return service.list("workspace").stream().filter(item -> item.id().equals(id)).findFirst().orElseThrow();
    }

    private static WorkItemCommand arrange(WorkItemView item, WorkItemCommand.Action action, Optional<WorkItem.Priority> priority, String blocker)
    {
        return new WorkItemCommand(UUID.randomUUID().toString(), item.revision(), action, Optional.empty(), Optional.empty(), Optional.empty(), "",
                priority, Optional.of(blocker).filter(value -> !value.isEmpty()), false);
    }

    private static WorkItemCommand decision(WorkItemView item, WorkItemCommand.Action action, String detail)
    {
        return new WorkItemCommand(UUID.randomUUID().toString(), item.revision(), action, Optional.empty(), Optional.empty(), Optional.empty(), detail,
                Optional.empty(), Optional.empty(), false);
    }

    private static WorkItemLink link(GoalItemKind kind, String key, String identity)
    {
        return new WorkItemLink(identity, new GoalItem(kind, key, key, "Fix bug", NOW));
    }

    /** Stores PR {@code number} in the given state and returns its link. */
    private WorkItemLink pull(int number, GoalItemState state)
    {
        WorkItemLink link = link(GoalItemKind.PULL_REQUEST, "org/repo#" + number, "PULL_REQUEST:github.com:org/repo#" + number);
        when(references.requireLink("workspace", GoalItemKind.PULL_REQUEST, link.reference().key())).thenReturn(link);
        when(references.view("workspace", link.reference())).thenReturn(new GoalItemView(GoalItemKind.PULL_REQUEST, link.reference().key(), "#" + number, "Fix",
                state, state.name(), false, Optional.of("https://github.com/org/repo/pull/" + number), Optional.empty(), Optional.of(NOW), Optional.empty()));
        return link;
    }

    private static AgentTask task()
    {
        AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        when(task.id()).thenReturn(TaskId.random());
        when(task.title()).thenReturn("Attempt");
        when(task.createdAt()).thenReturn(NOW);
        when(task.workspaceId()).thenReturn(Optional.of("workspace"));
        return task;
    }
}
