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
package io.github.shiftinglabs.shifting.persistence.sqlite.store;

import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.store.PullRequestStepStore;
import io.github.shiftinglabs.shifting.persistence.sqlite.entity.PullRequestStepEntity;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.PullRequestStepJpaRepository;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;
import java.util.Set;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static java.util.Objects.requireNonNull;

@Repository
@Transactional(readOnly = true)
public class SqlitePullRequestStepStore
        implements PullRequestStepStore
{
    private final PullRequestStepJpaRepository steps;

    public SqlitePullRequestStepStore(PullRequestStepJpaRepository steps)
    {
        this.steps = requireNonNull(steps, "steps is null");
    }

    @Override
    @Transactional
    public void insertIfAbsent(PullRequestStep step)
    {
        if (!steps.existsById(step.id())) {
            steps.saveAndFlush(new PullRequestStepEntity(step));
        }
    }

    @Override
    public Optional<PullRequestStep> find(String id)
    {
        return steps.findById(id).map(PullRequestStepEntity::toDomain);
    }

    @Override
    public List<PullRequestStep> listByPullRequest(String pullRequest)
    {
        return toDomain(steps.findByPullRequestOrderByCreatedAtAscIdAsc(pullRequest));
    }

    @Override
    public List<PullRequestStep> listByTask(String taskId)
    {
        return toDomain(steps.findByTaskIdOrderByCreatedAtAscIdAsc(taskId));
    }

    @Override
    public List<PullRequestStep> listIn(Set<State> states)
    {
        return toDomain(steps.findByStateInOrderByCreatedAtAscIdAsc(states.stream().map(State::name).collect(toImmutableSet())));
    }

    @Override
    @Transactional
    public boolean update(PullRequestStep read, PullRequestStep changed)
    {
        // Writes run one after the other, so nobody saves between this look and the write behind it.
        Optional<PullRequestStepEntity> saved = steps.findById(read.id()).filter(entity -> entity.getRevision() == read.revision());
        saved.ifPresent(entity -> {
            entity.update(changed.toBuilder().revision(read.revision() + 1).build());
            steps.saveAndFlush(entity);
        });
        return saved.isPresent();
    }

    @Override
    @Transactional
    public void move(String pullRequest, String replacement)
    {
        steps.move(pullRequest, replacement);
    }

    private static List<PullRequestStep> toDomain(List<PullRequestStepEntity> rows)
    {
        return rows.stream().map(PullRequestStepEntity::toDomain).collect(toImmutableList());
    }
}
