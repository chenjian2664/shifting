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

import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.SessionRefs;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.BridgeResolver;
import io.github.shiftinglabs.shifting.agent.spi.RelatedWorkspaceBridge;
import io.github.shiftinglabs.shifting.app.backport.BackportChainService;
import io.github.shiftinglabs.shifting.app.backport.BackportChainService.BackportDiscovery;
import io.github.shiftinglabs.shifting.app.items.PrivateItems;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceRelationships.BackportWorkspace;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.support.JsonContracts;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.util.List;
import java.util.Optional;
import java.util.function.Predicate;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkOptionalText;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static java.util.Objects.requireNonNull;

@Component
public class RelatedWorkspaceBridgeResolverImpl
        implements BridgeResolver<RelatedWorkspaceBridge>
{
    private static final ObjectMapper REQUESTS = JsonContracts.mapper();
    private final ObjectProvider<RelatedWorkspaceWork> services;
    private final AgentTaskStore tasks;
    private final AgentTurnStore turns;
    private final ObjectProvider<BackportChainService> chains;
    private final ObjectProvider<PrivateItems> privateItems;
    private final ObjectMapper mapper;
    private final WorkLinkStore links;
    private final Clock clock;

    public RelatedWorkspaceBridgeResolverImpl(ObjectProvider<RelatedWorkspaceWork> services, AgentTaskStore tasks, AgentTurnStore turns, ObjectMapper mapper,
            ObjectProvider<BackportChainService> chains, ObjectProvider<PrivateItems> privateItems, WorkLinkStore links, Clock clock)
    {
        this.services = requireNonNull(services, "services is null");
        this.chains = requireNonNull(chains, "chains is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.turns = requireNonNull(turns, "turns is null");
        this.privateItems = requireNonNull(privateItems, "privateItems is null");
        this.mapper = requireNonNull(mapper, "mapper is null");
        this.links = requireNonNull(links, "links is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    @Override
    public Optional<RelatedWorkspaceBridge> resolve(String taskId)
    {
        return services.getObject().eligible(taskId)
                // App Server cannot add dynamic root tools to a previously created thread.
                .filter(task -> task.sessionReference().stream().noneMatch(SessionRefs::usesLegacyCodexTools))
                .flatMap(task -> turns.findActive(TaskId.valueOf(taskId))
                        .map(turn -> new RelatedWorkspaceBridge(json -> call(task, task.workspaceId().orElseThrow(), turn.id(), json))));
    }

    private String call(AgentTask task, String workspaceId, TurnId turnId, String json)
    {
        String taskId = task.id().toString();
        try {
            Request request = REQUESTS.readValue(json, Request.class);
            checkArgument(request != null, "Expected an object");
            Object result = switch (request) {
                case Read read -> {
                    RelatedWorkspaceWork.View view = services.getObject().read(taskId, turnId, read.operationKey());
                    refusal(task, view).ifPresent(RelatedWorkspaceBridgeResolverImpl::refuse);
                    yield read(task, view);
                }
                case DiscoverBackport ignored -> discover(task, turnId);
                case ReadChain read -> chains.getObject().read(taskId, turnId, read.chainId());
                case Start start -> {
                    start.workspaceId().ifPresent(destination -> check(task, destination));
                    yield told(task, services.getObject().start(taskId, turnId, start.request(workspaceId), start.waits().orElse(false)));
                }
                case Suggest suggest -> told(task, services.getObject().suggest(taskId, turnId, suggest.request(workspaceId), suggest.waits().orElse(false)));
                case SaveChain save -> {
                    Stream.concat(save.destinations().stream(), save.sourcePullRequest().map(BackportChainService.SourcePullRequest::workspaceId).stream())
                            .forEach(workspace -> check(task, workspace));
                    yield chains.getObject().save(taskId, turnId, save.request(taskId));
                }
            };
            return mapper.writeValueAsString(result);
        }
        catch (JsonProcessingException failure) {
            throw new IllegalArgumentException("Invalid related work request", failure);
        }
    }

    /** Why this task may not read what the other one answered; the other one is missing until the user or Shifting starts it. */
    private Optional<String> refusal(AgentTask task, RelatedWorkspaceWork.View view)
    {
        return Optional.ofNullable(view.targetTaskId()).map(TaskId::valueOf).flatMap(tasks::find).flatMap(other -> privateItems.getObject().refusal(task, other));
    }

    /** The work as it stands, without the other task's title and answer when this one may not read them. */
    private Object told(AgentTask task, RelatedWorkspaceWork.View view)
    {
        return refusal(task, view).<Object>map(reason -> mapper.createObjectNode().put("linkId", view.linkId()).put("targetTaskId", view.targetTaskId())
                .put("targetWorkspaceId", view.targetWorkspaceId()).put("state", view.state()).put("leftOut", reason)).orElseGet(() -> read(task, view));
    }

    /** The other task's answer counts as read, so what this one writes from now on goes no further than that may. */
    private RelatedWorkspaceWork.View read(AgentTask task, RelatedWorkspaceWork.View view)
    {
        view.result().ifPresent(_ -> links.save(new WorkLink(WorkLink.task(task.id().toString()), READ, WorkLink.task(view.targetTaskId()), task.workspaceId().orElseThrow(),
                clock.instant(), clip(WorkLink.taskTitle(view.targetTitle()), 200), Optional.empty())));
        return view;
    }

    /** A private project is in the answer only once the user named it, or asked for a backport to it with {@code @backport}. */
    private ObjectNode discover(AgentTask task, TurnId turnId)
    {
        Predicate<String> tellable = privateItems.getObject().tellable(task);
        BackportDiscovery all = chains.getObject().discover(task.id().toString(), turnId);
        List<BackportWorkspace> told = all.workspaces().stream().filter(each -> tellable.test(each.workspaceId()))
                .map(each -> new BackportWorkspace(each.workspaceId(), each.name(), each.repository(),
                        each.sources().stream().filter(source -> tellable.test(source.workspaceId())).collect(toImmutableList())))
                .collect(toImmutableList());
        ObjectNode result = mapper.valueToTree(new BackportDiscovery(all.currentWorkspaceId(), told));
        return told.size() == all.workspaces().size() ? result
                : result.put("leftOut", "Private projects, since this repository is public. If the user means one, ask them to name it or to begin their message with @backport.");
    }

    private void check(AgentTask task, String workspace)
    {
        if (!task.workspaceId().equals(Optional.of(workspace))) {
            privateItems.getObject().refusal(task, workspace).ifPresent(RelatedWorkspaceBridgeResolverImpl::refuse);
        }
    }

    private static void refuse(String reason)
    {
        throw new IllegalArgumentException(reason);
    }

    @JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "action")
    @JsonSubTypes({
            @JsonSubTypes.Type(value = Read.class, name = "READ"),
            @JsonSubTypes.Type(value = DiscoverBackport.class, name = "DISCOVER_BACKPORT"),
            @JsonSubTypes.Type(value = ReadChain.class, name = "READ_CHAIN"),
            @JsonSubTypes.Type(value = Start.class, name = "START"),
            @JsonSubTypes.Type(value = Suggest.class, name = "SUGGEST"),
            @JsonSubTypes.Type(value = SaveChain.class, name = "SAVE_CHAIN")})
    private sealed interface Request permits Read, DiscoverBackport, ReadChain, Start, Suggest, SaveChain {}

    private record Read(String operationKey) implements Request
    {
        private Read
        {
            checkText(operationKey, "operationKey", 100);
        }
    }

    private record DiscoverBackport(String operationKey) implements Request
    {
        private DiscoverBackport
        {
            checkText(operationKey, "operationKey", 100);
        }
    }

    private record ReadChain(String operationKey, String chainId) implements Request
    {
        private ReadChain
        {
            checkText(operationKey, "operationKey", 100);
            checkText(chainId, "chainId", 100);
        }
    }

    /** Without a workspace, the work is split into its own task in this task's workspace, or onto one of its open pull requests. */
    private record Start(String operationKey, Optional<String> workspaceId, RelatedWorkspaceWork.Purpose purpose, String question, Optional<String> commit,
            Optional<String> revision, Optional<Boolean> waits, Optional<Integer> pullRequest) implements Request
    {
        private Start
        {
            requireNonNull(waits, "waits is null");
            // Reuse the service's admission contract before dispatch, including its purpose/commit relationship.
            // "this" stands in for the task's own workspace, which request() fills in.
            requireNonNull(workspaceId, "workspaceId is null");
            new RelatedWorkspaceWork.Request(operationKey, workspaceId.orElse("this"), purpose, question, commit, revision, pullRequest);
        }

        RelatedWorkspaceWork.Request request(String sourceWorkspaceId)
        {
            return new RelatedWorkspaceWork.Request(operationKey, workspaceId.orElse(sourceWorkspaceId), purpose, question, commit, revision, pullRequest);
        }
    }

    /** Always a fix split into its own task here: the only work an agent may offer without being asked. */
    private record Suggest(String operationKey, String question, Optional<Boolean> waits) implements Request
    {
        private Suggest
        {
            requireNonNull(waits, "waits is null");
            new RelatedWorkspaceWork.Request(operationKey, "this", RelatedWorkspaceWork.Purpose.FIX, question, Optional.empty(), Optional.empty(), Optional.empty());
        }

        RelatedWorkspaceWork.Request request(String sourceWorkspaceId)
        {
            return new RelatedWorkspaceWork.Request(operationKey, sourceWorkspaceId, RelatedWorkspaceWork.Purpose.FIX, question, Optional.empty(), Optional.empty(),
                    Optional.empty());
        }
    }

    private record SaveChain(String operationKey, Optional<String> sourceTaskId, Optional<String> chainId, List<String> destinations,
            Optional<BackportChainService.SourcePullRequest> sourcePullRequest, Optional<List<Integer>> sourceHops) implements Request
    {
        private SaveChain
        {
            checkText(operationKey, "operationKey", 100);
            checkOptionalText(sourceTaskId, "sourceTaskId", 100);
            requireNonNull(sourcePullRequest, "sourcePullRequest is null");
            checkArgument(sourceTaskId.isEmpty() || sourcePullRequest.isEmpty(), "Choose a source conversation or an existing PR");
            checkOptionalText(chainId, "chainId", 100);
            destinations = ImmutableList.copyOf(destinations);
            checkArgument(!destinations.isEmpty() && destinations.size() <= 20, "Choose 1 to 20 destinations");
            destinations.forEach(value -> checkText(value, "destination", 100));
            requireNonNull(sourceHops, "sourceHops is null");
            sourceHops = sourceHops.map(ImmutableList::copyOf);
            checkArgument(sourceHops.isEmpty() || sourceHops.orElseThrow().size() == destinations.size(), "Each destination needs a source hop");
        }

        BackportChainService.Request request(String taskId)
        {
            Optional<String> source = sourcePullRequest.isPresent() ? sourceTaskId : sourceTaskId.or(() -> Optional.of(taskId));
            return new BackportChainService.Request(operationKey, source, chainId, destinations, sourcePullRequest, sourceHops);
        }
    }
}
