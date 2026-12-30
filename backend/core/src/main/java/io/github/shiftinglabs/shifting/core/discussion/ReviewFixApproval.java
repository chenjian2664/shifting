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
import java.util.Locale;
import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.base.Preconditions.checkState;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/** Permission to hand one review comment to a task. An edit keeps the comment id but changes the fingerprint. */
@Builder(builderClassName = "Draft", builderMethodName = "", toBuilder = true, access = AccessLevel.PRIVATE)
public record ReviewFixApproval(
        String taskId,
        String repo,
        int number,
        long commentId,
        String reviewer,
        String fingerprint,
        Instant requestedAt,
        Optional<Boolean> approved,
        Optional<Instant> decidedAt)
{
    public ReviewFixApproval
    {
        checkText(taskId, "taskId");
        checkText(repo, "repo");
        checkArgument(number > 0 && commentId > 0, "number and commentId must be positive");
        checkText(reviewer, "reviewer");
        checkText(fingerprint, "fingerprint");
        requireNonNull(requestedAt, "requestedAt is null");
        requireNonNull(approved, "approved is null");
        requireNonNull(decidedAt, "decidedAt is null");
        checkArgument(approved.isPresent() == decidedAt.isPresent(), "A decision needs both its outcome and time");
    }

    public static ReviewFixApproval pending(String taskId, String repo, int number, long commentId, String reviewer, String fingerprint, Instant requestedAt)
    {
        return new ReviewFixApproval(taskId, repo, number, commentId, reviewer, fingerprint, requestedAt, Optional.empty(), Optional.empty());
    }

    public String id()
    {
        return taskId + ":" + repo.toLowerCase(Locale.ROOT) + "#" + number + ":" + commentId;
    }

    public ReviewFixApproval decide(boolean approved, Instant at)
    {
        checkState(this.approved.isEmpty(), "This review comment was already decided");
        return toBuilder().approved(Optional.of(approved)).decidedAt(Optional.of(at)).build();
    }
}
