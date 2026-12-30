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

import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.spi.AgentApprovalHandler;
import io.github.shiftinglabs.shifting.agent.spi.PreparedWrite;
import io.github.shiftinglabs.shifting.agent.spi.TaskTools.Session;
import io.github.shiftinglabs.shifting.agent.spi.UserWrite;
import io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Actor;

import java.util.Optional;
import java.util.function.Supplier;

import static com.google.common.base.Preconditions.checkState;
import static io.github.shiftinglabs.shifting.agent.spi.UserWrite.LONG_PREVIEW;
import static io.github.shiftinglabs.shifting.app.access.RepositoryAccess.caller;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Role.PUBLIC_AGENT;

/** Ask the user about one prepared revision. Approval never changes permissions or content checks. */
public final class PublicationReview
{
    // A normal push may be approved by the Assistant. This card is always a separate user decision.
    private static final UserWrite REVIEW = new UserWrite("review_public_task_publication", "Publish to a public repository?",
            "Nothing was published.", "publication preview", LONG_PREVIEW);
    private static final ScopedValue<AgentApprovalHandler> REQUIRED = ScopedValue.newInstance();

    private PublicationReview() {}

    public static ScopedValue.Carrier require(AgentApprovalHandler approvals)
    {
        return ScopedValue.where(REQUIRED, approvals);
    }

    public static boolean required()
    {
        return REQUIRED.isBound();
    }

    /** A reviewed task leaves authorization empty for every actual revision, even when the user asked in words. */
    public static String run(Session session, UserWrite action, PreparedWrite prepared)
    {
        if (required() && prepared.authorization().isEmpty()) {
            return publish(TaskId.valueOf(session.taskId()), prepared.description(), prepared.execute());
        }
        return action.run(prepared, session.approvals());
    }

    public static String publish(TaskId task, String preview, Supplier<String> operation)
    {
        Actor actor = caller();
        checkState(actor.role().filter(PUBLIC_AGENT::equals).isPresent() && actor.taskId().filter(task.toString()::equals).isPresent(),
                "The publication does not belong to this task.");
        String text = "This task used private information. Review the outgoing commits and text for private details before choosing Allow once.\n\n" + preview;
        return REVIEW.run(new PreparedWrite(text, operation, Optional.empty()), REQUIRED.get());
    }
}
