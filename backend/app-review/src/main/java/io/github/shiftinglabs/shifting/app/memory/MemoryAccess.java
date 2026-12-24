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
package io.github.shiftinglabs.shifting.app.memory;

import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.core.memory.Memory;

import java.util.Optional;

/** Which memories may reach an agent. */
public interface MemoryAccess
{
    /** Why the task may not read the workspace's memory now; empty when it may. */
    Optional<String> refusal(AgentTask task, String workspaceId);

    /**
     * The memory as agents of the workspace may read it; empty when they may not. The task that wrote it may have had something that the user
     * keeps out of there, and so may one that reported it wrong, whose words are left out then.
     */
    Optional<Memory> seen(String workspaceId, Memory memory);

    /** The task's agent read the memory, which may retell what the task that wrote it had, and those that reported it wrong. */
    void told(TaskId task, String workspaceId, Memory memory);

    /** The same for one that was only listed, with its title and why it was reported wrong. */
    void listed(TaskId task, String workspaceId, Memory memory);
}
