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
package io.github.shiftinglabs.shifting.agent.spi;

import io.github.shiftinglabs.codej.Tool;

import java.util.Optional;

import static java.util.Objects.requireNonNull;

/** One feature's own tools for a task's agent, with the words that explain them. */
public interface TaskTools
{
    /** The feature's row in the table that says which sessions get which tools, and in which order. */
    ToolGroup group();

    /**
     * What this session gets, from the task as it is now; empty when the task has none of it. It rests on durable facts alone, so a
     * session resumed after a restart gets the same tools as the first one.
     */
    Optional<SessionTools> offer(Session session);

    /**
     * The session that asks.
     *
     * @param scope what the session may do; a feature may offer it less than its group gets, never more
     * @param approvals the turn's own cards, for a tool that writes as the user
     */
    record Session(String taskId, AgentPermissionScope scope, AgentApprovalHandler approvals)
    {
        public Session
        {
            requireNonNull(taskId, "taskId is null");
            requireNonNull(scope, "scope is null");
            requireNonNull(approvals, "approvals is null");
        }

        /** A tool that writes inside Shifting: the agent's subagents may call it too, unless this session's only read. */
        public Tool forWritingSubagents(Tool tool)
        {
            return scope.readOnlySubagents() ? tool : tool.forSubagents();
        }
    }
}
