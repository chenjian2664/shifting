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
package io.github.shiftinglabs.shifting.app.items;

import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.hosting.WorkspaceHostingBinding;

import java.util.Collection;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.function.Predicate;

import static java.util.Objects.requireNonNull;

/**
 * The task that asks, with what decides what it may read.
 *
 * @param lane the model account that will read the answer
 * @param attended whether the user started this turn; a turn Shifting started reads tickets as they are saved
 * @param local whether it gets only what is saved, because a turn waits for it
 * @param guarded whether the task's repository is public, so that everyone may read what it publishes
 * @param brought whether something private that goes by any of these names was brought to the task; always true where the repository is private
 */
public record Viewer(AgentTask task, Workspace workspace, WorkspaceHostingBinding binding, AgentLaneId lane, Optional<String> model, boolean attended, boolean local,
        PrivateItems gate, boolean guarded, Predicate<Collection<String>> brought)
{
    public Viewer
    {
        requireNonNull(task, "task is null");
        requireNonNull(workspace, "workspace is null");
        requireNonNull(binding, "binding is null");
        requireNonNull(lane, "lane is null");
        requireNonNull(model, "model is null");
        requireNonNull(gate, "gate is null");
        requireNonNull(brought, "brought is null");
    }

    public Viewer(AgentTask task, Workspace workspace, WorkspaceHostingBinding binding, AgentLaneId lane, Optional<String> model, boolean attended, PrivateItems gate)
    {
        this(task, workspace, binding, lane, model, attended, false, gate, gate.publicTask(task), gate.brought(task));
    }

    /** The same, when the task may also open the things with these names, which are in lower case. */
    Viewer following(Set<String> names)
    {
        return new Viewer(task, workspace, binding, lane, model, attended, local, gate, guarded,
                asked -> brought.test(asked) || asked.stream().anyMatch(name -> names.contains(name.toLowerCase(Locale.ROOT))));
    }

    /** The same, when a ticket was just read, so that nobody has to ask Jira again. */
    Viewer unattended()
    {
        return new Viewer(task, workspace, binding, lane, model, false, local, gate, guarded, brought);
    }

    /** The same, when nobody may be asked at all. */
    Viewer saved()
    {
        return new Viewer(task, workspace, binding, lane, model, false, true, gate, guarded, brought);
    }

    /** What stands beside the name of a private thing, by everything it goes by; empty when the task may read it now. */
    Optional<String> closed(Collection<String> names)
    {
        return !brought.test(names) ? Optional.of("private, ask the user to name it")
                : gate.closed(task) ? Optional.empty() : Optional.of("private, opens with the user's next message");
    }

    /**
     * Stops here when a private thing may not reach the task now.
     *
     * @param names everything it goes by
     */
    void check(String name, Collection<String> names)
    {
        gate.refusal(task, name, names, brought).ifPresent(ItemUnavailableException::refuse);
    }

    String workspaceId()
    {
        return workspace.id();
    }

    HostingServer server()
    {
        return workspace.server();
    }

    String repository()
    {
        return workspace.monitoredRepository().fullName();
    }

    /** Whether the path is that of the task's own repository. */
    public boolean own(String path)
    {
        return path.equalsIgnoreCase(repository());
    }
}
