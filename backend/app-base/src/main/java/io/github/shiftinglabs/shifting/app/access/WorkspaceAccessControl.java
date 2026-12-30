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

import java.util.Optional;

import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/**
 * Checks a single workspace action. For SHARE, the actor's workspace is the source and the target is the recipient.
 * Shifting verifies the underlying repositories and outgoing content independently of this decision.
 */
@FunctionalInterface
public interface WorkspaceAccessControl
{
    boolean allows(Actor actor, Target target, Action action);

    enum Action
    {
        READ, WRITE, PUBLISH, SHARE
    }

    enum Role
    {
        PUBLIC_AGENT, PRIVATE_AGENT, ASSISTANT
    }

    /** Direct desktop operations have no agent role. */
    record Actor(Optional<Role> role, Optional<String> taskId, Optional<String> workspaceId)
    {
        public Actor
        {
            requireNonNull(role, "role is null");
            requireNonNull(taskId, "taskId is null");
            requireNonNull(workspaceId, "workspaceId is null");
        }
    }

    /**
     * A known account resource outside any workspace has an empty ID. A missing or unverifiable workspace never reaches the provider.
     * publicOnly means the entire target is safe to read as public. Publication checks consider each actual destination.
     */
    record Target(Optional<String> workspaceId, boolean publicOnly)
    {
        public Target
        {
            requireNonNull(workspaceId, "workspaceId is null").ifPresent(id -> checkText(id, "workspaceId"));
        }
    }
}
