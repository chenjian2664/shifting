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

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.Instant;
import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/**
 * A rule file as the user saved it, and how far it may go. It is on, watches what the user does by hand, or is removed.
 *
 * @param removed off the list, by the user or by their second Not now, and kept here so that it can come back as it was
 * @param recordSince when the current record began; the header decides what a run means, so a changed header starts a new one
 * @param decidedAt when the user last turned it on or off, said Not now or brought it back; what they do by hand counts from there
 * @param version changes whenever the text, mode or removal changes, so an action cannot use older authority
 * @param notNow how often the user said Not now since they last turned it on or off or brought it back
 */
public record AgentRule(String id, String text, Mode mode, @JsonProperty("paused") boolean removed, Instant recordSince,
        @JsonProperty("keptObserving") Optional<Instant> decidedAt, long version, int notNow)
{
    /** The second Not now is a no: Shifting asks about a rule twice at most. */
    private static final int ASKED_ENOUGH = 2;

    public AgentRule
    {
        checkText(id, "id");
        checkText(text, "text", RuleText.MAXIMUM_LENGTH);
        requireNonNull(mode, "mode is null");
        requireNonNull(recordSince, "recordSince is null");
        requireNonNull(decidedAt, "decidedAt is null");
        checkArgument(version >= 0, "version is negative");
        checkArgument(notNow >= 0, "notNow is negative");
    }

    /**
     * Reads a saved rule. One without notNow comes from a version whose fix rules asked before a push even where they acted by themselves, so
     * it goes on preparing its fixes for the user's click.
     */
    @JsonCreator
    static AgentRule read(@JsonProperty("id") String id, @JsonProperty("text") String text, @JsonProperty("mode") Mode mode, @JsonProperty("paused") boolean removed,
            @JsonProperty("recordSince") Instant recordSince, @JsonProperty("keptObserving") Optional<Instant> decidedAt, @JsonProperty("version") long version,
            @JsonProperty("notNow") Optional<Integer> notNow)
    {
        boolean asksFirst = notNow.isEmpty() && mode == Mode.AUTO && RuleText.parse(text).action() == RuleDefinition.Action.FIX;
        return new AgentRule(id, text, asksFirst ? Mode.SUGGEST : mode, removed, recordSince, decidedAt, version, notNow.orElse(0));
    }

    /** A rule that only watches, with an empty record. */
    static AgentRule watching(String id, String text, Instant now)
    {
        return new AgentRule(id, text, Mode.OBSERVE, false, now, Optional.empty(), 0, 0);
    }

    /** When its current count began. */
    Instant since()
    {
        return decidedAt.filter(at -> at.isAfter(recordSince)).orElse(recordSince);
    }

    /** Whether something that happened at this time belongs to its current count. */
    boolean counts(Instant at)
    {
        return !at.isBefore(recordSince) && decidedAt.map(at::isAfter).orElse(true);
    }

    /** The rule as the user set it just now: on, or watching again from zero. */
    AgentRule set(Mode chosen, Instant now)
    {
        return new AgentRule(id, text, chosen, false, recordSince, Optional.of(now), version + 1, 0);
    }

    /** The rule after a Not now, which counts from zero again. The second one removes a rule that only watches. */
    AgentRule declined(Instant now)
    {
        return new AgentRule(id, text, mode, mode == Mode.OBSERVE && notNow + 1 >= ASKED_ENOUGH, recordSince, Optional.of(now), version + 1, notNow + 1);
    }

    /** Whether it only watches because the user never said anything about it. */
    boolean undecided()
    {
        return mode == Mode.OBSERVE && !removed && decidedAt.isEmpty();
    }

    /** Whether the user said Not now often enough for Shifting to ask nothing more about it, which leaves one that is on as it is. */
    boolean askedEnough()
    {
        return notNow >= ASKED_ENOUGH;
    }

    /** The rule with another text. A new name changes nothing it does. New instructions take back its leave to act, and a changed header starts a new record. */
    AgentRule edited(String changed, Instant now)
    {
        RuleDefinition before = RuleText.parse(text);
        RuleDefinition after = RuleText.parse(changed);
        if (!before.sameTrigger(after)) {
            return new AgentRule(id, changed, Mode.OBSERVE, removed, now, Optional.empty(), version + 1, 0);
        }
        return before.body().equals(after.body()) ? new AgentRule(id, changed, mode, removed, recordSince, decidedAt, version, notNow)
                : new AgentRule(id, changed, mode == Mode.AUTO ? Mode.OBSERVE : mode, removed, recordSince, decidedAt, version + 1, notNow);
    }

    /** Whether it is gone because the user said Not now twice. */
    boolean saidNo()
    {
        return removed && askedEnough();
    }

    AgentRule removed(boolean gone)
    {
        return new AgentRule(id, text, mode, gone, recordSince, decidedAt, version + 1, notNow);
    }

    /** Observe only counts what the user does by hand; Suggest prepares the work for a click of theirs; Auto does all of it. */
    public enum Mode
    {
        OBSERVE,
        SUGGEST,
        AUTO
    }
}
