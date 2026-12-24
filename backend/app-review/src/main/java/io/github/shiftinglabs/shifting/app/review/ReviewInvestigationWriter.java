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
import io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.Operation;
import io.github.shiftinglabs.shifting.core.domain.DiffFile;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.review.LocalRun;
import io.github.shiftinglabs.shifting.core.review.LocalRunStore;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidate;
import io.github.shiftinglabs.shifting.core.review.ReviewEvidence;
import io.github.shiftinglabs.shifting.core.review.ReviewEvidenceAnswer;
import io.github.shiftinglabs.shifting.core.review.ReviewInvalidRequestException;
import io.github.shiftinglabs.shifting.core.review.ReviewInvestigation;
import io.github.shiftinglabs.shifting.core.review.ReviewPerspectiveAssessment;
import io.github.shiftinglabs.shifting.core.review.ReviewRun;
import io.github.shiftinglabs.shifting.core.review.ReviewStep;
import io.github.shiftinglabs.shifting.core.review.ReviewTestCheck;
import io.github.shiftinglabs.shifting.core.review.ReviewVerification;

import java.time.Clock;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.review.ReviewContextReader.COMMAND_EVIDENCE_REF;
import static io.github.shiftinglabs.shifting.app.review.ReviewContextReader.COMMAND_EVIDENCE_SOURCE;
import static io.github.shiftinglabs.shifting.app.review.ReviewContextReader.FROZEN_SOURCE_PROVENANCE;
import static io.github.shiftinglabs.shifting.app.review.ReviewContextReader.bounded;
import static io.github.shiftinglabs.shifting.app.review.ReviewContextReader.discoveryDraft;
import static io.github.shiftinglabs.shifting.app.review.ReviewContextReader.lastValidation;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.array;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.choice;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.integer;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.optionalText;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.strings;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.text;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_EVIDENCE;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_EVIDENCE_REF;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_TEXT;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.assigned;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.evidenceRefs;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.perspective;
import static io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation.Outcome.NEEDS_EVIDENCE;
import static io.github.shiftinglabs.shifting.core.review.ReviewStep.Kind.COLLECT_EVIDENCE;
import static io.github.shiftinglabs.shifting.core.review.ReviewStep.Kind.INVESTIGATE;
import static java.util.Objects.requireNonNull;

/** Records what an investigation finds: checkpoints of its discovery as it goes, then the sealed investigation that a separate turn validates. */
final class ReviewInvestigationWriter
{
    private static final int MAX_LOCAL_RUNS = 200;

    private final AgentReviewStore store;
    private final ReviewToolWrites writes;
    private final ReviewContextReader context;
    private final LocalRunStore localRuns;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    ReviewInvestigationWriter(AgentReviewStore store, ReviewToolWrites writes, ReviewContextReader context, LocalRunStore localRuns, ObjectMapper objectMapper, Clock clock)
    {
        this.store = requireNonNull(store, "store is null");
        this.writes = requireNonNull(writes, "writes is null");
        this.context = requireNonNull(context, "context is null");
        this.localRuns = requireNonNull(localRuns, "localRuns is null");
        this.objectMapper = requireNonNull(objectMapper, "objectMapper is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /** Adds the change map, the hypotheses and the perspective assessments of one checkpoint to the draft. */
    JsonNode recordDiscovery(ReviewToolCall call, Operation operation)
    {
        assigned(call, INVESTIGATE, COLLECT_EVIDENCE);
        ReviewInvestigation draft = discoveryDraft(call);
        if (!array(call.arguments(), "candidates", writes.candidateLimit(call.run())).isEmpty() || !array(call.arguments(), "perspectives", 3).isEmpty()) {
            requireChangeMap(call, draft.changeMap(), draft.contextEvidenceRefs());
        }
        boolean updateMap = call.arguments().has("changeMap");
        if (updateMap != call.arguments().has("contextEvidenceRefs")) {
            throw new ReviewInvalidRequestException("changeMap: supply changeMap and contextEvidenceRefs together, or omit both to retain the saved map");
        }
        String changeMap = updateMap ? text(call.arguments(), "changeMap", MAX_TEXT) : draft.changeMap();
        List<String> contextRefs = updateMap ? evidenceRefs(call, call.arguments(), "contextEvidenceRefs", 80) : draft.contextEvidenceRefs();
        requireChangeMap(call, changeMap, contextRefs);
        List<ReviewCandidate> added = writes.candidates(call, "candidates", draft.candidates());
        List<ReviewPerspectiveAssessment> assessed = assessments(call);
        if (!updateMap && added.isEmpty() && assessed.isEmpty()) {
            throw new ReviewInvalidRequestException("discovery: record a change map, candidates, or perspective assessments");
        }
        Set<ReviewPerspectiveAssessment.Perspective> replaced = assessed.stream().map(ReviewPerspectiveAssessment::perspective).collect(toImmutableSet());
        List<ReviewPerspectiveAssessment> perspectives = ImmutableList.<ReviewPerspectiveAssessment>builder()
                .addAll(draft.perspectives().stream().filter(value -> !replaced.contains(value.perspective())).iterator()).addAll(assessed).build();
        List<ReviewCandidate> candidates = ImmutableList.<ReviewCandidate>builder().addAll(draft.candidates()).addAll(added).build();
        ReviewInvestigation updated = new ReviewInvestigation(changeMap, draft.reviewedFiles(), contextRefs, candidates,
                draft.validations(), draft.answers(), draft.verification(), perspectives, draft.testCheck());
        ObjectNode result = objectMapper.createObjectNode().put("status", "accepted").put("candidateCount", candidates.size());
        result.set("recordedCandidates", objectMapper.valueToTree(added));
        store.updateRun(operation.recordedOn(call.run().withInvestigation(updated, clock.instant()), result, clock.instant()));
        return result;
    }

    private static List<ReviewPerspectiveAssessment> assessments(ReviewToolCall call)
    {
        List<ReviewPerspectiveAssessment> assessments = new ArrayList<>();
        Set<ReviewPerspectiveAssessment.Perspective> assessed = new HashSet<>();
        for (JsonNode item : array(call.arguments(), "perspectives", 3)) {
            ReviewPerspectiveAssessment.Perspective perspective = perspective(item);
            if (!assessed.add(perspective)) {
                throw new ReviewInvalidRequestException("perspectives: assess each perspective at most once per checkpoint");
            }
            ReviewPerspectiveAssessment.Status status = choice(item, "status", ReviewPerspectiveAssessment.Status.class, "CHECKED, NOT_APPLICABLE, or BLOCKED");
            List<String> responsibilities = strings(item, "responsibilities", 30, 1000);
            List<String> paths = strings(item, "paths", 100, 1000);
            List<String> refs = evidenceRefs(call, item, "evidenceRefs", 80);
            if (responsibilities.isEmpty() || (status != ReviewPerspectiveAssessment.Status.BLOCKED && refs.isEmpty())) {
                throw new ReviewInvalidRequestException("perspectives: name assessed responsibilities and cite evidence, or explain a BLOCKED assessment");
            }
            assessments.add(new ReviewPerspectiveAssessment(perspective, text(item, "question", 2000), responsibilities,
                    paths, refs, status, text(item, "explanation", 2000)));
        }
        return assessments;
    }

    /** Seals the investigation, once it accounts for every perspective, carried finding, requested check and changed test. */
    JsonNode saveInvestigation(ReviewToolCall call, Operation operation)
    {
        ReviewStep step = assigned(call, INVESTIGATE, COLLECT_EVIDENCE);
        List<String> files = reviewedFiles(call);
        int maxCandidates = writes.candidateLimit(call.run());
        if (call.arguments().has("candidates")) {
            throw new ReviewInvalidRequestException("candidates: append hypotheses with review_record_discovery before sealing");
        }
        if (call.arguments().has("changeMap") || call.arguments().has("contextEvidenceRefs")) {
            throw new ReviewInvalidRequestException("changeMap: record the map and its evidence with review_record_discovery before sealing");
        }
        ReviewInvestigation draft = discoveryDraft(call);
        requireChangeMap(call, draft.changeMap(), draft.contextEvidenceRefs());
        if (draft.perspectives().size() != ReviewPerspectiveAssessment.Perspective.values().length) {
            throw new ReviewInvalidRequestException("perspectives: record BEHAVIOR, INTERACTIONS, and DESIGN assessments before sealing");
        }
        List<ReviewCandidate> candidates = draft.candidates();
        if (!ReviewValidationPolicy.carriesOpenFindings(call.run(), candidates, store.listFindings(call.review().id()))) {
            throw new ReviewInvalidRequestException("candidates: record a carriedFindingId hypothesis for every open finding from an earlier run");
        }
        List<ReviewEvidenceAnswer> answers = answers(call, step, maxCandidates);
        Optional<ReviewVerification> verification = call.arguments().has("verification") ? Optional.of(verification(call))
                : call.run().investigation().flatMap(ReviewInvestigation::verification);
        Optional<ReviewTestCheck> testCheck = call.arguments().has("testCheck") ? Optional.of(testCheck(call, candidates)) : draft.testCheck();
        if (testCheck.isEmpty() && context.testCheckRequired(call)) {
            throw new ReviewInvalidRequestException("testCheck: this change touches tests and other code. Run the test check from the review rules and report it, "
                    + "or report NOT_APPLICABLE or BLOCKED with the concrete reason");
        }
        ReviewInvestigation investigation = new ReviewInvestigation(draft.changeMap(), files, draft.contextEvidenceRefs(), candidates,
                ImmutableList.of(), answers, verification, draft.perspectives(), testCheck);
        ObjectNode result = objectMapper.createObjectNode().put("status", "accepted").put("candidates", candidates.size()).put("investigationStep", step.number())
                .put("next", "End this investigation turn; Shifting will start a separate validation turn");
        ReviewRun updated = call.run().withInvestigation(investigation, clock.instant()).replaceCurrentStep(step.withInvestigation(investigation), clock.instant());
        store.updateRun(operation.recordedOn(updated, result, clock.instant()));
        return result;
    }

    private List<String> reviewedFiles(ReviewToolCall call)
    {
        List<String> files = strings(call.arguments(), "reviewedFiles", 1000, 1000);
        Set<String> allowed = new HashSet<>(context.requiredFiles(call));
        call.run().diff().forEach(file -> allowed.add(file.filename()));
        if (files.stream().distinct().count() != files.size() || !allowed.containsAll(files)) {
            throw new ReviewInvalidRequestException("reviewedFiles: use distinct paths from this run's frozen diff or requiredReviewFiles");
        }
        return files;
    }

    /** What each check that the last validation asked for came to, one answer for every request. */
    private static List<ReviewEvidenceAnswer> answers(ReviewToolCall call, ReviewStep step, int maximum)
    {
        Set<Integer> requested = step.kind() != COLLECT_EVIDENCE ? ImmutableSet.of()
                : lastValidation(call.run()).orElseThrow().candidates().stream().filter(value -> value.outcome() == NEEDS_EVIDENCE)
                        .map(value -> value.candidate()).collect(toImmutableSet());
        List<ReviewEvidenceAnswer> answers = new ArrayList<>();
        Set<Integer> answered = new HashSet<>();
        for (JsonNode item : array(call.arguments(), "answers", maximum)) {
            int candidate = integer(item, "candidate").orElseThrow(() -> new ReviewInvalidRequestException("candidate: required positive number"));
            if (!requested.contains(candidate) || !answered.add(candidate)) {
                throw new ReviewInvalidRequestException("answers: answer each requested candidate once; use the numbers from assignment context");
            }
            List<String> refs = evidenceRefs(call, item, "evidenceRefs", MAX_EVIDENCE);
            Optional<String> limitation = optionalText(item, "limitation", 2000);
            if (refs.isEmpty() && limitation.isEmpty()) {
                throw new ReviewInvalidRequestException("answers: cite the result of the check or explain why evidence is unavailable in limitation");
            }
            answers.add(new ReviewEvidenceAnswer(candidate, text(item, "attempted", 2000), refs, limitation));
        }
        if (!answered.equals(requested)) {
            throw new ReviewInvalidRequestException("answers: account for every requested check, including unavailable evidence");
        }
        return answers;
    }

    private static ReviewVerification verification(ReviewToolCall call)
    {
        JsonNode value = call.arguments().path("verification");
        if (!value.isObject()) {
            throw new ReviewInvalidRequestException("verification: expected a recipe and captured command evidence refs");
        }
        List<String> commandRefs = evidenceRefs(call, value, "commandEvidenceRefs", 10);
        if (commandRefs.isEmpty() || commandRefs.stream().anyMatch(ref -> !call.run().evidence().get(ref).source().startsWith(COMMAND_EVIDENCE_SOURCE))) {
            throw new ReviewInvalidRequestException("commandEvidenceRefs: cite commands actually executed in this run");
        }
        return new ReviewVerification(text(value, "recipe", 4000), commandRefs);
    }

    /** What the reviewer learned from running the change's tests again with the change undone. */
    private ReviewTestCheck testCheck(ReviewToolCall call, List<ReviewCandidate> candidates)
    {
        JsonNode value = call.arguments().path("testCheck");
        if (!value.isObject()) {
            throw new ReviewInvalidRequestException("testCheck: expected an outcome and its explanation");
        }
        ReviewTestCheck.Outcome outcome = choice(value, "outcome", ReviewTestCheck.Outcome.class, "PROTECTS, DOES_NOT_PROTECT, NOT_APPLICABLE, or BLOCKED");
        Optional<String> head = commandRef(call, value, "headEvidenceRef");
        Optional<String> undone = commandRef(call, value, "undoneEvidenceRef");
        Optional<Integer> candidate = integer(value, "candidate");
        if (outcome.ran() && (head.isEmpty() || undone.isEmpty() || head.equals(undone))) {
            throw new ReviewInvalidRequestException("testCheck: " + outcome + " cites two captured runs of the same tests, "
                    + "headEvidenceRef on the unmodified head and undoneEvidenceRef with the change undone");
        }
        if ((outcome == ReviewTestCheck.Outcome.DOES_NOT_PROTECT) != candidate.isPresent() || candidate.filter(number -> number > candidates.size()).isPresent()) {
            throw new ReviewInvalidRequestException("candidate: only DOES_NOT_PROTECT names one. Record the hypothesis about the tests that still pass "
                    + "with review_record_discovery, then pass its number");
        }
        if (outcome.ran() && call.review().sourceTaskId().isPresent()) {
            throw new ReviewInvalidRequestException("testCheck: do not undo developer changes in the shared checkout; report BLOCKED with that reason");
        }
        if (outcome.ran()) {
            requireTestCheckRuns(call, head.orElseThrow(), undone.orElseThrow());
        }
        return new ReviewTestCheck(outcome, text(value, "explanation", 2000), head, undone, candidate);
    }

    private static Optional<String> commandRef(ReviewToolCall call, JsonNode value, String field)
    {
        Optional<String> ref = optionalText(value, field, MAX_EVIDENCE_REF);
        if (ref.isPresent()) {
            ReviewEvidence evidence = call.run().evidence().get(ref.orElseThrow());
            if (evidence == null || !evidence.source().startsWith(COMMAND_EVIDENCE_SOURCE)) {
                throw new ReviewInvalidRequestException(field + ": cite a command run in this review run, from review_get_context kind command_output");
            }
        }
        return ref;
    }

    /**
     * Compares the two cited runs with the working copy Shifting recorded when each Maven command started: the first ran the
     * reviewed head with the change's code unmodified, and the second ran with some file of the change altered. Test names
     * are guessed from paths, so only the first comparison leaves them out. A command with no such record is accepted.
     */
    private void requireTestCheckRuns(ReviewToolCall call, String headRef, String undoneRef)
    {
        String headSha = call.run().sourceRevision();
        Set<String> changed = call.run().diff().stream().map(DiffFile::filename).collect(toImmutableSet());
        List<LocalRun> mirrored = localRuns.listByTask(call.review().taskId(), MAX_LOCAL_RUNS);
        started(mirrored, headRef).ifPresent(run -> {
            List<String> local = run.localPaths().stream().filter(path -> changed.contains(path) && !ReviewTestPaths.test(path)).collect(toImmutableList());
            if (!run.sourceHeadSha().orElseThrow().equals(headSha) || !local.isEmpty()) {
                throw new ReviewInvalidRequestException("headEvidenceRef: that run did not test the reviewed head"
                        + (local.isEmpty() ? "" : ", because it started with local changes to " + bounded(String.join(", ", local), 500))
                        + ". Restore the files, confirm that git status is clean, and run the tests again");
            }
        });
        started(mirrored, undoneRef).ifPresent(run -> {
            if (run.sourceHeadSha().orElseThrow().equals(headSha) && run.localPaths().stream().noneMatch(changed::contains)) {
                throw new ReviewInvalidRequestException("undoneEvidenceRef: that run started with no local change to any file of this change, "
                        + "so nothing was undone. Undo the behavior the tests should protect and run them again");
            }
        });
    }

    /** The record mirrored for a cited command, when Shifting saw that command start. */
    private static Optional<LocalRun> started(List<LocalRun> mirrored, String ref)
    {
        Optional<String> eventId = Optional.of(ref).filter(value -> value.startsWith(COMMAND_EVIDENCE_REF)).map(value -> value.substring(COMMAND_EVIDENCE_REF.length()));
        return mirrored.stream().filter(run -> eventId.isPresent() && run.agentEventId().equals(eventId) && run.sourceHeadSha().isPresent()).findFirst();
    }

    private static void requireChangeMap(ReviewToolCall call, String changeMap, List<String> refs)
    {
        if (changeMap.isBlank()) {
            throw new ReviewInvalidRequestException("changeMap: save a source-backed map-only checkpoint before recording candidates or perspective assessments");
        }
        for (String ref : refs) {
            ReviewEvidence evidence = call.run().evidence().get(ref);
            if (evidence != null && evidence.provenance().startsWith(FROZEN_SOURCE_PROVENANCE)) {
                return;
            }
        }
        throw new ReviewInvalidRequestException("contextEvidenceRefs: cite review_get_context kind source from this run; metadata or discussion alone is insufficient");
    }
}
