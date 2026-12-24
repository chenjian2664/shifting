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
package io.github.shiftinglabs.shifting.core.store;

import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.PullRequestTask;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

public interface PullRequestTaskStore
{
    /** The newest conversation for this PR; earlier conversations keep their own assignment and context. */
    Optional<PullRequestTask> find(String workspaceId, String repo, int number);

    /** All conversations assigned to a pull request with this number, including those preceding the current task, each with the repository's path then. */
    List<PullRequestTask> findAll(String workspaceId, int number);

    Optional<PullRequestTask> findByTaskId(String taskId);

    /** The pull request that each of these tasks is assigned to, if any, with the repository's path then. */
    Map<String, PullRequestRef> findAssigned(String workspaceId, Set<String> taskIds);

    void insert(PullRequestTask assignment);

    /** Rebinds under the task lock only while the previous assignment still matches the accepted operation. */
    boolean reassign(PullRequestTask replacement, Optional<PullRequestTask> expected);
}
