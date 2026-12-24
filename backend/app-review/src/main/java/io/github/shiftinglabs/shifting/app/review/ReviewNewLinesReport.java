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

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import com.google.common.collect.Maps;
import io.github.shiftinglabs.shifting.core.domain.DiffFile;
import io.github.shiftinglabs.shifting.core.review.ReviewAnchor;
import io.github.shiftinglabs.shifting.core.review.ReviewAside;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidate;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidateCheck;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation;
import io.github.shiftinglabs.shifting.core.review.ReviewCoverage;
import io.github.shiftinglabs.shifting.core.review.ReviewFinding;
import io.github.shiftinglabs.shifting.core.review.ReviewInvestigation;
import io.github.shiftinglabs.shifting.core.review.ReviewPerspectiveAssessment.Perspective;
import io.github.shiftinglabs.shifting.core.review.ReviewRun;
import io.github.shiftinglabs.shifting.core.review.ReviewStep;
import io.github.shiftinglabs.shifting.core.review.ReviewValidation;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation.Outcome.REJECTED;
import static io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation.Outcome.SUPPORTED;
import static io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation.Outcome.UNRESOLVED;
import static java.util.Comparator.comparingInt;
import static java.util.Objects.requireNonNull;

/**
 * How a run that read only the new lines ends. No validation follows, so the checker's verdicts settle its candidates, and what the review
 * before it left for the user comes along: the drafts nobody posted and the points it set aside.
 *
 * @param run the accepted run with its report
 * @param drafts the open findings of earlier runs, moved to where their lines sit now, or outdated when those lines changed
 */
record ReviewNewLinesReport(ReviewRun run, List<ReviewFinding> drafts)
{
    private static final String ORIGIN = "earlier-review";
    private static final String NOT_CHECKED = "Its check did not finish";

    ReviewNewLinesReport
    {
        requireNonNull(run, "run is null");
        drafts = ImmutableList.copyOf(drafts);
    }

    /** What the run holds once its new lines are read: candidates that nobody checked yet. */
    static ReviewInvestigation read(List<ReviewCandidate> candidates)
    {
        return investigation("", ImmutableList.of(), candidates);
    }

    /**
     * @param reviewed the review whose lines are not new to this run
     * @param findings every finding of the review
     */
    static ReviewNewLinesReport of(ReviewRun run, ReviewRun reviewed, List<ReviewFinding> findings, Instant now)
    {
        ReviewDiffAnchors anchors = ReviewDiffAnchors.of(run.diff());
        List<ReviewCandidate> candidates = new ArrayList<>(run.investigation().orElseThrow().candidates());
        List<ReviewCandidateValidation> conclusions = new ArrayList<>();
        Map<String, ReviewCandidateCheck> checks = Maps.uniqueIndex(run.checks(), ReviewCandidateCheck::candidate);
        candidates.forEach(candidate -> conclusions.add(conclusion(candidate, Optional.ofNullable(checks.get(Integer.toString(candidate.number()))), findings, anchors)));
        List<String> selected = findings.stream().filter(finding -> ReviewValidationPolicy.supportedSelection(run, finding, conclusions))
                .sorted(comparingInt(ReviewFinding::severityRank).thenComparingInt(ReviewFinding::ordinal))
                .limit(ReviewValidation.MAX_SELECTED).map(ReviewFinding::id).collect(toImmutableList());

        ImmutableList.Builder<ReviewFinding> drafts = ImmutableList.builder();
        for (ReviewFinding finding : findings) {
            if (finding.state() != ReviewFinding.State.OPEN || finding.runId().equals(run.id())) {
                continue;
            }
            Optional<ReviewAnchor> anchor = finding.anchor().flatMap(anchors::remap);
            if (anchor.isPresent() != finding.anchor().isPresent()) {
                drafts.add(finding.pendingReassessment(now));
                continue;
            }
            drafts.add(finding.carried(anchor, run.sourceRevision(), now));
            // A draft can only be posted from an accepted report at its head that supports it.
            int number = candidates.size() + 1;
            candidates.add(new ReviewCandidate(number, Perspective.BEHAVIOR, "Draft of an earlier review", finding.title(), ImmutableList.of(), "None, its lines did not change",
                    Optional.of(finding.id()), 1, ORIGIN, Optional.empty()));
            conclusions.add(new ReviewCandidateValidation(number, SUPPORTED, "Its lines did not change since an earlier review found it", ImmutableList.of(), "",
                    Optional.of(finding.id()), Optional.of(finding.revision()), Optional.empty()));
        }

        Optional<ReviewValidation> earlier = reviewed.currentStep().flatMap(ReviewStep::validation);
        Optional<ReviewInvestigation> known = reviewed.latestSealedInvestigation().flatMap(ReviewStep::investigation);
        for (ReviewCandidateValidation point : earlier.map(ReviewValidation::candidates).orElse(ImmutableList.of())) {
            // A point the user made a comment or dropped is a finding by now.
            Optional<ReviewAside> aside = point.aside().filter(value -> findings.stream().noneMatch(finding -> ReviewFindingService.madeFrom(finding, reviewed, value)));
            Optional<ReviewAnchor> anchor = aside.flatMap(ReviewAside::anchor).flatMap(anchors::remap);
            if (aside.isEmpty() || anchor.isPresent() != aside.orElseThrow().anchor().isPresent()) {
                continue;
            }
            int number = candidates.size() + 1;
            ReviewCandidate candidate = known.orElseThrow().candidates().get(point.candidate() - 1);
            candidates.add(new ReviewCandidate(number, candidate.perspective(), candidate.responsibility(), candidate.hypothesis(), ImmutableList.of(), candidate.nextCheck(),
                    Optional.empty(), 1, ORIGIN, candidate.attributedSource()));
            conclusions.add(new ReviewCandidateValidation(number, point.outcome(), point.conclusion(), ImmutableList.of(), point.counterevidence(), Optional.empty(),
                    Optional.empty(), Optional.empty(), point.reason(), Optional.empty(),
                    Optional.of(new ReviewAside(anchor, aside.orElseThrow().comment(), aside.orElseThrow().why()))));
        }

        // Together with the review before it, the run has read them all: a file is either as it was then, or among the new lines.
        Set<String> read = ImmutableSet.<String>builder().addAll(ReviewNewLines.between(reviewed.diff(), run.diff()).files())
                .addAll(known.map(ReviewInvestigation::reviewedFiles).orElse(ImmutableList.of())).build();
        ReviewInvestigation report = investigation(known.map(ReviewInvestigation::changeMap).orElse(""),
                run.diff().stream().map(DiffFile::filename).filter(read::contains).collect(toImmutableList()), candidates);
        ReviewCoverage coverage = new ReviewCoverage(true, ImmutableList.of(), ImmutableList.of(), now);
        ReviewStep step = run.currentStep().orElseThrow();
        ReviewValidation validation = new ReviewValidation(step.number(), conclusions, coverage, ImmutableList.of(), selected, "Every comment that holds, the most severe first",
                ImmutableList.of(), earlier.flatMap(ReviewValidation::readiness));
        return new ReviewNewLinesReport(run.withInvestigation(report.withValidations(conclusions), now)
                .replaceCurrentStep(step.withInvestigation(report), now)
                .withStep(step.next(ReviewStep.Kind.VALIDATE).withValidation(validation), now)
                .withCoverage(coverage, now)
                .ended(ReviewRun.State.ACCEPTED, Optional.empty(), now), drafts.build());
    }

    private static ReviewCandidateValidation conclusion(ReviewCandidate candidate, Optional<ReviewCandidateCheck> verdict, List<ReviewFinding> findings,
            ReviewDiffAnchors anchors)
    {
        // A point set aside without lines of its own is about the one the second reader named.
        Optional<ReviewAnchor> place = ReviewSweep.place(candidate, anchors);
        if (verdict.isEmpty()) {
            return new ReviewCandidateValidation(candidate.number(), UNRESOLVED, NOT_CHECKED, ImmutableList.of(), "", Optional.empty(), Optional.empty(), Optional.empty(),
                    Optional.empty(), Optional.empty(), Optional.of(new ReviewAside(place, candidate.hypothesis(), NOT_CHECKED)));
        }
        ReviewCandidateCheck check = verdict.orElseThrow();
        // The check of another candidate can have revised the finding since.
        Optional<Integer> revision = check.findingId().map(id -> findings.stream().filter(finding -> finding.id().equals(id)).findFirst().orElseThrow().revision());
        return new ReviewCandidateValidation(candidate.number(), switch (check.outcome()) {
            case SUPPORTED -> SUPPORTED;
            case REJECTED -> REJECTED;
            case LEFT -> UNRESOLVED;
        }, check.conclusion(), check.evidenceRefs(), "", check.findingId(), revision, Optional.empty(), check.reason(), Optional.empty(),
                check.aside().map(point -> new ReviewAside(point.anchor().or(() -> place), point.comment(), point.why())));
    }

    private static ReviewInvestigation investigation(String changeMap, List<String> files, List<ReviewCandidate> candidates)
    {
        return new ReviewInvestigation(changeMap, files, ImmutableList.of(), candidates, ImmutableList.of(), ImmutableList.of(), Optional.empty(), ImmutableList.of(),
                Optional.empty());
    }
}
