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
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.app.agent.IssueDevelopmentService;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.steps.PickedThings.Thing;
import io.github.shiftinglabs.shifting.app.workitem.GoalReferenceReader;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.RepositoryIssueStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.time.Instant;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestPickedThings
{
    private static final Instant NOW = Instant.parse("2026-11-15T00:00:00Z");
    private static final JiraIssueSource TICKET = new JiraIssueSource("jira", "cloud", "10044", "DEMO-9", "https://demo.example/browse/DEMO-9", "Limit by plan",
            "Free 10 MB, Team 100 MB.", NOW);

    private final JiraService jira = mock(JiraService.class);
    private final WorkItemStore items = mock(WorkItemStore.class);
    private final WorkItemService work = mock(WorkItemService.class);
    private final IssueDevelopmentService development = mock(IssueDevelopmentService.class);
    private final AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
    private final TaskId id = TaskId.random();
    private final PickedThings things = new PickedThings(jira, mock(RepositoryIssueStore.class), mock(WorkspaceStore.class), items, mock(PullRequestStore.class),
            mock(PrDetailStore.class), work, development);

    @BeforeEach
    void setUp()
    {
        when(task.id()).thenReturn(id);
        when(work.forTask(id.toString())).thenReturn(Optional.empty());
        JiraIssue ticket = mock(JiraIssue.class, withSettings().mockMaker(MockMakers.INLINE));
        when(ticket.connectionId()).thenReturn("jira");
        when(ticket.cloudId()).thenReturn("cloud");
        when(ticket.id()).thenReturn("10044");
        when(ticket.key()).thenReturn("DEMO-9");
        when(ticket.url()).thenReturn("https://demo.example/browse/DEMO-9");
        when(ticket.title()).thenReturn("Limit by plan");
        when(ticket.body()).thenReturn("Free 10 MB, Team 100 MB.");
        when(ticket.updatedAt()).thenReturn(NOW);
        when(ticket.comments()).thenReturn(ImmutableList.of());
        when(jira.cachedIssue("cloud", "10044")).thenReturn(Optional.of(ticket));
    }

    @Test
    void readsATicketAsItIsSaved()
    {
        assertThat(things.find("jira:cloud:10044")).contains(new Thing("jira:cloud:10044", "DEMO-9", "Limit by plan", "Free 10 MB, Team 100 MB.", ImmutableList.of()));
        assertThat(things.find("jira:cloud:1")).isEmpty();
        assertThat(things.find("jira:nothing")).isEmpty();
        assertThat(things.find("work:gone")).isEmpty();
    }

    @Test
    void theTicketTakesTheTaskThatDeliversIt()
    {
        things.deliver(task, "jira:cloud:10044", "Go on");

        verify(development).assignTask(task, TICKET, "Go on");
        assertThatThrownBy(() -> things.deliver(task, "jira:cloud:1", "Go on")).hasMessage("What the task delivers is gone");
    }

    @Test
    void workThatStandsForATicketIsStartedAsTheTicket()
    {
        WorkItem item = mock(WorkItem.class, withSettings().mockMaker(MockMakers.INLINE));
        when(item.links()).thenReturn(ImmutableList.of(GoalReferenceReader.jiraLink(TICKET, NOW)));
        when(items.find("item")).thenReturn(Optional.of(item));

        things.deliver(task, "work:item", "Go on");

        verify(development).assignTask(task, TICKET, "Go on");
    }

    @Test
    void aLocalWorkItemTakesItInItsOwnRepository()
    {
        WorkItem item = mock(WorkItem.class, withSettings().mockMaker(MockMakers.INLINE));
        when(item.id()).thenReturn("item");
        when(item.workspaceId()).thenReturn("other");
        when(item.revision()).thenReturn(3L);
        when(item.links()).thenReturn(ImmutableList.of());
        when(items.find("item")).thenReturn(Optional.of(item));

        things.deliver(task, "work:item", "Go on");

        verify(work).link("other", "item", 3, GoalItemKind.TASK, id.toString());
    }

    @Test
    void aSecondTryLeavesTheWorkOfTheTaskAlone()
    {
        when(work.forTask(id.toString())).thenReturn(Optional.of(mock(WorkItem.class, withSettings().mockMaker(MockMakers.INLINE))));

        things.deliver(task, "jira:cloud:10044", "Go on");

        verifyNoInteractions(development);
    }

    @Test
    void aTaskDeliversWorkAndNoPullRequest()
    {
        assertThat(ImmutableList.of("jira:cloud:10044", "issue:owner/repo#12", "work:item")).allMatch(PickedThings::isWork);
        assertThat(PickedThings.isWork("pr:owner/repo#40")).isFalse();
        assertThatThrownBy(() -> PickedThings.ref("see [this](https://example.com)")).hasMessage("This is no picked thing");
    }
}
