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

import java.time.Instant;
import java.util.List;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;

/** How often in a row the user did by hand what a rule would do, used what it prepared as it was, or did not use it, which is what Shifting asks on. */
final class RuleCount
{
    private static final int NEEDED = 5;
    // Reviews are asked for often and mostly left alone, so a short row of them says little about the next one. Neither does a short row of
    // work the user looked at, about what they would not look at any more.
    private static final int NEEDED_LONG = 10;
    // One the user left aside says little. After a second in a row nothing more is prepared that they may not want.
    private static final int STOPS_AFTER = 2;

    private RuleCount() {}

    /** How often in a row it takes before Shifting asks. */
    static int needed(RuleDefinition rule, AgentRule.Mode mode)
    {
        return switch (rule.action()) {
            case REVIEW -> NEEDED_LONG;
            // What it then sends without a look says no more than that it is done.
            case ANSWER -> NEEDED;
            default -> mode == AgentRule.Mode.OBSERVE ? NEEDED : NEEDED_LONG;
        };
    }

    /**
     * The cases in a row the user agreed with, newest first, of a record that is newest first too. The first case still open ends the count:
     * a yes is known at once, but a no only when the rule's days are over, so a count past it would make the rule look better than it is.
     */
    static List<RuleRun> inRow(List<RuleRun> record)
    {
        List<RuleRun> settled = ImmutableList.copyOf(record).reverse().stream().takeWhile(run -> run.verdict() != RuleRun.Verdict.PENDING).collect(toImmutableList());
        return ImmutableList.copyOf(settled).reverse().stream().takeWhile(run -> run.verdict() == RuleRun.Verdict.AGREED).collect(toImmutableList());
    }

    /**
     * What stopped the rule: the last things it prepared since the user decided about it, newest first, when they used none of them. Empty
     * for one that goes on. What still waits for them says nothing yet, and what they changed first they did use.
     */
    static List<RuleRun> unused(AgentRule rule, List<RuleRun> record)
    {
        List<RuleRun> last = record.stream().filter(run -> run.suggestion() && run.verdict() != RuleRun.Verdict.PENDING && rule.counts(run.occurredAt()))
                .limit(STOPS_AFTER).collect(toImmutableList());
        return rule.mode() != AgentRule.Mode.OBSERVE && !rule.removed() && last.size() == STOPS_AFTER
                && last.stream().allMatch(run -> run.verdict() == RuleRun.Verdict.DISAGREED) ? last : ImmutableList.of();
    }

    /** When a row became long enough to ask on. */
    static Instant reached(List<RuleRun> inRow, int needed)
    {
        checkArgument(inRow.size() >= needed, "not that often in a row");
        return inRow.get(inRow.size() - needed).occurredAt();
    }
}
