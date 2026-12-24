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

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.spi.ReviewBridge;
import io.github.shiftinglabs.shifting.agent.spi.ToolArguments;
import io.github.shiftinglabs.shifting.app.memory.MemoryService;
import io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.Operation;
import io.github.shiftinglabs.shifting.core.memory.MemoryStore;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.review.LocalRunStore;
import io.github.shiftinglabs.shifting.core.review.ReviewAside;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidateCheck;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation.Reason;
import io.github.shiftinglabs.shifting.core.review.ReviewConflictException;
import io.github.shiftinglabs.shifting.core.review.ReviewInvalidRequestException;
import io.github.shiftinglabs.shifting.core.review.ReviewRun;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.locks.Lock;
import java.util.function.BiFunction;
import java.util.function.BooleanSupplier;
import java.util.function.Function;

import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.choice;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.integer;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.optionalText;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.text;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.CHECK_REASONS;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_CANDIDATES;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_EVIDENCE;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.evidenceRefs;
import static io.github.shiftinglabs.shifting.app.utils.Locks.withLock;
import static java.util.Objects.requireNonNull;

/**
 * The fixed review tools, bound to one review by the task token that calls them. Every write
 * is validated against the bound run, replays by operation key, and commits its replay
 * record with the row it writes. The model never names a review, run, path root, or token.
 */
@Component
public class ReviewTools
{
    private static final List<String> CHECKER_CONTEXT = ImmutableList.of("scope", "diff", "source", "findings", "evidence");

    private final AgentReviewStore store;
    private final ObjectMapper objectMapper;
    private final Clock clock;
    private final ReviewLocks locks;
    private final ReviewToolAssignment assignments;
    private final ReviewContextReader context;
    private final ReviewToolWrites writes;
    private final ReviewInvestigationWriter investigations;
    private final ReviewFindingWriter findings;
    private final ReviewReportWriter reports;

    public ReviewTools(
            AgentReviewStore store,
            ReviewContextReader context,
            ObjectMapper objectMapper,
            ReviewLocks locks,
            ReviewToolAssignment assignments,
            MemoryService memories,
            MemoryStore memoryStore,
            LocalRunStore localRuns,
            Clock clock)
    {
        this.store = requireNonNull(store, "store is null");
        this.objectMapper = requireNonNull(objectMapper, "objectMapper is null");
        this.clock = requireNonNull(clock, "clock is null");
        this.locks = requireNonNull(locks, "locks is null");
        this.assignments = requireNonNull(assignments, "assignments is null");
        this.context = requireNonNull(context, "context is null");
        writes = new ReviewToolWrites(store, objectMapper);
        investigations = new ReviewInvestigationWriter(store, writes, context, localRuns, objectMapper, clock);
        findings = new ReviewFindingWriter(store, writes, memories, memoryStore, objectMapper, clock);
        reports = new ReviewReportWriter(store, writes, context, objectMapper, clock);
    }

    /** The bridge for one review-owned task, or empty for any other task. */
    public Optional<ReviewBridge> bridge(String taskId)
    {
        return store.findReviewByTask(taskId)
                .filter(review -> review.state() == AgentReview.State.OPEN)
                .map(review -> bridge(review.id(), assignments.capture(taskId)));
    }

    private ReviewBridge bridge(String reviewId, Optional<TurnId> turnId)
    {
        return new ReviewBridge(ImmutableList.of(
                ReviewToolDefinitions.getContext(arguments -> call("review_get_context", reviewId, turnId, arguments, context::getContext)),
                ReviewToolDefinitions.recordDiscovery(arguments -> call("review_record_discovery", reviewId, turnId, arguments, writes.once(investigations::recordDiscovery))),
                ReviewToolDefinitions.saveInvestigation(arguments -> call("review_save_investigation", reviewId, turnId, arguments,
                        writes.once(investigations::saveInvestigation))),
                ReviewToolDefinitions.saveFinding(arguments -> call("review_save_finding", reviewId, turnId, arguments, writes.once(findings::save))),
                ReviewToolDefinitions.reply(arguments -> call("review_reply", reviewId, turnId, arguments, findings::reply)),
                ReviewToolDefinitions.withdraw(arguments -> call("review_withdraw_finding", reviewId, turnId, arguments, writes.once(findings::withdraw))),
                ReviewToolDefinitions.finish(arguments -> call("review_finish", reviewId, turnId, arguments, writes.once(reports::finish)))), ReviewPrompts.INSTRUCTION);
    }

    /**
     * The checker's tools for one batch beside a running investigation: read its assignment and the run's frozen context, save a finding, and
     * record a verdict on one of the {@code batch} candidates, which is final when the run reads only the new lines. Every call is refused once
     * {@code active} is false, which the checker makes it when the batch is cancelled, and once the investigation has sealed.
     */
    List<Tool> checkerTools(String reviewId, String runId, JsonNode assignment, Set<String> batch, BooleanSupplier active)
    {
        Set<String> candidates = ImmutableSet.copyOf(batch);
        boolean alone = store.findRun(runId).filter(ReviewRun::newLinesOnly).isPresent();
        BiFunction<AgentReview, ObjectNode, ReviewToolCall> bind = (review, arguments) -> {
            if (!active.getAsBoolean()) {
                throw new ReviewConflictException("checker: this check was stopped; end now");
            }
            ReviewRun run = store.findRun(runId).filter(value -> value.reviewId().equals(reviewId)).filter(ReviewChecker::investigating)
                    .orElseThrow(() -> new ReviewConflictException("checker: the investigation has sealed and validation checks the rest; end now"));
            return new ReviewToolCall("", review, run, run.currentStep(), Optional.empty(), Optional.empty(), arguments, true);
        };
        return ImmutableList.of(
                ReviewToolDefinitions.getContext(arguments -> call("review_get_context", reviewId, arguments, bind, call -> checkerContext(call, assignment))),
                ReviewToolDefinitions.saveFinding(arguments -> call("review_save_finding", reviewId, arguments, bind, writes.once(findings::save))),
                ReviewToolDefinitions.checkCandidate(alone, arguments -> call("review_check_candidate", reviewId, arguments, bind,
                        writes.once((call, operation) -> checkCandidate(call, operation, candidates)))));
    }

    private String call(String tool, String reviewId, Optional<TurnId> turnId, String arguments, Function<ReviewToolCall, JsonNode> handler)
    {
        return call(tool, reviewId, arguments, (review, parsed) -> {
            ReviewToolAssignment.Binding bound = assignments.resolve(reviewId, turnId);
            return new ReviewToolCall(tool, review, bound.run(), bound.step(), bound.discussion(), turnId, parsed, false);
        }, handler);
    }

    private String call(String tool, String reviewId, String arguments, BiFunction<AgentReview, ObjectNode, ReviewToolCall> bind, Function<ReviewToolCall, JsonNode> handler)
    {
        Optional<ObjectNode> input = ToolArguments.object(arguments);
        if (input.isEmpty()) {
            return error("arguments", "arguments must be a JSON object");
        }
        ObjectNode parsed = input.orElseThrow();
        Lock lock = locks.lock(reviewId);
        return withLock(lock, () -> {
            try {
                AgentReview review = store.requireReview(reviewId);
                if (review.state() != AgentReview.State.OPEN) {
                    return error("review", "this review has ended; nothing can be recorded");
                }
                ReviewToolCall bound = bind.apply(review, parsed);
                JsonNode result = handler.apply(new ReviewToolCall(tool, review, bound.run(), bound.step(), bound.discussion(), bound.turnId(), bound.arguments(),
                        bound.checker()));
                if (!(result instanceof ObjectNode object) || object.has("error")) {
                    return result.toString();
                }
                // A copy, so a stored result an operation replays is never changed.
                return object.deepCopy().put("activityLine", ReviewToolActivity.describe(tool, parsed, object)).toString();
            }
            catch (ReviewInvalidRequestException | ReviewConflictException e) {
                String message = Optional.ofNullable(e.getMessage()).orElse("invalid request");
                int colon = message.indexOf(": ");
                return colon > 0 && colon < 40 ? error(message.substring(0, colon), message.substring(colon + 2)) : error("request", message);
            }
        });
    }

    private String error(String field, String message)
    {
        ObjectNode node = objectMapper.createObjectNode();
        node.putObject("error").put("field", field).put("message", message);
        return node.toString();
    }

    /** The checker's own assignment, or one of the few context kinds that read the frozen change and the review's findings. */
    private JsonNode checkerContext(ReviewToolCall call, JsonNode assignment)
    {
        String kind = text(call.arguments(), "kind", 30).toLowerCase(Locale.ROOT);
        if (kind.equals("assignment")) {
            JsonNode own = assignment.deepCopy();
            if (own instanceof ObjectNode node) {
                context.putVoice(call, node);
            }
            return own;
        }
        if (!CHECKER_CONTEXT.contains(kind)) {
            throw new ReviewInvalidRequestException("kind: the checker reads only assignment, " + String.join(", ", CHECKER_CONTEXT));
        }
        return context.getContext(call);
    }

    private JsonNode checkCandidate(ReviewToolCall call, Operation operation, Set<String> batch)
    {
        ObjectNode arguments = call.arguments();
        String candidate = text(arguments, "candidate", 10);
        if (!batch.contains(candidate)) {
            throw new ReviewInvalidRequestException("candidate: check only the candidates of your assignment, " + String.join(", ", batch));
        }
        ReviewCandidateCheck.Outcome outcome = choice(arguments, "outcome", ReviewCandidateCheck.Outcome.class, "SUPPORTED, REJECTED, or LEFT");
        List<String> refs = evidenceRefs(call, arguments, "evidenceRefs", MAX_EVIDENCE);
        if (outcome != ReviewCandidateCheck.Outcome.LEFT && refs.isEmpty()) {
            throw new ReviewInvalidRequestException("evidenceRefs: cite the frozen source you read for this verdict");
        }
        Optional<String> findingId = optionalText(arguments, "findingId", 100);
        Optional<Integer> findingRevision = integer(arguments, "findingRevision");
        boolean supported = outcome == ReviewCandidateCheck.Outcome.SUPPORTED;
        if (supported != findingId.isPresent() || supported != findingRevision.isPresent()) {
            throw new ReviewInvalidRequestException("findingId: only SUPPORTED names the finding you saved, with its findingRevision");
        }
        findingId.ifPresent(id -> ReviewValidationPolicy.findingProblem(call.run(), store.findFinding(id), findingRevision, refs).ifPresent(problem -> {
            throw switch (problem) {
                case MISSING_OR_FOREIGN -> new ReviewInvalidRequestException("findingId: must belong to this review");
                case NOT_CURRENT -> new ReviewInvalidRequestException("findingId: the finding must be current and not withdrawn");
                case CHANGED_REVISION -> new ReviewConflictException("findingRevision: the finding is at revision " + store.findFinding(id).orElseThrow().revision());
                case MISSING_EVIDENCE -> new ReviewInvalidRequestException("evidenceRefs: cite every evidence ref the finding cites");
            };
        }));
        Optional<Reason> reason = Optional.empty();
        Optional<ReviewAside> aside = Optional.empty();
        if (call.run().newLinesOnly()) {
            reason = outcome == ReviewCandidateCheck.Outcome.REJECTED ? Optional.of(checkReason(arguments)) : Optional.empty();
            boolean users = outcome == ReviewCandidateCheck.Outcome.LEFT || reason.filter(Reason::holds).isPresent();
            if (users != arguments.hasNonNull("aside")) {
                throw new ReviewInvalidRequestException(users
                        ? "aside: the user decides about a claim that holds or that you leave; give the comment it would be and why it was set aside"
                        : "aside: only a claim that holds or that you leave is set aside; leave it out");
            }
            aside = users ? Optional.of(ReviewToolWrites.aside(call.run(), arguments.path("aside"))) : Optional.empty();
        }
        ReviewCandidateCheck check = new ReviewCandidateCheck(candidate, outcome, text(arguments, "conclusion", 2000), refs, findingId, findingRevision, reason, aside);
        ObjectNode result = objectMapper.createObjectNode().put("candidate", candidate).put("status", "accepted");
        store.updateRun(operation.recordedOn(call.run().withCheck(check, clock.instant()), result, clock.instant()));
        return result;
    }

    private static Reason checkReason(ObjectNode arguments)
    {
        String allowed = String.join(", ", CHECK_REASONS);
        Reason reason = choice(arguments, "reason", Reason.class, allowed);
        if (!CHECK_REASONS.contains(reason.name())) {
            throw new ReviewInvalidRequestException("reason: use " + allowed);
        }
        return reason;
    }

    /** The most candidates a run may hold: the cap on new hypotheses plus room for every finding carried from an earlier run. */
    static int candidateLimit(AgentReviewStore store, ReviewRun run)
    {
        // Count every prior-origin finding so resolution or withdrawal cannot shrink this run's capacity.
        return MAX_CANDIDATES + (int) store.listFindings(run.reviewId()).stream().filter(finding -> !finding.runId().equals(run.id())).count();
    }
}
