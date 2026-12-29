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
package io.github.shiftinglabs.shifting.app.review;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.cfg.JsonNodeFeature;
import com.google.common.collect.ImmutableList;
import com.google.common.hash.Hashing;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.review.ReviewAnchor;
import io.github.shiftinglabs.shifting.core.review.ReviewAside;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidate;
import io.github.shiftinglabs.shifting.core.review.ReviewConflictException;
import io.github.shiftinglabs.shifting.core.review.ReviewFinding;
import io.github.shiftinglabs.shifting.core.review.ReviewInvalidRequestException;
import io.github.shiftinglabs.shifting.core.review.ReviewOperation;
import io.github.shiftinglabs.shifting.core.review.ReviewPerspectiveAssessment;
import io.github.shiftinglabs.shifting.core.review.ReviewRun;
import io.github.shiftinglabs.shifting.core.review.ReviewStep;

import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.function.Function;

import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.array;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.choice;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.optionalText;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.strings;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.text;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_CANDIDATES;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_EVIDENCE;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_EVIDENCE_REF;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_KEY;
import static java.util.Objects.requireNonNull;

/** What the review tools that write share: a call made again answers as it did the first time, and a call writes only what its assignment allows. */
final class ReviewToolWrites
{
    private final AgentReviewStore store;
    private final ObjectMapper objectMapper;

    ReviewToolWrites(AgentReviewStore store, ObjectMapper objectMapper)
    {
        this.store = requireNonNull(store, "store is null");
        this.objectMapper = requireNonNull(objectMapper, "objectMapper is null");
    }

    /** A write that keeps its result with the row it writes, under its caller's operation. */
    interface Write
    {
        JsonNode run(ReviewToolCall call, Operation operation);
    }

    /** One write as its caller named it, with a digest of what it asked for. */
    record Operation(String key, String digest)
    {
        /** The run with this call's result stored under its key, so a retry returns it instead of writing again. */
        ReviewRun recordedOn(ReviewRun run, JsonNode result, Instant now)
        {
            return run.withOperation(key, new ReviewOperation(digest, result.toString()), now);
        }
    }

    /** Runs {@code write} once for each operation key; the same call again returns the stored result, and the same key with other content is refused. */
    Function<ReviewToolCall, JsonNode> once(Write write)
    {
        return call -> {
            Operation operation = operation(call);
            Optional<ReviewOperation> stored = Optional.ofNullable(call.run().operations().get(operation.key()));
            if (stored.isEmpty()) {
                return write.run(call, operation);
            }
            if (!stored.orElseThrow().payloadDigest().equals(operation.digest())) {
                throw new ReviewConflictException("operationKey: " + text(call.arguments(), "operationKey", MAX_KEY)
                        + " was already used with different content; choose a new key for a new write");
            }
            try {
                return objectMapper.readTree(stored.orElseThrow().result());
            }
            catch (JsonProcessingException e) {
                throw new ReviewConflictException("operationKey: stored result is unreadable");
            }
        };
    }

    private Operation operation(ReviewToolCall call)
    {
        String operationKey = text(call.arguments(), "operationKey", MAX_KEY);
        String scope = call.checker() ? "review-check:" + call.run().id() + ":" : call.step().map(step -> "review-step:" + call.run().id() + ":" + step.number() + ":").orElse("");
        return new Operation(scope + call.tool() + ":" + operationKey, Hashing.sha256().hashString(canonical(call.arguments()), StandardCharsets.UTF_8).toString());
    }

    private String canonical(JsonNode node)
    {
        try {
            return objectMapper.writer().with(JsonNodeFeature.WRITE_PROPERTIES_SORTED).writeValueAsString(node);
        }
        catch (JsonProcessingException e) {
            throw new UncheckedIOException(e);
        }
    }

    static void writable(ReviewToolCall call)
    {
        if (call.step().filter(ReviewStep::sealed).isPresent() || (call.run().active() && call.run().coverage().isPresent())) {
            throw new ReviewConflictException("assignment: the result is sealed; end this turn and wait for Shifting");
        }
        if (call.run().active() && call.step().isEmpty()) {
            throw new ReviewConflictException("assignment: this discussion cannot change the running review report");
        }
    }

    static ReviewStep assigned(ReviewToolCall call, ReviewStep.Kind... kinds)
    {
        writable(call);
        return call.step().filter(step -> call.run().active() && Arrays.asList(kinds).contains(step.kind()))
                .orElseThrow(() -> new ReviewInvalidRequestException("validation: this tool is unavailable for the current assignment"));
    }

    static void discussionTarget(ReviewToolCall call, String target)
    {
        if (call.discussion().isEmpty() && target.equalsIgnoreCase("summary")) {
            throw new ReviewInvalidRequestException("target: summary replies require a question about the whole review; use review_save_finding for findings or answer in chat");
        }
        call.discussion().ifPresent(message -> {
            String expected = message.findingId().orElse("summary");
            if (!expected.equals(target)) {
                throw new ReviewInvalidRequestException("target: this discussion is assigned to " + expected);
            }
        });
    }

    static List<String> evidenceRefs(ReviewToolCall call, JsonNode arguments, String field, int maximum)
    {
        List<String> refs = strings(arguments, field, maximum, MAX_EVIDENCE_REF);
        if (refs.stream().distinct().count() != refs.size() || refs.stream().anyMatch(ref -> !call.run().evidence().containsKey(ref))) {
            throw new ReviewInvalidRequestException(field + ": use distinct evidence refs returned in this run");
        }
        return refs;
    }

    static ReviewPerspectiveAssessment.Perspective perspective(JsonNode item)
    {
        return choice(item, "perspective", ReviewPerspectiveAssessment.Perspective.class, "BEHAVIOR, INTERACTIONS, or DESIGN");
    }

    /** A point the user decides about, whose lines are anchors of the run's frozen diff. */
    static ReviewAside aside(ReviewRun run, JsonNode value)
    {
        Optional<String> startAnchor = optionalText(value, "startAnchor", 20);
        Optional<String> endAnchor = optionalText(value, "endAnchor", 20);
        if (startAnchor.isEmpty() && endAnchor.isPresent()) {
            throw new ReviewInvalidRequestException("startAnchor: required with endAnchor");
        }
        Optional<ReviewAnchor> anchor = startAnchor.map(start -> ReviewDiffAnchors.of(run.diff()).range(start, endAnchor));
        String comment = text(value, "comment", 1000);
        if (ReviewSuggestedCode.in(comment, anchor)) {
            throw new ReviewInvalidRequestException("comment: say the change in words; nobody looked for a case where this code is worse than the current code");
        }
        return new ReviewAside(anchor, comment, text(value, "why", 300));
    }

    int candidateLimit(ReviewRun run)
    {
        return ReviewTools.candidateLimit(store, run);
    }

    /** The hypotheses a call adds after the {@code previous} ones, each with the evidence that motivates it. */
    List<ReviewCandidate> candidates(ReviewToolCall call, String field, List<ReviewCandidate> previous)
    {
        List<ReviewCandidate> candidates = new ArrayList<>();
        int previousCount = previous.size();
        long newClaims = previous.stream().filter(value -> value.carriedFindingId().isEmpty()).count();
        int limit = candidateLimit(call.run());
        for (JsonNode item : array(call.arguments(), field, limit)) {
            if (previousCount + candidates.size() >= limit) {
                throw new ReviewInvalidRequestException(field + ": candidate capacity exceeded");
            }
            List<String> refs = evidenceRefs(call, item, "evidenceRefs", MAX_EVIDENCE);
            if (refs.isEmpty()) {
                throw new ReviewInvalidRequestException("evidenceRefs: cite the concrete observation motivating this hypothesis");
            }
            Optional<String> carried = optionalText(item, "carriedFindingId", 100);
            carried.ifPresent(id -> store.findFinding(id).filter(value -> value.reviewId().equals(call.review().id()) && !value.runId().equals(call.run().id())
                            && value.state() != ReviewFinding.State.WITHDRAWN)
                    .orElseThrow(() -> new ReviewInvalidRequestException("carriedFindingId: must identify an earlier finding in this review")));
            if (carried.isEmpty() && ++newClaims > MAX_CANDIDATES) {
                throw new ReviewInvalidRequestException(field + ": at most " + MAX_CANDIDATES + " new hypotheses, apart from carried findings");
            }
            candidates.add(new ReviewCandidate(previousCount + candidates.size() + 1, perspective(item), text(item, "responsibility", 1000),
                    text(item, "hypothesis", 2000), refs, text(item, "nextCheck", 2000), carried, call.step().orElseThrow().number(),
                    call.turnId().orElseThrow().toString(), optionalText(item, "attributedSource", 200)));
        }
        return ImmutableList.copyOf(candidates);
    }
}
