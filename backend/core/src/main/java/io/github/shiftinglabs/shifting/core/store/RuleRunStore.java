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
package io.github.shiftinglabs.shifting.core.store;

import io.github.shiftinglabs.shifting.core.domain.RuleRun;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

public interface RuleRunStore
{
    /** Adds the run, or replaces the rule's run with the same key, whose places stay. */
    void save(RuleRun run);

    /** Adds or replaces the run, with where it happened: the header line of a rule for each person, label and folder it was about. */
    void save(RuleRun run, List<String> places);

    /** Keeps which message the run sent to a task, by the message's idempotency key. */
    void sent(RuleRun run, String turnKey);

    Optional<RuleRun> find(String ruleId, String key);

    /** The run that sent a task the message with this idempotency key. */
    Optional<RuleRun> findByTurn(String turnKey);

    /** Newest first. */
    List<RuleRun> findByRule(String ruleId);

    /** Where the rule's runs happened, by their keys. One whose places were never saved is left out. */
    Map<String, List<String>> places(String ruleId);

    /** Recent execution records, including records whose rule has since been removed. */
    List<RuleRun> recent();

    /** All unfinished automatic operations, independent of the retained display-history window. */
    List<RuleRun> pendingAutomatic();

    /** Every run in which a rule did its job since then, newest first, also those that left its record or whose work the user left aside. */
    List<RuleRun> acted(Instant since);

    /**
     * Forgets old runs, but none that is unfinished.
     *
     * @param record what happened before this leaves its rule's record. Only {@link #acted} and {@link #findByTurn} still know it, if the rule did its job
     * @param acted what a rule did before this is deleted too
     */
    void forgetBefore(Instant record, Instant acted);
}
