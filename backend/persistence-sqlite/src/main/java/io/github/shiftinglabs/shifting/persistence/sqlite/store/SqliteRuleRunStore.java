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

import io.github.shiftinglabs.shifting.core.domain.RuleRun;
import io.github.shiftinglabs.shifting.core.store.RuleRunStore;
import io.github.shiftinglabs.shifting.persistence.sqlite.entity.RuleRunEntity;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.RuleRunJpaRepository;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static java.util.Objects.requireNonNull;

@Repository
public class SqliteRuleRunStore
        implements RuleRunStore
{
    private final RuleRunJpaRepository runs;

    public SqliteRuleRunStore(RuleRunJpaRepository runs)
    {
        this.runs = requireNonNull(runs, "runs is null");
    }

    @Override
    @Transactional
    public void save(RuleRun run)
    {
        runs.save(RuleRunEntity.of(run, runs.findById(run.ruleId() + ":" + run.key()).flatMap(RuleRunEntity::places)));
    }

    @Override
    @Transactional
    public void save(RuleRun run, List<String> places)
    {
        runs.save(RuleRunEntity.of(run, Optional.of(places)));
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<RuleRun> find(String ruleId, String key)
    {
        return runs.findById(ruleId + ":" + key).map(RuleRunEntity::toDomain);
    }

    @Override
    @Transactional(readOnly = true)
    public List<RuleRun> findByRule(String ruleId)
    {
        return runs.findByRuleIdOrderByOccurredAtDesc(ruleId).stream().map(RuleRunEntity::toDomain).collect(toImmutableList());
    }

    @Override
    @Transactional(readOnly = true)
    public Map<String, List<String>> places(String ruleId)
    {
        return runs.findByRuleIdOrderByOccurredAtDesc(ruleId).stream().filter(entity -> entity.places().isPresent())
                .collect(toImmutableMap(entity -> entity.toDomain().key(), entity -> entity.places().orElseThrow()));
    }

    @Override
    public List<RuleRun> recent()
    {
        return runs.findTop1000ByOrderByOccurredAtDesc().stream().map(RuleRunEntity::toDomain).collect(toImmutableList());
    }

    @Override
    public List<RuleRun> pendingAutomatic()
    {
        return runs.findByNeedsReconciliationTrueOrderByOccurredAtAsc().stream().map(RuleRunEntity::toDomain).collect(toImmutableList());
    }

    @Override
    @Transactional
    public void deleteBefore(Instant cutoff)
    {
        runs.deleteBefore(cutoff);
    }
}
