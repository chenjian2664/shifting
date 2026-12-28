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

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskState;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentUnitOfWork;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.TaskTools;
import io.github.shiftinglabs.shifting.app.agenda.ReadyWork;
import io.github.shiftinglabs.shifting.app.agent.LookUpTools;
import io.github.shiftinglabs.shifting.app.agent.RelatedWorkspaceWork;
import io.github.shiftinglabs.shifting.app.items.HeldSources;
import io.github.shiftinglabs.shifting.app.items.PrivateItems;
import io.github.shiftinglabs.shifting.app.service.epic.EpicService;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.app.service.epic.InMemoryEpicStore;
import io.github.shiftinglabs.shifting.app.service.settings.SourceLimit;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemContextLink;
import io.github.shiftinglabs.shifting.core.domain.WorkItemEvent;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.MockMakers;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.attended;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.tools;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.nothingClosed;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.provider;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestWorkItemTools
{
    private final LookUpTools names = mock(LookUpTools.class);
    private final HeldSources held = mock(HeldSources.class);
    private final RelatedWorkspaceWork related = mock(RelatedWorkspaceWork.class);

    @Test
    void agentCreationIsLocalScopedIdempotentAndRevokedWithTheTask()
            throws Exception
    {
        String taskId = UUID.randomUUID().toString();
        AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        when(task.state()).thenReturn(TaskState.OPEN);
        when(task.workspaceId()).thenReturn(Optional.of("workspace"));
        when(task.worktreeRemovedAt()).thenReturn(Optional.empty());
        when(task.title()).thenReturn("Raise the limit");
        AgentTaskStore tasks = mock(AgentTaskStore.class);
        when(tasks.find(TaskId.valueOf(taskId))).thenReturn(Optional.of(task));
        WorkItemService work = mock(WorkItemService.class);
        WorkItemCatalog catalog = mock(WorkItemCatalog.class);
        DefaultListableBeanFactory beans = new DefaultListableBeanFactory();
        beans.registerSingleton("work", work);
        beans.registerSingleton("catalog", catalog);
        WorkItemTools feature = new WorkItemTools(tasks, beans.getBeanProvider(WorkItemCatalog.class), beans.getBeanProvider(WorkItemService.class),
                beans.getBeanProvider(EpicService.class), mock(WorkItemStore.class), mock(WorkLinkStore.class), provider(held), nothingClosed(), provider(names), provider(related),
                new ObjectMapper().findAndRegisterModules(), Clock.systemUTC());
        Tool tool = tools(feature, attended(taskId)).get("work_items");
        assertThatThrownBy(() -> tool.call("{\"action\":\"CREATE\",\"source\":\"GITHUB\"}"))
                .hasMessage("Work item call failed: Unknown field: source");
        assertThat(tool.subagents()).isTrue();
        assertThat(new ObjectMapper().readTree(tool.inputSchema()).at("/properties/action/enum").toString())
                .isEqualTo("[\"CREATE\",\"MARK_EPIC\",\"ASSIGN_EPIC\",\"LINK_CONTEXT\",\"UNLINK_CONTEXT\"]");
        // Where subagents only read, the main agent alone writes.
        TaskTools.Session reading = new TaskTools.Session(taskId, attended(taskId).scope().withReadOnlySubagents(true), attended(taskId).approvals());
        assertThat(tools(feature, reading).get("work_items").subagents()).isFalse();
        // Reading moved to look_up, which an older conversation does not know yet.
        assertThatThrownBy(() -> tool.call("{\"action\":\"READ\",\"id\":\"private\"}")).hasMessageContaining("look_up reads and finds work items");
        verifyNoInteractions(work, catalog);
        String request = "{\"action\":\"CREATE\",\"operationKey\":\"one\",\"title\":\"Retain context\",\"description\":\"Reproduction and acceptance criteria\"}";
        tool.call(request);
        tool.call(request);
        ArgumentCaptor<String> ids = ArgumentCaptor.forClass(String.class);
        verify(work, times(2)).create(eq("workspace"), ids.capture(), eq("Retain context"), eq(WorkItem.Kind.DEVELOP),
                eq("Reproduction and acceptance criteria"), eq(WorkItem.CompletionRule.MERGED_DELIVERY));
        assertThat(ids.getAllValues().getFirst()).isEqualTo(ids.getAllValues().getLast());
        // Its text may retell what the task has read.
        verify(held, times(2)).wrote(task, ids.getValue());
        when(task.state()).thenReturn(TaskState.COMPLETED);
        assertThat(feature.offer(attended(taskId))).isEmpty();
        assertThatThrownBy(() -> tool.call(request)).hasMessageContaining("no longer available");
    }

    @Test
    void agentCanMarkAndPopulateALocalEpicByTheNamesThatLookUpGives()
            throws Exception
    {
        String taskId = UUID.randomUUID().toString();
        AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        when(task.state()).thenReturn(TaskState.OPEN);
        when(task.workspaceId()).thenReturn(Optional.of("workspace"));
        when(task.worktreeRemovedAt()).thenReturn(Optional.empty());
        when(task.title()).thenReturn("Raise the limit");
        AgentTaskStore tasks = mock(AgentTaskStore.class);
        when(tasks.find(TaskId.valueOf(taskId))).thenReturn(Optional.of(task));
        WorkItemService work = mock(WorkItemService.class);
        EpicService epics = mock(EpicService.class);
        WorkItemCatalog catalog = mock(WorkItemCatalog.class);
        WorkItemView view = mock(WorkItemView.class, withSettings().mockMaker(MockMakers.INLINE));
        when(view.isEpic()).thenReturn(true);
        UnifiedWorkItem item = new UnifiedWorkItem("local-item", UnifiedWorkItem.Source.LOCAL, "Private Epic", "Outcome", "PLANNED", false,
                Instant.now(), Optional.empty(), Optional.of(view), Optional.of("workspace"), ImmutableList.of(), Optional.empty());
        when(catalog.read("workspace", "local-item")).thenReturn(item);
        DefaultListableBeanFactory beans = new DefaultListableBeanFactory();
        beans.registerSingleton("work", work);
        beans.registerSingleton("epics", epics);
        beans.registerSingleton("catalog", catalog);
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        WorkItemTools feature = new WorkItemTools(tasks, beans.getBeanProvider(WorkItemCatalog.class), beans.getBeanProvider(WorkItemService.class),
                beans.getBeanProvider(EpicService.class), mock(WorkItemStore.class), mock(WorkLinkStore.class), provider(held), nothingClosed(), provider(names),
                provider(related), mapper, Clock.systemUTC());
        Tool tool = tools(feature, attended(taskId)).get("work_items");
        assertThatThrownBy(() -> tool.call("{\"action\":\"MARK_EPIC\",\"id\":\"local-item\",\"workspaceId\":\"other\"}"))
                .hasMessageContaining("Unknown field: workspaceId");
        assertThatThrownBy(() -> tool.call("{\"action\":\"MARK_EPIC\"}")).hasMessageContaining("id must contain");
        verifyNoInteractions(epics, work, catalog);
        String marked = tool.call("{\"action\":\"MARK_EPIC\",\"id\":\"work:local-item\"}");
        verify(epics).setLocalEpic("workspace", "local-item", true);
        assertThat(mapper.readTree(marked).at("/work/isEpic").asBoolean()).isTrue();
        tool.call("{\"action\":\"CREATE\",\"operationKey\":\"child\",\"title\":\"Connector\",\"description\":\"Acceptance criteria\",\"epicId\":\"work:local-item\"}");
        verify(work).createInEpic(eq("workspace"), anyString(), eq("LOCAL:local-item"), eq("Connector"), eq(WorkItem.Kind.DEVELOP), eq("Acceptance criteria"),
                eq(WorkItem.CompletionRule.MERGED_DELIVERY));
        when(work.joinLocalEpic("workspace", "LOCAL:local-item", "existing-child")).thenReturn(new WorkItemService.EpicJoin(view, Optional.of("LOCAL:other")));
        UnifiedWorkItem child = item("existing-child", UnifiedWorkItem.Source.LOCAL, "", "");
        when(catalog.read("workspace", "existing-child")).thenReturn(child);
        JsonNode assigned = mapper.readTree(tool.call("{\"action\":\"ASSIGN_EPIC\",\"id\":\"existing-child\",\"epicId\":\"epic:LOCAL:local-item\"}"));
        assertThat(assigned.path("id").asText()).isEqualTo("existing-child");
        assertThat(assigned.path("movedFrom").asText()).isEqualTo("LOCAL:other");
    }

    @Test
    void anAgentSavesWhoDoesEachPartOfAnEpicAndWhatThePartsWaitOn()
            throws Exception
    {
        AgentTask task = task("Raise the limit");
        AgentTask split = task("Raise it for exports");
        AgentTask other = task("The user's own");
        AgentTaskStore tasks = mock(AgentTaskStore.class);
        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        when(related.started(task)).thenReturn(ImmutableList.of(split));
        WorkspaceStore workspaces = mock(WorkspaceStore.class);
        when(workspaces.findById("workspace")).thenReturn(Optional.of(mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE))));
        GoalReferenceReader references = mock(GoalReferenceReader.class);
        for (AgentTask each : ImmutableList.of(task, split)) {
            when(references.requireLink("workspace", GoalItemKind.TASK, each.id().toString())).thenReturn(GoalReferenceReader.taskLink(each));
        }
        when(references.view(eq("workspace"), any())).thenAnswer(call -> {
            GoalItem link = call.getArgument(1);
            return new GoalItemView(link.kind(), link.key(), link.label(), link.title(), GoalItemState.WORKING, "Running", false, Optional.empty(), Optional.empty(),
                    Optional.of(Instant.EPOCH), Optional.empty());
        });
        AgentUnitOfWork transactions = new AgentUnitOfWork()
        {
            @Override
            public <T> T execute(Supplier<T> work)
            {
                return work.get();
            }
        };
        WorkItemService work = new WorkItemService(new InMemoryWorkItemStore(), workspaces, references, mock(EpicSources.class), new InMemoryEpicStore(), tasks, transactions,
                Clock.systemUTC());
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        Tool tool = tools(new WorkItemTools(tasks, provider(mock(WorkItemCatalog.class)), provider(work), provider(mock(EpicService.class)), mock(WorkItemStore.class),
                mock(WorkLinkStore.class), provider(held), nothingClosed(), provider(names), provider(related), mapper, Clock.systemUTC()),
                attended(task.id().toString())).get("work_items");

        String part = "{\"action\":\"CREATE\",\"operationKey\":\"%s\",\"title\":\"%s\",\"description\":\"Done when it runs\",\"epicId\":\"LOCAL:epic\"%s}";
        String first = mapper.readTree(tool.call(part.formatted("1", "Uploads", ",\"task\":\"this\""))).path("id").asText();
        String second = mapper.readTree(tool.call(part.formatted("2", "Exports", ",\"task\":\"task:" + split.id() + "\""))).path("id").asText();
        String waiting = part.formatted("3", "Imports", ",\"waitsOn\":[\"work:" + first + "\"]");
        JsonNode third = mapper.readTree(tool.call(waiting));
        assertThat(third.path("blockedBy")).extracting(JsonNode::asText).containsExactly(first);
        // Sent again, it is the same item, and nothing is saved twice.
        assertThat(mapper.readTree(tool.call(waiting)).path("revision")).isEqualTo(third.path("revision"));

        List<WorkItemView> parts = work.list("workspace");
        assertThat(parts).extracting(WorkItemView::title, WorkItemView::state).containsExactlyInAnyOrder(
                tuple("Uploads", WorkItem.State.WORKING), tuple("Exports", WorkItem.State.WORKING), tuple("Imports", WorkItem.State.PLANNED));
        assertThat(work.forTask(split.id().toString())).map(WorkItem::id).contains(second);
        // What a task does already is not offered, and what waits only once the other is done.
        assertThat(ReadyWork.ready(parts)).isEmpty();
        work.change("workspace", first, new WorkItemCommand("finish", parts.stream().filter(item -> item.id().equals(first)).findFirst().orElseThrow().revision(),
                WorkItemCommand.Action.FINISH, Optional.empty(), Optional.empty(), Optional.empty(), "", Optional.empty(), Optional.empty(), false));
        assertThat(ReadyWork.ready(work.list("workspace"))).extracting(WorkItemView::title).containsExactly("Imports");

        assertThatThrownBy(() -> tool.call(part.formatted("4", "Reports", ",\"task\":\"" + other.id() + "\"")))
                .hasMessage("Work item call failed: task is \"this\" or the targetTaskId of a task that this one started");
        assertThatThrownBy(() -> tool.call("{\"action\":\"CREATE\",\"operationKey\":\"5\",\"title\":\"Loose\",\"description\":\"Text\",\"waitsOn\":[\"work:" + first + "\"]}"))
                .hasMessage("Work item call failed: waitsOn needs epicId, since work waits only on work of its own Epic");
        assertThatThrownBy(() -> tool.call(part.formatted("6", "Reports", ",\"waitsOn\":\"" + first + "\"")))
                .hasMessage("Work item call failed: waitsOn must list at most 16 work items");
        assertThat(work.list("workspace")).hasSize(3);
    }

    private static AgentTask task(String title)
    {
        return created(TaskId.random(), Optional.of("workspace"), true, title, AgentLaneId.CODEX_CLI, new RepositoryIdentity("owner", "repo"), Path.of("/tmp/task"),
                AgentPermissionPolicy.AUTO, Instant.EPOCH);
    }

    @Test
    void aPublicRepositorysTaskSeesOnlyWhatIsPublicItsOwnOrBroughtIn()
            throws Exception
    {
        UnifiedWorkItem issue = item("issue", UnifiedWorkItem.Source.ISSUE, "#31", "owner/repo#31");
        UnifiedWorkItem elsewhere = item("elsewhere", UnifiedWorkItem.Source.ISSUE, "#4", "owner/service#4");
        UnifiedWorkItem own = item("own", UnifiedWorkItem.Source.LOCAL, "", "");
        UnifiedWorkItem linked = item("linked", UnifiedWorkItem.Source.LOCAL, "", "");
        UnifiedWorkItem made = item("made", UnifiedWorkItem.Source.LOCAL, "", "");
        UnifiedWorkItem epic = item("epic", UnifiedWorkItem.Source.LOCAL, "", "");
        UnifiedWorkItem named = item("named", UnifiedWorkItem.Source.JIRA, "DEMO-7", "connection:cloud:10042");
        UnifiedWorkItem closed = item("closed", UnifiedWorkItem.Source.JIRA, "DEMO-9", "connection:cloud:10099");
        Shown shown = new Shown(ImmutableList.of(issue, elsewhere, own, linked, made, epic, named, closed));
        when(shown.mine().epicId()).thenReturn(Optional.of("LOCAL:epic"));
        WorkItem followUp = mock(WorkItem.class, withSettings().mockMaker(MockMakers.INLINE));
        when(shown.items().find("made")).thenReturn(Optional.of(followUp));
        when(shown.gate().made(shown.task(), followUp)).thenReturn(true);
        when(shown.gate().privateIssue(shown.task(), "owner/service#4")).thenReturn(true);
        // A pick names the ticket by its site and id.
        when(shown.gate().brought(shown.task())).thenReturn(names -> names.contains("jira:cloud:10042"));
        when(shown.gate().closed(shown.task())).thenReturn(true);
        when(shown.gate().refusal(eq(shown.task()), eq("DEMO-9"), anyCollection())).thenReturn(Optional.of("DEMO-9 is private"));
        when(shown.gate().refusal(eq(shown.task()), eq("#4"), anyCollection())).thenReturn(Optional.of("#4 is private"));

        // Linking it to the task's own item would open it a step later.
        assertThatThrownBy(() -> shown.call("{\"action\":\"LINK_CONTEXT\",\"id\":\"own\",\"targetId\":\"closed\"}")).hasMessage("Work item call failed: DEMO-9 is private");
        assertThatThrownBy(() -> shown.call("{\"action\":\"LINK_CONTEXT\",\"id\":\"own\",\"targetId\":\"elsewhere\"}")).hasMessage("Work item call failed: #4 is private");
        verify(shown.catalog(), never()).linkContext(any(), any(), anyLong(), any());
        // So would waiting on it, which names it in the item's history.
        assertThatThrownBy(() -> shown.call("{\"action\":\"CREATE\",\"operationKey\":\"wait\",\"title\":\"Part\",\"description\":\"Text\",\"epicId\":\"LOCAL:epic\","
                + "\"waitsOn\":[\"closed\"]}")).hasMessage("Work item call failed: DEMO-9 is private");
        verifyNoInteractions(shown.work());
        for (String id : ImmutableList.of("issue", "linked", "made", "epic", "named")) {
            assertThat(shown.call("{\"action\":\"LINK_CONTEXT\",\"id\":\"own\",\"targetId\":\"" + id + "\"}").path("id").asText()).isEqualTo("own");
        }
        // The agent builds an Epic of its own, by the name its instructions give, and takes away a link whose target is gone.
        shown.call("{\"action\":\"CREATE\",\"operationKey\":\"part\",\"title\":\"Part\",\"description\":\"Done when it runs\",\"epicId\":\"LOCAL:epic\"}");
        WorkItemView view = mock(WorkItemView.class, withSettings().mockMaker(MockMakers.INLINE));
        when(shown.work().joinLocalEpic("workspace", "LOCAL:epic", "made")).thenReturn(new WorkItemService.EpicJoin(view, Optional.empty()));
        // What comes back is the whole item, so the task has what the item is from.
        Set<HeldSources.Source> from = ImmutableSet.of(new HeldSources.Source(SourceLimit.Kind.JIRA, "cloud"));
        when(shown.held().sources("work:made")).thenReturn(from);
        shown.call("{\"action\":\"ASSIGN_EPIC\",\"id\":\"made\",\"epicId\":\"LOCAL:epic\"}");
        verify(shown.work()).joinLocalEpic("workspace", "LOCAL:epic", "made");
        verify(shown.held()).tell(shown.task(), from);
        shown.call("{\"action\":\"UNLINK_CONTEXT\",\"id\":\"own\",\"targetId\":\"gone\"}");
        verify(shown.catalog()).unlinkContext("workspace", "own", 0, "gone");
        ArgumentCaptor<WorkLink> saved = ArgumentCaptor.forClass(WorkLink.class);
        verify(shown.links()).save(saved.capture());
        assertThat(saved.getValue().to()).isEqualTo(shown.taskKey());
    }

    @Test
    void aTurnThatCanPublishGetsNoPrivateTitleAndNoneOfTheUsersNotes()
            throws Exception
    {
        UnifiedWorkItem issue = item("issue", UnifiedWorkItem.Source.ISSUE, "#31", "owner/repo#31");
        UnifiedWorkItem named = item("named", UnifiedWorkItem.Source.JIRA, "DEMO-7", "connection:cloud:10042");
        Shown shown = new Shown(ImmutableList.of(issue, named));
        when(shown.mine().epicId()).thenReturn(Optional.empty());
        when(shown.gate().brought(shown.task())).thenReturn(names -> names.contains("DEMO-7"));

        // Putting it in an Epic tells no more than everyone sees of it.
        WorkItemView view = mock(WorkItemView.class, withSettings().mockMaker(MockMakers.INLINE));
        when(shown.work().joinLocalEpic("workspace", "LOCAL:epic", "issue")).thenReturn(new WorkItemService.EpicJoin(view, Optional.empty()));
        UnifiedWorkItem epic = item("epic", UnifiedWorkItem.Source.ISSUE, "#70", "owner/repo#70");
        when(shown.catalog().read("workspace", "epic")).thenReturn(epic);
        JsonNode assigned = shown.call("{\"action\":\"ASSIGN_EPIC\",\"id\":\"issue\",\"epicId\":\"LOCAL:epic\"}");
        assertThat(assigned.path("description").asText()).isEqualTo("Text");
        assertThat(assigned.has("work")).isFalse();
        assertThat(assigned.has("contextLinks")).isFalse();
        assertThat(assigned.path("leftOut").asText()).contains("private");
        assertThat(assigned.has("repositories")).isFalse();
    }

    /** A task in a public repository, whose own work item links to the item "linked". */
    private static final class Shown
    {
        private final AgentTask task = created(TaskId.random(), Optional.of("workspace"), true, "Raise the limit", AgentLaneId.CODEX_CLI, new RepositoryIdentity("owner", "repo"),
                Path.of("/tmp/task"), AgentPermissionPolicy.AUTO, Instant.EPOCH);
        private final WorkItemCatalog catalog = mock(WorkItemCatalog.class);
        private final WorkItemService work = mock(WorkItemService.class);
        private final WorkItem mine = mock(WorkItem.class, withSettings().mockMaker(MockMakers.INLINE));
        private final WorkLinkStore links = mock(WorkLinkStore.class);
        private final WorkItemStore items = mock(WorkItemStore.class);
        private final HeldSources held = mock(HeldSources.class);
        private final PrivateItems gate = mock(PrivateItems.class);
        private final RelatedWorkspaceWork related = mock(RelatedWorkspaceWork.class);
        private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        private final Tool tool;

        Shown(List<UnifiedWorkItem> all)
        {
            AgentTaskStore tasks = mock(AgentTaskStore.class);
            when(tasks.find(task.id())).thenReturn(Optional.of(task));
            all.forEach(item -> when(catalog.read("workspace", item.id())).thenReturn(item));
            when(mine.id()).thenReturn("own");
            when(mine.workspaceId()).thenReturn("workspace");
            when(mine.contextLinks()).thenReturn(ImmutableList.of(new WorkItemContextLink("linked", "Linked")));
            when(items.findByIdentity(taskKey())).thenReturn(Optional.of(mine));
            when(gate.publicTask(task)).thenReturn(true);
            DefaultListableBeanFactory beans = new DefaultListableBeanFactory();
            beans.registerSingleton("catalog", catalog);
            beans.registerSingleton("work", work);
            tool = tools(new WorkItemTools(tasks, beans.getBeanProvider(WorkItemCatalog.class), beans.getBeanProvider(WorkItemService.class),
                    beans.getBeanProvider(EpicService.class), items, links, provider(held), provider(gate), provider(mock(LookUpTools.class)), provider(related), mapper,
                    Clock.systemUTC()), attended(task.id().toString())).get("work_items");
        }

        JsonNode call(String request)
                throws Exception
        {
            return mapper.readTree(tool.call(request));
        }

        HeldSources held()
        {
            return held;
        }

        AgentTask task()
        {
            return task;
        }

        String taskKey()
        {
            return "TASK:" + task.id();
        }

        WorkItemCatalog catalog()
        {
            return catalog;
        }

        WorkItemService work()
        {
            return work;
        }

        WorkItem mine()
        {
            return mine;
        }

        WorkLinkStore links()
        {
            return links;
        }

        WorkItemStore items()
        {
            return items;
        }

        PrivateItems gate()
        {
            return gate;
        }
    }

    private static UnifiedWorkItem item(String id, UnifiedWorkItem.Source source, String label, String key)
    {
        Optional<GoalItem> reference = label.isEmpty() ? Optional.empty()
                : Optional.of(new GoalItem(source == UnifiedWorkItem.Source.JIRA ? GoalItemKind.JIRA : GoalItemKind.ISSUE, key, label, "Title of " + id, Instant.EPOCH));
        WorkItemView view = mock(WorkItemView.class, withSettings().mockMaker(MockMakers.INLINE));
        when(view.id()).thenReturn(id);
        when(view.epicId()).thenReturn(Optional.empty());
        return new UnifiedWorkItem(id, source, "Title of " + id, "Text", "PLANNED", false, Instant.EPOCH, reference, Optional.of(view), Optional.of("workspace"),
                ImmutableList.of(), Optional.empty());
    }

    @Test
    void contextLinksStayScopedAndExposeOnlyDirectSummaries()
            throws Exception
    {
        String taskId = UUID.randomUUID().toString();
        AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        when(task.id()).thenReturn(TaskId.valueOf(taskId));
        when(task.state()).thenReturn(TaskState.OPEN);
        when(task.workspaceId()).thenReturn(Optional.of("workspace"));
        when(task.worktreeRemovedAt()).thenReturn(Optional.empty());
        AgentTaskStore tasks = mock(AgentTaskStore.class);
        when(tasks.find(TaskId.valueOf(taskId))).thenReturn(Optional.of(task));
        WorkItemCatalog catalog = mock(WorkItemCatalog.class);
        WorkItemView view = mock(WorkItemView.class, withSettings().mockMaker(MockMakers.INLINE));
        when(view.id()).thenReturn("local-item");
        when(view.revision()).thenReturn(4L);
        UnifiedWorkItem item = new UnifiedWorkItem("local-item", UnifiedWorkItem.Source.LOCAL, "Private work", "Source context", "PLANNED", false,
                Instant.EPOCH, Optional.empty(), Optional.of(view), Optional.of("workspace"), ImmutableList.of(), Optional.empty());
        String targetId = "ISSUE:github.com:42";
        when(catalog.read("workspace", "local-item")).thenReturn(item);
        when(catalog.read("workspace", targetId)).thenReturn(new UnifiedWorkItem(targetId, UnifiedWorkItem.Source.ISSUE, "Related issue", "Full target context", "Open",
                false, Instant.EPOCH, Optional.empty(), Optional.empty(), Optional.of("workspace"), ImmutableList.of(), Optional.empty()));
        WorkItemContextView summary = new WorkItemContextView(targetId, targetId, UnifiedWorkItem.Source.ISSUE, "Related issue", "Open", true, Optional.empty());
        WorkItemContextView closed = new WorkItemContextView("JIRA:5:cloud:7", "DEMO-7", UnifiedWorkItem.Source.JIRA, "Uploads fail", "Open", true, Optional.empty());
        when(catalog.contextLinks("workspace", "local-item")).thenReturn(ImmutableList.of(closed, summary), ImmutableList.of());
        when(names.limit(TaskId.valueOf(taskId), "JIRA:5:cloud:7")).thenReturn(Optional.of("not allowed in this repository"));
        when(view.contextLinks()).thenReturn(ImmutableList.of(new WorkItemContextLink("JIRA:5:cloud:7", "Uploads fail")));
        when(view.history()).thenReturn(ImmutableList.of(new WorkItemEvent("link", "", "LINKED", "Linked context: Uploads fail", Instant.EPOCH)));
        when(names.key(TaskId.valueOf(taskId), "owner/repo#42")).thenReturn(Optional.of(targetId));
        DefaultListableBeanFactory beans = new DefaultListableBeanFactory();
        beans.registerSingleton("catalog", catalog);
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        WorkItemTools feature = new WorkItemTools(tasks, beans.getBeanProvider(WorkItemCatalog.class), beans.getBeanProvider(WorkItemService.class),
                beans.getBeanProvider(EpicService.class), mock(WorkItemStore.class), mock(WorkLinkStore.class), provider(held), nothingClosed(), provider(names),
                provider(related), mapper, Clock.systemUTC());
        Tool tool = tools(feature, attended(taskId)).get("work_items");
        assertThatThrownBy(() -> tool.call("{\"action\":\"LINK_CONTEXT\",\"id\":\"local-item\",\"targetId\":\"other\",\"workspaceId\":\"other\"}"))
                .hasMessageContaining("Unknown field: workspaceId");
        verifyNoInteractions(catalog);
        JsonNode linked = mapper.readTree(tool.call("{\"action\":\"LINK_CONTEXT\",\"id\":\"local-item\",\"targetId\":\"owner/repo#42\"}"));
        verify(catalog).linkContext("workspace", "local-item", 4, targetId);
        assertThat(linked.toString()).doesNotContain("Uploads fail", "DEMO-7");
        assertThat(linked.at("/contextLinks/0/id").asText()).isEqualTo(targetId);
        assertThat(linked.at("/contextLinks/0/title").asText()).isEqualTo("Related issue");
        assertThat(linked.at("/contextLinks/0/status").asText()).isEqualTo("Open");
        assertThat(linked.at("/contextLinks/0/description").isMissingNode()).isTrue();
        verify(catalog, never()).read("workspace", targetId);
        JsonNode unlinked = mapper.readTree(tool.call("{\"action\":\"UNLINK_CONTEXT\",\"id\":\"local-item\",\"targetId\":\"" + targetId + "\"}"));
        verify(catalog).unlinkContext("workspace", "local-item", 4, targetId);
        assertThat(unlinked.path("contextLinks")).isEmpty();
        assertThatThrownBy(() -> tool.call("{\"action\":\"LINK_CONTEXT\",\"id\":\"" + targetId + "\",\"targetId\":\"local-item\"}"))
                .hasMessageContaining("require a local work item");
    }
}
