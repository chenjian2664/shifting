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
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Actor;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingConnectionService;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingReadSession;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility;
import io.github.shiftinglabs.shifting.core.hosting.WorkspaceHostingBinding;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Optional;
import java.util.function.Consumer;
import java.util.stream.LongStream;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.app.access.RepositoryAccess.DENIED;
import static io.github.shiftinglabs.shifting.app.access.RepositoryAccess.caller;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.PUBLISH;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.READ;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.SHARE;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Role.PRIVATE_AGENT;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PUBLIC;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.UNKNOWN;
import static java.util.Objects.requireNonNull;

@Service
final class CheckedRepositoryDisclosure
        implements RepositoryDisclosure
{
    private final RepositoryAccess access;
    private final ProtectedContent protection;
    private final HostingIdentityStore identities;
    private final HostingConnectionService connections;
    private final AgentTaskStore tasks;
    private final WorkspaceStore workspaces;

    CheckedRepositoryDisclosure(RepositoryAccess access, ProtectedContent protection, HostingIdentityStore identities, HostingConnectionService connections,
            AgentTaskStore tasks, WorkspaceStore workspaces)
    {
        this.access = requireNonNull(access, "access is null");
        this.protection = requireNonNull(protection, "protection is null");
        this.identities = requireNonNull(identities, "identities is null");
        this.connections = requireNonNull(connections, "connections is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
    }

    @Override
    public void checkPublish(HostingRepository repository, RepositoryVisibility visibility, List<String> content)
    {
        Actor actor = caller();
        Optional<String> destination = access.checkPublish(actor, repository, visibility);
        if (!content.isEmpty()) {
            content.forEach(inspect(actor, visibility == PUBLIC, destination));
        }
    }

    @Override
    public Consumer<String> forWorkspace(String workspaceId)
    {
        Actor actor = caller();
        WorkspaceHostingBinding binding = access.binding(workspaceId);
        HostingReadSession session = connections.readSession(binding.accountId());
        Workspace workspace = workspaces.findById(workspaceId).orElseThrow(() -> new IllegalArgumentException(DENIED));
        checkArgument(session.access().server().equals(workspace.server()), DENIED);
        boolean exposed = false;
        for (long id : LongStream.of(binding.selectedRepositoryId(), binding.monitoredRepositoryId()).distinct().toArray()) {
            HostingRepository stored = identities.findRepository(id).orElseThrow(() -> new IllegalArgumentException(DENIED));
            HostingRepository live = connections.resolveRepositoryById(session, stored.remoteId());
            boolean origin = id == binding.selectedRepositoryId();
            String url = origin ? workspace.originCloneUrl() : workspace.upstreamCloneUrl().orElseThrow(() -> new IllegalArgumentException(DENIED));
            long remoteId = origin ? workspace.selectedRepositoryId() : workspace.monitoredRepositoryId();
            checkArgument(live.id() == id && live.fullPath().equals(stored.fullPath()) && live.remoteId().equals(Long.toString(remoteId))
                    && live.httpCloneUrl().toASCIIString().equals(url), DENIED);
            RepositoryVisibility visibility = identities.visibility(id);
            checkArgument(visibility != null && visibility != UNKNOWN, DENIED);
            exposed |= visibility == PUBLIC;
        }
        checkArgument(access.allows(actor, workspaceId, PUBLISH), DENIED);
        return inspect(actor, exposed, Optional.of(workspaceId));
    }

    @Override
    public boolean needsApproval(AgentTask source, String destinationWorkspace)
    {
        Actor sender = access.actor(source);
        Actor recipient = access.actor(destinationWorkspace, Optional.empty());
        return sender.role().filter(PRIVATE_AGENT::equals).isPresent() && recipient.role().filter(PRIVATE_AGENT::equals).isPresent()
                && !access.allows(recipient, source.workspaceId().orElseThrow(), READ);
    }

    @Override
    public void checkShare(AgentTask source, String destinationWorkspace, List<String> content, boolean userReviewed)
    {
        Actor actor = access.actor(source);
        checkArgument(access.allows(actor, source.workspaceId().orElseThrow(), READ) && access.allows(actor, destinationWorkspace, SHARE), DENIED);
        Actor recipient = access.actor(destinationWorkspace, Optional.empty());
        checkArgument(access.allows(recipient, destinationWorkspace, READ), DENIED);
        // Only the request the user reviewed on the card can cross without read access to the source.
        if (!userReviewed && actor.role().filter(PRIVATE_AGENT::equals).isPresent()) {
            checkArgument(access.allows(recipient, source.workspaceId().orElseThrow(), READ), DENIED);
        }
        checkSharedContent(actor, recipient, content);
    }

    @Override
    public void checkConversation(String workspaceId, TaskId receiver, List<String> content)
    {
        Actor recipient = access.actor(workspaceId, Optional.of(receiver.toString()));
        checkArgument(access.allows(recipient, workspaceId, READ) && access.allows(caller(), workspaceId, SHARE), DENIED);
        checkSharedContent(caller(), recipient, content);
    }

    private void checkSharedContent(Actor sender, Actor recipient, List<String> content)
    {
        // A task's conversation can carry private context beyond the text of a single publication.
        boolean publicAudience = recipient.role().filter(PRIVATE_AGENT::equals).isEmpty();
        if (publicAudience) {
            checkArgument(sender.taskId().map(TaskId::valueOf).filter(tasks::markedPrivate).isEmpty(), "Private task content cannot be shared with a public task.");
        }
        content.forEach(inspect(sender, publicAudience, recipient.workspaceId()));
    }

    private Consumer<String> inspect(Actor actor, boolean publicAudience, Optional<String> destination)
    {
        checkArgument(!publicAudience || actor.role().filter(PRIVATE_AGENT::equals).isEmpty(), "Private task content cannot be sent to a public audience.");
        return protection.inspect(publicAudience, destination);
    }
}
