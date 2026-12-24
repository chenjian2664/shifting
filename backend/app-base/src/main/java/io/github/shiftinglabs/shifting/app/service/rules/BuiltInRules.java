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
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * The rules Shifting ships, so the user never has to write one to start. Each watches what the user does by hand until they say yes to it: to
 * the ones to start with in the setup, or on one card, and to the others once they did the job often enough in a row. The app owns the text:
 * the user can turn one on or off and remove it, but not edit it, and a later version's text replaces the saved one as the user's own edit would.
 */
final class BuiltInRules
{
    static final String ANSWER_REVIEWERS = "builtin-answer-reviewers";
    static final String HAND_OFF_CHORES = "builtin-hand-off-chores";
    static final String RERUN_CHECKS = "builtin-rerun-checks";
    static final String MERGE_WHEN_READY = "builtin-merge-when-ready";
    static final String PREPARE_REVIEWS = "builtin-prepare-reviews";
    static final String CHECK_TASKS = "builtin-check-tasks";
    static final String ASSIGNED_ISSUES = "builtin-assigned-issues";

    /** The ones to be on from the first day, once the user agreed: nothing of theirs leaves this Mac without a click, and a rerun breaks nothing. */
    private static final Set<String> STARTERS = ImmutableSet.of(ANSWER_REVIEWERS, HAND_OFF_CHORES, RERUN_CHECKS);

    private static final Map<String, String> TEXTS = ImmutableMap.of(
            ANSWER_REVIEWERS, """
                    ---
                    name: Answer your reviewers
                    when: reviewer-commented
                    does: answer
                    agrees-when: sent-answers
                    ---
                    Make the change each comment asks for, and nothing else. Run the tests that cover it. Write each reply the way the user types it, in 10 words or fewer.
                    If a comment asks for something only the user can decide, ask.
                    """,
            HAND_OFF_CHORES, """
                    ---
                    name: Fix failing checks and conflicts
                    when: chore-waiting
                    does: fix
                    agrees-when: updated-branch
                    ---
                    Change only what the fix needs.
                    """,
            RERUN_CHECKS, """
                    ---
                    name: Rerun checks that failed by chance
                    when: checks-failed
                    does: rerun
                    agrees-when: reran-checks
                    within: 2d
                    ---
                    Run a failed check again unless its log says the same code would fail again.
                    """,
            MERGE_WHEN_READY, """
                    ---
                    name: Merge approved pull requests
                    when: pull-request-ready
                    does: merge
                    agrees-when: merged
                    ---
                    Merge your pull request once it is approved and its checks pass.
                    """,
            PREPARE_REVIEWS, """
                    ---
                    name: Prepare reviews
                    when: review-requested
                    does: review
                    agrees-when: reviewed
                    ---
                    Review it for correctness first, then tests and naming.
                    """,
            CHECK_TASKS, """
                    ---
                    name: Send back work that breaks your rules
                    when: task-ready
                    does: check
                    agrees-when: asked-for-changes
                    within: 2d
                    ---
                    Fix what makes each rule fail, then finish. If a rule does not fit this work, say why instead of changing it.
                    """,
            ASSIGNED_ISSUES, """
                    ---
                    name: Start on issues assigned to you
                    when: issue-assigned
                    does: task
                    agrees-when: started-task
                    within: 7d
                    ---
                    Find where the change belongs and make it, with tests.
                    """);

    private BuiltInRules() {}

    static boolean is(String id)
    {
        return TEXTS.containsKey(id);
    }

    static boolean starter(String id)
    {
        return STARTERS.contains(id);
    }

    /** Where Settings lists it among the built-in rules, whenever each was added; -1 for the user's own, which come first. */
    static int position(String id)
    {
        return ImmutableList.copyOf(TEXTS.keySet()).indexOf(id);
    }

    /** The saved rules with every built-in among them at its shipped text: a missing one starts to watch now, and a new text is an edit. */
    static List<AgentRule> current(List<AgentRule> saved, Instant now)
    {
        ImmutableList.Builder<AgentRule> rules = ImmutableList.builder();
        for (AgentRule rule : saved) {
            rules.add(Optional.ofNullable(TEXTS.get(rule.id())).filter(text -> !text.equals(rule.text())).map(text -> rule.edited(text, now)).orElse(rule));
        }
        TEXTS.forEach((id, text) -> {
            if (saved.stream().noneMatch(rule -> rule.id().equals(id))) {
                rules.add(AgentRule.watching(id, text, now));
            }
        });
        return rules.build();
    }
}
