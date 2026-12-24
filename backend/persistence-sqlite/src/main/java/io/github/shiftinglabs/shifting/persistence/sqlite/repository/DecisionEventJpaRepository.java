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
package io.github.shiftinglabs.shifting.persistence.sqlite.repository;

import io.github.shiftinglabs.shifting.persistence.sqlite.entity.DecisionEventEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.util.List;
import java.util.Optional;
import java.util.Set;

public interface DecisionEventJpaRepository
        extends JpaRepository<DecisionEventEntity, Long>
{
    List<DecisionEventEntity> findByEventIdIn(Set<String> ids);

    List<DecisionEventEntity> findByWorkIn(Set<String> work);

    List<DecisionEventEntity> findByWorkOrderByOccurredAtDescIdDesc(String work);

    List<DecisionEventEntity> findByWorkStartsWithAndWorkEndsWithOrderByOccurredAtDescIdDesc(String start, String end);

    @Query("""
            SELECT DISTINCT e.taskId AS taskId, e.workspaceId AS workspaceId, e.work AS work
            FROM DecisionEventEntity e WHERE e.taskId IN :tasks AND e.work LIKE 'pr:%'
            """)
    List<Pull> pulls(Set<String> tasks);

    interface Pull
    {
        String getTaskId();

        Optional<String> getWorkspaceId();

        String getWork();
    }

    @Query("""
            SELECT e FROM DecisionEventEntity e
            WHERE NOT EXISTS (SELECT newer.id FROM DecisionEventEntity newer WHERE newer.work = e.work
                AND (newer.occurredAt > e.occurredAt OR newer.occurredAt = e.occurredAt AND newer.id > e.id))
            ORDER BY e.occurredAt DESC, e.id DESC
            """)
    List<DecisionEventEntity> latest();

    @Modifying
    @Query("DELETE FROM DecisionEventEntity e WHERE e.work = :work")
    void deleteWork(String work);

    // SQLite gives the id of a deleted row to the next one, which must not meet the old row again.
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM DecisionEventEntity e WHERE e.taskId = :taskId")
    void deleteTask(String taskId);
}
