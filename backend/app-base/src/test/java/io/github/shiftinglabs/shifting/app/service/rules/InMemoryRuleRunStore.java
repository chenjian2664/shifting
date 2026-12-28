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
package io.github.shiftinglabs.shifting.app.service.rules;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.RuleRun;
import io.github.shiftinglabs.shifting.core.store.RuleRunStore;

import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;

public class InMemoryRuleRunStore
        implements RuleRunStore
{
    private final Map<String, RuleRun> runs = new ConcurrentHashMap<>();
    private final Map<String, List<String>> places = new ConcurrentHashMap<>();
    private final Map<String, String> turns = new ConcurrentHashMap<>();
    // The runs in which the rule did its job, whatever came of it.
    private final Set<String> acted = ConcurrentHashMap.newKeySet();

    @Override
    public void save(RuleRun run)
    {
        runs.put(run.ruleId() + ":" + run.key(), run);
        if (run.acted()) {
            acted.add(run.ruleId() + ":" + run.key());
        }
    }

    @Override
    public void save(RuleRun run, List<String> at)
    {
        save(run);
        places.put(run.ruleId() + ":" + run.key(), ImmutableList.copyOf(at));
    }

    @Override
    public void sent(RuleRun run, String turnKey)
    {
        turns.put(turnKey, run.ruleId() + ":" + run.key());
    }

    @Override
    public Optional<RuleRun> findByTurn(String turnKey)
    {
        return Optional.ofNullable(turns.get(turnKey)).map(runs::get);
    }

    @Override
    public Optional<RuleRun> find(String ruleId, String key)
    {
        return Optional.ofNullable(runs.get(ruleId + ":" + key));
    }

    @Override
    public List<RuleRun> findByRule(String ruleId)
    {
        return runs.values().stream().filter(run -> run.ruleId().equals(ruleId)).sorted(Comparator.comparing(RuleRun::occurredAt).reversed())
                .collect(toImmutableList());
    }

    @Override
    public Map<String, List<String>> places(String ruleId)
    {
        return findByRule(ruleId).stream().filter(run -> places.containsKey(ruleId + ":" + run.key()))
                .collect(toImmutableMap(RuleRun::key, run -> places.get(ruleId + ":" + run.key())));
    }

    @Override
    public List<RuleRun> recent()
    {
        return runs.values().stream().sorted(Comparator.comparing(RuleRun::occurredAt).reversed()).limit(1000).collect(toImmutableList());
    }

    @Override
    public List<RuleRun> pendingAutomatic()
    {
        return runs.values().stream().filter(RuleRun::needsReconciliation).sorted(Comparator.comparing(RuleRun::occurredAt)).collect(toImmutableList());
    }

    @Override
    public List<RuleRun> acted(Instant since)
    {
        return runs.entrySet().stream().filter(entry -> acted.contains(entry.getKey())).map(Map.Entry::getValue).filter(run -> !run.occurredAt().isBefore(since))
                .sorted(Comparator.comparing(RuleRun::occurredAt).reversed()).collect(toImmutableList());
    }

    /** Forgets all of it at once: only the real store keeps what a rule did for longer. */
    @Override
    public void forgetBefore(Instant record, Instant actedBefore)
    {
        runs.values().removeIf(run -> !run.needsReconciliation() && run.occurredAt().isBefore(record));
    }
}
