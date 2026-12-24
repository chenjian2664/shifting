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
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.core.domain.DiffFile;
import io.github.shiftinglabs.shifting.core.review.ReviewAnchor;
import io.github.shiftinglabs.shifting.core.review.ReviewAside;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidate;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidateCheck;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation.Outcome;
import io.github.shiftinglabs.shifting.core.review.ReviewCandidateValidation.Reason;
import io.github.shiftinglabs.shifting.core.review.ReviewCoverage;
import io.github.shiftinglabs.shifting.core.review.ReviewFinding;
import io.github.shiftinglabs.shifting.core.review.ReviewInvestigation;
import io.github.shiftinglabs.shifting.core.review.ReviewReadiness;
import io.github.shiftinglabs.shifting.core.review.ReviewRun;
import io.github.shiftinglabs.shifting.core.review.ReviewStep;
import io.github.shiftinglabs.shifting.core.review.ReviewValidation;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.stream.IntStream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.review.ReviewTestData.discoveryCandidate;
import static org.assertj.core.api.Assertions.assertThat;

class TestReviewNewLinesReport
{
    private static final Instant NOW = Instant.parse("2026-01-01T00:00:00Z");
    private static final String OLD = "a".repeat(40);
    private static final String HEAD = "b".repeat(40);
    private static final String BASE = "c".repeat(40);
    private static final ReviewReadiness READY = new ReviewReadiness(ReviewReadiness.Judgment.READY, "Small and tested");

    @Test
    void pointsSetAsideEarlierStayWhileTheirLinesDo()
    {
        ReviewAside general = new ReviewAside(Optional.empty(), "why not say it in the commit message", "It is only the message");
        ReviewAside made = aside("kept", 1, "why not final");
        ReviewAside dropped = aside("kept", 1, "why not shorter");
        ReviewRun reviewed = reviewed(aside("kept", 1, "why not rename"), aside("gone", 2, "why not reuse it"), general, made, dropped);
        // A file as it was then, one that is new, and one no reviewer reads, such as a generated one.
        ReviewRun run = newLines("@@ -1 +5,2 @@\n+kept\n+new", ImmutableList.of(), new DiffFile("src/Kept.java", "modified", 1, 0, "@@ -1 +1 @@\n+same"),
                new DiffFile("src/New.java", "added", 1, 0, "@@ -0,0 +1 @@\n+new"), new DiffFile("generated.txt", "modified", 1, 0, "@@ -1 +1 @@\n+generated"));

        ReviewNewLinesReport report = ReviewNewLinesReport.of(run, reviewed, ImmutableList.of(
                finding("made", reviewed, ReviewFinding.State.OPEN, made), finding("dropped", reviewed, ReviewFinding.State.RESOLVED, dropped)), NOW);

        ReviewValidation validation = report.run().currentStep().orElseThrow().validation().orElseThrow();
        // The point the user made a comment is a draft now, and comes first; the dropped one and the one whose line is gone are left out.
        assertThat(validation.candidates()).extracting(ReviewCandidateValidation::candidate).containsExactly(1, 2, 3);
        assertThat(validation.candidates().getFirst().findingId()).contains("made");
        assertThat(validation.candidates()).extracting(ReviewCandidateValidation::aside).containsExactly(Optional.empty(),
                Optional.of(new ReviewAside(Optional.of(anchor("kept", 5)), "why not rename", "It costs little")), Optional.of(general));
        assertThat(validation.candidates().get(1).reason()).contains(Reason.SMALL_COST);
        assertThat(validation.readiness()).contains(READY);
        ReviewInvestigation investigation = report.run().investigation().orElseThrow();
        assertThat(investigation.changeMap()).isEqualTo("How the parser works");
        assertThat(investigation.reviewedFiles()).containsExactly("src/App.java", "src/Kept.java", "src/New.java");
        assertThat(investigation.candidates()).extracting(ReviewCandidate::hypothesis).containsExactly("Copies the list", "Point 1", "Point 3");
        assertThat(report.run().latestSealedInvestigation().orElseThrow().investigation().orElseThrow().candidates()).hasSize(3);
        assertThat(report.drafts()).extracting(ReviewFinding::id).containsExactly("made");
    }

    @Test
    void whatTheCheckerSavedLastCounts()
    {
        ReviewRun reviewed = reviewed();
        ReviewRun run = newLines("@@ -1 +1,2 @@\n+kept\n+new", ImmutableList.of(discoveryCandidate(1, "First"), discoveryCandidate(2, "Second"), discoveryCandidate(3, "Third")))
                .withCheck(new ReviewCandidateCheck("1", ReviewCandidateCheck.Outcome.SUPPORTED, "It holds", ImmutableList.of("E1"), Optional.of("shared"), Optional.of(1)), NOW)
                .withCheck(new ReviewCandidateCheck("2", ReviewCandidateCheck.Outcome.SUPPORTED, "The same comment covers it", ImmutableList.of("E1"),
                        Optional.of("shared"), Optional.of(2)), NOW)
                .withCheck(left("3", aside("new", 2, "is this slow?")), NOW);
        ReviewFinding shared = finding("shared", run, ReviewFinding.State.OPEN, aside("new", 2, "Copy it once."));

        ReviewNewLinesReport report = ReviewNewLinesReport.of(run, reviewed, ImmutableList.of(shared.revised(shared.title(), "Copy it once, here and below.", Optional.empty(),
                Optional.of("low"), shared.anchor(), ImmutableList.of(), HEAD, NOW)), NOW);

        // The second candidate's check revised the finding, and a finding is only posted at the revision a report supports.
        ReviewValidation validation = report.run().currentStep().orElseThrow().validation().orElseThrow();
        assertThat(validation.candidates()).extracting(ReviewCandidateValidation::findingRevision).containsExactly(Optional.of(2), Optional.of(2), Optional.empty());
        assertThat(validation.candidates().getLast().outcome()).isEqualTo(Outcome.UNRESOLVED);
        assertThat(validation.candidates().getLast().aside().orElseThrow().comment()).isEqualTo("is this slow?");
        assertThat(validation.selectedFindingIds()).containsExactly("shared");
        assertThat(report.drafts()).isEmpty();
    }

    @Test
    void aPointSetAsideWithoutLinesIsAboutTheOneTheReaderNamed()
    {
        ReviewAside general = new ReviewAside(Optional.empty(), "why not rename", "It costs little");
        ReviewRun run = newLines("@@ -1 +1,2 @@\n+kept\n+new", ImmutableList.of(lead(1, "src/App.java", 2), lead(2, "src/App.java", 2), lead(3, "src/App.java", 2),
                lead(4, "src/App.java", 40), lead(5, "", 0)))
                .withCheck(left("1", general), NOW)
                .withCheck(left("2", aside("kept", 1, "why not rename")), NOW)
                .withCheck(left("4", general), NOW)
                .withCheck(left("5", general), NOW);

        ReviewValidation validation = ReviewNewLinesReport.of(run, reviewed(), ImmutableList.of(), NOW).run().currentStep().orElseThrow().validation().orElseThrow();

        // The third has no verdict; the fourth names a line the change does not show, and the fifth a commit message.
        assertThat(validation.candidates()).extracting(point -> point.aside().orElseThrow().anchor())
                .containsExactly(Optional.of(anchor("new", 2)), Optional.of(anchor("kept", 1)), Optional.of(anchor("new", 2)), Optional.empty(), Optional.empty());
        assertThat(validation.candidates().getFirst().aside().orElseThrow().comment()).isEqualTo("why not rename");
    }

    @Test
    void theMostSevereCommentsAreShownWhenThereAreTooMany()
    {
        int count = ReviewValidation.MAX_SELECTED + 2;
        ReviewRun run = newLines("@@ -1 +1 @@\n+new", IntStream.rangeClosed(1, count).mapToObj(number -> discoveryCandidate(number, "Claim " + number)).collect(toImmutableList()));
        ImmutableList.Builder<ReviewFinding> findings = ImmutableList.builder();
        for (int number = 1; number <= count; number++) {
            run = run.withCheck(new ReviewCandidateCheck(Integer.toString(number), ReviewCandidateCheck.Outcome.SUPPORTED, "It holds", ImmutableList.of("E1"),
                    Optional.of("finding-" + number), Optional.of(2)), NOW);
            ReviewFinding saved = finding("finding-" + number, run, ReviewFinding.State.OPEN, aside("new", 1, "Comment " + number));
            findings.add(saved.revised(saved.title(), saved.body(), Optional.empty(), Optional.of(number > count - 3 ? "high" : "low"), saved.anchor(),
                    ImmutableList.of(), HEAD, NOW));
        }

        ReviewValidation validation = ReviewNewLinesReport.of(run, reviewed(), findings.build(), NOW).run().currentStep().orElseThrow().validation().orElseThrow();

        assertThat(validation.candidates()).hasSize(count);
        assertThat(validation.selectedFindingIds()).hasSize(ReviewValidation.MAX_SELECTED).doesNotContain("finding-" + (count - 3))
                .startsWith("finding-" + (count - 2), "finding-" + (count - 1), "finding-" + count, "finding-1");
    }

    private static ReviewCandidate lead(int number, String path, int line)
    {
        return ReviewSweep.candidate(new ReviewLead(path, line > 0 ? OptionalInt.of(line) : OptionalInt.empty(), ReviewLead.Lens.WORDS, ReviewLead.Kind.NIT,
                "The name is stale.", "Rename it."), number, 1);
    }

    private static ReviewCandidateCheck left(String candidate, ReviewAside point)
    {
        return new ReviewCandidateCheck(candidate, ReviewCandidateCheck.Outcome.LEFT, "Only a run settles it", ImmutableList.of(), Optional.empty(), Optional.empty(),
                Optional.empty(), Optional.of(point));
    }

    private static ReviewAnchor anchor(String line, int number)
    {
        return new ReviewAnchor("src/App.java", "RIGHT", number, number, ImmutableList.of(line), ImmutableList.of(number));
    }

    private static ReviewAside aside(String line, int number, String comment)
    {
        return new ReviewAside(Optional.of(anchor(line, number)), comment, "It costs little");
    }

    /** A finding as the point it was made from: the same round, lines and words. */
    private static ReviewFinding finding(String id, ReviewRun run, ReviewFinding.State state, ReviewAside point)
    {
        return new ReviewFinding(id, "review", run.id(), 1, "Copies the list", point.comment(), Optional.empty(), Optional.empty(), point.anchor(), ImmutableList.of(), 1, state,
                Optional.empty(), run.headSha(), false, 0, NOW, NOW, ImmutableList.of(), ReviewFinding.Origin.AUTOMATIC, Optional.empty());
    }

    /** An accepted review of two added lines, each of its points set aside for its small cost. */
    private static ReviewRun reviewed(ReviewAside... points)
    {
        List<ReviewCandidate> candidates = IntStream.rangeClosed(1, points.length).mapToObj(number -> discoveryCandidate(number, "Point " + number)).collect(toImmutableList());
        ReviewInvestigation investigation = new ReviewInvestigation("How the parser works", ImmutableList.of("src/App.java", "src/Kept.java", "src/Gone.java"), ImmutableList.of(),
                candidates, ImmutableList.of(), ImmutableList.of(), Optional.empty(), ImmutableList.of(), Optional.empty());
        ReviewCoverage coverage = new ReviewCoverage(true, ImmutableList.of(), ImmutableList.of(), NOW);
        ReviewStep sealed = ReviewStep.initial().withInvestigation(investigation);
        ReviewValidation validation = new ReviewValidation(1, IntStream.rangeClosed(1, points.length).mapToObj(number -> new ReviewCandidateValidation(number, Outcome.REJECTED,
                "It costs little", ImmutableList.of(), "", Optional.empty(), Optional.empty(), Optional.empty(), Optional.of(Reason.SMALL_COST), Optional.empty(),
                Optional.of(points[number - 1]))).collect(toImmutableList()), coverage, ImmutableList.of(), ImmutableList.of(), "None selected", ImmutableList.of(),
                Optional.of(READY));
        return run("reviewed", 1, ReviewRun.Scope.FULL, OLD, "@@ -1 +1,2 @@\n+kept\n+gone", new DiffFile("src/Kept.java", "modified", 1, 0, "@@ -1 +1 @@\n+same"),
                new DiffFile("generated.txt", "modified", 1, 0, "@@ -1 +1 @@\n+generated")).withInvestigation(investigation, NOW).replaceCurrentStep(sealed, NOW)
                .withStep(sealed.next(ReviewStep.Kind.VALIDATE).withValidation(validation), NOW).withCoverage(coverage, NOW).ended(ReviewRun.State.ACCEPTED, Optional.empty(), NOW);
    }

    private static ReviewRun newLines(String patch, List<ReviewCandidate> candidates, DiffFile... others)
    {
        return run("run", 2, ReviewRun.Scope.INCREMENTAL, HEAD, patch, others).withInvestigation(ReviewNewLinesReport.read(candidates), NOW);
    }

    private static ReviewRun run(String id, int ordinal, ReviewRun.Scope scope, String head, String patch, DiffFile... others)
    {
        return new ReviewRun(id, "review", ordinal, scope, "main", BASE, BASE, head, Optional.empty(), Optional.empty(), ImmutableList.of(),
                ImmutableList.<DiffFile>builder().add(new DiffFile("src/App.java", "modified", 1, 0, patch)).add(others).build(), ImmutableList.of(), ReviewRun.State.RUNNING,
                Optional.empty(), Optional.empty(),
                ImmutableList.of(ReviewStep.initial()), false, ImmutableMap.of(), ImmutableMap.of(), ImmutableList.of(), Optional.empty(), 0, NOW, NOW, Optional.empty());
    }
}
