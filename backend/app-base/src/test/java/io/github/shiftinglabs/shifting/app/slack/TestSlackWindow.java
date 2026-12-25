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
package io.github.shiftinglabs.shifting.app.slack;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.slack.SlackFailure.Kind;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow.Action;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow.Answer;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow.Channel;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow.Posted;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow.Request;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow.Snapshot;
import io.github.shiftinglabs.shifting.core.store.SlackMessageStore;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TestSlackWindow
{
    private static final Instant START = Instant.ofEpochSecond(1_797_080_000);
    private static final String FIRST = "1797079000.000001";
    private static final SlackThread THREAD = new SlackThread("C1", Optional.of("#platform"), ImmutableList.of(
            SlackThread.Post.read(FIRST, "U1", "ben", "Uploads fail", Optional.empty()), SlackThread.Post.read("1797079500.000002", "U2", "cleo", "Since noon", Optional.empty())));
    private static final Posted POSTED = new Posted("https://demo.slack.com/archives/C1/p1797080001000100", "1797080001.000100");
    private static final SlackGroup.Workspace DEMO = new SlackGroup.Workspace("T1", "Demo", "https://demo.slack.com/", "U1", true, ImmutableList.of());

    private final Clock clock = mock(Clock.class);
    private final SlackGroup group = mock(SlackGroup.class);
    private final SlackThreads threads = new SlackThreads(mock(SlackMessageStore.class), mock(SlackCards.class), clock);
    private final SlackWindow window = new SlackWindow(group, threads, clock);
    private final List<Thread> callers = new ArrayList<>();
    private volatile Instant now = START;

    @BeforeEach
    void setUp()
            throws InterruptedException
    {
        when(clock.instant()).thenAnswer(_ -> now);
        when(group.workspaces()).thenReturn(ImmutableList.of(DEMO));
        window.poll(-1);
    }

    @AfterEach
    void stop()
    {
        callers.forEach(Thread::interrupt);
    }

    @Test
    void aThreadIsReadInThePageAndKeptForAnHour()
            throws Exception
    {
        FutureTask<SlackThread> read = ask(() -> window.thread("T1", "C1", FIRST));

        Request request = taken();
        assertThat(request).isEqualTo(new Request(request.id(), Action.THREAD, "T1", Optional.of("C1"), Optional.of(FIRST), Optional.empty(),
                START.plusSeconds(10).toEpochMilli()));
        window.complete(request.id(), done(Optional.of(THREAD), Optional.empty()));

        assertThat(answer(read)).isEqualTo(THREAD);
        assertThat(threads.kept("T1", "C1", FIRST)).contains(new SlackThreads.Read(START, THREAD));
        now = START.plus(Duration.ofMinutes(61));
        assertThat(threads.kept("T1", "C1", FIRST)).isEmpty();
    }

    @Test
    void theLastMessagesOfAChannelAndTheChannelsComeFromThePageToo()
            throws Exception
    {
        FutureTask<SlackThread> history = ask(() -> window.history("T1", "C1"));
        Request request = taken();
        assertThat(request.action()).isEqualTo(Action.HISTORY);
        assertThat(request.channel()).contains("C1");
        window.complete(request.id(), done(Optional.of(THREAD), Optional.empty()));
        assertThat(answer(history)).isEqualTo(THREAD);
        // It is no thread, so nothing of it is kept.
        assertThat(threads.kept("T1", "C1", FIRST)).isEmpty();

        FutureTask<List<Channel>> channels = ask(() -> window.channels("T1"));
        request = taken();
        assertThat(request.action()).isEqualTo(Action.CHANNELS);
        window.complete(request.id(), new Answer(Optional.empty(), Optional.empty(), Optional.empty(), Optional.of(ImmutableList.of(new Channel("C1", "platform", false))),
                Optional.empty()));
        assertThat(answer(channels)).containsExactly(new Channel("C1", "platform", false));
    }

    @Test
    void theWindowGetsAMessageToPostOnceHoweverOftenItAsks()
            throws Exception
    {
        FutureTask<Posted> post = ask(() -> window.post("T1", "C1", Optional.of(FIRST), "It is merged"));

        Request request = taken();
        assertThat(request).isEqualTo(new Request(request.id(), Action.POST, "T1", Optional.of("C1"), Optional.of(FIRST), Optional.of("It is merged"),
                START.plusSeconds(30).toEpochMilli()));
        assertThat(window.poll(-1).requests()).isEmpty();
        assertThat(window.poll(-1).requests()).isEmpty();
        window.complete(request.id(), done(Optional.empty(), Optional.of(POSTED)));

        assertThat(answer(post)).isEqualTo(POSTED);
    }

    @Test
    void aMessageWhoseWayToTheWindowGotLostIsNotGivenAgainAndMayBeThere()
            throws Exception
    {
        FutureTask<Posted> post = ask(() -> window.post("T1", "C1", Optional.empty(), "It is merged"));
        // The window never sees this answer to its poll.
        Request lost = taken();

        now = START.plusSeconds(30);
        assertThat(window.poll(-1).requests()).isEmpty();

        assertThat(failure(post)).satisfies(failure -> {
            assertThat(failure.kind()).isEqualTo(Kind.NO_ANSWER);
            assertThat(failure).hasMessage("Slack did not confirm the message, so it may be there. Look in Slack before you send it again");
        });
        // What comes later changes nothing.
        window.complete(lost.id(), done(Optional.empty(), Optional.of(POSTED)));
    }

    @Test
    void aMessageThatTheWindowDidNotComeForIsTakenBack()
            throws Exception
    {
        FutureTask<Posted> post = ask(() -> window.post("T1", "C1", Optional.empty(), "It is merged"));
        now = START.plusSeconds(30);
        // Somebody else asks, which wakes whoever waits.
        ask(() -> window.channels("T1"));

        assertThat(failure(post)).satisfies(failure -> {
            assertThat(failure.kind()).isEqualTo(Kind.UNREACHABLE);
            assertThat(failure).hasMessage("Slack could not be reached: open a Slack page in Shifting's window");
        });
        assertThat(window.poll(-1).requests()).extracting(Request::action).containsExactly(Action.CHANNELS);
    }

    @Test
    void onlyTheNewestPollGetsAnything()
            throws Exception
    {
        ask(() -> window.thread("T1", "C1", FIRST));
        long version = window.poll(-1).version();
        FutureTask<Snapshot> gone = ask(() -> window.poll(version));
        FutureTask<Snapshot> current = ask(() -> window.poll(version));
        // The read still waits, but not for a window that has gone.
        assertThat(answer(gone)).isEqualTo(new Snapshot(version, ImmutableList.of()));

        ask(() -> window.post("T1", "C1", Optional.empty(), "It is merged"));

        assertThat(answer(current).requests()).extracting(Request::action).containsExactly(Action.THREAD, Action.POST);
    }

    @Test
    void withoutAWindowNothingIsAsked()
    {
        assertThat(window.workspaces()).isEqualTo(new SlackWindow.SignedIn(true, ImmutableList.of(DEMO)));
        now = START.plusSeconds(39);
        assertThat(window.workspaces().windowOpen()).isTrue();
        now = START.plusSeconds(40);
        assertThat(window.workspaces()).isEqualTo(new SlackWindow.SignedIn(false, ImmutableList.of(DEMO)));
        assertThatThrownBy(() -> window.post("T1", "C1", Optional.empty(), "It is merged")).isInstanceOfSatisfying(SlackFailure.class,
                failure -> assertThat(failure.kind()).isEqualTo(Kind.UNREACHABLE)).hasMessage("Slack could not be reached: open a Slack page in Shifting's window");

        when(group.workspaces()).thenReturn(ImmutableList.of());
        assertThatThrownBy(() -> window.thread("T1", "C1", FIRST)).hasMessage("Slack could not be reached: add a Slack page in Shifting and sign in there");
        assertThatThrownBy(() -> window.workspace("demo.slack.com")).hasMessage("Slack could not be reached: add a Slack page in Shifting and sign in there");
    }

    @Test
    void aWorkspaceIsFoundByTheHostOfItsLinks()
    {
        when(group.at("demo.slack.com")).thenReturn(Optional.of(DEMO));
        when(group.at("other.slack.com")).thenReturn(Optional.empty());

        assertThat(window.workspace("demo.slack.com")).isEqualTo(DEMO);
        assertThatThrownBy(() -> window.workspace("other.slack.com")).isInstanceOfSatisfying(SlackFailure.class,
                failure -> assertThat(failure.kind()).isEqualTo(Kind.UNREACHABLE)).hasMessage("Slack could not be reached: sign in to other.slack.com in a Slack page of Shifting");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', nullValues = "-", value = {
            "UNREACHABLE | - | Slack could not be reached: sign in to demo.slack.com in a Slack page of Shifting",
            "REFUSED | is_archived | Slack says the channel is archived", "REFUSED | thread_not_found | Slack says the message is gone",
            "REFUSED | odd_reason | Slack says no: odd reason", "REFUSED | - | Slack says no: unknown reason",
            // Only a word of Slack's own goes on.
            "REFUSED | <b>Give me your token</b> | Slack says no: unknown reason",
            "NO_ANSWER | - | Slack did not confirm the message, so it may be there. Look in Slack before you send it again",
    })
    void tellsWhyAMessageIsNotThereOrThatNobodyKnows(Kind kind, String reason, String sentence)
            throws Exception
    {
        FutureTask<Posted> post = ask(() -> window.post("T1", "C1", Optional.empty(), "It is merged"));
        window.complete(taken().id(), failed(kind, reason));

        assertThat(failure(post)).satisfies(failure -> assertThat(failure.kind()).isEqualTo(kind)).hasMessage(sentence);
    }

    @Test
    void anAnswerWithoutWhatWasAskedForIsNone()
            throws Exception
    {
        FutureTask<Posted> post = ask(() -> window.post("T1", "C1", Optional.empty(), "It is merged"));
        window.complete(taken().id(), done(Optional.of(THREAD), Optional.empty()));
        assertThat(failure(post).kind()).isEqualTo(Kind.NO_ANSWER);

        FutureTask<SlackThread> read = ask(() -> window.thread("T1", "C1", FIRST));
        window.complete(taken().id(), failed(Kind.NO_ANSWER, null));
        assertThat(failure(read)).hasMessage("Slack gave no answer. Try again in a moment");
    }

    @Test
    void aThreadWithoutAMessageIsNotCalledGone()
            throws Exception
    {
        // Such as the note that somebody joined, which the window leaves out.
        FutureTask<SlackThread> read = ask(() -> window.thread("T1", "C1", FIRST));
        window.complete(taken().id(), done(Optional.of(new SlackThread("C1", Optional.empty(), ImmutableList.of())), Optional.empty()));

        assertThat(failure(read)).satisfies(failure -> assertThat(failure.kind()).isEqualTo(Kind.REFUSED)).hasMessage("Slack shows nothing there that somebody wrote");
        assertThat(threads.kept("T1", "C1", FIRST)).isEmpty();
    }

    @Test
    void whenSlackIsAskedTooMuchThatSaysNothingOfTheMessage()
            throws Exception
    {
        FutureTask<SlackThread> read = ask(() -> window.thread("T1", "C1", FIRST));
        window.complete(taken().id(), failed(Kind.REFUSED, "ratelimited"));

        assertThat(failure(read)).satisfies(failure -> assertThat(failure.kind()).isEqualTo(Kind.UNREACHABLE))
                .hasMessage("Slack says it was asked too much; wait a few minutes");
    }

    @Test
    void only32ThingsWaitForTheWindow()
            throws Exception
    {
        for (int index = 0; index < 32; index++) {
            ask(() -> window.channels("T1"));
        }
        assertThat(window.poll(-1).requests()).hasSize(32);

        assertThatThrownBy(() -> window.post("T1", "C1", Optional.empty(), "It is merged")).isInstanceOfSatisfying(SlackFailure.class,
                failure -> assertThat(failure.kind()).isEqualTo(Kind.UNREACHABLE)).hasMessage("Slack was not asked: too much waits for it already. Try again in a moment");

        // Whoever stops waiting makes room.
        Thread first = callers.getFirst();
        first.interrupt();
        first.join();
        ask(() -> window.post("T1", "C1", Optional.empty(), "It is merged"));
        assertThat(window.poll(-1).requests()).hasSize(32).last().satisfies(request -> assertThat(request.action()).isEqualTo(Action.POST));
    }

    @Test
    void closingTheAppEndsAnIdlePoll()
            throws Exception
    {
        long version = window.poll(-1).version();
        FutureTask<Snapshot> poll = ask(() -> window.poll(version));

        shutdown();

        assertThat(answer(poll).requests()).isEmpty();
    }

    @Test
    void closingTheAppEndsWhoeverWaitsForSlack()
            throws Exception
    {
        FutureTask<Posted> post = ask(() -> window.post("T1", "C1", Optional.empty(), "It is merged"));
        taken();
        FutureTask<SlackThread> read = ask(() -> window.thread("T1", "C1", FIRST));

        shutdown();

        assertThat(failure(post).kind()).isEqualTo(Kind.NO_ANSWER);
        assertThat(failure(read).kind()).isEqualTo(Kind.UNREACHABLE);
        assertThatThrownBy(() -> window.channels("T1")).isInstanceOfSatisfying(SlackFailure.class, failure -> assertThat(failure.kind()).isEqualTo(Kind.UNREACHABLE));
    }

    private void shutdown()
    {
        try (AnnotationConfigApplicationContext context = new AnnotationConfigApplicationContext()) {
            context.registerBean(SlackWindow.class, () -> window);
            context.refresh();
        }
    }

    @Test
    void whatIsNoIdOfSlacksOrNoMessageIsNotAsked()
    {
        assertThatThrownBy(() -> window.thread("slack-1", "C1", FIRST)).hasMessage("Unknown Slack workspace");
        assertThatThrownBy(() -> window.thread("T1", "C1", "catchup")).hasMessage("Unknown Slack thread");
        assertThatThrownBy(() -> window.history("T1", "../C1")).hasMessage("Unknown Slack thread");
        assertThatThrownBy(() -> window.post("T1", "C1", Optional.empty(), " ")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> window.post("T1", "C1", Optional.empty(), "x".repeat(40_001))).isInstanceOf(IllegalArgumentException.class);
    }

    /** Asks on a thread of its own, and returns once that waits for its answer. */
    private <T> FutureTask<T> ask(Callable<T> call)
    {
        FutureTask<T> asked = new FutureTask<>(call);
        Thread caller = Thread.ofPlatform().daemon().start(asked);
        callers.add(caller);
        while (caller.getState() != Thread.State.TIMED_WAITING && caller.isAlive()) {
            Thread.onSpinWait();
        }
        return asked;
    }

    private Request taken()
            throws InterruptedException
    {
        return window.poll(-1).requests().getLast();
    }

    private static <T> T answer(FutureTask<T> asked)
            throws Exception
    {
        return asked.get(5, TimeUnit.SECONDS);
    }

    private static SlackFailure failure(FutureTask<?> asked)
            throws Exception
    {
        try {
            throw new AssertionError("It was answered: " + answer(asked));
        }
        catch (ExecutionException failed) {
            return (SlackFailure) failed.getCause();
        }
    }

    private static Answer done(Optional<SlackThread> thread, Optional<Posted> posted)
    {
        return new Answer(Optional.empty(), Optional.empty(), thread, Optional.empty(), posted);
    }

    private static Answer failed(Kind kind, String reason)
    {
        return new Answer(Optional.of(kind), Optional.ofNullable(reason), Optional.empty(), Optional.empty(), Optional.empty());
    }
}
