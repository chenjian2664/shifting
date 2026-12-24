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
package io.github.shiftinglabs.shifting.app.companion;

import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.FindingAction;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.PullRequestTarget;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.StartReview;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.SubmitReview;
import io.github.shiftinglabs.shifting.app.review.AgentReviewService;
import io.github.shiftinglabs.shifting.app.review.ReviewFindingService;
import io.github.shiftinglabs.shifting.app.review.ReviewPublicationService;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRead;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.review.ReviewConflictException;
import io.github.shiftinglabs.shifting.core.review.ReviewDraft;
import io.github.shiftinglabs.shifting.core.review.ReviewDraftItem;
import org.springframework.stereotype.Component;

import java.util.Optional;
import java.util.OptionalInt;
import java.util.function.Supplier;

import static io.github.shiftinglabs.shifting.app.companion.CompanionOutcome.done;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.checked;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.require;
import static java.util.Objects.requireNonNull;

/** What a phone does with a pull request's private review on this Mac, and with the user's own review of it. */
@Component
class CompanionReviewCommands
{
    private final AgentReviewService reviews;
    private final ReviewFindingService findings;
    private final AgentReviewStore store;
    private final ReviewPublicationService publications;
    private final CompanionPullRequestTargets targets;

    CompanionReviewCommands(AgentReviewService reviews, ReviewFindingService findings, AgentReviewStore store, ReviewPublicationService publications,
            CompanionPullRequestTargets targets)
    {
        this.reviews = requireNonNull(reviews, "reviews is null");
        this.findings = requireNonNull(findings, "findings is null");
        this.store = requireNonNull(store, "store is null");
        this.publications = requireNonNull(publications, "publications is null");
        this.targets = requireNonNull(targets, "targets is null");
    }

    CompanionOutcome start(CompanionCall call, StartReview review)
    {
        PullRequestTarget target = review.target();
        PullRequestRead route = targets.route(target);
        targets.current(call, target, route);
        String id = reviews.startAtHead(target.workspaceId(), route.repository().fullPath(), target.number(), target.expectedHead(), review.commits(), call::authorize)
                .review().id();
        return done("Review accepted by the Mac", "review", id, Optional.of(target.workspaceId()));
    }

    CompanionOutcome submit(CompanionCall call, SubmitReview submit)
    {
        AgentReview review = reviewOf(submit.target(), submit.reviewId());
        PullRequestRead route = targets.route(submit.target());
        targets.current(call, submit.target(), route);
        ReviewDraft draft = publications.draft(route);
        require(draft.items().stream().anyMatch(item -> item.included() && !item.published()),
                "Your review has no comments to send; post the review from the pull request");
        // The sheet's words go first; text the Mac's draft already holds stays under them.
        String words = submit.body().orElse("");
        String body = draft.body().isBlank() ? words : words.isBlank() ? draft.body() : words.strip() + "\n\n" + draft.body().strip();
        ReviewDraft saved = local(() -> publications.saveReview(route, draft.version(), body, submit.event()));
        ReviewPublicationService.Publication sent = publications.submit(route, saved.version(), saved.body().strip(), submit.event(), submit.target().expectedHead());
        return done(sent.uncertainReason().orElse("Review sent on GitHub"), "review", review.id(), Optional.of(submit.target().workspaceId()));
    }

    /**
     * One finding's action from the pull request's page. Changes to the review draft and the finding stay on this Mac; only Post now reaches
     * the host, through the draft, so one finding is never sent twice.
     */
    CompanionOutcome finding(CompanionCall call, FindingAction input)
    {
        AgentReview review = reviewOf(input.target(), input.reviewId());
        String said = switch (input.action()) {
            case "ask" -> {
                call.authorize();
                local(() -> findings.ask(review.id(), Optional.of(input.findingId()), input.revision(), input.text().orElseThrow(), call.key()));
                yield "Asked the reviewer";
            }
            case "dismiss" -> {
                call.authorize();
                local(() -> findings.resolveFinding(review.id(), input.findingId(), input.version(), "Dismissed on iPhone"));
                yield "Dismissed";
            }
            case "add" -> {
                PullRequestRead route = targets.route(input.target());
                call.authorize();
                local(() -> publications.addFinding(route, publications.draft(route).version(), review.id(), input.findingId()));
                yield "Added to your review";
            }
            case "remove" -> {
                PullRequestRead route = targets.route(input.target());
                call.authorize();
                ReviewDraft draft = publications.draft(route);
                ReviewDraftItem item = unsent(draft, input.findingId()).orElseThrow(() -> new CompanionRefused("That finding is not in your review"));
                local(() -> publications.removeItem(route, draft.version(), item.id()));
                yield "Removed from your review";
            }
            case "post" -> {
                PullRequestRead route = targets.route(input.target());
                targets.current(call, input.target(), route);
                ReviewDraft draft = publications.draft(route);
                ReviewDraft ready = unsent(draft, input.findingId()).isPresent() ? draft
                        : local(() -> publications.addFinding(route, draft.version(), review.id(), input.findingId()));
                ReviewDraftItem item = unsent(ready, input.findingId()).orElseThrow(() -> new CompanionRefused("This finding has no line to comment on"));
                yield publications.publishItem(route, ready.version(), item.id()).uncertainReason().orElse("Posted on GitHub");
            }
            default -> throw new CompanionRefused("Unknown finding action");
        };
        return done(said, "review", review.id(), Optional.of(input.target().workspaceId()));
    }

    /** The open private review the phone named, of the pull request it named. */
    private AgentReview reviewOf(PullRequestTarget target, String reviewId)
    {
        AgentReview review = checked(() -> store.findReview(reviewId).orElseThrow(), "That review is no longer available");
        require(review.workspaceId().equals(target.workspaceId()) && review.number().equals(OptionalInt.of(target.number())),
                "That review belongs to another pull request");
        return review;
    }

    /** The finding's comment in the draft, not sent yet. */
    private static Optional<ReviewDraftItem> unsent(ReviewDraft draft, String findingId)
    {
        return draft.items().stream().filter(item -> item.findingId().equals(Optional.of(findingId)) && !item.published()).findFirst();
    }

    /** A change on this Mac only: a refusal leaves nothing half done, so it reads as refused, never uncertain. */
    private static <T> T local(Supplier<T> change)
    {
        try {
            return change.get();
        }
        catch (ReviewConflictException | IllegalArgumentException | IllegalStateException refused) {
            throw new CompanionRefused(Optional.ofNullable(refused.getMessage()).orElse("The review changed; read it again"), refused);
        }
    }
}
