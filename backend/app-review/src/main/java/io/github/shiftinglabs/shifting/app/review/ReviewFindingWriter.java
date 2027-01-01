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
import io.github.shiftinglabs.shifting.app.memory.MemoryService;
import io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.Operation;
import io.github.shiftinglabs.shifting.core.memory.Memory;
import io.github.shiftinglabs.shifting.core.memory.MemoryStore;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.review.ReviewAnchor;
import io.github.shiftinglabs.shifting.core.review.ReviewConflictException;
import io.github.shiftinglabs.shifting.core.review.ReviewEvidence;
import io.github.shiftinglabs.shifting.core.review.ReviewFinding;
import io.github.shiftinglabs.shifting.core.review.ReviewInvalidRequestException;
import io.github.shiftinglabs.shifting.core.review.ReviewMessage;
import io.github.shiftinglabs.shifting.core.review.ReviewRun;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.array;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.integer;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.optionalText;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.text;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_CITED_MEMORIES;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_CONSEQUENCE;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_EVIDENCE;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_EVIDENCE_REF;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_TEXT;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_TITLE;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_WALKTHROUGH;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.assigned;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.discussionTarget;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.evidenceRefs;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.writable;
import static io.github.shiftinglabs.shifting.core.review.ReviewStep.Kind.VALIDATE;
import static java.util.Objects.requireNonNull;

/** Writes what the user reads: a finding, its revision or withdrawal, and a reply in its discussion. */
final class ReviewFindingWriter
{
    private static final List<String> SEVERITIES = ImmutableList.of("Critical", "High", "Medium", "Low");
    private static final String SUGGESTION = "```suggestion";

    private final AgentReviewStore store;
    private final ReviewToolWrites writes;
    private final MemoryService memories;
    private final MemoryStore memoryStore;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    ReviewFindingWriter(AgentReviewStore store, ReviewToolWrites writes, MemoryService memories, MemoryStore memoryStore, ObjectMapper objectMapper, Clock clock)
    {
        this.store = requireNonNull(store, "store is null");
        this.writes = requireNonNull(writes, "writes is null");
        this.memories = requireNonNull(memories, "memories is null");
        this.memoryStore = requireNonNull(memoryStore, "memoryStore is null");
        this.objectMapper = requireNonNull(objectMapper, "objectMapper is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /**
     * A finding as the call describes it.
     *
     * @param wholePullRequest whether it is about the pull request instead of some lines; empty when the call does not say
     * @param findingId the finding it revises; empty for a new one
     */
    private record Draft(String title, String body, Optional<String> walkthrough, Optional<String> consequence, Optional<String> severity,
            Optional<Boolean> wholePullRequest, List<ReviewEvidence> evidence, Optional<String> findingId) {}

    /** Saves a new finding, or a revision of one at the revision the caller read. */
    JsonNode save(ReviewToolCall call, Operation operation)
    {
        writable(call);
        ObjectNode arguments = call.arguments();
        if (call.run().active() && !call.checker()) {
            assigned(call, VALIDATE);
        }
        Draft draft = draft(call);
        List<ReviewFinding> findings = store.listFindings(call.review().id());
        ReviewCommentForm.checkOpening(draft.body(), findings.stream()
                .filter(finding -> finding.runId().equals(call.run().id()) && finding.state() != ReviewFinding.State.WITHDRAWN
                        && !draft.findingId().equals(Optional.of(finding.id())))
                .map(ReviewFinding::body).collect(toImmutableList()));
        boolean insert = draft.findingId().isEmpty();
        ReviewFinding saved = (insert ? created(call, draft, findings) : revised(call, draft, findings)).withConsequence(draft.consequence());
        checkForm(draft, saved);
        Set<String> citedBefore = saved.memories().stream().map(ReviewFinding.MemoryCitation::id).collect(toImmutableSet());
        if (arguments.hasNonNull("memoryIds")) {
            saved = saved.withMemories(citedMemories(call, arguments));
        }
        if (insert) {
            requireRoom(call, findings);
        }
        ObjectNode result = objectMapper.createObjectNode()
                .put("findingId", saved.id())
                .put("label", saved.label())
                .put("revision", saved.revision())
                .put("location", ReviewPrompts.location(saved))
                .put("status", "accepted");
        store.saveFinding(saved, insert, operation.recordedOn(call.run(), result, clock.instant()));
        if (call.review().replay().isEmpty()) {
            memoryStore.countCited(saved.memories().stream().map(ReviewFinding.MemoryCitation::id).filter(id -> !citedBefore.contains(id)).collect(toImmutableSet()));
        }
        return result;
    }

    private static Draft draft(ReviewToolCall call)
    {
        ObjectNode arguments = call.arguments();
        String validation = text(arguments, "validation", 2000);
        String title = text(arguments, "title", MAX_TITLE);
        String body = text(arguments, "body", MAX_TEXT);
        ReviewCommentForm.check(title, body);
        Optional<String> walkthrough = optionalText(arguments, "walkthrough", MAX_WALKTHROUGH).flatMap(ReviewSuggestedCode::withoutCases);
        Optional<String> consequence = optionalText(arguments, "consequence", MAX_CONSEQUENCE);
        Optional<String> severity = plain(arguments, "severity")
                .map(value -> SEVERITIES.stream().filter(candidate -> candidate.equalsIgnoreCase(value)).findFirst()
                        .orElseThrow(() -> new ReviewInvalidRequestException("severity: use critical, high, medium or low")));
        Optional<Boolean> wholePullRequest = plain(arguments, "scope").map(scope -> switch (scope) {
            case "lines" -> false;
            case "pull_request" -> true;
            default -> throw new ReviewInvalidRequestException("scope: use lines or pull_request");
        });
        return new Draft(title, body, walkthrough, consequence, severity, wholePullRequest, evidence(call, validation), plain(arguments, "findingId"));
    }

    /** A field's text as it was given; empty when the field is missing or not text. */
    private static Optional<String> plain(ObjectNode arguments, String field)
    {
        return Optional.ofNullable(arguments.get(field)).filter(JsonNode::isTextual).map(JsonNode::asText);
    }

    /** What the finding rests on; how it was validated goes with the first piece. */
    private static List<ReviewEvidence> evidence(ReviewToolCall call, String validation)
    {
        List<ReviewEvidence> evidence = new ArrayList<>();
        for (JsonNode item : array(call.arguments(), "evidence", MAX_EVIDENCE)) {
            String ref = text(item, "ref", MAX_EVIDENCE_REF);
            ReviewEvidence stored = call.run().evidence().get(ref);
            if (stored == null) {
                throw new ReviewInvalidRequestException("evidence: " + ref + " is not an evidence reference returned in this run; read the source or command output first");
            }
            String explanation = text(item, "explanation", 800) + (evidence.isEmpty() ? "\n\nValidation: " + validation : "");
            evidence.add(new ReviewEvidence(ref, stored.source(), stored.provenance(), stored.excerpt(), explanation));
        }
        if (evidence.isEmpty()) {
            throw new ReviewInvalidRequestException("evidence: at least one evidence reference is required");
        }
        return ImmutableList.copyOf(evidence);
    }

    private ReviewFinding revised(ReviewToolCall call, Draft draft, List<ReviewFinding> findings)
    {
        String findingId = draft.findingId().orElseThrow();
        discussionTarget(call, findingId);
        ReviewFinding existing = asRead(call, findingId, findings, "expectedRevision: required when revising a finding");
        if (!call.run().active() && (existing.outdated() || !existing.validatedHeadSha().equals(call.run().sourceRevision()))) {
            throw new ReviewConflictException("findingId: reassess this finding in a review of its current head before revising it");
        }
        if (existing.state() == ReviewFinding.State.WITHDRAWN) {
            throw new ReviewConflictException("findingId: the finding was withdrawn");
        }
        if (call.checker() && !existing.runId().equals(call.run().id())) {
            throw new ReviewInvalidRequestException("findingId: the checker revises only findings of this run; validation reassesses carried findings");
        }
        if (draft.wholePullRequest().filter(whole -> whole != existing.anchor().isEmpty()).isPresent()) {
            throw new ReviewInvalidRequestException("scope: a revision keeps the finding's scope; withdraw it and save a new finding to change it");
        }
        Optional<ReviewAnchor> anchor = movedAnchor(call, existing);
        return existing.revised(draft.title(), draft.body(), walkthrough(call, draft, anchor), draft.severity(), anchor, draft.evidence(),
                call.run().sourceRevision(), clock.instant());
    }

    /**
     * The finding a call changes, still at the revision its caller read.
     *
     * @param missing what the caller is told when it names no revision
     */
    private static ReviewFinding asRead(ReviewToolCall call, String findingId, List<ReviewFinding> findings, String missing)
    {
        ReviewFinding finding = findings.stream().filter(value -> value.id().equals(findingId)).findFirst()
                .orElseThrow(() -> new ReviewInvalidRequestException("findingId: unknown finding " + findingId));
        int expected = integer(call.arguments(), "expectedRevision").orElseThrow(() -> new ReviewInvalidRequestException(missing));
        if (expected != finding.revision()) {
            throw new ReviewConflictException("expectedRevision: the finding is at revision " + finding.revision());
        }
        return finding;
    }

    /** Where a revision sits: the lines the call gives, or the finding's own lines as this head has them. */
    private static Optional<ReviewAnchor> movedAnchor(ReviewToolCall call, ReviewFinding existing)
    {
        ObjectNode arguments = call.arguments();
        ReviewDiffAnchors anchors = ReviewDiffAnchors.of(call.run().diff());
        if (arguments.hasNonNull("startAnchor")) {
            if (existing.anchor().isEmpty()) {
                throw new ReviewInvalidRequestException("startAnchor: a revision keeps the finding's whole-pull-request scope");
            }
            return Optional.of(anchors.range(text(arguments, "startAnchor", 20), optionalText(arguments, "endAnchor", 20)));
        }
        if (arguments.hasNonNull("endAnchor")) {
            throw new ReviewInvalidRequestException("startAnchor: required with endAnchor");
        }
        return existing.anchor().map(anchor -> anchors.remap(anchor)
                .orElseThrow(() -> new ReviewInvalidRequestException("startAnchor: the old location no longer maps; read the current diff and supply new anchors")));
    }

    private ReviewFinding created(ReviewToolCall call, Draft draft, List<ReviewFinding> findings)
    {
        if (!call.run().active() && call.run().state() != ReviewRun.State.ACCEPTED) {
            throw new ReviewInvalidRequestException("validation: new discussion findings require an accepted review; resume or update the review first");
        }
        if (call.run().active() && draft.wholePullRequest().orElse(false)) {
            throw new ReviewInvalidRequestException("scope: a point about no line of the change is set aside, not saved as a finding: " + (call.checker()
                    ? "leave it to validation, or give your verdict an aside when none follows" : "reject its candidate and give the assessment an aside without anchors"));
        }
        Optional<ReviewAnchor> anchor = anchor(call, draft.wholePullRequest().orElse(false));
        Optional<ReviewFinding> duplicate = findings.stream()
                .filter(finding -> finding.state() != ReviewFinding.State.WITHDRAWN && finding.title().equalsIgnoreCase(draft.title()) && sameLines(finding.anchor(), anchor))
                .findFirst();
        if (duplicate.isPresent()) {
            throw new ReviewConflictException((anchor.isPresent() ? "startAnchor" : "scope") + ": finding " + duplicate.orElseThrow().id()
                    + " already reports this " + (anchor.isPresent() ? "at the same lines" : "for the pull request") + "; revise it by findingId instead");
        }
        Instant now = clock.instant();
        return new ReviewFinding(
                UUID.randomUUID().toString(),
                call.review().id(),
                call.run().id(),
                findings.size() + 1,
                draft.title(),
                draft.body(),
                walkthrough(call, draft, anchor),
                draft.severity(),
                anchor,
                draft.evidence(),
                1,
                ReviewFinding.State.OPEN,
                Optional.empty(),
                call.run().sourceRevision(),
                false,
                0,
                now,
                now,
                ImmutableList.of(),
                call.run().active() ? ReviewFinding.Origin.AUTOMATIC : ReviewFinding.Origin.DISCUSSION, Optional.empty());
    }

    /** What the user reads before posting: where suggested code could be worse than the current code stands first, so nobody has to ask for it. */
    private static Optional<String> walkthrough(ReviewToolCall call, Draft draft, Optional<ReviewAnchor> anchor)
    {
        return ReviewSuggestedCode.cases(call.arguments(), draft.body(), anchor, draft.evidence())
                .map(cases -> draft.walkthrough().map(steps -> cases + ReviewSuggestedCode.STEPS + steps).orElse(cases))
                .or(draft::walkthrough);
    }

    private static Optional<ReviewAnchor> anchor(ReviewToolCall call, boolean wholePullRequest)
    {
        ObjectNode arguments = call.arguments();
        if (!wholePullRequest) {
            return Optional.of(ReviewDiffAnchors.of(call.run().diff()).range(text(arguments, "startAnchor", 20), plain(arguments, "endAnchor")));
        }
        if (arguments.hasNonNull("startAnchor") || arguments.hasNonNull("endAnchor")) {
            throw new ReviewInvalidRequestException("startAnchor: a pull_request finding has no lines; omit the anchors or use scope lines");
        }
        return Optional.empty();
    }

    /** What the comment may hold where it sits: only a finding on lines is a defect or offers replacement code. */
    private static void checkForm(Draft draft, ReviewFinding saved)
    {
        ReviewCommentForm.checkDefect(draft.severity(), draft.body());
        ReviewCommentForm.checkConsequence(saved.anchor().isPresent(), draft.consequence());
        ReviewCommentForm.checkWalkthrough(draft.title(), saved.anchor().isPresent(), draft.walkthrough());
        if (saved.anchor().isEmpty() && draft.severity().isPresent()) {
            throw new ReviewInvalidRequestException("severity: a defect needs the lines it is in; a pull_request finding is a suggestion or a nit");
        }
        if (draft.body().lines().noneMatch(line -> line.stripLeading().startsWith(SUGGESTION))) {
            return;
        }
        if (saved.anchor().isEmpty()) {
            throw new ReviewInvalidRequestException("body: a pull_request finding has no lines to replace; give the proposed wording as text");
        }
        if (!saved.anchor().orElseThrow().side().equals("RIGHT")) {
            throw new ReviewInvalidRequestException("startAnchor: a suggestion must replace current RIGHT-side lines, not deleted lines");
        }
        if (draft.body().lines().anyMatch(line -> line.stripLeading().startsWith(SUGGESTION) && !line.strip().equals(SUGGESTION))) {
            throw new ReviewInvalidRequestException("body: use a plain suggestion fence and startAnchor/endAnchor for the exact replacement range");
        }
    }

    private void requireRoom(ReviewToolCall call, List<ReviewFinding> findings)
    {
        long existing = findings.stream().filter(finding -> finding.runId().equals(call.run().id())).count();
        // The checker saves before the seal, so its bound is the run's capacity rather than the sealed pool.
        int limit = call.run().active() && !call.checker()
                ? call.run().latestSealedInvestigation().orElseThrow().investigation().orElseThrow().candidates().size() : writes.candidateLimit(call.run());
        if (existing >= limit) {
            throw new ReviewInvalidRequestException("finding: saved findings cannot exceed the candidate capacity; deduplicate shared root causes");
        }
    }

    /** The cited memories as the reviewer received them; each must be a memory of the review's workspace. */
    private List<ReviewFinding.MemoryCitation> citedMemories(ReviewToolCall call, ObjectNode arguments)
    {
        List<ReviewFinding.MemoryCitation> cited = new ArrayList<>();
        for (JsonNode value : array(arguments, "memoryIds", MAX_CITED_MEMORIES)) {
            String id = value.asText("");
            Memory memory;
            try {
                memory = memories.get(call.review().workspaceId(), id);
            }
            catch (ResponseStatusException missing) {
                throw new ReviewInvalidRequestException("memoryIds: " + id + " is not a memory of this workspace");
            }
            if (MemoryService.seenBy(call.review().replay(), memory).isEmpty()) {
                throw new ReviewInvalidRequestException("memoryIds: " + id + " is not a memory of this workspace");
            }
            if (cited.stream().noneMatch(citation -> citation.id().equals(id))) {
                cited.add(new ReviewFinding.MemoryCitation(id, memory.text() + " (" + MemoryService.sourceLabel(memory) + ")"));
            }
        }
        return ImmutableList.copyOf(cited);
    }

    private static boolean sameLines(Optional<ReviewAnchor> first, Optional<ReviewAnchor> second)
    {
        if (first.isEmpty() || second.isEmpty()) {
            return first.isEmpty() && second.isEmpty();
        }
        ReviewAnchor left = first.orElseThrow();
        ReviewAnchor right = second.orElseThrow();
        return left.path().equals(right.path()) && left.side().equals(right.side()) && left.startLine() == right.startLine() && left.endLine() == right.endLine();
    }

    /** Answers in the discussion the user opened; its target is checked before a repeated call is answered, since one key can come back in another discussion. */
    JsonNode reply(ReviewToolCall call)
    {
        discussionTarget(call, text(call.arguments(), "target", 200));
        return writes.once(this::storeReply).apply(call);
    }

    private JsonNode storeReply(ReviewToolCall call, Operation operation)
    {
        String target = text(call.arguments(), "target", 200);
        String body = text(call.arguments(), "body", MAX_TEXT);
        // The whole review is one thread; it has no revisions of its own.
        Optional<ReviewFinding> finding = target.equalsIgnoreCase("summary") ? Optional.empty()
                : Optional.of(store.listFindings(call.review().id()).stream().filter(candidate -> candidate.id().equals(target)).findFirst()
                        .orElseThrow(() -> new ReviewInvalidRequestException("target: unknown finding " + target + "; use \"summary\" or a findingId")));
        ReviewMessage message = new ReviewMessage(
                UUID.randomUUID().toString(),
                call.review().id(),
                finding.map(ReviewFinding::id),
                ReviewMessage.Author.AGENT,
                body,
                finding.map(ReviewFinding::revision).orElse(1),
                call.run().id(),
                Optional.empty(),
                Optional.empty(),
                0,
                clock.instant(), Optional.empty());
        ObjectNode result = objectMapper.createObjectNode().put("messageId", message.id()).put("status", "accepted");
        store.insertMessage(message, operation.recordedOn(call.run(), result, clock.instant()));
        return result;
    }

    JsonNode withdraw(ReviewToolCall call, Operation operation)
    {
        writable(call);
        ObjectNode arguments = call.arguments();
        String findingId = text(arguments, "findingId", 100);
        discussionTarget(call, findingId);
        if (call.run().active()) {
            assigned(call, VALIDATE);
        }
        ReviewFinding finding = asRead(call, findingId, store.listFindings(call.review().id()), "expectedRevision: required");
        String explanation = text(arguments, "explanation", 2000);
        List<String> refs = call.run().active() || arguments.has("evidenceRefs") ? evidenceRefs(call, arguments, "evidenceRefs", MAX_EVIDENCE) : ImmutableList.of();
        if (call.run().active() && refs.isEmpty()) {
            throw new ReviewInvalidRequestException("evidenceRefs: cite current evidence for withdrawing the finding");
        }
        Instant now = clock.instant();
        // A user's local resolution stands; the withdrawal then lives in the discussion, not the state.
        ReviewFinding updated = finding.state() == ReviewFinding.State.OPEN ? finding.withState(ReviewFinding.State.WITHDRAWN, Optional.of(explanation), now) : finding;
        ReviewMessage message = new ReviewMessage(UUID.randomUUID().toString(), call.review().id(), Optional.of(finding.id()), ReviewMessage.Author.AGENT,
                "Withdrawn: " + explanation + (refs.isEmpty() ? "" : "\n\nEvidence: " + String.join(", ", refs)),
                finding.revision(), call.run().id(), Optional.empty(), Optional.empty(), 0, now, Optional.empty());
        ObjectNode result = objectMapper.createObjectNode().put("findingId", finding.id()).put("state", updated.state().name()).put("status", "accepted");
        store.withdrawFinding(updated, message, operation.recordedOn(call.run(), result, now));
        return result;
    }
}
