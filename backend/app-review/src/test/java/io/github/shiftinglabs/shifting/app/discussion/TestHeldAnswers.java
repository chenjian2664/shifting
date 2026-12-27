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
package io.github.shiftinglabs.shifting.app.discussion;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.agent.core.AgentMetrics;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnService;
import io.github.shiftinglabs.shifting.agent.core.AutomationLevel;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentAutomation;
import io.github.shiftinglabs.shifting.agent.core.StartAgentTurnCommand;
import io.github.shiftinglabs.shifting.agent.core.TurnState;
import io.github.shiftinglabs.shifting.agent.spi.DevelopmentResultReport;
import io.github.shiftinglabs.shifting.agent.spi.ProviderTurnRef;
import io.github.shiftinglabs.shifting.agent.spi.ReviewThreadReply;
import io.github.shiftinglabs.shifting.app.review.CommentWordsService;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestService;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply.Chore;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineEvent;
import io.github.shiftinglabs.shifting.core.domain.PrTimelinePayload;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestDetail;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.MockMakers;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.discussion.ReviewThreadFixtures.CREATED;
import static io.github.shiftinglabs.shifting.app.discussion.ReviewThreadFixtures.REPO;
import static io.github.shiftinglabs.shifting.app.discussion.ReviewThreadFixtures.comment;
import static io.github.shiftinglabs.shifting.app.discussion.ReviewThreadFixtures.detail;
import static io.github.shiftinglabs.shifting.app.discussion.ReviewThreadFixtures.pullRequest;
import static io.github.shiftinglabs.shifting.app.discussion.ReviewThreadFixtures.thread;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestHeldAnswers
{
    private static final Instant NOW = CREATED.plus(Duration.ofDays(1));
    private static final String ON = "b".repeat(40);
    private static final String HEAD = "c".repeat(40);
    private static final String LATER = "d".repeat(40);

    private final AgentTurnService turns = mock(AgentTurnService.class);
    private final PullRequestStore pullRequestStore = mock(PullRequestStore.class);
    private final PrDetailStore details = mock(PrDetailStore.class);
    private final PullRequestService pullRequests = mock(PullRequestService.class);
    private final CommentWordsService words = mock(CommentWordsService.class);
    private final Clock clock = mock(Clock.class);
    private final InMemoryReviewFixStore store = new InMemoryReviewFixStore();
    private final HeldAnswers answers = new HeldAnswers(turns, new ReviewCommentReader(pullRequestStore, details), store, pullRequests, words, clock);
    private final AgentTask task = TestReviewFixService.task(AutomationLevel.COMMIT);
    private final PullRequest pr = pullRequest();
    private int rounds;

    @BeforeEach
    void setUp()
    {
        when(pullRequestStore.findIdByRepoAndNumber(REPO, 12)).thenReturn(Optional.of(12L));
        // Every round starts at its own time, which names it.
        when(clock.instant()).thenAnswer(_ -> NOW.plusSeconds(rounds));
        when(turns.start(any())).thenAnswer(call -> {
            rounds++;
            return TestReviewFixService.turn(task, call.<StartAgentTurnCommand>getArgument(0).idempotencyKey());
        });
    }

    @Test
    void asksAboutEveryOpenCommentOfAPersonInARoundThatSendsNothing()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "coderabbitai[bot]", true, "Null check missing.")),
                thread(30, comment(31L, "me", false, "Answered.")));
        when(words.samples(task.workspaceId(), REPO, 12)).thenReturn(ImmutableList.of("static import"));
        List<ReviewThreadItem> open = answers.unasked(pr, Optional.of(task.id()));
        assertThat(open).extracting(ReviewThreadItem::latestCommentId).containsExactly(11L);

        answers.prepare(task, pr, open, "Keep the replies short.", Optional.empty(), true);

        StartAgentTurnCommand started = lastRound();
        assertThat(started.idempotencyKey()).startsWith(AgentTurn.HELD_PREFIX);
        assertThat(started.developmentAutomation()).contains(DevelopmentAutomation.COMMIT_ONLY);
        assertThat(started.message().text()).contains("Keep the replies short.", "commentId 11: ", "Rename it.", "\n- static import\n", "Everyone may read the repository")
                .doesNotContain("Null check missing.", "Answered.");
        assertThat(HeldAnswers.looked(row(11))).isTrue();
        assertThat(row(11).waiting()).isTrue();
        assertThat(row(11).rootCommentId()).isEqualTo(10);
        assertThat(row(11).head()).isEmpty();
        // Each comment is asked about once.
        assertThat(answers.unasked(pr, Optional.of(task.id()))).isEmpty();
    }

    @Test
    void anAnswerStandsOnTheCommitItsRoundEndedWithAndAFailedRoundTakesNoOtherAway()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "carol", false, "Why?")));
        prepare();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "done", true)), Optional.of(HEAD), Optional.of(ON));

        assertThat(row(11).head()).contains(HEAD);
        assertThat(row(11).reply()).contains("done");
        assertThat(row(21).failure()).contains("The agent finished without answering this comment");
        assertThat(answers.stoodOn(task.id(), HEAD)).isTrue();
        assertThat(answers.stoodOn(task.id(), LATER)).isFalse();

        // A comment that joins them later, in a round that fails, leaves the ready one as it is.
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(30, comment(31L, "bob", false, "And here?")));
        prepare();
        answers.ended(ended(TurnState.FAILED, true, new ReviewThreadReply(11, "other words", true), new ReviewThreadReply(31, "done", true)), Optional.of(LATER), Optional.of(ON));
        assertThat(row(31).failure()).contains("The agent did not finish it");
        assertThat(row(11).head()).contains(HEAD);
        assertThat(row(11).reply()).contains("done");
    }

    @Test
    void aRoundWithoutAFinishedCommitLeavesItsCommentsForTheUserToSee()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")));
        prepare();

        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "done", true)), Optional.empty(), Optional.of(ON));
        answers.ended(ended(TurnState.COMPLETED, false, new ReviewThreadReply(11, "done", true)), Optional.of(HEAD), Optional.of(ON));

        assertThat(row(11).waiting()).isTrue();
        assertThat(row(11).head()).isEmpty();
        assertThat(answers.post(task.id(), pr, ImmutableMap.of(11L, "done"), false)).isEqualTo(new HeldAnswers.Sent(0, 0));
        verify(pullRequests, never()).replyToReviewComment(anyString(), anyInt(), anyLong(), anyString());
    }

    @Test
    void postsTheWordsTheUserApprovedOnceAndResolvesOnlyWhatTheChangeSettled()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")), thread(30, comment(31L, "bob", false, "Test it.")));
        prepare();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false),
                new ReviewThreadReply(31, "added one", true)), Optional.of(HEAD), Optional.of(ON));
        // One thread went on while the answers waited.
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")),
                thread(30, comment(31L, "bob", false, "Test it."), comment(32L, "bob", false, "And the docs?")));

        assertThat(answers.post(task.id(), pr, ImmutableMap.of(11L, "done, thanks"), false)).isEqualTo(new HeldAnswers.Sent(3, 0));

        verify(pullRequests).replyToReviewComment(REPO, 12, 10, "done, thanks");
        verify(pullRequests).replyToReviewComment(REPO, 12, 20, "on purpose");
        verify(pullRequests).replyToReviewComment(REPO, 12, 30, "added one");
        verify(pullRequests).setReviewThreadResolved(REPO, 12, 10, true);
        verify(pullRequests, times(1)).setReviewThreadResolved(anyString(), anyInt(), anyLong(), anyBoolean());
        assertThat(answers.post(task.id(), pr, ImmutableMap.of(), false)).isEqualTo(new HeldAnswers.Sent(0, 0));
        verify(pullRequests, times(3)).replyToReviewComment(anyString(), anyInt(), anyLong(), anyString());
    }

    @Test
    void aReplyThatMayBeOnThePullRequestIsCountedAndNeverSentAgain()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")));
        prepare();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "done", true),
                new ReviewThreadReply(21, "on purpose", false)), Optional.of(HEAD), Optional.of(ON));
        doThrow(new IllegalStateException("connection reset")).when(pullRequests).replyToReviewComment(REPO, 12, 10, "done");
        // The app stopped in the middle of an earlier post.
        store.update(row(21).postStarted(NOW));

        assertThat(answers.post(task.id(), pr, ImmutableMap.of(), false)).isEqualTo(new HeldAnswers.Sent(0, 1));
        assertThat(answers.post(task.id(), pr, ImmutableMap.of(), false)).isEqualTo(new HeldAnswers.Sent(0, 0));

        verify(pullRequests, times(1)).replyToReviewComment(anyString(), anyInt(), anyLong(), anyString());
        assertThat(row(11).failure().orElseThrow()).startsWith("The reply may not have been posted");
        assertThat(row(21).failure().orElseThrow()).startsWith("The reply's outcome is unknown");
    }

    @Test
    void whatTheUserSettledOnThePullRequestGetsNoReply()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")), thread(30, comment(31L, "bob", false, "Test it.")));
        prepare();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "on purpose", false),
                new ReviewThreadReply(31, "added one", true)), Optional.of(HEAD), Optional.of(ON));
        show(thread(10, PrTimelinePayload.builder().resolved(true), comment(11L, "bob", false, "Rename it.")),
                thread(20, comment(21L, "bob", false, "Why?"), comment(22L, "me", false, "See the design.")), thread(30, comment(31L, "bob", false, "Test it.")));

        assertThat(answers.settled(task.id(), pr)).extracting(ReviewFixReply::commentId).containsExactly(31L);
        assertThat(row(11).failure()).contains("The thread was resolved");
        assertThat(row(21).failure()).contains("You answered it yourself");

        answers.drop(task.id(), "You did not send it");
        assertThat(answers.waiting(task.id())).isEmpty();
        assertThat(answers.post(task.id(), pr, ImmutableMap.of(), false)).isEqualTo(new HeldAnswers.Sent(0, 0));
        verify(pullRequests, never()).replyToReviewComment(eq(REPO), eq(12), anyLong(), anyString());
    }

    @Test
    void aChangeTheUserAsksForTakesTheAnswersBackUntilItIsMade()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Why?")));
        prepare();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "done", true),
                new ReviewThreadReply(21, "on purpose", false)), Optional.of(HEAD), Optional.of(ON));

        answers.change(task, 11, "Call it retryCount.");

        assertThat(lastRound().message().text()).contains("About comment 11 they say: Call it retryCount.", "11, 21");
        assertThat(answers.waiting(task.id())).allSatisfy(row -> {
            assertThat(row.head()).isEmpty();
            assertThat(HeldAnswers.changed(row)).isTrue();
        });
        assertThat(answers.post(task.id(), pr, ImmutableMap.of(), false)).isEqualTo(new HeldAnswers.Sent(0, 0));
        assertThatThrownBy(() -> answers.change(task, 99, "Anything")).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("no longer waits");

        // What it reports next replaces the change; a comment it does not mention keeps its reply.
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "renamed", true)), Optional.of(LATER), Optional.of(ON));
        assertThat(row(11).reply()).contains("renamed");
        assertThat(row(21).reply()).contains("on purpose");
        assertThat(answers.waiting(task.id())).allSatisfy(row -> assertThat(row.head()).contains(LATER));
    }

    @Test
    void theRepliesTheUserApprovedStayTheirsWhileTheAgentMakesWhatTheyPicked()
    {
        show(thread(10, comment(11L, "bob", false, "Drop this option?")));
        prepare();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "Drop it, or keep it?", false)), Optional.of(HEAD), Optional.of(ON));

        answers.changeAndSend(task, ImmutableList.of(new HeldAnswers.Picked(11, "Drop the option?", "Drop it")), ImmutableMap.of(11L, "dropped"), true);

        assertThat(HeldAnswers.looked(row(11))).isTrue();
        assertThat(HeldAnswers.picked(row(11))).isTrue();
        // The question is the agent's own, so none of it counts as what the user typed.
        assertThat(lastRound().message().words()).isEqualTo("“Drop it” for comment 11");
        assertThat(lastRound().message().beside()).contains("You had asked about comment 11: Drop the option?");
        assertThat(row(11).head()).isEmpty();
        assertThat(row(11).postAt()).isPresent();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "I removed the option.", true)), Optional.of(LATER), Optional.of(ON));
        assertThat(row(11).reply()).contains("dropped");
        assertThat(row(11).fixed()).isTrue();
        assertThat(row(11).postAt()).isPresent();

        // What could not go out by itself waits for the user's click again, in their words.
        answers.askUser(task.id());
        assertThat(row(11).postAt()).isEmpty();
        assertThat(row(11).reply()).contains("dropped");
        assertThat(row(11).head()).contains(LATER);

        // Without the change, the approved words would not be true, so the agent's own wait for the user.
        answers.changeAndSend(task, ImmutableList.of(new HeldAnswers.Picked(11, "Drop the option?", "Drop it")), ImmutableMap.of(11L, "dropped"), false);
        assertThat(HeldAnswers.looked(row(11))).isFalse();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "one caller still needs it", false)), Optional.of(LATER), Optional.of(ON));
        assertThat(row(11).postAt()).isEmpty();
        assertThat(row(11).reply()).contains("one caller still needs it");
        assertThat(row(11).fixed()).isFalse();
    }

    @Test
    void theUsersOwnTurnLetsOutWhatItLeftAsItWasAndWhatItsAgentAnsweredAgain()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")), thread(20, comment(21L, "bob", false, "Test it.")));
        prepare();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "done", true), new ReviewThreadReply(21, "done", true)), Optional.of(HEAD), Optional.of(ON));

        // The turn changed the work, and its agent said of one comment alone how it is answered now.
        answers.approve(task.id(), LATER, true, ImmutableList.of(new ReviewThreadReply(21, "added one", true)));
        assertThat(row(11).postAt()).isEmpty();
        assertThat(row(11).reply()).contains("done");
        assertThat(row(21).postAt()).isPresent();
        assertThat(row(21).reply()).contains("added one");
        // Both stand on what the pull request has now, so one click can still send them.
        assertThat(answers.waiting(task.id())).allSatisfy(row -> assertThat(row.head()).contains(LATER));

        answers.approve(task.id(), LATER, false, ImmutableList.of());
        assertThat(row(11).postAt()).isPresent();
    }

    @Test
    void aRoundThatIsNotSavedYetGoesOutOnceItIs()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")));
        prepare();
        answers.approve(task.id(), HEAD, false, ImmutableList.of());
        assertThat(row(11).head()).isEmpty();

        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "done", true)), Optional.of(HEAD), Optional.of(ON));

        assertThat(row(11).postAt()).isPresent();
        assertThat(row(11).reply()).contains("done");
    }

    @Test
    void whatCameOfAPickWaitsForTheirClick()
    {
        show(thread(10, comment(11L, "bob", false, "Drop this option?")));
        prepare();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "Drop it, or keep it?", false)), Optional.of(HEAD), Optional.of(ON));
        answers.changeAndSend(task, ImmutableList.of(new HeldAnswers.Picked(11, "Drop the option?", "Drop it")), ImmutableMap.of(11L, "dropped"), true);
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "done", true)), Optional.of(LATER), Optional.of(ON));
        answers.askUser(task.id());

        answers.approve(task.id(), LATER, false, ImmutableList.of());

        assertThat(row(11).postAt()).isEmpty();
    }

    @Test
    void aCommitThatWentOutUnreadIsToldFromOneTheUserSent()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")));
        prepare();
        Instant asked = row(11).requestedAt();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "done", true)), Optional.of(HEAD), Optional.of(ON));
        assertThat(answers.unread(task.id(), pr)).isEmpty();
        // Its commit may be on the pull request a moment before its replies are.
        answers.approve(task.id(), HEAD, false, ImmutableList.of());
        assertThat(answers.unread(task.id(), pr)).extracting(ReviewFixReply::commentId).containsExactly(11L);

        answers.post(task.id(), pr, ImmutableMap.of(), true);
        assertThat(answers.unread(task.id(), pr)).extracting(sent -> sent.head().orElseThrow(), ReviewFixReply::requestedAt).containsExactly(tuple(HEAD, asked));

        show(thread(20, comment(21L, "bob", false, "Test it.")));
        prepare();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(21, "done", true)), Optional.of(LATER), Optional.of(HEAD));
        // The user's click takes back that it may go out by itself.
        answers.approve(task.id(), LATER, false, ImmutableList.of());
        answers.post(task.id(), pr, ImmutableMap.of(21L, "done"), false);
        assertThat(row(21).postedAt()).isPresent();
        assertThat(answers.unread(task.id(), pr)).extracting(ReviewFixReply::commentId).containsExactly(11L);
    }

    @Test
    void anAnswerMayNotFitOnceSomebodyWroteAfterItsComment()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")));
        prepare();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "done", true)), Optional.of(HEAD), Optional.of(ON));
        assertThat(answers.wentOn(pr, answers.waiting(task.id()))).isFalse();

        show(thread(10, comment(11L, "bob", false, "Rename it."), comment(12L, "bob", false, "Never mind, keep it.")));
        assertThat(answers.wentOn(pr, answers.waiting(task.id()))).isTrue();
    }

    @Test
    void whatItMendsWaitsWithTheAnswersAndKeepsItsOwnWords()
    {
        show();
        answers.mend(task, pr, Chore.FAILING_CHECKS, NOW, "The checks failed.", "Change only what the fix needs.", Optional.empty(), false);
        assertThat(lastRound().idempotencyKey()).startsWith(AgentTurn.HELD_PREFIX);
        assertThat(lastRound().message().text()).contains("# Fix pull request #12", "The checks failed. Hold your work here", "Change only what the fix needs.",
                "with message set to one short sentence for the user").doesNotContain("reviewReplies");
        long id = NOW.getEpochSecond();
        assertThat(row(id).postAt()).isEmpty();
        assertThat(HeldAnswers.sender(row(id))).isEmpty();
        answers.ended(mended("A test expected the old name. I changed it."), Optional.of(HEAD), Optional.of(ON));
        assertThat(row(id).reply()).contains("A test expected the old name. I changed it.");
        assertThat(row(id).head()).contains(HEAD);
        assertThat(answers.goesOn(task.id(), HEAD)).isTrue();

        // The answers that join it stand on a newer commit, which holds the fix as well.
        show(thread(10, comment(11L, "bob", false, "Rename it.")));
        prepare();
        assertThat(row(id).head()).contains(HEAD);
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "done", true)), Optional.of(LATER), Optional.of(ON));
        assertThat(row(id).head()).contains(LATER);
        assertThat(row(id).reply()).contains("A test expected the old name. I changed it.");

        // The user's wish about the fix goes back with everything that waits, and what the agent reports on is both.
        answers.change(task, id, "Keep the old name too.");
        assertThat(lastRound().message().text()).contains("The user read your fix before pushing it. They say: Keep the old name too.",
                "with message set to one short sentence for the user", "and reviewReplies for each of these comments: 11.");
        answers.ended(mended("Both names work now."), Optional.of(HEAD), Optional.of(ON));
        assertThat(row(id).reply()).contains("Both names work now.");
        assertThat(HeldAnswers.changed(row(id))).isTrue();

        // Its push is all it needs, so nothing is posted for it.
        assertThat(answers.post(task.id(), pr, ImmutableMap.of(), false)).isEqualTo(new HeldAnswers.Sent(1, 0));
        assertThat(row(id).postedAt()).isPresent();
        verify(pullRequests, times(1)).replyToReviewComment(anyString(), anyInt(), anyLong(), anyString());
    }

    @Test
    void aFixGoesWhenTheAgentFoundNothingToChangeOrThePullRequestNoLongerNeedsIt()
    {
        show();
        long id = NOW.getEpochSecond();
        answers.mend(task, pr, Chore.CONFLICT, NOW, "It conflicts.", "Change only what the fix needs.", Optional.empty(), false);
        answers.ended(mended("Nothing conflicts."), Optional.of(ON), Optional.of(ON));
        assertThat(row(id).failure()).contains("The agent found nothing to change");

        PullRequest now = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(now.repo()).thenReturn(REPO);
        when(now.number()).thenReturn(12);
        when(now.author()).thenReturn("me");
        answers.mend(task, pr, Chore.CONFLICT, NOW, "It conflicts.", "Change only what the fix needs.", Optional.empty(), false);
        // The host still works out whether it can merge.
        assertThat(answers.settled(task.id(), now)).hasSize(1);
        when(now.mergeable()).thenReturn(true);
        assertThat(answers.settled(task.id(), now)).isEmpty();
        assertThat(row(id).failure()).contains("The pull request no longer needs it");

        answers.mend(task, pr, Chore.FAILING_CHECKS, NOW, "The checks failed.", "Change only what the fix needs.", Optional.empty(), false);
        when(now.ciStatus()).thenReturn(PullRequestDetail.CiStatus.PENDING);
        assertThat(answers.settled(task.id(), now)).hasSize(1);
        when(now.ciStatus()).thenReturn(PullRequestDetail.CiStatus.PASSING);
        assertThat(answers.settled(task.id(), now)).isEmpty();
    }

    @Test
    void answersARuleMaySendGoOutByThemselvesUntilTheUserTakesThemUp()
    {
        show(thread(10, comment(11L, "bob", false, "Rename it.")));
        HeldAnswers.Sender rule = new HeldAnswers.Sender("found-1a2b3c", 7);
        answers.prepare(task, pr, answers.unasked(pr, Optional.of(task.id())), "Answer them.", Optional.of(rule), true);
        assertThat(HeldAnswers.sender(row(11))).contains(rule);
        assertThat(HeldAnswers.looked(row(11))).isTrue();
        answers.ended(ended(TurnState.COMPLETED, true, new ReviewThreadReply(11, "done", true)), Optional.of(HEAD), Optional.of(ON));
        assertThat(row(11).postAt()).isPresent();
        assertThat(row(11).reply()).contains("done");

        // It reads as the agent wrote it, also where that is not what the rule may send.
        answers.askUser(task.id());
        assertThat(row(11).postAt()).isEmpty();
        assertThat(HeldAnswers.changed(row(11))).isFalse();
        answers.change(task, 11, "Call it retryCount.");
        assertThat(HeldAnswers.sender(row(11))).isEmpty();
    }

    @Test
    void theRuleThatMaySendAFixLosesThatOnceTheUserTakesItUp()
    {
        show();
        long id = NOW.getEpochSecond();
        HeldAnswers.Sender rule = new HeldAnswers.Sender("builtin-hand-off-chores", 7);
        answers.mend(task, pr, Chore.FAILING_CHECKS, NOW, "The checks failed.", "Change only what the fix needs.", Optional.of(rule), true);
        assertThat(HeldAnswers.looked(row(id))).isTrue();
        assertThat(row(id).postAt()).isPresent();
        assertThat(HeldAnswers.sender(row(id))).contains(rule);
        answers.askUser(task.id());
        answers.ended(mended("I fixed it."), Optional.of(HEAD), Optional.of(ON));
        assertThat(row(id).postAt()).isPresent();

        answers.change(task, id, "Not like this.");
        assertThat(row(id).postAt()).isEmpty();
        assertThat(HeldAnswers.sender(row(id))).isEmpty();

        answers.mend(task, pr, Chore.FAILING_CHECKS, NOW, "The checks failed.", "Change only what the fix needs.", Optional.of(rule), false);
        assertThat(HeldAnswers.sender(row(id))).contains(rule);
        assertThat(HeldAnswers.looked(row(id))).isFalse();
    }

    private void show(PrTimelineEvent... threads)
    {
        when(details.find(12L)).thenReturn(Optional.of(detail(threads)));
    }

    private void prepare()
    {
        answers.prepare(task, pr, answers.unasked(pr, Optional.of(task.id())), "Answer them.", Optional.empty(), false);
    }

    private AgentTurn ended(TurnState state, boolean ready, ReviewThreadReply... replies)
    {
        return TestReviewFixService.turn(task, lastRound().idempotencyKey()).markDeliveryStarted(NOW).running(new ProviderTurnRef("provider-turn"), Optional.empty())
                .withDevelopmentResult(new DevelopmentResultReport(ready, ready ? Optional.empty() : Optional.of("A test fails"), ImmutableList.copyOf(replies)))
                .finish(state, AgentMetrics.empty(), state == TurnState.COMPLETED ? Optional.empty() : Optional.of("The agent stopped"), NOW);
    }

    private AgentTurn mended(String said)
    {
        return TestReviewFixService.turn(task, lastRound().idempotencyKey()).markDeliveryStarted(NOW).running(new ProviderTurnRef("provider-turn"), Optional.empty())
                .withDevelopmentResult(new DevelopmentResultReport(true, Optional.of(said))).finish(TurnState.COMPLETED, AgentMetrics.empty(), Optional.empty(), NOW);
    }

    private StartAgentTurnCommand lastRound()
    {
        ArgumentCaptor<StartAgentTurnCommand> started = ArgumentCaptor.forClass(StartAgentTurnCommand.class);
        verify(turns, times(rounds)).start(started.capture());
        return started.getValue();
    }

    private ReviewFixReply row(long commentId)
    {
        return answers.find(task.id(), commentId).orElseThrow();
    }
}
