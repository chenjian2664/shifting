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
package io.github.shiftinglabs.shifting.app.steps;

import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import org.springframework.web.server.ResponseStatusException;

import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Failures.message;
import static java.util.Objects.requireNonNull;

/** Does one kind of step. */
public interface StepWork
{
    Class<? extends StepAction> kind();

    /**
     * Refuses what cannot work, with a reason for the user or the agent that plans it, and fills in what was left open.
     *
     * @return the action as it is saved
     */
    StepAction check(String workspaceId, StepAction action);

    /** What it waits for right now although its moment has come, such as an app that is closed. Nothing has begun then. */
    default Optional<String> waitsFor(StepAction action)
    {
        return Optional.empty();
    }

    /**
     * Does it. An exception counts as an answer that got lost, unless the step is {@link #repeatable}.
     *
     * @param step as it was saved when it began, with the attempt that this is
     */
    Outcome run(PullRequestStep step, Optional<PullRequest> pullRequest);

    /** Whether doing it once more finds what the first time made, so that nothing is made twice. */
    default boolean repeatable()
    {
        return false;
    }

    /**
     * How it went.
     *
     * @param state planned again when nothing was begun, so that it waits for its next turn
     * @param detail why nothing happened, why nobody knows, or what a done step lacks
     * @param result the address of what it made, or where to look when nobody knows whether it did
     */
    record Outcome(State state, Optional<String> detail, Optional<String> result)
    {
        public Outcome
        {
            checkArgument(state == State.DONE || state == State.FAILED || state == State.UNSURE || state == State.PLANNED, "A step ends done, failed, unsure or waiting");
            requireNonNull(detail, "detail is null");
            requireNonNull(result, "result is null");
        }

        public static Outcome done(Optional<String> result)
        {
            return new Outcome(State.DONE, Optional.empty(), result);
        }

        /** Nothing was begun, because what it needs is not there right now. */
        public static Outcome later(String why)
        {
            return new Outcome(State.PLANNED, Optional.of(why), Optional.empty());
        }

        /** Nothing happened. */
        public static Outcome failed(String why)
        {
            return new Outcome(State.FAILED, Optional.of(why), Optional.empty());
        }

        /** Nothing happened, because of this. */
        public static Outcome failed(RuntimeException why)
        {
            return failed(reason(why));
        }

        /** What stopped it, as a person reads it: the message of a remote refusal begins with its status code. */
        static String reason(RuntimeException failure)
        {
            return failure instanceof ResponseStatusException refusal ? Optional.ofNullable(refusal.getReason()).filter(reason -> !reason.isBlank()).orElse(message(failure))
                    : message(failure);
        }

        /** It may have happened, so it never goes out again by itself. */
        public static Outcome unsure(String why)
        {
            return new Outcome(State.UNSURE, Optional.of(why), Optional.empty());
        }
    }
}
