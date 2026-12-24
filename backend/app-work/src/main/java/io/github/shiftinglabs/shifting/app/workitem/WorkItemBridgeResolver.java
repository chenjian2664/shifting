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

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.google.common.base.Splitter;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskState;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.spi.BridgeResolver;
import io.github.shiftinglabs.shifting.agent.spi.WorkItemBridge;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.items.PrivateItems;
import io.github.shiftinglabs.shifting.app.service.epic.EpicService;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.core.domain.GoalItem;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.Objects.requireNonNull;

@Component
public class WorkItemBridgeResolver
        implements BridgeResolver<WorkItemBridge>
{
    private final AgentTaskStore tasks;
    private final ObjectProvider<WorkItemCatalog> catalog;
    private final ObjectProvider<WorkItemService> work;
    private final ObjectProvider<EpicService> epics;
    private final WorkItemStore items;
    private final WorkLinkStore links;
    private final ObjectProvider<PrivateItems> privateItems;
    private final ObjectMapper mapper;
    private final Clock clock;

    public WorkItemBridgeResolver(AgentTaskStore tasks, ObjectProvider<WorkItemCatalog> catalog, ObjectProvider<WorkItemService> work, ObjectProvider<EpicService> epics,
            WorkItemStore items, WorkLinkStore links, ObjectProvider<PrivateItems> privateItems, ObjectMapper mapper, Clock clock)
    {
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.catalog = requireNonNull(catalog, "catalog is null");
        this.work = requireNonNull(work, "work is null");
        this.epics = requireNonNull(epics, "epics is null");
        this.items = requireNonNull(items, "items is null");
        this.links = requireNonNull(links, "links is null");
        this.privateItems = requireNonNull(privateItems, "privateItems is null");
        this.mapper = requireNonNull(mapper, "mapper is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    @Override
    public Optional<WorkItemBridge> resolve(String taskId)
    {
        return readable(taskId).map(task -> new WorkItemBridge(raw -> call(taskId, raw)));
    }

    private Optional<AgentTask> readable(String taskId)
    {
        return tasks.find(TaskId.valueOf(taskId)).filter(task -> task.state() == TaskState.OPEN && task.workspaceId().isPresent()
                && task.worktreeRemovedAt().isEmpty());
    }

    private String call(String taskId, String raw)
    {
        AgentTask task = readable(taskId).orElseThrow(() -> new IllegalStateException("Work items are no longer available to this task"));
        String workspaceId = task.workspaceId().orElseThrow();
        try {
            checkArgument(raw.length() <= 400000, "Work item request is too long");
            JsonNode args = mapper.readTree(raw);
            checkArgument(args != null && args.isObject(), "Expected an object");
            String action = text(args, "action", 20);
            Set<String> allowed = switch (action) {
                case "LIST" -> ImmutableSet.of("action", "query", "offset");
                case "READ" -> ImmutableSet.of("action", "id");
                case "CREATE" -> ImmutableSet.of("action", "operationKey", "title", "description", "epicId");
                case "MARK_EPIC" -> ImmutableSet.of("action", "id");
                case "ASSIGN_EPIC" -> ImmutableSet.of("action", "id", "epicId");
                case "LINK_CONTEXT", "UNLINK_CONTEXT" -> ImmutableSet.of("action", "id", "targetId");
                default -> throw new IllegalArgumentException("action must be LIST, READ, CREATE, MARK_EPIC, ASSIGN_EPIC, LINK_CONTEXT or UNLINK_CONTEXT");
            };
            args.fieldNames().forEachRemaining(key -> checkArgument(allowed.contains(key), "Unknown field: %s", key));
            boolean publicTask = privateItems.getObject().publicTask(task);
            if (publicTask) {
                // What a link is removed from may be gone by now, and removing it tells nothing.
                Stream.of("id", "epicId", "targetId").filter(args::has).filter(key -> !action.equals("UNLINK_CONTEXT") || !key.equals("targetId"))
                        .map(key -> text(args, key, 200)).map(id -> catalog.getObject().read(workspaceId, EpicSources.localId(id).orElse(id)))
                        .filter(item -> isPrivate(task, item) && !near(task, item))
                        .flatMap(item -> privateItems.getObject().refusal(task, name(item), names(item)).stream()).findFirst().ifPresent(reason -> {
                            throw new IllegalArgumentException(reason);
                        });
            }
            Object result = switch (action) {
                case "LIST" -> {
                    String query = args.has("query") ? text(args, "query", 500).toLowerCase(Locale.ROOT) : "";
                    checkArgument(!args.has("offset") || args.get("offset").isIntegralNumber() && args.get("offset").canConvertToInt(), "offset must be an integer");
                    int offset = args.path("offset").asInt();
                    checkArgument(offset >= 0, "offset must be nonnegative");
                    Predicate<Collection<String>> brought = privateItems.getObject().brought(task);
                    boolean closed = privateItems.getObject().closed(task);
                    List<UnifiedWorkItem> found = catalog.getObject().list(workspaceId).stream()
                            .filter(item -> (item.title() + " " + item.id()).toLowerCase(Locale.ROOT).contains(query)).collect(toImmutableList());
                    List<UnifiedWorkItem> told = found.stream().filter(item -> !publicTask || !isPrivate(task, item) || near(task, item) || brought.test(names(item)))
                            .collect(toImmutableList());
                    List<Entry> shown = told.stream().skip(offset).limit(50)
                            .map(item -> closed || !isPrivate(task, item) || near(task, item)
                                    ? new Entry(item.id(), item.source(), item.title(), item.status(), item.work().map(WorkItemView::isEpic).orElse(false))
                                    : new Entry(item.id(), item.source(), name(item), "private: opens with the user's next message", false))
                            .collect(toImmutableList());
                    yield told.size() == found.size() ? shown : ImmutableMap.of("items", shown, "leftOut",
                            (found.size() - told.size()) + " private items, since this repository is public. If the user means one, ask them to pick or name it.");
                }
                case "READ" -> {
                    String id = args.has("id") ? text(args, "id", 200) : items.findByIdentity(WorkItemLink.taskIdentity(taskId))
                            .filter(item -> item.workspaceId().equals(workspaceId)).map(WorkItem::id)
                            .orElseThrow(() -> new IllegalArgumentException("This task has no work item; LIST then READ an id"));
                    yield read(task, publicTask, id);
                }
                case "CREATE" -> {
                    String operation = text(args, "operationKey", 100);
                    String id = UUID.nameUUIDFromBytes(("agent-work:" + taskId + ":" + operation).getBytes(UTF_8)).toString();
                    String title = text(args, "title", 500);
                    String description = text(args, "description", 65536);
                    WorkItemView created = args.has("epicId")
                            ? work.getObject().createInEpic(workspaceId, id, text(args, "epicId", 200), title, WorkItem.Kind.DEVELOP, description,
                                    WorkItem.CompletionRule.MERGED_DELIVERY)
                            : work.getObject().create(workspaceId, id, title, WorkItem.Kind.DEVELOP, description, WorkItem.CompletionRule.MERGED_DELIVERY);
                    links.save(new WorkLink(WorkLink.work(id), CAME_FROM, WorkLink.task(taskId), workspaceId, clock.instant(), WorkLink.taskTitle(clip(task.title(), 200)),
                            Optional.empty()));
                    yield created;
                }
                case "MARK_EPIC" -> {
                    String id = text(args, "id", 200);
                    epics.getObject().setLocalEpic(workspaceId, id, true);
                    yield read(task, publicTask, id);
                }
                case "ASSIGN_EPIC" -> {
                    String id = text(args, "id", 200);
                    WorkItemService.EpicJoin joined = work.getObject().joinLocalEpic(workspaceId, text(args, "epicId", 200), id);
                    ObjectNode assigned = read(task, publicTask, id);
                    joined.movedFrom().ifPresent(epic -> assigned.put("movedFrom", epic));
                    yield assigned;
                }
                case "LINK_CONTEXT", "UNLINK_CONTEXT" -> {
                    WorkItemView item = catalog.getObject().read(workspaceId, text(args, "id", 200)).work()
                            .orElseThrow(() -> new IllegalArgumentException("Context links require a local work item"));
                    String targetId = text(args, "targetId", 200);
                    if (action.equals("LINK_CONTEXT")) {
                        catalog.getObject().linkContext(workspaceId, item.id(), item.revision(), targetId);
                    }
                    else {
                        catalog.getObject().unlinkContext(workspaceId, item.id(), item.revision(), targetId);
                    }
                    yield read(task, publicTask, item.id());
                }
                default -> throw new IllegalArgumentException("Unknown action");
            };
            return mapper.writeValueAsString(result);
        }
        catch (JsonProcessingException failure) {
            throw new IllegalArgumentException("Invalid work item JSON", failure);
        }
    }

    /** An issue is as public as its repository, unless its host shows it to members only. */
    private boolean isPrivate(AgentTask task, UnifiedWorkItem item)
    {
        return item.source() != UnifiedWorkItem.Source.ISSUE || item.reference().filter(issue -> privateItems.getObject().privateIssue(task, issue.key())).isPresent();
    }

    /** Whether the task made it and the user added nothing, or the task delivers it, delivers something that links to it, or works in the same Epic. */
    private boolean near(AgentTask task, UnifiedWorkItem item)
    {
        return items.find(item.id()).filter(made -> privateItems.getObject().made(task, made)).isPresent()
                || items.findByIdentity(WorkItemLink.taskIdentity(task.id().toString())).filter(own -> own.id().equals(item.id())
                        || own.contextLinks().stream().anyMatch(link -> link.targetId().equals(item.id()))
                        || own.epicId().filter(epic -> epic.equals(item.id()) || epic.equals(EpicSources.localEpicId(item.id()))
                                || names(item).contains(epic) || item.work().flatMap(WorkItemView::epicId).filter(epic::equals).isPresent()).isPresent()).isPresent();
    }

    /** A ticket's key, or a local item by its id, since its title is private too. */
    private static String name(UnifiedWorkItem item)
    {
        return item.source() == UnifiedWorkItem.Source.LOCAL ? "work:" + item.id() : item.reference().map(GoalItem::label).orElse(item.id());
    }

    private static List<String> names(UnifiedWorkItem item)
    {
        ImmutableList.Builder<String> names = ImmutableList.<String>builder().add(name(item), item.id(), "work:" + item.id());
        // A pick names a ticket by its site and id.
        item.reference().filter(reference -> reference.kind() == GoalItemKind.JIRA).map(reference -> Splitter.on(':').splitToList(reference.key()))
                .filter(parts -> parts.size() == 3).ifPresent(parts -> names.add(AgendaRefs.jira(parts.get(1), parts.get(2)), WorkLink.jira(parts.get(1), parts.get(2))));
        return names.build();
    }

    private ObjectNode read(AgentTask task, boolean publicTask, String id)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        UnifiedWorkItem item = catalog.getObject().read(workspaceId, id);
        ObjectNode result = mapper.valueToTree(item);
        if (publicTask && !isPrivate(task, item) && !(privateItems.getObject().closed(task) && (near(task, item)
                || privateItems.getObject().brought(task).test(names(item))))) {
            // Everyone sees the issue, but the user's text on it, its Epic, its history and what it links to are theirs alone.
            result.remove(ImmutableList.of("work", "repositories"));
            return result.put("leftOut", "The user's own notes, links and history on this issue are private");
        }
        result.set("contextLinks", mapper.valueToTree(item.work().isPresent() ? catalog.getObject().contextLinks(workspaceId, item.id()) : ImmutableList.of()));
        return result;
    }

    private static String text(JsonNode args, String key, int limit)
    {
        JsonNode value = args.path(key);
        checkArgument(value.isTextual() && !value.asText().isBlank() && value.asText().length() <= limit, "%s must contain 1–%s characters", key, limit);
        return value.asText();
    }

    private record Entry(String id, UnifiedWorkItem.Source source, String title, String status, boolean isEpic) {}
}
