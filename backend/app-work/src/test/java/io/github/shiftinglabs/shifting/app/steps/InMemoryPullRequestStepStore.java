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
package io.github.shiftinglabs.shifting.app.steps;

import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.store.PullRequestStepStore;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Predicate;

import static com.google.common.collect.ImmutableList.toImmutableList;

public final class InMemoryPullRequestStepStore
        implements PullRequestStepStore
{
    private final Map<String, PullRequestStep> steps = new LinkedHashMap<>();

    @Override
    public void insertIfAbsent(PullRequestStep step)
    {
        steps.putIfAbsent(step.id(), step);
    }

    @Override
    public Optional<PullRequestStep> find(String id)
    {
        return Optional.ofNullable(steps.get(id));
    }

    @Override
    public List<PullRequestStep> listByPullRequest(String pullRequest)
    {
        return list(step -> step.pullRequest().equals(Optional.of(pullRequest)));
    }

    @Override
    public List<PullRequestStep> listByTask(String taskId)
    {
        return list(step -> step.taskId().equals(Optional.of(taskId)));
    }

    @Override
    public List<PullRequestStep> listIn(Set<State> states)
    {
        return list(step -> states.contains(step.state()));
    }

    private List<PullRequestStep> list(Predicate<PullRequestStep> wanted)
    {
        return steps.values().stream().filter(wanted).collect(toImmutableList());
    }

    @Override
    public boolean update(PullRequestStep read, PullRequestStep changed)
    {
        PullRequestStep next = changed.toBuilder().revision(read.revision() + 1).build();
        return steps.computeIfPresent(read.id(), (_, saved) -> saved.revision() == read.revision() ? next : saved) == next;
    }

    @Override
    public void move(String pullRequest, String replacement)
    {
        throw new UnsupportedOperationException();
    }
}
