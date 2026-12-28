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
package io.github.shiftinglabs.shifting.app.rules;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.app.service.ai.DevelopmentModel;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingIntegrations;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRead;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRefreshService;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRoute;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestService;
import io.github.shiftinglabs.shifting.app.service.rules.AgentRule;
import io.github.shiftinglabs.shifting.app.service.rules.AgentRuleService;
import io.github.shiftinglabs.shifting.app.service.rules.AgentRuleView;
import io.github.shiftinglabs.shifting.app.service.rules.RuleText;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixRun;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixStore;
import io.github.shiftinglabs.shifting.core.ci.CiHeadSnapshot;
import io.github.shiftinglabs.shifting.core.ci.CiJob;
import io.github.shiftinglabs.shifting.core.ci.CiRun;
import io.github.shiftinglabs.shifting.core.domain.DiffFile;
import io.github.shiftinglabs.shifting.core.domain.PrMergeQueueRemoval;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestCheckLog;
import io.github.shiftinglabs.shifting.core.domain.PullRequestDetail;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.RuleAuthorization;
import io.github.shiftinglabs.shifting.core.domain.RuleRun;
import io.github.shiftinglabs.shifting.core.hosting.HostingIntegration;
import io.github.shiftinglabs.shifting.core.hosting.HostingTarget;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestCi;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.MockMakers;

import java.nio.file.Files;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.RETURNS_DEEP_STUBS;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestCheckReruns
{
    private static final Instant PUSHED = Instant.parse("2026-12-24T08:00:00Z");
    private static final Instant FAILED = PUSHED.plus(Duration.ofMinutes(10));
    private static final RuleAuthorization RULE = new RuleAuthorization("rule-1", "Rerun failed checks", 3);
    private static final String TEXT = """
            ---
            name: Rerun failed checks
            when: checks-failed
            does: rerun
            agrees-when: reran-checks
            ---
            Never run the release check again.
            """;
    private static final AgentRuleView VIEW = new AgentRuleView("rule-1", TEXT, AgentRule.Mode.AUTO, false, false, PUSHED, PUSHED,
            RuleText.parse(TEXT), false, false, false, true, false, 0, 5, 0, 3);
    private static final String TIMED_OUT = "{\"checks\": [{\"check\": 1, \"mayPass\": true, \"why\": \"The importer test timed out after 10 minutes.\"}]}";

    private final PullRequestStore pullRequests = mock(PullRequestStore.class);
    private final PullRequestService reads = mock(PullRequestService.class);
    private final PullRequestRefreshService refreshes = mock(PullRequestRefreshService.class);
    private final HostingIntegrations integrations = mock(HostingIntegrations.class);
    private final CiAutofixStore ciRuns = mock(CiAutofixStore.class);
    private final DevelopmentModel model = mock(DevelopmentModel.class);
    private final PullRequestCi ci = mock(PullRequestCi.class);
    private final PullRequestRead route = mock(PullRequestRead.class, withSettings().mockMaker(MockMakers.INLINE));
    private Instant now = FAILED.plus(Duration.ofMinutes(1));
    private final CheckReruns reruns = new CheckReruns(pullRequests, reads, refreshes, integrations, ciRuns, model, new ObjectMapper(), new Clock()
    {
        @Override
        public ZoneOffset getZone()
        {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone)
        {
            return this;
        }

        @Override
        public Instant instant()
        {
            return now;
        }
    });

    @BeforeEach
    void setUp()
    {
        PullRequest pr = pullRequest(PullRequestDetail.CiStatus.FAILING, true, null, PUSHED);
        when(pullRequests.findById(7)).thenReturn(Optional.of(pr));
        when(ciRuns.listRecent(anyInt())).thenReturn(ImmutableList.of());
        when(reads.attentionRoutes(any())).thenReturn(ImmutableMap.of(7L, PullRequestRoute.of("ws1", null)));
        when(reads.prepareRead(any(PullRequestRoute.class), anyString(), anyInt())).thenReturn(route);
        HostingTarget target = mock(HostingTarget.class, withSettings().mockMaker(MockMakers.INLINE));
        when(route.target()).thenReturn(target);
        HostingIntegration integration = mock(HostingIntegration.class, withSettings().mockMaker(MockMakers.INLINE));
        when(integrations.of(target)).thenReturn(integration);
        when(integration.ci()).thenReturn(ci);
        when(refreshes.refreshDiffFiles(any(), any(), any())).thenReturn(ImmutableList.of(new DiffFile("src/Importer.java", "modified", 4, 1, "@@ -1 +1 @@\n+retry")));
        when(model.read(any(), anyString(), anyString(), anyString())).thenReturn(TIMED_OUT);
    }

    @Test
    void runsAFailureThatMayPassAgainAndKeepsWhyItFailed()
    {
        head(job(1, "test", "failure"), job(2, "lint", "success"));
        log(1, "GitHub annotation: The job has exceeded the maximum execution time\n\nImporterTest hangs");

        assertThat(rerun()).isEqualTo(run().because("The importer test timed out after 10 minutes").started("rerun:" + now).finished(RuleRun.Outcome.STARTED));

        verify(reads).rerunFailedChecks(route);
        ArgumentCaptor<String> facts = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> instructions = ArgumentCaptor.forClass(String.class);
        verify(model).read(eq(Optional.of("ws1")), facts.capture(), instructions.capture(), anyString());
        assertThat(facts.getValue()).contains("owner/repo#7", "src/Importer.java (modified, +4 -1)", "Check 1: test failed. Its log:\nGitHub annotation: The job has exceeded")
                .doesNotContain("lint");
        assertThat(instructions.getValue()).endsWith("Never run the release check again.");
    }

    @Test
    void tellsTheUserAtOnceWhenTheCodeIsAtFaultWhileOtherJobsStillRun()
    {
        head(job(1, "test", "failure"), job(2, "commit check", "failure"), running(3));
        log(1, "Connection reset");
        log(2, "The commit message has no issue number");
        when(model.read(any(), anyString(), anyString(), anyString())).thenReturn("""
                ```json
                {"checks": [{"check": 1, "mayPass": true, "why": "A download broke off."},
                {"check": 2, "mayPass": false, "why": "The commit message has no issue number."}]}
                ```""");

        String why = "commit check failed: The commit message has no issue number";
        assertThat(rerun()).isEqualTo(run().because(why).skip(why));
        verify(reads, never()).rerunFailedChecks(any());
    }

    @Test
    void waitsForTheOtherJobsAndReadsEachLogOnce()
    {
        head(job(1, "test", "failure"), running(2), running(3));
        log(1, "ImporterTest hangs");
        RuleRun waiting = rerun();
        assertThat(waiting).isEqualTo(run().finished(RuleRun.Outcome.WAITING)).satisfies(run -> assertThat(run.starting()).isTrue());

        // The next minute's check leaves the host alone.
        now = now.plus(Duration.ofMinutes(1));
        assertThat(reruns.due(waiting)).isFalse();
        now = now.plus(CheckReruns.LOOK_AGAIN);
        assertThat(reruns.due(waiting)).isTrue();

        // Another job failed meanwhile: only its log is new.
        head(job(1, "test", "failure"), job(2, "docs", "failure"), running(3));
        log(2, "503 from the package mirror");
        when(model.read(any(), anyString(), anyString(), anyString())).thenReturn("{\"checks\": [{\"check\": 1, \"mayPass\": true, \"why\": \"The package mirror was down\"}]}");
        assertThat(reruns.rerun(VIEW, waiting, () -> true).outcome()).contains(RuleRun.Outcome.WAITING);
        verify(reads, times(1)).readCheckLog(route, 1);

        head(job(1, "test", "failure"), job(2, "docs", "failure"), job(3, "slow", "success"));
        RuleRun done = reruns.rerun(VIEW, waiting, () -> true);
        assertThat(done.outcome()).contains(RuleRun.Outcome.STARTED);
        assertThat(done.because()).contains("The importer test timed out after 10 minutes");
        verify(model, times(2)).read(any(), anyString(), anyString(), anyString());
        verify(reads, times(1)).rerunFailedChecks(route);
    }

    @Test
    void doesNotWaitForeverForAJobThatNeedsSomeone()
    {
        head(job(1, "test", "failure"), running(2));
        log(1, "ImporterTest hangs");
        now = FAILED.plus(CheckReruns.OTHER_JOBS);
        // The host takes no rerun while a job still waits, so the failure goes to the user.
        doThrow(new IllegalStateException("The checks are still running")).when(reads).rerunFailedChecks(route);
        assertThat(rerun()).isEqualTo(run().skip("Could not rerun them: The checks are still running"));
    }

    @Test
    void runsAPushAgainOnlyOnce()
    {
        head(new CiJob(1, 1, "test", 2, "completed", Optional.of("failure"), "https://github.com/owner/repo/actions/jobs/1", ImmutableList.of()));
        assertThat(rerun()).isEqualTo(run().skip("Already run again once"));
        verify(model, never()).read(any(), anyString(), anyString(), anyString());
        verify(reads, never()).rerunFailedChecks(any());
    }

    @Test
    void leavesWhatItCannotReadToTheUser()
    {
        head(job(1, "test", "failure"), job(2, "docs", "failure"));
        log(1, "ImporterTest hangs");
        log(2, "503 from the package mirror");
        // An answer about one of two checks says nothing about the other.
        assertThat(rerun().skipped()).contains("Could not rerun them: The answer left out a failed check");
        when(model.read(any(), anyString(), anyString(), anyString())).thenReturn("Both look flaky to me.");
        assertThat(rerun().skipped()).contains("Could not rerun them: The answer about them was not JSON");
        when(model.read(any(), anyString(), anyString(), anyString())).thenThrow(new IllegalStateException("The usage limit is reached"));
        assertThat(rerun().skipped()).contains("Could not rerun them: The usage limit is reached");
        log(1, "");
        log(2, "");
        assertThat(rerun().skipped()).contains("Could not rerun them: The host has no log of them");
        // A failure of the rule itself is no news: the failed checks have their own card.
        assertThat(rerun().outcome()).isEmpty();
        verify(reads, never()).rerunFailedChecks(any());
    }

    @Test
    void leavesAPullRequestThatMovedOnOrIsBeingFixed()
    {
        head(job(1, "test", "failure"));
        for (PullRequest moved : ImmutableList.of(pullRequest(PullRequestDetail.CiStatus.PASSING, true, null, PUSHED), pullRequest(PullRequestDetail.CiStatus.FAILING, true, null,
                PUSHED.plusSeconds(60)), pullRequest(PullRequestDetail.CiStatus.FAILING, false, null, PUSHED),
                pullRequest(PullRequestDetail.CiStatus.FAILING, true, "CHANGES_REQUESTED", PUSHED))) {
            when(pullRequests.findById(7)).thenReturn(Optional.of(moved));
            assertThat(rerun()).isEqualTo(run().skip("The pull request moved on"));
        }

        PullRequest failing = pullRequest(PullRequestDetail.CiStatus.FAILING, true, null, PUSHED);
        when(pullRequests.findById(7)).thenReturn(Optional.of(failing));
        // Someone stopped the run themselves.
        head(job(1, "test", "cancelled"));
        assertThat(rerun()).isEqualTo(run().skip("No failed job to run again"));

        CiAutofixRun fix = mock(CiAutofixRun.class, withSettings().mockMaker(MockMakers.INLINE).defaultAnswer(RETURNS_DEEP_STUBS));
        when(fix.status()).thenReturn(CiAutofixRun.Status.ACTIVE);
        PullRequestRef ref = new PullRequestRef("Owner", "repo", 7);
        when(fix.scope().pullRequest()).thenReturn(ref);
        when(ciRuns.listRecent(anyInt())).thenReturn(ImmutableList.of(fix));
        assertThat(rerun()).isEqualTo(run().skip("Its task’s Auto-CI fix has them"));
        verify(reads, never()).rerunFailedChecks(any());
    }

    @Test
    void whatFailedInAMergeQueueIsReadFromItsOwnJobs()
            throws Exception
    {
        PullRequest pr = pullRequest(PullRequestDetail.CiStatus.PASSING, true, null, PUSHED);
        when(ci.failureNotes(any(), anyInt(), eq(77L))).thenReturn(ImmutableList.of("The runner has received a shutdown signal"));
        when(ci.downloadLog(any(), anyInt(), eq(77L), any())).thenAnswer(call -> {
            Files.writeString(call.getArgument(3), "ImporterTest hangs");
            return Optional.empty();
        });
        List<PrMergeQueueRemoval.FailedCheck> failed = ImmutableList.of(
                new PrMergeQueueRemoval.FailedCheck("test", Optional.of("https://github.com/owner/repo/actions/runs/5/job/77")),
                new PrMergeQueueRemoval.FailedCheck("all checks", Optional.of("https://ci.example.com/job/9")));
        when(model.read(any(), anyString(), anyString(), anyString())).thenReturn("{\"checks\": [{\"check\": 1, \"mayPass\": true, \"why\": \"The machine was lost\"}, "
                + "{\"check\": 2, \"mayPass\": true, \"why\": \"It only sums up the others\"}]}");

        assertThat(reruns.readQueue(pr, failed)).contains(new CheckReruns.Reading(true, "The machine was lost"));

        ArgumentCaptor<String> facts = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> instructions = ArgumentCaptor.forClass(String.class);
        verify(model).read(eq(Optional.of("ws1")), facts.capture(), instructions.capture(), anyString());
        assertThat(facts.getValue()).contains("Check 1: test failed. Its log:\nThe runner has received a shutdown signal\nImporterTest hangs",
                "Check 2: all checks failed. Its log:\n(none)");
        assertThat(instructions.getValue()).contains("The merge queue ran these checks");
        // The pull request's own checks passed, so they are not asked for, and neither is what another service calls its job.
        verify(reads, never()).readCheckLog(any(), anyLong());
        verify(ci, never()).downloadLog(any(), anyInt(), eq(9L), any());

        when(model.read(any(), anyString(), anyString(), anyString())).thenReturn("{\"checks\": [{\"check\": 1, \"mayPass\": false, \"why\": \"ImporterTest fails\"}, "
                + "{\"check\": 2, \"mayPass\": true, \"why\": \"It only sums up the others\"}]}");
        assertThat(reruns.readQueue(pr, failed)).contains(new CheckReruns.Reading(false, "test failed: ImporterTest fails"));
        // What cannot be read settles nothing.
        when(model.read(any(), anyString(), anyString(), anyString())).thenThrow(new IllegalStateException("The usage limit is reached"));
        assertThat(reruns.readQueue(pr, failed)).isEmpty();
        assertThat(reruns.readQueue(pr, failed.subList(1, 2))).isEmpty();
        assertThat(reruns.readQueue(pr, ImmutableList.of())).isEmpty();
    }

    @Test
    void aRulePausedWhileTheLogsAreReadRunsNothing()
    {
        head(job(1, "test", "failure"));
        log(1, "ImporterTest hangs");
        assertThat(reruns.rerun(VIEW, run(), () -> false)).isEqualTo(run().skip("The rule changed or was turned off").finished(RuleRun.Outcome.CANCELLED));
        verify(reads, never()).rerunFailedChecks(any());
    }

    private RuleRun rerun()
    {
        return reruns.rerun(VIEW, run(), () -> true);
    }

    private static RuleRun run()
    {
        PullRequest pr = pullRequest(PullRequestDetail.CiStatus.FAILING, true, null, PUSHED);
        return RuleRun.automatic(RULE, AgentRuleService.rerunKey(pr, RULE.ruleVersion()), "owner/repo#7", "Retry the importer", FAILED);
    }

    private void head(CiJob... jobs)
    {
        List<CiJob> all = ImmutableList.copyOf(jobs);
        boolean running = all.stream().anyMatch(CiJob::pending);
        String head = "a".repeat(40);
        CiRun build = new CiRun(1, 1, "Build", 2, running ? "in_progress" : "completed", running ? Optional.empty() : Optional.of("failure"), head,
                "https://github.com/owner/repo/actions/runs/1", all);
        when(ci.inspect(any(), eq(7))).thenReturn(new CiHeadSnapshot(new PullRequestRef("owner", "repo", 7), true, "me", RepoRef.of("owner", "repo"), "retry", head, "main",
                "b".repeat(40), "https://github.com/owner/repo/pull/7", ImmutableList.of(build)));
    }

    private void log(long job, String text)
    {
        when(reads.readCheckLog(route, job)).thenReturn(new PullRequestCheckLog(text, Optional.empty()));
    }

    private static CiJob job(long id, String name, String conclusion)
    {
        return new CiJob(id, 1, name, 1, "completed", Optional.of(conclusion), "https://github.com/owner/repo/actions/jobs/" + id, ImmutableList.of());
    }

    private static CiJob running(long id)
    {
        return new CiJob(id, 1, "job " + id, 1, "in_progress", Optional.empty(), "https://github.com/owner/repo/actions/jobs/" + id, ImmutableList.of());
    }

    private static PullRequest pullRequest(PullRequestDetail.CiStatus checks, boolean mergeable, String decision, Instant pushed)
    {
        return new PullRequest(7, "owner/repo", 7, "Retry the importer", "me", "https://github.com/owner/repo/pull/7", PUSHED, PUSHED,
                PullRequest.Origin.AUTHORED, ImmutableList.of(), ImmutableMap.of(), false, null, null, null, ImmutableList.of(), checks,
                4, 1, 0, "open", null, null, mergeable, mergeable ? "clean" : "dirty", pushed, "retry", null, null, null, decision);
    }
}
