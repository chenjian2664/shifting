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
package io.github.shiftinglabs.shifting.core.domain;

import lombok.Builder;

import java.time.Instant;
import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkOptionalText;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/**
 * Something that is done once for a pull request: at once, when it opens or when it merges. This row alone makes it happen. It belongs to the
 * pull request, so it outlives the task it was planned in.
 *
 * @param workspaceId the workspace it was planned in, whose repository, accounts and limits it goes by
 * @param pullRequest the key {@link WorkLink#pullRequest} makes; empty while the task has no pull request yet
 * @param taskId the task it was planned in. Its first pull request takes the step
 * @param turnId the turn it was planned in, which shows it to the user
 * @param said the user's own words that asked for it first; empty for an agent's own idea and for a step made by hand
 * @param shownFirst whether the user wants to see the words before they go, so that an agent's other words wait for another yes
 * @param agreed when the user last said yes to it by a click: they added it, or gave it words of their own or another moment
 * @param released when the user sent it by a click after all, so that nothing holds it back any more
 * @param attempt how often it was begun. After an outcome nobody knows, the next one is another attempt
 * @param detail why it waits for the user, failed or was left out, or what a done one lacks
 * @param result the address of what it made, or where to look while nobody knows whether it did
 * @param createdAt since when it has these words
 * @param updatedAt when it last changed, which for a done step is when it was done
 */
@Builder(toBuilder = true)
public record PullRequestStep(String id, String workspaceId, Optional<String> pullRequest, Optional<String> taskId, Optional<String> turnId, Moment moment, StepAction action,
        Author author, Optional<String> said, boolean shownFirst, Optional<Instant> agreed, State state, Optional<Instant> released, int attempt, Optional<String> detail,
        Optional<String> result, long revision, Instant createdAt, Instant updatedAt)
{
    public enum Moment
    {
        NOW,
        OPENED,
        MERGED,
    }

    /**
     * Who put its words last. After the user changed a word of what an agent planned, the others are still the agent's, so only a step without a
     * task is told to anybody as the user's.
     */
    public enum Author
    {
        USER,
        AGENT,
    }

    public enum State
    {
        /** It does nothing until the user adds it: an agent's own idea, or what they {@link #said} they want and are to be asked about first. */
        IDEA,
        PLANNED,
        /** Its moment has come and it asks the user, because they wanted that or because it came too late for it to go by itself. */
        ASKS,
        STARTED,
        DONE,
        /** Nothing happened, and the detail says why. */
        FAILED,
        /** It may have happened: the answer got lost. */
        UNSURE,
        LEFT_OUT;

        /** Whether it waits for a click of the user before it goes on. */
        public boolean waitsForUser()
        {
            return this == ASKS || this == FAILED || this == UNSURE;
        }
    }

    public PullRequestStep
    {
        checkText(id, "id", 100);
        checkText(workspaceId, "workspaceId", 100);
        checkOptionalText(pullRequest, "pullRequest", 200);
        checkOptionalText(taskId, "taskId", 100);
        checkOptionalText(turnId, "turnId", 100);
        checkArgument(pullRequest.isPresent() || taskId.isPresent(), "A step belongs to a pull request or to a task that will have one");
        requireNonNull(moment, "moment is null");
        requireNonNull(action, "action is null");
        requireNonNull(author, "author is null");
        checkOptionalText(said, "said");
        requireNonNull(agreed, "agreed is null");
        requireNonNull(state, "state is null");
        requireNonNull(released, "released is null");
        checkOptionalText(detail, "detail");
        checkOptionalText(result, "result");
        requireNonNull(createdAt, "createdAt is null");
        requireNonNull(updatedAt, "updatedAt is null");
    }

    /** A new one, which the user has not clicked on. */
    public PullRequestStep(String id, String workspaceId, Optional<String> pullRequest, Optional<String> taskId, Optional<String> turnId, Moment moment, StepAction action,
            Author author, Optional<String> said, State state, Optional<Instant> released, int attempt, Optional<String> detail, Optional<String> result, long revision,
            Instant createdAt, Instant updatedAt)
    {
        this(id, workspaceId, pullRequest, taskId, turnId, moment, action, author, said, false, Optional.empty(), state, released, attempt, detail, result, revision, createdAt,
                updatedAt);
    }

    /** Whether the user said yes by a click to the words that it has now. */
    public boolean isClicked()
    {
        return agreed.filter(click -> !click.isBefore(createdAt)).isPresent();
    }

    /** Whether an agent did it at once, with the user's yes on a card that showed it. */
    public boolean allowedOnCard()
    {
        return author == Author.AGENT && moment == Moment.NOW && state != State.IDEA && said.isEmpty() && released.isEmpty();
    }

    public PullRequestStep in(State state, Optional<String> detail, Instant now)
    {
        return toBuilder().state(state).detail(detail).updatedAt(now).build();
    }

    /** Begins it. Whoever saves this first runs it. */
    public PullRequestStep begin(Instant now)
    {
        return in(State.STARTED, Optional.empty(), now).toBuilder().attempt(attempt + 1).build();
    }

    /** The user's click on a step that waits for them: it goes at once. */
    public PullRequestStep release(Instant now)
    {
        checkArgument(state.waitsForUser(), "This step does not wait for you");
        return in(State.PLANNED, Optional.empty(), now).toBuilder().released(Optional.of(now)).build();
    }
}
