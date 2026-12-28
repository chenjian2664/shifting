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
package io.github.shiftinglabs.shifting.persistence.sqlite.entity;

import io.github.shiftinglabs.shifting.core.domain.RuleRun;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Entity
@Table(name = "rule_run", indexes = {
        @Index(name = "idx_rule_run_rule_time", columnList = "rule_id,occurred_at"),
        @Index(name = "idx_rule_run_pending_time", columnList = "needs_reconciliation,occurred_at"),
        @Index(name = "idx_rule_run_turn", columnList = "turn_key")})
public class RuleRunEntity
{
    // The rule and the event key, so a rule's second run for one event replaces the first.
    @Id
    private String id;

    @Column(name = "rule_id", nullable = false)
    private String ruleId;

    @Column(name = "occurred_at", nullable = false)
    private Instant occurredAt;

    @Column(name = "needs_reconciliation")
    private Boolean needsReconciliation;

    @Column(name = "run", nullable = false, columnDefinition = "TEXT")
    @JdbcTypeCode(SqlTypes.JSON)
    private RuleRun run;

    // Beside the run, whose JSON older versions of the app must still read.
    @Column(name = "places", columnDefinition = "TEXT")
    @JdbcTypeCode(SqlTypes.JSON)
    private List<String> places;

    // Whether the rule did its job at some time, which the run no longer tells once the user left its work aside.
    @Column(name = "acted")
    private Boolean acted;

    // Whether it left the rule's record and is only kept to tell what the rule did.
    @Column(name = "past")
    private Boolean past;

    @Column(name = "turn_key")
    private String turnKey;

    public RuleRunEntity() {}

    public static String id(RuleRun run)
    {
        return id(run.ruleId(), run.key());
    }

    public static String id(String ruleId, String key)
    {
        return ruleId + ":" + key;
    }

    /** Takes the run as it is now; what the row knows beside it stays. */
    public void keep(RuleRun saved)
    {
        acted = acted() || saved.acted();
        past = false;
        id = id(saved);
        ruleId = saved.ruleId();
        occurredAt = saved.occurredAt();
        needsReconciliation = saved.needsReconciliation();
        run = saved;
    }

    public RuleRun toDomain()
    {
        return run;
    }

    /** Empty for a run saved without them. */
    public Optional<List<String>> places()
    {
        return Optional.ofNullable(places);
    }

    public void places(List<String> at)
    {
        places = at;
    }

    /** Whether the rule did its job, also in a row saved before the rows kept that. */
    public boolean acted()
    {
        return Boolean.TRUE.equals(acted) || run != null && run.acted();
    }

    public boolean past()
    {
        return Boolean.TRUE.equals(past);
    }

    public void leaveRecord()
    {
        acted = true;
        past = true;
    }

    public void sent(String key)
    {
        turnKey = key;
    }
}
