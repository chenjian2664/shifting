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
        save(run, Optional.empty());
    }

    @Override
    @Transactional
    public void save(RuleRun run, List<String> places)
    {
        save(run, Optional.of(places));
    }

    private void save(RuleRun run, Optional<List<String>> places)
    {
        RuleRunEntity entity = runs.findById(RuleRunEntity.id(run)).orElseGet(RuleRunEntity::new);
        entity.keep(run);
        places.ifPresent(entity::places);
        runs.save(entity);
    }

    @Override
    @Transactional
    public void sent(RuleRun run, String turnKey)
    {
        runs.findById(RuleRunEntity.id(run)).ifPresent(entity -> entity.sent(turnKey));
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<RuleRun> find(String ruleId, String key)
    {
        return runs.findById(RuleRunEntity.id(ruleId, key)).filter(entity -> !entity.past()).map(RuleRunEntity::toDomain);
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<RuleRun> findByTurn(String turnKey)
    {
        // A message whose key is made from its run alone names it: "rule:", the rule and the run's own key.
        return (turnKey.startsWith("rule:") ? runs.findById(turnKey.substring("rule:".length())) : runs.findFirstByTurnKey(turnKey)).map(RuleRunEntity::toDomain);
    }

    @Override
    @Transactional(readOnly = true)
    public List<RuleRun> findByRule(String ruleId)
    {
        return runs.findRecord(ruleId).stream().map(RuleRunEntity::toDomain).collect(toImmutableList());
    }

    @Override
    @Transactional(readOnly = true)
    public Map<String, List<String>> places(String ruleId)
    {
        return runs.findRecord(ruleId).stream().filter(entity -> entity.places().isPresent())
                .collect(toImmutableMap(entity -> entity.toDomain().key(), entity -> entity.places().orElseThrow()));
    }

    @Override
    public List<RuleRun> recent()
    {
        return runs.findRecent().stream().map(RuleRunEntity::toDomain).collect(toImmutableList());
    }

    @Override
    public List<RuleRun> pendingAutomatic()
    {
        return runs.findByNeedsReconciliationTrueOrderByOccurredAtAsc().stream().map(RuleRunEntity::toDomain).collect(toImmutableList());
    }

    @Override
    @Transactional(readOnly = true)
    public List<RuleRun> acted(Instant since)
    {
        return runs.findByOccurredAtGreaterThanEqualOrderByOccurredAtDesc(since).stream().filter(RuleRunEntity::acted).map(RuleRunEntity::toDomain).collect(toImmutableList());
    }

    @Override
    @Transactional
    public void forgetBefore(Instant record, Instant acted)
    {
        for (RuleRunEntity entity : runs.findRecordBefore(record)) {
            if (entity.acted()) {
                entity.leaveRecord();
            }
            else {
                runs.delete(entity);
            }
        }
        runs.deleteBefore(acted);
    }
}
