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
package io.github.shiftinglabs.shifting.app.access;

import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action;
import io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Actor;
import io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Target;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility;
import io.github.shiftinglabs.shifting.core.hosting.WorkspaceHostingBinding;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.springframework.stereotype.Service;

import java.util.Optional;
import java.util.function.LongFunction;
import java.util.stream.LongStream;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.PUBLISH;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.READ;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.SHARE;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.WRITE;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Role.ASSISTANT;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Role.PRIVATE_AGENT;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Role.PUBLIC_AGENT;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PUBLIC;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.UNKNOWN;
import static java.util.Objects.requireNonNull;

/** Binds trusted task and hosting identities before consulting the installed policy. */
@Service
public class RepositoryAccess
{
    public static final Actor ASSISTANT_ACTOR = new Actor(Optional.of(ASSISTANT), Optional.empty(), Optional.empty());
    public static final String DENIED = "Workspace access is unavailable or not permitted.";
    private static final Actor USER = new Actor(Optional.empty(), Optional.empty(), Optional.empty());
    private static final ScopedValue<Actor> CALLER = ScopedValue.newInstance();

    private final WorkspaceAccessControl policy;
    private final WorkspaceStore workspaces;
    private final HostingIdentityStore identities;

    public RepositoryAccess(WorkspaceAccessControl policy, WorkspaceStore workspaces, HostingIdentityStore identities)
    {
        this.policy = requireNonNull(policy, "policy is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.identities = requireNonNull(identities, "identities is null");
    }

    /** A tool may cross several services synchronously. Never take its caller from the model's arguments. */
    public static ScopedValue.Carrier as(Actor actor)
    {
        return ScopedValue.where(CALLER, actor);
    }

    public static Actor caller()
    {
        return CALLER.orElse(USER);
    }

    public Actor actor(AgentTask task)
    {
        return actor(task.workspaceId().orElseThrow(), Optional.of(task.id().toString()));
    }

    public Actor actor(String workspaceId, Optional<String> taskId)
    {
        WorkspaceHostingBinding binding = binding(workspaceId);
        boolean publicTask = repositories(binding).mapToObj(identities::visibility).anyMatch(visibility -> visibility == PUBLIC || visibility == UNKNOWN);
        return new Actor(Optional.of(publicTask ? PUBLIC_AGENT : PRIVATE_AGENT), taskId, Optional.of(workspaceId));
    }

    public void checkTask(AgentTask task, boolean write)
    {
        checkTask(task.workspaceId().orElseThrow(), task.id(), write);
    }

    public void checkTask(String workspace, TaskId taskId, boolean write)
    {
        Actor actor = actor(workspace, Optional.of(taskId.toString()));
        checkArgument(allows(actor, workspace, READ) && (!write || allows(actor, workspace, WRITE)), DENIED);
    }

    public WorkspaceHostingBinding binding(String workspaceId)
    {
        return workspaces.findHostingBinding(workspaceId).orElseThrow(() -> new IllegalArgumentException(DENIED));
    }

    public boolean allows(Actor actor, String workspaceId, Action action)
    {
        return workspaces.findHostingBinding(workspaceId)
                .flatMap(binding -> target(binding, identities::visibility))
                .filter(target -> allows(actor, target, action)).isPresent();
    }

    public boolean allows(Actor actor, long repositoryId, Action action)
    {
        return identities.findRepository(repositoryId).filter(repository -> allows(actor, repository, identities.visibility(repositoryId), action)).isPresent();
    }

    public boolean allows(Actor actor, HostingRepository repository, RepositoryVisibility visibility, Action action)
    {
        return authorized(actor, repository, visibility, action).isPresent();
    }

    /** Use the very same workspace for the permission decision and for the destination's source limits. */
    public Optional<String> checkPublish(Actor actor, HostingRepository repository, RepositoryVisibility visibility)
    {
        return authorized(actor, repository, visibility, PUBLISH)
                .orElseThrow(() -> new IllegalArgumentException(DENIED)).workspaceId();
    }

    private Optional<Target> authorized(Actor actor, HostingRepository repository, RepositoryVisibility visibility, Action action)
    {
        if (visibility == null || visibility == UNKNOWN) {
            return Optional.empty();
        }
        // Multiple forks can monitor the same upstream. Never select a workspace grant by watch-list order.
        Optional<WorkspaceHostingBinding> assigned = actor.workspaceId().map(this::binding)
                .filter(binding -> repositories(binding).anyMatch(id -> id == repository.id()));
        LongFunction<RepositoryVisibility> current = id -> id == repository.id() ? visibility : identities.visibility(id);
        if (assigned.isPresent()) {
            return target(assigned.orElseThrow(), current).filter(target -> allows(actor, target, action));
        }
        var matches = workspaces.findHostingBindings(repository.id());
        Target account = new Target(Optional.empty(), visibility == PUBLIC);
        if (matches.isEmpty()) {
            return Optional.of(account).filter(target -> allows(actor, target, action));
        }
        // An account action on a shared upstream must satisfy every applicable policy. Without
        // a unique destination we cannot claim any one workspace's exemptions for private sources.
        for (WorkspaceHostingBinding match : matches) {
            Optional<Target> allowed = target(match, current).filter(target -> allows(actor, target, action));
            if (allowed.isEmpty() || matches.size() == 1) {
                return allowed;
            }
        }
        return Optional.of(account);
    }

    private Optional<Target> target(WorkspaceHostingBinding binding, LongFunction<RepositoryVisibility> visibility)
    {
        // A public upstream makes a task public, but cannot make the private checkout public to other agents.
        boolean publicOnly = true;
        for (long id : repositories(binding).toArray()) {
            RepositoryVisibility current = visibility.apply(id);
            if (current == null || current == UNKNOWN || identities.findRepository(id).isEmpty()) {
                return Optional.empty();
            }
            publicOnly &= current == PUBLIC;
        }
        return Optional.of(new Target(Optional.of(binding.workspaceId()), publicOnly));
    }

    private boolean allows(Actor actor, Target target, Action action)
    {
        boolean crossWorkspace = actor.workspaceId().isPresent() && !actor.workspaceId().equals(target.workspaceId());
        try {
            return policy.allows(actor, target, action) && (action != PUBLISH || !crossWorkspace || policy.allows(actor, target, SHARE));
        }
        catch (RuntimeException unavailable) {
            // An external policy's error can contain protected identifiers or service credentials.
            throw new IllegalArgumentException("Cannot verify workspace access.");
        }
    }

    private static LongStream repositories(WorkspaceHostingBinding binding)
    {
        return LongStream.of(binding.selectedRepositoryId(), binding.monitoredRepositoryId()).distinct();
    }
}
