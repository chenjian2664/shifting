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
package io.github.shiftinglabs.shifting.agent.core;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.core.TaskToolCatalog.TaskToolCatalogBuilder;
import io.github.shiftinglabs.shifting.agent.spi.AgentApprovalHandler;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionScope;
import io.github.shiftinglabs.shifting.agent.spi.SessionAccess;
import io.github.shiftinglabs.shifting.agent.spi.SessionTools;
import io.github.shiftinglabs.shifting.agent.spi.TaskTools;
import io.github.shiftinglabs.shifting.agent.spi.ToolGroup;

import java.nio.file.Path;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.function.Predicate;

import static com.google.common.collect.ImmutableMap.toImmutableMap;

public final class AgentTaskFixtures
{
    private AgentTaskFixtures() {}

    /** A session of the user's own attended task, whose cards get these answers. */
    public static TaskTools.Session attended(TaskId task, AgentApprovalHandler approvals)
    {
        return attended(task.toString(), approvals);
    }

    public static TaskTools.Session attended(String taskId, AgentApprovalHandler approvals)
    {
        return new TaskTools.Session(taskId, new AgentPermissionScope(AgentPermissionPolicy.AUTO, SessionAccess.FULL, false), approvals);
    }

    /** A session of the user's own attended task whose tools must not ask for approval. */
    public static TaskTools.Session attended(String taskId)
    {
        return attended(taskId, (_, _) -> {
            throw new AssertionError("Nothing here asks for approval");
        });
    }

    /** A feature that offers these tools to the tasks it knows, and tells them to use their group. */
    public static TaskTools feature(ToolGroup group, Predicate<String> tasks, Tool... tools)
    {
        return new TaskTools()
        {
            @Override
            public ToolGroup group()
            {
                return group;
            }

            @Override
            public Optional<SessionTools> offer(Session session)
            {
                return Optional.of(new SessionTools(ImmutableList.copyOf(tools), "Use " + group)).filter(_ -> tasks.test(session.taskId()));
            }
        };
    }

    /** A tool that answers with its own name. */
    public static Tool tool(String name)
    {
        return Tool.withSchema(name, "A tool", "{}", _ -> name);
    }

    /** What a feature offers to this session, by the tool's name; empty when it offers nothing. */
    public static Map<String, Tool> tools(TaskTools feature, TaskTools.Session session)
    {
        return feature.offer(session).map(SessionTools::tools).orElse(ImmutableList.of()).stream().collect(toImmutableMap(Tool::name, tool -> tool));
    }

    /** A catalog in which no feature offers anything; a test sets the ones it uses. */
    public static TaskToolCatalogBuilder toolCatalog()
    {
        return TaskToolCatalog.builder().issueBound(_ -> false).privateGiven(_ -> false).reviews(_ -> Optional.empty()).features(ImmutableList.of())
                .developments(_ -> Optional.empty()).mcpServers(_ -> ImmutableList.of())
                .draftPullRequests((taskId, title, body) -> {
                    throw new IllegalStateException("Draft pull request publication is unavailable");
                });
    }

    public static AgentTask created(
            TaskId id,
            Optional<String> workspaceId,
            boolean interactive,
            String title,
            AgentLaneId laneId,
            RepositoryIdentity repository,
            Path worktree,
            AgentTaskDefaults defaults,
            Instant now)
    {
        return new AgentTask(
                id,
                workspaceId,
                interactive,
                Optional.empty(),
                title,
                TitleSource.USER,
                laneId,
                repository,
                worktree,
                Optional.empty(),
                defaults,
                TaskState.OPEN,
                Optional.empty(),
                0,
                now,
                now,
                Optional.empty(),
                Optional.empty(),
                Optional.empty(),
                AgentMetrics.empty(),
                Optional.empty(),
                Optional.empty(),
                CleanupState.RETAINED,
                Optional.empty(),
                Optional.empty(),
                Optional.empty(),
                false,
                false);
    }

    public static AgentTask created(
            TaskId id,
            boolean interactive,
            String title,
            TitleSource titleSource,
            AgentLaneId laneId,
            TaskWorktree taskWorktree,
            AgentTaskDefaults defaults,
            Instant now)
    {
        return AgentTask.created(id, interactive, Optional.empty(), title, titleSource, laneId, taskWorktree, defaults, now);
    }

    public static AgentTask created(
            TaskId id,
            Optional<String> workspaceId,
            boolean interactive,
            String title,
            AgentLaneId laneId,
            RepositoryIdentity repository,
            Path worktree,
            AgentPermissionPolicy permissionPolicy,
            Instant now)
    {
        return created(id, workspaceId, interactive, title, laneId, repository, worktree, AgentTaskDefaults.forPermission(permissionPolicy), now);
    }
}
