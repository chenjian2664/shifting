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

import io.github.shiftinglabs.shifting.persistence.sqlite.entity.RuleRunEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface RuleRunJpaRepository
        extends JpaRepository<RuleRunEntity, String>
{
    @Query("SELECT e FROM RuleRunEntity e WHERE e.ruleId = :ruleId AND (e.past = false OR e.past IS NULL) ORDER BY e.occurredAt DESC")
    List<RuleRunEntity> findRecord(@Param("ruleId") String ruleId);

    @Query("SELECT e FROM RuleRunEntity e WHERE e.past = false OR e.past IS NULL ORDER BY e.occurredAt DESC LIMIT 1000")
    List<RuleRunEntity> findRecent();

    Optional<RuleRunEntity> findFirstByTurnKey(String turnKey);

    List<RuleRunEntity> findByOccurredAtGreaterThanEqualOrderByOccurredAtDesc(Instant since);

    @Query("SELECT e FROM RuleRunEntity e WHERE e.occurredAt < :cutoff AND (e.past = false OR e.past IS NULL) AND (e.needsReconciliation = false OR e.needsReconciliation IS NULL)")
    List<RuleRunEntity> findRecordBefore(@Param("cutoff") Instant cutoff);

    List<RuleRunEntity> findByNeedsReconciliationTrueOrderByOccurredAtAsc();

    @Modifying
    @Query("DELETE FROM RuleRunEntity e WHERE e.occurredAt < :cutoff AND (e.needsReconciliation = false OR e.needsReconciliation IS NULL)")
    void deleteBefore(@Param("cutoff") Instant cutoff);
}
