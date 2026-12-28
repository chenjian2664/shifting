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
package io.github.shiftinglabs.shifting.app.progress;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.google.common.collect.ImmutableList;

import java.util.List;
import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static java.util.Objects.requireNonNull;

/**
 * How far a piece of work is, as its person may show others: what was done of each kind since when, and what goes on now or how it ended. It has no
 * word of the work, no command and no file's name.
 *
 * @param kind whether it repairs a failed check, which nobody has to be told
 */
public record WorkProgress(Kind kind, List<Step> steps, @JsonInclude(JsonInclude.Include.NON_ABSENT) Optional<Now> now,
        @JsonInclude(JsonInclude.Include.NON_ABSENT) Optional<End> end)
{
    public WorkProgress
    {
        requireNonNull(kind, "kind is null");
        steps = ImmutableList.copyOf(steps);
        checkArgument(requireNonNull(now, "now is null").isPresent() != requireNonNull(end, "end is null").isPresent(), "Work goes on or has ended");
    }

    public enum Kind
    {
        @JsonProperty("task") TASK,
        @JsonProperty("check") CHECK,
        @JsonProperty("review") REVIEW
    }

    public enum What
    {
        @JsonProperty("start") START,
        @JsonProperty("read") READ,
        @JsonProperty("change") CHANGE,
        @JsonProperty("test") TEST,
        @JsonProperty("run") RUN,
        @JsonProperty("wait") WAIT,
        @JsonProperty("check") CHECK,
        @JsonProperty("person") PERSON,
        @JsonProperty("push") PUSH
    }

    /**
     * All that was done of one kind since {@code at}: how many files, runs of the tests or waits, the lines added and removed, how long it waited, and
     * whether the last tests passed.
     */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    public record Step(What what, long at, Optional<Integer> count, Optional<Integer> added, Optional<Integer> removed, Optional<Long> took, Optional<Boolean> passed)
    {
        static Step of(What what, long at)
        {
            return new Step(what, at, Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty());
        }

        static Step of(What what, long at, int count)
        {
            return new Step(what, at, Optional.of(count).filter(some -> some > 0), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty());
        }
    }

    public record Now(What what, long since) {}

    public record End(How how, long at) {}

    public enum How
    {
        @JsonProperty("done") DONE,
        @JsonProperty("failed") FAILED,
        @JsonProperty("stopped") STOPPED
    }
}
