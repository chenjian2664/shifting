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

import org.springframework.context.annotation.Fallback;
import org.springframework.stereotype.Component;

import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Role.ASSISTANT;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Role.PUBLIC_AGENT;

/** The existing workspace, account, tool and user-write checks must also authorize each operation. */
@Component
@Fallback
public final class DefaultWorkspaceAccessControl
        implements WorkspaceAccessControl
{
    @Override
    public boolean allows(Actor actor, Target target, Action action)
    {
        if (actor.role().isEmpty()) {
            return true;
        }
        Role role = actor.role().orElseThrow();
        if (role == ASSISTANT) {
            return action != Action.WRITE;
        }
        boolean assigned = actor.workspaceId().isPresent() && actor.workspaceId().equals(target.workspaceId());
        boolean publicAccess = role == PUBLIC_AGENT && actor.workspaceId().isPresent() && target.publicOnly();
        return switch (action) {
            case READ -> assigned || target.publicOnly();
            case WRITE, PUBLISH -> assigned || publicAccess;
            case SHARE -> publicAccess || actor.workspaceId().isPresent() && target.workspaceId().isPresent();
        };
    }
}
