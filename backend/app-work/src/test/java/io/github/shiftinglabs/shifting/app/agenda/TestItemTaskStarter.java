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
package io.github.shiftinglabs.shifting.app.agenda;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AutomationLevel;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentAutomation;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.spi.AgentCapabilities;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.AgentProviderStatus;
import io.github.shiftinglabs.shifting.app.agent.InteractiveAgentTaskStarter;
import io.github.shiftinglabs.shifting.app.agent.InteractiveTaskStart;
import io.github.shiftinglabs.shifting.app.agent.IssueDevelopmentService;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.service.settings.AgentModelSetting;
import io.github.shiftinglabs.shifting.app.service.settings.AgentModelType;
import io.github.shiftinglabs.shifting.app.service.settings.AppSettingsService;
import io.github.shiftinglabs.shifting.app.service.settings.ModelSettingsService;
import io.github.shiftinglabs.shifting.app.workitem.GoalReferenceReader;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemService;
import io.github.shiftinglabs.shifting.core.domain.HostedIssueSource;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.RepositoryIssue;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink.PullRequestUpdates;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.RepositoryIssueStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.MockMakers;

import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.core.SentWords.typed;
import static io.github.shiftinglabs.shifting.agent.core.SentWords.untyped;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestItemTaskStarter
{
    private static final Instant NOW = Instant.parse("2026-11-14T09:00:00Z");

    @Test
    void workOfAnEpicSaysThatItsRepositoryMayNotHaveTheEpicsTicket()
    {
        WorkspaceStore workspaces = mock(WorkspaceStore.class);
        WorkItemStore items = mock(WorkItemStore.class);
        WorkItemService work = mock(WorkItemService.class);
        JiraService jira = mock(JiraService.class);
        WorkItem item = new WorkItem("w2", "ws", "Limits by plan", WorkItem.Kind.DEVELOP, "", WorkItem.CompletionRule.MERGED_DELIVERY, WorkItem.State.PLANNED, 0,
                ImmutableList.of(), ImmutableList.of(), NOW, NOW, WorkItem.Priority.NORMAL, ImmutableList.of(), Optional.of("JIRA:5:cloud:10003"), 0, ImmutableList.of(),
                Optional.empty());
        when(items.find("w2")).thenReturn(Optional.of(item));
        when(work.requireItem("ws", "w2")).thenReturn(item);
        Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(workspace.id()).thenReturn("ws");
        when(workspaces.findById("ws")).thenReturn(Optional.of(workspace));
        when(workspaces.findAll()).thenReturn(ImmutableList.of(workspace));
        when(jira.allowedSites("ws")).thenReturn(site -> !site.equals("cloud"));

        assertThat(new ItemTaskStarter(mock(InteractiveAgentTaskStarter.class), mock(ModelSettingsService.class), mock(AppSettingsService.class), workspaces, items,
                mock(RepositoryIssueStore.class), jira, work, mock(IssueDevelopmentService.class)).options("work:w2").closedWorkspaceIds()).containsExactly("ws");
    }

    @Test
    void anUnassignedTicketWaitsForAValidWorkspaceAndAgentBeforeStarting()
    {
        InteractiveAgentTaskStarter starter = mock(InteractiveAgentTaskStarter.class);
        ModelSettingsService models = mock(ModelSettingsService.class);
        WorkspaceStore workspaces = mock(WorkspaceStore.class);
        JiraService jira = mock(JiraService.class);
        JiraIssue ticket = mock(JiraIssue.class, withSettings().mockMaker(MockMakers.INLINE));
        when(ticket.connectionId()).thenReturn("site");
        when(ticket.cloudId()).thenReturn("cloud");
        when(ticket.id()).thenReturn("7");
        when(ticket.key()).thenReturn("DEMO-7");
        when(ticket.title()).thenReturn("Remember filters");
        when(ticket.body()).thenReturn("");
        when(ticket.updatedAt()).thenReturn(NOW);
        when(jira.cachedIssue("cloud", "7")).thenReturn(Optional.of(ticket));
        WorkItemService work = mock(WorkItemService.class);
        ItemTaskStarter starts = new ItemTaskStarter(starter, models, mock(AppSettingsService.class), workspaces, mock(WorkItemStore.class),
                mock(RepositoryIssueStore.class), jira, work, mock(IssueDevelopmentService.class));
        String ref = AgendaRefs.jira("cloud", "7");
        Workspace open = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(open.id()).thenReturn("ws");
        Workspace closed = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(closed.id()).thenReturn("closed");
        when(workspaces.findAll()).thenReturn(ImmutableList.of(open, closed));
        when(jira.allowedSites("ws")).thenReturn("cloud"::equals);
        when(jira.allowedSites("closed")).thenReturn(_ -> false);
        ItemTaskStarter.Options options = starts.options(ref);
        assertThat(options.workspaceId()).isEmpty();
        assertThat(options.closedWorkspaceIds()).containsExactly("closed");
        TaskId id = TaskId.random();
        ItemTaskStarter.Choice choice = new ItemTaskStarter.Choice("ws", "claude", "opus", Optional.of("medium"), DevelopmentAutomation.DEFAULT,
                new ItemTaskStarter.ItemSettings(options.sourceId(), options.revision(), options.completionRule(),
                        Optional.of(new PullRequestUpdates(false, true)), Optional.empty()));
        assertThatThrownBy(() -> starts.startConfigured(ref, choice, id, "start", Optional.empty())).hasMessageContaining("no longer watched");
        when(workspaces.findById("ws")).thenReturn(Optional.of(mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE))));
        when(models.get(Optional.of("ws"))).thenReturn(new ModelSettingsService.ModelSettings(ImmutableList.of(), ImmutableList.of(),
                ImmutableList.of(), ImmutableList.of(), Optional.empty()));
        assertThatThrownBy(() -> starts.startConfigured(ref, choice, id, "start", Optional.empty())).hasMessageContaining("available development agent");
        verify(jira, never()).assignWorkspace(any(), any(), any(), any());

        when(models.get(Optional.of("ws"))).thenReturn(claude());
        starts.startConfigured(ref, choice, id, "start", Optional.empty());
        verify(jira).assignWorkspace("site", "cloud", "7", "ws");
        ArgumentCaptor<InteractiveTaskStart> sent = ArgumentCaptor.forClass(InteractiveTaskStart.class);
        verify(starter).start(sent.capture(), any(), any(), any());
        assertThat(sent.getValue().workspaceId()).isEqualTo("ws");
        assertThat(sent.getValue().jiraSource().orElseThrow().issueId()).isEqualTo("7");
        assertThat(sent.getValue().defaults().model()).contains("opus");
        assertThat(sent.getValue().defaults().effort()).contains("medium");
        assertThat(sent.getValue().laneId().value()).isEqualTo("claude");
        assertThat(sent.getValue().initialAutomation()).contains(DevelopmentAutomation.DEFAULT);
        assertThat(sent.getValue().message()).isEqualTo(untyped("Implement DEMO-7: Remember filters"));
        // The user's own words from the card follow the item's first message.
        starts.startConfigured(ref, choice, TaskId.random(), "start with words", Optional.of(" Keep the saved filters "));
        ArgumentCaptor<InteractiveTaskStart> briefed = ArgumentCaptor.forClass(InteractiveTaskStart.class);
        verify(starter, times(2)).start(briefed.capture(), any(), any(), any());
        assertThat(briefed.getValue().message()).isEqualTo(new SentWords("Implement DEMO-7: Remember filters\n\nThe user adds: ", "Keep the saved filters", ""));

        InteractiveTaskStart original = sent.getValue();
        InteractiveTaskStart edited = new InteractiveTaskStart(TaskId.random(), "ws", typed("Keep the existing filters"), original.laneId(), original.defaults(), "custom",
                original.initialAutomation(), Optional.empty(), original.jiraSource(), Optional.empty(), ImmutableList.of(), ImmutableList.of());
        starts.startConfigured(edited, choice.itemSettings());
        verify(starter).start(eq(edited), any(), any(), any());
        // Stopped before the agent had its message, the start leaves the ticket without a repository again.
        starts.releaseTicket(id);
        verify(jira, never()).releaseWorkspace(any(), any(), any());
        starts.releaseTicket(edited.taskId());
        starts.releaseTicket(edited.taskId());
        verify(jira).releaseWorkspace("cloud", "7", "ws");
        when(ticket.updatedAt()).thenReturn(NOW.plusSeconds(5));
        assertThatThrownBy(() -> starts.startConfigured(edited, choice.itemSettings())).hasMessageContaining("Refresh the ticket");

        // Once the attempt was persisted it can be replayed even though the ticket has changed.
        when(work.forTask(edited.taskId().toString())).thenReturn(Optional.of(mock(WorkItem.class, withSettings().mockMaker(MockMakers.INLINE))));
        starts.startConfigured(edited, choice.itemSettings());
        verify(starter).start(edited);
    }

    @Test
    void anIssueOrTicketWhoseTaskIsOverStartsTheNextOneAfterIt()
    {
        WorkspaceStore workspaces = mock(WorkspaceStore.class);
        Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(workspace.id()).thenReturn("ws");
        when(workspace.issueHost()).thenReturn("github.com");
        when(workspace.monitoredRepository()).thenReturn(RepoRef.of("owner", "repo"));
        when(workspaces.findAll()).thenReturn(ImmutableList.of(workspace));
        when(workspaces.findById("ws")).thenReturn(Optional.of(workspace));
        RepositoryIssueStore issues = mock(RepositoryIssueStore.class);
        when(issues.find(workspaces, workspace, 31)).thenReturn(Optional.of(new RepositoryIssue(310, 31, "Blank error on a large upload", "", "ben", "", "",
                ImmutableList.of(), ImmutableList.of(), 0, NOW, NOW, Optional.empty())));
        JiraIssue ticket = mock(JiraIssue.class, withSettings().mockMaker(MockMakers.INLINE));
        when(ticket.connectionId()).thenReturn("site");
        when(ticket.cloudId()).thenReturn("cloud");
        when(ticket.id()).thenReturn("7");
        when(ticket.key()).thenReturn("DEMO-7");
        when(ticket.title()).thenReturn("Uploads fail over 10 MB");
        when(ticket.body()).thenReturn("");
        when(ticket.updatedAt()).thenReturn(NOW);
        when(ticket.workspace()).thenReturn(Optional.of(new JiraDtos.WorkspaceLink("ws", "Repo")));
        JiraService jira = mock(JiraService.class);
        when(jira.cachedIssue("cloud", "7")).thenReturn(Optional.of(ticket));
        WorkItemStore workItems = mock(WorkItemStore.class);
        WorkItemLink source = GoalReferenceReader.issueLink(new HostedIssueSource("github.com", 310, "owner/repo", 31, "https://github.com/owner/repo/issues/31",
                "Blank error on a large upload", "", NOW), NOW);
        WorkItem item = new WorkItem("work", "ws", "Blank error on a large upload", WorkItem.Kind.DEVELOP, "", WorkItem.CompletionRule.MERGED_DELIVERY,
                WorkItem.State.WORKING, 2, ImmutableList.of(source), ImmutableList.of(), NOW, NOW, WorkItem.Priority.NORMAL, ImmutableList.of(), Optional.empty(), 0,
                ImmutableList.of(), Optional.empty());
        when(workItems.find("work")).thenReturn(Optional.of(item));
        IssueDevelopmentService development = mock(IssueDevelopmentService.class);
        ItemTaskStarter starts = new ItemTaskStarter(mock(InteractiveAgentTaskStarter.class), mock(ModelSettingsService.class), mock(AppSettingsService.class), workspaces,
                workItems, issues, jira, mock(WorkItemService.class), development);
        String issueRef = "issue:owner/repo#31";
        String ticketRef = AgendaRefs.jira("cloud", "7");

        when(development.metadata("ws", 310)).thenReturn(metadata(false));
        when(ticket.task()).thenReturn(Optional.of(new JiraDtos.TaskLink("task", "ws", false)));
        assertThat(ImmutableList.of(starts.item(issueRef), starts.item(ticketRef), starts.workItem("ws", "work")))
                .extracting(ItemTaskStarter.Start::replaces).containsOnly(Optional.empty());
        assertThat(starts.before(issueRef)).isEmpty();

        when(development.metadata("ws", 310)).thenReturn(metadata(true));
        when(ticket.task()).thenReturn(Optional.of(new JiraDtos.TaskLink("task", "ws", true)));
        assertThat(ImmutableList.of(starts.item(issueRef), starts.item(ticketRef), starts.workItem("ws", "work")))
                .extracting(ItemTaskStarter.Start::replaces).containsOnly(Optional.of("task"));
        assertThat(starts.before(issueRef)).contains("task");
        when(ticket.workspace()).thenReturn(Optional.empty());
        assertThat(starts.before(ticketRef)).as("a ticket without a repository says it too").contains("task");

        assertThat(starts.finished(issueRef)).isFalse();
        when(workItems.findByIdentity(source.identity())).thenReturn(Optional.of(item.withState(WorkItem.State.DONE)));
        assertThat(starts.finished(issueRef)).isTrue();

        // The first task was unlinked from the ticket since.
        TaskId unlinked = TaskId.random();
        assertThat(starts.has(ticketRef, unlinked)).isFalse();
        assertThat(starts.has(issueRef, unlinked)).isTrue();
        when(ticket.task()).thenReturn(Optional.of(new JiraDtos.TaskLink(unlinked.toString(), "ws", false)));
        assertThat(starts.has(ticketRef, unlinked)).isTrue();
    }

    private static IssueDevelopmentService.Metadata metadata(boolean ended)
    {
        return new IssueDevelopmentService.Metadata("ISSUE:github.com:310", false, Optional.of(new IssueDevelopmentService.TaskLink("task", "ws", ended)));
    }

    @Test
    void editedPromptReplacesOnlyTheFirstMessageAndKeepsTheItemLink()
    {
        InteractiveAgentTaskStarter starter = mock(InteractiveAgentTaskStarter.class);
        ModelSettingsService models = mock(ModelSettingsService.class);
        AppSettingsService settings = mock(AppSettingsService.class);
        WorkspaceStore workspaces = mock(WorkspaceStore.class);
        WorkItemStore workItems = mock(WorkItemStore.class);
        when(workItems.find("work")).thenReturn(Optional.of(new WorkItem("work", "ws1", "Show delivery dates", WorkItem.Kind.DEVELOP, "",
                WorkItem.CompletionRule.MERGED_DELIVERY, WorkItem.State.PLANNED, 2, ImmutableList.of(), ImmutableList.of(), NOW, NOW, WorkItem.Priority.NORMAL,
                ImmutableList.of(), Optional.empty(), 0, ImmutableList.of(), Optional.empty())));
        Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(workspaces.findById("ws1")).thenReturn(Optional.of(workspace));
        when(models.agentModel(AgentModelType.DEVELOPMENT, Optional.of("ws1")))
                .thenReturn(new AgentModelSetting(AgentModelType.DEVELOPMENT, true, "claude", "Claude Code", "opus", "Opus", Optional.empty()));
        when(models.get()).thenReturn(claude());
        when(settings.developmentAutomation()).thenReturn(new DevelopmentAutomation(true, AutomationLevel.DRAFT_PR, Optional.empty()));
        List<InteractiveTaskStart> sent = new ArrayList<>();
        when(starter.start(any(), any(), any(), any())).thenAnswer(call -> {
            InteractiveTaskStart start = call.getArgument(0);
            sent.add(start);
            return created(start.taskId(), Optional.of("ws1"), true, "Show delivery dates", start.laneId(), new RepositoryIdentity("owner", "repository"),
                    Path.of("/tmp/item-task"), start.defaults(), NOW);
        });
        ItemTaskStarter starts = new ItemTaskStarter(starter, models, settings, workspaces, workItems, mock(RepositoryIssueStore.class), mock(JiraService.class),
                mock(WorkItemService.class), mock(IssueDevelopmentService.class));
        ItemTaskStarter.Start canonical = starts.workItem("ws1", "work");

        starts.startWorkItem(canonical, Optional.of(typed("Only the cart page")), "work", 2, new TaskId(UUID.randomUUID()), "edited", Runnable::run, () -> {});
        starts.startWorkItem(canonical, Optional.empty(), "work", 2, new TaskId(UUID.randomUUID()), "usual", Runnable::run, () -> {});

        assertThat(sent).extracting(InteractiveTaskStart::message).containsExactly(typed("Only the cart page"), canonical.message());
        assertThat(sent).extracting(InteractiveTaskStart::workItemId).containsOnly(Optional.of("work"));
    }

    private static ModelSettingsService.ModelSettings claude()
    {
        return new ModelSettingsService.ModelSettings(ImmutableList.of(), ImmutableList.of(new ModelSettingsService.Provider("claude", "Claude Code",
                Optional.empty(), AgentProviderStatus.Readiness.READY, Optional.empty(), "", Optional.empty(),
                new AgentCapabilities(true, true, true, ImmutableSet.of(AgentPermissionPolicy.AUTO), ImmutableSet.of()), ImmutableList.of(), "opus", "")),
                ImmutableList.of(), ImmutableList.of(), Optional.empty());
    }
}
