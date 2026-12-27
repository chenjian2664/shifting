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
package io.github.shiftinglabs.shifting.core.discussion;

import lombok.AccessLevel;
import lombok.Builder;

import java.time.Instant;
import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/**
 * One reviewer comment that was handed to a task's agent, and what became of it. The agent's reply reaches the pull request only after
 * its fix is pushed and the user had time to check it, or, for held work, once the user sends it. A post is marked started before it is
 * sent, so a post whose outcome is unknown is reported instead of repeated. Held work can also mend a chore that no comment asks for: its
 * reply tells the user what the agent did and is never posted, and it is sent once its commits are pushed.
 *
 * @param requestKey the idempotency key of the input that asked the agent to fix this comment
 * @param rootCommentId the comment that opens the review thread, which replies and resolution address
 * @param commentId the comment to answer; for a chore, the second it was seen, so that each has a row of its own
 * @param postAt when a held reply posts, unless the user posts it sooner or keeps it back; for held work, when it was let go out by itself,
 *     which it still says of work that did, and no longer of work the user then sent with a click
 * @param head the newest commit on this Mac when a held answer was saved, which the user's click pushes with it; empty while an agent works on it
 * @param chore what the agent mends, where no comment asked for it
 */
@Builder(builderClassName = "Draft", builderMethodName = "", toBuilder = true, access = AccessLevel.PRIVATE)
public record ReviewFixReply(
        String taskId,
        String repo,
        int number,
        long rootCommentId,
        long commentId,
        String requestKey,
        Instant requestedAt,
        Optional<String> reply,
        boolean fixed,
        Optional<Instant> postAt,
        Optional<Instant> postStartedAt,
        Optional<Instant> postedAt,
        Optional<Instant> resolvedAt,
        Optional<String> failure,
        Optional<String> head,
        Optional<Chore> chore)
{
    /** What keeps the user's own pull request from merging, which a push of the fix ends. */
    public enum Chore
    {
        FAILING_CHECKS,
        CONFLICT
    }

    public ReviewFixReply
    {
        checkText(taskId, "taskId");
        checkText(repo, "repo");
        checkArgument(number > 0 && rootCommentId > 0 && commentId > 0, "number and comment ids must be positive");
        checkText(requestKey, "requestKey");
        requireNonNull(requestedAt, "requestedAt is null");
        requireNonNull(reply, "reply is null");
        requireNonNull(postAt, "postAt is null");
        requireNonNull(postStartedAt, "postStartedAt is null");
        requireNonNull(postedAt, "postedAt is null");
        requireNonNull(resolvedAt, "resolvedAt is null");
        requireNonNull(failure, "failure is null");
        requireNonNull(head, "head is null");
        requireNonNull(chore, "chore is null");
    }

    public static ReviewFixReply requested(String taskId, String repo, int number, long rootCommentId, long commentId, String requestKey, Instant now)
    {
        return new ReviewFixReply(taskId, repo, number, rootCommentId, commentId, requestKey, now, Optional.empty(), false,
                Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty());
    }

    /** A chore handed to the agent, which was seen on the pull request at this time. */
    public static ReviewFixReply requested(String taskId, String repo, int number, Chore chore, Instant seen, String requestKey, Instant now)
    {
        return requested(taskId, repo, number, seen.getEpochSecond(), seen.getEpochSecond(), requestKey, now).toBuilder().fixed(true).chore(Optional.of(chore)).build();
    }

    /** The same comment asked about anew under {@code key}. The reply so far stays, but it stands on no commit until the new round ended. */
    public ReviewFixReply askedAgain(String key, Instant now)
    {
        return toBuilder().requestKey(key).requestedAt(now).postAt(Optional.empty()).failure(Optional.empty()).head(Optional.empty()).build();
    }

    public String id()
    {
        return taskId + ":" + commentId;
    }

    /** Asked of the agent and not yet answered, posted or given up. */
    public boolean waiting()
    {
        return postedAt.isEmpty() && failure.isEmpty();
    }

    /** Answered and waiting out its time for the user, not yet sent or given up. */
    public boolean held()
    {
        return waiting() && reply.isPresent() && postAt.isPresent() && postStartedAt.isEmpty();
    }

    /** A changed answer is held again from the start, so the user always sees what goes out. */
    public ReviewFixReply answered(String body, boolean fixed)
    {
        return toBuilder().reply(Optional.of(body)).fixed(fixed).postAt(Optional.empty()).failure(Optional.empty()).build();
    }

    /** Answered by the work up to {@code commit}, which waits with the reply until the user sends both, or goes out when they approved it. */
    public ReviewFixReply answeredAt(String commit, String body, boolean fixed)
    {
        return toBuilder().reply(Optional.of(body)).fixed(fixed).head(Optional.of(commit)).build();
    }

    public ReviewFixReply heldUntil(Instant at)
    {
        return toBuilder().postAt(Optional.of(at)).build();
    }

    public ReviewFixReply postStarted(Instant now)
    {
        return toBuilder().postStartedAt(Optional.of(now)).build();
    }

    public ReviewFixReply posted(Instant now)
    {
        return toBuilder().postedAt(Optional.of(now)).build();
    }

    public ReviewFixReply resolved(Instant now)
    {
        return toBuilder().resolvedAt(Optional.of(now)).build();
    }

    public ReviewFixReply failed(String reason)
    {
        return toBuilder().failure(Optional.of(reason)).build();
    }
}
