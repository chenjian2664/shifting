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

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import com.google.common.util.concurrent.MoreExecutors;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnService;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentAutomation;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.StartAgentTurnCommand;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskState;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agenda.ItemTaskStarter;
import io.github.shiftinglabs.shifting.app.agent.IssueSourceInput;
import io.github.shiftinglabs.shifting.app.answers.ReviewAnswers;
import io.github.shiftinglabs.shifting.app.brief.BriefService;
import io.github.shiftinglabs.shifting.app.merge.AutoMergeService;
import io.github.shiftinglabs.shifting.app.review.AgentReviewProjection;
import io.github.shiftinglabs.shifting.app.review.AgentReviewService;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRead;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestService;
import io.github.shiftinglabs.shifting.app.service.rules.AgentRule;
import io.github.shiftinglabs.shifting.app.service.rules.AgentRuleService;
import io.github.shiftinglabs.shifting.app.service.rules.AgentRuleView;
import io.github.shiftinglabs.shifting.app.service.rules.InMemoryRuleRunStore;
import io.github.shiftinglabs.shifting.app.service.rules.RuleText;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply.Chore;
import io.github.shiftinglabs.shifting.core.domain.ArtifactBrief;
import io.github.shiftinglabs.shifting.core.domain.AssistantFollow;
import io.github.shiftinglabs.shifting.core.domain.DiffFile;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestDetail;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.RuleAuthorization;
import io.github.shiftinglabs.shifting.core.domain.RuleRun;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingFailure;
import io.github.shiftinglabs.shifting.core.hosting.HostingPullRequest;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.merge.AutoMerge;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.review.ReviewRun;
import io.github.shiftinglabs.shifting.core.review.ReviewStep;
import io.github.shiftinglabs.shifting.core.store.AssistantFollowStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.MockMakers;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.net.URI;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.OptionalLong;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;
import java.util.stream.Stream;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.core.SentWords.typed;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.AGREED;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.DISAGREED;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.EDITED;
import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.params.provider.Arguments.arguments;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestRuleWork
{
    private static final String SENT = "review-fix:held:prepare:1";
    private static final Instant AT = Instant.parse("2026-11-03T08:00:00Z");
    private static final String REVIEW_RULE = """
            ---
            name: Review PRs that need me
            when: review-requested
            does: review
            agrees-when: reviewed
            ---
            Review it for correctness first.
            """;
    private static final String MERGE_RULE = REVIEW_RULE.replace("review-requested", "pull-request-ready")
            .replace("does: review", "does: merge").replace("agrees-when: reviewed", "agrees-when: merged");
    private static final String TASK_RULE = """
            ---
            name: Start work on assigned issues
            when: issue-assigned
            does: task
            agrees-when: started-task
            ---
            Draft a plan.
            """;
    private static final String CHECK_RULE = """
            ---
            name: Check finished tasks
            when: task-ready
            does: check
            agrees-when: asked-for-changes
            ---
            Fix what makes each rule fail, then finish.
            """;
    private static final String FIX_RULE = """
            ---
            name: Hand off chores
            when: chore-waiting
            does: fix
            agrees-when: updated-branch
            ---
            Change only what the fix needs.
            """;

    private static final String ANSWER_RULE = """
            ---
            name: Answer reviewers
            when: reviewer-commented
            does: answer
            agrees-when: sent-answers
            ---
            Keep the replies short.
            """;

    private final AgentReviewService reviewer = mock(AgentReviewService.class);
    private final AgentReviewStore reviews = mock(AgentReviewStore.class);
    private final PullRequestService reads = mock(PullRequestService.class);
    private final PullRequestStore pullRequests = mock(PullRequestStore.class);
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final ItemTaskStarter starter = mock(ItemTaskStarter.class);
    private final InMemoryRuleRunStore runs = new InMemoryRuleRunStore();
    private final AgentRuleService rules = mock(AgentRuleService.class);
    private final AutoMergeService merges = mock(AutoMergeService.class);
    private final RuleLineOwnership lineOwnership = mock(RuleLineOwnership.class);
    private final AssistantFollowStore follows = mock(AssistantFollowStore.class);
    private final AgentTurnService turnService = mock(AgentTurnService.class);
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final BriefService briefs = mock(BriefService.class);
    private final CheckReruns reruns = mock(CheckReruns.class);
    private final ReviewAnswers answers = mock(ReviewAnswers.class);
    private final RuleWork work = work(MoreExecutors.newDirectExecutorService());
    private final RuleRun run = RuleRun.suggested("rule-1", "pr:21:requested:0", "acme/warehouse#21", "Fix the importer", AT).started("review:review-21");

    @Test
    void aPausedRuleCannotStartAfterReadPreparation()
    {
        RuleRun automatic = automatic("pr:21:head:head-1");
        prepareRepository();
        when(reads.prepareRead("ws1", "acme/warehouse", 21)).thenAnswer(invocation -> {
            when(rules.authorization("rule-1", 1)).thenReturn(Optional.empty());
            return null;
        });
        work.start(view("rule-1", REVIEW_RULE), automatic);
        assertThat(runs.findByRule("rule-1")).singleElement().extracting(RuleRun::outcome).isEqualTo(Optional.of(RuleRun.Outcome.CANCELLED));
        verify(reviewer, never()).startIfAbsent(anyString(), anyString(), anyInt(), anyString(), any());
        verifyNoInteractions(follows);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void onlyAcceptedAutomaticReviewsEnrollForAssistantAssessment(boolean automatic)
    {
        RuleRun requested = automatic ? automatic("pr:21:head:head-1") : RuleRun.suggested("rule-1", "pr:21:requested:0", "acme/warehouse#21", "Fix the importer", AT);
        prepareRepository();
        AgentReviewProjection projection = projection(false);
        when(reviewer.startIfAbsent(anyString(), anyString(), anyInt(), anyString(), any())).thenReturn(Optional.of(projection));
        RuleRun started = requested.started("review:review-21").finished(RuleRun.Outcome.STARTED);
        doAnswer(invocation -> {
            assertThat(runs.findByRule("rule-1")).containsExactly(requested.finished(RuleRun.Outcome.STARTING));
            return null;
        }).when(follows).save(any(AssistantFollow.class));

        work.start(view("rule-1", REVIEW_RULE), requested);

        assertThat(runs.findByRule("rule-1")).containsExactly(started);
        assertThat(runs.findByTurn("review-step:run-1:1")).contains(started);
        if (automatic) {
            verify(follows).save(AssistantFollow.ruleReview(projection.review().taskId(), AT, "Review it for correctness first.", started));
        }
        else {
            verifyNoInteractions(follows);
        }
    }

    @Test
    void aReviewCancelledAtAdmissionDoesNotEnrollForAssessment()
    {
        RuleRun automatic = automatic("pr:21:head:head-1");
        prepareRepository();
        when(reviewer.startIfAbsent(anyString(), anyString(), anyInt(), anyString(), any())).thenReturn(Optional.empty());

        work.start(view("rule-1", REVIEW_RULE), automatic);

        assertThat(runs.findByRule("rule-1")).singleElement().extracting(RuleRun::outcome).isEqualTo(Optional.of(RuleRun.Outcome.CANCELLED));
        verifyNoInteractions(follows);
    }

    @Test
    void anUncertainReviewStartIsDurableAndNeverReplayed()
    {
        RuleRun automatic = automatic("pr:21:head:head-1");
        prepareRepository();
        when(reviewer.startIfAbsent(anyString(), anyString(), anyInt(), anyString(), any())).thenAnswer(invocation -> {
            assertThat(runs.findByRule("rule-1")).singleElement().extracting(RuleRun::outcome).isEqualTo(Optional.of(RuleRun.Outcome.STARTING));
            assertThat(invocation.<BooleanSupplier>getArgument(4).getAsBoolean()).isTrue();
            throw new IllegalStateException("Startup result was not saved");
        });
        work.start(view("rule-1", REVIEW_RULE), automatic);
        RuleRun unknown = runs.findByRule("rule-1").getFirst();
        assertThat(unknown.outcome()).contains(RuleRun.Outcome.UNKNOWN);
        assertThat(unknown.skipped()).hasValueSatisfying(reason -> assertThat(reason).contains("may have started"));
        work.start(view("rule-1", REVIEW_RULE), automatic);
        verify(reviewer, times(1)).startIfAbsent(anyString(), anyString(), anyInt(), anyString(), any());
        assertThat(work.starting(automatic)).isFalse();
        verify(follows, never()).save(any(AssistantFollow.class));
    }

    @Test
    void automaticUpdatesRequireAnUnpausedReviewPreviouslyStartedByThisRule()
    {
        RuleRun automatic = automatic("pr:21:head:head-2");
        AgentRuleView updated = view("rule-1", REVIEW_RULE.replace("review-requested", "pull-request-updated"));
        prepareRepository();
        AgentReview existing = review(false);
        AgentReviewProjection projection = projection(existing);
        when(reviews.findOpenReview("ws1", "acme/warehouse", 21)).thenReturn(Optional.of(existing));
        assertThat(work.cannotStart(updated, automatic)).contains("Already has a review");

        runs.save(run);
        assertThat(work.cannotStart(updated, automatic)).isEmpty();
        when(reviewer.updateIfUnpaused(eq("review-21"), any())).thenAnswer(invocation -> {
            assertThat(runs.findByRule("rule-1")).anySatisfy(saved -> {
                assertThat(saved.key()).isEqualTo(automatic.key());
                assertThat(saved.work()).contains("review:review-21");
                assertThat(saved.outcome()).contains(RuleRun.Outcome.STARTING);
            });
            assertThat(invocation.<BooleanSupplier>getArgument(1).getAsBoolean()).isTrue();
            return Optional.of(projection);
        });
        work.start(updated, automatic);
        assertThat(runs.findByRule("rule-1")).contains(automatic.started("review:review-21").finished(RuleRun.Outcome.STARTED));
        verify(follows).save(AssistantFollow.ruleReview(projection.review().taskId(), AT, "Review it for correctness first.",
                automatic.started("review:review-21").finished(RuleRun.Outcome.STARTED)));

        when(reviews.findOpenReview("ws1", "acme/warehouse", 21)).thenReturn(Optional.of(review(true)));
        assertThat(work.cannotStart(updated, automatic("pr:21:head:head-3"))).contains("Already has a review");
        verify(reviewer, times(1)).updateIfUnpaused(eq("review-21"), any());
    }

    @Test
    void aReviewInAnotherWorkspaceForTheSameHostingRepositoryPreventsAnotherStart()
    {
        RuleRun requested = automatic("pr:21:head:head-2");
        AgentRuleView rule = view("rule-1", REVIEW_RULE);
        prepareRepository();
        when(workspaces.findAll()).thenReturn(ImmutableList.of(forkWorkspace(), workspace()));
        when(workspaces.findHostingRepositoryId("fork")).thenReturn(Optional.of(70L));
        when(reviews.findOpenReview("ws1", "acme/warehouse", 21)).thenReturn(Optional.of(review(false)));

        assertThat(work.cannotStart(rule, requested)).contains("Already has a review");
        work.start(rule, requested);

        assertThat(runs.findByRule("rule-1")).containsExactly(requested.skip("Already has a review"));
        verifyNoInteractions(reviewer, follows);
    }

    @Test
    void anAutomaticFollowUpKeepsTheExistingReviewsWorkspaceWhenTheWatchOrderChanges()
    {
        RuleRun requested = automatic("pr:21:head:head-2");
        AgentRuleView rule = view("rule-1", REVIEW_RULE.replace("review-requested", "pull-request-updated"));
        prepareRepository();
        when(workspaces.findAll()).thenReturn(ImmutableList.of(forkWorkspace(), workspace()));
        when(workspaces.findHostingRepositoryId("fork")).thenReturn(Optional.of(70L));
        AgentReview existing = review(false);
        AgentReviewProjection projection = projection(existing);
        when(reviews.findOpenReview("ws1", "acme/warehouse", 21)).thenReturn(Optional.of(existing));
        when(reviewer.updateIfUnpaused(eq("review-21"), any())).thenReturn(Optional.of(projection));
        runs.save(run);

        work.start(rule, requested);

        verify(reads).prepareRead("ws1", "acme/warehouse", 21);
        verify(reviewer, never()).startIfAbsent(anyString(), anyString(), anyInt(), anyString(), any());
        assertThat(runs.findByRule("rule-1")).contains(requested.started("review:review-21").finished(RuleRun.Outcome.STARTED));
    }

    @Test
    void aMatchingPathInAWorkspaceBoundToADifferentHostingRepositoryIsIgnored()
    {
        RuleRun requested = automatic("pr:21:head:head-2");
        prepareRepository();
        when(workspaces.findAll()).thenReturn(ImmutableList.of(forkWorkspace(), workspace()));
        when(workspaces.findHostingRepositoryId("fork")).thenReturn(Optional.of(71L));
        AgentReviewProjection projection = projection(false);
        when(reviewer.startIfAbsent(eq("ws1"), anyString(), anyInt(), anyString(), any())).thenReturn(Optional.of(projection));

        work.start(view("rule-1", REVIEW_RULE), requested);

        verify(reviews, never()).findOpenReview(eq("fork"), anyString(), anyInt());
        verify(reads).prepareRead("ws1", "acme/warehouse", 21);
        assertThat(runs.findByRule("rule-1")).containsExactly(requested.started("review:review-21").finished(RuleRun.Outcome.STARTED));
    }

    @Test
    void interruptedReviewUpdatesBecomeUnknownWithoutRunningAgain()
    {
        RuleRun automatic = automatic("pr:21:head:head-2").started("review:review-21").finished(RuleRun.Outcome.STARTING);
        runs.save(automatic);
        work.start(view("rule-1", REVIEW_RULE), automatic);
        assertThat(runs.findByRule("rule-1")).containsExactly(automatic.finished(RuleRun.Outcome.UNKNOWN));
        verify(reviewer, never()).updateIfUnpaused(anyString(), any());
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void anEnrolledReviewRecoversItsExactStartReceiptWithoutReplaying(boolean update)
    {
        RuleRun requested = automatic("pr:21:head:head-2");
        RuleRun pending = (update ? requested.started("review:review-21") : requested).finished(RuleRun.Outcome.STARTING);
        RuleRun started = requested.started("review:review-21").finished(RuleRun.Outcome.STARTED);
        RuleRun otherHead = automatic("pr:21:head:head-1").started("review:review-21").finished(RuleRun.Outcome.STARTED);
        runs.save(pending);
        when(follows.follows()).thenReturn(ImmutableList.of(AssistantFollow.ruleReview("other-task", AT, "Earlier head", otherHead),
                AssistantFollow.ruleReview("review-task", AT, "Review it for correctness first.", started)));

        work.reconcileInterruptedReview(pending);

        assertThat(runs.findByRule("rule-1")).containsExactly(started);
        verifyNoInteractions(reviewer);
    }

    @Test
    void aRejectedDispatchDoesNotLeaveTheRunStartingForever()
    {
        ExecutorService executor = mock(ExecutorService.class);
        doThrow(new RejectedExecutionException("Stopping")).when(executor).execute(any());
        RuleWork rejected = work(executor);
        assertThatThrownBy(() -> rejected.start(view("rule-1", REVIEW_RULE), run)).isInstanceOf(RejectedExecutionException.class);
        assertThat(rejected.starting(run)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void acceptedMergesReconcileWithoutAnyCurrentRuleOrPermissionToSendAgain(boolean receiptSaved)
    {
        RuleRun queued = RuleRun.automatic(new RuleAuthorization("removed-rule", "Merge approved PRs", 4),
                "pr:21:rule:4:ready:head-1", "acme/warehouse#21", "Fix the importer", AT).started("pr:21").finished(RuleRun.Outcome.QUEUED);
        prepareRepository();
        when(merges.mergeAuthorized(any(), any(), eq("head-1"), eq("removed-rule:" + queued.key()), any(), any())).thenAnswer(invocation -> {
            assertThat(invocation.<BooleanSupplier>getArgument(5).getAsBoolean()).isFalse();
            return AutoMerge.waiting("pr:21", "head-1", "Checking").started(AT).ended(AutoMerge.Outcome.MERGED, "Merged");
        });

        // Even a stale caller passing an edited rule cannot reinterpret the accepted merge as a review.
        if (receiptSaved) {
            work.start(view("removed-rule", REVIEW_RULE), queued);
        }
        else {
            work.reconcileMerge(RuleRun.automatic(queued.authorization().orElseThrow(), queued.key(), queued.subject(), queued.title(), AT));
        }

        assertThat(runs.findByRule("removed-rule")).containsExactly(queued.finished(RuleRun.Outcome.MERGED));
        verifyNoInteractions(reviewer);
    }

    @Test
    void aMergeRechecksFreshMetadataFilesAndOwnedLinesAtTheProviderBoundary()
    {
        RuleRun automatic = automatic("pr:21:rule:1:ready:head-1");
        AgentRuleView merge = view("rule-1", """
                ---
                name: Merge approved storage changes
                when: pull-request-ready
                repositories: [acme/warehouse]
                labels: [ready]
                authors: [@me]
                paths: [src/storage/**]
                owned-lines: true
                does: merge
                agrees-when: merged
                ---
                Merge after approval and passing checks.
                """);
        prepareRepository();
        PullRequestRead route = mock(PullRequestRead.class, withSettings().mockMaker(MockMakers.INLINE));
        when(route.login()).thenReturn("viewer");
        when(reads.attentionRead(pullRequest())).thenReturn(route);
        PullRequestDetail fresh = mock(PullRequestDetail.class, withSettings().mockMaker(MockMakers.INLINE));
        when(fresh.repo()).thenReturn("acme/warehouse");
        when(fresh.author()).thenReturn("viewer");
        when(fresh.labels()).thenReturn(ImmutableList.of(new PullRequestDetail.Label("ready", "000000")));
        when(fresh.headSha()).thenReturn("head-1");
        when(fresh.baseRef()).thenReturn("main");
        DiffFile storage = new DiffFile("src/storage/Pages.java", "modified", 1, 1, "@@ -1 +1 @@\n-old\n+new\n");
        when(merges.mergeAuthorized(eq(route), any(), eq("head-1"), eq("rule-1:" + automatic.key()), any(), any())).thenAnswer(invocation -> {
            Predicate<PullRequestDetail> matches = invocation.getArgument(4);
            when(reads.getValidatedPullRequestDiffFiles(route, "head-1")).thenReturn(ImmutableList.of(new DiffFile("docs/readme.md", "modified", 1, 0, "")));
            assertThat(matches.test(fresh)).isFalse();
            when(reads.getValidatedPullRequestDiffFiles(route, "head-1")).thenReturn(ImmutableList.of(storage));
            assertThat(matches.test(fresh)).isFalse();
            when(lineOwnership.touches(workspace(), route, "head-1", "main", ImmutableList.of(storage))).thenReturn(true);
            assertThat(matches.test(fresh)).isTrue();
            // Whose lines they are cannot be told once the repository is not watched.
            when(workspaces.findAll()).thenReturn(ImmutableList.of());
            assertThat(matches.test(fresh)).isFalse();
            when(fresh.labels()).thenReturn(ImmutableList.of());
            assertThat(matches.test(fresh)).isFalse();
            assertThat(invocation.<BooleanSupplier>getArgument(5).getAsBoolean()).isTrue();
            return AutoMerge.waiting("pr:21", "head-1", "Scope no longer matches");
        });

        work.start(merge, automatic);

        assertThat(runs.findByRule("rule-1")).containsExactly(automatic.started("pr:21").finished(RuleRun.Outcome.WAITING));
        verify(reads, times(4)).getValidatedPullRequestDiffFiles(route, "head-1");
    }

    @Test
    void aWatchedRepositoryMustMatchThePullRequestsHostingServer()
    {
        assertThat(RuleWork.watchedWorkspace(pullRequest(), workspace())).isTrue();
        HostingServer another = new HostingServer(HostingServer.GITHUB_COM.provider(), URI.create("https://code.example.com"), URI.create("https://code.example.com/api/v3"));
        assertThat(RuleWork.watchedWorkspace(pullRequest(), workspace(another))).isFalse();
    }

    @Test
    void aMergeBoundaryFailureKeepsTheOutcomeUnknownAndRecoverable()
    {
        RuleRun automatic = automatic("pr:21:rule:1:ready:head-1");
        AgentRuleView merge = view("rule-1", MERGE_RULE);
        prepareRepository();
        when(merges.sent(21, "rule-1:" + automatic.key())).thenReturn(true);
        when(merges.mergeAuthorized(any(), any(), anyString(), anyString(), any(), any()))
                .thenThrow(new IllegalStateException("The accepted response could not be saved"));

        work.start(merge, automatic);

        assertThat(runs.pendingAutomatic()).containsExactly(automatic.started("pr:21").finished(RuleRun.Outcome.UNKNOWN));
    }

    private static Stream<RuntimeException> shortFailures()
    {
        return Stream.of(new HostingFailure(HostingFailure.Kind.UNAVAILABLE, "GitHub is temporarily unavailable"),
                new HostingFailure(HostingFailure.Kind.RATE_LIMITED, "GitHub rate limit reached"),
                new ResourceAccessException("offline", new IOException("Connection refused")),
                new RestClientException("Error while extracting response", new IOException("Connection reset")),
                new ResponseStatusException(HttpStatus.BAD_GATEWAY, "GitHub could not read the pull request"),
                new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS),
                new ResponseStatusException(HttpStatus.CONFLICT, "Pull request changed while fetching its diff; refresh again"));
    }

    @ParameterizedTest
    @MethodSource("shortFailures")
    void aMergeWaitsWhileTheHostCannotBeReadAndGoesOnOnceItCan(RuntimeException failure)
    {
        RuleRun automatic = automatic("pr:21:rule:1:ready:head-1");
        RuleRun waiting = automatic.started("pr:21").finished(RuleRun.Outcome.WAITING);
        prepareRepository();
        when(merges.mergeAuthorized(any(), any(), anyString(), anyString(), any(), any())).thenThrow(failure, failure)
                .thenReturn(AutoMerge.waiting("pr:21", "head-1", "Checking").ended(AutoMerge.Outcome.MERGED, "Merged"));

        work.start(view("rule-1", MERGE_RULE), automatic);
        assertThat(runs.pendingAutomatic()).containsExactly(waiting);
        work.start(view("rule-1", MERGE_RULE), waiting);
        assertThat(runs.pendingAutomatic()).containsExactly(waiting);

        work.start(view("rule-1", MERGE_RULE), waiting);
        assertThat(runs.findByRule("rule-1")).containsExactly(automatic.started("pr:21").finished(RuleRun.Outcome.MERGED));
    }

    @Test
    void aMergeWhoseLookTheClosingAppCutOffWaitsForTheNextStart()
    {
        RuleRun automatic = automatic("pr:21:rule:1:ready:head-1");
        prepareRepository();
        when(reads.attentionRead(pullRequest())).thenAnswer(ignored -> {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("The read was cut off");
        });

        work.start(view("rule-1", MERGE_RULE), automatic);

        assertThat(Thread.interrupted()).isTrue();
        assertThat(runs.pendingAutomatic()).containsExactly(automatic.started("pr:21").finished(RuleRun.Outcome.WAITING));
    }

    private static Stream<Arguments> lastingFailures()
    {
        return Stream.of(arguments(new HostingFailure(HostingFailure.Kind.FORBIDDEN, "GitHub denied access with this account"), "GitHub denied access with this account"),
                arguments(new HostingFailure(HostingFailure.Kind.AUTHENTICATION_REQUIRED, "GitHub authentication is required"), "GitHub authentication is required"),
                arguments(new ResponseStatusException(HttpStatus.NOT_FOUND, "Not Found"), "Not Found"),
                arguments(new IllegalStateException("The change is too large to check line ownership automatically"),
                        "The change is too large to check line ownership automatically"));
    }

    @ParameterizedTest
    @MethodSource("lastingFailures")
    void aMergeThatCannotGoOnEndsWithTheReason(RuntimeException failure, String reason)
    {
        RuleRun automatic = automatic("pr:21:rule:1:ready:head-1");
        prepareRepository();
        when(reads.attentionRead(pullRequest())).thenThrow(failure);

        work.start(view("rule-1", MERGE_RULE), automatic);

        assertThat(runs.findByRule("rule-1")).containsExactly(automatic.skip("Could not merge it: " + reason).finished(RuleRun.Outcome.FAILED));
        assertThat(runs.pendingAutomatic()).isEmpty();
    }

    @Test
    void aMergeThatEndedWithoutMergingKeepsWhy()
    {
        RuleRun automatic = automatic("pr:21:rule:1:ready:head-1");
        AutoMerge checking = AutoMerge.waiting("pr:21", "head-1", "Checking");
        prepareRepository();
        when(merges.mergeAuthorized(any(), any(), anyString(), anyString(), any(), any()))
                .thenReturn(checking.ended(AutoMerge.Outcome.FAILED, "At least 1 approving review is required"),
                        checking.ended(AutoMerge.Outcome.CANCELLED, "A new push came before the merge"));

        work.start(view("rule-1", MERGE_RULE), automatic);
        assertThat(runs.findByRule("rule-1")).containsExactly(
                automatic.skip("Could not merge it: At least 1 approving review is required").finished(RuleRun.Outcome.FAILED));

        work.start(view("rule-1", MERGE_RULE), automatic);
        assertThat(runs.findByRule("rule-1")).containsExactly(automatic.skip("A new push came before the merge").finished(RuleRun.Outcome.CANCELLED));
    }

    @Test
    void aChoreNeedsAWatchedRepositoryAndAMergeOnlyToTellWhoseLinesItChanges()
    {
        AgentRuleView merge = view("rule-1", MERGE_RULE);
        AgentRuleView ownLines = view("rule-1", MERGE_RULE.replace("does: merge", "owned-lines: true\ndoes: merge"));
        AgentRuleView fix = view("rule-1", FIX_RULE);
        RuleRun ready = automatic("pr:21:rule:1:ready:head-1");
        RuleRun chore = automatic("pr:21:rule:1:chore:failing:0");
        assertThat(work.cannotStart(merge, ready)).contains("The pull request is gone");

        prepareRepository();
        assertThat(work.cannotStart(merge, ready)).isEmpty();
        assertThat(work.cannotStart(ownLines, ready)).isEmpty();
        assertThat(work.cannotStart(fix, chore)).isEmpty();

        when(workspaces.findAll()).thenReturn(ImmutableList.of());
        assertThat(work.cannotStart(merge, ready)).isEmpty();
        assertThat(work.cannotStart(ownLines, ready)).contains("Not in a watched repository");
        assertThat(work.cannotStart(fix, chore)).contains("Not in a watched repository");
    }

    @Test
    void aMergeInARepositoryNobodyWatchesGoesTheWayTheQueueOpensIt()
    {
        RuleRun automatic = automatic("pr:21:rule:1:ready:head-1");
        prepareRepository();
        when(workspaces.findAll()).thenReturn(ImmutableList.of());
        PullRequestRead route = mock(PullRequestRead.class, withSettings().mockMaker(MockMakers.INLINE));
        when(reads.attentionRead(pullRequest())).thenReturn(route);
        when(merges.mergeAuthorized(eq(route), eq(pullRequest()), eq("head-1"), eq("rule-1:" + automatic.key()), any(), any()))
                .thenReturn(AutoMerge.waiting("pr:21", "head-1", "Checking").ended(AutoMerge.Outcome.MERGED, "Merged"));

        work.start(view("rule-1", MERGE_RULE), automatic);

        assertThat(runs.findByRule("rule-1")).containsExactly(automatic.started("pr:21").finished(RuleRun.Outcome.MERGED));
    }

    @Test
    void aSavedMergeWhosePullRequestIsGoneEndsUnlessItWasSent()
    {
        RuleRun unknown = automatic("pr:21:rule:1:ready:head-1").started("pr:21").finished(RuleRun.Outcome.UNKNOWN);

        work.reconcileMerge(unknown);

        assertThat(runs.findByRule("rule-1")).containsExactly(unknown.skip("The pull request is gone").finished(RuleRun.Outcome.CANCELLED));
        assertThat(runs.pendingAutomatic()).isEmpty();
        verify(merges, never()).mergeAuthorized(any(), any(), any(), any(), any(), any());

        // One that was sent still owes its result.
        when(merges.sent(21, "rule-1:" + unknown.key())).thenReturn(true);
        work.reconcileMerge(unknown);
        assertThat(runs.pendingAutomatic()).containsExactly(unknown);
    }

    @Test
    void aReviewAgreesWhenAFindingIsPostedAsWrittenAndIsEditedWhenTheUserReviewsThemselvesAfterIt()
    {
        Optional<Instant> finished = Optional.of(AT.plusSeconds(600));
        assertThat(RuleWork.judge(run, new RuleWork.ReviewSeen(true, true, 3, finished, true, Optional.empty())).verdict()).isEqualTo(AGREED);
        assertThat(RuleWork.judge(run, new RuleWork.ReviewSeen(true, false, 3, finished, true, Optional.of(AT.plusSeconds(900)))).verdict()).isEqualTo(EDITED);
        assertThat(RuleWork.judge(run, new RuleWork.ReviewSeen(true, false, 3, finished, true, Optional.of(AT.plusSeconds(300))))).isEqualTo(run);
        assertThat(RuleWork.judge(run, new RuleWork.ReviewSeen(false, false, 3, finished, true, Optional.empty())).verdict()).isEqualTo(DISAGREED);
        assertThat(RuleWork.judge(run, new RuleWork.ReviewSeen(true, false, 0, Optional.empty(), false, Optional.empty()))).isEqualTo(run);
        assertThat(RuleWork.judge(run, new RuleWork.ReviewSeen(true, false, 0, finished, true, Optional.empty())).skipped()).contains("Found nothing");
        assertThat(RuleWork.judge(run, new RuleWork.ReviewSeen(true, false, 0, finished, false, Optional.empty())).skipped()).contains("The review did not finish");
    }

    @Test
    void aTaskAgreesWhenKeptAsItIsIsEditedWhenSteeredAndDisagreesWhenDropped()
    {
        assertThat(RuleWork.judge(run, new RuleWork.TaskSeen(false, false, true)).verdict()).isEqualTo(AGREED);
        assertThat(RuleWork.judge(run, new RuleWork.TaskSeen(false, true, true)).verdict()).isEqualTo(EDITED);
        assertThat(RuleWork.judge(run, new RuleWork.TaskSeen(true, true, true)).verdict()).isEqualTo(DISAGREED);
        assertThat(RuleWork.judge(run, new RuleWork.TaskSeen(false, false, false))).isEqualTo(run);
    }

    @Test
    void startsALocalCommitTaskForAnAssignedIssueUnderAnIdItCanFindAgain()
    {
        RuleRun issue = RuleRun.suggested("rule-2", "issue:900:github.com", "acme/warehouse#12", "Fix the importer", AT);
        String key = "rule:rule-2:issue:900:github.com";
        TaskId taskId = new TaskId(UUID.nameUUIDFromBytes(key.getBytes(UTF_8)));
        ItemTaskStarter.Start start = new ItemTaskStarter.Start("ws1", typed("Implement Fix the importer"), Optional.empty(), Optional.empty(), Optional.empty());
        AgentTask task = created(taskId, Optional.of("ws1"), true, "Fix the importer", new AgentLaneId("claude"), new RepositoryIdentity("acme", "warehouse"),
                Path.of("/tmp/rule-work"), AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), AT);
        when(starter.item("issue:acme/warehouse#12")).thenReturn(start);
        when(starter.start(any(), any(), any(), anyString(), any(DevelopmentAutomation.class)))
                .thenReturn(Optional.of(new ItemTaskStarter.Started(task, true, "Claude", DevelopmentAutomation.COMMIT_ONLY)));

        work.start(view("rule-2", TASK_RULE), issue);
        verify(starter).start(eq(start.saying(start.message().followedBy("\n\nDraft a plan."))), eq(Optional.empty()), eq(taskId), eq(key), eq(DevelopmentAutomation.COMMIT_ONLY));
        assertThat(runs.findByRule("rule-2")).containsExactly(issue.started("task:" + taskId));
        assertThat(work.starting(issue)).isFalse();

        when(starter.start(any(), any(), any(), anyString(), any(DevelopmentAutomation.class)))
                .thenReturn(Optional.of(new ItemTaskStarter.Started(task, false, "Claude", DevelopmentAutomation.COMMIT_ONLY)));
        work.start(view("rule-2", TASK_RULE), issue);
        assertThat(runs.findByRule("rule-2")).containsExactly(issue.skip("Already has a task"));
        when(starter.start(any(), any(), any(), anyString(), any(DevelopmentAutomation.class))).thenReturn(Optional.empty());
        work.start(view("rule-2", TASK_RULE), issue);
        assertThat(runs.findByRule("rule-2")).containsExactly(issue.skip("The agent is not ready"));
    }

    @Test
    void neverStartsAgainOnAnItemThatHadATaskNorOpensFinishedWork()
    {
        RuleRun issue = RuleRun.suggested("rule-2", "issue:900:github.com", "acme/warehouse#12", "Fix the importer", AT);
        when(starter.item("issue:acme/warehouse#12")).thenReturn(new ItemTaskStarter.Start("ws1", typed("Implement Fix the importer"),
                Optional.of(new IssueSourceInput(900, 12, AT, Optional.of("ended-task"))), Optional.empty(), Optional.empty()));
        work.start(view("rule-2", TASK_RULE), issue);
        assertThat(runs.findByRule("rule-2")).containsExactly(issue.skip("Already has a task"));

        when(starter.item("issue:acme/warehouse#12")).thenReturn(new ItemTaskStarter.Start("ws1", typed("Implement Fix the importer"),
                Optional.of(new IssueSourceInput(900, 12, AT, Optional.empty())), Optional.empty(), Optional.empty()));
        when(starter.finished("issue:acme/warehouse#12")).thenReturn(true);
        work.start(view("rule-2", TASK_RULE), issue);
        assertThat(runs.findByRule("rule-2")).containsExactly(issue.skip("The work is already done"));
        verify(starter, never()).start(any(), any(), any(), anyString(), any(DevelopmentAutomation.class));
    }

    @Test
    void aFixIsPreparedInThePullRequestsTaskAndJudgedByWhatTheUserMakesOfIt()
    {
        PullRequest failing = own(PullRequestDetail.CiStatus.FAILING);
        when(workspaces.findAll()).thenReturn(ImmutableList.of(workspace()));
        when(pullRequests.findById(21)).thenReturn(Optional.of(failing));
        AgentRuleView rule = view("rule-1", FIX_RULE);
        RuleRun chore = RuleRun.suggested("rule-1", "pr:21:chore:failing:0", "acme/warehouse#21", "Fix the importer", AT);
        when(answers.cannotMend("ws1", failing, AT)).thenReturn(Optional.of("Its task is at work"), Optional.empty());
        assertThat(work.cannotStart(rule, chore)).contains("Its task is at work");
        assertThat(work.cannotStart(rule, chore)).isEmpty();

        TaskId taskId = TaskId.random();
        when(answers.mend("ws1", failing, Chore.FAILING_CHECKS, AT, "Change only what the fix needs.", Optional.empty()))
                .thenReturn(new ReviewAnswers.Start(Optional.of(new ReviewAnswers.Given(taskId, AT.getEpochSecond(), "its failing checks", SENT)), Optional.empty()));
        work.start(rule, chore);
        RuleRun started = chore.started("fix:" + taskId + ":" + AT.getEpochSecond()).because("its failing checks");
        assertThat(runs.findByRule("rule-1")).containsExactly(started);
        // Its card is the one that asks for the push.
        assertThat(work.resultTask(started)).isEmpty();
        verifyNoInteractions(turnService);

        // Deleted with its task, there is nothing left to judge.
        assertThat(work.judge(started)).isEqualTo(started.skip("Its task was deleted"));
        AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        when(tasks.find(taskId)).thenReturn(Optional.of(task));
        assertThat(work.judge(started)).isEqualTo(started);
        when(answers.outcome(taskId, AT.getEpochSecond())).thenReturn(Optional.of(new ReviewAnswers.Outcome(true, false, false, Optional.empty())),
                Optional.of(new ReviewAnswers.Outcome(true, true, false, Optional.empty())),
                Optional.of(new ReviewAnswers.Outcome(false, false, false, Optional.of("You did not send it"))),
                Optional.of(new ReviewAnswers.Outcome(false, false, false, Optional.of("The pull request no longer needs it"))));
        assertThat(work.judge(started).verdict()).isEqualTo(AGREED);
        assertThat(work.judge(started).verdict()).isEqualTo(EDITED);
        assertThat(work.judge(started).verdict()).isEqualTo(DISAGREED);
        assertThat(work.judge(started)).isEqualTo(started.skip("The pull request no longer needs it"));

        // The user fixed it themselves before the work started.
        when(pullRequests.findById(21)).thenReturn(Optional.of(own(PullRequestDetail.CiStatus.PASSING)));
        work.start(rule, chore);
        assertThat(runs.findByRule("rule-1")).containsExactly(chore.skip("Nothing to fix any more"));
    }

    @Test
    void aFixTheUserHandedToTheRuleGoesOnWithItsAuthority()
    {
        PullRequest conflicting = own(PullRequestDetail.CiStatus.PASSING, false);
        when(workspaces.findAll()).thenReturn(ImmutableList.of(workspace()));
        when(pullRequests.findById(21)).thenReturn(Optional.of(conflicting));
        RuleRun chore = automatic("pr:21:rule:1:chore:conflict:0");
        TaskId taskId = TaskId.random();
        when(answers.mend("ws1", conflicting, Chore.CONFLICT, AT, "Change only what the fix needs.", chore.authorization()))
                .thenReturn(new ReviewAnswers.Start(Optional.of(new ReviewAnswers.Given(taskId, AT.getEpochSecond(), "its conflict with main", SENT)), Optional.empty()));

        work.start(view("rule-1", FIX_RULE), chore);

        assertThat(runs.findByRule("rule-1")).containsExactly(chore.started("fix:" + taskId + ":" + AT.getEpochSecond()).because("its conflict with main")
                .finished(RuleRun.Outcome.STARTED));
        verifyNoInteractions(turnService);
    }

    @Test
    void answersTheUserHandedToTheRuleGoOnWithItsAuthority()
    {
        PullRequest pr = own(PullRequestDetail.CiStatus.PASSING);
        when(workspaces.findAll()).thenReturn(ImmutableList.of(workspace()));
        when(pullRequests.findById(21)).thenReturn(Optional.of(pr));
        RuleRun commented = automatic("pr:21:rule:1:comments:501");
        TaskId taskId = TaskId.random();
        when(answers.start("ws1", pr, "Keep the replies short.", commented.authorization()))
                .thenReturn(new ReviewAnswers.Start(Optional.of(new ReviewAnswers.Given(taskId, 501, "1 comment by riley", SENT)), Optional.empty()));

        work.start(view("rule-1", ANSWER_RULE), commented);

        assertThat(runs.findByRule("rule-1")).containsExactly(commented.started("answers:" + taskId + ":501").because("1 comment by riley").finished(RuleRun.Outcome.STARTED));
    }

    @Test
    void answersToReviewersAreJudgedByWhatTheUserMakesOfThem()
    {
        PullRequest pr = own(PullRequestDetail.CiStatus.PASSING);
        when(workspaces.findAll()).thenReturn(ImmutableList.of(workspace()));
        when(pullRequests.findById(21)).thenReturn(Optional.of(pr));
        AgentRuleView rule = view("rule-1", ANSWER_RULE);
        RuleRun commented = RuleRun.suggested("rule-1", "pr:21:comments:501", "acme/warehouse#21", "Fix the importer", AT);
        when(answers.cannotStart("ws1", pr, AT)).thenReturn(Optional.of("You took it up in its task"));
        assertThat(work.cannotStart(rule, commented)).contains("You took it up in its task");
        when(answers.start("ws1", pr, "Keep the replies short.", Optional.empty()))
                .thenReturn(new ReviewAnswers.Start(Optional.empty(), Optional.of("Its task has commits you have not pushed")));
        work.start(rule, commented);
        assertThat(runs.findByRule("rule-1")).containsExactly(commented.skip("Its task has commits you have not pushed"));

        TaskId taskId = TaskId.random();
        when(answers.start("ws1", pr, "Keep the replies short.", Optional.empty()))
                .thenReturn(new ReviewAnswers.Start(Optional.of(new ReviewAnswers.Given(taskId, 501, "3 comments by kenji-mori", SENT)), Optional.empty()));
        work.start(rule, commented);
        RuleRun started = commented.started("answers:" + taskId + ":501").because("3 comments by kenji-mori");
        assertThat(runs.findByRule("rule-1")).containsExactly(started);
        // The task can tell which rule its message came from, and for what.
        assertThat(runs.findByTurn(SENT)).contains(started);

        when(answers.outcome(taskId, 501)).thenReturn(Optional.of(new ReviewAnswers.Outcome(true, false, false, Optional.empty())),
                Optional.of(new ReviewAnswers.Outcome(true, true, false, Optional.empty())),
                Optional.of(new ReviewAnswers.Outcome(false, false, false, Optional.of("You did not send it"))),
                Optional.of(new ReviewAnswers.Outcome(false, false, false, Optional.of("You pushed your own change"))));
        assertThat(work.judge(started).verdict()).isEqualTo(RuleRun.Verdict.AGREED);
        assertThat(work.judge(started).verdict()).isEqualTo(RuleRun.Verdict.EDITED);
        assertThat(work.judge(started).verdict()).isEqualTo(RuleRun.Verdict.DISAGREED);
        assertThat(work.judge(started)).isEqualTo(started.skip("You pushed your own change"));
    }

    @Test
    void whileWorkWaitsForTheUsersClickNoRuleMergesThePullRequest()
    {
        PullRequest pr = own(PullRequestDetail.CiStatus.PASSING);
        when(workspaces.findAll()).thenReturn(ImmutableList.of(workspace()));
        when(pullRequests.findById(21)).thenReturn(Optional.of(pr));
        when(answers.waiting(pr)).thenReturn(true);
        RuleRun ready = automatic("pr:21:rule:1:ready:head-1");

        work.start(view("rule-1", MERGE_RULE), ready);

        assertThat(runs.findByRule("rule-1")).containsExactly(ready.started("pr:21").finished(RuleRun.Outcome.WAITING));
        verify(merges, never()).mergeAuthorized(any(), any(), anyString(), anyString(), any(), any());
    }

    @Test
    void anActivatedCheckSendsTheTaskBackWithTheRulesItsWorkBreaksTwiceAtMost()
    {
        TaskId taskId = new TaskId(UUID.randomUUID());
        AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        when(task.state()).thenReturn(TaskState.OPEN);
        when(task.archivedAt()).thenReturn(Optional.empty());
        when(task.workspaceId()).thenReturn(Optional.of("ws1"));
        when(task.version()).thenReturn(3L);
        when(task.worktreeMutationClaim()).thenReturn(Optional.empty());
        when(tasks.find(taskId)).thenReturn(Optional.of(task));
        AgentTurn sent = mock(AgentTurn.class, withSettings().mockMaker(MockMakers.INLINE));
        when(sent.id()).thenReturn(new TurnId(UUID.randomUUID()));
        when(turnService.start(any(StartAgentTurnCommand.class))).thenReturn(sent);
        when(briefs.check("ws1", taskId.toString())).thenReturn(Optional.of(new BriefService.Check(ArtifactBrief.Verdict.NOT_GOOD,
                ImmutableList.of("New behavior and bug fixes come with tests: nothing tests RetryPolicy"))));

        RuleRun first = readyRun(taskId);
        work.start(view("rule-1", CHECK_RULE), first);
        ArgumentCaptor<StartAgentTurnCommand> started = ArgumentCaptor.forClass(StartAgentTurnCommand.class);
        verify(turnService).start(started.capture());
        assertThat(started.getValue().message()).isEqualTo(new SentWords("Shifting checked this work against your rules for a good pull request, and it is not good yet. "
                + "These rules fail:\n- New behavior and bug fixes come with tests: nothing tests RetryPolicy\n\n", "Fix what makes each rule fail, then finish.", ""));
        assertThat(started.getValue().idempotencyKey()).isEqualTo("rule:rule-1:" + first.key());
        assertThat(runs.findByRule("rule-1")).containsExactly(first.started("check:" + taskId).finished(RuleRun.Outcome.STARTED));

        // Its next ready work scores Good, so nothing goes back.
        when(briefs.check("ws1", taskId.toString())).thenReturn(Optional.of(new BriefService.Check(ArtifactBrief.Verdict.GOOD, ImmutableList.of())));
        RuleRun good = readyRun(taskId);
        work.start(view("rule-1", CHECK_RULE), good);
        assertThat(runs.findByRule("rule-1")).contains(good.skip("Good by your rules"));

        when(briefs.check("ws1", taskId.toString())).thenReturn(Optional.of(new BriefService.Check(ArtifactBrief.Verdict.NOT_GOOD, ImmutableList.of("No secrets"))));
        work.start(view("rule-1", CHECK_RULE), readyRun(taskId));
        RuleRun third = readyRun(taskId);
        work.start(view("rule-1", CHECK_RULE), third);
        assertThat(runs.findByRule("rule-1")).contains(third.skip("Sent back twice already; what still fails is yours"));
        verify(turnService, times(2)).start(any(StartAgentTurnCommand.class));

        // A task at work again, a closed one, and no rules to judge by send nothing either.
        RuleRun busy = readyRun(taskId);
        when(turns.findActive(taskId)).thenReturn(Optional.of(sent));
        work.start(view("rule-1", CHECK_RULE), busy);
        when(turns.findActive(taskId)).thenReturn(Optional.empty());
        when(task.state()).thenReturn(TaskState.COMPLETED);
        RuleRun closed = readyRun(taskId);
        work.start(view("rule-1", CHECK_RULE), closed);
        assertThat(runs.findByRule("rule-1")).contains(busy.skip("The task moved on"), closed.skip("The task is closed"));
        when(task.state()).thenReturn(TaskState.OPEN);
        RuleRun unruled = readyRun(new TaskId(UUID.randomUUID()));
        when(tasks.find(TaskId.valueOf(unruled.key().split(":")[1]))).thenReturn(Optional.of(task));
        when(briefs.check(eq("ws1"), anyString())).thenReturn(Optional.empty());
        work.start(view("rule-1", CHECK_RULE), unruled);
        assertThat(runs.findByRule("rule-1")).contains(unruled.skip("No rules to check it by"));
        verify(turnService, times(2)).start(any(StartAgentTurnCommand.class));
    }

    @Test
    void failedChecksAreLookedAtOnlyWhenTheyAreDue()
    {
        AgentRuleView rerun = view("rule-1", """
                ---
                name: Rerun failed checks
                when: checks-failed
                does: rerun
                agrees-when: reran-checks
                ---
                Once is enough.
                """);
        RuleRun failed = automatic("pr:21:rule:1:checks:0");
        work.start(rerun, failed);
        verify(reruns, never()).rerun(any(), any(), any());

        when(reruns.due(failed)).thenReturn(true);
        when(reruns.rerun(eq(rerun), eq(failed), any())).thenReturn(failed.finished(RuleRun.Outcome.WAITING));
        work.start(rerun, failed);
        assertThat(runs.findByRule("rule-1")).containsExactly(failed.finished(RuleRun.Outcome.WAITING));
    }

    /** An activated check's run for the task's newest ready work, under the key an activated rule's run has, with its version before the turn. */
    private RuleRun readyRun(TaskId taskId)
    {
        AgentTurn ready = mock(AgentTurn.class, withSettings().mockMaker(MockMakers.INLINE));
        TurnId turnId = new TurnId(UUID.randomUUID());
        when(ready.id()).thenReturn(turnId);
        when(turns.findLatestDevelopmentResults(ImmutableSet.of(taskId))).thenReturn(ImmutableMap.of(taskId, ready));
        return automatic("task:" + taskId + ":rule:1:" + turnId);
    }

    @Test
    void aReviewStartsOnlyInAWatchedRepositoryAndSaysWhyItCouldNotStart()
    {
        RuleRun requested = RuleRun.suggested("rule-1", "pr:21:requested:0", "acme/warehouse#21", "Fix the importer", AT);
        prepareRepository();
        when(workspaces.findAll()).thenReturn(ImmutableList.of());
        work.start(view("rule-1", REVIEW_RULE), requested);
        assertThat(runs.findByRule("rule-1")).containsExactly(requested.skip("Not in a watched repository"));

        when(workspaces.findAll()).thenReturn(ImmutableList.of(workspace()));
        when(reads.prepareRead("ws1", "acme/warehouse", 21)).thenThrow(new IllegalStateException("GitHub is offline"));
        work.start(view("rule-1", REVIEW_RULE), requested);
        assertThat(runs.findByRule("rule-1")).containsExactly(requested.skip("Could not start: GitHub is offline").finished(RuleRun.Outcome.FAILED));
    }

    private RuleWork work(ExecutorService executor)
    {
        return new RuleWork(reviewer, reviews, reads, pullRequests, workspaces, starter, tasks, turns, mock(TaskPullRequestOwnership.class), runs, executor, rules, merges,
                lineOwnership, follows, turnService, briefs, reruns, answers);
    }

    private RuleRun automatic(String key)
    {
        RuleAuthorization authorization = new RuleAuthorization("rule-1", "Review PRs that need me", 1);
        when(rules.authorization("rule-1", 1)).thenReturn(Optional.of(authorization));
        return RuleRun.automatic(authorization, key, "acme/warehouse#21", "Fix the importer", AT);
    }

    private void prepareRepository()
    {
        when(pullRequests.findById(21)).thenReturn(Optional.of(pullRequest()));
        when(pullRequests.findHostingIdentity(21)).thenReturn(Optional.of(new HostingPullRequest(21, 70, 21)));
        when(workspaces.findAll()).thenReturn(ImmutableList.of(workspace()));
        when(workspaces.findHostingRepositoryId("ws1")).thenReturn(Optional.of(70L));
    }

    private static AgentReviewProjection projection(boolean paused)
    {
        return projection(review(paused));
    }

    private static AgentReviewProjection projection(AgentReview review)
    {
        AgentReviewProjection projection = mock(AgentReviewProjection.class, withSettings().mockMaker(MockMakers.INLINE));
        when(projection.review()).thenReturn(review);
        ReviewRun latest = mock(ReviewRun.class, withSettings().mockMaker(MockMakers.INLINE));
        when(latest.id()).thenReturn("run-1");
        when(latest.steps()).thenReturn(ImmutableList.of(new ReviewStep(1, ReviewStep.Kind.INVESTIGATE, false, Optional.empty(), Optional.empty())));
        when(projection.runs()).thenReturn(ImmutableList.of(latest));
        return projection;
    }

    private static AgentReview review(boolean paused)
    {
        return new AgentReview("review-21", "ws1", "acme/warehouse", OptionalInt.of(21), OptionalLong.of(21),
                UUID.randomUUID().toString(), Optional.empty(), AgentReview.State.OPEN, paused, Optional.empty(), Optional.empty(), Optional.empty(),
                0, AT, AT, Optional.empty(), Optional.empty());
    }

    private static AgentRuleView view(String id, String text)
    {
        return new AgentRuleView(id, text, AgentRule.Mode.SUGGEST, false, false, AT, AT, RuleText.parse(text), false, false, false, true, false, 0, 5, 0);
    }

    private static PullRequest pullRequest()
    {
        return new PullRequest(21, "acme/warehouse", 21, "Fix the importer", "octocat", "https://github.com/acme/warehouse/pull/21", AT, AT,
                PullRequest.Origin.REVIEW_REQUESTED, ImmutableList.of(), ImmutableMap.of(), false, null, null, null, ImmutableList.of(), PullRequestDetail.CiStatus.NONE,
                1, 0, 0, "open", null, null, true, "clean", AT, "feature", null, null, AT, null);
    }

    /** The user's own pull request #21 whose checks show {@code ci}. */
    private static PullRequest own(PullRequestDetail.CiStatus ci)
    {
        return own(ci, true);
    }

    private static PullRequest own(PullRequestDetail.CiStatus ci, boolean mergeable)
    {
        return new PullRequest(21, "acme/warehouse", 21, "Fix the importer", "viewer", "https://github.com/acme/warehouse/pull/21", AT, AT,
                PullRequest.Origin.AUTHORED, ImmutableList.of(), ImmutableMap.of(), false, null, null, null, ImmutableList.of(), ci,
                1, 0, 0, "open", null, null, mergeable, mergeable ? "clean" : "dirty", AT, "feature", null, null, null, null);
    }

    private static Workspace workspace()
    {
        return workspace(HostingServer.GITHUB_COM);
    }

    private static Workspace workspace(HostingServer server)
    {
        RepoRef repository = RepoRef.of("acme", "warehouse");
        return new Workspace("ws1", "Warehouse", 1, repository, Optional.empty(), Optional.empty(), 1, repository, Workspace.Topology.DIRECT, "main",
                "https://github.com/acme/warehouse.git", Optional.empty(), Optional.empty(), "/tmp/rule-work/ws1", Optional.of(AT), Optional.of(AT), 0, AT, AT,
                server);
    }

    private static Workspace forkWorkspace()
    {
        RepoRef selected = RepoRef.of("example", "warehouse");
        RepoRef monitored = RepoRef.of("acme", "warehouse");
        return new Workspace("fork", "Warehouse fork", 2, selected, Optional.of(1L), Optional.of(monitored), 1, monitored, Workspace.Topology.FORK, "main",
                "https://github.com/example/warehouse.git", Optional.of("main"), Optional.of("https://github.com/acme/warehouse.git"), "/tmp/rule-work/fork", Optional.of(AT),
                Optional.of(AT), 0, AT, AT,
                HostingServer.GITHUB_COM);
    }
}
