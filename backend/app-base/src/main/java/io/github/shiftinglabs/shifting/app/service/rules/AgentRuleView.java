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

import io.github.shiftinglabs.shifting.core.domain.RuleRun;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Set;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.Sets.immutableEnumSet;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Outcome.CANCELLED;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Outcome.FAILED;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Outcome.STARTING;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Outcome.UNKNOWN;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Outcome.WAITING;
import static java.util.Objects.requireNonNull;

/**
 * A saved rule as the app shows it: what its text says, and how it stands.
 *
 * @param removed off the list, neither counted nor asked about
 * @param saidNo whether it is off the list because the user said Not now twice
 * @param since when the user last decided about it, or else when it was first there; what they do by hand counts from there
 * @param builtIn whether the rule came with Shifting, so its text is fixed
 * @param able whether Shifting can do its job, so that it can be turned on
 * @param inRow how often in a row the user did its job by hand since
 * @param needed how often in a row it takes before Shifting asks
 * @param lately how often it did its job in the last seven days
 */
public record AgentRuleView(String id, String text, AgentRule.Mode mode, boolean removed, boolean saidNo, Instant recordSince, Instant since, RuleDefinition rule,
        boolean builtIn, boolean able, int inRow, int needed, int lately, long version)
{
    private static final Duration LATELY = Duration.ofDays(7);
    /** Where an action stands that did nothing, or nothing yet. */
    private static final Set<RuleRun.Outcome> NOT_DONE = immutableEnumSet(STARTING, WAITING, FAILED, CANCELLED, UNKNOWN);

    public AgentRuleView
    {
        checkText(id, "id");
        checkText(text, "text");
        requireNonNull(mode, "mode is null");
        requireNonNull(recordSince, "recordSince is null");
        requireNonNull(since, "since is null");
        requireNonNull(rule, "rule is null");
    }

    /** The rule beside all its runs, newest first. */
    static AgentRuleView of(AgentRule saved, List<RuleRun> record, Instant now)
    {
        RuleDefinition rule = RuleText.parse(saved.text());
        int lately = (int) record.stream().filter(run -> run.occurredAt().isAfter(now.minus(LATELY)) && run.work().isPresent()
                && run.outcome().filter(NOT_DONE::contains).isEmpty()).count();
        return new AgentRuleView(saved.id(), saved.text(), saved.mode(), saved.removed(), saved.saidNo(), saved.recordSince(), saved.since(), rule,
                BuiltInRules.is(saved.id()), rule.whenOn().isPresent(), RuleCount.inRow(byHand(saved, record)).size(), RuleCount.needed(rule), lately, saved.version());
    }

    /** What the user did by hand since they last decided about the rule, or left undone, newest first. */
    static List<RuleRun> byHand(AgentRule saved, List<RuleRun> record)
    {
        return record.stream().filter(run -> !run.suggestion() && run.authorization().isEmpty() && saved.counts(run.occurredAt())).collect(toImmutableList());
    }

    /** Whether it does its job now, by preparing it for the user or by itself. */
    public boolean on()
    {
        return !removed && mode != AgentRule.Mode.OBSERVE;
    }

    /** Whether it acts without the user looking at each time first. */
    public boolean acts()
    {
        return !removed && mode == AgentRule.Mode.AUTO;
    }
}
