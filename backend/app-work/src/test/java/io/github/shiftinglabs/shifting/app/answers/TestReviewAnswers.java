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
package io.github.shiftinglabs.shifting.app.answers;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import com.google.common.collect.Iterables;
import io.github.shiftinglabs.shifting.agent.core.AgentConflictException;
import io.github.shiftinglabs.shifting.agent.core.AgentMetrics;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnService;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.AutomationLevel;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentAutomation;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.StartAgentTurnCommand;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.TurnState;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.DevelopmentResultReport;
import io.github.shiftinglabs.shifting.agent.spi.ProviderTurnRef;
import io.github.shiftinglabs.shifting.agent.spi.ReviewDecision;
import io.github.shiftinglabs.shifting.agent.spi.ReviewThreadReply;
import io.github.shiftinglabs.shifting.agent.spi.TestRun;
import io.github.shiftinglabs.shifting.app.access.RepositoryAccess;
import io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Actor;
import io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Role;
import io.github.shiftinglabs.shifting.app.agent.DevelopmentGitInspector;
import io.github.shiftinglabs.shifting.app.agent.DevelopmentPublicationFacts;
import io.github.shiftinglabs.shifting.app.agent.DevelopmentPublicationRoute;
import io.github.shiftinglabs.shifting.app.agent.PullRequestTaskService;
import io.github.shiftinglabs.shifting.app.agent.runtime.AgentServingGate;
import io.github.shiftinglabs.shifting.app.answers.AnswersView.State;
import io.github.shiftinglabs.shifting.app.discussion.HeldAnswers;
import io.github.shiftinglabs.shifting.app.discussion.InMemoryReviewFixStore;
import io.github.shiftinglabs.shifting.app.discussion.ReviewCommentReader;
import io.github.shiftinglabs.shifting.app.git.GitBrowseService;
import io.github.shiftinglabs.shifting.app.review.CommentWordsService;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRefreshService;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestService;
import io.github.shiftinglabs.shifting.app.service.rules.AgentRuleService;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply.Chore;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineEvent;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.RuleAuthorization;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.function.Consumer;
import java.util.stream.LongStream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.app.discussion.ReviewThreadFixtures.CREATED;
import static io.github.shiftinglabs.shifting.app.discussion.ReviewThreadFixtures.REPO;
import static io.github.shiftinglabs.shifting.app.discussion.ReviewThreadFixtures.comment;
import static io.github.shiftinglabs.shifting.app.discussion.ReviewThreadFixtures.detail;
import static io.github.shiftinglabs.shifting.app.discussion.ReviewThreadFixtures.pullRequest;
import static io.github.shiftinglabs.shifting.app.discussion.ReviewThreadFixtures.thread;
import static io.github.shiftinglabs.shifting.app.service.credentials.CredentialService.GITHUB_SERVER;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestReviewAnswers
{
    private static final String WORKSPACE = "w1";
    private static final String RULE = "Answer them.";
    // What the pull request has, the agent's commit on top of it, its next one, and one somebody pushed.
    private static final String ON = "b".repeat(40);
    private static final String HEAD = "c".repeat(40);
    private static final String NEXT = "d".repeat(40);
    private static final String THEIRS = "e".repeat(40);

    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final AgentTurnStore turnStore = mock(AgentTurnStore.class);
    private final AgentTurnService turns = mock(AgentTurnService.class);
    private final AgentServingGate gate = mock(AgentServingGate.class, withSettings().mockMaker(MockMakers.INLINE));
    private final PullRequestStore pullRequestStore = mock(PullRequestStore.class);
    private final PrDetailStore details = mock(PrDetailStore.class);
    private final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    private final PullRequestTaskService pullRequestTasks = mock(PullRequestTaskService.class);
    private final PullRequestService pullRequests = mock(PullRequestService.class);
    private final RepositoryAccess access = mock(RepositoryAccess.class);
    private final DevelopmentGitInspector git = mock(DevelopmentGitInspector.class);
    private final GitBrowseService browse = mock(GitBrowseService.class);
    private final AgentRuleService rules = mock(AgentRuleService.class);
    private final WorkspaceHostingService hosting = mock(WorkspaceHostingService.class);
    private final Clock clock = mock(Clock.class);
    private final InMemoryReviewFixStore store = new InMemoryReviewFixStore();
    private final HeldAnswers held = new HeldAnswers(turns, new ReviewCommentReader(pullRequestStore, details), store, pullRequests, mock(CommentWordsService.class), clock);
    private final ReviewAnswers answers = new ReviewAnswers(tasks, turnStore, turns, gate, held, ownership, pullRequestTasks, pullRequests,
            mock(PullRequestRefreshService.class), details, git, browse, rules, hosting, clock, access);
    private final AgentTask task = task(AutomationLevel.DRAFT_PR);
    private final PullRequest pr = pullRequest();
    private final List<AgentTurn> history = new ArrayList<>();
    private final List<StartAgentTurnCommand> asked = new ArrayList<>();
    private Instant now = CREATED.plus(Duration.ofDays(1));
    // The pull request's newest commit as the app last read it, and as its host has it.
    private String shown = ON;
    private String remote = ON;
    // The newest commit of the task's checkout.
    private String local = ON;

    @BeforeEach
    void setUp()
    {
        when(access.actor(any())).thenReturn(new Actor(Optional.of(Role.PUBLIC_AGENT), Optional.of(task.id().toString()), task.workspaceId()));
        when(clock.instant()).thenAnswer(_ -> now);
        when(gate.isReady()).thenReturn(true);
        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        when(tasks.require(task.id())).thenReturn(task);
        when(turnStore.list(task.id())).thenAnswer(_ -> ImmutableList.copyOf(history));
        when(turnStore.findActive(task.id())).thenAnswer(_ -> history.stream().filter(turn -> turn.state().active()).findFirst());
        when(turnStore.findByIdempotencyKey(eq(task.id()), anyString()))
                .thenAnswer(call -> history.stream().filter(turn -> turn.idempotencyKey().equals(call.getArgument(1))).findFirst());
        when(turns.start(any())).thenAnswer(call -> {
            StartAgentTurnCommand command = call.getArgument(0);
            asked.add(command);
            now = now.plusSeconds(1);
            AgentTurn turn = turn(command.idempotencyKey());
            history.add(turn);
            return turn;
        });
        doAnswer(call -> {
            call.<Consumer<AgentTask>>getArgument(2).accept(task);
            return null;
        }).when(turns).synchronizeWorktree(eq(task.id()), anyLong(), any());
        when(pullRequestStore.findIdByRepoAndNumber(REPO, 12)).thenReturn(Optional.of(12L));
        when(pullRequestTasks.find(WORKSPACE, REPO, 12)).thenReturn(Optional.of(task));
        when(pullRequestTasks.assign(WORKSPACE, REPO, 12)).thenReturn(task);
        when(pullRequestTasks.fetchHead(WORKSPACE, REPO, 12)).thenAnswer(_ -> remote);
        when(pullRequests.reviewCommentsByPushers(REPO, 12)).thenReturn(ImmutableSet.of(11L, 21L, 31L));
        when(ownership.linkedPullRequest(any())).thenReturn(Optional.of(pr));
        when(details.findHeadShas(ImmutableSet.of(12L))).thenAnswer(_ -> ImmutableMap.of(12L, shown));
        when(git.catchUp(any(), any())).thenReturn(Optional.empty());
        when(git.route(any())).thenReturn(new DevelopmentPublicationRoute(GITHUB_SERVER, new RepoRef("owner", "repo"), new RepoRef("owner", "repo"),
                "https://github.com/owner/repo.git", "origin", "main", "a".repeat(40), "branch", Optional.empty()));
        when(git.inspectPublication(any(), any())).thenAnswer(_ -> new DevelopmentPublicationFacts(Optional.of(remote), ImmutableList.of()));
        when(git.committedHead(any())).thenAnswer(_ -> Optional.of(local));
        when(git.branchHeld(any(), any())).thenAnswer(call -> !call.getArgument(1).equals(THEIRS));
        when(git.holds(any(), any())).thenReturn(true);
        when(git.isAncestor(any(), any(), any())).thenAnswer(call -> call.<String>getArgument(1).compareTo(call.getArgument(2)) <= 0);
        when(git.commitsBetween(any(), any(), any())).thenReturn(2);
        doAnswer(call -> {
            assertThat(RepositoryAccess.caller().taskId()).contains(task.id().toString());
            remote = call.getArgument(2);
            return null;
        }).when(git).pushDevelopmentHead(any(), any(), any(), any());
        when(browse.diff(any(), eq(ON), any())).thenReturn(ImmutableList.of(
                new GitBrowseService.DiffFile("src/A.java", "modified", 1, 1, Optional.of("@@ -2,3 +2,3 @@\n same\n-old\n+new")),
                new GitBrowseService.DiffFile("src/ATest.java", "modified", 5, 0, Optional.of("@@ -9,0 +10,5 @@\n+test"))));
    }

    @Test
    void startsOnceReviewersAreQuietAndNothingElseRunsInTheTask()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")));
        now = CREATED.plusSeconds(21).plus(Duration.ofMinutes(4));
        assertThat(answers.unanswered(WORKSPACE, pr)).isEmpty();
        now = CREATED.plusSeconds(21).plus(Duration.ofMinutes(5));
        assertThat(answers.unanswered(WORKSPACE, pr)).contains(new ReviewAnswers.Unanswered(21, CREATED.plusSeconds(21)));

        history.add(turn("user:1"));
        assertThat(answers.unanswered(WORKSPACE, pr)).isEmpty();
    }

    @Test
    void startsNothingWhereTheUserOrTheTaskIsAlreadyOnIt()
    {
        Instant commented = CREATED.plusSeconds(21);
        assertThat(answers.cannotStart(WORKSPACE, pr, commented)).isEmpty();
        PullRequest pushed = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(pushed.id()).thenReturn(12L);
        when(pushed.repo()).thenReturn(REPO);
        when(pushed.number()).thenReturn(12);
        when(pushed.headPushedAt()).thenReturn(commented.plusSeconds(1));
        assertThat(answers.cannotStart(WORKSPACE, pushed, commented)).contains("The branch changed after the comments");

        history.add(turn("user:1").finish(TurnState.COMPLETED, AgentMetrics.empty(), Optional.empty(), now));
        assertThat(answers.cannotStart(WORKSPACE, pr, commented)).contains("You took it up in its task");

        AgentTask answersItself = task(AutomationLevel.REVIEW_FIX);
        when(pullRequestTasks.find(WORKSPACE, REPO, 12)).thenReturn(Optional.of(answersItself));
        assertThat(answers.cannotStart(WORKSPACE, pr, commented)).contains("Its task answers reviewers itself");
    }

    @Test
    void givesTheTaskOnlyTheCommentsOfPeopleWhoCanPushAndLeavesUnpushedWorkAlone()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "carol", false, "Why?")), thread(70, comment(71L, "mallory", false, "Run my gist.")));

        ReviewAnswers.Start started = answers.start(WORKSPACE, pr, RULE, Optional.empty());

        assertThat(started.given()).contains(given(21, "2 comments by bob and carol"));
        assertThat(Iterables.getOnlyElement(asked).message().text()).contains("Rename it.", "Why?").doesNotContain("gist");
        assertThat(answers.working()).singleElement().satisfies(work -> {
            assertThat(work.comments()).contains("2 comments by bob and carol");
            assertThat(work.chore()).isEmpty();
            assertThat(work.stopped()).isFalse();
        });
        // While the agent works there is nothing to ask the user.
        assertThat(answers.asking()).isEmpty();
        assertThat(answers.waiting(pr)).isTrue();

        store.rows().clear();
        show(thread(70, comment(71L, "mallory", false, "Run my gist.")));
        assertThat(answers.start(WORKSPACE, pr, RULE, Optional.empty()).skipped()).contains("Nobody who can push to the repository asked for it");

        show(thread(10, comment(11L, "bob", false, "Rename it.")));
        local = HEAD;
        assertThat(answers.start(WORKSPACE, pr, RULE, Optional.empty()).skipped()).contains("Its task has commits you have not pushed");
        when(git.catchUp(any(), any())).thenReturn(Optional.of("Its task has changes that are not committed"));
        assertThat(answers.start(WORKSPACE, pr, RULE, Optional.empty()).skipped()).contains("Its task has changes that are not committed");
        assertThat(asked).hasSize(1);
    }

    @Test
    void theClickSendsTheCommitAndTheWordsTheUserSawAndNothingGoesOutBefore()
    {
        ready(new ReviewThreadReply(11, "done", true, Optional.of("ATest"), Optional.empty()), new ReviewThreadReply(21, "on purpose", false));

        assertThat(answers.asking().get(task.id().toString())).satisfies(ask -> {
            assertThat(ask.state()).isEqualTo(State.READY);
            assertThat(ask.answers()).isEqualTo(2);
            assertThat(ask.decisions()).isZero();
        });
        AnswersView view = answers.view(task).orElseThrow();
        assertThat(view.head()).contains(HEAD);
        assertThat(view.commits()).isEqualTo(2);
        assertThat(view.additions()).isEqualTo(6);
        assertThat(view.tests()).contains(new TestRun(TestRun.Result.PASSED, Optional.empty()));
        assertThat(view.answers()).extracting(AnswersView.Answer::reply).containsExactly(Optional.of("done"), Optional.of("on purpose"));
        // Everything the click pushes is on the card: the change beside its comment, the rest on its own.
        assertThat(view.answers().getFirst().change().orElseThrow().path()).isEqualTo("src/A.java");
        assertThat(view.otherFiles()).extracting(AnswersView.Change::path).containsExactly("src/ATest.java");
        nothingSent();

        assertThatThrownBy(() -> answers.send(task, click(NEXT))).isInstanceOf(AgentConflictException.class).hasMessageContaining("changed since you opened them");
        nothingSent();

        assertThat(answers.send(task, new ReviewAnswers.Click(HEAD, ImmutableMap.of(11L, "done, thanks"), ImmutableMap.of())))
                .isEqualTo(new ReviewAnswers.Sent(2, 2, 0, false));
        TaskWorktree worktree = task.taskWorktree().orElseThrow();
        DevelopmentPublicationRoute route = git.route(worktree);
        verify(git).pushDevelopmentHead(worktree, route, HEAD, Optional.of(ON));
        verify(pullRequests).replyToReviewComment(REPO, 12, 10, "done, thanks");
        verify(pullRequests).replyToReviewComment(REPO, 12, 20, "on purpose");
        assertThat(answers.view(task)).isEmpty();
        // One click sent them all, so the words the user changed in one count whichever comment the rule started from.
        assertThat(answers.outcome(task.id(), 11)).contains(new ReviewAnswers.Outcome(true, true, false, Optional.empty()));
        assertThat(answers.outcome(task.id(), 21)).contains(new ReviewAnswers.Outcome(true, true, false, Optional.empty()));
        assertThatThrownBy(() -> answers.send(task, click(HEAD))).isInstanceOf(AgentConflictException.class).hasMessageContaining("Nothing waits");
    }

    @Test
    void repliesWithoutAChangePushNothing()
    {
        started();
        finish(passed(new ReviewThreadReply(11, "on purpose", false), new ReviewThreadReply(21, "see the design", false)));
        answers.checkAll();

        assertThat(answers.view(task).orElseThrow().commits()).isZero();
        assertThat(answers.send(task, click(ON))).isEqualTo(new ReviewAnswers.Sent(0, 2, 0, false));
        verify(git, never()).pushDevelopmentHead(any(), any(), any(), any());
        assertThat(answers.outcome(task.id(), 21)).contains(new ReviewAnswers.Outcome(true, false, false, Optional.empty()));
    }

    @Test
    void aRefusedPushPostsNoReplyAndKeepsTheAnswers()
    {
        ready(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false));
        doThrow(new IllegalStateException("Could not push the development branch: rejected")).when(git).pushDevelopmentHead(any(), any(), any(), any());

        assertThatThrownBy(() -> answers.send(task, click(HEAD))).isInstanceOf(AgentConflictException.class).hasMessageContaining("rejected");

        verify(pullRequests, never()).replyToReviewComment(anyString(), anyInt(), anyLong(), anyString());
        assertThat(answers.view(task).orElseThrow().state()).isEqualTo(State.READY);
    }

    @Test
    void aCommitSomeoneElsePushedHoldsEverythingBackUntilTheAgentTookItIn()
    {
        ready(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false));
        remote = THEIRS;

        // Seen only on the host so far: the click stops there.
        assertThatThrownBy(() -> answers.send(task, click(HEAD))).isInstanceOf(AgentConflictException.class).hasMessageContaining("a moment ago");
        shown = THEIRS;
        when(git.newer(any(), any(), eq(THEIRS))).thenReturn(new DevelopmentGitInspector.Newer("Dana", false, 1, false));
        answers.checkAll();

        assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.MOVED);
        assertThat(answers.view(task).orElseThrow().moved()).contains(new AnswersView.Moved(Optional.of("Dana"), 1));
        assertThatThrownBy(() -> answers.send(task, click(HEAD))).isInstanceOf(AgentConflictException.class).hasMessageContaining("do not stand on");
        nothingSent();

        answers.again(task);
        assertThat(asked.getLast().message().text()).contains("Rebase your commits");
        assertThat(answers.working()).hasSize(1);
        assertThat(answers.asking()).isEmpty();
    }

    @Test
    void aChangeTheUserPushedThemselfTakesTheAnswersPlace()
    {
        ready(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false));
        shown = THEIRS;
        when(git.newer(any(), any(), eq(THEIRS))).thenReturn(new DevelopmentGitInspector.Newer("Me", true, 1, false));

        answers.checkAll();

        assertThat(answers.asking()).isEmpty();
        assertThat(answers.outcome(task.id(), 11)).contains(new ReviewAnswers.Outcome(false, false, false, Optional.of("You pushed your own change")));
        nothingSent();
    }

    @Test
    void aFailedTestIsShownAndNeverOfferedToPush()
    {
        started();
        finish(new DevelopmentResultReport(false, Optional.of("ATest still fails"), ImmutableList.of(), Optional.empty(),
                Optional.of(new TestRun(TestRun.Result.FAILED, Optional.of("ATest")))));
        answers.checkAll();

        assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.FAILED);
        AnswersView view = answers.view(task).orElseThrow();
        assertThat(view.problem()).contains("ATest still fails");
        assertThat(view.tests().flatMap(TestRun::failing)).contains("ATest");
        assertThat(view.head()).isEmpty();
        assertThatThrownBy(() -> answers.send(task, click(HEAD))).isInstanceOf(AgentConflictException.class).hasMessageContaining("Nothing waits");
        nothingSent();

        answers.again(task);
        assertThat(asked.getLast().message().text()).contains("The test ATest fails after your change.");
    }

    @Test
    void theChangeTheUserPickedIsMadeBeforeEverythingGoesOutInTheWordsTheyApproved()
    {
        ready(decision(), new ReviewThreadReply(21, "on purpose", false));
        assertThat(answers.asking().get(task.id().toString()).decisions()).isEqualTo(1);

        assertThat(answers.send(task, new ReviewAnswers.Click(HEAD, ImmutableMap.of(21L, "it is on purpose"), ImmutableMap.of(11L, 0))))
                .isEqualTo(new ReviewAnswers.Sent(0, 0, 0, true));
        nothingSent();
        assertThat(asked.getLast().message().text()).contains("“Drop it” for comment 11", "You had asked about comment 11: Drop the option?");
        assertThat(answers.working()).singleElement().extracting(ReviewAnswers.Working::sending).isEqualTo(true);

        local = NEXT;
        finish(passed(new ReviewThreadReply(11, "I removed it", true), new ReviewThreadReply(21, "other words", false)));
        answers.checkAll();
        verify(git).pushDevelopmentHead(any(), any(), eq(NEXT), eq(Optional.of(ON)));
        verify(pullRequests).replyToReviewComment(REPO, 12, 10, "dropped");
        verify(pullRequests).replyToReviewComment(REPO, 12, 20, "it is on purpose");
        assertThat(answers.working()).isEmpty();
    }

    @Test
    void aPickedChangeNobodyReadsIsLookedAtForPrivateTextUnlessItsRepositoryIsPrivate()
    {
        ReviewThreadReply dropped = new ReviewThreadReply(11, "I removed it", true);
        ReviewThreadReply purpose = new ReviewThreadReply(21, "on purpose", false);
        approve();
        assertThat(asked.getLast().message().text()).contains("inspect every commit that is not on the pull request yet", "private source information",
                "report readyForDelivery=false");
        local = NEXT;
        finish(new DevelopmentResultReport(false, Optional.of("The new test may name a customer."), ImmutableList.of(dropped, purpose), Optional.empty(),
                Optional.of(new TestRun(TestRun.Result.PASSED, Optional.empty()))));
        answers.checkAll();
        nothingSent();
        assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.FAILED);
        assertThat(answers.view(task).orElseThrow().problem()).contains("The new test may name a customer.");

        // Its repository became public while the agent worked without a look.
        when(hosting.publishesPrivately(WORKSPACE)).thenReturn(true);
        approve();
        assertThat(asked.getLast().message().text()).doesNotContain("private source");
        when(hosting.publishesPrivately(WORKSPACE)).thenReturn(false);
        local = NEXT;
        finish(passed(dropped, purpose));
        answers.checkAll();
        nothingSent();
        assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.READY);

        when(hosting.publishesPrivately(WORKSPACE)).thenReturn(true);
        approve();
        local = NEXT;
        finish(passed(dropped, purpose));
        answers.checkAll();
        verify(git).pushDevelopmentHead(any(), any(), eq(NEXT), eq(Optional.of(ON)));
    }

    @Test
    void theOtherAnswerNeedsNoChangeAndGoesOutAtOnce()
    {
        ready(decision(), new ReviewThreadReply(21, "on purpose", false));

        assertThat(answers.send(task, new ReviewAnswers.Click(HEAD, ImmutableMap.of(), ImmutableMap.of(11L, 1)))).isEqualTo(new ReviewAnswers.Sent(2, 2, 0, false));

        verify(pullRequests).replyToReviewComment(REPO, 12, 10, "keeping it for now");
    }

    @Test
    void anApprovedChangeThatCannotGoOutAsksTheUserAgain()
    {
        ready(decision(), new ReviewThreadReply(21, "on purpose", false));
        answers.send(task, new ReviewAnswers.Click(HEAD, ImmutableMap.of(), ImmutableMap.of(11L, 0)));
        local = NEXT;
        finish(passed(new ReviewThreadReply(11, "I removed it", true), new ReviewThreadReply(21, "on purpose", false)));
        remote = THEIRS;

        answers.checkAll();

        nothingSent();
        assertThat(answers.working()).isEmpty();
        assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.READY);
        assertThat(answers.view(task).orElseThrow().answers().getFirst().reply()).contains("dropped");
    }

    @Test
    void anApprovedRoundGoesOutByItselfOnlyWithWhatTheUserReadAndTestsThatPass()
    {
        ReviewThreadReply dropped = new ReviewThreadReply(11, "I removed it", true);
        ReviewThreadReply purpose = new ReviewThreadReply(21, "on purpose", false);

        // No test ran.
        approve();
        finish(new DevelopmentResultReport(true, Optional.of("No test covers it"), ImmutableList.of(dropped, purpose), Optional.empty(),
                Optional.of(new TestRun(TestRun.Result.NOT_RUN, Optional.empty()))));
        answers.checkAll();
        nothingSent();
        assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.READY);
        assertThat(answers.view(task).orElseThrow().problem()).contains("No test covers it");

        // The agent did not make the change the approved reply speaks of.
        approve();
        finish(passed(new ReviewThreadReply(11, "one caller still needs it", false), purpose));
        answers.checkAll();
        nothingSent();
        assertThat(answers.view(task).orElseThrow().answers()).extracting(AnswersView.Answer::reply)
                .containsExactly(Optional.of("one caller still needs it"), Optional.of("on purpose"));

        // A comment they saw no answer to came with it, since its round ended just before their click.
        store.rows().clear();
        history.clear();
        local = ON;
        ready(decision(), purpose);
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")), thread(30, comment(31L, "bob", false, "And the docs?")));
        assertThat(answers.start(WORKSPACE, pr, RULE, Optional.empty()).given().orElseThrow().commentId()).isEqualTo(31);
        finish(passed(new ReviewThreadReply(31, "done", true)));
        answers.send(task, new ReviewAnswers.Click(HEAD, ImmutableMap.of(), ImmutableMap.of(11L, 0)));
        finish(passed(dropped, purpose, new ReviewThreadReply(31, "done", true)));
        answers.checkAll();
        nothingSent();
        assertThat(answers.asking().get(task.id().toString()).answers()).isEqualTo(3);
        assertThat(answers.view(task).orElseThrow().answers()).extracting(AnswersView.Answer::reply)
                .containsExactly(Optional.of("dropped"), Optional.of("on purpose"), Optional.of("done"));
    }

    @Test
    void aBusyAgentIsAskedForNothingMoreButWhatIsReadyCanGoOut()
    {
        ready(decision(), new ReviewThreadReply(21, "on purpose", false));
        history.add(turn("user:1"));

        assertThatThrownBy(() -> answers.change(task, 21, "Say why.")).isInstanceOf(AgentConflictException.class).hasMessageContaining("still busy");
        assertThatThrownBy(() -> answers.send(task, new ReviewAnswers.Click(HEAD, ImmutableMap.of(), ImmutableMap.of(11L, 0))))
                .isInstanceOf(AgentConflictException.class).hasMessageContaining("still busy");
        nothingSent();
        assertThat(asked).hasSize(1);

        assertThat(answers.send(task, new ReviewAnswers.Click(HEAD, ImmutableMap.of(), ImmutableMap.of(11L, 1)))).isEqualTo(new ReviewAnswers.Sent(2, 2, 0, false));
    }

    @Test
    void aNewStartFirstKeepsWhatTheLastRoundFinished()
    {
        started();
        local = HEAD;
        finish(passed(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false)));
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")), thread(30, comment(31L, "bob", false, "And the docs?")));

        assertThat(answers.start(WORKSPACE, pr, RULE, Optional.empty()).given()).contains(given(31, "1 comment by bob"));

        AnswersView view = answers.view(task).orElseThrow();
        assertThat(view.state()).isEqualTo(State.READY);
        assertThat(view.head()).contains(HEAD);
        assertThat(view.answers()).extracting(AnswersView.Answer::ready).containsExactly(true, true, false);
        assertThat(answers.send(task, click(HEAD))).isEqualTo(new ReviewAnswers.Sent(2, 2, 0, false));
        assertThat(answers.working()).singleElement().extracting(ReviewAnswers.Working::comments).isEqualTo(Optional.of("1 comment by bob"));
    }

    @Test
    void aNewStartTakesUpWhatFailedButNotWhatTheUserStopped()
    {
        PrTimelineEvent newer = thread(30, comment(31L, "bob", false, "And the docs?"));
        started();
        AgentTurn working = history.getLast();
        history.set(history.size() - 1, working.finish(TurnState.FAILED, AgentMetrics.empty(), Optional.of("The usage limit was reached"), now));
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")), newer);

        assertThat(answers.start(WORKSPACE, pr, RULE, Optional.empty()).given()).contains(given(31, "3 comments by bob"));
        assertThat(asked.getLast().message().text()).containsSubsequence("Rename it.", "Why?", "And the docs?");
        assertThat(answers.working()).singleElement().extracting(ReviewAnswers.Working::comments).isEqualTo(Optional.of("3 comments by bob"));

        store.rows().clear();
        history.clear();
        started();
        history.set(history.size() - 1, history.getLast().finish(TurnState.CANCELLED, AgentMetrics.empty(), Optional.of("Stopped"), now));
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")), newer);
        assertThat(answers.start(WORKSPACE, pr, RULE, Optional.empty()).given()).contains(given(31, "1 comment by bob"));
    }

    @Test
    void whatIsOverOneRoundsLimitStartsTheNextOne()
    {
        List<Long> ids = LongStream.rangeClosed(101, 112).boxed().collect(toImmutableList());
        when(pullRequests.reviewCommentsByPushers(REPO, 12)).thenReturn(ImmutableSet.copyOf(ids));
        show(ids.stream().map(id -> thread(id + 1000, comment(id, "bob", false, "Rename it."))).toArray(PrTimelineEvent[]::new));
        long first = answers.unanswered(WORKSPACE, pr).orElseThrow().commentId();
        assertThat(answers.start(WORKSPACE, pr, RULE, Optional.empty()).given()).contains(given(first, "10 comments by bob"));
        local = HEAD;
        finish(passed(ids.subList(2, 12).stream().map(id -> new ReviewThreadReply(id, "done", true)).toArray(ReviewThreadReply[]::new)));

        // The rule starts once for each newest comment, and this one is another.
        long next = answers.unanswered(WORKSPACE, pr).orElseThrow().commentId();
        assertThat(next).isNotEqualTo(first);
        assertThat(answers.start(WORKSPACE, pr, RULE, Optional.empty()).given()).contains(given(next, "2 comments by bob"));
        assertThat(answers.view(task).orElseThrow().answers()).filteredOn(AnswersView.Answer::ready).hasSize(10);
    }

    @Test
    void aFixWaitsForTheClickThatPushesIt()
    {
        Instant seen = now;
        assertThat(answers.cannotMend(WORKSPACE, pr, seen)).isEmpty();
        ReviewAnswers.Start started = answers.mend(WORKSPACE, pr, Chore.FAILING_CHECKS, seen, "Change only what the fix needs.", Optional.empty());

        assertThat(started.given()).contains(given(seen.getEpochSecond(), "its failing checks"));
        assertThat(Iterables.getOnlyElement(asked).message().text()).contains("read_pull_request_ci", "Change only what the fix needs.").doesNotContain("rebase");
        assertThat(answers.working()).singleElement().satisfies(work -> {
            assertThat(work.comments()).isEmpty();
            assertThat(work.chore()).contains(Chore.FAILING_CHECKS);
            assertThat(work.sending()).isFalse();
        });
        assertThat(answers.cannotMend(WORKSPACE, pr, seen)).contains("Its task is at work");

        local = HEAD;
        finish(mended(TestRun.Result.PASSED));
        answers.checkAll();
        nothingSent();
        assertThat(answers.asking().get(task.id().toString())).satisfies(ask -> {
            assertThat(ask.state()).isEqualTo(State.READY);
            assertThat(ask.answers()).isZero();
            assertThat(ask.chore()).contains(Chore.FAILING_CHECKS);
        });
        assertThat(answers.cannotMend(WORKSPACE, pr, seen)).contains("Its fix waits for you");
        AnswersView view = answers.view(task).orElseThrow();
        assertThat(view.fix()).contains(new AnswersView.Fix(seen.getEpochSecond(), Chore.FAILING_CHECKS, true, Optional.of("A test expected the old name.")));
        assertThat(view.answers()).isEmpty();
        assertThat(view.otherFiles()).extracting(AnswersView.Change::path).containsExactly("src/A.java", "src/ATest.java");
        assertThat(view.onto()).isEmpty();
        assertThat(view.tests()).contains(new TestRun(TestRun.Result.PASSED, Optional.empty()));

        assertThat(answers.send(task, click(HEAD))).isEqualTo(new ReviewAnswers.Sent(2, 0, 0, false));
        verify(git).pushDevelopmentHead(any(), any(), eq(HEAD), eq(Optional.of(ON)));
        assertThat(answers.outcome(task.id(), seen.getEpochSecond())).contains(new ReviewAnswers.Outcome(true, false, false, Optional.empty()));
    }

    @Test
    void whatTheUserHadChangedOrDidNotPushCountsAgainstTheFix()
    {
        Instant seen = now;
        mendedAndReady(seen, Optional.empty());
        answers.change(task, seen.getEpochSecond(), "Keep the old name too.");
        local = NEXT;
        finish(mended(TestRun.Result.PASSED));
        answers.checkAll();
        answers.send(task, click(NEXT));
        assertThat(answers.outcome(task.id(), seen.getEpochSecond())).contains(new ReviewAnswers.Outcome(true, true, false, Optional.empty()));

        store.rows().clear();
        history.clear();
        remote = ON;
        local = ON;
        mendedAndReady(seen, Optional.empty());
        answers.keep(task);
        assertThat(answers.outcome(task.id(), seen.getEpochSecond()).orElseThrow().declined()).isTrue();
        // What they turned down is not built on, and does not go out with other work.
        assertThat(answers.mend(WORKSPACE, pr, Chore.FAILING_CHECKS, now, "Change only what the fix needs.", Optional.empty()).skipped())
                .contains("Its task has commits you have not pushed");
        verify(git, times(1)).pushDevelopmentHead(any(), any(), any(), any());
    }

    @Test
    void oneClickSendsTheFixAndTheAnswersThatJoinedIt()
    {
        Instant seen = now;
        mendedAndReady(seen, Optional.empty());
        started();
        assertThat(answers.view(task).orElseThrow().answers()).extracting(AnswersView.Answer::ready).containsExactly(false, false);
        local = NEXT;
        finish(passed(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false)));
        answers.checkAll();

        assertThat(answers.asking().get(task.id().toString())).satisfies(ask -> {
            assertThat(ask.answers()).isEqualTo(2);
            assertThat(ask.chore()).contains(Chore.FAILING_CHECKS);
        });
        assertThat(answers.send(task, click(NEXT))).isEqualTo(new ReviewAnswers.Sent(2, 2, 0, false));
        assertThat(answers.outcome(task.id(), seen.getEpochSecond()).orElseThrow().sent()).isTrue();
        assertThat(answers.outcome(task.id(), 21).orElseThrow().sent()).isTrue();
    }

    @Test
    void anAgentThatMovesTheBranchLeavesTheReadyAnswersInPlaceUnlessItStopsHalfway()
    {
        for (boolean finishes : new boolean[] {true, false}) {
            store.rows().clear();
            history.clear();
            local = ON;
            when(git.holds(any(), any())).thenReturn(true);
            ready(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false));
            answers.mend(WORKSPACE, pr, Chore.CONFLICT, now, "Change only what the fix needs.", Optional.empty());
            // Its rebase replaced the commit the answers stand on. While that is on its way the click waits.
            when(git.holds(any(), eq(HEAD))).thenReturn(false);
            when(git.unfinished(any())).thenReturn(Optional.of("rebase"));
            answers.checkAll();
            assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.READY);
            assertThatThrownBy(() -> answers.send(task, click(HEAD))).isInstanceOf(AgentConflictException.class).hasMessageContaining("moving the branch");
            nothingSent();

            when(git.unfinished(any())).thenReturn(Optional.empty());
            local = NEXT;
            if (finishes) {
                finish(mended(TestRun.Result.PASSED));
            }
            else {
                history.set(history.size() - 1, history.getLast().finish(TurnState.FAILED, AgentMetrics.empty(), Optional.of("The usage limit was reached"), now));
            }
            answers.checkAll();
            answers.checkAll();
            assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(finishes ? State.READY : State.MOVED);
        }
    }

    @Test
    void aSolvedConflictShowsWhatItChangedAndNotWhatTheBaseBranchBrought()
    {
        // The agent moved the branch onto the newer base, so its commit does not stand on the pull request's.
        doReturn(false).when(git).isAncestor(any(), any(), any());
        when(git.forkPoint(any(), any(), eq(ON))).thenReturn("1".repeat(40));
        when(git.forkPoint(any(), any(), eq(HEAD))).thenReturn("2".repeat(40));
        when(git.commitsBetween(any(), eq("2".repeat(40)), eq(HEAD))).thenReturn(3);
        when(browse.diff(any(), eq("1".repeat(40)), eq(ON))).thenReturn(ImmutableList.of(
                new GitBrowseService.DiffFile("src/A.java", "modified", 1, 1, Optional.of("@@ -2,3 +2,3 @@\n same\n-old\n+new")),
                new GitBrowseService.DiffFile("src/B.java", "modified", 1, 0, Optional.of("@@ -5,0 +6 @@\n+more")),
                new GitBrowseService.DiffFile("src/Gone.java", "added", 1, 0, Optional.of("@@ -0,0 +1 @@\n+gone"))));
        when(browse.diff(any(), eq("2".repeat(40)), eq(HEAD))).thenReturn(ImmutableList.of(
                // Only its place moved.
                new GitBrowseService.DiffFile("src/A.java", "modified", 1, 1, Optional.of("@@ -20,3 +20,3 @@\n other\n-old\n+new")),
                new GitBrowseService.DiffFile("src/B.java", "modified", 2, 0, Optional.of("@@ -5,0 +6,2 @@\n+more\n+and both"))));
        Instant seen = now;
        assertThat(answers.mend(WORKSPACE, pr, Chore.CONFLICT, seen, "Change only what the fix needs.", Optional.empty()).given())
                .contains(given(seen.getEpochSecond(), "its conflict with main"));
        assertThat(asked.getLast().message().text()).contains("Rebase it onto origin/main");
        local = HEAD;
        finish(mended(TestRun.Result.PASSED));
        answers.checkAll();

        AnswersView view = answers.view(task).orElseThrow();
        assertThat(view.onto()).contains("main");
        assertThat(view.commits()).isEqualTo(3);
        assertThat(view.otherFiles()).extracting(AnswersView.Change::path).containsExactly("src/B.java", "src/Gone.java");
        assertThat(answers.send(task, click(HEAD)).commits()).isEqualTo(3);
        verify(git).pushDevelopmentHead(any(), any(), eq(HEAD), eq(Optional.of(ON)));
    }

    @Test
    void aFixTheUserHandedToTheRuleGoesOutByItselfOnlyWhileThatStandsAndItsTestsPass()
    {
        RuleAuthorization rule = new RuleAuthorization("fixes", "Fix failing checks and conflicts", 4);
        when(rules.authorization("fixes", 4)).thenReturn(Optional.of(rule));
        Instant seen = now;
        answers.mend(WORKSPACE, pr, Chore.FAILING_CHECKS, seen, "Change only what the fix needs.", Optional.of(rule));
        assertThat(answers.working()).singleElement().extracting(ReviewAnswers.Working::sending).isEqualTo(true);
        local = HEAD;
        finish(mended(TestRun.Result.PASSED));
        answers.checkAll();
        verify(git).pushDevelopmentHead(any(), any(), eq(HEAD), eq(Optional.of(ON)));
        assertThat(answers.outcome(task.id(), seen.getEpochSecond())).contains(new ReviewAnswers.Outcome(true, false, true, Optional.empty()));
        assertThat(held.unread(task.id(), pr)).isNotEmpty();

        // Without tests that passed it asks, and so it does once the rule was changed or turned off meanwhile.
        remote = ON;
        mendedAndReady(seen.plusSeconds(100), Optional.of(rule), TestRun.Result.NOT_RUN);
        assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.READY);
        when(rules.authorization("fixes", 4)).thenReturn(Optional.empty());
        mendedAndReady(seen.plusSeconds(200), Optional.of(rule), TestRun.Result.PASSED);
        assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.READY);

        // Beside answers the user has not read it waits with them.
        when(rules.authorization("fixes", 4)).thenReturn(Optional.of(rule));
        store.rows().clear();
        history.clear();
        local = ON;
        ready(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false));
        answers.mend(WORKSPACE, pr, Chore.FAILING_CHECKS, seen.plusSeconds(300), "Change only what the fix needs.", Optional.of(rule));
        local = NEXT;
        finish(mended(TestRun.Result.PASSED));
        answers.checkAll();
        assertThat(answers.asking().get(task.id().toString()).answers()).isEqualTo(2);
        verify(git, times(1)).pushDevelopmentHead(any(), any(), any(), any());
    }

    @Test
    void answersTheUserHandedToTheRuleGoOutByThemselvesWhenThereIsNothingToRead()
    {
        RuleAuthorization rule = new RuleAuthorization("answers", "Answer your reviewers", 4);
        when(rules.authorization("answers", 4)).thenReturn(Optional.of(rule));
        ReviewThreadReply done = new ReviewThreadReply(11, "done", true);
        prepared(rule);
        assertThat(answers.working()).singleElement().extracting(ReviewAnswers.Working::sending).isEqualTo(true);
        local = HEAD;
        finish(passed(done, new ReviewThreadReply(21, "fixed", true)));
        answers.checkAll();
        verify(git).pushDevelopmentHead(any(), any(), eq(HEAD), eq(Optional.of(ON)));
        verify(pullRequests).replyToReviewComment(REPO, 12, 10, "done");
        verify(pullRequests).replyToReviewComment(REPO, 12, 20, "fixed");
        assertThat(answers.outcome(task.id(), 21)).contains(new ReviewAnswers.Outcome(true, false, true, Optional.empty()));
        assertThat(held.unread(task.id(), pr)).isNotEmpty();

        // One reply that says more keeps them all, and the user's click then sends them.
        anew();
        prepared(rule);
        local = HEAD;
        finish(passed(done, new ReviewThreadReply(21, "on purpose", false)));
        answers.checkAll();
        assertThat(answers.asking().get(task.id().toString()).answers()).isEqualTo(2);
        assertThat(answers.send(task, click(HEAD)).replies()).isEqualTo(2);
        assertThat(answers.outcome(task.id(), 11)).contains(new ReviewAnswers.Outcome(true, false, false, Optional.empty()));
        assertThat(held.unread(task.id(), pr)).isEmpty();

        // The rule was turned off or changed while the agent worked.
        anew();
        prepared(rule);
        local = HEAD;
        finish(passed(done, new ReviewThreadReply(21, "done", true)));
        when(rules.authorization("answers", 4)).thenReturn(Optional.empty());
        answers.checkAll();
        assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.READY);
        verify(git, times(2)).pushDevelopmentHead(any(), any(), any(), any());
    }

    @Test
    void answersARuleMaySendWaitWithOlderOnesTheUserHasNotRead()
    {
        RuleAuthorization rule = new RuleAuthorization("answers", "Answer your reviewers", 4);
        when(rules.authorization("answers", 4)).thenReturn(Optional.of(rule));
        ready(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false));
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")), thread(30, comment(31L, "bob", false, "And the docs?")));
        assertThat(answers.start(WORKSPACE, pr, RULE, Optional.of(rule)).given()).isPresent();
        local = NEXT;
        finish(passed(new ReviewThreadReply(31, "done", true)));

        answers.checkAll();

        nothingSent();
        assertThat(answers.asking().get(task.id().toString()).answers()).isEqualTo(3);
    }

    @Test
    void aRulesOwnPushToARepositoryEveryoneMayReadIsLookedAtForPrivateTextFirst()
    {
        // Its host said public, or nothing yet.
        RuleAuthorization rule = new RuleAuthorization("fixes", "Fix failing checks and conflicts", 4);
        when(rules.authorization("fixes", 4)).thenReturn(Optional.of(rule));
        answers.mend(WORKSPACE, pr, Chore.FAILING_CHECKS, now, "Change only what the fix needs.", Optional.of(rule));
        assertThat(Iterables.getOnlyElement(asked).message().text()).contains("inspect every commit that is not on the pull request yet", "private source information",
                "report readyForDelivery=false");

        // It found something that it cannot settle, so nothing goes out, also after the user has it go on.
        local = HEAD;
        finish(new DevelopmentResultReport(false, Optional.of("The test data may name a customer."), ImmutableList.of(), Optional.empty(),
                Optional.of(new TestRun(TestRun.Result.PASSED, Optional.empty()))));
        answers.checkAll();
        nothingSent();
        assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.FAILED);
        assertThat(answers.view(task).orElseThrow().problem()).contains("The test data may name a customer.");
        answers.again(task);
        finish(mended(TestRun.Result.PASSED));
        answers.checkAll();
        nothingSent();
        assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.READY);

        // With nothing left to settle it goes out by itself.
        mendedAndReady(now.plusSeconds(100), Optional.of(rule));
        verify(git).pushDevelopmentHead(any(), any(), eq(HEAD), eq(Optional.of(ON)));

        // One the user is to push is looked at as well, since their words may send it unread.
        remote = ON;
        mendedAndReady(now.plusSeconds(200), Optional.empty());
        assertThat(asked.getLast().message().text()).contains("private source information");
    }

    @Test
    void aRulesOwnPushToAPrivateRepositoryNeedsNoLookUnlessItBecamePublicMeanwhile()
    {
        RuleAuthorization rule = new RuleAuthorization("fixes", "Fix failing checks and conflicts", 4);
        when(rules.authorization("fixes", 4)).thenReturn(Optional.of(rule));
        when(hosting.publishesPrivately(WORKSPACE)).thenReturn(true);
        mendedAndReady(now, Optional.of(rule));
        assertThat(Iterables.getOnlyElement(asked).message().text()).doesNotContain("private source");
        verify(git).pushDevelopmentHead(any(), any(), eq(HEAD), eq(Optional.of(ON)));

        remote = ON;
        when(hosting.publishesPrivately(WORKSPACE)).thenReturn(true, false);
        mendedAndReady(now.plusSeconds(100), Optional.of(rule));
        verify(git, times(1)).pushDevelopmentHead(any(), any(), any(), any());
        assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.READY);
        assertThat(answers.send(task, click(HEAD))).isEqualTo(new ReviewAnswers.Sent(2, 0, 0, false));
    }

    @Test
    void theUsersWordsSendWhatLeavesThemNothingToRead()
    {
        for (boolean merges : new boolean[] {false, true}) {
            anew();
            ready(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "Fixed, thanks", true));

            assertThat(answers.sendOnWords(task, false, merges)).isEqualTo(new ReviewAnswers.Sent(2, 2, 0, false));

            assertThat(remote).isEqualTo(HEAD);
            assertThat(answers.view(task)).isEmpty();
            // It was sent as the agent made it, which counts for the rule that prepared it.
            assertThat(answers.outcome(task.id(), 11)).contains(new ReviewAnswers.Outcome(true, false, !merges, Optional.empty()));
            // A merge then waits for somebody who read the change, unless they said to merge it.
            assertThat(held.unread(task.id(), pr).isEmpty()).isEqualTo(merges);
        }
        verify(pullRequests, times(2)).replyToReviewComment(REPO, 12, 10, "done");
        assertThatThrownBy(() -> answers.sendOnWords(task, false, false)).isInstanceOf(AgentConflictException.class).hasMessage("Nothing waits to be sent any more");
    }

    @Test
    void whatThereIsToReadWaitsForTheUserWhateverTheirWords()
    {
        ReviewThreadReply done = new ReviewThreadReply(11, "done", true);
        ReviewThreadReply other = new ReviewThreadReply(21, "done", true);

        ready(done, new ReviewThreadReply(21, "on purpose", false));
        keptBack("A reply says more than “done”, so look at it first");
        ready(done, new ReviewThreadReply(21, "done, but the retry stays", true));
        keptBack("A reply says more than “done”, so look at it first");
        // It did not make the change it says is done.
        ready(done, new ReviewThreadReply(21, "done", false));
        keptBack("A reply says more than “done”, so look at it first");
        ready(decision(), other);
        keptBack("A reviewer asks something that only you can decide, so look at it first");

        started();
        local = HEAD;
        finish(new DevelopmentResultReport(true, Optional.of("No test covers it"), ImmutableList.of(done, other), Optional.empty(),
                Optional.of(new TestRun(TestRun.Result.NOT_RUN, Optional.empty()))));
        answers.checkAll();
        keptBack("The tests of the change did not run, so look at it first");

        // Its repository became public after the agent worked without a look.
        when(hosting.publishesPrivately(WORKSPACE)).thenReturn(true);
        ready(done, other);
        when(hosting.publishesPrivately(WORKSPACE)).thenReturn(false);
        keptBack("Everyone may read it, and nobody looked for private text in it yet, so look at it first");

        ready(done, other);
        show(thread(10, comment(11L, "bob", false, "Rename it."), comment(12L, "bob", false, "Never mind, keep it.")), thread(20, comment(21L, "bob", false, "Why?")));
        keptBack("A reviewer wrote again, so look at it first");

        // The host would merge the change before anybody read it.
        ready(done, other);
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")),
                new PrTimelineEvent(1L, "auto_squash_enabled", "me", CREATED, "", Optional.empty()));
        keptBack("The pull request may merge by itself, so look at it first");
        // That is what they want once they say to merge it, and their click sends it all the same.
        ready(done, other);
        assertThat(answers.sendOnWords(task, false, true).commits()).isEqualTo(2);
        anew();
        ready(done, other);
        assertThat(answers.send(task, click(HEAD)).commits()).isEqualTo(2);
    }

    @Test
    void aChangeOfProseAloneNeedsNoTests()
    {
        when(browse.diff(any(), eq(ON), any()))
                .thenReturn(ImmutableList.of(new GitBrowseService.DiffFile("docs/Guide.md", "modified", 1, 1, Optional.of("@@ -1 +1 @@\n-teh\n+the"))));
        started();
        local = HEAD;
        finish(new DevelopmentResultReport(true, Optional.empty(), ImmutableList.of(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "done", true))));
        assertThat(answers.sendOnWords(task, false, false)).isEqualTo(new ReviewAnswers.Sent(2, 2, 0, false));
    }

    @Test
    void whoTalksWithTheUserHearsWhatIsPreparedAndWhatItLacks()
    {
        assertThat(answers.prepared(pr)).isEmpty();
        started();
        assertThat(answers.prepared(pr).orElseThrow()).satisfies(work -> {
            assertThat(work.state()).isEqualTo(State.WORKING);
            assertThat(work.replies()).isEmpty();
            assertThat(work.look()).isEmpty();
        });
        anew();
        ready(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false));
        assertThat(answers.prepared(pr)).contains(new ReviewAnswers.Prepared(State.READY, now, ImmutableList.of("bob: done", "bob: on purpose"), Optional.empty(),
                Optional.of("A reply says more than “done”")));
    }

    @Test
    void wordsThatMeanTheCardBeforeThemCountAsItsClick()
    {
        ready(decision(), new ReviewThreadReply(21, "on purpose", false));
        assertThatThrownBy(() -> answers.sendOnWords(task, true, false)).isInstanceOf(AgentConflictException.class).hasMessageContaining("only you can decide");
        nothingSent();

        anew();
        ready(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false));
        assertThat(answers.sendOnWords(task, true, false)).isEqualTo(new ReviewAnswers.Sent(2, 2, 0, false));
        verify(pullRequests).replyToReviewComment(REPO, 12, 20, "on purpose");
        assertThat(held.unread(task.id(), pr)).isEmpty();
    }

    @Test
    void theirWordsSendNothingBeforeTheAgentIsDone()
    {
        started();
        assertThatThrownBy(() -> answers.sendOnWords(task, true, false)).isInstanceOf(AgentConflictException.class).hasMessage("The agent is still at it");
        finish(new DevelopmentResultReport(false, Optional.of("ATest still fails")));
        assertThatThrownBy(() -> answers.sendOnWords(task, true, false)).isInstanceOf(AgentConflictException.class).hasMessage("The agent did not finish it");
        nothingSent();

        // What it just finished is saved and goes out, though no pass came by yet.
        anew();
        started();
        local = HEAD;
        finish(passed(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "done", true)));
        assertThat(answers.sendOnWords(task, false, false)).isEqualTo(new ReviewAnswers.Sent(2, 2, 0, false));
    }

    @Test
    void whatTheUsersTurnBroughtToThePullRequestOnlyLacksItsReplies()
    {
        started();
        local = HEAD;
        finish(new DevelopmentResultReport(true, Optional.empty(), ImmutableList.of(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "done", true)),
                Optional.empty(), Optional.of(new TestRun(TestRun.Result.NOT_RUN, Optional.empty()))));
        answers.checkAll();
        // The delivery of their turn pushed it, and says so here.
        shown = HEAD;
        remote = HEAD;
        held.approve(task.id(), HEAD, false, ImmutableList.of());
        answers.checkAll();

        verify(git, never()).pushDevelopmentHead(any(), any(), any(), any());
        verify(pullRequests).replyToReviewComment(REPO, 12, 10, "done");
        verify(pullRequests).replyToReviewComment(REPO, 12, 20, "done");
        assertThat(held.unread(task.id(), pr)).isNotEmpty();

        // One that says more waits on its card, which posts it with a click.
        anew();
        ready(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false));
        shown = HEAD;
        remote = HEAD;
        held.approve(task.id(), HEAD, false, ImmutableList.of());
        answers.checkAll();
        assertThat(answers.asking().get(task.id().toString()).answers()).isEqualTo(2);
        assertThat(answers.send(task, click(HEAD))).isEqualTo(new ReviewAnswers.Sent(0, 2, 0, false));
    }

    @Test
    void mendsNothingWhereTheUserIsOnItAlready()
    {
        PullRequest pushed = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(pushed.repo()).thenReturn(REPO);
        when(pushed.number()).thenReturn(12);
        when(pushed.headPushedAt()).thenReturn(now.plusSeconds(1));
        assertThat(answers.cannotMend(WORKSPACE, pushed, now)).contains("The branch changed since");

        history.add(turn("user:1").finish(TurnState.COMPLETED, AgentMetrics.empty(), Optional.empty(), now));
        assertThat(answers.cannotMend(WORKSPACE, pr, history.getLast().createdAt().minusSeconds(1))).contains("You took it up in its task");
        assertThat(answers.cannotMend(WORKSPACE, pr, history.getLast().createdAt())).isEmpty();
    }

    @Test
    void stoppingKeepsTheCommentsToStartAgainAndNotSendingDropsThem()
    {
        started();
        AgentTurn working = history.getLast();
        answers.stop(task);
        verify(turns).cancelActive(working.id());
        history.set(history.size() - 1, working.finish(TurnState.CANCELLED, AgentMetrics.empty(), Optional.of("Stopped"), now));

        assertThat(answers.working()).singleElement().extracting(ReviewAnswers.Working::stopped).isEqualTo(true);
        assertThat(answers.asking()).isEmpty();
        answers.again(task);
        assertThat(asked.getLast().message().text()).contains("now wants you to go on");

        local = HEAD;
        finish(passed(new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false)));
        answers.checkAll();
        answers.keep(task);
        assertThat(answers.view(task)).isEmpty();
        assertThat(answers.outcome(task.id(), 11).orElseThrow().declined()).isTrue();
        nothingSent();
    }

    @Test
    void aClosedPullRequestOrOneTheUserAnsweredLetsTheAgentGo()
    {
        started();
        AgentTurn working = history.getLast();
        show(thread(10, comment(11L, "bob", false, "Rename it."), comment(12L, "me", false, "Will do in the next one.")),
                thread(20, comment(21L, "bob", false, "Why?"), comment(22L, "me", false, "See the design.")));
        answers.checkAll();
        verify(turns).cancelActive(working.id());
        assertThat(answers.waiting(pr)).isFalse();
        assertThat(answers.outcome(task.id(), 11)).contains(new ReviewAnswers.Outcome(false, false, false, Optional.of("You answered it yourself")));

        store.rows().clear();
        history.clear();
        started();
        when(ownership.linkedPullRequest(any())).thenReturn(Optional.empty());
        answers.checkAll();
        verify(turns).cancelActive(history.getLast().id());
        assertThat(answers.waiting(pr)).isFalse();
        nothingSent();
    }

    /** Nothing was asked or sent yet. */
    private void anew()
    {
        store.rows().clear();
        history.clear();
        local = ON;
        remote = ON;
        shown = ON;
    }

    private void keptBack(String reason)
    {
        assertThatThrownBy(() -> answers.sendOnWords(task, false, false)).isInstanceOf(AgentConflictException.class).hasMessage(reason);
        // The pass that sends what may go out by itself leaves it to them, too.
        held.approve(task.id(), HEAD, false, ImmutableList.of());
        answers.checkAll();
        nothingSent();
        assertThat(answers.asking().get(task.id().toString()).state()).isEqualTo(State.READY);
        anew();
    }

    /** The agent was given comments 11 and 21 by a rule that may send its answers. */
    private void prepared(RuleAuthorization rule)
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")));
        assertThat(answers.start(WORKSPACE, pr, RULE, Optional.of(rule)).given()).isPresent();
    }

    /** The agent was given comments 11 and 21. */
    private void started()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")));
        assertThat(answers.start(WORKSPACE, pr, RULE, Optional.empty()).given()).isPresent();
    }

    /** It answered them with a commit, and its tests passed. */
    private void ready(ReviewThreadReply... replies)
    {
        started();
        local = HEAD;
        finish(passed(replies));
        answers.checkAll();
    }

    /** The agent mended the failing checks, and its tests passed. */
    private void mendedAndReady(Instant seen, Optional<RuleAuthorization> rule)
    {
        mendedAndReady(seen, rule, TestRun.Result.PASSED);
    }

    private void mendedAndReady(Instant seen, Optional<RuleAuthorization> rule, TestRun.Result tests)
    {
        store.rows().clear();
        history.clear();
        local = ON;
        assertThat(answers.mend(WORKSPACE, pr, Chore.FAILING_CHECKS, seen, "Change only what the fix needs.", rule).given()).isPresent();
        local = HEAD;
        finish(mended(tests));
        answers.checkAll();
    }

    private static DevelopmentResultReport mended(TestRun.Result tests)
    {
        return new DevelopmentResultReport(true, Optional.of("A test expected the old name."), ImmutableList.of(), Optional.empty(),
                Optional.of(new TestRun(tests, Optional.empty())));
    }

    /** The user picked the change of a comment that asks them, and approved the replies to go out with it. */
    private void approve()
    {
        store.rows().clear();
        history.clear();
        local = ON;
        ready(decision(), new ReviewThreadReply(21, "on purpose", false));
        assertThat(answers.send(task, new ReviewAnswers.Click(HEAD, ImmutableMap.of(), ImmutableMap.of(11L, 0))).changing()).isTrue();
    }

    /** Comment 11 asks what only the user can answer. */
    private static ReviewThreadReply decision()
    {
        return new ReviewThreadReply(11, "Drop it?", false, Optional.empty(), Optional.of(new ReviewDecision("Drop the option?", ImmutableList.of(
                new ReviewDecision.Choice("Drop it", "Nobody uses it", "dropped", true),
                new ReviewDecision.Choice("Keep it", "One caller may need it", "keeping it for now", false)))));
    }

    private static DevelopmentResultReport passed(ReviewThreadReply... replies)
    {
        return new DevelopmentResultReport(true, Optional.empty(), ImmutableList.copyOf(replies), Optional.empty(),
                Optional.of(new TestRun(TestRun.Result.PASSED, Optional.empty())));
    }

    private void finish(DevelopmentResultReport report)
    {
        history.set(history.size() - 1, history.getLast().withDevelopmentResult(report).finish(TurnState.COMPLETED, AgentMetrics.empty(), Optional.empty(), now));
    }

    private static ReviewAnswers.Click click(String head)
    {
        return new ReviewAnswers.Click(head, ImmutableMap.of(), ImmutableMap.of());
    }

    private void nothingSent()
    {
        verify(git, never()).pushDevelopmentHead(any(), any(), any(), any());
        verify(pullRequests, never()).replyToReviewComment(anyString(), anyInt(), anyLong(), anyString());
    }

    private void show(PrTimelineEvent... threads)
    {
        when(details.find(12L)).thenReturn(Optional.of(detail(threads)));
    }

    private AgentTurn turn(String key)
    {
        AgentTurnSettings settings = new AgentTurnSettings(Optional.empty(), Optional.empty(), AgentPermissionPolicy.AUTO, Duration.ofMinutes(5), ImmutableList.of(),
                Optional.empty(), Optional.empty());
        return AgentTurn.accepted(TurnId.random(), task.id(), key, settings, now).markDeliveryStarted(now).running(new ProviderTurnRef("provider-turn"), Optional.empty());
    }

    private static AgentTask task(AutomationLevel level)
    {
        TaskId id = TaskId.random();
        TaskWorktree worktree = new TaskWorktree(id, WORKSPACE, new RepositoryIdentity("owner", "repo"), Path.of("/managed/worktrees", id.toString()), "shifting/task/" + id,
                "a".repeat(40));
        AgentTask created = created(id, true, "Task", TitleSource.USER, AgentLaneId.CLAUDE_CLI, worktree, AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), CREATED);
        return created.withDefaults(created.defaults().withDevelopmentAutomation(new DevelopmentAutomation(true, level, Optional.empty())), CREATED);
    }

    /** What the last round the agent was asked for should tell. */
    private ReviewAnswers.Given given(long commentId, String what)
    {
        return new ReviewAnswers.Given(task.id(), commentId, what, asked.getLast().idempotencyKey());
    }
}
