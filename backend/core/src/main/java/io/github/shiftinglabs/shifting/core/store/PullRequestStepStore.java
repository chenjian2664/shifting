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

import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;

import java.util.List;
import java.util.Optional;
import java.util.Set;

/** Every list has the steps in the order they were planned. */
public interface PullRequestStepStore
{
    /** Saves a new step once: one that has its id already stays as it is. */
    void insertIfAbsent(PullRequestStep step);

    Optional<PullRequestStep> find(String id);

    List<PullRequestStep> listByPullRequest(String pullRequest);

    List<PullRequestStep> listByTask(String taskId);

    List<PullRequestStep> listIn(Set<State> states);

    /** Saves the step unless somebody changed it since it was read. */
    boolean update(PullRequestStep read, PullRequestStep changed);

    /** What was not begun goes along to the pull request that takes another one's place. */
    void move(String pullRequest, String replacement);
}
