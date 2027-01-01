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
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import com.google.common.collect.SetMultimap;
import io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.Operation;
import io.github.shiftinglabs.shifting.app.review.ReviewValidationPolicy.Reader;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.review.ReviewAside;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidate;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidateCheck;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation.Reason;
import io.github.shiftinglabs.shifting.core.review.ReviewConflictException;
import io.github.shiftinglabs.shifting.core.review.ReviewCoverage;
import io.github.shiftinglabs.shifting.core.review.ReviewEvidenceRequest;
import io.github.shiftinglabs.shifting.core.review.ReviewFinding;
import io.github.shiftinglabs.shifting.core.review.ReviewInvalidRequestException;
import io.github.shiftinglabs.shifting.core.review.ReviewInvestigation;
import io.github.shiftinglabs.shifting.core.review.ReviewPerspectiveAssessment.Perspective;
import io.github.shiftinglabs.shifting.core.review.ReviewReadiness;
import io.github.shiftinglabs.shifting.core.review.ReviewRun;
import io.github.shiftinglabs.shifting.core.review.ReviewStep;
import io.github.shiftinglabs.shifting.core.review.ReviewThreadVerdict;
import io.github.shiftinglabs.shifting.core.review.ReviewValidation;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Clock;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.review.ReviewContextReader.COMMAND_EVIDENCE_SOURCE;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.array;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.choice;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.integer;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.optionalText;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.strings;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolArguments.text;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_EVIDENCE;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_READINESS_REASON;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_SELECTED_QUESTIONS;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.MAX_VERDICT_EXPLANATION;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolDefinitions.REJECTION_REASONS;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.evidenceRefs;
import static io.github.shiftinglabs.shifting.app.review.ReviewToolWrites.writable;
import static io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation.Outcome.NEEDS_EVIDENCE;
import static io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation.Outcome.REJECTED;
import static io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation.Outcome.SUPPORTED;
import static io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation.Outcome.UNRESOLVED;
import static io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation.Reason.REPEAT;
import static io.github.shiftinglabs.shifting.core.review.ReviewStep.Kind.VALIDATE;
import static java.util.Objects.requireNonNull;

/** Ends the assigned review turn with its report: what was covered and, after a validation, the verdict on every candidate. */
final class ReviewReportWriter
{
    /** What a point about no line is about. Leaving the lines out of any other point is no way around the readers' votes. */
    private static final Pattern NO_LINE = Pattern.compile("\\b(?:commits?|description|release notes?|changelog)\\b", Pattern.CASE_INSENSITIVE);

    private static final Logger log = LoggerFactory.getLogger(ReviewReportWriter.class);

    private final AgentReviewStore store;
    private final ReviewToolWrites writes;
    private final ReviewContextReader context;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    ReviewReportWriter(AgentReviewStore store, ReviewToolWrites writes, ReviewContextReader context, ObjectMapper objectMapper, Clock clock)
    {
        this.store = requireNonNull(store, "store is null");
        this.writes = requireNonNull(writes, "writes is null");
        this.context = requireNonNull(context, "context is null");
        this.objectMapper = requireNonNull(objectMapper, "objectMapper is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /**
     * What a validation reports on.
     *
     * @param candidateCount the candidates it owes a verdict: those of the investigation and those it adds
     * @param complete whether it says that nothing was left out
     */
    private record Report(ReviewToolCall call, ReviewInvestigation investigation, int candidateCount, boolean complete) {}

    JsonNode finish(ReviewToolCall call, Operation operation)
    {
        writable(call);
        boolean complete = complete(call);
        List<String> omissions = omissions(call, complete);
        ReviewStep step = call.step().filter(value -> call.run().active())
                .orElseThrow(() -> new ReviewInvalidRequestException("validation: only the assigned review turn can report completion"));
        List<String> warnings = call.arguments().has("warnings") ? warnings(call, call.arguments()) : ImmutableList.of();
        ReviewCoverage coverage = new ReviewCoverage(complete, omissions, warnings, clock.instant());
        ObjectNode result = objectMapper.createObjectNode().put("status", "accepted").put("next", "End this turn; Shifting decides the next assignment");
        if (step.kind() == VALIDATE) {
            finishValidation(call, operation, step, coverage, result);
            return result;
        }
        // An inaccessible initial scope can stop without inventing an investigation or a validation result.
        if (complete || !array(call.arguments(), "validations", writes.candidateLimit(call.run())).isEmpty()) {
            throw new ReviewInvalidRequestException("validation: finish investigation before submitting a validated report");
        }
        store.updateRun(operation.recordedOn(call.run().withCoverage(coverage, clock.instant()), result, clock.instant()));
        return result;
    }

    private static boolean complete(ReviewToolCall call)
    {
        JsonNode complete = call.arguments().get("complete");
        if (complete == null || !complete.isBoolean()) {
            throw new ReviewInvalidRequestException("complete: required boolean");
        }
        return complete.asBoolean();
    }

    private static List<String> omissions(ReviewToolCall call, boolean complete)
    {
        List<String> omissions = strings(call.arguments(), "omissions", 50, 500);
        if (complete && !omissions.isEmpty()) {
            throw new ReviewInvalidRequestException("complete: a complete review cannot list omissions");
        }
        if (!complete && omissions.isEmpty()) {
            throw new ReviewInvalidRequestException("omissions: explain unreviewed scope or candidates awaiting evidence; an UNRESOLVED conclusion names its own limit, "
                    + "and unavailable checks alone belong in warnings");
        }
        return omissions;
    }

    /** Stores the verdicts on the sealed investigation; the run is covered once none of them asks for more evidence. */
    private void finishValidation(ReviewToolCall call, Operation operation, ReviewStep step, ReviewCoverage coverage, ObjectNode result)
    {
        ObjectNode arguments = call.arguments();
        int investigationStep = integer(arguments, "investigationStep")
                .orElseThrow(() -> new ReviewInvalidRequestException("investigationStep: required from assignment context"));
        ReviewStep sealed = call.run().latestSealedInvestigation().orElseThrow();
        if (investigationStep != sealed.number()) {
            throw new ReviewConflictException("investigationStep: the report must validate investigation " + sealed.number());
        }
        ReviewInvestigation investigation = sealed.investigation().orElseThrow();
        List<ReviewCandidate> newCandidates = arguments.has("newCandidates") ? writes.candidates(call, "newCandidates", investigation.candidates()) : ImmutableList.of();
        Report report = new Report(call, investigation, investigation.candidates().size() + newCandidates.size(), coverage.complete());
        List<ReviewCandidateValidation> validations = validations(report);
        List<String> selected = selected(call, validations);
        requirePointsKept(investigation.candidates(), call.run().checks(), validations, selected.size() == ReviewValidation.MAX_SELECTED);
        String selectionExplanation = text(arguments, "selectionExplanation", 2000);
        ThreadVerdicts judged = threadVerdicts(call, coverage.complete());
        if (coverage.complete()) {
            requireAllCovered(report, validations);
        }
        ReviewValidation validation = new ReviewValidation(investigationStep, validations, coverage, newCandidates, selected, selectionExplanation, judged.verdicts(),
                readiness(arguments));
        ReviewRun run = call.run().withInvestigation(investigation.withValidations(validations), clock.instant())
                .replaceCurrentStep(step.withValidation(validation), clock.instant());
        if (validations.stream().noneMatch(value -> value.outcome() == NEEDS_EVIDENCE)) {
            run = run.withCoverage(coverage, clock.instant());
        }
        store.updateRun(operation.recordedOn(run, result, clock.instant()));
        answerPostedFindings(call, judged);
    }

    private List<ReviewCandidateValidation> validations(Report report)
    {
        int maximum = writes.candidateLimit(report.call().run());
        if (report.candidateCount() > maximum) {
            throw new ReviewInvalidRequestException("newCandidates: at most " + maximum + " total candidates, including capacity for carried findings");
        }
        List<ReviewCandidateValidation> validations = new ArrayList<>();
        Set<Integer> candidates = new HashSet<>();
        for (JsonNode item : array(report.call().arguments(), "validations", maximum)) {
            int candidate = integer(item, "candidate").orElseThrow(() -> new ReviewInvalidRequestException("candidate: required positive number"));
            if (candidate > report.candidateCount() || !candidates.add(candidate)) {
                throw new ReviewInvalidRequestException("validations: include each investigation candidate once, using its one-based number");
            }
            validations.add(validation(report, item, candidate));
        }
        if (validations.size() != report.candidateCount()) {
            throw new ReviewInvalidRequestException("validations: assess every candidate, including rejected and unresolved hypotheses; this report holds "
                    + report.candidateCount() + ", listed across the pages of review_get_context kind investigation");
        }
        return validations;
    }

    private ReviewCandidateValidation validation(Report report, JsonNode item, int candidate)
    {
        ReviewToolCall call = report.call();
        ReviewCandidateValidation.Outcome outcome = outcome(report, item, candidate);
        List<String> refs = evidenceRefs(call, item, "evidenceRefs", MAX_EVIDENCE);
        if (outcome != UNRESOLVED && refs.isEmpty()) {
            throw new ReviewInvalidRequestException("evidenceRefs: cite the evidence supporting the verdict or identifying the remaining gap");
        }
        Optional<String> findingId = optionalText(item, "findingId", 100);
        Optional<Integer> findingRevision = integer(item, "findingRevision");
        if ((outcome == SUPPORTED) != findingId.isPresent() || (outcome == SUPPORTED) != findingRevision.isPresent()) {
            throw new ReviewInvalidRequestException("findingId: only SUPPORTED requires both findingId and findingRevision");
        }
        if (outcome == SUPPORTED && ReviewValidationPolicy.changesCarriedFinding(report.investigation(), candidate, findingId)) {
            throw new ReviewInvalidRequestException("findingId: a carried hypothesis must assess its original finding");
        }
        findingId.ifPresent(id -> requireSupported(call, id, findingRevision, refs));
        Optional<ReviewEvidenceRequest> request = request(item, outcome);
        if (report.complete() && outcome == NEEDS_EVIDENCE) {
            throw new ReviewInvalidRequestException("complete: candidates awaiting evidence require complete=false and explicit omissions");
        }
        Optional<Reason> reason = outcome == REJECTED ? Optional.of(choice(item, "reason", Reason.class, String.join(", ", REJECTION_REASONS))) : Optional.empty();
        Optional<Integer> sameAs = reason.filter(REPEAT::equals).map(_ -> integer(item, "sameAs").filter(number -> number <= report.candidateCount())
                .orElseThrow(() -> new ReviewInvalidRequestException("sameAs: a REPEAT names the candidate that says the same")));
        Optional<ReviewAside> aside = item.hasNonNull("aside") ? Optional.of(aside(call, item.path("aside"), reason)) : Optional.empty();
        return new ReviewCandidateValidation(candidate, outcome, text(item, "conclusion", 2000), refs,
                text(item, "counterevidence", 2000), findingId, findingRevision, request, reason, sameAs, aside);
    }

    /** The verdict on one candidate, within the evidence rounds the run has left. */
    private static ReviewCandidateValidation.Outcome outcome(Report report, JsonNode item, int candidate)
    {
        ReviewRun run = report.call().run();
        boolean evidenceRoundRemains = ReviewValidationPolicy.evidenceRoundsRemaining(run) > 0;
        ReviewCandidateValidation.Outcome outcome = choice(item, "outcome", ReviewCandidateValidation.Outcome.class, "SUPPORTED, REJECTED, NEEDS_EVIDENCE, or UNRESOLVED");
        if (ReviewValidationPolicy.settlesNewCandidate(run, report.investigation(), candidate, outcome)) {
            throw new ReviewInvalidRequestException(evidenceRoundRemains ? "newCandidates: new hypotheses require NEEDS_EVIDENCE so Shifting can assign investigation"
                    : "newCandidates: no evidence round remains, so a new hypothesis is UNRESOLVED, its conclusion naming what could not be checked");
        }
        if (outcome == NEEDS_EVIDENCE && !evidenceRoundRemains) {
            throw new ReviewInvalidRequestException("outcome: no evidence round remains; assess a candidate the evidence at hand cannot settle as UNRESOLVED, "
                    + "its conclusion naming what could not be checked and why");
        }
        return outcome;
    }

    private void requireSupported(ReviewToolCall call, String findingId, Optional<Integer> revision, List<String> refs)
    {
        Optional<ReviewFinding> finding = store.findFinding(findingId);
        ReviewValidationPolicy.findingProblem(call.run(), finding, revision, refs).ifPresent(problem -> {
            throw switch (problem) {
                case MISSING_OR_FOREIGN -> new ReviewInvalidRequestException("findingId: must belong to this review");
                case NOT_CURRENT -> new ReviewInvalidRequestException("findingId: supported findings must be current and not withdrawn");
                case CHANGED_REVISION -> new ReviewConflictException("findingRevision: reassess the current finding revision " + finding.orElseThrow().revision());
                case MISSING_EVIDENCE -> new ReviewInvalidRequestException("evidenceRefs: assess all evidence cited by the supported finding");
            };
        });
    }

    private static Optional<ReviewEvidenceRequest> request(JsonNode item, ReviewCandidateValidation.Outcome outcome)
    {
        if (outcome == NEEDS_EVIDENCE) {
            JsonNode value = item.path("request");
            return Optional.of(new ReviewEvidenceRequest(text(value, "question", 2000), text(value, "check", 2000), text(value, "resolvesWhen", 2000)));
        }
        if (item.hasNonNull("request")) {
            throw new ReviewInvalidRequestException("request: only NEEDS_EVIDENCE may request another check");
        }
        return Optional.empty();
    }

    private static ReviewAside aside(ReviewToolCall call, JsonNode value, Optional<Reason> reason)
    {
        if (reason.filter(Reason::holds).isEmpty()) {
            throw new ReviewInvalidRequestException("aside: only a REJECTED candidate whose reason says that the claim holds is set aside");
        }
        return ReviewToolWrites.aside(call.run(), value);
    }

    /** The findings the report puts in front of the user first. */
    private List<String> selected(ReviewToolCall call, List<ReviewCandidateValidation> validations)
    {
        List<String> selected = strings(call.arguments(), "selectedFindingIds", ReviewValidation.MAX_SELECTED, 100);
        if (selected.stream().distinct().count() != selected.size()) {
            throw new ReviewInvalidRequestException("selectedFindingIds: select each finding once");
        }
        int questions = 0;
        for (String id : selected) {
            ReviewFinding finding = store.findFinding(id).filter(value -> value.reviewId().equals(call.review().id()))
                    .orElseThrow(() -> new ReviewInvalidRequestException("selectedFindingIds: unknown finding"));
            if (!ReviewValidationPolicy.supportedSelection(call.run(), finding, validations)) {
                throw new ReviewInvalidRequestException("selectedFindingIds: select only current-run automatic findings supported at their current revision");
            }
            // The title is all that marks a finding as a question.
            questions += finding.title().strip().regionMatches(true, 0, "Question:", 0, 9) ? 1 : 0;
        }
        if (questions > MAX_SELECTED_QUESTIONS) {
            throw new ReviewInvalidRequestException("selectedFindingIds: at most " + MAX_SELECTED_QUESTIONS + " selected findings may be questions, and " + questions
                    + " are. Revise a question that shows a consequence into a defect or a suggestion that says what should change, "
                    + "or leave it unselected; it stays supported");
        }
        return selected;
    }

    /** What a report must have looked at to call itself complete. */
    private void requireAllCovered(Report report, List<ReviewCandidateValidation> validations)
    {
        ReviewToolCall call = report.call();
        List<ReviewFinding> findings = store.listFindings(call.review().id());
        if (!ReviewValidationPolicy.carriesOpenFindings(call.run(), report.investigation().candidates(), findings)) {
            throw new ReviewInvalidRequestException("validations: an open carried finding needs a structured hypothesis; request its investigation");
        }
        if (!report.investigation().completePerspectives()) {
            throw new ReviewInvalidRequestException("perspectives: complete review requires all perspectives without blocked assessments");
        }
        if (!report.investigation().reviewedFiles().containsAll(context.requiredFiles(call))) {
            throw new ReviewInvalidRequestException("reviewedFiles: account for every required changed file or finish with complete=false and omissions");
        }
        Set<String> supported = validations.stream().flatMap(validation -> validation.findingId().stream()).collect(toImmutableSet());
        if (!ReviewValidationPolicy.supportsOpenFindings(call.run(), supported, findings)) {
            throw new ReviewInvalidRequestException("validations: assess every open finding, including carried findings, as supported or withdraw it with current evidence");
        }
    }

    /**
     * Validation is the investigation's own session and undervalues what the others saw, and people have asked for faults it called too small or
     * out of reach. So on its own it drops a claim that holds only when nobody else raised it and it is about design. One that two readers said yes
     * to becomes a finding, or is set aside once the selection is full or when it is about no line, and every other one is set aside. All such claims
     * are named at once, since each refusal costs the agent a whole report.
     */
    private static void requirePointsKept(List<ReviewCandidate> candidates, List<ReviewCandidateCheck> checks, List<ReviewCandidateValidation> validations, boolean full)
    {
        Map<Integer, Integer> sameAs = validations.stream().filter(value -> value.sameAs().isPresent())
                .collect(toImmutableMap(ReviewCandidateValidation::candidate, value -> value.sameAs().orElseThrow()));
        if (sameAs.keySet().stream().anyMatch(candidate -> ReviewValidationPolicy.original(candidate, sameAs).isEmpty())) {
            throw new ReviewInvalidRequestException("sameAs: candidates that only repeat each other lose the claim; assess one of them on its own");
        }
        SetMultimap<Integer, Reader> readers = ReviewValidationPolicy.readers(candidates, checks, sameAs);
        Set<Integer> faults = candidates.stream().filter(candidate -> candidate.perspective() != Perspective.DESIGN)
                .map(candidate -> ReviewValidationPolicy.original(candidate.number(), sameAs).orElseThrow()).collect(toImmutableSet());
        List<String> outvoted = new ArrayList<>();
        List<String> unseen = new ArrayList<>();
        for (ReviewCandidateValidation validation : validations) {
            Set<Reader> raised = readers.get(validation.candidate());
            boolean ownDesign = raised.equals(ImmutableSet.of(Reader.INVESTIGATION)) && !faults.contains(validation.candidate());
            if (validation.reason().filter(Reason::holds).isEmpty() || ownDesign) {
                continue;
            }
            boolean aboutNoLine = validation.aside().filter(aside -> aside.anchor().isEmpty() && NO_LINE.matcher(aside.comment()).find()).isPresent();
            if (raised.size() > 1 && !full && !aboutNoLine) {
                outvoted.add(Integer.toString(validation.candidate()));
            }
            else if (validation.aside().isEmpty()) {
                unseen.add(Integer.toString(validation.candidate()));
            }
        }
        if (!outvoted.isEmpty() || !unseen.isEmpty()) {
            throw new ReviewInvalidRequestException("validations: these claims hold, so they are not dropped."
                    + (outvoted.isEmpty() ? "" : " Two readers said yes to candidates " + String.join(", ", outvoted)
                            + ": save each as a Low defect or a nit and report it SUPPORTED, or reject it as WRONG with what disproves it, "
                            + "or as MAY_BREAK with the case where its code is worse.")
                    + (unseen.isEmpty() ? "" : " The user has not seen candidates " + String.join(", ", unseen) + ": give each an aside with the comment it would be."));
        }
    }

    /** The schema asks for it; a report without one is still kept, and its merge verdict then cannot be Ready. */
    private static Optional<ReviewReadiness> readiness(JsonNode arguments)
    {
        JsonNode value = arguments.path("readiness");
        if (value.isMissingNode() || value.isNull()) {
            return Optional.empty();
        }
        return Optional.of(new ReviewReadiness(choice(value, "judgment", ReviewReadiness.Judgment.class, "READY or RISKY"), text(value, "reason", MAX_READINESS_REASON)));
    }

    /**
     * Keeps, on each finding whose posted text opened one of the judged threads, what this report concluded about that thread, so
     * later reviews learn whether authors act on such findings.
     */
    private void answerPostedFindings(ReviewToolCall call, ThreadVerdicts judged)
    {
        for (ReviewThreadVerdict verdict : judged.verdicts()) {
            Optional<ReviewFinding> posted = Optional.ofNullable(judged.findings().get(verdict.threadId())).flatMap(store::findFinding)
                    .filter(finding -> finding.reviewId().equals(call.review().id()) && !finding.threadVerdict().equals(Optional.of(verdict.verdict())));
            try {
                posted.ifPresent(finding -> store.updateFinding(finding.withThreadVerdict(verdict.verdict())));
            }
            catch (ReviewConflictException changed) {
                // The user changed the finding meanwhile. The report is already stored, and the next review judges the thread again.
                log.debug("Finding {} changed while its thread verdict was kept", posted.orElseThrow().id(), changed);
            }
        }
    }

    /**
     * @param findings the finding whose posted text opened a judged thread, by thread id
     */
    private record ThreadVerdicts(List<ReviewThreadVerdict> verdicts, Map<String, String> findings)
    {
        static final ThreadVerdicts NONE = new ThreadVerdicts(ImmutableList.of(), ImmutableMap.of());
    }

    /**
     * The verdicts this report gives on the threads the user started, each stored with its thread's place and opening words.
     * A complete review owes one for every thread Shifting lists; when the pull request cannot be read, none can be checked or kept.
     */
    private ThreadVerdicts threadVerdicts(ReviewToolCall call, boolean complete)
    {
        List<JsonNode> items = call.arguments().has("threadVerdicts") ? array(call.arguments(), "threadVerdicts", ReviewOwnThreads.MAX_THREADS) : ImmutableList.of();
        if (items.isEmpty() && !complete) {
            return ThreadVerdicts.NONE;
        }
        List<ReviewOwnThreads.Thread> threads;
        try {
            threads = context.ownThreads(call).map(ReviewContextReader.OwnThreads::listed).orElse(ImmutableList.of());
        }
        catch (RuntimeException unreadable) {
            if (items.isEmpty()) {
                return ThreadVerdicts.NONE;
            }
            throw new ReviewInvalidRequestException("threadVerdicts: the pull request's threads cannot be read now, so no verdict can be recorded; omit them");
        }
        Map<String, ReviewThreadVerdict> verdicts = new LinkedHashMap<>();
        for (JsonNode item : items) {
            String id = text(item, "threadId", 30);
            ReviewOwnThreads.Thread thread = threads.stream().filter(value -> value.id().equals(id)).findFirst()
                    .orElseThrow(() -> new ReviewInvalidRequestException("threadVerdicts: " + id
                            + " is not a thread the user started; use the ids from review_get_context kind own_threads"));
            ReviewThreadVerdict.Verdict verdict = choice(item, "verdict", ReviewThreadVerdict.Verdict.class, "ADDRESSED, PARTLY_ADDRESSED, NOT_ADDRESSED, or AWAITING_REPLY");
            List<String> refs = evidenceRefs(call, item, "evidenceRefs", MAX_EVIDENCE);
            if (refs.isEmpty()) {
                throw new ReviewInvalidRequestException("threadVerdicts: cite what was read for thread " + id
                        + ", such as its review_get_context kind thread ref and the current source");
            }
            if (verdicts.put(id, new ReviewThreadVerdict(id, verdict, text(item, "explanation", MAX_VERDICT_EXPLANATION), refs,
                    thread.path(), thread.line(), thread.opening(), thread.resolved())) != null) {
                throw new ReviewInvalidRequestException("threadVerdicts: give thread " + id + " one verdict");
            }
        }
        List<String> missing = threads.stream().map(ReviewOwnThreads.Thread::id).filter(id -> !verdicts.containsKey(id)).collect(toImmutableList());
        if (complete && !missing.isEmpty()) {
            throw new ReviewInvalidRequestException("threadVerdicts: a complete review gives a verdict for every thread the user started; missing "
                    + String.join(", ", missing) + ". Read review_get_context kind own_threads");
        }
        return new ThreadVerdicts(ImmutableList.copyOf(verdicts.values()), threads.stream().filter(thread -> thread.findingId().isPresent())
                .collect(toImmutableMap(ReviewOwnThreads.Thread::id, thread -> thread.findingId().orElseThrow())));
    }

    /** A warning reports a check that was run and stopped, so it cites the captured output of that command; the refs stay visible in its text. */
    private static List<String> warnings(ReviewToolCall call, JsonNode arguments)
    {
        ImmutableList.Builder<String> warnings = ImmutableList.builder();
        for (JsonNode item : array(arguments, "warnings", 50)) {
            if (!item.isObject() || !item.path("evidenceRefs").isArray()) {
                throw new ReviewInvalidRequestException("warnings: each warning is an object with text and evidenceRefs");
            }
            String text = text(item, "text", 500);
            List<String> refs = evidenceRefs(call, item, "evidenceRefs", MAX_EVIDENCE);
            if (refs.stream().noneMatch(ref -> call.run().evidence().get(ref).source().startsWith(COMMAND_EVIDENCE_SOURCE))) {
                throw new ReviewInvalidRequestException("warnings: cite the captured output of the command that was run and stopped; "
                        + "run the check, then read review_get_context kind command_output for its evidence ref");
            }
            warnings.add(text + " (" + String.join(", ", refs) + ")");
        }
        return warnings.build();
    }
}
