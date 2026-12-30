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

import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.spi.SessionTools;
import io.github.shiftinglabs.shifting.agent.spi.TaskTools;
import io.github.shiftinglabs.shifting.agent.spi.ToolGroup;
import io.github.shiftinglabs.shifting.app.access.PublicationReview;
import io.github.shiftinglabs.shifting.app.access.RepositoryAccess;

import java.util.Optional;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Role.PUBLIC_AGENT;

/** Subagents call the same bound tools as their parent. Delegated tasks get their own binding at session creation. */
record AuthorizedTaskTools(TaskTools feature, AgentTaskStore tasks, RepositoryAccess access)
        implements TaskTools
{
    @Override
    public ToolGroup group()
    {
        return feature.group();
    }

    @Override
    public Optional<SessionTools> offer(Session session)
    {
        return feature.offer(session).map(offered -> new SessionTools(
                offered.tools().stream().map(tool -> bind(tool, session)).collect(toImmutableList()), offered.instructions()));
    }

    private Tool bind(Tool tool, Session session)
    {
        TaskId taskId = TaskId.valueOf(session.taskId());
        Tool bound = Tool.withSchema(tool.name(), tool.description(), tool.inputSchema(), arguments -> {
            AgentTask task = tasks.require(taskId);
            access.checkTask(task, false);
            var actor = access.actor(task);
            return RepositoryAccess.as(actor).call(() -> {
                if (actor.role().filter(PUBLIC_AGENT::equals).isPresent() && tasks.markedPrivate(taskId)) {
                    return PublicationReview.require(session.approvals()).call(() -> tool.call(arguments));
                }
                return tool.call(arguments);
            });
        });
        return tool.subagents() ? bound.forSubagents() : bound;
    }
}
