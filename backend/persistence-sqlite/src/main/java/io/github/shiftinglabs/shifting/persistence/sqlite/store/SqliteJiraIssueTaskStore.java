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

import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueTask;
import io.github.shiftinglabs.shifting.core.store.JiraIssueTaskStore;
import io.github.shiftinglabs.shifting.persistence.sqlite.entity.JiraIssueTaskEntity;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.JiraIssueTaskJpaRepository;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

@Repository
public class SqliteJiraIssueTaskStore
        implements JiraIssueTaskStore
{
    private final JiraIssueTaskJpaRepository tasks;

    public SqliteJiraIssueTaskStore(JiraIssueTaskJpaRepository tasks)
    {
        this.tasks = requireNonNull(tasks, "tasks is null");
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<JiraIssueTask> findBySource(String cloudId, String issueId)
    {
        return tasks.findBySourceSlot(JiraIssueSource.identity(cloudId, issueId)).map(JiraIssueTaskEntity::toDomain);
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<JiraIssueTask> findByTaskId(String taskId)
    {
        return tasks.findById(taskId).map(JiraIssueTaskEntity::toDomain);
    }

    @Override
    @Transactional(readOnly = true)
    public List<String> findTaskIds(String cloudId, String issueId)
    {
        return tasks.findByCloudIdAndIssueIdOrderByCreatedAtAsc(cloudId, issueId).stream().map(JiraIssueTaskEntity::getId).collect(toImmutableList());
    }

    @Override
    @Transactional
    public void insert(JiraIssueTask task)
    {
        tasks.saveAndFlush(new JiraIssueTaskEntity(task));
    }

    @Override
    @Transactional
    public void retire(String taskId, boolean followed)
    {
        tasks.findById(taskId).ifPresent(entity -> {
            entity.retire(followed);
            tasks.saveAndFlush(entity);
            if (!followed) {
                // The user released the ticket, so none of the attempts before this one gets it back either.
                JiraIssueSource source = entity.toDomain().source();
                tasks.findByCloudIdAndIssueIdOrderByCreatedAtAsc(source.cloudId(), source.issueId()).stream().filter(JiraIssueTaskEntity::followed).forEach(earlier -> {
                    earlier.retire(false);
                    tasks.saveAndFlush(earlier);
                });
            }
        });
    }
}
