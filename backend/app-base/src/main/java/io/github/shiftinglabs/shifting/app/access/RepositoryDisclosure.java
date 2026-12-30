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
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility;

import java.util.List;
import java.util.function.Consumer;

/** Checks the final content locally, independently of the tenant's permission decision. */
public interface RepositoryDisclosure
{
    void checkPublish(HostingRepository repository, RepositoryVisibility visibility, List<String> content);

    /** One outgoing Git update, including the push destination and the base of a pull request. */
    Consumer<String> forWorkspace(String workspaceId);

    boolean needsApproval(AgentTask source, String destinationWorkspace);

    void checkShare(AgentTask source, String destinationWorkspace, List<String> content, boolean userReviewed);

    /** The user or Assistant sends an exchange or a brief to a new or existing task. */
    void checkConversation(String workspaceId, TaskId receiver, List<String> content);
}
