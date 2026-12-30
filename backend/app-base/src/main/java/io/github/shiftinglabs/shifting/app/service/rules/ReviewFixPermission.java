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
import com.google.common.collect.ImmutableListMultimap;
import com.google.common.collect.Multimaps;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.RuleRun;

import java.util.List;
import java.util.Locale;

import static io.github.shiftinglabs.shifting.core.domain.StableIds.stableId;

/** An approval of Auto-Review fix can only repeat for the same GitHub login on the same repository. There is no wider rule to turn on. */
record ReviewFixPermission(String repository, String reviewer)
{
    /** Until the user decides about a found rule, only the manual decisions have a record. */
    static final String DECISIONS = "review-fix-decisions";

    ReviewFixPermission
    {
        repository = repository.toLowerCase(Locale.ROOT);
        reviewer = reviewer.toLowerCase(Locale.ROOT);
    }

    boolean matches(AgentRule rule)
    {
        RuleDefinition definition = RuleText.parse(rule.text());
        return definition.event() == RuleDefinition.Event.REVIEW_FIX_REQUESTED
                && repository.equalsIgnoreCase(definition.repositories().getFirst())
                && reviewer.equalsIgnoreCase(definition.authors().getFirst());
    }

    String key(PullRequest pr, String batchId)
    {
        return "pr:" + pr.id() + ":review-fix:" + reviewer + ":" + batchId;
    }

    private static ReviewFixPermission scope(RuleRun run)
    {
        return new ReviewFixPermission(run.subject().substring(0, run.subject().indexOf('#')), run.key().split(":", 5)[3]);
    }

    static List<CountedRule> found(List<RuleRun> decisions, List<AgentRule> saved)
    {
        ImmutableListMultimap<ReviewFixPermission, RuleRun> byReviewer = Multimaps.index(decisions, ReviewFixPermission::scope);
        ImmutableList.Builder<CountedRule> found = ImmutableList.builder();
        for (ReviewFixPermission scope : byReviewer.keySet()) {
            List<RuleRun> record = byReviewer.get(scope);
            List<RuleRun> inRow = RuleCount.inRow(record);
            if (inRow.isEmpty()) {
                continue;
            }
            String id = "found-review-fix-" + stableId(scope.repository + ":" + scope.reviewer);
            String text = """
                    ---
                    name: Approve Auto-Review fix for @%1$s
                    when: review-fix-requested
                    repositories: %2$s
                    authors: %1$s
                    does: allow
                    agrees-when: allowed
                    ---
                    Let Auto-Review fix handle @%1$s’s review comments in %2$s without asking first. The task can push fixes and reply to the reviewer.
                    """.formatted(scope.reviewer, scope.repository);
            // As for other found rules, show it in Settings halfway to an offer, and keep it only once the user decides.
            if (2 * inRow.size() >= RuleCount.needed(RuleText.parse(text), AgentRule.Mode.OBSERVE)
                    && saved.stream().noneMatch(rule -> rule.id().equals(id) || scope.matches(rule))) {
                found.add(new CountedRule(AgentRule.watching(id, text, record.getLast().occurredAt()), record, inRow));
            }
        }
        return found.build();
    }
}
