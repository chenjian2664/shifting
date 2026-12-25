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
package io.github.shiftinglabs.shifting.app.steps;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agent.RelatedWorkspaceWork;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRefreshService;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestsRefreshed;
import io.github.shiftinglabs.shifting.app.steps.StepWork.Outcome;
import io.github.shiftinglabs.shifting.app.utils.BackgroundWorker;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.SlackMessage;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Random;
import java.util.Set;
import java.util.function.Function;

import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestPullRequestSteps
{
    private static final Instant NOW = Instant.parse("2026-11-15T12:00:00Z");
    private static final String PULL = WorkLink.pullRequest(8, 40);
    private static final SlackMessage TELL_ANA = new SlackMessage("T1", "C1", Optional.of("1799000000.000100"), "ana in #uploads", "An upload over the limit says why now.");
    private static final TicketComment COMMENT = new TicketComment("connection", "cloud", "10042", "DEMO-7", "Merged.");

    private final InMemoryPullRequestStepStore store = new InMemoryPullRequestStepStore();
    private final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    private final PullRequestStore pullRequests = mock(PullRequestStore.class);
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final PullRequestRefreshService refresh = mock(PullRequestRefreshService.class);
    private final MovingClock clock = new MovingClock();
    private final Work slack = new Work(SlackMessage.class);
    private final Work ticket = new Work(TicketComment.class);
    private final Deque<Runnable> told = new ArrayDeque<>();
    private final PullRequestSteps steps = new PullRequestSteps(store, ownership, pullRequests, ImmutableList.of(slack, ticket), _ -> told.add(this::look), clock);
    private final DefaultListableBeanFactory beans = new DefaultListableBeanFactory();
    private final StepRunner runner = new StepRunner(store, steps, tasks, beans.getBeanProvider(PullRequestRefreshService.class), clock,
            new BackgroundWorker(Runnable::run, LoggerFactory.getLogger(TestPullRequestSteps.class)));
    private final StepsReader reader = new StepsReader(mock(TicketSteps.class), steps, mock(RelatedWorkspaceWork.class), ownership, tasks);
    private final PullRequest pull = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));

    @BeforeEach
    void setUp()
    {
        beans.registerSingleton("refresh", refresh);
        when(ownership.key("workspace", 40)).thenReturn(Optional.of(PULL));
        when(ownership.makers(anyString(), anyInt())).thenReturn(ImmutableSet.of());
        when(pull.repo()).thenReturn("owner/repo");
        when(pull.number()).thenReturn(40);
        when(pull.state()).thenReturn("open");
        when(pull.createdAt()).thenReturn(NOW.minus(Duration.ofDays(2)));
        when(pullRequests.findByHostingRepository(8, 40)).thenReturn(Optional.of(pull));
    }

    @Test
    void aStepIsDoneOnceWhenItsPullRequestMerges()
    {
        PullRequestStep step = steps.add("workspace", 40, Moment.MERGED, TELL_ANA);
        look();
        assertThat(slack.ran).isEmpty();

        merge(NOW.plusSeconds(30));
        look();
        look();
        assertThat(slack.ran).singleElement().satisfies(ran -> {
            assertThat(ran.action()).isEqualTo(TELL_ANA);
            assertThat(ran.state()).isEqualTo(State.STARTED);
            assertThat(ran.attempt()).isEqualTo(1);
        });
        assertThat(steps.list("workspace", 40)).singleElement().satisfies(done -> {
            assertThat(done.id()).isEqualTo(step.id());
            assertThat(done.state()).isEqualTo(State.DONE);
            assertThat(done.result()).contains("https://demo.slack.com/archives/C1/p1");
        });
    }

    @Test
    void aMergeFromWhileShiftingWasClosedIsSeenAtTheNextStart()
    {
        steps.add("workspace", 40, Moment.MERGED, COMMENT);
        merge(NOW.minusSeconds(10));
        runner.restore();
        assertThat(ticket.ran).hasSize(1);
    }

    @Test
    void whatIsSentNowDoesNotWaitForTheNextLook()
    {
        steps.add("workspace", 40, Moment.NOW, TELL_ANA);
        told.remove().run();
        assertThat(slack.ran).hasSize(1);
    }

    @Test
    void aPullRequestThatClosesWithoutAMergeDoesNothingUntilItIsReopenedAndMerged()
    {
        steps.add("workspace", 40, Moment.MERGED, COMMENT);
        when(pull.state()).thenReturn("closed");
        when(pull.closedAt()).thenReturn(NOW.minusSeconds(60));
        look();
        assertThat(ticket.ran).isEmpty();
        assertThat(reader.read("workspace", 40).steps()).singleElement().satisfies(planned -> {
            assertThat(planned.step().state()).isEqualTo(State.LEFT_OUT);
            assertThat(planned.since()).contains(NOW.minusSeconds(60));
        });

        when(pull.state()).thenReturn("open");
        assertThat(reader.read("workspace", 40).steps()).singleElement().satisfies(planned -> assertThat(planned.step().state()).isEqualTo(State.PLANNED));
        merge(NOW);
        look();
        assertThat(ticket.ran).hasSize(1);
        assertThat(only().state()).isEqualTo(State.DONE);
    }

    @Test
    void theConversationThatPlannedAStepLeavesItOutWithItsPullRequest()
    {
        AgentTask task = task(Optional.of(pull));
        steps.add(task, TurnId.random(), Moment.MERGED, TELL_ANA, Optional.of("When this is merged, tell ana."), true);
        String id = task.id().toString();
        assertThat(reader.ofTask(id).steps()).singleElement().satisfies(planned -> {
            assertThat(planned.step().state()).isEqualTo(State.PLANNED);
            assertThat(planned.pull()).map(StepPull::stands).contains(StepPull.Stands.OPEN);
        });

        when(pull.state()).thenReturn("closed");
        when(pull.closedAt()).thenReturn(NOW.minusSeconds(60));
        assertThat(reader.ofTask(id).steps()).singleElement().satisfies(planned -> {
            assertThat(planned.step().state()).isEqualTo(State.LEFT_OUT);
            assertThat(planned.pull()).map(StepPull::stands).contains(StepPull.Stands.CLOSED);
            assertThat(planned.since()).contains(NOW.minusSeconds(60));
        });
    }

    @Test
    void wordsToPeopleAskFirstOnceTheyAreNoNewsAndTheRestGoesOn()
    {
        steps.add("workspace", 40, Moment.MERGED, TELL_ANA);
        steps.add("workspace", 40, Moment.MERGED, COMMENT);
        merge(NOW.minus(Duration.ofDays(2)));
        look();
        assertThat(slack.ran).isEmpty();
        assertThat(ticket.ran).hasSize(1);

        PullRequestStep asks = steps.waiting().getFirst();
        assertThat(asks.state()).isEqualTo(State.ASKS);
        steps.send(asks.id(), asks.revision());
        look();
        assertThat(slack.ran).hasSize(1);
        assertThat(steps.waiting()).isEmpty();
    }

    @Test
    void aStepWaitsForAClosedAppAndAsksOnceThatTookADay()
    {
        steps.add("workspace", 40, Moment.MERGED, TELL_ANA);
        slack.waitsFor = Optional.of("Open Slack");
        merge(NOW);
        look();
        assertThat(only().state()).isEqualTo(State.PLANNED);
        clock.now = NOW.plus(Duration.ofHours(25));
        look();
        assertThat(only().state()).isEqualTo(State.ASKS);

        // Their click counts from now on, and not for ever.
        steps.send(only().id(), only().revision());
        look();
        assertThat(only().state()).isEqualTo(State.PLANNED);
        clock.now = clock.now.plus(Duration.ofHours(25));
        look();
        assertThat(only().state()).isEqualTo(State.ASKS);
        slack.waitsFor = Optional.empty();
        steps.send(only().id(), only().revision());
        look();
        assertThat(slack.ran).hasSize(1);
    }

    @Test
    void anAnswerThatGotLostIsNeverFollowedByASecondSendWithoutAClick()
    {
        steps.add("workspace", 40, Moment.NOW, TELL_ANA);
        slack.answer = _ -> {
            throw new IllegalStateException("The window went away");
        };
        look();
        look();
        assertThat(only().state()).isEqualTo(State.UNSURE);
        assertThat(only().detail().orElseThrow()).contains("The window went away");
        assertThat(slack.ran).hasSize(1);

        slack.answer = Work::sent;
        steps.send(only().id(), only().revision());
        look();
        assertThat(slack.ran).extracting(PullRequestStep::attempt).containsExactly(1, 2);
        assertThat(only().state()).isEqualTo(State.DONE);
    }

    @Test
    void aRemoteFailureReadsAsAPersonWouldSayIt()
    {
        steps.add("workspace", 40, Moment.NOW, COMMENT);
        ticket.answer = _ -> {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Jira could not be reached.");
        };
        look();
        assertThat(only().state()).isEqualTo(State.UNSURE);
        assertThat(only().detail()).contains("Shifting did not hear whether it went out. Jira could not be reached.");
        ticket.repeatable = true;
        steps.send(only().id(), only().revision());
        look();
        assertThat(only().state()).isEqualTo(State.FAILED);
        assertThat(only().detail()).contains("Jira could not be reached.");
    }

    @Test
    void wordsThatCannotHoldTheAddressFailInsteadOfWaitingForEver()
    {
        when(pull.htmlUrl()).thenReturn("https://github.com/owner/repo/pull/40");
        PullRequestStep tooLong = steps.add("workspace", 40, Moment.NOW, new SlackMessage("T1", "C1", Optional.empty(), "ana in #uploads", "{pull request}" + "x".repeat(4980)));
        PullRequestStep nothingElse = steps.add(task(Optional.empty()), TurnId.random(), Moment.NOW,
                new SlackMessage("T1", "C1", Optional.empty(), "ana in #uploads", "{pull request}"), Optional.of("tell ana now"), true);
        look();
        assertThat(slack.ran).isEmpty();
        assertThat(steps.require(tooLong.id())).extracting(PullRequestStep::state, PullRequestStep::detail)
                .containsExactly(State.FAILED, Optional.of("Its words are too long with the address of the pull request"));
        assertThat(steps.require(nothingElse.id())).extracting(PullRequestStep::state, PullRequestStep::detail)
                .containsExactly(State.FAILED, Optional.of("Its words name the pull request, and there is none yet"));
    }

    @Test
    void whatAnAgentSentAtOnceIsKeptAsDoneAndARecordThatCannotBeSavedIsNoFailure()
    {
        AgentTask task = task(Optional.of(pull));
        TurnId turn = TurnId.random();
        steps.sent(task, turn, COMMENT, Optional.of("https://demo.example/browse/DEMO-7"));
        look();
        assertThat(ticket.ran).isEmpty();
        assertThat(only()).satisfies(sent -> {
            assertThat(sent.state()).isEqualTo(State.DONE);
            assertThat(sent.pullRequest()).contains(PULL);
            assertThat(sent.turnId()).contains(turn.toString());
            assertThat(sent.result()).contains("https://demo.example/browse/DEMO-7");
            assertThat(sent.revision()).as("nothing planned it").isZero();
        });

        when(ownership.ownPullRequest(any())).thenThrow(new IllegalStateException("The database is closed"));
        steps.sent(task, turn, COMMENT, Optional.empty());
        assertThat(steps.list("workspace", 40)).hasSize(1);
    }

    @Test
    void whatTheUserAllowsNowIsDoneOnceWithTheAddressTheySaw()
    {
        when(pull.htmlUrl()).thenReturn("https://github.com/owner/repo/pull/40");
        AgentTask task = task(Optional.of(pull));
        TurnId turn = TurnId.random();
        StepAction shown = steps.ready(task, new SlackMessage("T1", "C1", Optional.empty(), "#uploads", "It works now: {pull request}"));
        assertThat(shown).isEqualTo(new SlackMessage("T1", "C1", Optional.empty(), "#uploads", "It works now: https://github.com/owner/repo/pull/40"));
        assertThat(slack.ran).isEmpty();

        assertThat(runner.now(task, turn, shown)).isEqualTo(Outcome.done(Optional.of("https://demo.slack.com/archives/C1/p1")));
        assertThat(slack.ran).singleElement().satisfies(ran -> assertThat(ran.action()).isEqualTo(shown));
        assertThatThrownBy(() -> runner.now(task, turn, shown)).hasMessageContaining("done in this turn already");
        look();
        assertThat(slack.ran).hasSize(1);
        assertThat(only().moment()).isEqualTo(Moment.NOW);

        slack.answer = _ -> {
            throw new IllegalStateException("socket closed");
        };
        assertThat(runner.now(task, TurnId.random(), shown).state()).isEqualTo(State.UNSURE);
        look();
        assertThat(slack.ran).hasSize(2);

        // What surely did not go out waits nowhere, and the user can allow it again in the same turn.
        TurnId again = TurnId.random();
        slack.answer = _ -> Outcome.later("Slack could not be reached");
        assertThat(runner.now(task, again, shown)).isEqualTo(Outcome.failed("Slack could not be reached"));
        look();
        assertThat(slack.ran).hasSize(3);
        assertThat(steps.waiting()).extracting(PullRequestStep::state).containsExactly(State.UNSURE);
        slack.answer = Work::sent;
        assertThat(runner.now(task, again, shown).state()).isEqualTo(State.DONE);
    }

    @Test
    void whatCouldNotBeginIsPlannedAgainAndSaysWhy()
    {
        steps.add("workspace", 40, Moment.MERGED, TELL_ANA);
        assertThat(reader.read("workspace", 40).steps().getFirst().waitsFor()).as("before the merge").isEmpty();
        slack.answer = _ -> Outcome.later("Slack could not be reached");
        merge(NOW);
        look();
        assertThat(only().state()).isEqualTo(State.PLANNED);
        assertThat(reader.read("workspace", 40).steps().getFirst().waitsFor()).contains("Slack could not be reached");

        slack.answer = Work::sent;
        look();
        assertThat(only().state()).isEqualTo(State.DONE);
        assertThat(only().detail()).isEmpty();
        assertThat(slack.ran).hasSize(2);
    }

    @Test
    void aDraftIsNotOpenYetAndAnAgentsWordsStayAWhileToBeLookedAt()
    {
        AgentTask task = task(Optional.of(pull));
        when(pull.draft()).thenReturn(true);
        when(pull.updatedAt()).thenReturn(NOW);
        steps.add("workspace", 40, Moment.OPENED, TELL_ANA);
        steps.add(task, TurnId.random(), Moment.OPENED, COMMENT, Optional.of("When this opens, comment on DEMO-7"), true);
        runner.check();
        assertThat(slack.ran).isEmpty();

        when(pull.draft()).thenReturn(false);
        runner.check();
        assertThat(slack.ran).hasSize(1);
        assertThat(ticket.ran).as("planned a moment ago, by an agent").isEmpty();
        assertThat(reader.read("workspace", 40).steps()).filteredOn(planned -> planned.step().action().equals(COMMENT)).singleElement()
                .satisfies(planned -> assertThat(planned.waitsFor()).contains("Goes in a few minutes, so that you can look at it first"));
        look();
        assertThat(ticket.ran).hasSize(1);
    }

    @Test
    void aDraftThatIsClosedWasNeverOpened()
    {
        when(pull.draft()).thenReturn(true);
        steps.add("workspace", 40, Moment.OPENED, TELL_ANA);
        look();
        when(pull.state()).thenReturn("closed");
        when(pull.closedAt()).thenReturn(NOW);
        look();
        assertThat(slack.ran).isEmpty();
        assertThat(reader.read("workspace", 40).steps()).singleElement().satisfies(planned -> assertThat(planned.step().state()).isEqualTo(State.LEFT_OUT));
        merge(NOW);
        when(pull.updatedAt()).thenReturn(NOW);
        look();
        assertThat(slack.ran).hasSize(1);
    }

    @Test
    void wordsForAnOpeningOfLastWeekAskFirstAlsoWhenSomebodyWroteThereToday()
    {
        PullRequestStep step = steps.add(task(Optional.empty()), TurnId.random(), Moment.OPENED, TELL_ANA, Optional.of("when it opens, tell ana"), true);
        store.update(step, step.toBuilder().pullRequest(Optional.of(PULL)).build());
        when(pull.createdAt()).thenReturn(NOW.plusSeconds(60));
        clock.now = NOW.plus(Duration.ofDays(6));
        when(pull.updatedAt()).thenReturn(clock.now.minusSeconds(3600));
        look();
        assertThat(slack.ran).isEmpty();
        assertThat(steps.require(step.id()).state()).isEqualTo(State.ASKS);
    }

    @Test
    void whatCannotBeDoneNowIsRefusedBeforeTheUserIsAsked()
    {
        AgentTask task = task(Optional.empty());
        SlackMessage tell = new SlackMessage("T1", "C1", Optional.empty(), "#uploads", "It works now: {pull request}");
        assertThatThrownBy(() -> steps.ready(task, tell)).hasMessage("Its words name the pull request, and there is none yet");
        slack.waitsFor = Optional.of("Waits until Shifting’s window is open");
        assertThatThrownBy(() -> steps.ready(task, TELL_ANA)).hasMessage("Waits until Shifting’s window is open");
        assertThat(store.listByTask(task.id().toString())).isEmpty();
    }

    @Test
    void whatWasUnderWayWhenShiftingStoppedIsUnsureUnlessItCanBeDoneAgain()
    {
        steps.add("workspace", 40, Moment.NOW, TELL_ANA);
        steps.add("workspace", 40, Moment.NOW, COMMENT);
        store.listByPullRequest(PULL).forEach(step -> store.update(step, step.begin(NOW)));
        ticket.repeatable = true;
        runner.restore();
        assertThat(steps.list("workspace", 40)).extracting(PullRequestStep::state).containsExactlyInAnyOrder(State.UNSURE, State.DONE);
        assertThat(slack.ran).isEmpty();
    }

    @Test
    void aFailureSaysWhyAndCanBeTriedAgain()
    {
        steps.add("workspace", 40, Moment.NOW, COMMENT);
        ticket.answer = _ -> Outcome.failed("Jira sign-in ended");
        look();
        assertThat(only().state()).isEqualTo(State.FAILED);
        assertThat(only().detail()).contains("Jira sign-in ended");
        look();
        assertThat(ticket.ran).hasSize(1);
        ticket.answer = Work::sent;
        steps.send(only().id(), only().revision());
        look();
        assertThat(only().state()).isEqualTo(State.DONE);
        assertThat(only().detail()).isEmpty();
    }

    @Test
    void theUserCanChangeTheWordsUntilItBegins()
    {
        PullRequestStep planned = steps.add("workspace", 40, Moment.MERGED, COMMENT);
        TicketComment other = new TicketComment("connection", "cloud", "10042", "DEMO-7", "Merged, and it says why now.");
        PullRequestStep changed = steps.change(planned.id(), planned.revision(), Moment.MERGED, other);
        assertThatThrownBy(() -> steps.change(planned.id(), planned.revision(), Moment.MERGED, COMMENT)).isInstanceOf(ResponseStatusException.class);
        merge(NOW);
        look();
        assertThat(ticket.ran).extracting(PullRequestStep::action).containsExactly(other);
        assertThatThrownBy(() -> steps.leaveOut(changed.id(), only().revision())).hasMessageContaining("changed meanwhile");
    }

    @Test
    void whatTheUserMovesToNowOrChangesAfterTheMergeIsNoOldNews()
    {
        PullRequestStep first = steps.add("workspace", 40, Moment.MERGED, TELL_ANA);
        PullRequestStep second = steps.add("workspace", 40, Moment.MERGED, TELL_ANA);
        clock.now = NOW.plus(Duration.ofDays(3));
        steps.change(first.id(), first.revision(), Moment.NOW, TELL_ANA);
        look();
        assertThat(slack.ran).hasSize(1);

        merge(clock.now.minusSeconds(60));
        SlackMessage corrected = new SlackMessage("T1", "C1", Optional.of("1799000000.000100"), "ana in #uploads", "An upload over the limit says why.");
        steps.change(second.id(), second.revision(), Moment.MERGED, corrected);
        look();
        assertThat(slack.ran).extracting(PullRequestStep::action).containsExactly(TELL_ANA, corrected);
        assertThat(steps.waiting()).isEmpty();
    }

    @Test
    void whatTheUserMovesToTheMergeWaitsForItAlsoWhenTheyHadSentItBefore()
    {
        steps.add("workspace", 40, Moment.NOW, TELL_ANA);
        slack.answer = _ -> Outcome.failed("Slack refused it: the channel is archived");
        look();
        slack.answer = Work::sent;
        slack.waitsFor = Optional.of("Open Slack");
        steps.send(only().id(), only().revision());
        assertThat(steps.change(only().id(), only().revision(), Moment.MERGED, TELL_ANA).released()).isEmpty();
        slack.waitsFor = Optional.empty();
        look();
        assertThat(slack.ran).as("the pull request is still open").hasSize(1);

        merge(clock.now);
        look();
        assertThat(slack.ran).hasSize(2);
        assertThat(only().state()).isEqualTo(State.DONE);
    }

    @Test
    void whatFailedWaitsForItsNewMomentAndNotForTheUser()
    {
        steps.add("workspace", 40, Moment.NOW, TELL_ANA);
        slack.answer = _ -> Outcome.failed("Slack refused it: the channel is archived");
        look();
        PullRequestStep moved = steps.change(only().id(), only().revision(), Moment.MERGED, TELL_ANA);
        assertThat(steps.waiting()).isEmpty();
        // The page saves the new moment and then says that the user wants it.
        steps.send(moved.id(), moved.revision());
        look();
        assertThat(slack.ran).hasSize(1);
        assertThat(only()).extracting(PullRequestStep::state, PullRequestStep::detail).containsExactly(State.PLANNED, Optional.empty());

        PullRequestStep now = steps.change(only().id(), only().revision(), Moment.NOW, COMMENT);
        look();
        assertThat(ticket.ran).hasSize(1);
        assertThat(now.author()).isEqualTo(Author.USER);
    }

    @Test
    void anIdeaForNowThatTheUserAddsDaysLaterGoesAtOnce()
    {
        PullRequestStep idea = steps.add(task(Optional.empty()), TurnId.random(), Moment.NOW, TELL_ANA, Optional.empty(), false);
        clock.now = NOW.plus(Duration.ofDays(3));
        steps.change(idea.id(), idea.revision(), Moment.NOW, TELL_ANA);
        look();
        assertThat(slack.ran).hasSize(1);
    }

    @Test
    void itsWordsGetTheAddressOfThePullRequest()
    {
        when(pull.htmlUrl()).thenReturn("https://github.com/owner/repo/pull/40");
        steps.add("workspace", 40, Moment.NOW, new TicketComment("connection", "cloud", "10042", "DEMO-7", "Merged: {pull request}"));
        look();
        assertThat(ticket.ran).extracting(ran -> ((TicketComment) ran.action()).text()).containsExactly("Merged: https://github.com/owner/repo/pull/40");
        assertThat(((TicketComment) only().action()).text()).isEqualTo("Merged: {pull request}");

        AgentTask task = task(Optional.empty());
        PullRequestStep early = steps.add(task, TurnId.random(), Moment.NOW, new TicketComment("connection", "cloud", "10042", "DEMO-7", "See {pull request}"),
                Optional.of("tell DEMO-7 now"), true);
        look();
        assertThat(steps.require(early.id()).detail()).contains("Its words name the pull request, and there is none yet");
        assertThat(ticket.ran).hasSize(1);

        // Once there is one, a second try has it.
        when(ownership.ownPullRequest(task)).thenReturn(Optional.of(pull));
        look();
        assertThat(ticket.ran).hasSize(1);
        assertThat(steps.require(early.id()).pullRequest()).contains(PULL);
        steps.send(early.id(), steps.require(early.id()).revision());
        look();
        assertThat(ticket.ran).extracting(ran -> ((TicketComment) ran.action()).text()).last().isEqualTo("See https://github.com/owner/repo/pull/40");
        assertThat(steps.require(early.id()).state()).isEqualTo(State.DONE);
    }

    @Test
    void whatNobodyKnewOfIsDoneOnceTheUserFoundIt()
    {
        ticket.answer = _ -> Outcome.unsure("Jira did not answer");
        steps.add("workspace", 40, Moment.NOW, COMMENT);
        assertThatThrownBy(() -> steps.found(only().id(), only().revision())).hasMessage("Nobody has to look for this step");
        look();
        assertThat(only().state()).isEqualTo(State.UNSURE);

        assertThat(steps.found(only().id(), only().revision()).state()).isEqualTo(State.DONE);
        look();
        assertThat(ticket.ran).hasSize(1);
    }

    @Test
    void whatTheUserLeavesOutIsGone()
    {
        PullRequestStep planned = steps.add("workspace", 40, Moment.MERGED, COMMENT);
        steps.leaveOut(planned.id(), planned.revision());
        merge(NOW);
        look();
        assertThat(ticket.ran).isEmpty();
        assertThat(steps.list("workspace", 40)).isEmpty();
    }

    @Test
    void anAgentsIdeaDoesNothingUntilTheUserAddsIt()
    {
        AgentTask task = task(Optional.of(pull));
        PullRequestStep idea = steps.add(task, TurnId.random(), Moment.MERGED, COMMENT, Optional.empty(), false);
        assertThat(idea.state()).isEqualTo(State.IDEA);
        merge(NOW);
        look();
        assertThat(ticket.ran).isEmpty();

        steps.send(idea.id(), idea.revision());
        look();
        assertThat(ticket.ran).extracting(PullRequestStep::author).containsExactly(Author.AGENT);
        for (int i = 0; i < 5; i++) {
            steps.add(task, TurnId.random(), Moment.MERGED, comment("Idea " + i), Optional.empty(), false);
        }
        assertThatThrownBy(() -> steps.add(task, TurnId.random(), Moment.MERGED, comment("One more"), Optional.empty(), false))
                .hasMessageContaining("5 ideas of this task already wait");
    }

    @Test
    void ideasThatTheUserLeftOutDoNotComeBackInOtherWords()
    {
        AgentTask task = task(Optional.of(pull));
        for (int i = 0; i < 5; i++) {
            PullRequestStep idea = steps.add(task, TurnId.random(), Moment.MERGED, comment("Idea " + i), Optional.empty(), false);
            steps.leaveOut(idea.id(), idea.revision());
        }
        assertThatThrownBy(() -> steps.add(task, TurnId.random(), Moment.MERGED, comment("Idea 1, again"), Optional.empty(), false)).hasMessageContaining("were left out");

        // What the user asks for is no idea, and one that they added is none any more.
        assertThat(steps.add(task, TurnId.random(), Moment.MERGED, comment("Asked"), Optional.of("comment on DEMO-7 when this is merged"), true).state()).isEqualTo(State.PLANNED);
        AgentTask another = task(Optional.of(pull));
        for (int i = 0; i < 6; i++) {
            PullRequestStep idea = steps.add(another, TurnId.random(), Moment.MERGED, comment("Good idea " + i), Optional.empty(), false);
            steps.send(idea.id(), idea.revision());
        }
    }

    @Test
    void theUsersSentencePlansItAndASecondCallInTheTurnIsTheSameStep()
    {
        AgentTask task = task(Optional.of(pull));
        TurnId turn = TurnId.random();
        PullRequestStep planned = steps.add(task, turn, Moment.MERGED, COMMENT, Optional.of("when this is merged, comment on DEMO-7"), true);
        assertThat(planned.state()).isEqualTo(State.PLANNED);
        assertThat(planned.pullRequest()).contains(PULL);
        assertThat(steps.add(task, turn, Moment.MERGED, COMMENT, Optional.of("when this is merged, comment on DEMO-7"), true)).isEqualTo(planned);
        assertThat(steps.listByTask(task.id().toString())).containsExactly(planned);
    }

    @Test
    void theSameStepInALaterTurnIsNoSecondOneAndTheUsersSentenceMakesAPlanOfAnIdea()
    {
        AgentTask task = task(Optional.of(pull));
        PullRequestStep idea = steps.add(task, TurnId.random(), Moment.MERGED, COMMENT, Optional.empty(), false);
        TurnId later = TurnId.random();
        PullRequestStep planned = steps.add(task, later, Moment.MERGED, COMMENT, Optional.of("yes, comment on DEMO-7 when this is merged"), true);
        assertThat(planned.id()).isEqualTo(idea.id());
        assertThat(planned.state()).isEqualTo(State.PLANNED);
        assertThat(planned.said()).contains("yes, comment on DEMO-7 when this is merged");
        assertThat(planned.turnId()).as("the turn that shows it now").contains(later.toString());
        assertThat(steps.add(task, TurnId.random(), Moment.MERGED, COMMENT, Optional.empty(), false)).isEqualTo(planned);

        merge(NOW);
        look();
        look();
        assertThat(ticket.ran).hasSize(1);
    }

    @Test
    void oneMessageGoesToAPlaceAndNewWordsTakeThePlaceOfThoseThatAnAgentPlanned()
    {
        AgentTask task = task(Optional.of(pull));
        TurnId turn = TurnId.random();
        PullRequestStep planned = steps.add(task, turn, Moment.MERGED, comment("10 MB work"), Optional.of("when this is merged, comment on DEMO-7 that 10 MB work"), true);
        assertThat(steps.worded(task, Moment.MERGED, COMMENT)).contains(planned);
        steps.add(task, turn, Moment.MERGED, comment("An idea beside it"), Optional.empty(), false);

        // The user puts it right in a later message, or in another task of the pull request.
        clock.now = NOW.plusSeconds(60);
        TurnId later = TurnId.random();
        PullRequestStep changed = steps.add(task, later, Moment.MERGED, comment("20 MB work"), Optional.of("sorry, when this is merged, comment on DEMO-7 that 20 MB work"), true);
        assertThat(changed).extracting(PullRequestStep::id, PullRequestStep::state, PullRequestStep::turnId, PullRequestStep::action)
                .containsExactly(planned.id(), State.PLANNED, Optional.of(later.toString()), comment("20 MB work"));
        AgentTask other = task(Optional.of(pull));
        assertThat(steps.add(other, turn, Moment.MERGED, comment("20 MB work"), Optional.of("then comment on DEMO-7"), true).id()).as("the same is no second one")
                .isEqualTo(planned.id());
        assertThat(steps.add(other, turn, Moment.MERGED, comment("It works"), Optional.of("then comment on DEMO-7"), true).taskId()).contains(other.id().toString());
        assertThat(steps.add(task, later, Moment.MERGED, new TicketComment("connection", "cloud", "10049", "DEMO-9", "Merged."), Optional.of("and on DEMO-9"), true).id())
                .as("another place").isNotEqualTo(planned.id());
        merge(clock.now);
        look();
        assertThat(ticket.ran).extracting(PullRequestStep::action)
                .containsExactlyInAnyOrder(comment("It works"), new TicketComment("connection", "cloud", "10049", "DEMO-9", "Merged."));
    }

    @Test
    void whatTheUserWroteForAPlaceStaysAsTheyHaveIt()
    {
        AgentTask task = task(Optional.of(pull));
        TurnId turn = TurnId.random();
        Optional<String> said = Optional.of("when this is merged, comment on DEMO-7");
        PullRequestStep planned = steps.add(task, turn, Moment.MERGED, COMMENT, said, true);
        PullRequestStep theirs = steps.change(planned.id(), planned.revision(), Moment.MERGED, comment("The user's words"));
        assertThat(steps.worded(task, Moment.MERGED, COMMENT)).isEmpty();
        assertThatThrownBy(() -> steps.add(task, turn, Moment.MERGED, COMMENT, said, true)).hasMessageContaining("The user has their own words for this place");
        store.update(theirs, theirs.in(State.DONE, Optional.empty(), NOW));
        assertThatThrownBy(() -> steps.add(task, turn, Moment.MERGED, COMMENT, said, true)).as("nor after it is out").hasMessageContaining("or it went out");
    }

    @Test
    void whatTheUserLeavesOutWhileTheAgentWorksDoesNotComeBackInThatTurn()
    {
        AgentTask task = task(Optional.of(pull));
        TurnId turn = TurnId.random();
        Optional<String> said = Optional.of("when this is merged, comment on DEMO-7");
        PullRequestStep planned = steps.add(task, turn, Moment.MERGED, COMMENT, said, true);
        steps.leaveOut(planned.id(), planned.revision());
        assertThatThrownBy(() -> steps.add(task, turn, Moment.MERGED, COMMENT, said, true)).hasMessageContaining("The user left this out while you worked");
        assertThatThrownBy(() -> steps.add(task, turn, Moment.MERGED, comment("Other words"), said, true)).hasMessageContaining("The user left this out while you worked");
        assertThat(steps.add(task, TurnId.random(), Moment.MERGED, COMMENT, said, true).state()).as("they ask for it again").isEqualTo(State.PLANNED);
    }

    @Test
    void whatAnAgentPlansForAMomentThatHasPassedWaitsForTheUserToSeeIt()
    {
        AgentTask task = task(Optional.of(pull));
        merge(NOW);
        PullRequestStep idea = steps.add(task, TurnId.random(), Moment.MERGED, TELL_ANA, Optional.of("tell ana when this is merged"), true);
        assertThat(idea.state()).isEqualTo(State.IDEA);
        assertThat(idea.said()).contains("tell ana when this is merged");
        look();
        assertThat(slack.ran).isEmpty();
        assertThat(steps.require(idea.id())).as("its answer shows it, so nothing asks again").isEqualTo(idea);
        steps.send(idea.id(), idea.revision());
        look();
        assertThat(slack.ran).hasSize(1);
    }

    @Test
    void whatIsLeftOutForTheUserSaysWhyAndCanBePlannedAgain()
    {
        AgentTask task = task(Optional.of(pull));
        TurnId turn = TurnId.random();
        PullRequestStep planned = steps.add(task, turn, Moment.MERGED, COMMENT, Optional.of("comment on DEMO-7 when this is merged"), true);
        steps.leaveOut(planned.id(), planned.revision(), Optional.of("You said “leave DEMO-7 alone”"));
        assertThat(only().state()).isEqualTo(State.LEFT_OUT);
        assertThat(only().detail()).contains("You said “leave DEMO-7 alone”");

        assertThatThrownBy(() -> steps.add(task, TurnId.random(), Moment.MERGED, COMMENT, Optional.empty(), false)).as("as an idea").hasMessageContaining("left out before");
        PullRequestStep again = steps.add(task, turn, Moment.MERGED, COMMENT, Optional.of("comment on DEMO-7 when this is merged"), true);
        assertThat(again.state()).isEqualTo(State.PLANNED);
        assertThat(again.id()).isNotEqualTo(planned.id());
        assertThat(steps.list(task)).extracting(PullRequestStep::state).containsExactlyInAnyOrder(State.LEFT_OUT, State.PLANNED);
        when(ownership.ownPullRequest(task)).thenReturn(Optional.empty());
        assertThat(steps.list(task)).as("a task without a pull request has its own").containsExactly(again);
    }

    @Test
    void aStepFromBeforeThePullRequestGoesToTheFirstOneOfItsTask()
    {
        AgentTask task = task(Optional.empty());
        steps.add(task, TurnId.random(), Moment.OPENED, COMMENT, Optional.of("tell DEMO-7 when it opens"), true);
        look();
        assertThat(ticket.ran).isEmpty();

        when(pull.createdAt()).thenReturn(NOW);
        when(ownership.ownPullRequest(task)).thenReturn(Optional.of(pull));
        look();
        assertThat(ticket.ran).hasSize(1);
        assertThat(steps.list("workspace", 40)).hasSize(1);
    }

    @Test
    void aPullRequestShowsWhatItsTaskPlannedBeforeAndNotWhatThatPlansForTheNextOne()
    {
        AgentTask task = task(Optional.empty());
        when(ownership.makers("workspace", 40)).thenReturn(ImmutableSet.of(task.id().toString()));
        PullRequestStep step = steps.add(task, TurnId.random(), Moment.MERGED, COMMENT, Optional.of("then comment on DEMO-7"), true);
        when(pull.createdAt()).thenReturn(NOW.plusSeconds(60));
        assertThat(steps.list("workspace", 40)).containsExactly(step);
        when(pull.createdAt()).thenReturn(NOW.minusSeconds(60));
        assertThat(steps.list("workspace", 40)).isEmpty();
        assertThat(steps.listByTask(task.id().toString())).containsExactly(step);

        // What the agent did right after it opened this one, before Shifting had heard of it.
        steps.sent(task, TurnId.random(), TELL_ANA, Optional.empty());
        assertThat(steps.list("workspace", 40)).singleElement().satisfies(sent -> assertThat(sent.action()).isEqualTo(TELL_ANA));
    }

    @Test
    void afterAPullRequestThatClosedWithoutAMergeTheNextOneOfTheTaskGetsWhatIsPlannedThen()
    {
        AgentTask task = task(Optional.of(pull));
        PullRequestStep first = steps.add(task, TurnId.random(), Moment.MERGED, comment("20 MB work"), Optional.of("when this is merged, comment on DEMO-7"), true);
        when(pull.state()).thenReturn("closed");
        when(pull.closedAt()).thenReturn(NOW.minusSeconds(60));

        PullRequestStep second = steps.add(task, TurnId.random(), Moment.MERGED, comment("25 MB work"), Optional.of("when this is merged, comment on DEMO-7"), true);
        assertThat(second.id()).as("the first one is of the old pull request").isNotEqualTo(first.id());
        assertThat(second.pullRequest()).as("it waits for the next one").isEmpty();
        assertThat(steps.list(task)).extracting(PullRequestStep::id).containsExactly(second.id());
        look();
        assertThat(steps.require(second.id()).pullRequest()).isEmpty();

        PullRequest next = pull(41, "open");
        when(ownership.ownPullRequest(task)).thenReturn(Optional.of(next));
        look();
        assertThat(steps.require(second.id()).pullRequest()).contains(WorkLink.pullRequest(8, 41));
        when(next.state()).thenReturn("merged");
        when(next.mergedAt()).thenReturn(NOW);
        look();
        assertThat(ticket.ran).extracting(PullRequestStep::action).containsExactly(comment("25 MB work"));
    }

    @Test
    void whatStillWaitsForOnePullRequestIsNotRewrittenForTheNext()
    {
        AgentTask task = task(Optional.of(pull));
        steps.add(task, TurnId.random(), Moment.MERGED, TELL_ANA, Optional.of("when this is merged, tell ana"), true);
        slack.waitsFor = Optional.of("Waits for a Slack page");
        merge(NOW);
        look();
        PullRequest next = pull(41, "open");
        when(ownership.ownPullRequest(task)).thenReturn(Optional.of(next));
        SlackMessage folders = new SlackMessage(TELL_ANA.team(), TELL_ANA.channel(), TELL_ANA.thread(), TELL_ANA.to(), "Folders work now, too.");
        PullRequestStep second = steps.add(task, TurnId.random(), Moment.MERGED, folders, Optional.of("when this is merged, tell ana"), true);
        assertThat(second.pullRequest()).contains(WorkLink.pullRequest(8, 41));

        slack.waitsFor = Optional.empty();
        look();
        assertThat(slack.ran).extracting(PullRequestStep::action).as("the other one is still open").containsExactly(TELL_ANA);
    }

    @Test
    void wordsPutRightAfterTheMergeTakeThePlaceOfThoseThatWaitAndGoOutOnlyWithAClick()
    {
        AgentTask task = task(Optional.of(pull));
        PullRequestStep first = steps.add(task, TurnId.random(), Moment.MERGED, TELL_ANA, Optional.of("when this is merged, tell ana"), true);
        slack.waitsFor = Optional.of("Waits for a Slack page");
        merge(NOW);
        look();
        SlackMessage shorter = new SlackMessage(TELL_ANA.team(), TELL_ANA.channel(), TELL_ANA.thread(), TELL_ANA.to(), "It works.");
        PullRequestStep second = steps.add(task, TurnId.random(), Moment.MERGED, shorter, Optional.of("make it shorter"), true);
        assertThat(second.id()).isEqualTo(first.id());
        assertThat(second.state()).as("nobody could look at them").isEqualTo(State.IDEA);
        slack.waitsFor = Optional.empty();
        look();
        assertThat(slack.ran).isEmpty();
        PullRequestStep asks = steps.require(second.id());
        assertThat(asks.state()).isEqualTo(State.ASKS);
        runner.send(asks.id(), asks.revision());
        assertThat(slack.ran).extracting(PullRequestStep::action).containsExactly(shorter);
    }

    @Test
    void anIdeaThatTheUserAddsTakesThePlaceOfWhatAnAgentPlannedThere()
    {
        AgentTask task = task(Optional.of(pull));
        PullRequestStep planned = steps.add(task, TurnId.random(), Moment.MERGED, comment("A long story"), Optional.of("when this is merged, comment on DEMO-7"), true);
        PullRequestStep idea = steps.add(task, TurnId.random(), Moment.MERGED, comment("It works"), Optional.empty(), false);
        PullRequestStep own = steps.add("workspace", 40, Moment.MERGED, new TicketComment("connection", "cloud", "10042", "DEMO-7", "Mine"));
        steps.send(idea.id(), idea.revision());
        assertThat(steps.require(planned.id()).state()).isEqualTo(State.LEFT_OUT);
        assertThat(steps.require(own.id()).state()).as("the user's own words stay").isEqualTo(State.PLANNED);
        merge(NOW);
        look();
        assertThat(ticket.ran).extracting(step -> ((TicketComment) step.action()).text()).containsExactlyInAnyOrder("It works", "Mine");
    }

    @Test
    void anIdeaThatTheUserRewritesTakesThatPlaceToo()
    {
        AgentTask task = task(Optional.of(pull));
        PullRequestStep planned = steps.add(task, TurnId.random(), Moment.MERGED, comment("A long story"), Optional.of("when this is merged, comment on DEMO-7"), true);
        PullRequestStep idea = steps.add(task, TurnId.random(), Moment.MERGED, comment("It works"), Optional.empty(), false);
        steps.change(idea.id(), idea.revision(), Moment.MERGED, comment("It works now"));
        assertThat(steps.require(planned.id()).state()).isEqualTo(State.LEFT_OUT);
        merge(NOW);
        look();
        assertThat(ticket.ran).extracting(PullRequestStep::action).containsExactly(comment("It works now"));
    }

    @Test
    void anIdeaAddedAfterTheMergeTakesThePlaceOfWhatStillWaits()
    {
        AgentTask task = task(Optional.of(pull));
        steps.add(task, TurnId.random(), Moment.MERGED, TELL_ANA, Optional.of("when this is merged, tell ana"), true);
        slack.waitsFor = Optional.of("Waits for a Slack page");
        merge(NOW);
        look();
        SlackMessage better = new SlackMessage(TELL_ANA.team(), TELL_ANA.channel(), TELL_ANA.thread(), TELL_ANA.to(), "It works, and the docs say so.");
        PullRequestStep idea = steps.add(task, TurnId.random(), Moment.MERGED, better, Optional.empty(), false);
        steps.send(idea.id(), idea.revision());
        slack.waitsFor = Optional.empty();
        look();
        assertThat(slack.ran).extracting(PullRequestStep::action).containsExactly(better);
    }

    @Test
    void aPullRequestThatIsOpenedAgainSendsOneMessageToAPlace()
    {
        AgentTask task = task(Optional.of(pull));
        steps.add(task, TurnId.random(), Moment.MERGED, TELL_ANA, Optional.of("when this is merged, tell ana"), true);
        when(pull.state()).thenReturn("closed");
        when(pull.closedAt()).thenReturn(NOW.minusSeconds(60));
        clock.now = NOW.plusSeconds(60);
        SlackMessage other = new SlackMessage(TELL_ANA.team(), TELL_ANA.channel(), TELL_ANA.thread(), TELL_ANA.to(), "Folders work now, too.");
        steps.add(task, TurnId.random(), Moment.MERGED, other, Optional.of("when this is merged, tell ana"), true);
        look();
        when(pull.state()).thenReturn("open");
        look();
        assertThat(steps.list("workspace", 40)).singleElement().satisfies(step -> assertThat(step.action()).as("the newer words").isEqualTo(other));
        merge(NOW);
        look();
        assertThat(slack.ran).extracting(PullRequestStep::action).containsExactly(other);
    }

    @Test
    void theUsersOwnWordsStayWhenATaskBringsItsOwnToTheirPullRequest()
    {
        AgentTask task = task(Optional.empty());
        PullRequestStep planned = steps.add(task, TurnId.random(), Moment.MERGED, COMMENT, Optional.of("then comment on DEMO-7"), true);
        PullRequestStep wanted = steps.add(task, TurnId.random(), Moment.MERGED, TELL_ANA, Optional.of("then tell ana, but ask me first"), false);
        PullRequestStep own = steps.add("workspace", 40, Moment.MERGED, comment("Mine"));
        when(ownership.ownPullRequest(task)).thenReturn(Optional.of(pull));
        look();
        assertThat(steps.require(planned.id()).state()).isEqualTo(State.LEFT_OUT);
        assertThat(steps.require(own.id()).state()).isEqualTo(State.PLANNED);
        assertThat(steps.require(wanted.id())).satisfies(step -> {
            assertThat(step.state()).isEqualTo(State.IDEA);
            assertThat(step.pullRequest()).contains(PULL);
        });
    }

    @Test
    void whatTheUserWantsToBeAskedAboutFirstAsksOnceItsMomentComes()
    {
        AgentTask task = task(Optional.of(pull));
        PullRequestStep held = steps.add(task, TurnId.random(), Moment.MERGED, TELL_ANA, Optional.of("when this is merged, tell ana, but ask me first"), false);
        PullRequestStep idea = steps.add(task, TurnId.random(), Moment.MERGED, COMMENT, Optional.empty(), false);
        look();
        assertThat(steps.waiting()).isEmpty();
        runner.listsRefreshed(new PullRequestsRefreshed());
        verify(refresh).refreshDetail("owner/repo", 40);

        merge(NOW);
        look();
        assertThat(slack.ran).isEmpty();
        assertThat(steps.waiting()).singleElement().satisfies(step -> {
            assertThat(step.id()).isEqualTo(held.id());
            assertThat(step.state()).isEqualTo(State.ASKS);
        });
        assertThat(steps.require(idea.id()).state()).as("nobody asked for this one").isEqualTo(State.IDEA);
        runner.send(held.id(), steps.require(held.id()).revision());
        assertThat(slack.ran).hasSize(1);
    }

    @Test
    void aMessageThatAsksFirstIsPutRightInItsPlaceAndCanBeTurnedBothWays()
    {
        AgentTask task = task(Optional.of(pull));
        PullRequestStep held = steps.add(task, TurnId.random(), Moment.MERGED, comment("A long story"), Optional.of("then comment on DEMO-7, but ask me first"), false);
        assertThat(steps.worded(task, Moment.MERGED, COMMENT)).contains(held);
        PullRequestStep shorter = steps.add(task, TurnId.random(), Moment.MERGED, comment("It works"), Optional.of("then comment on DEMO-7, but ask me first"), false);
        assertThat(shorter.id()).as("one question, not two").isEqualTo(held.id());
        PullRequestStep goes = steps.add(task, TurnId.random(), Moment.MERGED, comment("It works"), Optional.of("fine, comment on DEMO-7 when this is merged"), true);
        assertThat(goes).extracting(PullRequestStep::id, PullRequestStep::state).containsExactly(held.id(), State.PLANNED);
        PullRequestStep again = steps.add(task, TurnId.random(), Moment.MERGED, comment("It works"), Optional.of("no, show me first"), false);
        assertThat(again).extracting(PullRequestStep::id, PullRequestStep::state).containsExactly(held.id(), State.IDEA);

        // The user adds it while the agent still works. That came after the words by which it asks.
        steps.send(again.id(), again.revision());
        PullRequestStep added = steps.add(task, TurnId.valueOf(again.turnId().orElseThrow()), Moment.MERGED, comment("It works"), Optional.of("no, show me first"), false);
        assertThat(added).extracting(PullRequestStep::id, PullRequestStep::state, PullRequestStep::said).containsExactly(held.id(), State.PLANNED, Optional.empty());
        again = steps.add(task, TurnId.random(), Moment.MERGED, comment("It works"), Optional.of("no, show me first"), false);
        assertThat(again.state()).as("a later turn").isEqualTo(State.IDEA);

        // What they planned by hand is not an agent's to hold back.
        steps.leaveOut(again.id(), again.revision());
        steps.add("workspace", 40, Moment.MERGED, COMMENT);
        assertThatThrownBy(() -> steps.add(task, TurnId.random(), Moment.MERGED, COMMENT, Optional.of("ask me first"), false))
                .hasMessageContaining("their own words for this place");
    }

    @Test
    void anIdeaThatTheUserAsksForInTheirWordsTakesThePlaceToo()
    {
        AgentTask task = task(Optional.of(pull));
        PullRequestStep planned = steps.add(task, TurnId.random(), Moment.MERGED, comment("A long story"), Optional.of("when this is merged, comment on DEMO-7"), true);
        PullRequestStep idea = steps.add(task, TurnId.random(), Moment.MERGED, comment("It works"), Optional.empty(), false);
        PullRequestStep held = steps.add(task, TurnId.random(), Moment.MERGED, comment("It works"), Optional.of("use the second one, but show me first"), false);
        assertThat(held).extracting(PullRequestStep::id, PullRequestStep::action, PullRequestStep::state).containsExactly(planned.id(), comment("It works"), State.IDEA);
        assertThat(steps.require(idea.id()).state()).isEqualTo(State.LEFT_OUT);
        merge(NOW);
        look();
        assertThat(ticket.ran).isEmpty();
        assertThat(steps.waiting()).extracting(PullRequestStep::id).containsExactly(planned.id());
    }

    @Test
    void theSameWordsMakeAnotherStepOnceTheirFirstOneIsGone()
    {
        AgentTask task = task(Optional.of(pull));
        TurnId turn = TurnId.random();
        Optional<String> said = Optional.of("when this is merged, comment on DEMO-7");
        // Reworded and left out, then wanted after all.
        PullRequestStep first = steps.add(task, turn, Moment.MERGED, COMMENT, said, true);
        PullRequestStep other = steps.add(task, turn, Moment.MERGED, comment("Other words"), said, true);
        steps.leaveOut(other.id(), other.revision(), Optional.empty());
        PullRequestStep again = steps.add(task, turn, Moment.MERGED, COMMENT, said, true);
        assertThat(again.state()).isEqualTo(State.PLANNED);
        assertThat(again.id()).isNotEqualTo(first.id());

        // The pull request closes while the agent works, and the next one gets the same.
        when(pull.state()).thenReturn("closed");
        when(pull.closedAt()).thenReturn(NOW);
        PullRequestStep next = steps.add(task, turn, Moment.MERGED, COMMENT, said, true);
        assertThat(next.id()).isNotEqualTo(again.id());
        assertThat(next.pullRequest()).isEmpty();
        assertThat(steps.list(task)).containsExactly(next);
    }

    @Test
    void whateverTheOrderAPlaceGetsOneMessageAndTheUsersOwnStay()
    {
        for (int seed = 0; seed < 3_000; seed++) {
            TestPullRequestSteps fresh = new TestPullRequestSteps();
            fresh.setUp();
            String played = fresh.play(new Random(seed));
            assertThat(played).as("seed " + seed).isEmpty();
        }
    }

    /** Plays one random order on one ticket, and says what went wrong. */
    private String play(Random random)
    {
        AgentTask task = task(Optional.of(pull));
        TurnId turn = TurnId.random();
        List<String> log = new ArrayList<>();
        // What the user wrote or clicked on, and what an agent may do by itself now.
        Set<String> agreed = new HashSet<>();
        String byItself = "";
        for (int move = 0; move < 14; move++) {
            clock.now = clock.now.plusSeconds(60);
            String text = "text " + random.nextInt(3);
            List<PullRequestStep> open = store.listByPullRequest(PULL).stream().filter(PullRequestSteps::isOpen).toList();
            Optional<PullRequestStep> some = open.isEmpty() ? Optional.empty() : Optional.of(open.get(random.nextInt(open.size())));
            Map<String, StepAction> own = own(open);
            boolean taken = !own.isEmpty() && wanted() == 0;
            int what = random.nextInt(9);
            log.add(what + " " + text);
            try {
                switch (what) {
                    case 0 -> steps.add(task, turn, Moment.MERGED, comment(text), Optional.empty(), false);
                    case 1, 2 -> {
                        if (steps.add(task, turn, Moment.MERGED, comment(text), Optional.of("comment"), true).state() == State.PLANNED) {
                            byItself = text;
                        }
                    }
                    case 3 -> steps.add(task, turn, Moment.MERGED, comment(text), Optional.of("ask me first"), false);
                    case 4 -> turn = TurnId.random();
                    case 5 -> some.ifPresent(step -> {
                        steps.send(step.id(), step.revision());
                        agreed.add(((TicketComment) step.action()).text());
                    });
                    case 6 -> some.ifPresent(step -> {
                        steps.change(step.id(), step.revision(), Moment.MERGED, comment("own " + text));
                        agreed.add("own " + text);
                    });
                    case 7 -> some.ifPresent(step -> steps.leaveOut(step.id(), step.revision()));
                    default -> {
                        when(pull.state()).thenReturn(random.nextBoolean() ? "closed" : "open");
                        when(pull.closedAt()).thenReturn(clock.now);
                        look();
                    }
                }
            }
            catch (IllegalArgumentException refused) {
                log.add("refused");
            }
            if (what < 4 && !own(store.listByPullRequest(PULL)).entrySet().containsAll(own.entrySet())) {
                return "an agent changed what the user wrote: " + log;
            }
            if (wanted() > (what < 4 && taken ? 0 : 1)) {
                return "too many steps for one place: " + log;
            }
        }
        when(pull.state()).thenReturn("open");
        look();
        merge(clock.now);
        look();
        look();
        List<String> ran = ticket.ran.stream().map(step -> ((TicketComment) step.action()).text()).toList();
        if (ran.stream().filter(text -> text.startsWith("text")).count() > 1) {
            return "two of the agent's went out: " + ran + log;
        }
        for (String text : ran) {
            if (!agreed.contains(text) && !text.equals(byItself)) {
                return "nobody wanted “" + text + "”: " + log;
            }
        }
        return "";
    }

    /** How many steps in an agent's words the user wants there. */
    private long wanted()
    {
        return store.listByPullRequest(PULL).stream().filter(step -> step.author() == Author.AGENT)
                .filter(step -> step.state() == State.PLANNED || step.state() == State.IDEA && step.said().isPresent()).count();
    }

    /** The user's own steps that wait, by their ids. */
    private static Map<String, StepAction> own(List<PullRequestStep> steps)
    {
        return steps.stream().filter(step -> step.author() == Author.USER && step.state() == State.PLANNED).collect(toImmutableMap(PullRequestStep::id, PullRequestStep::action));
    }

    @Test
    void aStepForTheOpeningAsksNobodyOnceThePullRequestIsClosed()
    {
        AgentTask task = task(Optional.of(pull));
        steps.add(task, TurnId.random(), Moment.OPENED, TELL_ANA, Optional.of("when it opens, tell ana, but ask me first"), false);
        // It is open already, so nobody could look at it before.
        PullRequestStep asks = store.listByTask(task.id().toString()).getFirst();
        store.update(asks, asks.toBuilder().moment(Moment.OPENED).state(State.ASKS).build());
        assertThat(steps.waiting()).hasSize(1);
        when(pull.state()).thenReturn("closed");
        when(pull.closedAt()).thenReturn(NOW);
        assertThat(steps.waiting()).isEmpty();
        assertThat(reader.read("workspace", 40).steps()).singleElement().satisfies(planned -> assertThat(planned.step().state()).isEqualTo(State.LEFT_OUT));
    }

    @Test
    void aStepWaitsForThePullRequestOfItsTaskHoweverLong()
    {
        AgentTask task = task(Optional.empty());
        PullRequestStep step = steps.add(task, TurnId.random(), Moment.MERGED, COMMENT, Optional.of("then comment on DEMO-7"), true);
        look();
        // The lists may not have been read, and the user may open one days after the task has ended.
        runner.listsRefreshed(new PullRequestsRefreshed());
        assertThat(steps.require(step.id()).state()).isEqualTo(State.PLANNED);
    }

    @Test
    void aStepAddedAfterItsMomentIsDoneAtOnce()
    {
        merge(NOW.minus(Duration.ofDays(9)));
        assertThat(steps.add("workspace", 40, Moment.MERGED, TELL_ANA).moment()).isEqualTo(Moment.NOW);
        look();
        assertThat(slack.ran).hasSize(1);
    }

    @Test
    void eachPullRequestThatAStepWaitsForIsReadAgainWithTheLists()
    {
        steps.add("workspace", 40, Moment.MERGED, TELL_ANA);
        steps.add("workspace", 40, Moment.MERGED, COMMENT);
        runner.listsRefreshed(new PullRequestsRefreshed());
        verify(refresh).refreshDetail("owner/repo", 40);
        merge(NOW);
        runner.listsRefreshed(new PullRequestsRefreshed());
        verifyNoMoreInteractions(refresh);
    }

    /** Another pull request of the same repository. */
    private PullRequest pull(int number, String state)
    {
        PullRequest other = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(other.repo()).thenReturn("owner/repo");
        when(other.number()).thenReturn(number);
        when(other.state()).thenReturn(state);
        when(other.createdAt()).thenReturn(NOW);
        when(ownership.key("workspace", number)).thenReturn(Optional.of(WorkLink.pullRequest(8, number)));
        when(pullRequests.findByHostingRepository(8, number)).thenReturn(Optional.of(other));
        return other;
    }

    private static TicketComment comment(String text)
    {
        return new TicketComment("connection", "cloud", "10042", "DEMO-7", text);
    }

    /** A while later, so that the user has had time to see what an agent planned. */
    private void look()
    {
        clock.now = clock.now.plus(Duration.ofMinutes(6));
        runner.check();
    }

    private PullRequestStep only()
    {
        return steps.list("workspace", 40).getFirst();
    }

    private void merge(Instant at)
    {
        when(pull.state()).thenReturn("merged");
        when(pull.mergedAt()).thenReturn(at);
    }

    private AgentTask task(Optional<PullRequest> opened)
    {
        AgentTask task = created(TaskId.random(), Optional.of("workspace"), true, "Stream uploads", AgentLaneId.CODEX_CLI, RepositoryIdentity.valueOf("owner/repo"),
                Path.of("/tmp/task"), new AgentTaskDefaults(Optional.empty(), Optional.empty(), AgentPermissionPolicy.AUTO), NOW);
        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        when(ownership.ownPullRequest(any())).thenReturn(opened);
        return task;
    }

    private static final class Work
            implements StepWork
    {
        private final Class<? extends StepAction> kind;
        private final List<PullRequestStep> ran = new ArrayList<>();
        private Optional<String> waitsFor = Optional.empty();
        private boolean repeatable;
        private Function<PullRequestStep, Outcome> answer = Work::sent;

        private Work(Class<? extends StepAction> kind)
        {
            this.kind = kind;
        }

        private static Outcome sent(PullRequestStep step)
        {
            return Outcome.done(Optional.of("https://demo.slack.com/archives/C1/p1"));
        }

        @Override
        public Class<? extends StepAction> kind()
        {
            return kind;
        }

        @Override
        public StepAction check(String workspaceId, StepAction action)
        {
            return action;
        }

        @Override
        public Optional<String> waitsFor(StepAction action)
        {
            return waitsFor;
        }

        @Override
        public Outcome run(PullRequestStep step, Optional<PullRequest> pullRequest)
        {
            ran.add(step);
            return answer.apply(step);
        }

        @Override
        public boolean repeatable()
        {
            return repeatable;
        }
    }

    private static final class MovingClock
            extends Clock
    {
        private Instant now = NOW;

        @Override
        public ZoneId getZone()
        {
            return ZoneId.of("UTC");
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
    }
}
