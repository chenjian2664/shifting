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

import java.util.Optional;

/** Which other workspaces' memory a task may read. */
public interface MemoryAccess
{
    /** Why the task may not read the workspace's memory now; empty when it may. */
    Optional<String> refusal(AgentTask task, String workspaceId);
}
