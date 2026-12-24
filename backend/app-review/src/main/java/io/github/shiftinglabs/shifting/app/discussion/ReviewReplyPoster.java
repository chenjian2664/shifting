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
package io.github.shiftinglabs.shifting.app.discussion;

import io.github.shiftinglabs.shifting.app.service.pr.PullRequestService;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Clock;
import java.util.Optional;

import static java.util.Objects.requireNonNull;

/**
 * Posts an agent's saved reply on its review thread and resolves the thread its change settled. A post is marked started first, and one
 * that fails after that is reported, never sent again, because the pull request may already show it.
 */
final class ReviewReplyPoster
{
    private static final Logger log = LoggerFactory.getLogger(ReviewReplyPoster.class);

    private final ReviewFixStore store;
    private final PullRequestService pullRequests;
    private final Clock clock;

    ReviewReplyPoster(ReviewFixStore store, PullRequestService pullRequests, Clock clock)
    {
        this.store = requireNonNull(store, "store is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /**
     * Posts one reply in its thread, once, and closes the thread of a comment that was fixed.
     *
     * @param resolve whether the answered comment is still the thread's latest, so a fixed one can be closed
     */
    ReviewFixReply post(ReviewFixReply reply, boolean resolve)
    {
        reply = saved(reply.postStarted(clock.instant()));
        try {
            pullRequests.replyToReviewComment(reply.repo(), reply.number(), reply.rootCommentId(), reply.reply().orElseThrow());
        }
        catch (RuntimeException failure) {
            log.warn("The review fix reply to comment {} on task {} may not have been posted", reply.commentId(), reply.taskId(), failure);
            return saved(reply.failed("The reply may not have been posted; check the thread before answering it again: " + message(failure)));
        }
        reply = saved(reply.posted(clock.instant()));
        if (!reply.fixed() || !resolve) {
            return reply;
        }
        try {
            pullRequests.setReviewThreadResolved(reply.repo(), reply.number(), reply.rootCommentId(), true);
            return saved(reply.resolved(clock.instant()));
        }
        catch (RuntimeException failure) {
            log.warn("The review thread of comment {} on task {} could not be resolved", reply.commentId(), reply.taskId(), failure);
            return saved(reply.failed("Replied, but the thread could not be resolved: " + message(failure)));
        }
    }

    private ReviewFixReply saved(ReviewFixReply reply)
    {
        store.update(reply);
        return reply;
    }

    private static String message(RuntimeException failure)
    {
        return Optional.ofNullable(failure.getMessage()).filter(text -> !text.isBlank()).orElse(failure.getClass().getSimpleName());
    }
}
